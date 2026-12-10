import { Router } from 'express';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  customModuleAttachments,
  customModuleChildRows,
  customModuleFields,
  customModulePermissions,
  customModuleRecords,
  customModules,
} from '../db/schema.ts';
import { ConflictError, logAudit } from '../db/erp-repo.ts';
import { AuthRequest } from '../middleware/auth.ts';
import {
  BUILTIN_LOOKUP_SOURCES,
  CustomModuleListConfig,
  CustomModulePermissionSet,
  formatCustomRecordNumber,
  LookupTargetSource,
} from '../shared/dev-tools-types.ts';
import {
  assertNoCustomModuleDependents,
  getEffectiveCustomModulePermissions,
  getLookupOptionsForSource,
  isCompanyOwnerRequest,
  loadChildTablesForModules,
  loadRecordDetailsHydration,
  resolveLookupMapsForRecords,
  syncListConfigWithFields,
  validateAndNormalizeRecordData,
} from './custom-module-service.ts';
import {
  ApprovalLockedError,
  assertRecordNotPendingApproval,
  detectStatusFieldChanged,
  evaluateAndTriggerApproval,
  runSafeAutomationsForCustomRecord,
} from './phase3-engine.ts';

export const customModulesRouter = Router();

const ALLOWED_ATTACHMENT_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4 MB

// ==================== ACCESSIBLE CUSTOM MODULES FOR SIDEBAR & SHELL ====================
customModulesRouter.get('/accessible', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const userId = req.dbUser!.id;
    const isOwner = isCompanyOwnerRequest(req);

    const mods = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.companyId, cid), eq(customModules.status, 'active')))
      .orderBy(asc(customModules.name));

    if (mods.length === 0) return res.json([]);
    const modIds = mods.map((m) => m.id);

    const [fields, childTables, userPerms] = await Promise.all([
      db
        .select()
        .from(customModuleFields)
        .where(
          and(
            eq(customModuleFields.companyId, cid),
            inArray(customModuleFields.moduleId, modIds)
          )
        )
        .orderBy(asc(customModuleFields.sortOrder), asc(customModuleFields.id)),
      loadChildTablesForModules(cid, modIds),
      isOwner
        ? Promise.resolve([])
        : db
            .select()
            .from(customModulePermissions)
            .where(
              and(
                eq(customModulePermissions.companyId, cid),
                eq(customModulePermissions.userId, userId),
                inArray(customModulePermissions.moduleId, modIds)
              )
            ),
    ]);

    const permMap = new Map(userPerms.map((p) => [p.moduleId, p]));

    const accessible = mods
      .map((m) => {
        const perm: CustomModulePermissionSet | null = isOwner
          ? {
              canView: true,
              canCreate: true,
              canEdit: true,
              canDelete: true,
              canPrint: true,
              canExport: true,
              canUploadAttachments: true,
            }
          : permMap.get(m.id)
          ? {
              canView: permMap.get(m.id)!.canView,
              canCreate: permMap.get(m.id)!.canCreate,
              canEdit: permMap.get(m.id)!.canEdit,
              canDelete: permMap.get(m.id)!.canDelete,
              canPrint: permMap.get(m.id)!.canPrint,
              canExport: permMap.get(m.id)!.canExport,
              canUploadAttachments: Boolean(permMap.get(m.id)!.canUploadAttachments),
            }
          : null;

        if (!perm || !perm.canView) return null;

        const modFields = fields.filter((f) => f.moduleId === m.id);
        const modTables = childTables.filter((t) => t.moduleId === m.id);
        return {
          ...m,
          listConfig: syncListConfigWithFields(
            m.listConfig as CustomModuleListConfig | null,
            modFields
          ),
          fields: modFields,
          childTables: modTables,
          permissions: perm,
        };
      })
      .filter(Boolean);

    res.json(accessible);
  } catch (error) {
    console.error('[CustomModules API] GET /accessible error:', error);
    res.status(500).json({ error: 'Failed to load accessible custom modules' });
  }
});

// Helper to load active module + check view/action permission
async function loadAuthorizedModule(
  req: AuthRequest,
  moduleKey: string,
  requiredAction: keyof CustomModulePermissionSet
) {
  const cid = req.companyId!;
  const [mod] = await db
    .select()
    .from(customModules)
    .where(and(eq(customModules.companyId, cid), eq(customModules.moduleKey, moduleKey)))
    .limit(1);

  if (!mod || mod.status !== 'active') {
    return { ok: false as const, errorStatus: 404, error: 'Custom module not found or inactive.' };
  }

  const permissions = await getEffectiveCustomModulePermissions({
    companyId: cid,
    moduleId: mod.id,
    userId: req.dbUser!.id,
    isOwner: isCompanyOwnerRequest(req),
  });

  if (!permissions[requiredAction]) {
    return {
      ok: false as const,
      errorStatus: 403,
      error: `You do not have permission for this action in "${mod.name}".`,
    };
  }

  const [fields, childTables] = await Promise.all([
    db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, mod.id)))
      .orderBy(asc(customModuleFields.sortOrder), asc(customModuleFields.id)),
    loadChildTablesForModules(cid, [mod.id]),
  ]);

  return { ok: true as const, mod, fields, childTables, permissions };
}

// ==================== LOOKUP OPTIONS (TENANT-ISOLATED) ====================
customModulesRouter.get('/:moduleKey/lookup-options', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canView');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    const source = typeof req.query.source === 'string' ? req.query.source.trim() : '';
    const displayField =
      typeof req.query.displayField === 'string' ? req.query.displayField.trim() : undefined;

    const builtinSet = new Set<string>(BUILTIN_LOOKUP_SOURCES.map((s) => s.sourceKey));
    if (!builtinSet.has(source) && !source.startsWith('custom:')) {
      return res.status(400).json({ error: 'Invalid lookup source.' });
    }

    if (source.startsWith('custom:')) {
      const targetKey = source.slice('custom:'.length);
      const [targetMod] = await db
        .select({ id: customModules.id })
        .from(customModules)
        .where(
          and(
            eq(customModules.companyId, req.companyId!),
            eq(customModules.moduleKey, targetKey)
          )
        )
        .limit(1);
      if (!targetMod) {
        return res.status(403).json({ error: 'Lookup target module does not belong to this company.' });
      }
    }

    const options = await getLookupOptionsForSource(
      req.companyId!,
      source as LookupTargetSource,
      displayField
    );
    res.json(options);
  } catch (error) {
    console.error('[CustomModules API] lookup-options error:', error);
    res.status(500).json({ error: 'Failed to load lookup options' });
  }
});

// ==================== TENANT-ISOLATED ATTACHMENTS ====================
customModulesRouter.post('/:moduleKey/attachments', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canUploadAttachments');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    if (!authMod.permissions.canCreate && !authMod.permissions.canEdit) {
      return res.status(403).json({ error: 'Create or edit permission is required to upload attachments.' });
    }

    const schema = z.object({
      fieldKey: z.string().trim().min(1).max(60),
      recordId: z.coerce.number().int().positive().optional().nullable(),
      fileName: z.string().trim().min(1).max(160),
      mimeType: z.string().trim().min(3).max(80),
      dataBase64: z.string().min(8),
    });
    const parsed = schema.parse(req.body);

    const fieldExists = authMod.fields.some(
      (f) => f.fieldKey === parsed.fieldKey && f.fieldType === 'attachment' && f.status === 'active'
    );
    if (!fieldExists) {
      return res.status(400).json({ error: `Attachment field "${parsed.fieldKey}" does not exist on this module.` });
    }

    if (!ALLOWED_ATTACHMENT_MIME.has(parsed.mimeType)) {
      return res.status(400).json({ error: 'Only PNG, JPEG, WebP images and PDF files are permitted.' });
    }

    const cleanBase64 = parsed.dataBase64.includes(',')
      ? parsed.dataBase64.split(',')[1]
      : parsed.dataBase64;
    const sizeBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (sizeBytes > MAX_ATTACHMENT_BYTES) {
      return res.status(400).json({ error: 'File exceeds the 4 MB upload limit.' });
    }

    if (parsed.recordId) {
      const [rec] = await db
        .select({ id: customModuleRecords.id })
        .from(customModuleRecords)
        .where(
          and(
            eq(customModuleRecords.id, parsed.recordId),
            eq(customModuleRecords.moduleId, authMod.mod.id),
            eq(customModuleRecords.companyId, req.companyId!)
          )
        )
        .limit(1);
      if (!rec) {
        return res.status(404).json({ error: 'Target record not found in this company.' });
      }
    }

    const [created] = await db
      .insert(customModuleAttachments)
      .values({
        companyId: req.companyId!,
        moduleId: authMod.mod.id,
        recordId: parsed.recordId ?? null,
        fieldKey: parsed.fieldKey,
        fileName: parsed.fileName.replace(/[^\w.\-\s()]/g, '_'),
        mimeType: parsed.mimeType,
        sizeBytes,
        dataBase64: cleanBase64,
        uploadedBy: req.dbUser!.id,
      })
      .returning({
        id: customModuleAttachments.id,
        moduleId: customModuleAttachments.moduleId,
        recordId: customModuleAttachments.recordId,
        fieldKey: customModuleAttachments.fieldKey,
        fileName: customModuleAttachments.fileName,
        mimeType: customModuleAttachments.mimeType,
        sizeBytes: customModuleAttachments.sizeBytes,
        uploadedBy: customModuleAttachments.uploadedBy,
        createdAt: customModuleAttachments.createdAt,
      });

    res.status(201).json({
      ...created,
      createdAt: created.createdAt.toISOString(),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid attachment payload' });
    }
    console.error('[CustomModules API] POST attachment error:', error);
    res.status(500).json({ error: 'Failed to upload attachment' });
  }
});

customModulesRouter.get('/:moduleKey/attachments/:attId', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canView');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    const attId = Number(req.params.attId);
    if (!Number.isInteger(attId)) return res.status(400).json({ error: 'Invalid attachment ID' });

    const [att] = await db
      .select()
      .from(customModuleAttachments)
      .where(
        and(
          eq(customModuleAttachments.id, attId),
          eq(customModuleAttachments.moduleId, authMod.mod.id),
          eq(customModuleAttachments.companyId, req.companyId!)
        )
      )
      .limit(1);

    if (!att) return res.status(404).json({ error: 'Attachment not found' });

    res.json({
      id: att.id,
      moduleId: att.moduleId,
      recordId: att.recordId,
      fieldKey: att.fieldKey,
      fileName: att.fileName,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      createdAt: att.createdAt.toISOString(),
      dataUrl: `data:${att.mimeType};base64,${att.dataBase64}`,
    });
  } catch (error) {
    console.error('[CustomModules API] GET attachment error:', error);
    res.status(500).json({ error: 'Failed to load attachment' });
  }
});

customModulesRouter.delete('/:moduleKey/attachments/:attId', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canUploadAttachments');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    if (!authMod.permissions.canEdit && !authMod.permissions.canCreate) {
      return res.status(403).json({ error: 'Permission denied to remove attachments.' });
    }
    const attId = Number(req.params.attId);
    if (!Number.isInteger(attId)) return res.status(400).json({ error: 'Invalid attachment ID' });

    const [deleted] = await db
      .delete(customModuleAttachments)
      .where(
        and(
          eq(customModuleAttachments.id, attId),
          eq(customModuleAttachments.moduleId, authMod.mod.id),
          eq(customModuleAttachments.companyId, req.companyId!)
        )
      )
      .returning();

    if (!deleted) return res.status(404).json({ error: 'Attachment not found' });

    if (deleted.recordId) {
      const [rec] = await db
        .select()
        .from(customModuleRecords)
        .where(
          and(
            eq(customModuleRecords.id, deleted.recordId),
            eq(customModuleRecords.companyId, req.companyId!)
          )
        )
        .limit(1);
      if (rec && String(rec.data?.[deleted.fieldKey]) === String(deleted.id)) {
        const nextData = { ...(rec.data || {}), [deleted.fieldKey]: '' };
        await db
          .update(customModuleRecords)
          .set({ data: nextData, updatedBy: req.dbUser!.id, updatedAt: new Date() })
          .where(eq(customModuleRecords.id, rec.id));
      }
    }

    res.json({ deletedId: attId });
  } catch (error) {
    console.error('[CustomModules API] DELETE attachment error:', error);
    res.status(500).json({ error: 'Failed to delete attachment' });
  }
});

// ==================== LIST RECORDS ====================
customModulesRouter.get('/:moduleKey/records', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canView');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    const statusFilter =
      typeof req.query.status === 'string' ? req.query.status : 'active';

    const whereCond =
      statusFilter === 'all'
        ? and(
            eq(customModuleRecords.companyId, req.companyId!),
            eq(customModuleRecords.moduleId, authMod.mod.id)
          )
        : and(
            eq(customModuleRecords.companyId, req.companyId!),
            eq(customModuleRecords.moduleId, authMod.mod.id),
            eq(customModuleRecords.status, statusFilter === 'archived' ? 'archived' : 'active')
          );

    const rows = await db
      .select()
      .from(customModuleRecords)
      .where(whereCond)
      .orderBy(desc(customModuleRecords.id));

    const [lookupMap, hydration] = await Promise.all([
      resolveLookupMapsForRecords(req.companyId!, authMod.fields, rows),
      loadRecordDetailsHydration(
        req.companyId!,
        authMod.mod.id,
        authMod.fields,
        authMod.childTables,
        rows
      ),
    ]);

    const enriched = rows.map((r) => ({
      ...r,
      resolvedLookups: lookupMap.get(r.id) || {},
      childRows: hydration.childRowsMap.get(r.id) || {},
      attachments: hydration.attachmentsMap.get(r.id) || {},
    }));

    res.json({
      module: {
        ...authMod.mod,
        listConfig: syncListConfigWithFields(
          authMod.mod.listConfig as CustomModuleListConfig | null,
          authMod.fields
        ),
        fields: authMod.fields,
        childTables: authMod.childTables,
        permissions: authMod.permissions,
      },
      records: enriched,
    });
  } catch (error) {
    console.error('[CustomModules API] GET records error:', error);
    res.status(500).json({ error: 'Failed to load custom module records' });
  }
});

const childRowInputSchema = z.record(
  z.string(),
  z.array(
    z.object({
      id: z.coerce.number().optional(),
      rowOrder: z.coerce.number().optional(),
      data: z.record(z.string(), z.unknown()).default({}),
    })
  )
);

// ==================== CREATE RECORD ====================
customModulesRouter.post('/:moduleKey/records', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canCreate');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }

    const bodySchema = z.object({
      recordNumber: z.string().trim().max(48).optional(),
      data: z.record(z.string(), z.unknown()).default({}),
      childRows: childRowInputSchema.optional().default({}),
    });
    const parsedBody = bodySchema.parse(req.body);

    const validation = await validateAndNormalizeRecordData({
      companyId: req.companyId!,
      moduleId: authMod.mod.id,
      fields: authMod.fields,
      childTables: authMod.childTables,
      rawInput: parsedBody.data,
      rawChildRows: parsedBody.childRows,
    });
    if (validation.error) {
      return res.status(validation.statusCode || 400).json({ error: validation.error });
    }

    const tableByKey = new Map(authMod.childTables.map((t) => [t.tableKey, t]));

    const created = await db.transaction(async (tx) => {
      const [modFresh] = await tx
        .select()
        .from(customModules)
        .where(
          and(
            eq(customModules.id, authMod.mod.id),
            eq(customModules.companyId, req.companyId!)
          )
        )
        .limit(1);

      let nextSeq = modFresh.nextNumber;
      let assignedNumber = parsedBody.recordNumber
        ? parsedBody.recordNumber.toUpperCase()
        : formatCustomRecordNumber(modFresh.numberPrefix, nextSeq);

      if (!parsedBody.recordNumber) {
        for (let attempt = 0; attempt < 25; attempt++) {
          const dup = await tx
            .select({ id: customModuleRecords.id })
            .from(customModuleRecords)
            .where(
              and(
                eq(customModuleRecords.companyId, req.companyId!),
                eq(customModuleRecords.moduleId, modFresh.id),
                eq(customModuleRecords.recordNumber, assignedNumber)
              )
            )
            .limit(1);
          if (dup.length === 0) break;
          nextSeq += 1;
          assignedNumber = formatCustomRecordNumber(modFresh.numberPrefix, nextSeq);
        }
        await tx
          .update(customModules)
          .set({ nextNumber: nextSeq + 1, updatedAt: new Date() })
          .where(eq(customModules.id, modFresh.id));
      } else {
        const dup = await tx
          .select({ id: customModuleRecords.id })
          .from(customModuleRecords)
          .where(
            and(
              eq(customModuleRecords.companyId, req.companyId!),
              eq(customModuleRecords.moduleId, modFresh.id),
              eq(customModuleRecords.recordNumber, assignedNumber)
            )
          )
          .limit(1);
        if (dup.length > 0) {
          throw new ConflictError(`Duplicate Record Number "${assignedNumber}" already exists.`);
        }
      }

      const [rec] = await tx
        .insert(customModuleRecords)
        .values({
          companyId: req.companyId!,
          moduleId: modFresh.id,
          recordNumber: assignedNumber,
          data: validation.data,
          status: 'active',
          createdBy: req.dbUser!.id,
          updatedBy: req.dbUser!.id,
        })
        .returning();

      for (const [tableKey, rows] of Object.entries(validation.childRows)) {
        const tableDef = tableByKey.get(tableKey);
        if (!tableDef || rows.length === 0) continue;
        await tx.insert(customModuleChildRows).values(
          rows.map((r, idx) => ({
            companyId: req.companyId!,
            moduleId: modFresh.id,
            recordId: rec.id,
            childTableId: tableDef.id,
            tableKey,
            rowOrder: idx + 1,
            data: r.data,
          }))
        );
      }

      if (validation.attachmentIdsToLink.length > 0) {
        await tx
          .update(customModuleAttachments)
          .set({ recordId: rec.id })
          .where(
            and(
              eq(customModuleAttachments.companyId, req.companyId!),
              eq(customModuleAttachments.moduleId, modFresh.id),
              inArray(customModuleAttachments.id, validation.attachmentIdsToLink)
            )
          );
      }

      return rec;
    });

    const [lookupMap, hydration] = await Promise.all([
      resolveLookupMapsForRecords(req.companyId!, authMod.fields, [created]),
      loadRecordDetailsHydration(
        req.companyId!,
        authMod.mod.id,
        authMod.fields,
        authMod.childTables,
        [created]
      ),
    ]);

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: `custom_${authMod.mod.moduleKey}`,
      entityId: created.id,
      summary: `Created ${authMod.mod.name} record ${created.recordNumber}`,
      changes: { after: created.data },
    });

    // Phase 3: Evaluate Approval Rules & Sandboxed Automations
    const summaryParts = authMod.fields
      .filter((f) => f.status === 'active' && f.showInList)
      .slice(0, 3)
      .map((f) => {
        const lk = lookupMap.get(created.id)?.[f.fieldKey];
        const v = lk ? lk.label : created.data?.[f.fieldKey];
        return v !== undefined && v !== null && String(v) !== '' ? `${f.label}: ${v}` : null;
      })
      .filter(Boolean);

    const approvalOutcome = await evaluateAndTriggerApproval({
      companyId: req.companyId!,
      targetType: 'custom_module',
      targetModuleKey: authMod.mod.moduleKey,
      targetModuleName: authMod.mod.name,
      recordId: created.id,
      recordRef: created.recordNumber,
      recordSummary: summaryParts.join(' · ') || `${authMod.mod.name} ${created.recordNumber}`,
      recordValues: { ...(created.data || {}), __recordNumber: created.recordNumber },
      recordSnapshot: { recordNumber: created.recordNumber, data: created.data },
      actor: { id: req.dbUser!.id, email: req.dbUser!.email },
    });

    const autoOutcome = await runSafeAutomationsForCustomRecord({
      companyId: req.companyId!,
      moduleId: authMod.mod.id,
      moduleKey: authMod.mod.moduleKey,
      moduleName: authMod.mod.name,
      triggerEvent: 'on_create',
      record: {
        ...created,
        approvalStatus: approvalOutcome.approvalStatus,
      },
      actor: { id: req.dbUser!.id, email: req.dbUser!.email },
    });

    const finalData = autoOutcome.updatedRecordData || created.data;
    const finalLookupMap = autoOutcome.updatedRecordData
      ? await resolveLookupMapsForRecords(req.companyId!, authMod.fields, [
          { ...created, data: finalData },
        ])
      : lookupMap;

    res.status(201).json({
      ...created,
      data: finalData,
      approvalStatus: approvalOutcome.approvalStatus,
      resolvedLookups: finalLookupMap.get(created.id) || {},
      childRows: hydration.childRowsMap.get(created.id) || {},
      attachments: hydration.attachmentsMap.get(created.id) || {},
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid record payload' });
    }
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[CustomModules API] POST record error:', error);
    res.status(500).json({ error: 'Failed to save custom module record' });
  }
});

// ==================== UPDATE RECORD ====================
customModulesRouter.put('/:moduleKey/records/:recordId', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canEdit');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    const recordId = Number(req.params.recordId);
    if (!Number.isInteger(recordId)) return res.status(400).json({ error: 'Invalid record ID' });

    const [existing] = await db
      .select()
      .from(customModuleRecords)
      .where(
        and(
          eq(customModuleRecords.id, recordId),
          eq(customModuleRecords.moduleId, authMod.mod.id),
          eq(customModuleRecords.companyId, req.companyId!)
        )
      )
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Record not found' });

    // Phase 3: Lock editing while Pending Approval
    assertRecordNotPendingApproval(existing.approvalStatus, `${authMod.mod.name} ${existing.recordNumber}`);

    const bodySchema = z.object({
      data: z.record(z.string(), z.unknown()).default({}),
      childRows: childRowInputSchema.optional(),
    });
    const parsedBody = bodySchema.parse(req.body);

    let effectiveChildInput = parsedBody.childRows;
    if (effectiveChildInput === undefined && authMod.childTables.length > 0) {
      const existingHydration = await loadRecordDetailsHydration(
        req.companyId!,
        authMod.mod.id,
        authMod.fields,
        authMod.childTables,
        [existing]
      );
      effectiveChildInput = existingHydration.childRowsMap.get(existing.id) || {};
    }

    const validation = await validateAndNormalizeRecordData({
      companyId: req.companyId!,
      moduleId: authMod.mod.id,
      fields: authMod.fields,
      childTables: authMod.childTables,
      rawInput: parsedBody.data,
      rawChildRows: effectiveChildInput || {},
      existingData: existing.data || {},
      excludeRecordId: recordId,
    });
    if (validation.error) {
      return res.status(validation.statusCode || 400).json({ error: validation.error });
    }

    const tableByKey = new Map(authMod.childTables.map((t) => [t.tableKey, t]));

    const updated = await db.transaction(async (tx) => {
      const [rec] = await tx
        .update(customModuleRecords)
        .set({
          data: validation.data,
          updatedBy: req.dbUser!.id,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(customModuleRecords.id, recordId),
            eq(customModuleRecords.moduleId, authMod.mod.id),
            eq(customModuleRecords.companyId, req.companyId!)
          )
        )
        .returning();

      if (parsedBody.childRows !== undefined) {
        await tx
          .delete(customModuleChildRows)
          .where(
            and(
              eq(customModuleChildRows.companyId, req.companyId!),
              eq(customModuleChildRows.moduleId, authMod.mod.id),
              eq(customModuleChildRows.recordId, recordId)
            )
          );

        for (const [tableKey, rows] of Object.entries(validation.childRows)) {
          const tableDef = tableByKey.get(tableKey);
          if (!tableDef || rows.length === 0) continue;
          await tx.insert(customModuleChildRows).values(
            rows.map((r, idx) => ({
              companyId: req.companyId!,
              moduleId: authMod.mod.id,
              recordId,
              childTableId: tableDef.id,
              tableKey,
              rowOrder: idx + 1,
              data: r.data,
            }))
          );
        }
      }

      if (validation.attachmentIdsToLink.length > 0) {
        await tx
          .update(customModuleAttachments)
          .set({ recordId })
          .where(
            and(
              eq(customModuleAttachments.companyId, req.companyId!),
              eq(customModuleAttachments.moduleId, authMod.mod.id),
              inArray(customModuleAttachments.id, validation.attachmentIdsToLink)
            )
          );
      }

      return rec;
    });

    const [lookupMap, hydration] = await Promise.all([
      resolveLookupMapsForRecords(req.companyId!, authMod.fields, [updated]),
      loadRecordDetailsHydration(
        req.companyId!,
        authMod.mod.id,
        authMod.fields,
        authMod.childTables,
        [updated]
      ),
    ]);

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: `custom_${authMod.mod.moduleKey}`,
      entityId: updated.id,
      summary: `Updated ${authMod.mod.name} record ${updated.recordNumber}`,
      changes: { before: existing.data, after: updated.data },
    });

    // Phase 3: Re-evaluate approval rules if record was rejected or not yet approved
    let finalApprovalStatus = updated.approvalStatus;
    if (existing.approvalStatus !== 'approved') {
      const summaryParts = authMod.fields
        .filter((f) => f.status === 'active' && f.showInList)
        .slice(0, 3)
        .map((f) => {
          const lk = lookupMap.get(updated.id)?.[f.fieldKey];
          const v = lk ? lk.label : updated.data?.[f.fieldKey];
          return v !== undefined && v !== null && String(v) !== '' ? `${f.label}: ${v}` : null;
        })
        .filter(Boolean);
      const approvalOutcome = await evaluateAndTriggerApproval({
        companyId: req.companyId!,
        targetType: 'custom_module',
        targetModuleKey: authMod.mod.moduleKey,
        targetModuleName: authMod.mod.name,
        recordId: updated.id,
        recordRef: updated.recordNumber,
        recordSummary: summaryParts.join(' · ') || `${authMod.mod.name} ${updated.recordNumber}`,
        recordValues: { ...(updated.data || {}), __recordNumber: updated.recordNumber },
        recordSnapshot: { recordNumber: updated.recordNumber, data: updated.data },
        actor: { id: req.dbUser!.id, email: req.dbUser!.email },
      });
      if (approvalOutcome.triggered) {
        finalApprovalStatus = 'pending';
      }
    }

    // Phase 3: Run safe automations (on_update and optionally on_status_changed)
    const autoUpdateOutcome = await runSafeAutomationsForCustomRecord({
      companyId: req.companyId!,
      moduleId: authMod.mod.id,
      moduleKey: authMod.mod.moduleKey,
      moduleName: authMod.mod.name,
      triggerEvent: 'on_update',
      record: { ...updated, approvalStatus: finalApprovalStatus },
      previousData: existing.data || {},
      actor: { id: req.dbUser!.id, email: req.dbUser!.email },
    });

    let finalData = autoUpdateOutcome.updatedRecordData || updated.data;
    if (detectStatusFieldChanged(authMod.fields, existing.data || {}, finalData || {})) {
      const statusOutcome = await runSafeAutomationsForCustomRecord({
        companyId: req.companyId!,
        moduleId: authMod.mod.id,
        moduleKey: authMod.mod.moduleKey,
        moduleName: authMod.mod.name,
        triggerEvent: 'on_status_changed',
        record: { ...updated, data: finalData, approvalStatus: finalApprovalStatus },
        previousData: existing.data || {},
        actor: { id: req.dbUser!.id, email: req.dbUser!.email },
      });
      if (statusOutcome.updatedRecordData) {
        finalData = statusOutcome.updatedRecordData;
      }
    }

    const finalLookupMap =
      finalData !== updated.data
        ? await resolveLookupMapsForRecords(req.companyId!, authMod.fields, [
            { ...updated, data: finalData },
          ])
        : lookupMap;

    res.json({
      ...updated,
      data: finalData,
      approvalStatus: finalApprovalStatus,
      resolvedLookups: finalLookupMap.get(updated.id) || {},
      childRows: hydration.childRowsMap.get(updated.id) || {},
      attachments: hydration.attachmentsMap.get(updated.id) || {},
    });
  } catch (error) {
    if (error instanceof ApprovalLockedError) {
      return res.status(423).json({ error: error.message });
    }
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid record update payload' });
    }
    console.error('[CustomModules API] PUT record error:', error);
    res.status(500).json({ error: 'Failed to update record' });
  }
});

// ==================== ARCHIVE / RESTORE RECORD ====================
customModulesRouter.patch('/:moduleKey/records/:recordId/archive', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canEdit');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    const recordId = Number(req.params.recordId);
    if (!Number.isInteger(recordId)) return res.status(400).json({ error: 'Invalid record ID' });

    const { status } = z.object({ status: z.enum(['active', 'archived']) }).parse(req.body);

    const [existing] = await db
      .select()
      .from(customModuleRecords)
      .where(
        and(
          eq(customModuleRecords.id, recordId),
          eq(customModuleRecords.moduleId, authMod.mod.id),
          eq(customModuleRecords.companyId, req.companyId!)
        )
      )
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Record not found' });
    assertRecordNotPendingApproval(existing.approvalStatus, `${authMod.mod.name} ${existing.recordNumber}`);

    const [updated] = await db
      .update(customModuleRecords)
      .set({ status, updatedBy: req.dbUser!.id, updatedAt: new Date() })
      .where(
        and(
          eq(customModuleRecords.id, recordId),
          eq(customModuleRecords.moduleId, authMod.mod.id),
          eq(customModuleRecords.companyId, req.companyId!)
        )
      )
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: `custom_${authMod.mod.moduleKey}`,
      entityId: updated.id,
      summary: `${status === 'archived' ? 'Archived' : 'Restored'} ${authMod.mod.name} record ${updated.recordNumber}`,
      changes: { before: { status: existing.status }, after: { status: updated.status } },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof ApprovalLockedError) {
      return res.status(423).json({ error: error.message });
    }
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    res.status(500).json({ error: 'Failed to update record status' });
  }
});

// ==================== DELETE RECORD (WITH REFERENTIAL INTEGRITY GUARD) ====================
customModulesRouter.delete('/:moduleKey/records/:recordId', async (req: AuthRequest, res) => {
  try {
    const authMod = await loadAuthorizedModule(req, req.params.moduleKey, 'canDelete');
    if (!authMod.ok) {
      return res.status(authMod.errorStatus).json({ error: authMod.error });
    }
    const recordId = Number(req.params.recordId);
    if (!Number.isInteger(recordId)) return res.status(400).json({ error: 'Invalid record ID' });

    const [existingRec] = await db
      .select()
      .from(customModuleRecords)
      .where(
        and(
          eq(customModuleRecords.id, recordId),
          eq(customModuleRecords.moduleId, authMod.mod.id),
          eq(customModuleRecords.companyId, req.companyId!)
        )
      )
      .limit(1);
    if (!existingRec) return res.status(404).json({ error: 'Record not found' });
    assertRecordNotPendingApproval(existingRec.approvalStatus, `${authMod.mod.name} ${existingRec.recordNumber}`);

    await assertNoCustomModuleDependents(
      req.companyId!,
      `custom:${authMod.mod.moduleKey}`,
      recordId
    );

    const [deleted] = await db
      .delete(customModuleRecords)
      .where(
        and(
          eq(customModuleRecords.id, recordId),
          eq(customModuleRecords.moduleId, authMod.mod.id),
          eq(customModuleRecords.companyId, req.companyId!)
        )
      )
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Record not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: `custom_${authMod.mod.moduleKey}`,
      entityId: recordId,
      summary: `Deleted ${authMod.mod.name} record ${deleted.recordNumber}`,
      changes: { before: deleted.data },
    });

    res.json({ deletedId: recordId });
  } catch (error) {
    if (error instanceof ApprovalLockedError) {
      return res.status(423).json({ error: error.message });
    }
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[CustomModules API] DELETE record error:', error);
    res.status(500).json({ error: 'Failed to delete record' });
  }
});

// ==================== SAVE LIST COLUMN CUSTOMIZATION (COMPANY OWNER ONLY) ====================
customModulesRouter.put('/:moduleKey/list-config', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({
        error: 'Only the Company Owner can customize company-wide list columns.',
      });
    }
    const cid = req.companyId!;
    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.companyId, cid), eq(customModules.moduleKey, req.params.moduleKey)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const schema = z.object({
      columns: z
        .array(
          z.object({
            key: z.string().trim().min(1),
            label: z.string().trim().min(1),
            visible: z.boolean(),
            order: z.coerce.number().int().min(1),
            lockedVisible: z.boolean().optional(),
          })
        )
        .min(1),
    });
    const parsed = schema.parse(req.body);
    const normalized = parsed.columns.map((c, idx) =>
      c.key === 'recordNumber'
        ? { ...c, visible: true, lockedVisible: true, order: idx + 1 }
        : { ...c, order: idx + 1 }
    );

    const [updated] = await db
      .update(customModules)
      .set({
        listConfig: { columns: normalized } as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(customModules.id, mod.id))
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'custom_module_list_config',
      entityId: mod.id,
      summary: `Updated table columns for custom module "${mod.name}"`,
      changes: { before: mod.listConfig, after: updated.listConfig },
    });

    res.json(updated.listConfig);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid column configuration' });
    }
    res.status(500).json({ error: 'Failed to update list columns' });
  }
});
