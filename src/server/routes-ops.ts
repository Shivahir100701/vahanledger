import { Router } from 'express';
import { and, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  companies,
  consignorsConsignees,
  customers,
  dieselEntries,
  documents,
  driverAdvances,
  driverVehicleAssignments,
  drivers,
  fastagTransactions,
  freightBillItems,
  freightBills,
  lrs,
  orderVehiclePlans,
  ownerStatementTrips,
  ownerStatements,
  partyOrders,
  routeBenchmarks,
  shortageToleranceRules,
  suppliers,
  vehicleExpenses,
  vehicleSalaryRates,
  vehicles,
  vouchers,
} from '../db/schema.ts';
import { ConflictError, logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { recordOcrMasterMapping } from './ai-ocr.ts';
import { assertNoCustomModuleDependents } from './custom-module-service.ts';
import { validateBuiltinCustomFields } from './builtin-custom-validator.ts';
import {
  ApprovalLockedError,
  assertRecordNotPendingApproval,
  evaluateAndTriggerApproval,
} from './phase3-engine.ts';
import { opsRegisterRouter } from './routes-ops-register.ts';
import { tripSettlementRouter } from './routes-trip-settlement.ts';
import { syncOrderRollupAndStatus } from './routes-orders.ts';
import { computeFinancialYearFromDate, computeLrAmounts } from '../shared/lr-register-types.ts';
import { Lr360DetailResponse } from '../shared/orders-types.ts';
import {
  evaluateShortageAgainstRule,
  matchShortageToleranceRule,
  ShortageToleranceRuleRow,
} from '../shared/erp-new-modules.ts';
import {
  deleteLinkedVoucher,
  isWorkflowGateEnabled,
  syncDieselEntryVoucher,
  syncVehicleExpenseVoucher,
} from './accounting-engine.ts';

export const opsRouter = Router();
opsRouter.use(opsRegisterRouter);
opsRouter.use(tripSettlementRouter);

async function ensureCompanyEntityOwnership(
  companyId: number,
  refs: {
    vehicleId?: number;
    driverId?: number | null;
    customerId?: number;
    consignorId?: number | null;
    consigneeId?: number | null;
    orderId?: number | null;
    orderPlanId?: number | null;
    marketVendorId?: number | null;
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
  if (refs.orderId) {
    const o = await db
      .select({ id: partyOrders.id })
      .from(partyOrders)
      .where(and(eq(partyOrders.id, refs.orderId), eq(partyOrders.companyId, companyId)))
      .limit(1);
    if (!o.length) return 'Selected party order does not belong to the active company.';
  }
  if (refs.orderPlanId) {
    const pl = await db
      .select({ id: orderVehiclePlans.id })
      .from(orderVehiclePlans)
      .where(and(eq(orderVehiclePlans.id, refs.orderPlanId), eq(orderVehiclePlans.companyId, companyId)))
      .limit(1);
    if (!pl.length) return 'Selected dispatch vehicle plan does not belong to the active company.';
  }
  if (refs.marketVendorId) {
    const sup = await db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.id, refs.marketVendorId), eq(suppliers.companyId, companyId)))
      .limit(1);
    if (!sup.length) return 'Selected market transport vendor does not belong to the active company.';
  }
  return null;
}

const plannedWaypointSchema = z.object({
  label: z.string().trim().min(1).max(200),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  legType: z.enum(['loaded', 'empty']).optional(),
});

const lrCreateSchema = z.object({
  lrNumber: z.string().trim().max(40).optional().or(z.literal('')),
  lrDate: z.string().trim().min(8, 'LR date is required'),
  orderId: z.coerce.number().int().positive().optional().nullable(),
  orderPlanId: z.coerce.number().int().positive().optional().nullable(),
  ownershipType: z.enum(['own', 'market']).optional().default('own'),
  marketVendorId: z.coerce.number().int().positive().optional().nullable(),
  loadingStatus: z
    .enum(['planned', 'at_kandla', 'loaded', 'in_transit', 'unloaded', 'completed'])
    .optional()
    .default('loaded'),
  rateBasis: z
    .enum(['loading_weight', 'unloading_weight', 'fixed_trip', 'lower_of_loading_unloading'])
    .optional()
    .default('loading_weight'),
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
  // GST belongs strictly on Freight Billing, never on Loading Register (default 0)
  gstRate: z.coerce.number().min(0).max(28).default(0),
  poNumber: z.string().trim().max(60).optional().nullable(),
  freightOrderNumber: z.string().trim().max(60).optional().nullable(),
  gatePassNumber: z.string().trim().max(60).optional().nullable(),
  vesselDetails: z.string().trim().max(120).optional().nullable(),
  terminalJetty: z.string().trim().max(120).optional().nullable(),
  tankNumber: z.string().trim().max(60).optional().nullable(),
  billOfEntry: z.string().trim().max(60).optional().nullable(),
  additionalDocDetails: z.string().trim().max(400).optional().nullable(),
  remarks: z.string().trim().max(400).optional().nullable(),
  podStatus: z.enum(['unreturned', 'returned']).optional(),
  podReturnedDate: z.string().trim().max(20).optional().nullable(),
  ewayBillNumber: z.string().trim().max(40).optional().nullable(),
  ewayBillDate: z.string().trim().max(20).optional().nullable(),
  ewayBillValidUntil: z.string().trim().max(32).optional().nullable(),
  branchName: z.string().trim().max(100).optional().nullable(),
  financialYear: z.string().trim().max(16).optional().nullable(),
  plannedKm: z.coerce.number().min(0).optional().nullable(),
  plannedWaypoints: z.array(plannedWaypointSchema).optional().nullable(),
  plannedPolyline: z.string().max(200000).optional().nullable(),
  plannedRouteSummary: z
    .object({
      provider: z.string(),
      totalKm: z.number(),
      durationMin: z.number(),
      legCount: z.number(),
      calculatedAt: z.string(),
      osrmBaseUrl: z.string().optional(),
      legs: z
        .array(
          z.object({
            from: z.string(),
            to: z.string(),
            distanceKm: z.number(),
            durationMin: z.number(),
          })
        )
        .optional(),
    })
    .optional()
    .nullable(),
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
  lrId: z.coerce.number().int().positive().optional().nullable(),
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
  lrId: z.coerce.number().int().positive().optional().nullable(),
  category: z.string().trim().min(2, 'Category is required'),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  paymentMode: z.enum(['bank', 'cash', 'fastag', 'credit']).default('bank'),
  accountName: z.string().trim().min(2).default('HDFC Bank Current A/c'),
  referenceNumber: z.string().trim().max(60).optional().nullable(),
  remarks: z.string().trim().max(300).optional().nullable(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

async function resolveOptionalCompanyLr(
  companyId: number,
  lrId?: number | null
): Promise<{ lrId: number | null; lrNumber: string | null; error?: string }> {
  if (!lrId) return { lrId: null, lrNumber: null };
  const [matched] = await db
    .select({ id: lrs.id, lrNumber: lrs.lrNumber })
    .from(lrs)
    .where(and(eq(lrs.id, lrId), eq(lrs.companyId, companyId)))
    .limit(1);
  if (!matched) {
    return {
      lrId: null,
      lrNumber: null,
      error: 'Selected LR / Trip does not belong to the active company.',
    };
  }
  return { lrId: matched.id, lrNumber: matched.lrNumber };
}

// ==================== LRs & UNLOADING ====================
opsRouter.get('/shortage-rules', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(shortageToleranceRules)
      .where(
        and(
          eq(shortageToleranceRules.companyId, req.companyId!),
          eq(shortageToleranceRules.status, 'active')
        )
      )
      .orderBy(desc(shortageToleranceRules.effectiveFrom), desc(shortageToleranceRules.id));
    res.json(rows);
  } catch (error) {
    console.error('[Ops API] Fetch shortage rules failed:', error);
    res.status(500).json({ error: 'Failed to load shortage tolerance rules' });
  }
});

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

    // Resolve driver: honor explicit driverId (e.g. from Planning Board or Market Vehicle) or auto-resolve from Driver Master assignments
    let resolvedDriverId: number | null = data.driverId ?? null;
    if (!resolvedDriverId) {
      const vehAssignments = await db
        .select()
        .from(driverVehicleAssignments)
        .where(and(eq(driverVehicleAssignments.companyId, req.companyId!), eq(driverVehicleAssignments.vehicleId, data.vehicleId)))
        .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id));
      const dateMatchedAssign = vehAssignments.find(
        (a) => a.assignedDate <= data.lrDate && (!a.unassignedDate || data.lrDate <= a.unassignedDate)
      );
      resolvedDriverId = dateMatchedAssign?.driverId ?? null;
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
    }
    if (!resolvedDriverId) {
      return res.status(400).json({
        error: `No driver assigned to the selected vehicle on ${data.lrDate}. Please select a driver or assign one in Driver Master.`,
      });
    }

    if (data.ownershipType === 'market' && !data.marketVendorId) {
      return res.status(400).json({
        error: 'Market Transport Vendor is required when Ownership Type is Market / Hired Vehicle.',
      });
    }

    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
      driverId: resolvedDriverId,
      customerId: data.customerId,
      consignorId: data.consignorId,
      consigneeId: data.consigneeId,
      orderId: data.orderId,
      orderPlanId: data.orderPlanId,
      marketVendorId: data.marketVendorId,
    });
    if (fkError) return res.status(403).json({ error: fkError });

    // GST is strictly excluded from Loading Register (Module 3) and calculated only on Freight Billing
    const {
      netWeight: computedNet,
      totalFreight,
    } = computeLrAmounts({
      grossWeight: data.grossWeight,
      tareWeight: data.tareWeight,
      netWeight: data.netWeight,
      freightRate: data.freightRate,
      rateBasis: data.rateBasis,
      gstRate: 0,
      defaultGstRate: 0,
    });
    const gstAmount = 0;

    const [company] = await db
      .select()
      .from(companies)
      .where(eq(companies.id, req.companyId!))
      .limit(1);

    const rawSuppliedLr = (data.lrNumber || '').trim().toUpperCase();
    const preliminaryLrNumber =
      rawSuppliedLr.length > 0
        ? rawSuppliedLr
        : `${company.lrPrefix}-${company.lrNextNumber}`;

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

    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'loading',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: {
        ...data,
        lrNumber: preliminaryLrNumber,
        driverId: resolvedDriverId,
        netWeight: computedNet,
        totalFreight,
        gstAmount,
      },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    const created = await db.transaction(async (tx) => {
      // Lock company sequence row to guarantee atomic, collision-free LR auto-increment
      const [lockedComp] = await tx
        .select({
          lrPrefix: companies.lrPrefix,
          lrNextNumber: companies.lrNextNumber,
          city: companies.city,
        })
        .from(companies)
        .where(eq(companies.id, req.companyId!))
        .for('update')
        .limit(1);

      const prefix = (lockedComp?.lrPrefix || 'LR').trim().toUpperCase();
      let nextCounter = lockedComp?.lrNextNumber || 1001;
      let finalLrNumber = rawSuppliedLr;

      if (!finalLrNumber) {
        // Advance past any previously manually inserted LR numbers using the same sequence
        let attempts = 0;
        while (attempts < 50) {
          const candidate = `${prefix}-${nextCounter}`;
          const [exists] = await tx
            .select({ id: lrs.id })
            .from(lrs)
            .where(and(eq(lrs.companyId, req.companyId!), eq(lrs.lrNumber, candidate)))
            .limit(1);
          if (!exists) {
            finalLrNumber = candidate;
            break;
          }
          nextCounter += 1;
          attempts += 1;
        }
        if (!finalLrNumber) {
          finalLrNumber = `${prefix}-${nextCounter}`;
        }
      } else {
        const [dup] = await tx
          .select({ id: lrs.id })
          .from(lrs)
          .where(and(eq(lrs.companyId, req.companyId!), eq(lrs.lrNumber, finalLrNumber)))
          .limit(1);
        if (dup) {
          throw new ConflictError(`Duplicate LR Number "${finalLrNumber}" already exists.`);
        }
      }

      // Compute next sequence value: increment if auto-generated OR if supplied LR matches/exceeds current counter
      let updatedNextNumber = lockedComp?.lrNextNumber || 1001;
      if (!rawSuppliedLr) {
        updatedNextNumber = nextCounter + 1;
      } else {
        const seqMatch = finalLrNumber.match(
          new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[-/]?(\\d+)$`)
        );
        if (seqMatch) {
          const suppliedSeq = Number(seqMatch[1]);
          if (Number.isInteger(suppliedSeq) && suppliedSeq >= updatedNextNumber) {
            updatedNextNumber = suppliedSeq + 1;
          }
        }
      }

      const [insertedLr] = await tx
        .insert(lrs)
        .values({
          companyId: req.companyId!,
          lrNumber: finalLrNumber,
          lrDate: data.lrDate,
          orderId: data.orderId ?? null,
          orderPlanId: data.orderPlanId ?? null,
          ownershipType: data.ownershipType || 'own',
          marketVendorId: data.ownershipType === 'market' ? data.marketVendorId ?? null : null,
          loadingStatus: data.loadingStatus || 'loaded',
          rateBasis: data.rateBasis || 'loading_weight',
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
          gstRate: '0.00',
          gstAmount: '0.00',
          poNumber: data.poNumber || null,
          freightOrderNumber: data.freightOrderNumber || null,
          gatePassNumber: data.gatePassNumber || null,
          vesselDetails: data.vesselDetails || null,
          terminalJetty: data.terminalJetty || null,
          tankNumber: data.tankNumber || null,
          billOfEntry: data.billOfEntry || null,
          additionalDocDetails: data.additionalDocDetails || null,
          remarks: data.remarks || null,
          attachmentDocId: data.attachmentDocId ?? null,
          ocrExtractedData: data.ocrExtractedData ?? null,
          customFields: cfCheck.customFields,
          unloadingStatus: 'pending',
          billingStatus: 'unbilled',
          podStatus: data.podStatus || 'unreturned',
          podReturnedDate:
            data.podStatus === 'returned'
              ? data.podReturnedDate || new Date().toISOString().slice(0, 10)
              : null,
          ewayBillNumber: data.ewayBillNumber || null,
          ewayBillDate: data.ewayBillDate || null,
          ewayBillValidUntil: data.ewayBillValidUntil || null,
          branchName: data.branchName || lockedComp?.city || null,
          financialYear: data.financialYear || computeFinancialYearFromDate(data.lrDate),
          plannedKm:
            data.plannedKm !== undefined && data.plannedKm !== null
              ? Number(data.plannedKm).toFixed(2)
              : null,
          plannedWaypoints: data.plannedWaypoints ?? null,
          plannedPolyline: data.plannedPolyline ?? null,
          plannedRouteSummary: data.plannedRouteSummary ?? null,
          createdBy: req.dbUser!.id,
        })
        .returning();

      if (updatedNextNumber !== (lockedComp?.lrNextNumber || 1001)) {
        await tx
          .update(companies)
          .set({ lrNextNumber: updatedNextNumber, updatedAt: new Date() })
          .where(eq(companies.id, req.companyId!));
      }

      if (data.attachmentDocId) {
        await tx
          .update(documents)
          .set({ entityId: String(insertedLr.id) })
          .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, req.companyId!)));
      }

      const nextVehStatus =
        data.loadingStatus === 'at_kandla'
          ? 'at_kandla'
          : data.loadingStatus === 'in_transit'
          ? 'in_transit'
          : 'loaded';
      await tx
        .update(vehicles)
        .set({ status: nextVehStatus, updatedAt: new Date() })
        .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)));

      if (data.orderPlanId) {
        await tx
          .update(orderVehiclePlans)
          .set({
            status: 'loaded',
            linkedLrId: insertedLr.id,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(orderVehiclePlans.id, data.orderPlanId),
              eq(orderVehiclePlans.companyId, req.companyId!)
            )
          );
      }

      if (data.orderId) {
        await syncOrderRollupAndStatus(req.companyId!, data.orderId, tx);
      }

      return insertedLr;
    });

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

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'lr',
      entityId: created.id,
      summary: `Created LR ${created.lrNumber} (${created.loadingStation} -> ${created.destinationStation}, ₹${created.totalFreight})`,
    });

    const appr = await evaluateAndTriggerApproval({
      companyId: req.companyId!,
      targetType: 'builtin_lr',
      targetModuleKey: 'lr',
      targetModuleName: 'Lorry Receipt (LR)',
      recordId: created.id,
      recordRef: created.lrNumber,
      recordSummary: `${created.loadingStation} → ${created.destinationStation} · Freight ₹${created.totalFreight}`,
      recordValues: {
        totalFreight: Number(created.totalFreight),
        netWeight: Number(created.netWeight),
        productName: created.productName,
        loadingStation: created.loadingStation,
        destinationStation: created.destinationStation,
      },
      recordSnapshot: {
        lrNumber: created.lrNumber,
        lrDate: created.lrDate,
        route: `${created.loadingStation} → ${created.destinationStation}`,
        productName: created.productName,
        netWeight: created.netWeight,
        totalFreight: created.totalFreight,
      },
      actor: { id: req.dbUser!.id, email: req.dbUser!.email },
    });

    res.status(201).json({ ...created, approvalStatus: appr.approvalStatus });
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
    assertRecordNotPendingApproval(existing.approvalStatus, `LR ${existing.lrNumber}`);

    let resolvedDriverId = data.driverId ?? null;
    if (!resolvedDriverId) {
      const vehAssignments = await db
        .select()
        .from(driverVehicleAssignments)
        .where(and(eq(driverVehicleAssignments.companyId, req.companyId!), eq(driverVehicleAssignments.vehicleId, data.vehicleId)))
        .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id));
      const dateMatchedAssign = vehAssignments.find(
        (a) => a.assignedDate <= data.lrDate && (!a.unassignedDate || data.lrDate <= a.unassignedDate)
      );
      resolvedDriverId = dateMatchedAssign?.driverId ?? existing.driverId;
    }

    if (data.ownershipType === 'market' && !data.marketVendorId) {
      return res.status(400).json({
        error: 'Market Transport Vendor is required when Ownership Type is Market / Hired Vehicle.',
      });
    }

    const fkError = await ensureCompanyEntityOwnership(req.companyId!, {
      vehicleId: data.vehicleId,
      driverId: resolvedDriverId,
      customerId: data.customerId,
      consignorId: data.consignorId,
      consigneeId: data.consigneeId,
      orderId: data.orderId,
      orderPlanId: data.orderPlanId,
      marketVendorId: data.marketVendorId,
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

    const {
      netWeight: computedNet,
      totalFreight,
    } = computeLrAmounts({
      grossWeight: data.grossWeight,
      tareWeight: data.tareWeight,
      netWeight: data.netWeight,
      freightRate: data.freightRate,
      rateBasis: data.rateBasis,
      gstRate: 0,
      defaultGstRate: 0,
    });
    const gstAmount = 0;
    const updatedShortage =
      existing.unloadingStatus === 'completed' && existing.unloadingNetWeight
        ? Math.max(0, computedNet - Number(existing.unloadingNetWeight)).toFixed(3)
        : existing.shortageQty;

    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'loading',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: {
              ...data,
              lrNumber: nextLrNumber,
              driverId: resolvedDriverId,
              netWeight: computedNet,
              totalFreight,
              gstAmount,
            },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const nextOrderId = data.orderId !== undefined ? data.orderId : existing.orderId;
    const nextOrderPlanId = data.orderPlanId !== undefined ? data.orderPlanId : existing.orderPlanId;

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(lrs)
        .set({
          lrNumber: nextLrNumber,
          lrDate: data.lrDate,
          orderId: nextOrderId ?? null,
          orderPlanId: nextOrderPlanId ?? null,
          ownershipType: data.ownershipType || existing.ownershipType || 'own',
          marketVendorId:
            (data.ownershipType || existing.ownershipType) === 'market'
              ? data.marketVendorId ?? existing.marketVendorId ?? null
              : null,
          loadingStatus: data.loadingStatus || existing.loadingStatus || 'loaded',
          rateBasis: data.rateBasis || existing.rateBasis || 'loading_weight',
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
          gstRate: '0.00',
          gstAmount: '0.00',
          poNumber: data.poNumber || null,
          freightOrderNumber: data.freightOrderNumber || null,
          gatePassNumber: data.gatePassNumber || null,
          vesselDetails: data.vesselDetails || null,
          terminalJetty: data.terminalJetty || null,
          tankNumber: data.tankNumber || null,
          billOfEntry: data.billOfEntry || null,
          additionalDocDetails:
            data.additionalDocDetails !== undefined
              ? data.additionalDocDetails || null
              : existing.additionalDocDetails,
          remarks: data.remarks || null,
          ...(data.podStatus !== undefined
            ? {
                podStatus: data.podStatus,
                podReturnedDate:
                  data.podStatus === 'returned'
                    ? data.podReturnedDate || existing.podReturnedDate || new Date().toISOString().slice(0, 10)
                    : null,
              }
            : {}),
          ...(data.ewayBillNumber !== undefined ? { ewayBillNumber: data.ewayBillNumber || null } : {}),
          ...(data.ewayBillDate !== undefined ? { ewayBillDate: data.ewayBillDate || null } : {}),
          ...(data.ewayBillValidUntil !== undefined
            ? { ewayBillValidUntil: data.ewayBillValidUntil || null }
            : {}),
          ...(data.branchName !== undefined ? { branchName: data.branchName || null } : {}),
          financialYear: data.financialYear || computeFinancialYearFromDate(data.lrDate),
          attachmentDocId:
            data.attachmentDocId !== undefined ? data.attachmentDocId : existing.attachmentDocId,
          ocrExtractedData:
            data.ocrExtractedData !== undefined ? data.ocrExtractedData : existing.ocrExtractedData,
          customFields: cfCheck ? cfCheck.customFields : existing.customFields,
          updatedAt: new Date(),
        })
        .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
        .returning();

      if (data.attachmentDocId) {
        await tx
          .update(documents)
          .set({ entityId: String(row.id) })
          .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, req.companyId!)));
      }

      if (existing.orderId && existing.orderId !== nextOrderId) {
        await syncOrderRollupAndStatus(req.companyId!, existing.orderId, tx);
      }
      if (nextOrderId) {
        await syncOrderRollupAndStatus(req.companyId!, nextOrderId, tx);
      }
      return row;
    });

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
    if (error instanceof ApprovalLockedError) {
      return res.status(423).json({ error: error.message });
    }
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

    const requireWeightGate = await isWorkflowGateEnabled(req.companyId!, 'net_weight_or_gross_tare');
    if (requireWeightGate && unloadingNet <= 0) {
      return res.status(400).json({
        error:
          'Workflow gate "Unloading Entry & Shortage Calculation" requires either Unloading Net Weight or Gross/Tare weights > 0.',
      });
    }

    const loadedNet = Number(existing.netWeight);
    const shortage = Math.max(0, loadedNet - unloadingNet);

    // Evaluate active Shortage Tolerance Master rule for Party, Transporter & Driver
    const companyShortageRules = await db
      .select()
      .from(shortageToleranceRules)
      .where(
        and(
          eq(shortageToleranceRules.companyId, req.companyId!),
          eq(shortageToleranceRules.status, 'active')
        )
      );
    const matchedRule = matchShortageToleranceRule(
      companyShortageRules as unknown as ShortageToleranceRuleRow[],
      {
        customerId: existing.customerId,
        fromStation: existing.loadingStation,
        toStation: existing.destinationStation,
        productName: existing.productName,
        asOfDate: existing.lrDate || data.unloadingDate,
      }
    );
    const shortageEval = matchedRule
      ? evaluateShortageAgainstRule(matchedRule, loadedNet, shortage)
      : null;

    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'unloading',
            mode: 'entry',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: {
              lrNumber: existing.lrNumber,
              lrDate: existing.lrDate,
              netWeight: Number(existing.netWeight || 0),
              unloadingDate: data.unloadingDate,
              unloadingNetWeight: unloadingNet,
              shortageQty: shortage,
              remarks: data.remarks ?? existing.remarks ?? '',
            },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const { updated, vehicleResetToIdle } = await db.transaction(async (tx) => {
      const [unloadedLr] = await tx
        .update(lrs)
        .set({
          unloadingDate: data.unloadingDate,
          unloadingNetWeight: unloadingNet.toFixed(3),
          shortageQty: shortage.toFixed(3),
          shortageRuleId: shortageEval ? shortageEval.rule.id : null,
          shortagePartyExcess: shortageEval ? shortageEval.party.excessQtyMt.toFixed(3) : null,
          shortagePartyAmount: shortageEval ? shortageEval.party.amount.toFixed(2) : null,
          shortageTransporterExcess: shortageEval
            ? shortageEval.transporter.excessQtyMt.toFixed(3)
            : null,
          shortageTransporterAmount: shortageEval
            ? shortageEval.transporter.amount.toFixed(2)
            : null,
          shortageDriverExcess: shortageEval ? shortageEval.driver.excessQtyMt.toFixed(3) : null,
          shortageDriverAmount: shortageEval ? shortageEval.driver.amount.toFixed(2) : null,
          loadingStatus: 'unloaded',
          unloadingStatus: 'completed',
          remarks: data.remarks ?? existing.remarks,
          customFields: cfCheck ? cfCheck.customFields : existing.customFields,
          updatedAt: new Date(),
        })
        .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
        .returning();

      // Automatically reset vehicle status to 'available' if no other active/pending LR exists for this vehicle
      const otherActiveTrips = await tx
        .select({ id: lrs.id })
        .from(lrs)
        .where(
          and(
            eq(lrs.companyId, req.companyId!),
            eq(lrs.vehicleId, existing.vehicleId),
            ne(lrs.id, id),
            ne(lrs.unloadingStatus, 'completed')
          )
        )
        .limit(1);

      let resetAvailable = false;
      if (otherActiveTrips.length === 0) {
        const [veh] = await tx
          .select({ id: vehicles.id, status: vehicles.status })
          .from(vehicles)
          .where(and(eq(vehicles.id, existing.vehicleId), eq(vehicles.companyId, req.companyId!)))
          .limit(1);
        const activeTripStatuses = new Set(['running', 'loaded', 'in_transit', 'at_destination', 'returning']);
        if (veh && activeTripStatuses.has((veh.status || '').toLowerCase())) {
          await tx
            .update(vehicles)
            .set({ status: 'available', updatedAt: new Date() })
            .where(and(eq(vehicles.id, veh.id), eq(vehicles.companyId, req.companyId!)));
          resetAvailable = true;
        }
      }

      if (existing.orderPlanId) {
        await tx
          .update(orderVehiclePlans)
          .set({ status: 'completed', updatedAt: new Date() })
          .where(
            and(
              eq(orderVehiclePlans.id, existing.orderPlanId),
              eq(orderVehiclePlans.companyId, req.companyId!)
            )
          );
      }

      if (existing.orderId) {
        await syncOrderRollupAndStatus(req.companyId!, existing.orderId, tx);
      }

      return { updated: unloadedLr, vehicleResetToIdle: resetAvailable, vehicleResetToAvailable: resetAvailable };
    });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'lr_unloading',
      entityId: updated.id,
      summary: `Recorded unloading for ${updated.lrNumber}: Net ${unloadingNet.toFixed(3)} MT, Shortage ${shortage.toFixed(3)} MT${
        shortageEval
          ? ` (Excess Party: ${shortageEval.party.excessQtyMt.toFixed(3)} MT / ₹${shortageEval.party.amount.toFixed(2)}, Driver: ${shortageEval.driver.excessQtyMt.toFixed(3)} MT / ₹${shortageEval.driver.amount.toFixed(2)})`
          : ''
      }${vehicleResetToIdle ? ' · Vehicle reset to idle' : ''}`,
    });

    res.json({ ...updated, shortageEvaluation: shortageEval, vehicleResetToIdle });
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
    const [existingLr] = await db
      .select()
      .from(lrs)
      .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
      .limit(1);
    if (!existingLr) return res.status(404).json({ error: 'LR not found' });
    assertRecordNotPendingApproval(existingLr.approvalStatus, `LR ${existingLr.lrNumber}`);

    await assertNoCustomModuleDependents(req.companyId!, 'lrs', id);
    const deleted = await db.transaction(async (tx) => {
      const [del] = await tx
        .delete(lrs)
        .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
        .returning();
      if (!del) return null;

      // Reset vehicle to available if no remaining active trips exist
      const remainingActive = await tx
        .select({ id: lrs.id })
        .from(lrs)
        .where(
          and(
            eq(lrs.companyId, req.companyId!),
            eq(lrs.vehicleId, del.vehicleId),
            ne(lrs.unloadingStatus, 'completed')
          )
        )
        .limit(1);
      if (remainingActive.length === 0) {
        const [veh] = await tx
          .select({ id: vehicles.id, status: vehicles.status })
          .from(vehicles)
          .where(and(eq(vehicles.id, del.vehicleId), eq(vehicles.companyId, req.companyId!)))
          .limit(1);
        const activeTripStatuses = new Set(['running', 'loaded', 'in_transit', 'at_destination', 'returning']);
        if (veh && activeTripStatuses.has((veh.status || '').toLowerCase())) {
          await tx
            .update(vehicles)
            .set({ status: 'available', updatedAt: new Date() })
            .where(and(eq(vehicles.id, veh.id), eq(vehicles.companyId, req.companyId!)));
        }
      }

      if (del.orderPlanId) {
        await tx
          .update(orderVehiclePlans)
          .set({ linkedLrId: null, status: 'planned', updatedAt: new Date() })
          .where(
            and(
              eq(orderVehiclePlans.id, del.orderPlanId),
              eq(orderVehiclePlans.companyId, req.companyId!)
            )
          );
      }
      if (del.orderId) {
        await syncOrderRollupAndStatus(req.companyId!, del.orderId, tx);
      }

      return del;
    });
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
    if (error instanceof ApprovalLockedError) {
      return res.status(423).json({ error: error.message });
    }
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[Ops API] Delete LR failed:', error);
    res.status(500).json({ error: 'Failed to delete LR' });
  }
});

// ==================== UNIFIED LR 360° DETAIL WORKSPACE (MODULE 3) ====================
opsRouter.get('/lrs/:id/360', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid LR ID' });
    }
    const companyId = req.companyId!;

    const [lr] = await db
      .select()
      .from(lrs)
      .where(and(eq(lrs.id, id), eq(lrs.companyId, companyId)))
      .limit(1);
    if (!lr) return res.status(404).json({ error: 'LR not found' });

    const [
      vehRows,
      drvRows,
      custRows,
      partyRows,
      vendorRows,
      orderRows,
      planRows,
      docRows,
      dieselRows,
      fastagRows,
      expenseRows,
      advanceRows,
      billItemRows,
      ownerTripRows,
      benchmarkRows,
      salaryRateRows,
      shortageRuleRows,
    ] = await Promise.all([
      db.select().from(vehicles).where(and(eq(vehicles.id, lr.vehicleId), eq(vehicles.companyId, companyId))).limit(1),
      db.select().from(drivers).where(and(eq(drivers.id, lr.driverId), eq(drivers.companyId, companyId))).limit(1),
      db.select().from(customers).where(and(eq(customers.id, lr.customerId), eq(customers.companyId, companyId))).limit(1),
      db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, companyId)),
      lr.marketVendorId
        ? db.select().from(suppliers).where(and(eq(suppliers.id, lr.marketVendorId), eq(suppliers.companyId, companyId))).limit(1)
        : Promise.resolve([]),
      lr.orderId
        ? db.select().from(partyOrders).where(and(eq(partyOrders.id, lr.orderId), eq(partyOrders.companyId, companyId))).limit(1)
        : Promise.resolve([]),
      lr.orderPlanId
        ? db.select().from(orderVehiclePlans).where(and(eq(orderVehiclePlans.id, lr.orderPlanId), eq(orderVehiclePlans.companyId, companyId))).limit(1)
        : Promise.resolve([]),
      db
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
          lr.attachmentDocId
            ? and(
                eq(documents.companyId, companyId),
                or(
                  and(eq(documents.entityType, 'LR'), eq(documents.entityId, String(id))),
                  eq(documents.id, lr.attachmentDocId)
                )
              )
            : and(eq(documents.companyId, companyId), eq(documents.entityType, 'LR'), eq(documents.entityId, String(id)))
        )
        .orderBy(desc(documents.createdAt)),
      db.select().from(dieselEntries).where(and(eq(dieselEntries.companyId, companyId), eq(dieselEntries.lrId, id))).orderBy(desc(dieselEntries.entryDate)),
      db.select().from(fastagTransactions).where(and(eq(fastagTransactions.companyId, companyId), eq(fastagTransactions.lrId, id))).orderBy(desc(fastagTransactions.txnTimestamp)),
      db.select().from(vehicleExpenses).where(and(eq(vehicleExpenses.companyId, companyId), eq(vehicleExpenses.lrId, id))).orderBy(desc(vehicleExpenses.expenseDate)),
      db.select().from(driverAdvances).where(and(eq(driverAdvances.companyId, companyId), eq(driverAdvances.lrId, id))).orderBy(desc(driverAdvances.entryDate)),
      db.select().from(freightBillItems).where(and(eq(freightBillItems.companyId, companyId), eq(freightBillItems.lrId, id))).limit(1),
      db.select().from(ownerStatementTrips).where(and(eq(ownerStatementTrips.companyId, companyId), eq(ownerStatementTrips.lrId, id))).limit(1),
      db.select().from(routeBenchmarks).where(and(eq(routeBenchmarks.companyId, companyId), eq(routeBenchmarks.status, 'active'))),
      db.select().from(vehicleSalaryRates).where(and(eq(vehicleSalaryRates.companyId, companyId), eq(vehicleSalaryRates.status, 'active'))).orderBy(desc(vehicleSalaryRates.effectiveFrom)),
      lr.shortageRuleId
        ? db.select().from(shortageToleranceRules).where(and(eq(shortageToleranceRules.id, lr.shortageRuleId), eq(shortageToleranceRules.companyId, companyId))).limit(1)
        : Promise.resolve([]),
    ]);

    const veh = vehRows[0] || null;
    const drv = drvRows[0] || null;
    const cust = custRows[0] || null;
    const consignor = lr.consignorId ? partyRows.find((p) => p.id === lr.consignorId) || null : null;
    const consignee = lr.consigneeId ? partyRows.find((p) => p.id === lr.consigneeId) || null : null;
    const marketVendor = vendorRows[0] || null;
    const order = orderRows[0] || null;
    const plan = planRows[0] || null;
    const billItem = billItemRows[0] || null;
    const ownerTrip = ownerTripRows[0] || null;
    const matchedShortageRule = shortageRuleRows[0] || null;

    const [billRows, ownerStmtRows] = await Promise.all([
      billItem
        ? db.select().from(freightBills).where(and(eq(freightBills.id, billItem.freightBillId), eq(freightBills.companyId, companyId))).limit(1)
        : Promise.resolve([]),
      ownerTrip
        ? db.select().from(ownerStatements).where(and(eq(ownerStatements.id, ownerTrip.statementId), eq(ownerStatements.companyId, companyId))).limit(1)
        : Promise.resolve([]),
    ]);
    const bill = billRows[0] || null;
    const ownerStmt = ownerStmtRows[0] || null;

    // Collect all linked accounting vouchers
    const voucherIdSet = new Set<number>();
    for (const d of dieselRows) if (d.voucherId) voucherIdSet.add(d.voucherId);
    for (const e of expenseRows) if (e.voucherId) voucherIdSet.add(e.voucherId);
    for (const f of fastagRows) if (f.voucherId) voucherIdSet.add(f.voucherId);
    if (bill?.voucherId) voucherIdSet.add(bill.voucherId);
    if (ownerStmt?.voucherId) voucherIdSet.add(ownerStmt.voucherId);

    const linkedVouchers =
      voucherIdSet.size > 0
        ? await db
            .select()
            .from(vouchers)
            .where(and(eq(vouchers.companyId, companyId), inArray(vouchers.id, Array.from(voucherIdSet))))
            .orderBy(desc(vouchers.voucherDate))
        : [];

    // Split vehicleExpenses into Toll, Driver Trip On-Road Bills, and Maintenance/Other
    const fastagExpenseIds = new Set(
      fastagRows.map((f) => f.vehicleExpenseId).filter((x): x is number => Number.isInteger(x))
    );
    const isTollCat = (cat: string) => /toll|fastag/i.test(cat);
    const isTripOnRoadCat = (cat: string) =>
      /bhatta|bhatha|rto|border|police|weigh|kanta|loading|unloading|hamali|driver|trip|food|halt|parking/i.test(cat);

    const tollExpenses = expenseRows.filter((e) => isTollCat(e.category) && !fastagExpenseIds.has(e.id));
    const tripOnRoadExpenses = expenseRows.filter((e) => !isTollCat(e.category) && isTripOnRoadCat(e.category));
    const maintenanceExpenses = expenseRows.filter((e) => !isTollCat(e.category) && !isTripOnRoadCat(e.category));

    const dieselTotalLitres = Number(dieselRows.reduce((s, d) => s + Number(d.quantityLitres || 0), 0).toFixed(2));
    const dieselTotalAmount = Number(dieselRows.reduce((s, d) => s + Number(d.totalAmount || 0), 0).toFixed(2));

    const tollEntries = [
      ...fastagRows.map((f) => ({
        id: f.id,
        source: 'fastag' as const,
        txnDate: f.txnTimestamp.toISOString().slice(0, 10),
        plazaName: f.tollPlazaName,
        amount: Number(f.amount || 0),
        referenceNo: f.externalTxnId,
        matchStatus: f.matchStatus,
      })),
      ...tollExpenses.map((e) => ({
        id: e.id,
        source: 'expense' as const,
        txnDate: e.expenseDate,
        plazaName: e.remarks || e.category,
        amount: Number(e.amount || 0),
        referenceNo: e.referenceNumber || null,
        matchStatus: 'manual_expense',
      })),
    ];
    const tollTotalAmount = Number(tollEntries.reduce((s, t) => s + t.amount, 0).toFixed(2));

    const totalAdvance = Number(
      advanceRows
        .filter((a) => a.entryType !== 'deduction')
        .reduce((s, a) => s + Number(a.amount || 0), 0)
        .toFixed(2)
    );
    const totalTripExpenses = Number(tripOnRoadExpenses.reduce((s, e) => s + Number(e.amount || 0), 0).toFixed(2));
    const tripBhatta = Number(lr.tripDriverBhatta || 0);
    const maintenanceTotal = Number(maintenanceExpenses.reduce((s, e) => s + Number(e.amount || 0), 0).toFixed(2));

    // Allocated Driver Salary (Own Fleet) OR Market Vehicle Hire
    const isMarket =
      lr.ownershipType === 'market' ||
      (veh?.ownershipType || '').toLowerCase() === 'market_hired';

    const norm = (s?: string | null) => (s || '').trim().toLowerCase();
    const matchedBenchmark =
      benchmarkRows.find(
        (b) =>
          norm(b.fromStation) === norm(lr.loadingStation) &&
          norm(b.toStation) === norm(lr.destinationStation) &&
          b.vehicleType &&
          veh?.vehicleType &&
          norm(b.vehicleType) === norm(veh.vehicleType)
      ) ||
      benchmarkRows.find(
        (b) =>
          norm(b.fromStation) === norm(lr.loadingStation) &&
          norm(b.toStation) === norm(lr.destinationStation)
      ) ||
      null;

    const matchedSalRate =
      salaryRateRows.find((r) => r.vehicleId === lr.vehicleId) ||
      salaryRateRows.find((r) => r.vehicleType && veh?.vehicleType && norm(r.vehicleType) === norm(veh.vehicleType)) ||
      null;

    const monthlyVehicleSalaryRate = matchedSalRate
      ? Number(matchedSalRate.monthlySalaryRate || 0)
      : drv && drv.salaryType === 'monthly'
      ? Number(drv.salaryRate || 0)
      : 0;
    const dailySalaryRate =
      matchedSalRate && Number(matchedSalRate.dailySalaryRate || 0) > 0
        ? Number(matchedSalRate.dailySalaryRate)
        : Number((monthlyVehicleSalaryRate / 30).toFixed(2));

    let routeBenchmarkDays = 0;
    let benchmarkSource = 'Not configured in Route Benchmark Master';
    if (matchedBenchmark && Number(matchedBenchmark.benchmarkDays || 0) > 0) {
      routeBenchmarkDays = Number(matchedBenchmark.benchmarkDays);
      benchmarkSource = `Route Benchmark Master (${matchedBenchmark.fromStation} -> ${matchedBenchmark.toStation})`;
    } else if (lr.unloadingDate && lr.lrDate) {
      const diffMs = new Date(lr.unloadingDate).getTime() - new Date(lr.lrDate).getTime();
      if (Number.isFinite(diffMs) && diffMs >= 0) {
        routeBenchmarkDays = Math.max(1, Math.round(diffMs / 86400000) + 1);
        benchmarkSource = 'Actual Trip Days (LR Date -> Unloading Date fallback)';
      }
    }

    const allocatedSalaryAmount = !isMarket
      ? Number(((monthlyVehicleSalaryRate / 30) * routeBenchmarkDays).toFixed(2))
      : 0;

    const marketHireGross = isMarket
      ? ownerTrip
        ? Number(ownerTrip.grossFreight || 0)
        : 0
      : 0;
    const marketHireTds = isMarket && ownerStmt && Number(ownerStmt.grossFreight || 0) > 0 && ownerTrip
      ? Number(((Number(ownerStmt.tdsAmount || 0) * Number(ownerTrip.grossFreight || 0)) / Number(ownerStmt.grossFreight)).toFixed(2))
      : 0;
    const marketHireDeductions = isMarket && ownerTrip
      ? Number(
          (
            Number(ownerTrip.shortageDeduction || 0) +
            Number(ownerTrip.advanceDeduction || 0) +
            Number(ownerTrip.dieselDeduction || 0)
          ).toFixed(2)
        )
      : 0;
    const marketHireNetPayable = isMarket
      ? Number(Math.max(0, marketHireGross - marketHireTds - marketHireDeductions).toFixed(2))
      : 0;

    // Shortage & 100% Driver Recovery verification
    const partyDeductionAmount = Number(lr.shortagePartyAmount || billItem?.shortageDeduction || 0);
    const transporterDeductionAmount = Number(lr.shortageTransporterAmount || 0);
    const driverRecoveryAmount = Number(
      lr.shortageDriverAmount || lr.tripShortageDeduction || 0
    );
    const driverRecoveryPctOfParty =
      partyDeductionAmount > 0
        ? Number(((driverRecoveryAmount / partyDeductionAmount) * 100).toFixed(1))
        : 100;

    // Live LR Profit & Loss
    const freightRevenue = Number(lr.totalFreight || 0);
    const netFreightRevenue = Number(
      (freightRevenue - partyDeductionAmount + driverRecoveryAmount).toFixed(2)
    );
    const tripBillsAndBhatta = Number((totalTripExpenses + tripBhatta).toFixed(2));
    const allocatedSalaryOrMarketHire = isMarket ? marketHireGross : allocatedSalaryAmount;
    const totalDirectCost = Number(
      (
        dieselTotalAmount +
        tollTotalAmount +
        tripBillsAndBhatta +
        allocatedSalaryOrMarketHire +
        maintenanceTotal
      ).toFixed(2)
    );
    const netProfit = Number((netFreightRevenue - totalDirectCost).toFixed(2));
    const profitMarginPct =
      netFreightRevenue > 0 ? Number(((netProfit / netFreightRevenue) * 100).toFixed(2)) : 0;

    const kmBasis =
      Number(lr.actualGpsKm || 0) > 0
        ? Number(lr.actualGpsKm)
        : Number(lr.totalRoundTripKm || 0) > 0
        ? Number(lr.totalRoundTripKm)
        : Number(lr.plannedKm || 0);
    const costPerKm = kmBasis > 0 ? Number((totalDirectCost / kmBasis).toFixed(2)) : null;
    const revenuePerKm = kmBasis > 0 ? Number((netFreightRevenue / kmBasis).toFixed(2)) : null;

    const payload: Lr360DetailResponse = {
      lr: {
        id: lr.id,
        lrNumber: lr.lrNumber,
        lrDate: lr.lrDate,
        financialYear: lr.financialYear,
        branchName: lr.branchName,
        ownershipType: isMarket ? 'market' : 'own',
        loadingStatus: lr.loadingStatus || (lr.unloadingStatus === 'completed' ? 'unloaded' : 'loaded'),
        unloadingStatus: lr.unloadingStatus,
        billingStatus: lr.billingStatus,
        statementStatus: lr.statementStatus,
        podStatus: lr.podStatus,
        podReturnedDate: lr.podReturnedDate,
        productName: lr.productName,
        loadingStation: lr.loadingStation,
        destinationStation: lr.destinationStation,
        returnStation: lr.returnStation,
        grossWeight: Number(lr.grossWeight || 0),
        tareWeight: Number(lr.tareWeight || 0),
        netWeight: Number(lr.netWeight || 0),
        unloadingDate: lr.unloadingDate,
        unloadingNetWeight: lr.unloadingNetWeight !== null ? Number(lr.unloadingNetWeight) : null,
        shortageQty: Number(lr.shortageQty || 0),
        freightRate: Number(lr.freightRate || 0),
        rateBasis: lr.rateBasis || 'loading_weight',
        totalFreight: freightRevenue,
        vesselDetails: lr.vesselDetails,
        freightOrderNumber: lr.freightOrderNumber,
        tankNumber: lr.tankNumber,
        billOfEntry: lr.billOfEntry,
        poNumber: lr.poNumber,
        gatePassNumber: lr.gatePassNumber,
        terminalJetty: lr.terminalJetty,
        additionalDocDetails: lr.additionalDocDetails ?? null,
        ewayBillNumber: lr.ewayBillNumber,
        ewayBillDate: lr.ewayBillDate,
        ewayBillValidUntil: lr.ewayBillValidUntil,
        plannedKm: lr.plannedKm !== null ? Number(lr.plannedKm) : null,
        actualGpsKm: lr.actualGpsKm !== null ? Number(lr.actualGpsKm) : null,
        totalRoundTripKm: lr.totalRoundTripKm !== null ? Number(lr.totalRoundTripKm) : null,
        remarks: lr.remarks,
        tripSettlementStatus: lr.tripSettlementStatus,
        tripDriverBhatta: tripBhatta,
        tripShortageDeduction: Number(lr.tripShortageDeduction || 0),
        ocrExtractedData: lr.ocrExtractedData || null,
        customFields: lr.customFields || {},
        createdAt: lr.createdAt.toISOString(),
        updatedAt: lr.updatedAt.toISOString(),
      },
      order: order
        ? {
            id: order.id,
            orderNumber: order.orderNumber,
            orderDate: order.orderDate,
            orderedQtyMt: Number(order.orderedQtyMt || 0),
            deliveryDeadline: order.deliveryDeadline,
            status: order.status,
            planId: plan?.id ?? null,
            plannedDispatchDate: plan?.plannedDispatchDate ?? null,
            conflictOverride: Boolean(plan?.conflictOverride),
            conflictOverrideReason: plan?.conflictOverrideReason ?? null,
          }
        : null,
      vehicle: veh
        ? {
            id: veh.id,
            registrationNumber: veh.registrationNumber,
            vehicleType: veh.vehicleType,
            ownershipType: veh.ownershipType,
            ownerName: veh.ownerName,
            capacityMt: Number(veh.capacityMt || 0),
            status: veh.status,
          }
        : null,
      marketVendor: marketVendor
        ? {
            id: marketVendor.id,
            supplierName: marketVendor.supplierName,
            mobile: marketVendor.mobile,
            gstin: marketVendor.gstin,
          }
        : null,
      driver: drv
        ? {
            id: drv.id,
            fullName: drv.fullName,
            fatherName: drv.fatherName,
            mobile: drv.mobile,
            licenceNumber: drv.licenceNumber,
            salaryType: drv.salaryType,
            salaryRate: Number(drv.salaryRate || 0),
          }
        : null,
      parties: {
        customer: cust
          ? { id: cust.id, name: cust.customerName, gstin: cust.gstin, mobile: cust.mobile }
          : null,
        consignor: consignor
          ? { id: consignor.id, name: consignor.name, city: consignor.city, gstin: consignor.gstin }
          : null,
        consignee: consignee
          ? { id: consignee.id, name: consignee.name, city: consignee.city, gstin: consignee.gstin }
          : null,
      },
      shortage: {
        loadedMt: Number(lr.netWeight || 0),
        unloadedMt: lr.unloadingNetWeight !== null ? Number(lr.unloadingNetWeight) : null,
        shortageMt: Number(lr.shortageQty || 0),
        ruleMatched: Boolean(matchedShortageRule || lr.shortageRuleId),
        ruleSummary: matchedShortageRule
          ? `${matchedShortageRule.fromStation} -> ${matchedShortageRule.toStation} (${matchedShortageRule.productName}) · Party tol ${matchedShortageRule.partyMaxAllowed}, Driver tol ${matchedShortageRule.driverMaxAllowed}`
          : null,
        partyExcessMt: Number(lr.shortagePartyExcess || 0),
        partyDeductionAmount,
        transporterExcessMt: Number(lr.shortageTransporterExcess || 0),
        transporterDeductionAmount,
        driverExcessMt: Number(lr.shortageDriverExcess || 0),
        driverRecoveryAmount,
        driverRecoveryPctOfParty,
        driverRecoveryEnforced100Pct: partyDeductionAmount === 0 || driverRecoveryAmount >= partyDeductionAmount,
      },
      documents: docRows.map((d) => ({
        id: d.id,
        fileName: d.fileName,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        docCategory: d.docCategory,
        isPrimary: d.id === lr.attachmentDocId,
        createdAt: d.createdAt.toISOString(),
      })),
      diesel: {
        entries: dieselRows.map((d) => ({
          id: d.id,
          entryDate: d.entryDate,
          pumpName: d.pumpName,
          source: /bpcl|smartfleet/i.test(d.pumpName) ? 'BPCL' : /workshop|yard|kandla/i.test(d.pumpName) ? 'Workshop' : 'Pump',
          quantityLitres: Number(d.quantityLitres || 0),
          ratePerLitre: Number(d.ratePerLitre || 0),
          totalAmount: Number(d.totalAmount || 0),
          invoiceNumber: d.invoiceNumber,
          paymentMode: d.paymentMode,
        })),
        totalLitres: dieselTotalLitres,
        totalAmount: dieselTotalAmount,
      },
      tolls: {
        entries: tollEntries,
        totalAmount: tollTotalAmount,
      },
      driverAdvancesAndBills: {
        advances: advanceRows.map((a) => ({
          id: a.id,
          entryDate: a.entryDate,
          entryType: a.entryType,
          amount: Number(a.amount || 0),
          paymentMode: a.paymentMode,
          referenceNumber: a.referenceNumber,
          remarks: a.remarks,
          status: a.status,
        })),
        tripExpenses: tripOnRoadExpenses.map((e) => ({
          id: e.id,
          expenseDate: e.expenseDate,
          category: e.category,
          amount: Number(e.amount || 0),
          paymentMode: e.paymentMode,
          referenceNumber: e.referenceNumber,
          remarks: e.remarks,
        })),
        totalAdvance,
        totalTripExpenses,
        tripBhatta,
      },
      salaryOrMarketHire: {
        mode: isMarket ? 'market_hire' : 'own_allocated_salary',
        monthlyVehicleSalaryRate,
        dailySalaryRate,
        routeBenchmarkDays,
        benchmarkSource,
        allocatedSalaryAmount,
        marketHireGross,
        marketHireTds,
        marketHireDeductions,
        marketHireNetPayable,
        ownerStatementNumber: ownerStmt?.statementNumber ?? null,
        ownerStatementStatus: ownerStmt?.paymentStatus ?? null,
      },
      maintenanceAndOtherExpenses: {
        entries: maintenanceExpenses.map((e) => ({
          id: e.id,
          expenseDate: e.expenseDate,
          category: e.category,
          amount: Number(e.amount || 0),
          paymentMode: e.paymentMode,
          referenceNumber: e.referenceNumber,
          remarks: e.remarks,
        })),
        totalAmount: maintenanceTotal,
      },
      billingAndCollection: {
        billId: bill?.id ?? null,
        billNumber: bill?.billNumber ?? null,
        billDate: bill?.billDate ?? null,
        billType: bill?.billType ?? null,
        taxableAmount: bill ? Number(bill.taxableValue || 0) : 0,
        gstAmount: bill
          ? Number(
              (
                Number(bill.cgstAmount || 0) +
                Number(bill.sgstAmount || 0) +
                Number(bill.igstAmount || 0)
              ).toFixed(2)
            )
          : 0,
        finalBillAmount: bill ? Number(bill.finalBillAmount || 0) : 0,
        paymentStatus: bill?.paymentStatus || (lr.billingStatus === 'paid' ? 'Paid' : 'Unbilled'),
        courierStatus: bill ? 'Pending Dispatch' : 'Not Billed',
      },
      vouchers: linkedVouchers.map((v) => ({
        id: v.id,
        voucherNumber: v.voucherNumber,
        voucherType: v.voucherType,
        voucherDate: v.voucherDate,
        narration: v.narration,
        totalDebit: Number(v.totalDebit || 0),
        totalCredit: Number(v.totalCredit || 0),
      })),
      profitability: {
        freightRevenue,
        shortagePartyDeduction: partyDeductionAmount,
        driverShortageRecovery: driverRecoveryAmount,
        netFreightRevenue,
        dieselCost: dieselTotalAmount,
        tollCost: tollTotalAmount,
        tripBillsAndBhatta,
        allocatedSalaryOrMarketHire,
        maintenanceAndOtherCost: maintenanceTotal,
        totalDirectCost,
        netProfit,
        profitMarginPct,
        costPerKm,
        revenuePerKm,
      },
    };

    res.json(payload);
  } catch (error) {
    console.error('[Ops API] GET /lrs/:id/360 failed:', error);
    res.status(500).json({ error: 'Failed to load Unified LR 360° workspace' });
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
    const dupInvoiceGateEnabled = await isWorkflowGateEnabled(req.companyId!, 'duplicate_invoice_check');
    if (data.invoiceNumber && data.invoiceNumber.trim()) {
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
          error: `Duplicate diesel slip / invoice "${data.invoiceNumber.trim().toUpperCase()}" already recorded${dupInvoiceGateEnabled ? ' (blocked by duplicate invoice workflow gate)' : ''}.`,
        });
      }
    }

    const lrRef = await resolveOptionalCompanyLr(req.companyId!, data.lrId);
    if (lrRef.error) return res.status(403).json({ error: lrRef.error });

    const total = data.quantityLitres * data.ratePerLitre;
    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'diesel_entry',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data, totalAmount: total },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    const created = await db.transaction(async (tx) => {
      const [veh] = await tx
        .select({ registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)))
        .limit(1);

      const [entry] = await tx
        .insert(dieselEntries)
        .values({
          companyId: req.companyId!,
          entryDate: data.entryDate,
          vehicleId: data.vehicleId,
          driverId: data.driverId || null,
          supplierId: data.supplierId || null,
          lrId: lrRef.lrId,
          lrNumber: lrRef.lrNumber,
          pumpName: data.pumpName,
          quantityLitres: data.quantityLitres.toFixed(2),
          ratePerLitre: data.ratePerLitre.toFixed(2),
          totalAmount: total.toFixed(2),
          odometerReading: data.odometerReading ?? null,
          paymentMode: data.paymentMode,
          invoiceNumber: data.invoiceNumber ? data.invoiceNumber.trim().toUpperCase() : null,
          remarks: data.remarks || null,
          customFields: cfCheck.customFields,
        })
        .returning();

      const voucherId = await syncDieselEntryVoucher(tx, {
        companyId: req.companyId!,
        dieselId: entry.id,
        entryDate: entry.entryDate,
        vehicleReg: veh?.registrationNumber || `VEH-${data.vehicleId}`,
        lrNumber: lrRef.lrNumber,
        pumpName: entry.pumpName,
        quantityLitres: data.quantityLitres,
        totalAmount: total,
        paymentMode: entry.paymentMode,
        invoiceNumber: entry.invoiceNumber,
        supplierId: entry.supplierId,
        userId: req.dbUser!.id,
      });

      if (voucherId) {
        const [withVoucher] = await tx
          .update(dieselEntries)
          .set({ voucherId })
          .where(and(eq(dieselEntries.id, entry.id), eq(dieselEntries.companyId, req.companyId!)))
          .returning();
        return withVoucher || entry;
      }
      return entry;
    });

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

    const lrRef =
      data.lrId !== undefined
        ? await resolveOptionalCompanyLr(req.companyId!, data.lrId)
        : { lrId: existing.lrId, lrNumber: existing.lrNumber };
    if ('error' in lrRef && lrRef.error) return res.status(403).json({ error: lrRef.error });

    const total = data.quantityLitres * data.ratePerLitre;
    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'diesel_entry',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data, totalAmount: total },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }
    const updated = await db.transaction(async (tx) => {
      const [veh] = await tx
        .select({ registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)))
        .limit(1);

      const [entry] = await tx
        .update(dieselEntries)
        .set({
          entryDate: data.entryDate,
          vehicleId: data.vehicleId,
          driverId: data.driverId || null,
          supplierId: data.supplierId || null,
          lrId: lrRef.lrId,
          lrNumber: lrRef.lrNumber,
          pumpName: data.pumpName,
          quantityLitres: data.quantityLitres.toFixed(2),
          ratePerLitre: data.ratePerLitre.toFixed(2),
          totalAmount: total.toFixed(2),
          odometerReading: data.odometerReading ?? null,
          paymentMode: data.paymentMode,
          invoiceNumber: data.invoiceNumber ? data.invoiceNumber.trim().toUpperCase() : null,
          remarks: data.remarks || null,
          customFields: cfCheck ? cfCheck.customFields : existing.customFields,
        })
        .where(and(eq(dieselEntries.id, id), eq(dieselEntries.companyId, req.companyId!)))
        .returning();

      if (!entry) return null;

      const voucherId = await syncDieselEntryVoucher(tx, {
        companyId: req.companyId!,
        dieselId: entry.id,
        existingVoucherId: existing.voucherId,
        entryDate: entry.entryDate,
        vehicleReg: veh?.registrationNumber || `VEH-${data.vehicleId}`,
        lrNumber: lrRef.lrNumber,
        pumpName: entry.pumpName,
        quantityLitres: data.quantityLitres,
        totalAmount: total,
        paymentMode: entry.paymentMode,
        invoiceNumber: entry.invoiceNumber,
        supplierId: entry.supplierId,
        userId: req.dbUser!.id,
      });

      if (voucherId && voucherId !== entry.voucherId) {
        const [withV] = await tx
          .update(dieselEntries)
          .set({ voucherId })
          .where(and(eq(dieselEntries.id, entry.id), eq(dieselEntries.companyId, req.companyId!)))
          .returning();
        return withV || entry;
      }
      return entry;
    });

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
    const deleted = await db.transaction(async (tx) => {
      const [del] = await tx
        .delete(dieselEntries)
        .where(and(eq(dieselEntries.id, id), eq(dieselEntries.companyId, req.companyId!)))
        .returning();
      if (!del) return null;
      await deleteLinkedVoucher(tx, req.companyId!, del.voucherId);
      return del;
    });
    if (!deleted) return res.status(404).json({ error: 'Entry not found' });
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'diesel',
      entityId: id,
      summary: `Deleted diesel entry #${id} (${deleted.quantityLitres}L, ₹${deleted.totalAmount})`,
    });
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
    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'vehicle_expense',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    const lrRef = await resolveOptionalCompanyLr(req.companyId!, data.lrId);
    if (lrRef.error) return res.status(403).json({ error: lrRef.error });

    const created = await db.transaction(async (tx) => {
      const [veh] = await tx
        .select({ registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)))
        .limit(1);

      const [exp] = await tx
        .insert(vehicleExpenses)
        .values({
          companyId: req.companyId!,
          expenseDate: data.expenseDate,
          vehicleId: data.vehicleId,
          lrId: lrRef.lrId,
          lrNumber: lrRef.lrNumber,
          category: data.category,
          amount: data.amount.toFixed(2),
          paymentMode: data.paymentMode,
          accountName: data.accountName,
          referenceNumber: data.referenceNumber || null,
          remarks: data.remarks || null,
          customFields: cfCheck.customFields,
        })
        .returning();

      const voucherId = await syncVehicleExpenseVoucher(tx, {
        companyId: req.companyId!,
        expenseId: exp.id,
        expenseDate: exp.expenseDate,
        vehicleReg: veh?.registrationNumber || `VEH-${data.vehicleId}`,
        lrNumber: lrRef.lrNumber,
        category: exp.category,
        amount: data.amount,
        paymentMode: exp.paymentMode,
        accountName: exp.accountName,
        referenceNumber: exp.referenceNumber,
        userId: req.dbUser!.id,
      });

      if (voucherId) {
        const [withV] = await tx
          .update(vehicleExpenses)
          .set({ voucherId })
          .where(and(eq(vehicleExpenses.id, exp.id), eq(vehicleExpenses.companyId, req.companyId!)))
          .returning();
        return withV || exp;
      }
      return exp;
    });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'vehicle_expense',
      entityId: created.id,
      summary: `Recorded ${created.category} expense of ₹${created.amount}`,
    });

    const appr = await evaluateAndTriggerApproval({
      companyId: req.companyId!,
      targetType: 'builtin_expense',
      targetModuleKey: 'vehicle_expense',
      targetModuleName: 'Vehicle Expense',
      recordId: created.id,
      recordRef: `EXP-${created.id}`,
      recordSummary: `${created.category} · ₹${created.amount} (${created.paymentMode})`,
      recordValues: {
        amount: Number(created.amount),
        category: created.category,
        paymentMode: created.paymentMode,
      },
      recordSnapshot: {
        expenseDate: created.expenseDate,
        category: created.category,
        amount: created.amount,
        paymentMode: created.paymentMode,
        referenceNumber: created.referenceNumber,
        remarks: created.remarks,
      },
      actor: { id: req.dbUser!.id, email: req.dbUser!.email },
    });

    res.status(201).json({ ...created, approvalStatus: appr.approvalStatus });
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
    assertRecordNotPendingApproval(existing.approvalStatus, `Vehicle Expense #${existing.id}`);

    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'vehicle_expense',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const lrRef =
      data.lrId !== undefined
        ? await resolveOptionalCompanyLr(req.companyId!, data.lrId)
        : { lrId: existing.lrId, lrNumber: existing.lrNumber };
    if ('error' in lrRef && lrRef.error) return res.status(403).json({ error: lrRef.error });

    const updated = await db.transaction(async (tx) => {
      const [veh] = await tx
        .select({ registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)))
        .limit(1);

      const [exp] = await tx
        .update(vehicleExpenses)
        .set({
          expenseDate: data.expenseDate,
          vehicleId: data.vehicleId,
          lrId: lrRef.lrId,
          lrNumber: lrRef.lrNumber,
          category: data.category,
          amount: data.amount.toFixed(2),
          paymentMode: data.paymentMode,
          accountName: data.accountName,
          referenceNumber: data.referenceNumber || null,
          remarks: data.remarks || null,
          customFields: cfCheck ? cfCheck.customFields : existing.customFields,
        })
        .where(and(eq(vehicleExpenses.id, id), eq(vehicleExpenses.companyId, req.companyId!)))
        .returning();

      if (!exp) return null;

      const voucherId = await syncVehicleExpenseVoucher(tx, {
        companyId: req.companyId!,
        expenseId: exp.id,
        existingVoucherId: existing.voucherId,
        expenseDate: exp.expenseDate,
        vehicleReg: veh?.registrationNumber || `VEH-${data.vehicleId}`,
        lrNumber: lrRef.lrNumber,
        category: exp.category,
        amount: data.amount,
        paymentMode: exp.paymentMode,
        accountName: exp.accountName,
        referenceNumber: exp.referenceNumber,
        userId: req.dbUser!.id,
      });

      if (voucherId && voucherId !== exp.voucherId) {
        const [withV] = await tx
          .update(vehicleExpenses)
          .set({ voucherId })
          .where(and(eq(vehicleExpenses.id, exp.id), eq(vehicleExpenses.companyId, req.companyId!)))
          .returning();
        return withV || exp;
      }
      return exp;
    });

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

    let finalApprovalStatus = updated.approvalStatus;
    if (existing.approvalStatus !== 'approved') {
      const appr = await evaluateAndTriggerApproval({
        companyId: req.companyId!,
        targetType: 'builtin_expense',
        targetModuleKey: 'vehicle_expense',
        targetModuleName: 'Vehicle Expense',
        recordId: updated.id,
        recordRef: `EXP-${updated.id}`,
        recordSummary: `${updated.category} · ₹${updated.amount} (${updated.paymentMode})`,
        recordValues: {
          amount: Number(updated.amount),
          category: updated.category,
          paymentMode: updated.paymentMode,
        },
        recordSnapshot: {
          expenseDate: updated.expenseDate,
          category: updated.category,
          amount: updated.amount,
          paymentMode: updated.paymentMode,
          referenceNumber: updated.referenceNumber,
          remarks: updated.remarks,
        },
        actor: { id: req.dbUser!.id, email: req.dbUser!.email },
      });
      if (appr.triggered) finalApprovalStatus = 'pending';
    }

    res.json({ ...updated, approvalStatus: finalApprovalStatus });
  } catch (error) {
    if (error instanceof ApprovalLockedError) {
      return res.status(423).json({ error: error.message });
    }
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
    const [existing] = await db
      .select()
      .from(vehicleExpenses)
      .where(and(eq(vehicleExpenses.id, id), eq(vehicleExpenses.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Expense not found' });
    assertRecordNotPendingApproval(existing.approvalStatus, `Vehicle Expense #${existing.id}`);

    const deleted = await db.transaction(async (tx) => {
      const [del] = await tx
        .delete(vehicleExpenses)
        .where(and(eq(vehicleExpenses.id, id), eq(vehicleExpenses.companyId, req.companyId!)))
        .returning();
      if (!del) return null;
      await deleteLinkedVoucher(tx, req.companyId!, del.voucherId);
      return del;
    });
    if (!deleted) return res.status(404).json({ error: 'Expense not found' });
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'vehicle_expense',
      entityId: id,
      summary: `Deleted ${deleted.category} expense #${id} (₹${deleted.amount})`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    if (error instanceof ApprovalLockedError) {
      return res.status(423).json({ error: error.message });
    }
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
