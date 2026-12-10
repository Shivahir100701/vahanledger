import { Router } from 'express';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  documents,
  vehicleDocuments,
  vehicleDocumentTypes,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  computeDocExpiryInfo,
  DEFAULT_VEHICLE_DOCUMENT_TYPES,
  slugifyDocTypeCode,
  VehicleAttachmentMeta,
  VehicleDocExpiryAlertItem,
  VehicleDocExpiryReportRow,
  VehicleDocExpiryRow,
} from '../shared/vehicle-docs-types.ts';

export const vehicleDocsRouter = Router();

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB real PDF/image storage cap

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return cleaned || 'document.pdf';
}

function validateFileMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === 'application/pdf') {
    // Allow optional leading whitespace/BOM before %PDF-
    const head = buffer.subarray(0, 16).toString('latin1');
    return head.includes('%PDF-');
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

/**
 * Ensures all 11 default tanker/transport vehicle document types exist for the company.
 * Safe and idempotent via unique index (companyId, code) + onConflictDoNothing.
 */
export async function ensureDefaultVehicleDocTypes(companyId: number) {
  const existing = await db
    .select()
    .from(vehicleDocumentTypes)
    .where(eq(vehicleDocumentTypes.companyId, companyId))
    .orderBy(asc(vehicleDocumentTypes.sortOrder), asc(vehicleDocumentTypes.id));

  const existingCodes = new Set(existing.map((t) => t.code));
  const missing = DEFAULT_VEHICLE_DOCUMENT_TYPES.filter((d) => !existingCodes.has(d.code));

  if (missing.length > 0) {
    await db
      .insert(vehicleDocumentTypes)
      .values(
        missing.map((d) => ({
          companyId,
          code: d.code,
          name: d.name,
          sortOrder: d.sortOrder,
          isDefault: true,
          isActive: true,
        }))
      )
      .onConflictDoNothing({
        target: [vehicleDocumentTypes.companyId, vehicleDocumentTypes.code],
      });

    return db
      .select()
      .from(vehicleDocumentTypes)
      .where(eq(vehicleDocumentTypes.companyId, companyId))
      .orderBy(asc(vehicleDocumentTypes.sortOrder), asc(vehicleDocumentTypes.id));
  }

  return existing;
}

function getLegacyExpiryFallback(
  vehicle: {
    insuranceExpiry: string | null;
    fitnessExpiry: string | null;
    permitExpiry: string | null;
    pucExpiry: string | null;
  },
  typeCode: string
): string {
  if (typeCode === 'insurance') return vehicle.insuranceExpiry || '';
  if (typeCode === 'fitness') return vehicle.fitnessExpiry || '';
  if (typeCode === 'national_permit') return vehicle.permitExpiry || '';
  if (typeCode === 'puc') return vehicle.pucExpiry || '';
  return '';
}

function cleanNumStr(val: string | number | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return n.toFixed(2);
}

// ==================== 1. CONFIGURABLE DOCUMENT TYPE MASTER ====================

vehicleDocsRouter.get(
  '/types',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const types = await ensureDefaultVehicleDocTypes(req.companyId!);
      res.json(types);
    } catch (error) {
      console.error('[VehicleDocs API] GET /types failed:', error);
      res.status(500).json({ error: 'Failed to load vehicle document types' });
    }
  }
);

const createDocTypeSchema = z.object({
  name: z.string().trim().min(1, 'Document type name is required').max(100),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
});

vehicleDocsRouter.post(
  '/types',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const data = createDocTypeSchema.parse(req.body);
      const cid = req.companyId!;
      const existing = await ensureDefaultVehicleDocTypes(cid);

      const baseCode = slugifyDocTypeCode(data.name);
      if (!baseCode) {
        return res.status(400).json({ error: 'Please provide a valid document name.' });
      }
      const dupName = existing.find(
        (t) => t.name.trim().toLowerCase() === data.name.trim().toLowerCase()
      );
      if (dupName) {
        return res.status(409).json({
          error: `Document type "${dupName.name}" already exists.`,
        });
      }

      let code = baseCode;
      let suffix = 2;
      const codeSet = new Set(existing.map((t) => t.code));
      while (codeSet.has(code)) {
        code = `${baseCode}_${suffix++}`;
      }

      const maxSort = existing.reduce((m, t) => Math.max(m, t.sortOrder), 0);
      const [created] = await db
        .insert(vehicleDocumentTypes)
        .values({
          companyId: cid,
          code,
          name: data.name.trim(),
          sortOrder: data.sortOrder ?? maxSort + 1,
          isDefault: false,
          isActive: true,
        })
        .returning();

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'vehicle_document_type',
        entityId: created.id,
        summary: `Added vehicle document type "${created.name}"`,
      });

      res.status(201).json(created);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Validation error' });
      }
      console.error('[VehicleDocs API] POST /types failed:', error);
      res.status(500).json({ error: 'Failed to create vehicle document type' });
    }
  }
);

const updateDocTypeSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
});

vehicleDocsRouter.put(
  '/types/:id',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid document type ID' });
      }
      const data = updateDocTypeSchema.parse(req.body);
      const cid = req.companyId!;

      const [existing] = await db
        .select()
        .from(vehicleDocumentTypes)
        .where(and(eq(vehicleDocumentTypes.id, id), eq(vehicleDocumentTypes.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Document type not found' });

      const nextName = data.name ? data.name.trim() : existing.name;
      if (data.name) {
        const allTypes = await db
          .select()
          .from(vehicleDocumentTypes)
          .where(eq(vehicleDocumentTypes.companyId, cid));
        const dup = allTypes.find(
          (t) => t.id !== id && t.name.trim().toLowerCase() === nextName.toLowerCase()
        );
        if (dup) {
          return res.status(409).json({ error: `Document type "${nextName}" already exists.` });
        }
      }

      const [updated] = await db
        .update(vehicleDocumentTypes)
        .set({
          name: nextName,
          isActive: data.isActive !== undefined ? data.isActive : existing.isActive,
          sortOrder: data.sortOrder !== undefined ? data.sortOrder : existing.sortOrder,
          updatedAt: new Date(),
        })
        .where(and(eq(vehicleDocumentTypes.id, id), eq(vehicleDocumentTypes.companyId, cid)))
        .returning();

      // Keep saved vehicle_documents display name synced when renamed
      if (data.name && nextName !== existing.name) {
        await db
          .update(vehicleDocuments)
          .set({ documentName: nextName, updatedAt: new Date() })
          .where(
            and(
              eq(vehicleDocuments.companyId, cid),
              eq(vehicleDocuments.documentTypeId, id)
            )
          );
      }

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'vehicle_document_type',
        entityId: id,
        summary: `Updated vehicle document type "${updated.name}" (${updated.isActive ? 'Active' : 'Inactive'})`,
      });

      res.json(updated);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Validation error' });
      }
      console.error('[VehicleDocs API] PUT /types/:id failed:', error);
      res.status(500).json({ error: 'Failed to update vehicle document type' });
    }
  }
);

// ==================== 2. VEHICLE DOCS. EXPIRY WORKSPACE ====================

vehicleDocsRouter.get(
  '/vehicles/:vehicleId',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const vehicleId = Number(req.params.vehicleId);
      if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
        return res.status(400).json({ error: 'Invalid vehicle ID' });
      }
      const cid = req.companyId!;

      const [vehicle] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, vehicleId), eq(vehicles.companyId, cid)))
        .limit(1);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

      const allTypes = await ensureDefaultVehicleDocTypes(cid);
      const savedDocs = await db
        .select()
        .from(vehicleDocuments)
        .where(
          and(
            eq(vehicleDocuments.companyId, cid),
            eq(vehicleDocuments.vehicleId, vehicleId)
          )
        )
        .orderBy(desc(vehicleDocuments.updatedAt), desc(vehicleDocuments.id));

      // Fetch attachment metadata (no base64 payload)
      const attachedIds = Array.from(
        new Set(savedDocs.map((d) => d.attachmentDocId).filter((id): id is number => Boolean(id)))
      );
      const attachmentMetaMap = new Map<number, VehicleAttachmentMeta>();

      if (attachedIds.length > 0) {
        const metaRows = await db
          .select({
            id: documents.id,
            fileName: documents.fileName,
            mimeType: documents.mimeType,
            sizeBytes: documents.sizeBytes,
            docCategory: documents.docCategory,
            createdAt: documents.createdAt,
          })
          .from(documents)
          .where(and(eq(documents.companyId, cid), inArray(documents.id, attachedIds)));

        for (const m of metaRows) {
          attachmentMetaMap.set(m.id, {
            id: m.id,
            fileName: m.fileName,
            mimeType: m.mimeType,
            sizeBytes: m.sizeBytes,
            docCategory: m.docCategory,
            createdAt: m.createdAt.toISOString(),
          });
        }
      }

      // Fetch general vehicle files (RC Book, Calibration Chart, etc.)
      const generalDocRows = await db
        .select({
          id: documents.id,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          sizeBytes: documents.sizeBytes,
          docCategory: documents.docCategory,
          createdAt: documents.createdAt,
        })
        .from(documents)
        .where(
          and(
            eq(documents.companyId, cid),
            eq(documents.entityType, 'VEHICLE_GENERAL'),
            eq(documents.entityId, String(vehicleId))
          )
        )
        .orderBy(desc(documents.createdAt));

      const generalFiles: VehicleAttachmentMeta[] = generalDocRows.map((m) => ({
        id: m.id,
        fileName: m.fileName,
        mimeType: m.mimeType,
        sizeBytes: m.sizeBytes,
        docCategory: m.docCategory,
        createdAt: m.createdAt.toISOString(),
      }));

      // Match saved vehicle_documents to each active document type
      const activeTypes = allTypes.filter((t) => t.isActive);
      const rows: VehicleDocExpiryRow[] = activeTypes.map((dt) => {
        const matched = savedDocs.find(
          (sd) =>
            sd.documentTypeId === dt.id ||
            sd.documentType.trim().toLowerCase() === dt.code.toLowerCase() ||
            (sd.documentName && sd.documentName.trim().toLowerCase() === dt.name.toLowerCase())
        );

        const expiryDate = matched
          ? matched.expiryDate || ''
          : getLegacyExpiryFallback(vehicle, dt.code);
        const info = computeDocExpiryInfo(expiryDate);
        const attId = matched?.attachmentDocId ?? null;

        return {
          id: matched?.id ?? null,
          documentTypeId: dt.id,
          documentType: dt.code,
          documentName: dt.name,
          agency: matched?.issuingAuthority || '',
          renewalAmount: matched && Number(matched.renewalCost || 0) > 0 ? String(matched.renewalCost) : '',
          startDate: matched?.issueDate || '',
          expiryDate,
          expiryKm: matched?.expiryKm ? String(matched.expiryKm) : '',
          expiryHours: matched?.expiryHours ? String(matched.expiryHours) : '',
          description: matched?.remarks || '',
          attachmentDocId: attId,
          attachment: attId ? attachmentMetaMap.get(attId) || null : null,
          daysRemaining: info.daysRemaining,
          status: info.status,
        };
      });

      res.json({
        vehicle: {
          id: vehicle.id,
          registrationNumber: vehicle.registrationNumber,
          vehicleType: vehicle.vehicleType,
          ownerName: vehicle.ownerName,
        },
        insurance: {
          insuranceType: vehicle.insuranceType || '',
          idvInsurance: vehicle.idvInsurance ? String(vehicle.idvInsurance) : '',
          insurancePolicyNumber: vehicle.insurancePolicyNumber || '',
          insuranceCompany: vehicle.insuranceCompany || '',
        },
        rows,
        generalFiles,
        allTypes,
      });
    } catch (error) {
      console.error('[VehicleDocs API] GET /vehicles/:vehicleId failed:', error);
      res.status(500).json({ error: 'Failed to load vehicle document expiry details' });
    }
  }
);

const saveDocsExpirySchema = z.object({
  rows: z.array(
    z.object({
      id: z.number().int().positive().nullable().optional(),
      documentTypeId: z.number().int().positive(),
      documentType: z.string().trim().min(1).max(80),
      documentName: z.string().trim().min(1).max(120),
      agency: z.string().trim().max(160).optional().default(''),
      renewalAmount: z.union([z.string(), z.number()]).optional().default(''),
      startDate: z.string().trim().max(30).optional().default(''),
      expiryDate: z.string().trim().max(30).optional().default(''),
      expiryKm: z.union([z.string(), z.number()]).optional().default(''),
      expiryHours: z.union([z.string(), z.number()]).optional().default(''),
      description: z.string().trim().max(500).optional().default(''),
      attachmentDocId: z.number().int().positive().nullable().optional(),
    })
  ),
  insurance: z
    .object({
      insuranceType: z.string().trim().max(80).optional().default(''),
      idvInsurance: z.union([z.string(), z.number()]).optional().default(''),
      insurancePolicyNumber: z.string().trim().max(120).optional().default(''),
      insuranceCompany: z.string().trim().max(160).optional().default(''),
    })
    .optional(),
});

vehicleDocsRouter.put(
  '/vehicles/:vehicleId',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const vehicleId = Number(req.params.vehicleId);
      if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
        return res.status(400).json({ error: 'Invalid vehicle ID' });
      }
      const data = saveDocsExpirySchema.parse(req.body);
      const cid = req.companyId!;

      const [vehicle] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, vehicleId), eq(vehicles.companyId, cid)))
        .limit(1);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

      // Validate all referenced documentTypeIds and attachmentDocIds belong to this company
      const typeRows = await ensureDefaultVehicleDocTypes(cid);
      const typeMap = new Map(typeRows.map((t) => [t.id, t]));

      const candidateAttIds = Array.from(
        new Set(data.rows.map((r) => r.attachmentDocId).filter((id): id is number => Boolean(id)))
      );
      const validAttIds = new Set<number>();
      if (candidateAttIds.length > 0) {
        const attRows = await db
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.companyId, cid), inArray(documents.id, candidateAttIds)));
        attRows.forEach((a) => validAttIds.add(a.id));
      }

      const existingDocs = await db
        .select()
        .from(vehicleDocuments)
        .where(
          and(
            eq(vehicleDocuments.companyId, cid),
            eq(vehicleDocuments.vehicleId, vehicleId)
          )
        );

      const vehicleSummaryPatch: Record<string, unknown> = {
        updatedAt: new Date(),
      };

      if (data.insurance) {
        vehicleSummaryPatch.insuranceType = data.insurance.insuranceType || null;
        vehicleSummaryPatch.idvInsurance = cleanNumStr(data.insurance.idvInsurance);
        vehicleSummaryPatch.insurancePolicyNumber = data.insurance.insurancePolicyNumber || null;
        vehicleSummaryPatch.insuranceCompany = data.insurance.insuranceCompany || null;
      }

      await db.transaction(async (tx) => {
        for (const row of data.rows) {
          const dt = typeMap.get(row.documentTypeId);
          if (!dt) continue;

          const startDate = row.startDate?.trim() || null;
          const expiryDate = row.expiryDate?.trim() || null;
          const agency = row.agency?.trim() || null;
          const description = row.description?.trim() || null;
          const renewalCost = cleanNumStr(row.renewalAmount) || '0.00';
          const expiryKm = cleanNumStr(row.expiryKm);
          const expiryHours = cleanNumStr(row.expiryHours);
          const attId =
            row.attachmentDocId && validAttIds.has(row.attachmentDocId)
              ? row.attachmentDocId
              : null;

          const info = computeDocExpiryInfo(expiryDate);
          const dbStatus = info.status === 'not_set' ? 'valid' : info.status;

          const hasAnyContent = Boolean(
            agency ||
              startDate ||
              expiryDate ||
              Number(renewalCost) > 0 ||
              expiryKm ||
              expiryHours ||
              description ||
              attId
          );

          const matched = existingDocs.find(
            (ed) =>
              (row.id && ed.id === row.id) ||
              ed.documentTypeId === dt.id ||
              ed.documentType.trim().toLowerCase() === dt.code.toLowerCase()
          );

          if (matched) {
            await tx
              .update(vehicleDocuments)
              .set({
                documentTypeId: dt.id,
                documentType: dt.code,
                documentName: dt.name,
                issuingAuthority: agency,
                issueDate: startDate,
                expiryDate,
                expiryKm,
                expiryHours,
                renewalCost,
                remarks: description,
                attachmentDocId: attId,
                status: dbStatus,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(vehicleDocuments.id, matched.id),
                  eq(vehicleDocuments.companyId, cid)
                )
              );
          } else if (hasAnyContent) {
            await tx.insert(vehicleDocuments).values({
              companyId: cid,
              vehicleId,
              documentTypeId: dt.id,
              documentType: dt.code,
              documentName: dt.name,
              documentNumber: '',
              issuingAuthority: agency,
              issueDate: startDate,
              expiryDate,
              expiryKm,
              expiryHours,
              renewalCost,
              remarks: description,
              attachmentDocId: attId,
              status: dbStatus,
            });
          }

          // Keep core summary dates on vehicles table in sync
          if (dt.code === 'insurance') vehicleSummaryPatch.insuranceExpiry = expiryDate;
          if (dt.code === 'fitness') vehicleSummaryPatch.fitnessExpiry = expiryDate;
          if (dt.code === 'puc') vehicleSummaryPatch.pucExpiry = expiryDate;
          if (dt.code === 'national_permit' && expiryDate) {
            vehicleSummaryPatch.permitExpiry = expiryDate;
          } else if (dt.code === 'gujarat_permit' && expiryDate && !vehicleSummaryPatch.permitExpiry) {
            vehicleSummaryPatch.permitExpiry = expiryDate;
          }
        }

        await tx
          .update(vehicles)
          .set(vehicleSummaryPatch)
          .where(and(eq(vehicles.id, vehicleId), eq(vehicles.companyId, cid)));
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'vehicle_docs_expiry',
        entityId: vehicleId,
        summary: `Updated Docs. Expiry & Insurance details for vehicle ${vehicle.registrationNumber}`,
      });

      res.json({ ok: true, vehicleId });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Validation error' });
      }
      console.error('[VehicleDocs API] PUT /vehicles/:vehicleId failed:', error);
      res.status(500).json({ error: 'Failed to save vehicle document expiry details' });
    }
  }
);

// ==================== 3. REAL PERSISTENT PDF / IMAGE FILE STORAGE ====================

const uploadFileSchema = z.object({
  scope: z.enum(['doc_expiry', 'general']).default('doc_expiry'),
  documentTypeId: z.number().int().positive().nullable().optional(),
  docCategory: z.string().trim().min(1).max(80).default('Vehicle Document'),
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().min(3).max(80),
  dataBase64: z.string().min(8),
});

vehicleDocsRouter.post(
  '/vehicles/:vehicleId/files',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const vehicleId = Number(req.params.vehicleId);
      if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
        return res.status(400).json({ error: 'Invalid vehicle ID' });
      }
      const data = uploadFileSchema.parse(req.body);
      const cid = req.companyId!;

      if (!ALLOWED_MIME_TYPES.has(data.mimeType)) {
        return res
          .status(400)
          .json({ error: 'Only PDF, PNG, JPEG, and WebP files are allowed.' });
      }

      const [vehicle] = await db
        .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(and(eq(vehicles.id, vehicleId), eq(vehicles.companyId, cid)))
        .limit(1);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

      const cleanBase64 = data.dataBase64.includes(',')
        ? data.dataBase64.split(',')[1]
        : data.dataBase64;
      const decodedBuf = Buffer.from(cleanBase64, 'base64');
      if (decodedBuf.length === 0) {
        return res.status(400).json({ error: 'Uploaded file appears to be empty.' });
      }
      if (decodedBuf.length > MAX_FILE_BYTES) {
        return res.status(400).json({ error: 'File exceeds the 8 MB maximum upload size.' });
      }
      if (!validateFileMagicBytes(decodedBuf, data.mimeType)) {
        return res.status(400).json({
          error: 'File content does not match the declared PDF or image format.',
        });
      }

      const safeFileName = sanitizeFileName(data.fileName);

      let targetDocType: typeof vehicleDocumentTypes.$inferSelect | null = null;
      if (data.scope === 'doc_expiry' && data.documentTypeId) {
        const [dt] = await db
          .select()
          .from(vehicleDocumentTypes)
          .where(
            and(
              eq(vehicleDocumentTypes.id, data.documentTypeId),
              eq(vehicleDocumentTypes.companyId, cid)
            )
          )
          .limit(1);
        if (!dt) return res.status(404).json({ error: 'Document type not found' });
        targetDocType = dt;
      }

      const [createdDoc] = await db
        .insert(documents)
        .values({
          companyId: cid,
          entityType: data.scope === 'general' ? 'VEHICLE_GENERAL' : 'VEHICLE_DOC',
          entityId: String(vehicleId),
          docCategory: targetDocType ? targetDocType.name : data.docCategory,
          fileName: safeFileName,
          mimeType: data.mimeType,
          sizeBytes: decodedBuf.length,
          dataBase64: cleanBase64,
          uploadedBy: req.dbUser!.id,
        })
        .returning({
          id: documents.id,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          sizeBytes: documents.sizeBytes,
          docCategory: documents.docCategory,
          createdAt: documents.createdAt,
        });

      let vehicleDocId: number | null = null;
      if (targetDocType) {
        const existingDocs = await db
          .select()
          .from(vehicleDocuments)
          .where(
            and(
              eq(vehicleDocuments.companyId, cid),
              eq(vehicleDocuments.vehicleId, vehicleId)
            )
          );
        const matched = existingDocs.find(
          (ed) =>
            ed.documentTypeId === targetDocType!.id ||
            ed.documentType.trim().toLowerCase() === targetDocType!.code.toLowerCase()
        );

        if (matched) {
          const oldAttId = matched.attachmentDocId;
          await db
            .update(vehicleDocuments)
            .set({
              documentTypeId: targetDocType.id,
              documentType: targetDocType.code,
              documentName: targetDocType.name,
              attachmentDocId: createdDoc.id,
              updatedAt: new Date(),
            })
            .where(and(eq(vehicleDocuments.id, matched.id), eq(vehicleDocuments.companyId, cid)));
          vehicleDocId = matched.id;

          // Clean up replaced previous attachment if any
          if (oldAttId && oldAttId !== createdDoc.id) {
            await db
              .delete(documents)
              .where(
                and(
                  eq(documents.id, oldAttId),
                  eq(documents.companyId, cid),
                  eq(documents.entityType, 'VEHICLE_DOC')
                )
              );
          }
        } else {
          const [inserted] = await db
            .insert(vehicleDocuments)
            .values({
              companyId: cid,
              vehicleId,
              documentTypeId: targetDocType.id,
              documentType: targetDocType.code,
              documentName: targetDocType.name,
              documentNumber: '',
              attachmentDocId: createdDoc.id,
              status: 'valid',
            })
            .returning({ id: vehicleDocuments.id });
          vehicleDocId = inserted.id;
        }
      }

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPLOAD',
        entityType: 'vehicle_document_file',
        entityId: `${vehicleId}:${createdDoc.id}`,
        summary: `Uploaded "${safeFileName}" (${createdDoc.docCategory}) for vehicle ${vehicle.registrationNumber}`,
      });

      res.status(201).json({
        vehicleDocId,
        attachment: {
          id: createdDoc.id,
          fileName: createdDoc.fileName,
          mimeType: createdDoc.mimeType,
          sizeBytes: createdDoc.sizeBytes,
          docCategory: createdDoc.docCategory,
          createdAt: createdDoc.createdAt.toISOString(),
        },
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid upload payload' });
      }
      console.error('[VehicleDocs API] POST /vehicles/:vehicleId/files failed:', error);
      res.status(500).json({ error: 'Failed to upload vehicle document file' });
    }
  }
);

vehicleDocsRouter.get(
  '/files/:docId',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      const hasAccess =
        perms.includes('masters.view') || perms.includes('dashboard.view');
      if (!hasAccess) {
        return res.status(403).json({ error: 'Permission denied to view vehicle documents.' });
      }

      const docId = Number(req.params.docId);
      if (!Number.isInteger(docId) || docId <= 0) {
        return res.status(400).json({ error: 'Invalid document file ID' });
      }
      const cid = req.companyId!;

      const [doc] = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, docId),
            eq(documents.companyId, cid),
            inArray(documents.entityType, ['VEHICLE_DOC', 'VEHICLE_GENERAL'])
          )
        )
        .limit(1);

      if (!doc) return res.status(404).json({ error: 'Uploaded document file not found' });

      res.json({
        id: doc.id,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        docCategory: doc.docCategory,
        dataBase64: doc.dataBase64,
        createdAt: doc.createdAt.toISOString(),
      });
    } catch (error) {
      console.error('[VehicleDocs API] GET /files/:docId failed:', error);
      res.status(500).json({ error: 'Failed to retrieve document file' });
    }
  }
);

vehicleDocsRouter.delete(
  '/files/:docId',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const docId = Number(req.params.docId);
      if (!Number.isInteger(docId) || docId <= 0) {
        return res.status(400).json({ error: 'Invalid document file ID' });
      }
      const cid = req.companyId!;

      const [existing] = await db
        .select({
          id: documents.id,
          fileName: documents.fileName,
          entityId: documents.entityId,
          docCategory: documents.docCategory,
        })
        .from(documents)
        .where(
          and(
            eq(documents.id, docId),
            eq(documents.companyId, cid),
            inArray(documents.entityType, ['VEHICLE_DOC', 'VEHICLE_GENERAL'])
          )
        )
        .limit(1);

      if (!existing) return res.status(404).json({ error: 'Document file not found' });

      await db.transaction(async (tx) => {
        await tx
          .update(vehicleDocuments)
          .set({ attachmentDocId: null, updatedAt: new Date() })
          .where(
            and(
              eq(vehicleDocuments.companyId, cid),
              eq(vehicleDocuments.attachmentDocId, docId)
            )
          );
        await tx
          .delete(documents)
          .where(and(eq(documents.id, docId), eq(documents.companyId, cid)));
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'vehicle_document_file',
        entityId: `${existing.entityId}:${docId}`,
        summary: `Removed uploaded file "${existing.fileName}" (${existing.docCategory})`,
      });

      res.json({ deletedId: docId });
    } catch (error) {
      console.error('[VehicleDocs API] DELETE /files/:docId failed:', error);
      res.status(500).json({ error: 'Failed to delete document file' });
    }
  }
);

// ==================== 4. LIVE DASHBOARD EXPIRY ALERTS & FULL EXPIRY REPORT ====================

async function buildCompanyVehicleDocExpiryDataset(companyId: number) {
  const [allTypes, companyVehicles, savedDocs] = await Promise.all([
    ensureDefaultVehicleDocTypes(companyId),
    db
      .select()
      .from(vehicles)
      .where(eq(vehicles.companyId, companyId))
      .orderBy(asc(vehicles.registrationNumber)),
    db
      .select()
      .from(vehicleDocuments)
      .where(eq(vehicleDocuments.companyId, companyId)),
  ]);

  const attIds = Array.from(
    new Set(savedDocs.map((d) => d.attachmentDocId).filter((id): id is number => Boolean(id)))
  );
  const attMap = new Map<number, { fileName: string; mimeType: string }>();
  if (attIds.length > 0) {
    const attRows = await db
      .select({ id: documents.id, fileName: documents.fileName, mimeType: documents.mimeType })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), inArray(documents.id, attIds)));
    for (const a of attRows) {
      attMap.set(a.id, { fileName: a.fileName, mimeType: a.mimeType });
    }
  }

  const activeTypes = allTypes.filter((t) => t.isActive);
  const docsByVehicle = new Map<number, typeof savedDocs>();
  for (const sd of savedDocs) {
    const arr = docsByVehicle.get(sd.vehicleId) || [];
    arr.push(sd);
    docsByVehicle.set(sd.vehicleId, arr);
  }

  const reportRows: VehicleDocExpiryReportRow[] = [];
  const alerts: VehicleDocExpiryAlertItem[] = [];

  for (const veh of companyVehicles) {
    const vDocs = docsByVehicle.get(veh.id) || [];
    const consumedDocIds = new Set<number>();

    for (const dt of activeTypes) {
      const matched = vDocs.find(
        (sd) =>
          sd.documentTypeId === dt.id ||
          sd.documentType.trim().toLowerCase() === dt.code.toLowerCase() ||
          (sd.documentName && sd.documentName.trim().toLowerCase() === dt.name.toLowerCase())
      );
      if (matched) consumedDocIds.add(matched.id);

      const expiryDate = matched
        ? matched.expiryDate || ''
        : getLegacyExpiryFallback(veh, dt.code);
      const startDate = matched?.issueDate || '';
      const agency = matched?.issuingAuthority || '';
      const renewalAmount = Number(matched?.renewalCost || 0);
      const attId = matched?.attachmentDocId ?? null;
      const attInfo = attId ? attMap.get(attId) : null;

      // Include in report if a record or expiry date or attachment exists
      const hasData = Boolean(
        expiryDate || startDate || agency || renewalAmount > 0 || attId || matched?.remarks
      );
      if (!hasData) continue;

      const info = computeDocExpiryInfo(expiryDate);

      reportRows.push({
        rowKey: `${veh.id}-${dt.id}`,
        vehicleId: veh.id,
        registrationNumber: veh.registrationNumber,
        vehicleType: veh.vehicleType,
        ownershipType: veh.ownershipType,
        documentId: matched?.id ?? null,
        documentTypeId: dt.id,
        documentType: dt.code,
        documentName: dt.name,
        agency,
        startDate,
        expiryDate,
        expiryKm: matched?.expiryKm ? String(matched.expiryKm) : '',
        expiryHours: matched?.expiryHours ? String(matched.expiryHours) : '',
        renewalAmount,
        description: matched?.remarks || '',
        daysRemaining: info.daysRemaining,
        status: info.status,
        attachmentDocId: attId,
        attachmentFileName: attInfo?.fileName ?? null,
        attachmentMimeType: attInfo?.mimeType ?? null,
      });

      if (info.daysRemaining !== null && info.daysRemaining <= 30 && veh.status !== 'inactive') {
        alerts.push({
          vehicleId: veh.id,
          registrationNumber: veh.registrationNumber,
          vehicleType: veh.vehicleType,
          documentId: matched?.id ?? null,
          documentTypeId: dt.id,
          documentName: dt.name,
          agency,
          expiryDate,
          daysRemaining: info.daysRemaining,
          renewalAmount,
          severity:
            info.daysRemaining < 0
              ? 'expired'
              : info.daysRemaining <= 15
              ? 'urgent_15'
              : 'warning_30',
          attachmentDocId: attId,
        });
      }
    }

    // Include any legacy/extra saved vehicle_documents whose type was not matched above
    for (const extra of vDocs) {
      if (consumedDocIds.has(extra.id)) continue;
      const expiryDate = extra.expiryDate || '';
      const info = computeDocExpiryInfo(expiryDate);
      const attId = extra.attachmentDocId ?? null;
      const attInfo = attId ? attMap.get(attId) : null;
      const docName =
        extra.documentName ||
        extra.documentType
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());

      reportRows.push({
        rowKey: `${veh.id}-extra-${extra.id}`,
        vehicleId: veh.id,
        registrationNumber: veh.registrationNumber,
        vehicleType: veh.vehicleType,
        ownershipType: veh.ownershipType,
        documentId: extra.id,
        documentTypeId: extra.documentTypeId,
        documentType: extra.documentType,
        documentName: docName,
        agency: extra.issuingAuthority || '',
        startDate: extra.issueDate || '',
        expiryDate,
        expiryKm: extra.expiryKm ? String(extra.expiryKm) : '',
        expiryHours: extra.expiryHours ? String(extra.expiryHours) : '',
        renewalAmount: Number(extra.renewalCost || 0),
        description: extra.remarks || '',
        daysRemaining: info.daysRemaining,
        status: info.status,
        attachmentDocId: attId,
        attachmentFileName: attInfo?.fileName ?? null,
        attachmentMimeType: attInfo?.mimeType ?? null,
      });

      if (info.daysRemaining !== null && info.daysRemaining <= 30 && veh.status !== 'inactive') {
        alerts.push({
          vehicleId: veh.id,
          registrationNumber: veh.registrationNumber,
          vehicleType: veh.vehicleType,
          documentId: extra.id,
          documentTypeId: extra.documentTypeId,
          documentName: docName,
          agency: extra.issuingAuthority || '',
          expiryDate,
          daysRemaining: info.daysRemaining,
          renewalAmount: Number(extra.renewalCost || 0),
          severity:
            info.daysRemaining < 0
              ? 'expired'
              : info.daysRemaining <= 15
              ? 'urgent_15'
              : 'warning_30',
          attachmentDocId: attId,
        });
      }
    }
  }

  // Sort report rows: expired first, then soonest expiry, then valid, then not_set
  reportRows.sort((a, b) => {
    const da = a.daysRemaining ?? 999999;
    const dbVal = b.daysRemaining ?? 999999;
    if (da !== dbVal) return da - dbVal;
    return a.registrationNumber.localeCompare(b.registrationNumber);
  });

  alerts.sort((a, b) => a.daysRemaining - b.daysRemaining);

  const expiredCount = alerts.filter((a) => a.daysRemaining < 0).length;
  const expiring15Count = alerts.filter((a) => a.daysRemaining >= 0 && a.daysRemaining <= 15).length;
  const expiring30Count = alerts.filter((a) => a.daysRemaining > 15 && a.daysRemaining <= 30).length;

  return {
    allTypes,
    companyVehicles,
    reportRows,
    alerts,
    expiredCount,
    expiring15Count,
    expiring30Count,
  };
}

vehicleDocsRouter.get(
  '/dashboard-alerts',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      const hasAccess =
        perms.includes('dashboard.view') || perms.includes('masters.view');
      if (!hasAccess) return res.status(403).json({ error: 'Permission denied' });

      const ds = await buildCompanyVehicleDocExpiryDataset(req.companyId!);
      res.json({
        expiredCount: ds.expiredCount,
        expiring15Count: ds.expiring15Count,
        expiring30Count: ds.expiring30Count,
        totalUrgentCount: ds.alerts.length,
        alerts: ds.alerts.slice(0, 40),
      });
    } catch (error) {
      console.error('[VehicleDocs API] GET /dashboard-alerts failed:', error);
      res.status(500).json({ error: 'Failed to load vehicle document expiry alerts' });
    }
  }
);

vehicleDocsRouter.get(
  '/report',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      const hasAccess =
        perms.includes('dashboard.view') || perms.includes('masters.view');
      if (!hasAccess) return res.status(403).json({ error: 'Permission denied' });

      const ds = await buildCompanyVehicleDocExpiryDataset(req.companyId!);
      const expiredCount = ds.reportRows.filter((r) => r.status === 'expired').length;
      const expiringSoonCount = ds.reportRows.filter((r) => r.status === 'expiring_soon').length;
      const validCount = ds.reportRows.filter((r) => r.status === 'valid').length;
      const totalRenewalAmount = ds.reportRows.reduce((s, r) => s + r.renewalAmount, 0);
      const withPdfCount = ds.reportRows.filter((r) => Boolean(r.attachmentDocId)).length;

      res.json({
        summary: {
          totalTracked: ds.reportRows.length,
          expiredCount,
          expiring15Count: ds.expiring15Count,
          expiring30Count: ds.expiring30Count,
          expiringSoonCount,
          validCount,
          totalRenewalAmount,
          withPdfCount,
        },
        vehicles: ds.companyVehicles.map((v) => ({
          id: v.id,
          registrationNumber: v.registrationNumber,
          vehicleType: v.vehicleType,
        })),
        documentTypes: ds.allTypes,
        rows: ds.reportRows,
      });
    } catch (error) {
      console.error('[VehicleDocs API] GET /report failed:', error);
      res.status(500).json({ error: 'Failed to load vehicle document expiry report' });
    }
  }
);
