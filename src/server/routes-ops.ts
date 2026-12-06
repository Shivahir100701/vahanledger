import { Router } from 'express';
import { and, desc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  companies,
  consignorsConsignees,
  customers,
  dieselEntries,
  documents,
  driverVehicleAssignments,
  drivers,
  lrs,
  vehicleExpenses,
  vehicles,
} from '../db/schema.ts';
import { ConflictError, logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { recordOcrMasterMapping } from './ai-ocr.ts';
import { assertNoCustomModuleDependents } from './custom-module-service.ts';

export const opsRouter = Router();

async function ensureCompanyEntityOwnership(
  companyId: number,
  refs: {
    vehicleId?: number;
    driverId?: number | null;
    customerId?: number;
    consignorId?: number | null;
    consigneeId?: number | null;
  }
) {
  if (refs.vehicleId) {
    const v = await db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.id, refs.vehicleId), eq(vehicles.companyId, companyId)))
      .limit(1);
    if (!v.length) return 'Selected vehicle does not belong to the active company.';
  }
  if (refs.driverId) {
    const d = await db
      .select({ id: drivers.id })
      .from(drivers)
      .where(and(eq(drivers.id, refs.driverId), eq(drivers.companyId, companyId)))
      .limit(1);
    if (!d.length) return 'Selected driver does not belong to the active company.';
  }
  if (refs.customerId) {
    const c = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, refs.customerId), eq(customers.companyId, companyId)))
      .limit(1);
    if (!c.length) return 'Selected customer does not belong to the active company.';
  }
  if (refs.consignorId) {
    const p = await db
      .select({ id: consignorsConsignees.id })
      .from(consignorsConsignees)
      .where(and(eq(consignorsConsignees.id, refs.consignorId), eq(consignorsConsignees.companyId, companyId)))
      .limit(1);
    if (!p.length) return 'Selected consignor does not belong to the active company.';
  }
  if (refs.consigneeId) {
    const p = await db
      .select({ id: consignorsConsignees.id })
      .from(consignorsConsignees)
      .where(and(eq(consignorsConsignees.id, refs.consigneeId), eq(consignorsConsignees.companyId, companyId)))
      .limit(1);
    if (!p.length) return 'Selected consignee does not belong to the active company.';
  }
  return null;
}

const lrCreateSchema = z.object({
  lrNumber: z.string().trim().min(1, 'LR Number is required').max(40),
  lrDate: z.string().trim().min(8, 'LR date is required'),
  vehicleId: z.coerce.number().int().positive('Select a vehicle'),
  driverId: z.coerce.number().int().positive().optional().nullable(),
  customerId: z.coerce.number().int().positive('Select a customer'),
  consignorId: z.coerce.number().int().positive().optional().nullable(),
  consigneeId: z.coerce.number().int().positive().optional().nullable(),
  productName: z.string().trim().min(1, 'Product is required'),
  loadingStation: z.string().trim().min(1, 'Loading station is required'),
  destinationStation: z.string().trim().min(1, 'Destination station is required'),
  grossWeight: z.coerce.number().min(0).default(0),
  tareWeight: z.coerce.number().min(0).default(0),
  netWeight: z.coerce.number().min(0).optional(),
  freightRate: z.coerce.number().min(0),
  gstRate: z.coerce.number().min(0).max(28).default(5),
  poNumber: z.string().trim().max(60).optional().nullable(),
  freightOrderNumber: z.string().trim().max(60).optional().nullable(),
  gatePassNumber: z.string().trim().max(60).optional().nullable(),
  vesselDetails: z.string().trim().max(120).optional().nullable(),
  terminalJetty: z.string().trim().max(120).optional().nullable(),
  tankNumber: z.string().trim().max(60).optional().nullable(),
  billOfEntry: z.string().trim().max(60).optional().nullable(),
  remarks: z.string().trim().max(400).optional().nullable(),
  attachmentDocId: z.coerce.number().int().positive().optional().nullable(),
  ocrExtractedData: z.record(z.string(), z.unknown()).optional().nullable(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const unloadSchema = z.object({
  unloadingDate: z.string().trim().min(8, 'Unloading date is required'),
  grossWeight: z.coerce.number().min(0).optional(),
  tareWeight: z.coerce.number().min(0).optional(),
  unloadingNetWeight: z.coerce.number().min(0).optional(),
  remarks: z.string().trim().max(400).optional().nullable(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const dieselSchema = z.object({
  entryDate: z.string().trim().min(8, 'Date is required'),
  vehicleId: z.coerce.number().int().positive('Select a vehicle'),
  driverId: z.coerce.number().int().positive().optional().nullable(),
  supplierId: z.coerce.number().int().positive().optional().nullable(),
  pumpName: z.string().trim().min(2, 'Pump name is required'),
  quantityLitres: z.coerce.number().positive('Quantity must be greater than 0'),
  ratePerLitre: z.coerce.number().positive('Rate per litre must be greater than 0'),
  odometerReading: z.coerce.number().int().min(0).optional().nullable(),
  paymentMode: z.enum(['credit', 'cash', 'card', 'bank']).default('credit'),
  invoiceNumber: z.string().trim().max(60).optional().nullable(),
  remarks: z.string().trim().max(300).optional().nullable(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const expenseSchema = z.object({
  expenseDate: z.string().trim().min(8, 'Date is required'),
  vehicleId: z.coerce.number().int().positive('Select a vehicle'),
  category: z.string().trim().min(2, 'Category is required'),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  paymentMode: z.enum(['bank', 'cash', 'fastag', 'credit']).default('bank'),
  accountName: z.string().trim().min(2).default('HDFC Bank Current A/c'),
  referenceNumber: z.string().trim().max(60).optional().nullable(),
  remarks: z.string().trim().max(300).optional().nullable(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

// ==================== LRs & UNLOADING ====================
opsRouter.get('/lrs', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(lrs)
      .where(eq(lrs.companyId, req.companyId!))
      .orderBy(desc(lrs.lrDate), desc(lrs.id));
    res.json(rows);
  } catch (error) {
    console.error('[Ops API] Fetch LRs failed:', error);
    res.status(500).json({ error: 'Failed to load LR register' });
  }
});

opsRouter.post('/lrs', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const data = lrCreateSchema.parse(req.body);

    // Resolve driver from Driver Master vehicle assignments for the LR date
    const vehAssignments = await db
      .select()
      .from(driverVehicleAssignments)
      .where(and(eq(driverVehicleAssignments.companyId, req.companyId!), eq(driverVehicleAssignments.vehicleId, data.vehicleId)))
      .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id));
    const dateMatchedAssign = vehAssignments.find(
      (a) => a.assignedDate <= data.lrDate && (!a.unassignedDate || data.lrDate <= a.unassignedDate)
    );
    let resolvedDriverId = dateMatchedAssign?.driverId ?? null;
    if (!resolvedDriverId) {
      const [fallbackDrv] = await db
        .select()
        .from(drivers)
        .where(and(eq(drivers.companyId, req.companyId!), eq(drivers.assignedVehicleId, data.vehicleId)))
        .limit(1);
      if (
        fallbackDrv &&
        (!fallbackDrv.vehicleAssignedFrom || fallbackDrv.vehicleAssignedFrom <= data.lrDate) &&
        (!fallbackDrv.vehicleAssignedTo || data.lrDate <= fallbackDrv.vehicleAssignedTo)
      ) {
        resolvedDriverId = fallbackDrv.id;
      }
    }
    if (!resolvedDriverId) {
      return res.status(400).json({
        error: `No driver assigned to the selected vehicle on ${data.lrDate}. Please assign a driver in Driver Master first.`,
      });
    }

    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
      driverId: resolvedDriverId,
      customerId: data.customerId,
      consignorId: data.consignorId,
      consigneeId: data.consigneeId,
    });
    if (fkError) return res.status(403).json({ error: fkError });

    const computedNet =
      data.netWeight && data.netWeight > 0
        ? data.netWeight
        : Math.max(0, data.grossWeight - data.tareWeight);
    const totalFreight = computedNet > 0 ? computedNet * data.freightRate : data.freightRate;
    const gstAmount = (totalFreight * data.gstRate) / 100;

    const [company] = await db
      .select()
      .from(companies)
      .where(eq(companies.id, req.companyId!))
      .limit(1);

    const lrNumber =
      data.lrNumber && data.lrNumber.length > 0
        ? data.lrNumber.toUpperCase()
        : `${company.lrPrefix}-${company.lrNextNumber}`;

    const dup = await db
      .select({ id: lrs.id })
      .from(lrs)
      .where(and(eq(lrs.companyId, req.companyId!), eq(lrs.lrNumber, lrNumber)))
      .limit(1);

    if (dup.length > 0) {
      return res.status(409).json({ error: `Duplicate LR Number "${lrNumber}" already exists.` });
    }

    if (data.attachmentDocId) {
      const [doc] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, req.companyId!)))
        .limit(1);
      if (!doc) {
        return res.status(403).json({ error: 'Attached document does not belong to the active company.' });
      }
    }

    const [created] = await db
      .insert(lrs)
      .values({
        companyId: req.companyId!,
        lrNumber,
        lrDate: data.lrDate,
        vehicleId: data.vehicleId,
        driverId: resolvedDriverId,
        customerId: data.customerId,
        consignorId: data.consignorId || null,
        consigneeId: data.consigneeId || null,
        productName: data.productName,
        loadingStation: data.loadingStation,
        destinationStation: data.destinationStation,
        grossWeight: data.grossWeight.toFixed(3),
        tareWeight: data.tareWeight.toFixed(3),
        netWeight: computedNet.toFixed(3),
        freightRate: data.freightRate.toFixed(2),
        totalFreight: totalFreight.toFixed(2),
        gstRate: data.gstRate.toFixed(2),
        gstAmount: gstAmount.toFixed(2),
        poNumber: data.poNumber || null,
        freightOrderNumber: data.freightOrderNumber || null,
        gatePassNumber: data.gatePassNumber || null,
        vesselDetails: data.vesselDetails || null,
        terminalJetty: data.terminalJetty || null,
        tankNumber: data.tankNumber || null,
        billOfEntry: data.billOfEntry || null,
        remarks: data.remarks || null,
        attachmentDocId: data.attachmentDocId ?? null,
        ocrExtractedData: data.ocrExtractedData ?? null,
        customFields: data.customFields ?? {},
        unloadingStatus: 'pending',
        billingStatus: 'unbilled',
        createdBy: req.dbUser!.id,
      })
      .returning();

    if (data.attachmentDocId) {
      await db
        .update(documents)
        .set({ entityId: String(created.id) })
        .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, req.companyId!)));
    }

    if (data.ocrExtractedData && typeof data.ocrExtractedData === 'object') {
      const rawFields = (data.ocrExtractedData as any).fields || data.ocrExtractedData;
      try {
        if (rawFields?.consignorName && data.consignorId) {
          const [p] = await db
            .select({ name: consignorsConsignees.name })
            .from(consignorsConsignees)
            .where(eq(consignorsConsignees.id, data.consignorId))
            .limit(1);
          if (p) {
            await recordOcrMasterMapping({
              companyId: req.companyId!,
              masterType: 'consignor',
              rawText: String(rawFields.consignorName),
              masterId: data.consignorId,
              masterLabel: p.name,
            });
          }
        }
        if (rawFields?.consigneeName && data.consigneeId) {
          const [p] = await db
            .select({ name: consignorsConsignees.name })
            .from(consignorsConsignees)
            .where(eq(consignorsConsignees.id, data.consigneeId))
            .limit(1);
          if (p) {
            await recordOcrMasterMapping({
              companyId: req.companyId!,
              masterType: 'consignee',
              rawText: String(rawFields.consigneeName),
              masterId: data.consigneeId,
              masterLabel: p.name,
            });
          }
        }
        if (rawFields?.vehicleNumber && data.vehicleId) {
          const [v] = await db
            .select({ reg: vehicles.registrationNumber })
            .from(vehicles)
            .where(eq(vehicles.id, data.vehicleId))
            .limit(1);
          if (v) {
            await recordOcrMasterMapping({
              companyId: req.companyId!,
              masterType: 'vehicle',
              rawText: String(rawFields.vehicleNumber),
              masterId: data.vehicleId,
              masterLabel: v.reg,
            });
          }
        }
        if (rawFields?.productName && data.productName) {
          await recordOcrMasterMapping({
            companyId: req.companyId!,
            masterType: 'product',
            rawText: String(rawFields.productName),
            masterLabel: data.productName,
          });
        }
        if (rawFields?.loadingStation && data.loadingStation) {
          await recordOcrMasterMapping({
            companyId: req.companyId!,
            masterType: 'loadingStation',
            rawText: String(rawFields.loadingStation),
            masterLabel: data.loadingStation,
          });
        }
        if (rawFields?.destinationStation && data.destinationStation) {
          await recordOcrMasterMapping({
            companyId: req.companyId!,
            masterType: 'destinationStation',
            rawText: String(rawFields.destinationStation),
            masterLabel: data.destinationStation,
          });
        }
      } catch (learnErr) {
        console.warn('[Ops API] Non-blocking OCR mapping learn error:', learnErr);
      }
    }

    if (!data.lrNumber) {
      await db
        .update(companies)
        .set({ lrNextNumber: company.lrNextNumber + 1 })
        .where(eq(companies.id, req.companyId!));
    }

    await db
      .update(vehicles)
      .set({ status: 'running', updatedAt: new Date() })
      .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)));

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'lr',
      entityId: created.id,
      summary: `Created LR ${created.lrNumber} (${created.loadingStation} -> ${created.destinationStation}, ₹${created.totalFreight})`,
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid LR payload' });
    }
    console.error('[Ops API] Create LR failed:', error);
    res.status(500).json({ error: 'Failed to create LR entry' });
  }
});

opsRouter.put('/lrs/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid LR ID' });
    const data = lrCreateSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(lrs)
      .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'LR not found' });

    const vehAssignments = await db
      .select()
      .from(driverVehicleAssignments)
      .where(and(eq(driverVehicleAssignments.companyId, req.companyId!), eq(driverVehicleAssignments.vehicleId, data.vehicleId)))
      .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id));
    const dateMatchedAssign = vehAssignments.find(
      (a) => a.assignedDate <= data.lrDate && (!a.unassignedDate || data.lrDate <= a.unassignedDate)
    );
    const resolvedDriverId = dateMatchedAssign?.driverId ?? data.driverId ?? existing.driverId;

    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
      driverId: resolvedDriverId,
      customerId: data.customerId,
      consignorId: data.consignorId,
      consigneeId: data.consigneeId,
    });
    if (fkError) return res.status(403).json({ error: fkError });

    const nextLrNumber =
      data.lrNumber && data.lrNumber.length > 0 ? data.lrNumber.toUpperCase() : existing.lrNumber;

    if (nextLrNumber !== existing.lrNumber) {
      const dup = await db
        .select({ id: lrs.id })
        .from(lrs)
        .where(and(eq(lrs.companyId, req.companyId!), eq(lrs.lrNumber, nextLrNumber), ne(lrs.id, id)))
        .limit(1);
      if (dup.length > 0) {
        return res.status(409).json({ error: `Duplicate LR Number "${nextLrNumber}" already exists.` });
      }
    }

    const computedNet =
      data.netWeight && data.netWeight > 0
        ? data.netWeight
        : Math.max(0, data.grossWeight - data.tareWeight);
    const totalFreight = computedNet > 0 ? computedNet * data.freightRate : data.freightRate;
    const gstAmount = (totalFreight * data.gstRate) / 100;
    const updatedShortage =
      existing.unloadingStatus === 'completed' && existing.unloadingNetWeight
        ? Math.max(0, computedNet - Number(existing.unloadingNetWeight)).toFixed(3)
        : existing.shortageQty;

    const [updated] = await db
      .update(lrs)
      .set({
        lrNumber: nextLrNumber,
        lrDate: data.lrDate,
        vehicleId: data.vehicleId,
        driverId: resolvedDriverId,
        customerId: data.customerId,
        consignorId: data.consignorId || null,
        consigneeId: data.consigneeId || null,
        productName: data.productName,
        loadingStation: data.loadingStation,
        destinationStation: data.destinationStation,
        grossWeight: data.grossWeight.toFixed(3),
        tareWeight: data.tareWeight.toFixed(3),
        netWeight: computedNet.toFixed(3),
        shortageQty: updatedShortage,
        freightRate: data.freightRate.toFixed(2),
        totalFreight: totalFreight.toFixed(2),
        gstRate: data.gstRate.toFixed(2),
        gstAmount: gstAmount.toFixed(2),
        poNumber: data.poNumber || null,
        freightOrderNumber: data.freightOrderNumber || null,
        gatePassNumber: data.gatePassNumber || null,
        vesselDetails: data.vesselDetails || null,
        terminalJetty: data.terminalJetty || null,
        tankNumber: data.tankNumber || null,
        billOfEntry: data.billOfEntry || null,
        remarks: data.remarks || null,
        attachmentDocId:
          data.attachmentDocId !== undefined ? data.attachmentDocId : existing.attachmentDocId,
        ocrExtractedData:
          data.ocrExtractedData !== undefined ? data.ocrExtractedData : existing.ocrExtractedData,
        customFields:
          data.customFields !== undefined
            ? { ...(existing.customFields || {}), ...data.customFields }
            : existing.customFields,
        updatedAt: new Date(),
      })
      .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
      .returning();

    if (data.attachmentDocId) {
      await db
        .update(documents)
        .set({ entityId: String(updated.id) })
        .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, req.companyId!)));
    }

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'lr',
      entityId: updated.id,
      summary: `Updated LR ${updated.lrNumber} (${updated.loadingStation} -> ${updated.destinationStation}, ₹${updated.totalFreight})`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid LR payload' });
    }
    console.error('[Ops API] Update LR failed:', error);
    res.status(500).json({ error: 'Failed to update LR entry' });
  }
});

opsRouter.patch('/lrs/:id/unload', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid LR ID' });
    const data = unloadSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(lrs)
      .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'LR not found' });

    const unloadingNet =
      data.unloadingNetWeight !== undefined && data.unloadingNetWeight > 0
        ? data.unloadingNetWeight
        : Math.max(0, (data.grossWeight ?? 0) - (data.tareWeight ?? 0));

    const loadedNet = Number(existing.netWeight);
    const shortage = Math.max(0, loadedNet - unloadingNet);

    const [updated] = await db
      .update(lrs)
      .set({
        unloadingDate: data.unloadingDate,
        unloadingNetWeight: unloadingNet.toFixed(3),
        shortageQty: shortage.toFixed(3),
        unloadingStatus: 'completed',
        remarks: data.remarks ?? existing.remarks,
        customFields:
          data.customFields !== undefined
            ? { ...(existing.customFields || {}), ...data.customFields }
            : existing.customFields,
        updatedAt: new Date(),
      })
      .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'lr_unloading',
      entityId: updated.id,
      summary: `Recorded unloading for ${updated.lrNumber}: Net ${unloadingNet.toFixed(3)} MT, Shortage ${shortage.toFixed(3)} MT`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid unloading details' });
    }
    console.error('[Ops API] Unload failed:', error);
    res.status(500).json({ error: 'Failed to record unloading' });
  }
});

opsRouter.delete('/lrs/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    await assertNoCustomModuleDependents(req.companyId!, 'lrs', id);
    const [deleted] = await db
      .delete(lrs)
      .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'LR not found' });
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'lr',
      entityId: id,
      summary: `Deleted LR ${deleted.lrNumber}`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[Ops API] Delete LR failed:', error);
    res.status(500).json({ error: 'Failed to delete LR' });
  }
});

// ==================== DIESEL ENTRIES ====================
opsRouter.get('/diesel', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(dieselEntries)
      .where(eq(dieselEntries.companyId, req.companyId!))
      .orderBy(desc(dieselEntries.entryDate), desc(dieselEntries.id));
    res.json(rows);
  } catch (error) {
    console.error('[Ops API] Fetch diesel failed:', error);
    res.status(500).json({ error: 'Failed to fetch diesel entries' });
  }
});

opsRouter.post('/diesel', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const data = dieselSchema.parse(req.body);
    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
      driverId: data.driverId,
    });
    if (fkError) return res.status(403).json({ error: fkError });
    if (data.invoiceNumber) {
      const dup = await db
        .select({ id: dieselEntries.id })
        .from(dieselEntries)
        .where(
          and(
            eq(dieselEntries.companyId, req.companyId!),
            eq(dieselEntries.invoiceNumber, data.invoiceNumber.trim().toUpperCase())
          )
        )
        .limit(1);
      if (dup.length > 0) {
        return res.status(409).json({
          error: `Duplicate diesel slip / invoice "${data.invoiceNumber.toUpperCase()}" already recorded.`,
        });
      }
    }

    const total = data.quantityLitres * data.ratePerLitre;
    const [created] = await db
      .insert(dieselEntries)
      .values({
        companyId: req.companyId!,
        entryDate: data.entryDate,
        vehicleId: data.vehicleId,
        driverId: data.driverId || null,
        supplierId: data.supplierId || null,
        pumpName: data.pumpName,
        quantityLitres: data.quantityLitres.toFixed(2),
        ratePerLitre: data.ratePerLitre.toFixed(2),
        totalAmount: total.toFixed(2),
        odometerReading: data.odometerReading ?? null,
        paymentMode: data.paymentMode,
        invoiceNumber: data.invoiceNumber ? data.invoiceNumber.trim().toUpperCase() : null,
        remarks: data.remarks || null,
        customFields: data.customFields ?? {},
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'diesel',
      entityId: created.id,
      summary: `Issued ${created.quantityLitres}L diesel at ${created.pumpName} (₹${created.totalAmount})`,
    });
    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid diesel entry' });
    }
    console.error('[Ops API] Create diesel failed:', error);
    res.status(500).json({ error: 'Failed to record diesel issue' });
  }
});

opsRouter.put('/diesel/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid diesel entry ID' });
    const data = dieselSchema.parse(req.body);

    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
      driverId: data.driverId,
    });
    if (fkError) return res.status(403).json({ error: fkError });

    if (data.invoiceNumber) {
      const dup = await db
        .select({ id: dieselEntries.id })
        .from(dieselEntries)
        .where(
          and(
            eq(dieselEntries.companyId, req.companyId!),
            eq(dieselEntries.invoiceNumber, data.invoiceNumber.trim().toUpperCase()),
            ne(dieselEntries.id, id)
          )
        )
        .limit(1);
      if (dup.length > 0) {
        return res.status(409).json({
          error: `Duplicate diesel slip / invoice "${data.invoiceNumber.toUpperCase()}" already recorded.`,
        });
      }
    }

    const [existing] = await db
      .select()
      .from(dieselEntries)
      .where(and(eq(dieselEntries.id, id), eq(dieselEntries.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Diesel entry not found' });

    const total = data.quantityLitres * data.ratePerLitre;
    const [updated] = await db
      .update(dieselEntries)
      .set({
        entryDate: data.entryDate,
        vehicleId: data.vehicleId,
        driverId: data.driverId || null,
        supplierId: data.supplierId || null,
        pumpName: data.pumpName,
        quantityLitres: data.quantityLitres.toFixed(2),
        ratePerLitre: data.ratePerLitre.toFixed(2),
        totalAmount: total.toFixed(2),
        odometerReading: data.odometerReading ?? null,
        paymentMode: data.paymentMode,
        invoiceNumber: data.invoiceNumber ? data.invoiceNumber.trim().toUpperCase() : null,
        remarks: data.remarks || null,
        customFields:
          data.customFields !== undefined
            ? { ...(existing.customFields || {}), ...data.customFields }
            : existing.customFields,
      })
      .where(and(eq(dieselEntries.id, id), eq(dieselEntries.companyId, req.companyId!)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Diesel entry not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'diesel',
      entityId: updated.id,
      summary: `Updated diesel entry #${updated.id}: ${updated.quantityLitres}L at ${updated.pumpName} (₹${updated.totalAmount})`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid diesel entry' });
    }
    console.error('[Ops API] Update diesel failed:', error);
    res.status(500).json({ error: 'Failed to update diesel entry' });
  }
});

opsRouter.delete('/diesel/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    await assertNoCustomModuleDependents(req.companyId!, 'diesel_entries', id);
    const [deleted] = await db
      .delete(dieselEntries)
      .where(and(eq(dieselEntries.id, id), eq(dieselEntries.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Entry not found' });
    res.json({ deletedId: id });
  } catch (error) {
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    res.status(500).json({ error: 'Failed to delete diesel entry' });
  }
});

// ==================== VEHICLE EXPENSES ====================
opsRouter.get('/expenses', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(vehicleExpenses)
      .where(eq(vehicleExpenses.companyId, req.companyId!))
      .orderBy(desc(vehicleExpenses.expenseDate), desc(vehicleExpenses.id));
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch vehicle expenses' });
  }
});

opsRouter.post('/expenses', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const data = expenseSchema.parse(req.body);
    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
    });
    if (fkError) return res.status(403).json({ error: fkError });
    const [created] = await db
      .insert(vehicleExpenses)
      .values({
        companyId: req.companyId!,
        expenseDate: data.expenseDate,
        vehicleId: data.vehicleId,
        category: data.category,
        amount: data.amount.toFixed(2),
        paymentMode: data.paymentMode,
        accountName: data.accountName,
        referenceNumber: data.referenceNumber || null,
        remarks: data.remarks || null,
        customFields: data.customFields ?? {},
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'vehicle_expense',
      entityId: created.id,
      summary: `Recorded ${created.category} expense of ₹${created.amount}`,
    });
    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid expense data' });
    }
    res.status(500).json({ error: 'Failed to record vehicle expense' });
  }
});

opsRouter.put('/expenses/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid expense ID' });
    const data = expenseSchema.parse(req.body);

    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
    });
    if (fkError) return res.status(403).json({ error: fkError });

    const [existing] = await db
      .select()
      .from(vehicleExpenses)
      .where(and(eq(vehicleExpenses.id, id), eq(vehicleExpenses.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Expense not found' });

    const [updated] = await db
      .update(vehicleExpenses)
      .set({
        expenseDate: data.expenseDate,
        vehicleId: data.vehicleId,
        category: data.category,
        amount: data.amount.toFixed(2),
        paymentMode: data.paymentMode,
        accountName: data.accountName,
        referenceNumber: data.referenceNumber || null,
        remarks: data.remarks || null,
        customFields:
          data.customFields !== undefined
            ? { ...(existing.customFields || {}), ...data.customFields }
            : existing.customFields,
      })
      .where(and(eq(vehicleExpenses.id, id), eq(vehicleExpenses.companyId, req.companyId!)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Expense not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'vehicle_expense',
      entityId: updated.id,
      summary: `Updated ${updated.category} expense of ₹${updated.amount}`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid expense data' });
    }
    res.status(500).json({ error: 'Failed to update vehicle expense' });
  }
});

opsRouter.delete('/expenses/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(vehicleExpenses)
      .where(and(eq(vehicleExpenses.id, id), eq(vehicleExpenses.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Expense not found' });
    res.json({ deletedId: id });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete expense' });
  }
});

// ==================== OPERATIONS DOCUMENT ATTACHMENTS (LR / LOADING DOCS) ====================
const OPS_ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const OPS_MAX_DOC_BYTES = 4 * 1024 * 1024; // 4 MB

opsRouter.post('/documents', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      entityType: z.string().trim().min(1).max(40).default('LR'),
      entityId: z.string().trim().max(60).default('draft'),
      docCategory: z.string().trim().max(40).default('LoadingDocument'),
      fileName: z.string().trim().min(1).max(160),
      mimeType: z.string().trim().min(3).max(80),
      dataBase64: z.string().min(8),
    });
    const data = schema.parse(req.body);

    if (!OPS_ALLOWED_MIME.has(data.mimeType)) {
      return res.status(400).json({ error: 'Only PNG, JPEG, WebP images and PDF files are permitted.' });
    }

    const cleanBase64 = data.dataBase64.includes(',') ? data.dataBase64.split(',')[1] : data.dataBase64;
    const sizeBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (sizeBytes > OPS_MAX_DOC_BYTES) {
      return res.status(400).json({ error: 'File exceeds the 4 MB upload limit.' });
    }

    const [created] = await db
      .insert(documents)
      .values({
        companyId: req.companyId!,
        entityType: data.entityType,
        entityId: data.entityId,
        docCategory: data.docCategory,
        fileName: data.fileName.replace(/[^\w.\-\s()]/g, '_'),
        mimeType: data.mimeType,
        sizeBytes,
        dataBase64: cleanBase64,
        uploadedBy: req.dbUser!.id,
      })
      .returning({
        id: documents.id,
        fileName: documents.fileName,
        mimeType: documents.mimeType,
        sizeBytes: documents.sizeBytes,
        createdAt: documents.createdAt,
      });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid document payload' });
    }
    console.error('[API /operations/documents POST] Error:', error);
    res.status(500).json({ error: 'Failed to upload loading document' });
  }
});

opsRouter.get('/documents/:id', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid document ID' });

    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.companyId, req.companyId!)))
      .limit(1);

    if (!doc) return res.status(404).json({ error: 'Document not found' });

    res.json({
      id: doc.id,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      createdAt: doc.createdAt,
      dataUrl: `data:${doc.mimeType};base64,${doc.dataBase64}`,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve loading document' });
  }
});
