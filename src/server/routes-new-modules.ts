import { Router } from 'express';
import { and, asc, desc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  companies,
  customers,
  dieselEntries,
  driverAdvances,
  driverSalarySettlementLines,
  driverSalarySettlements,
  driverVehicleAssignments,
  drivers,
  freightBillItems,
  freightBills,
  lrs,
  ownerStatementTrips,
  ownerStatements,
  shortageToleranceRules,
  vehicleOwners,
  vehicleSalaryRates,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { computeFinancialYearFromDate } from '../shared/lr-register-types.ts';
import {
  inclusiveDaysBetween,
  numberToIndianRupeesWords,
  round2,
  round3,
} from '../shared/erp-new-modules.ts';
import {
  deleteLinkedVoucher,
  isWorkflowGateEnabled,
  resolveGstModeForParty,
  syncDriverSettlementVoucher,
  syncFreightBillVoucher,
  syncOwnerStatementVoucher,
} from './accounting-engine.ts';

export const mastersExtensionRouter = Router();
export const financeExtensionRouter = Router();

function num(v: string | number | null | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function handleErr(res: any, error: unknown, fallback: string) {
  if (error instanceof z.ZodError) {
    return res.status(400).json({ error: error.issues[0]?.message || 'Validation failed' });
  }
  const pgCode = (error as any)?.code || (error as any)?.cause?.code;
  if (pgCode === '23505') {
    return res.status(409).json({ error: 'A duplicate record with this number already exists.' });
  }
  console.error(`[ERP Modules API] ${fallback}:`, error);
  return res.status(500).json({ error: fallback });
}

// ============================================================================
// MODULE 2: SHORTAGE TOLERANCE & RATE MASTER (/api/masters/shortage-rules)
// ============================================================================
const shortageRuleSchema = z.object({
  partyCustomerId: z.coerce.number().int().positive().optional().nullable(),
  partyName: z.string().trim().max(180).optional().nullable(),
  fromStation: z.string().trim().min(1, 'From Station is required').max(120),
  toStation: z.string().trim().min(1, 'To Station is required').max(120),
  productName: z.string().trim().min(1, 'Product is required').max(140),
  effectiveFrom: z.string().trim().min(8, 'Effective Date (WEF) is required').max(20),
  effectiveTo: z.string().trim().max(20).optional().nullable(),
  toleranceType: z.enum(['quantity', 'percentage']).default('quantity'),
  deductionCondition: z
    .enum(['excess_over_allowed', 'full_if_exceeded', 'no_deduction'])
    .default('excess_over_allowed'),
  rateUnit: z.enum(['per_mt', 'per_kg', 'material_value']).default('per_mt'),
  calculationMethod: z.string().trim().max(120).optional().nullable(),
  requiresApproval: z.boolean().optional().default(false),
  agreementRemarks: z.string().trim().max(500).optional().nullable(),
  partyMaxAllowed: z.coerce.number().min(0).default(0),
  partyShortageRate: z.coerce.number().min(0).default(0),
  partyRemarks: z.string().trim().max(300).optional().nullable(),
  transporterMaxAllowed: z.coerce.number().min(0).default(0),
  transporterShortageRate: z.coerce.number().min(0).default(0),
  transporterRemarks: z.string().trim().max(300).optional().nullable(),
  driverMaxAllowed: z.coerce.number().min(0).default(0),
  driverShortageRate: z.coerce.number().min(0).default(0),
  driverRemarks: z.string().trim().max(300).optional().nullable(),
  status: z.enum(['active', 'inactive']).default('active'),
});

mastersExtensionRouter.get(
  '/shortage-rules',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const rows = await db
        .select()
        .from(shortageToleranceRules)
        .where(eq(shortageToleranceRules.companyId, cid))
        .orderBy(desc(shortageToleranceRules.effectiveFrom), desc(shortageToleranceRules.id));
      res.json(rows);
    } catch (error) {
      handleErr(res, error, 'Failed to load shortage tolerance rules');
    }
  }
);

mastersExtensionRouter.post(
  '/shortage-rules',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const data = shortageRuleSchema.parse(req.body);

      let resolvedPartyName = data.partyName || null;
      if (data.partyCustomerId) {
        const [cust] = await db
          .select({ id: customers.id, customerName: customers.customerName })
          .from(customers)
          .where(and(eq(customers.id, data.partyCustomerId), eq(customers.companyId, cid)))
          .limit(1);
        if (!cust) {
          return res.status(403).json({ error: 'Selected party/customer does not belong to this company.' });
        }
        resolvedPartyName = cust.customerName;
      }

      const [created] = await db
        .insert(shortageToleranceRules)
        .values({
          companyId: cid,
          partyCustomerId: data.partyCustomerId ?? null,
          partyName: resolvedPartyName,
          fromStation: data.fromStation,
          toStation: data.toStation,
          productName: data.productName,
          effectiveFrom: data.effectiveFrom,
          effectiveTo: data.effectiveTo || null,
          toleranceType: data.toleranceType,
          deductionCondition: data.deductionCondition,
          rateUnit: data.rateUnit,
          calculationMethod: data.calculationMethod || 'net_weight_diff',
          requiresApproval: Boolean(data.requiresApproval),
          agreementRemarks: data.agreementRemarks || null,
          partyMaxAllowed: round3(data.partyMaxAllowed).toFixed(3),
          partyShortageRate: round2(data.partyShortageRate).toFixed(2),
          partyRemarks: data.partyRemarks || null,
          transporterMaxAllowed: round3(data.transporterMaxAllowed).toFixed(3),
          transporterShortageRate: round2(data.transporterShortageRate).toFixed(2),
          transporterRemarks: data.transporterRemarks || null,
          driverMaxAllowed: round3(data.driverMaxAllowed).toFixed(3),
          driverShortageRate: round2(data.driverShortageRate).toFixed(2),
          driverRemarks: data.driverRemarks || null,
          status: data.status,
        })
        .returning();

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'shortage_tolerance_rule',
        entityId: created.id,
        summary: `Added Shortage Policy: ${created.partyName || 'All Parties'} · ${created.fromStation} -> ${created.toStation} (${created.productName}, WEF ${created.effectiveFrom}, ${created.deductionCondition})`,
      });

      res.status(201).json(created);
    } catch (error) {
      handleErr(res, error, 'Failed to create shortage tolerance rule');
    }
  }
);

mastersExtensionRouter.put(
  '/shortage-rules/:id',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid rule ID' });
      const data = shortageRuleSchema.parse(req.body);

      const [existing] = await db
        .select()
        .from(shortageToleranceRules)
        .where(and(eq(shortageToleranceRules.id, id), eq(shortageToleranceRules.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Shortage rule not found' });

      let resolvedPartyName = data.partyName || null;
      if (data.partyCustomerId) {
        const [cust] = await db
          .select({ id: customers.id, customerName: customers.customerName })
          .from(customers)
          .where(and(eq(customers.id, data.partyCustomerId), eq(customers.companyId, cid)))
          .limit(1);
        if (!cust) {
          return res.status(403).json({ error: 'Selected party/customer does not belong to this company.' });
        }
        resolvedPartyName = cust.customerName;
      }

      const [updated] = await db
        .update(shortageToleranceRules)
        .set({
          partyCustomerId: data.partyCustomerId ?? null,
          partyName: resolvedPartyName,
          fromStation: data.fromStation,
          toStation: data.toStation,
          productName: data.productName,
          effectiveFrom: data.effectiveFrom,
          effectiveTo: data.effectiveTo || null,
          toleranceType: data.toleranceType,
          deductionCondition: data.deductionCondition,
          rateUnit: data.rateUnit,
          calculationMethod: data.calculationMethod || 'net_weight_diff',
          requiresApproval: Boolean(data.requiresApproval),
          agreementRemarks: data.agreementRemarks || null,
          partyMaxAllowed: round3(data.partyMaxAllowed).toFixed(3),
          partyShortageRate: round2(data.partyShortageRate).toFixed(2),
          partyRemarks: data.partyRemarks || null,
          transporterMaxAllowed: round3(data.transporterMaxAllowed).toFixed(3),
          transporterShortageRate: round2(data.transporterShortageRate).toFixed(2),
          transporterRemarks: data.transporterRemarks || null,
          driverMaxAllowed: round3(data.driverMaxAllowed).toFixed(3),
          driverShortageRate: round2(data.driverShortageRate).toFixed(2),
          driverRemarks: data.driverRemarks || null,
          status: data.status,
          updatedAt: new Date(),
        })
        .where(and(eq(shortageToleranceRules.id, id), eq(shortageToleranceRules.companyId, cid)))
        .returning();

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'shortage_tolerance_rule',
        entityId: updated.id,
        summary: `Updated Shortage Policy #${updated.id}: ${updated.fromStation} -> ${updated.toStation} (${updated.productName})`,
      });

      res.json(updated);
    } catch (error) {
      handleErr(res, error, 'Failed to update shortage tolerance rule');
    }
  }
);

mastersExtensionRouter.delete(
  '/shortage-rules/:id',
  requirePermission('masters.delete'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid rule ID' });

      const [deleted] = await db
        .delete(shortageToleranceRules)
        .where(and(eq(shortageToleranceRules.id, id), eq(shortageToleranceRules.companyId, cid)))
        .returning();
      if (!deleted) return res.status(404).json({ error: 'Shortage rule not found' });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'shortage_tolerance_rule',
        entityId: id,
        summary: `Deleted Shortage Tolerance rule #${id} (${deleted.fromStation} -> ${deleted.toStation})`,
      });

      res.json({ deletedId: id });
    } catch (error) {
      handleErr(res, error, 'Failed to delete shortage tolerance rule');
    }
  }
);

// ============================================================================
// MODULE 3A: VEHICLE SALARY RATE MASTER (/api/masters/vehicle-salary-rates)
// ============================================================================
const vehicleSalaryRateSchema = z.object({
  vehicleId: z.coerce.number().int().positive().optional().nullable(),
  vehicleType: z.string().trim().max(100).optional().nullable(),
  monthlySalaryRate: z.coerce.number().min(0).optional().nullable(),
  dailySalaryRate: z.coerce.number().min(0).optional().nullable(),
  effectiveFrom: z.string().trim().min(8, 'Effective Date is required').max(20),
  effectiveTo: z.string().trim().max(20).optional().nullable(),
  remarks: z.string().trim().max(300).optional().nullable(),
  status: z.enum(['active', 'inactive']).default('active'),
});

function resolveSalaryRatesPair(data: {
  monthlySalaryRate?: number | null;
  dailySalaryRate?: number | null;
}) {
  const hasMonthly = data.monthlySalaryRate !== null && data.monthlySalaryRate !== undefined && Number(data.monthlySalaryRate) > 0;
  const hasDaily = data.dailySalaryRate !== null && data.dailySalaryRate !== undefined && Number(data.dailySalaryRate) > 0;
  let monthly = hasMonthly ? round2(Number(data.monthlySalaryRate)) : 0;
  let daily = hasDaily ? round2(Number(data.dailySalaryRate)) : 0;
  if (hasMonthly && !hasDaily) {
    daily = round2(monthly / 30);
  } else if (hasDaily && !hasMonthly) {
    monthly = round2(daily * 30);
  }
  return { monthly, daily };
}

mastersExtensionRouter.get(
  '/vehicle-salary-rates',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const [rates, vehRows] = await Promise.all([
        db
          .select()
          .from(vehicleSalaryRates)
          .where(eq(vehicleSalaryRates.companyId, cid))
          .orderBy(desc(vehicleSalaryRates.effectiveFrom), desc(vehicleSalaryRates.id)),
        db
          .select({
            id: vehicles.id,
            registrationNumber: vehicles.registrationNumber,
            vehicleType: vehicles.vehicleType,
          })
          .from(vehicles)
          .where(eq(vehicles.companyId, cid)),
      ]);
      const vehMap = new Map(vehRows.map((v) => [v.id, v]));
      res.json(
        rates.map((r) => {
          const matchedVeh = r.vehicleId ? vehMap.get(r.vehicleId) : null;
          const monthlyVal =
            r.monthlySalaryRate !== null && r.monthlySalaryRate !== undefined
              ? r.monthlySalaryRate
              : round2(num(r.dailySalaryRate) * 30).toFixed(2);
          return {
            ...r,
            monthlySalaryRate: monthlyVal,
            vehicleNumber: matchedVeh?.registrationNumber || null,
            vehicleType: r.vehicleType || matchedVeh?.vehicleType || null,
          };
        })
      );
    } catch (error) {
      handleErr(res, error, 'Failed to load vehicle salary rates');
    }
  }
);

mastersExtensionRouter.post(
  '/vehicle-salary-rates',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const data = vehicleSalaryRateSchema.parse(req.body);

      if (!data.vehicleId && !(data.vehicleType && data.vehicleType.trim())) {
        return res.status(400).json({ error: 'Select either a specific Vehicle or a Vehicle Type.' });
      }

      let veh: { id: number; registrationNumber: string; vehicleType: string } | null = null;
      if (data.vehicleId) {
        const [found] = await db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber, vehicleType: vehicles.vehicleType })
          .from(vehicles)
          .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, cid)))
          .limit(1);
        if (!found) return res.status(403).json({ error: 'Selected vehicle does not belong to this company.' });
        veh = found;
      }

      const { monthly, daily } = resolveSalaryRatesPair(data);
      const resolvedType = veh ? veh.vehicleType : data.vehicleType?.trim() || null;

      const [created] = await db
        .insert(vehicleSalaryRates)
        .values({
          companyId: cid,
          vehicleId: data.vehicleId ?? null,
          vehicleType: resolvedType,
          monthlySalaryRate: monthly.toFixed(2),
          dailySalaryRate: daily.toFixed(2),
          effectiveFrom: data.effectiveFrom,
          effectiveTo: data.effectiveTo || null,
          remarks: data.remarks || null,
          status: data.status,
        })
        .returning();

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'vehicle_salary_rate',
        entityId: created.id,
        summary: `Set driver salary rate for ${veh ? veh.registrationNumber : `Type: ${resolvedType}`} @ ₹${created.monthlySalaryRate}/month (₹${created.dailySalaryRate}/day, WEF ${created.effectiveFrom})`,
      });

      res.status(201).json({
        ...created,
        vehicleNumber: veh?.registrationNumber || null,
        vehicleType: resolvedType,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to save vehicle salary rate');
    }
  }
);

mastersExtensionRouter.put(
  '/vehicle-salary-rates/:id',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid rate ID' });
      const data = vehicleSalaryRateSchema.parse(req.body);

      if (!data.vehicleId && !(data.vehicleType && data.vehicleType.trim())) {
        return res.status(400).json({ error: 'Select either a specific Vehicle or a Vehicle Type.' });
      }

      const [existing] = await db
        .select()
        .from(vehicleSalaryRates)
        .where(and(eq(vehicleSalaryRates.id, id), eq(vehicleSalaryRates.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Vehicle salary rate not found' });

      let veh: { id: number; registrationNumber: string; vehicleType: string } | null = null;
      if (data.vehicleId) {
        const [found] = await db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber, vehicleType: vehicles.vehicleType })
          .from(vehicles)
          .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, cid)))
          .limit(1);
        if (!found) return res.status(403).json({ error: 'Selected vehicle does not belong to this company.' });
        veh = found;
      }

      const { monthly, daily } = resolveSalaryRatesPair(data);
      const resolvedType = veh ? veh.vehicleType : data.vehicleType?.trim() || null;

      const [updated] = await db
        .update(vehicleSalaryRates)
        .set({
          vehicleId: data.vehicleId ?? null,
          vehicleType: resolvedType,
          monthlySalaryRate: monthly.toFixed(2),
          dailySalaryRate: daily.toFixed(2),
          effectiveFrom: data.effectiveFrom,
          effectiveTo: data.effectiveTo || null,
          remarks: data.remarks || null,
          status: data.status,
          updatedAt: new Date(),
        })
        .where(and(eq(vehicleSalaryRates.id, id), eq(vehicleSalaryRates.companyId, cid)))
        .returning();

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'vehicle_salary_rate',
        entityId: updated.id,
        summary: `Updated driver salary rate for ${veh ? veh.registrationNumber : `Type: ${resolvedType}`} @ ₹${updated.monthlySalaryRate}/month (₹${updated.dailySalaryRate}/day)`,
      });

      res.json({
        ...updated,
        vehicleNumber: veh?.registrationNumber || null,
        vehicleType: resolvedType,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to update vehicle salary rate');
    }
  }
);

mastersExtensionRouter.delete(
  '/vehicle-salary-rates/:id',
  requirePermission('masters.delete'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid rate ID' });

      const [deleted] = await db
        .delete(vehicleSalaryRates)
        .where(and(eq(vehicleSalaryRates.id, id), eq(vehicleSalaryRates.companyId, cid)))
        .returning();
      if (!deleted) return res.status(404).json({ error: 'Vehicle salary rate not found' });

      res.json({ deletedId: id });
    } catch (error) {
      handleErr(res, error, 'Failed to delete vehicle salary rate');
    }
  }
);

// ============================================================================
// MODULE 3B: DRIVER SALARY, BHATTA, ADVANCES & PAYOUT SETTLEMENTS
// (/api/masters/driver-advances & /api/masters/driver-salary-settlements)
// ============================================================================
const driverAdvanceSchema = z.object({
  driverId: z.coerce.number().int().positive('Select a driver'),
  lrId: z.coerce.number().int().positive().optional().nullable(),
  entryDate: z.string().trim().min(8, 'Date is required').max(20),
  entryType: z.enum(['advance', 'deduction']).default('advance'),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  paymentMode: z.enum(['Cash', 'Bank', 'UPI', 'NEFT', 'Cheque']).default('Cash'),
  referenceNumber: z.string().trim().max(100).optional().nullable(),
  remarks: z.string().trim().max(400).optional().nullable(),
});

mastersExtensionRouter.get(
  '/driver-advances',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const driverIdFilter = req.query.driverId ? Number(req.query.driverId) : null;
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';

      const conditions = [eq(driverAdvances.companyId, cid)];
      if (driverIdFilter && Number.isInteger(driverIdFilter)) {
        conditions.push(eq(driverAdvances.driverId, driverIdFilter));
      }
      if (statusFilter === 'open' || statusFilter === 'settled') {
        conditions.push(eq(driverAdvances.status, statusFilter));
      }

      const [rows, drvRows, lrRows] = await Promise.all([
        db
          .select()
          .from(driverAdvances)
          .where(and(...conditions))
          .orderBy(desc(driverAdvances.entryDate), desc(driverAdvances.id)),
        db
          .select({ id: drivers.id, fullName: drivers.fullName, fatherName: drivers.fatherName })
          .from(drivers)
          .where(eq(drivers.companyId, cid)),
        db
          .select({ id: lrs.id, lrNumber: lrs.lrNumber })
          .from(lrs)
          .where(eq(lrs.companyId, cid)),
      ]);

      const drvMap = new Map(drvRows.map((d) => [d.id, `${d.fullName} S/o ${d.fatherName}`]));
      const lrMap = new Map(lrRows.map((l) => [l.id, l.lrNumber]));

      res.json(
        rows.map((r) => ({
          ...r,
          driverName: drvMap.get(r.driverId) || `Driver #${r.driverId}`,
          lrNumber: r.lrId ? lrMap.get(r.lrId) || null : null,
        }))
      );
    } catch (error) {
      handleErr(res, error, 'Failed to load driver advances and deductions');
    }
  }
);

mastersExtensionRouter.post(
  '/driver-advances',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const data = driverAdvanceSchema.parse(req.body);

      const [drv] = await db
        .select({
          id: drivers.id,
          fullName: drivers.fullName,
          fatherName: drivers.fatherName,
          advanceBalance: drivers.advanceBalance,
        })
        .from(drivers)
        .where(and(eq(drivers.id, data.driverId), eq(drivers.companyId, cid)))
        .limit(1);
      if (!drv) return res.status(403).json({ error: 'Selected driver does not belong to this company.' });

      let lrNumber: string | null = null;
      if (data.lrId) {
        const [matchedLr] = await db
          .select({ id: lrs.id, lrNumber: lrs.lrNumber })
          .from(lrs)
          .where(and(eq(lrs.id, data.lrId), eq(lrs.companyId, cid)))
          .limit(1);
        if (!matchedLr) {
          return res.status(403).json({ error: 'Selected LR does not belong to this company.' });
        }
        lrNumber = matchedLr.lrNumber;
      }

      const amt = round2(data.amount);
      const created = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(driverAdvances)
          .values({
            companyId: cid,
            driverId: data.driverId,
            lrId: data.lrId ?? null,
            entryDate: data.entryDate,
            entryType: data.entryType,
            amount: amt.toFixed(2),
            paymentMode: data.paymentMode,
            referenceNumber: data.referenceNumber || null,
            remarks: data.remarks || null,
            status: 'open',
            createdBy: req.dbUser!.id,
          })
          .returning();

        if (data.entryType === 'advance') {
          const nextBal = round2(num(drv.advanceBalance) + amt);
          await tx
            .update(drivers)
            .set({ advanceBalance: nextBal.toFixed(2) })
            .where(and(eq(drivers.id, data.driverId), eq(drivers.companyId, cid)));
        }
        return row;
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'driver_advance',
        entityId: created.id,
        summary: `Recorded driver ${data.entryType} of ₹${amt.toFixed(2)} for ${drv.fullName} (${data.paymentMode})`,
      });

      res.status(201).json({
        ...created,
        driverName: `${drv.fullName} S/o ${drv.fatherName}`,
        lrNumber,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to record driver advance / deduction');
    }
  }
);

mastersExtensionRouter.delete(
  '/driver-advances/:id',
  requirePermission('masters.delete'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid advance ID' });

      const [existing] = await db
        .select()
        .from(driverAdvances)
        .where(and(eq(driverAdvances.id, id), eq(driverAdvances.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Driver advance record not found' });
      if (existing.status === 'settled') {
        return res.status(409).json({
          error: 'This advance/deduction has already been recovered in a paid settlement and cannot be deleted.',
        });
      }

      await db.transaction(async (tx) => {
        await tx
          .delete(driverAdvances)
          .where(and(eq(driverAdvances.id, id), eq(driverAdvances.companyId, cid)));

        if (existing.entryType === 'advance') {
          const [drv] = await tx
            .select({ id: drivers.id, advanceBalance: drivers.advanceBalance })
            .from(drivers)
            .where(and(eq(drivers.id, existing.driverId), eq(drivers.companyId, cid)))
            .limit(1);
          if (drv) {
            const nextBal = Math.max(0, round2(num(drv.advanceBalance) - num(existing.amount)));
            await tx
              .update(drivers)
              .set({ advanceBalance: nextBal.toFixed(2) })
              .where(and(eq(drivers.id, existing.driverId), eq(drivers.companyId, cid)));
          }
        }
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'driver_advance',
        entityId: id,
        summary: `Deleted open driver ${existing.entryType} #${id} (₹${existing.amount})`,
      });

      res.json({ deletedId: id });
    } catch (error) {
      handleErr(res, error, 'Failed to delete driver advance record');
    }
  }
);

const driverSalaryLineSchema = z.object({
  vehicleId: z.coerce.number().int().positive('Select a vehicle for each row'),
  fromDate: z.string().trim().min(8, 'Row From Date is required').max(20),
  uptoDate: z.string().trim().min(8, 'Row Upto Date is required').max(20),
  days: z.coerce.number().min(0),
  dailyRate: z.coerce.number().min(0),
  amount: z.coerce.number().min(0).optional(),
  remarks: z.string().trim().max(300).optional().nullable(),
});

const driverSettlementTripItemSchema = z.object({
  lrId: z.coerce.number().int().positive(),
  lrNumber: z.string().trim().max(60),
  lrDate: z.string().trim().max(20),
  unloadingDate: z.string().trim().max(20).optional().nullable(),
  unloadingStatus: z.string().trim().max(20).optional().default('completed'),
  vehicleId: z.coerce.number().int().positive(),
  vehicleNumber: z.string().trim().max(40).default(''),
  loadingStation: z.string().trim().max(120).default(''),
  destinationStation: z.string().trim().max(120).default(''),
  productName: z.string().trim().max(120).default(''),
  distanceKm: z.coerce.number().min(0).default(0),
  tripSalary: z.coerce.number().min(0).default(0),
  tripBhatta: z.coerce.number().min(0).default(0),
  included: z.boolean().default(true),
});

const driverSettlementAdvanceItemSchema = z.object({
  advanceId: z.coerce.number().int().positive(),
  entryDate: z.string().trim().max(20),
  entryType: z.enum(['advance', 'deduction']).default('advance'),
  amount: z.coerce.number().min(0),
  paymentMode: z.string().trim().max(30).default('Cash'),
  referenceNumber: z.string().trim().max(100).optional().nullable(),
  remarks: z.string().trim().max(400).optional().nullable(),
  included: z.boolean().default(true),
});

const driverSalarySettlementSchema = z.object({
  settlementNumber: z.string().trim().max(40).optional().nullable(),
  driverId: z.coerce.number().int().positive('Select a driver'),
  settlementDate: z.string().trim().min(8, 'Settlement Date is required').max(20),
  fromDate: z.string().trim().min(8, 'From Date is required').max(20),
  uptoDate: z.string().trim().min(8, 'Upto Date is required').max(20),
  salaryType: z
    .enum(['per_trip', 'per_km', 'per_day', 'fixed_monthly', 'custom'])
    .optional()
    .default('per_day'),
  salaryRate: z.coerce.number().min(0).optional().default(0),
  totalTrips: z.coerce.number().int().min(0).optional(),
  totalKm: z.coerce.number().min(0).optional(),
  baseSalaryAmount: z.coerce.number().min(0).optional(),
  totalTripBhatta: z.coerce.number().min(0).optional().default(0),
  totalAdvancesDeducted: z.coerce.number().min(0).optional().default(0),
  totalOtherDeductions: z.coerce.number().min(0).optional().default(0),
  paymentStatus: z.enum(['unpaid', 'paid']).optional(),
  paymentDate: z.string().trim().max(20).optional().nullable(),
  paymentMode: z
    .enum(['Unpaid', 'Cash', 'Bank', 'UPI', 'NEFT', 'Cheque'])
    .default('Unpaid'),
  paymentReference: z.string().trim().max(120).optional().nullable(),
  remarks: z.string().trim().max(500).optional().nullable(),
  lines: z.array(driverSalaryLineSchema).optional().default([]),
  tripBreakdown: z.array(driverSettlementTripItemSchema).optional().default([]),
  advanceBreakdown: z.array(driverSettlementAdvanceItemSchema).optional().default([]),
});

const markSettlementPaidSchema = z.object({
  paymentDate: z.string().trim().min(8, 'Payment Date is required').max(20),
  paymentMode: z.enum(['Cash', 'Bank', 'UPI', 'NEFT', 'Cheque']),
  paymentReference: z.string().trim().max(120).optional().nullable(),
});

mastersExtensionRouter.get(
  '/driver-salary-settlements',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const [settlements, lineRows, drvRows, vehRows] = await Promise.all([
        db
          .select()
          .from(driverSalarySettlements)
          .where(eq(driverSalarySettlements.companyId, cid))
          .orderBy(desc(driverSalarySettlements.settlementDate), desc(driverSalarySettlements.id)),
        db
          .select()
          .from(driverSalarySettlementLines)
          .where(eq(driverSalarySettlementLines.companyId, cid))
          .orderBy(asc(driverSalarySettlementLines.sortOrder), asc(driverSalarySettlementLines.id)),
        db
          .select({ id: drivers.id, fullName: drivers.fullName, fatherName: drivers.fatherName })
          .from(drivers)
          .where(eq(drivers.companyId, cid)),
        db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(eq(vehicles.companyId, cid)),
      ]);

      const drvMap = new Map(drvRows.map((d) => [d.id, d]));
      const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));
      const linesBySettlement = new Map<number, typeof lineRows>();
      for (const l of lineRows) {
        const list = linesBySettlement.get(l.settlementId) || [];
        list.push(l);
        linesBySettlement.set(l.settlementId, list);
      }

      res.json(
        settlements.map((s) => {
          const drv = drvMap.get(s.driverId);
          const totalAmt = num(s.totalAmount);
          const baseSal = num(s.baseSalaryAmount);
          const bhatta = num(s.totalTripBhatta);
          const gross = num(s.grossPayable) > 0 ? num(s.grossPayable) : round2(baseSal + bhatta || totalAmt);
          const advDed = num(s.totalAdvancesDeducted);
          const othDed = num(s.totalOtherDeductions);
          const netPay =
            num(s.netPayable) !== 0 || advDed > 0 || othDed > 0
              ? num(s.netPayable)
              : totalAmt;
          const payStatus: 'unpaid' | 'paid' =
            s.paymentStatus === 'paid' || (s.paymentMode && s.paymentMode !== 'Unpaid')
              ? 'paid'
              : 'unpaid';

          return {
            ...s,
            totalPayableDays: num(s.totalPayableDays),
            totalAmount: totalAmt,
            salaryType: s.salaryType || 'per_day',
            salaryRate: num(s.salaryRate),
            totalTrips: s.totalTrips ?? 0,
            totalKm: num(s.totalKm),
            baseSalaryAmount: baseSal > 0 ? baseSal : totalAmt,
            totalTripBhatta: bhatta,
            grossPayable: gross,
            totalAdvancesDeducted: advDed,
            totalOtherDeductions: othDed,
            netPayable: netPay,
            paymentStatus: payStatus,
            paymentDate: s.paymentDate || (payStatus === 'paid' ? s.settlementDate : null),
            tripBreakdown: Array.isArray(s.tripBreakdown) ? s.tripBreakdown : [],
            advanceBreakdown: Array.isArray(s.advanceBreakdown) ? s.advanceBreakdown : [],
            driverName: drv?.fullName || '',
            driverFatherName: drv?.fatherName || '',
            lines: (linesBySettlement.get(s.id) || []).map((l) => ({
              ...l,
              days: num(l.days),
              dailyRate: num(l.dailyRate),
              amount: num(l.amount),
              vehicleNumber: vehMap.get(l.vehicleId) || '',
            })),
          };
        })
      );
    } catch (error) {
      handleErr(res, error, 'Failed to load driver salary settlements');
    }
  }
);

// Auto-pull completed trips, salary per driver's salaryType/rate, trip bhatta, vehicle day breakdown, and open advances/deductions
mastersExtensionRouter.get(
  '/driver-salary-settlements/preview',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const driverId = Number(req.query.driverId);
      const fromDate = String(req.query.fromDate || '').slice(0, 10);
      const uptoDate = String(req.query.uptoDate || '').slice(0, 10);
      const includePendingLrs = req.query.includePendingLrs === '1';

      if (!Number.isInteger(driverId) || !fromDate || !uptoDate) {
        return res.status(400).json({ error: 'Provide driverId, fromDate, and uptoDate' });
      }
      if (uptoDate < fromDate) {
        return res.status(400).json({ error: 'Upto Date cannot be earlier than From Date.' });
      }

      const [drvRows, driverLrs, assigns, rates, vehRows, openAdvRows] = await Promise.all([
        db
          .select()
          .from(drivers)
          .where(and(eq(drivers.id, driverId), eq(drivers.companyId, cid)))
          .limit(1),
        db
          .select()
          .from(lrs)
          .where(and(eq(lrs.companyId, cid), eq(lrs.driverId, driverId)))
          .orderBy(asc(lrs.lrDate), asc(lrs.id)),
        db
          .select()
          .from(driverVehicleAssignments)
          .where(
            and(
              eq(driverVehicleAssignments.companyId, cid),
              eq(driverVehicleAssignments.driverId, driverId)
            )
          )
          .orderBy(asc(driverVehicleAssignments.assignedDate)),
        db
          .select()
          .from(vehicleSalaryRates)
          .where(
            and(
              eq(vehicleSalaryRates.companyId, cid),
              eq(vehicleSalaryRates.status, 'active')
            )
          )
          .orderBy(desc(vehicleSalaryRates.effectiveFrom), desc(vehicleSalaryRates.id)),
        db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(eq(vehicles.companyId, cid)),
        db
          .select()
          .from(driverAdvances)
          .where(
            and(
              eq(driverAdvances.companyId, cid),
              eq(driverAdvances.driverId, driverId),
              eq(driverAdvances.status, 'open')
            )
          )
          .orderBy(asc(driverAdvances.entryDate), asc(driverAdvances.id)),
      ]);

      const drv = drvRows[0];
      if (!drv) return res.status(404).json({ error: 'Driver not found' });

      const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));
      const salaryType = drv.salaryType || 'fixed_monthly';
      const salaryRate = num(drv.salaryRate);
      const periodDays = inclusiveDaysBetween(fromDate, uptoDate);

      // Filter LRs in the selected period (completed trips by default, using unloadingDate || lrDate)
      const periodLrs = driverLrs.filter((lr) => {
        if (!includePendingLrs && lr.unloadingStatus !== 'completed') return false;
        const refDate = (lr.unloadingDate || lr.lrDate || '').slice(0, 10);
        return refDate >= fromDate && refDate <= uptoDate;
      });

      const trips = periodLrs.map((lr) => {
        const distKm = round2(num(lr.totalRoundTripKm) || num(lr.loadedKm) || 0);
        let tripSalary = 0;
        if (salaryType === 'per_trip') {
          tripSalary = round2(salaryRate);
        } else if (salaryType === 'per_km') {
          tripSalary = round2(distKm * salaryRate);
        }
        return {
          lrId: lr.id,
          lrNumber: lr.lrNumber,
          lrDate: lr.lrDate,
          unloadingDate: lr.unloadingDate ?? null,
          unloadingStatus: lr.unloadingStatus,
          vehicleId: lr.vehicleId,
          vehicleNumber: vehMap.get(lr.vehicleId) || `VEH-${lr.vehicleId}`,
          loadingStation: lr.loadingStation,
          destinationStation: lr.destinationStation,
          productName: lr.productName,
          distanceKm: distKm,
          tripSalary,
          tripBhatta: round2(num(lr.tripDriverBhatta)),
          included: true,
        };
      });

      // Vehicle-wise daily breakdown (for per_day or Vehicle Salary Rate Master compatibility)
      const pickRate = (vehicleId: number, refDate: string) => {
        const match = rates.find(
          (r) => r.vehicleId === vehicleId && r.effectiveFrom <= refDate
        );
        if (match) return num(match.dailySalaryRate);
        const anyMatch = rates.find((r) => r.vehicleId === vehicleId);
        return anyMatch ? num(anyMatch.dailySalaryRate) : salaryType === 'per_day' ? salaryRate : 0;
      };

      const vehicleLines: Array<{
        vehicleId: number;
        vehicleNumber: string;
        fromDate: string;
        uptoDate: string;
        days: number;
        dailyRate: number;
        amount: number;
        remarks: string;
      }> = [];

      for (const a of assigns) {
        const segStart = a.assignedDate > fromDate ? a.assignedDate : fromDate;
        const segEnd =
          a.unassignedDate && a.unassignedDate < uptoDate ? a.unassignedDate : uptoDate;
        if (segStart <= segEnd) {
          const days = inclusiveDaysBetween(segStart, segEnd);
          const dailyRate = pickRate(a.vehicleId, segEnd);
          vehicleLines.push({
            vehicleId: a.vehicleId,
            vehicleNumber: vehMap.get(a.vehicleId) || '',
            fromDate: segStart,
            uptoDate: segEnd,
            days,
            dailyRate,
            amount: round2(days * dailyRate),
            remarks: a.remarks || 'Auto-filled from Driver Vehicle Assignment',
          });
        }
      }

      const openAdvances = openAdvRows.map((a) => ({
        advanceId: a.id,
        entryDate: a.entryDate,
        entryType: (a.entryType === 'deduction' ? 'deduction' : 'advance') as 'advance' | 'deduction',
        amount: round2(num(a.amount)),
        paymentMode: a.paymentMode,
        referenceNumber: a.referenceNumber ?? null,
        remarks: a.remarks ?? null,
        included: true,
      }));

      const totalTrips = trips.length;
      const totalKm = round2(trips.reduce((s, t) => s + t.distanceKm, 0));
      const totalPayableDays =
        vehicleLines.length > 0
          ? round2(vehicleLines.reduce((s, l) => s + l.days, 0))
          : periodDays;

      let baseSalaryAmount = 0;
      if (salaryType === 'per_trip' || salaryType === 'per_km') {
        baseSalaryAmount = round2(trips.reduce((s, t) => s + t.tripSalary, 0));
      } else if (salaryType === 'per_day') {
        baseSalaryAmount =
          vehicleLines.length > 0 && vehicleLines.some((l) => l.amount > 0)
            ? round2(vehicleLines.reduce((s, l) => s + l.amount, 0))
            : round2(periodDays * salaryRate);
      } else {
        // fixed_monthly
        baseSalaryAmount =
          periodDays >= 28 ? round2(salaryRate) : round2((salaryRate / 30) * periodDays);
      }

      const totalTripBhatta = round2(trips.reduce((s, t) => s + t.tripBhatta, 0));
      const grossPayable = round2(baseSalaryAmount + totalTripBhatta);

      const ledgerAdvancesSum = round2(
        openAdvances
          .filter((a) => a.entryType === 'advance')
          .reduce((s, a) => s + a.amount, 0)
      );
      const totalOtherDeductions = round2(
        openAdvances
          .filter((a) => a.entryType === 'deduction')
          .reduce((s, a) => s + a.amount, 0)
      );
      // If no granular open advance entries exist yet, suggest the driver's current advanceBalance if > 0
      const driverAdvanceBalance = round2(num(drv.advanceBalance));
      const totalAdvancesDeducted =
        ledgerAdvancesSum > 0 ? ledgerAdvancesSum : driverAdvanceBalance;

      const netPayable = round2(grossPayable - totalAdvancesDeducted - totalOtherDeductions);

      res.json({
        driver: {
          id: drv.id,
          fullName: drv.fullName,
          fatherName: drv.fatherName,
          mobile: drv.mobile,
          salaryType,
          salaryRate,
          advanceBalance: driverAdvanceBalance,
          openingBalance: round2(num(drv.openingBalance)),
        },
        fromDate,
        uptoDate,
        periodDays,
        trips,
        vehicleLines,
        openAdvances,
        totals: {
          totalTrips,
          totalKm,
          totalPayableDays,
          baseSalaryAmount,
          totalTripBhatta,
          grossPayable,
          totalAdvancesDeducted,
          totalOtherDeductions,
          netPayable,
        },
      });
    } catch (error) {
      handleErr(res, error, 'Failed to generate driver settlement preview');
    }
  }
);

mastersExtensionRouter.get(
  '/driver-salary-settlements/suggest',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const driverId = Number(req.query.driverId);
      const fromDate = String(req.query.fromDate || '').slice(0, 10);
      const uptoDate = String(req.query.uptoDate || '').slice(0, 10);
      if (!Number.isInteger(driverId) || !fromDate || !uptoDate) {
        return res.status(400).json({ error: 'Provide driverId, fromDate, and uptoDate' });
      }

      const [assigns, rates, vehRows] = await Promise.all([
        db
          .select()
          .from(driverVehicleAssignments)
          .where(
            and(
              eq(driverVehicleAssignments.companyId, cid),
              eq(driverVehicleAssignments.driverId, driverId)
            )
          )
          .orderBy(asc(driverVehicleAssignments.assignedDate)),
        db
          .select()
          .from(vehicleSalaryRates)
          .where(
            and(
              eq(vehicleSalaryRates.companyId, cid),
              eq(vehicleSalaryRates.status, 'active')
            )
          )
          .orderBy(desc(vehicleSalaryRates.effectiveFrom), desc(vehicleSalaryRates.id)),
        db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(eq(vehicles.companyId, cid)),
      ]);

      const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));
      const pickRate = (vehicleId: number, refDate: string) => {
        const match = rates.find(
          (r) => r.vehicleId === vehicleId && r.effectiveFrom <= refDate
        );
        if (match) return num(match.dailySalaryRate);
        const anyMatch = rates.find((r) => r.vehicleId === vehicleId);
        return anyMatch ? num(anyMatch.dailySalaryRate) : 0;
      };

      const suggested: Array<{
        vehicleId: number;
        vehicleNumber: string;
        fromDate: string;
        uptoDate: string;
        days: number;
        dailyRate: number;
        amount: number;
        remarks: string;
      }> = [];

      for (const a of assigns) {
        const segStart = a.assignedDate > fromDate ? a.assignedDate : fromDate;
        const segEnd =
          a.unassignedDate && a.unassignedDate < uptoDate ? a.unassignedDate : uptoDate;
        if (segStart <= segEnd) {
          const days = inclusiveDaysBetween(segStart, segEnd);
          const dailyRate = pickRate(a.vehicleId, segEnd);
          suggested.push({
            vehicleId: a.vehicleId,
            vehicleNumber: vehMap.get(a.vehicleId) || '',
            fromDate: segStart,
            uptoDate: segEnd,
            days,
            dailyRate,
            amount: round2(days * dailyRate),
            remarks: a.remarks || 'Auto-filled from Driver Vehicle Assignment',
          });
        }
      }

      res.json({ lines: suggested });
    } catch (error) {
      handleErr(res, error, 'Failed to suggest vehicle breakdown');
    }
  }
);

mastersExtensionRouter.post(
  '/driver-salary-settlements',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const data = driverSalarySettlementSchema.parse(req.body);
      if (data.uptoDate < data.fromDate) {
        return res.status(400).json({ error: 'Upto Date cannot be earlier than From Date.' });
      }

      const [drv] = await db
        .select({
          id: drivers.id,
          fullName: drivers.fullName,
          fatherName: drivers.fatherName,
          salaryType: drivers.salaryType,
          salaryRate: drivers.salaryRate,
          advanceBalance: drivers.advanceBalance,
        })
        .from(drivers)
        .where(and(eq(drivers.id, data.driverId), eq(drivers.companyId, cid)))
        .limit(1);
      if (!drv) return res.status(403).json({ error: 'Selected driver does not belong to this company.' });

      const uniqVehIds = Array.from(new Set(data.lines.map((l) => l.vehicleId)));
      if (uniqVehIds.length > 0) {
        const validVehs = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(and(eq(vehicles.companyId, cid), inArray(vehicles.id, uniqVehIds)));
        if (validVehs.length !== uniqVehIds.length) {
          return res.status(403).json({ error: 'One or more selected vehicles do not belong to this company.' });
        }
      }

      const computedLines = data.lines.map((l, idx) => {
        const days = round2(l.days);
        const dailyRate = round2(l.dailyRate);
        const amount =
          l.amount !== undefined && l.amount > 0 ? round2(l.amount) : round2(days * dailyRate);
        return {
          vehicleId: l.vehicleId,
          fromDate: l.fromDate,
          uptoDate: l.uptoDate,
          days,
          dailyRate,
          amount,
          remarks: l.remarks || null,
          sortOrder: idx + 1,
        };
      });

      const includedTrips = data.tripBreakdown.filter((t) => t.included !== false);
      const totalPayableDays =
        computedLines.length > 0
          ? round2(computedLines.reduce((s, l) => s + l.days, 0))
          : inclusiveDaysBetween(data.fromDate, data.uptoDate);
      const linesTotal = round2(computedLines.reduce((s, l) => s + l.amount, 0));
      const baseSalaryAmount =
        data.baseSalaryAmount !== undefined ? round2(data.baseSalaryAmount) : linesTotal;
      const totalTripBhatta = round2(data.totalTripBhatta ?? 0);
      const grossPayable = round2(baseSalaryAmount + totalTripBhatta);
      const totalAdvancesDeducted = round2(data.totalAdvancesDeducted ?? 0);
      const totalOtherDeductions = round2(data.totalOtherDeductions ?? 0);
      const netPayable = round2(grossPayable - totalAdvancesDeducted - totalOtherDeductions);
      const totalTrips = data.totalTrips ?? includedTrips.length;
      const totalKm =
        data.totalKm !== undefined
          ? round2(data.totalKm)
          : round2(includedTrips.reduce((s, t) => s + t.distanceKm, 0));

      if (
        computedLines.length === 0 &&
        includedTrips.length === 0 &&
        baseSalaryAmount <= 0 &&
        totalTripBhatta <= 0
      ) {
        return res.status(400).json({
          error: 'Include at least one completed trip, vehicle-wise salary row, or base salary amount.',
        });
      }

      // Enforce workflow gate: require_unloading_before_driver_salary
      const requireUnloadingGate = await isWorkflowGateEnabled(
        cid,
        'require_unloading_before_driver_salary'
      );
      if (requireUnloadingGate && includedTrips.length > 0) {
        const includedLrIds = includedTrips
          .map((t) => Number((t as Record<string, unknown>).lrId))
          .filter((x) => Number.isInteger(x) && x > 0);
        if (includedLrIds.length > 0) {
          const pendingLrs = await db
            .select({ lrNumber: lrs.lrNumber })
            .from(lrs)
            .where(
              and(
                eq(lrs.companyId, cid),
                inArray(lrs.id, includedLrIds),
                ne(lrs.unloadingStatus, 'completed')
              )
            )
            .limit(5);
          if (pendingLrs.length > 0) {
            return res.status(409).json({
              error: `Workflow gate active: Unloading must be completed before driver salary settlement. Pending LRs: ${pendingLrs.map((r) => r.lrNumber).join(', ')}.`,
            });
          }
        }
      }

      const isPaidNow =
        data.paymentStatus === 'paid' ||
        (data.paymentStatus === undefined && data.paymentMode !== 'Unpaid');
      const finalPaymentStatus: 'unpaid' | 'paid' = isPaidNow ? 'paid' : 'unpaid';
      const finalPaymentMode = isPaidNow
        ? data.paymentMode === 'Unpaid'
          ? 'Cash'
          : data.paymentMode
        : 'Unpaid';
      const finalPaymentDate = isPaidNow
        ? data.paymentDate || data.settlementDate
        : null;

      const created = await db.transaction(async (tx) => {
        let settlementNumber = (data.settlementNumber || '').trim().toUpperCase();
        if (!settlementNumber) {
          const existing = await tx
            .select({ id: driverSalarySettlements.id })
            .from(driverSalarySettlements)
            .where(eq(driverSalarySettlements.companyId, cid));
          settlementNumber = `DSAL-${String(existing.length + 1001)}`;
        }

        const [header] = await tx
          .insert(driverSalarySettlements)
          .values({
            companyId: cid,
            settlementNumber,
            driverId: data.driverId,
            settlementDate: data.settlementDate,
            fromDate: data.fromDate,
            uptoDate: data.uptoDate,
            totalPayableDays: totalPayableDays.toFixed(2),
            totalAmount: netPayable.toFixed(2),
            salaryType: data.salaryType || drv.salaryType || 'per_day',
            salaryRate: round2(data.salaryRate ?? num(drv.salaryRate)).toFixed(2),
            totalTrips,
            totalKm: totalKm.toFixed(2),
            baseSalaryAmount: baseSalaryAmount.toFixed(2),
            totalTripBhatta: totalTripBhatta.toFixed(2),
            grossPayable: grossPayable.toFixed(2),
            totalAdvancesDeducted: totalAdvancesDeducted.toFixed(2),
            totalOtherDeductions: totalOtherDeductions.toFixed(2),
            netPayable: netPayable.toFixed(2),
            paymentStatus: finalPaymentStatus,
            paymentDate: finalPaymentDate,
            paymentMode: finalPaymentMode,
            paymentReference: data.paymentReference || null,
            tripBreakdown: data.tripBreakdown,
            advanceBreakdown: data.advanceBreakdown,
            remarks: data.remarks || null,
            createdBy: req.dbUser!.id,
          })
          .returning();

        const insertedLines =
          computedLines.length > 0
            ? await tx
                .insert(driverSalarySettlementLines)
                .values(
                  computedLines.map((l) => ({
                    companyId: cid,
                    settlementId: header.id,
                    vehicleId: l.vehicleId,
                    fromDate: l.fromDate,
                    uptoDate: l.uptoDate,
                    days: l.days.toFixed(2),
                    dailyRate: l.dailyRate.toFixed(2),
                    amount: l.amount.toFixed(2),
                    remarks: l.remarks,
                    sortOrder: l.sortOrder,
                  }))
                )
                .returning()
            : [];

        // If marked paid immediately, settle included advances and reduce driver's advanceBalance
        if (finalPaymentStatus === 'paid') {
          const includedAdvIds = data.advanceBreakdown
            .filter((a) => a.included !== false)
            .map((a) => a.advanceId);
          if (includedAdvIds.length > 0) {
            await tx
              .update(driverAdvances)
              .set({ status: 'settled', settlementId: header.id, updatedAt: new Date() })
              .where(
                and(
                  eq(driverAdvances.companyId, cid),
                  eq(driverAdvances.driverId, data.driverId),
                  eq(driverAdvances.status, 'open'),
                  inArray(driverAdvances.id, includedAdvIds)
                )
              );
          }
          if (totalAdvancesDeducted > 0) {
            const nextBal = Math.max(0, round2(num(drv.advanceBalance) - totalAdvancesDeducted));
            await tx
              .update(drivers)
              .set({ advanceBalance: nextBal.toFixed(2) })
              .where(and(eq(drivers.id, data.driverId), eq(drivers.companyId, cid)));
          }
        }

        // Post balanced double-entry Driver Salary / Bhatta voucher atomically
        const voucherId = await syncDriverSettlementVoucher(tx, {
          companyId: cid,
          settlementId: header.id,
          settlementNumber: header.settlementNumber,
          settlementDate: finalPaymentDate || header.settlementDate,
          driverName: drv.fullName,
          grossPayable,
          advancesDeducted: totalAdvancesDeducted,
          otherDeductions: totalOtherDeductions,
          netPayable,
          paymentStatus: finalPaymentStatus,
          paymentMode: finalPaymentMode,
          paymentReference: header.paymentReference,
          userId: req.dbUser!.id,
        });
        const finalHeader = voucherId
          ? (
              await tx
                .update(driverSalarySettlements)
                .set({ voucherId })
                .where(and(eq(driverSalarySettlements.id, header.id), eq(driverSalarySettlements.companyId, cid)))
                .returning()
            )[0] || header
          : header;

        return { header: finalHeader, insertedLines };
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'driver_salary_settlement',
        entityId: created.header.id,
        summary: `Saved Driver Settlement ${created.header.settlementNumber} for ${drv.fullName} (Gross ₹${grossPayable.toFixed(2)}, Deductions ₹${(totalAdvancesDeducted + totalOtherDeductions).toFixed(2)}, Net ₹${netPayable.toFixed(2)} · ${finalPaymentStatus.toUpperCase()})`,
      });

      res.status(201).json({
        ...created.header,
        totalPayableDays,
        totalAmount: netPayable,
        baseSalaryAmount,
        totalTripBhatta,
        grossPayable,
        totalAdvancesDeducted,
        totalOtherDeductions,
        netPayable,
        paymentStatus: finalPaymentStatus,
        driverName: drv.fullName,
        driverFatherName: drv.fatherName,
        lines: created.insertedLines,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to save driver salary settlement');
    }
  }
);

mastersExtensionRouter.put(
  '/driver-salary-settlements/:id',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid settlement ID' });
      const data = driverSalarySettlementSchema.parse(req.body);
      if (data.uptoDate < data.fromDate) {
        return res.status(400).json({ error: 'Upto Date cannot be earlier than From Date.' });
      }

      const [existing] = await db
        .select()
        .from(driverSalarySettlements)
        .where(and(eq(driverSalarySettlements.id, id), eq(driverSalarySettlements.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Driver salary settlement not found' });

      const [drv] = await db
        .select({
          id: drivers.id,
          fullName: drivers.fullName,
          fatherName: drivers.fatherName,
          salaryType: drivers.salaryType,
          salaryRate: drivers.salaryRate,
          advanceBalance: drivers.advanceBalance,
        })
        .from(drivers)
        .where(and(eq(drivers.id, data.driverId), eq(drivers.companyId, cid)))
        .limit(1);
      if (!drv) return res.status(403).json({ error: 'Selected driver does not belong to this company.' });

      const uniqVehIds = Array.from(new Set(data.lines.map((l) => l.vehicleId)));
      if (uniqVehIds.length > 0) {
        const validVehs = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(and(eq(vehicles.companyId, cid), inArray(vehicles.id, uniqVehIds)));
        if (validVehs.length !== uniqVehIds.length) {
          return res.status(403).json({ error: 'One or more selected vehicles do not belong to this company.' });
        }
      }

      const computedLines = data.lines.map((l, idx) => {
        const days = round2(l.days);
        const dailyRate = round2(l.dailyRate);
        const amount =
          l.amount !== undefined && l.amount > 0 ? round2(l.amount) : round2(days * dailyRate);
        return {
          vehicleId: l.vehicleId,
          fromDate: l.fromDate,
          uptoDate: l.uptoDate,
          days,
          dailyRate,
          amount,
          remarks: l.remarks || null,
          sortOrder: idx + 1,
        };
      });

      const includedTrips = data.tripBreakdown.filter((t) => t.included !== false);
      const totalPayableDays =
        computedLines.length > 0
          ? round2(computedLines.reduce((s, l) => s + l.days, 0))
          : inclusiveDaysBetween(data.fromDate, data.uptoDate);
      const linesTotal = round2(computedLines.reduce((s, l) => s + l.amount, 0));
      const baseSalaryAmount =
        data.baseSalaryAmount !== undefined ? round2(data.baseSalaryAmount) : linesTotal;
      const totalTripBhatta = round2(data.totalTripBhatta ?? 0);
      const grossPayable = round2(baseSalaryAmount + totalTripBhatta);
      const totalAdvancesDeducted = round2(data.totalAdvancesDeducted ?? 0);
      const totalOtherDeductions = round2(data.totalOtherDeductions ?? 0);
      const netPayable = round2(grossPayable - totalAdvancesDeducted - totalOtherDeductions);
      const totalTrips = data.totalTrips ?? includedTrips.length;
      const totalKm =
        data.totalKm !== undefined
          ? round2(data.totalKm)
          : round2(includedTrips.reduce((s, t) => s + t.distanceKm, 0));
      const nextNum = (data.settlementNumber || existing.settlementNumber).trim().toUpperCase();

      const wasPaid =
        existing.paymentStatus === 'paid' ||
        (existing.paymentMode && existing.paymentMode !== 'Unpaid');
      const isPaidNow =
        data.paymentStatus === 'paid' ||
        (data.paymentStatus === undefined && data.paymentMode !== 'Unpaid');
      const finalPaymentStatus: 'unpaid' | 'paid' = isPaidNow ? 'paid' : 'unpaid';
      const finalPaymentMode = isPaidNow
        ? data.paymentMode === 'Unpaid'
          ? 'Cash'
          : data.paymentMode
        : 'Unpaid';
      const finalPaymentDate = isPaidNow
        ? data.paymentDate || existing.paymentDate || data.settlementDate
        : null;

      const updated = await db.transaction(async (tx) => {
        const [header] = await tx
          .update(driverSalarySettlements)
          .set({
            settlementNumber: nextNum,
            driverId: data.driverId,
            settlementDate: data.settlementDate,
            fromDate: data.fromDate,
            uptoDate: data.uptoDate,
            totalPayableDays: totalPayableDays.toFixed(2),
            totalAmount: netPayable.toFixed(2),
            salaryType: data.salaryType || existing.salaryType || 'per_day',
            salaryRate: round2(data.salaryRate ?? num(existing.salaryRate)).toFixed(2),
            totalTrips,
            totalKm: totalKm.toFixed(2),
            baseSalaryAmount: baseSalaryAmount.toFixed(2),
            totalTripBhatta: totalTripBhatta.toFixed(2),
            grossPayable: grossPayable.toFixed(2),
            totalAdvancesDeducted: totalAdvancesDeducted.toFixed(2),
            totalOtherDeductions: totalOtherDeductions.toFixed(2),
            netPayable: netPayable.toFixed(2),
            paymentStatus: finalPaymentStatus,
            paymentDate: finalPaymentDate,
            paymentMode: finalPaymentMode,
            paymentReference: data.paymentReference || null,
            tripBreakdown: data.tripBreakdown,
            advanceBreakdown: data.advanceBreakdown,
            remarks: data.remarks || null,
            updatedAt: new Date(),
          })
          .where(and(eq(driverSalarySettlements.id, id), eq(driverSalarySettlements.companyId, cid)))
          .returning();

        await tx
          .delete(driverSalarySettlementLines)
          .where(
            and(
              eq(driverSalarySettlementLines.settlementId, id),
              eq(driverSalarySettlementLines.companyId, cid)
            )
          );

        const insertedLines =
          computedLines.length > 0
            ? await tx
                .insert(driverSalarySettlementLines)
                .values(
                  computedLines.map((l) => ({
                    companyId: cid,
                    settlementId: id,
                    vehicleId: l.vehicleId,
                    fromDate: l.fromDate,
                    uptoDate: l.uptoDate,
                    days: l.days.toFixed(2),
                    dailyRate: l.dailyRate.toFixed(2),
                    amount: l.amount.toFixed(2),
                    remarks: l.remarks,
                    sortOrder: l.sortOrder,
                  }))
                )
                .returning()
            : [];

        // Transitioning unpaid -> paid during edit settles included advances and adjusts advanceBalance once
        if (!wasPaid && finalPaymentStatus === 'paid') {
          const includedAdvIds = data.advanceBreakdown
            .filter((a) => a.included !== false)
            .map((a) => a.advanceId);
          if (includedAdvIds.length > 0) {
            await tx
              .update(driverAdvances)
              .set({ status: 'settled', settlementId: id, updatedAt: new Date() })
              .where(
                and(
                  eq(driverAdvances.companyId, cid),
                  eq(driverAdvances.driverId, data.driverId),
                  eq(driverAdvances.status, 'open'),
                  inArray(driverAdvances.id, includedAdvIds)
                )
              );
          }
          if (totalAdvancesDeducted > 0) {
            const nextBal = Math.max(0, round2(num(drv.advanceBalance) - totalAdvancesDeducted));
            await tx
              .update(drivers)
              .set({ advanceBalance: nextBal.toFixed(2) })
              .where(and(eq(drivers.id, data.driverId), eq(drivers.companyId, cid)));
          }
        }

        return { header, insertedLines };
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'driver_salary_settlement',
        entityId: id,
        summary: `Updated Driver Settlement ${updated.header.settlementNumber} for ${drv.fullName} (Net ₹${netPayable.toFixed(2)} · ${finalPaymentMode})`,
      });

      res.json({
        ...updated.header,
        totalPayableDays,
        totalAmount: netPayable,
        baseSalaryAmount,
        totalTripBhatta,
        grossPayable,
        totalAdvancesDeducted,
        totalOtherDeductions,
        netPayable,
        paymentStatus: finalPaymentStatus,
        driverName: drv.fullName,
        driverFatherName: drv.fatherName,
        lines: updated.insertedLines,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to update driver salary settlement');
    }
  }
);

// Dedicated Mark Settlement as Paid endpoint (atomically settles linked advances & updates drivers.advanceBalance)
mastersExtensionRouter.post(
  '/driver-salary-settlements/:id/mark-paid',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid settlement ID' });
      const data = markSettlementPaidSchema.parse(req.body);

      const txResult = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(driverSalarySettlements)
          .where(and(eq(driverSalarySettlements.id, id), eq(driverSalarySettlements.companyId, cid)))
          .limit(1);
        if (!existing) {
          return { errorStatus: 404 as const, errorMessage: 'Driver salary settlement not found' };
        }
        const alreadyPaid =
          existing.paymentStatus === 'paid' ||
          (existing.paymentMode && existing.paymentMode !== 'Unpaid');
        if (alreadyPaid) {
          return {
            errorStatus: 409 as const,
            errorMessage: `Settlement ${existing.settlementNumber} is already marked as Paid.`,
          };
        }

        const [drv] = await tx
          .select({
            id: drivers.id,
            fullName: drivers.fullName,
            advanceBalance: drivers.advanceBalance,
          })
          .from(drivers)
          .where(and(eq(drivers.id, existing.driverId), eq(drivers.companyId, cid)))
          .limit(1);

        const [updated] = await tx
          .update(driverSalarySettlements)
          .set({
            paymentStatus: 'paid',
            paymentDate: data.paymentDate,
            paymentMode: data.paymentMode,
            paymentReference: data.paymentReference || null,
            updatedAt: new Date(),
          })
          .where(and(eq(driverSalarySettlements.id, id), eq(driverSalarySettlements.companyId, cid)))
          .returning();

        // Mark included driver advances/deductions as settled
        const advItems = Array.isArray(existing.advanceBreakdown)
          ? (existing.advanceBreakdown as Array<Record<string, unknown>>)
          : [];
        const includedAdvIds = advItems
          .filter((a) => a.included !== false && Number.isInteger(Number(a.advanceId)))
          .map((a) => Number(a.advanceId));

        if (includedAdvIds.length > 0) {
          await tx
            .update(driverAdvances)
            .set({ status: 'settled', settlementId: id, updatedAt: new Date() })
            .where(
              and(
                eq(driverAdvances.companyId, cid),
                eq(driverAdvances.driverId, existing.driverId),
                eq(driverAdvances.status, 'open'),
                inArray(driverAdvances.id, includedAdvIds)
              )
            );
        }

        // Reduce driver's remaining advanceBalance
        const advDeducted = round2(num(existing.totalAdvancesDeducted));
        let newAdvanceBalance = drv ? round2(num(drv.advanceBalance)) : 0;
        if (drv && advDeducted > 0) {
          newAdvanceBalance = Math.max(0, round2(num(drv.advanceBalance) - advDeducted));
          await tx
            .update(drivers)
            .set({ advanceBalance: newAdvanceBalance.toFixed(2) })
            .where(and(eq(drivers.id, drv.id), eq(drivers.companyId, cid)));
        }

        // Sync balanced Payment voucher on payout
        const voucherId = await syncDriverSettlementVoucher(tx, {
          companyId: cid,
          settlementId: updated.id,
          existingVoucherId: existing.voucherId,
          settlementNumber: updated.settlementNumber,
          settlementDate: data.paymentDate,
          driverName: drv?.fullName || `Driver #${existing.driverId}`,
          grossPayable: round2(num(updated.grossPayable || updated.totalAmount)),
          advancesDeducted: advDeducted,
          otherDeductions: round2(num(updated.totalOtherDeductions)),
          netPayable: round2(num(updated.netPayable || updated.totalAmount)),
          paymentStatus: 'paid',
          paymentMode: data.paymentMode,
          paymentReference: data.paymentReference || null,
          userId: req.dbUser!.id,
        });
        const finalUpdated =
          voucherId && voucherId !== updated.voucherId
            ? (
                await tx
                  .update(driverSalarySettlements)
                  .set({ voucherId })
                  .where(and(eq(driverSalarySettlements.id, id), eq(driverSalarySettlements.companyId, cid)))
                  .returning()
              )[0] || updated
            : updated;

        return {
          ok: true as const,
          updated: finalUpdated,
          driverName: drv?.fullName || '',
          advDeducted,
          newAdvanceBalance,
        };
      });

      if ('errorStatus' in txResult && typeof txResult.errorStatus === 'number') {
        return res.status(txResult.errorStatus).json({ error: txResult.errorMessage });
      }

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'PAYOUT',
        entityType: 'driver_salary_settlement',
        entityId: id,
        summary: `Marked Driver Settlement ${txResult.updated.settlementNumber} as Paid via ${data.paymentMode} on ${data.paymentDate} (Net ₹${txResult.updated.netPayable}, Advance Recovered ₹${txResult.advDeducted.toFixed(2)}, Remaining Driver Advance ₹${txResult.newAdvanceBalance.toFixed(2)})`,
      });

      res.json({
        ...txResult.updated,
        totalPayableDays: num(txResult.updated.totalPayableDays),
        totalAmount: num(txResult.updated.totalAmount),
        baseSalaryAmount: num(txResult.updated.baseSalaryAmount),
        totalTripBhatta: num(txResult.updated.totalTripBhatta),
        grossPayable: num(txResult.updated.grossPayable),
        totalAdvancesDeducted: num(txResult.updated.totalAdvancesDeducted),
        totalOtherDeductions: num(txResult.updated.totalOtherDeductions),
        netPayable: num(txResult.updated.netPayable),
        paymentStatus: 'paid',
        driverRemainingAdvanceBalance: txResult.newAdvanceBalance,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to mark driver settlement as paid');
    }
  }
);

mastersExtensionRouter.delete(
  '/driver-salary-settlements/:id',
  requirePermission('masters.delete'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid settlement ID' });

      const deleted = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(driverSalarySettlements)
          .where(and(eq(driverSalarySettlements.id, id), eq(driverSalarySettlements.companyId, cid)))
          .limit(1);
        if (!existing) return null;

        const wasPaid =
          existing.paymentStatus === 'paid' ||
          (existing.paymentMode && existing.paymentMode !== 'Unpaid');
        if (wasPaid) {
          // Re-open any advances linked to this settlement and restore driver's advanceBalance
          await tx
            .update(driverAdvances)
            .set({ status: 'open', settlementId: null, updatedAt: new Date() })
            .where(
              and(eq(driverAdvances.companyId, cid), eq(driverAdvances.settlementId, id))
            );
          const advDeducted = round2(num(existing.totalAdvancesDeducted));
          if (advDeducted > 0) {
            const [drv] = await tx
              .select({ id: drivers.id, advanceBalance: drivers.advanceBalance })
              .from(drivers)
              .where(and(eq(drivers.id, existing.driverId), eq(drivers.companyId, cid)))
              .limit(1);
            if (drv) {
              const restored = round2(num(drv.advanceBalance) + advDeducted);
              await tx
                .update(drivers)
                .set({ advanceBalance: restored.toFixed(2) })
                .where(and(eq(drivers.id, drv.id), eq(drivers.companyId, cid)));
            }
          }
        }

        const [del] = await tx
          .delete(driverSalarySettlements)
          .where(and(eq(driverSalarySettlements.id, id), eq(driverSalarySettlements.companyId, cid)))
          .returning();
        if (del) {
          await deleteLinkedVoucher(tx, cid, del.voucherId);
        }
        return del || null;
      });

      if (!deleted) return res.status(404).json({ error: 'Driver salary settlement not found' });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'driver_salary_settlement',
        entityId: id,
        summary: `Deleted Driver Salary Settlement ${deleted.settlementNumber}`,
      });

      res.json({ deletedId: id });
    } catch (error) {
      handleErr(res, error, 'Failed to delete driver salary settlement');
    }
  }
);

// ============================================================================
// MODULE 1: SAVED FREIGHT BILLS REGISTER (/api/accounting/freight-bills)
// ============================================================================
const freightBillItemSchema = z.object({
  itemType: z.enum(['trip_lr', 'detention', 'fix_hire']).default('trip_lr'),
  lrId: z.coerce.number().int().positive().optional().nullable(),
  vehicleId: z.coerce.number().int().positive().optional().nullable(),
  fromDate: z.string().trim().max(20).optional().nullable(),
  uptoDate: z.string().trim().max(20).optional().nullable(),
  days: z.coerce.number().min(0).default(0),
  rate: z.coerce.number().min(0).default(0),
  amount: z.coerce.number().min(0).default(0),
  shortageDeduction: z.coerce.number().min(0).default(0),
  description: z.string().trim().max(300).optional().nullable(),
});

const freightBillSchema = z.object({
  billNumber: z.string().trim().max(50).optional().nullable(),
  financialYear: z.string().trim().max(16).optional().nullable(),
  billDate: z.string().trim().min(8, 'Bill Date is required').max(20),
  customerId: z.coerce.number().int().positive('Select a Customer'),
  fromDate: z.string().trim().max(20).optional().nullable(),
  uptoDate: z.string().trim().max(20).optional().nullable(),
  billType: z
    .enum(['trip_tax_invoice', 'trip_bill_of_supply', 'detention_bill', 'fix_monthly_hire'])
    .default('trip_tax_invoice'),
  printFormat: z.enum(['regular', 'shortage', 'detention', 'fix']).default('regular'),
  gstMode: z.enum(['CGST_SGST', 'IGST', 'Exempt', 'AUTO']).default('AUTO'),
  gstPercent: z.coerce.number().min(0).max(28).default(0),
  roundOff: z.coerce.number().min(-100).max(100).optional(),
  autoRoundOff: z.boolean().optional().default(true),
  paymentStatus: z.enum(['Unpaid', 'Partial', 'Paid']).default('Unpaid'),
  remarks: z.string().trim().max(600).optional().nullable(),
  items: z.array(freightBillItemSchema).min(1, 'Add at least one trip or billing line item'),
});

financeExtensionRouter.get(
  '/freight-bills',
  requirePermission('finance.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const [billRows, itemRows, custRows, lrRows, vehRows] = await Promise.all([
        db
          .select()
          .from(freightBills)
          .where(eq(freightBills.companyId, cid))
          .orderBy(desc(freightBills.billDate), desc(freightBills.id)),
        db
          .select()
          .from(freightBillItems)
          .where(eq(freightBillItems.companyId, cid))
          .orderBy(asc(freightBillItems.sortOrder), asc(freightBillItems.id)),
        db.select().from(customers).where(eq(customers.companyId, cid)),
        db
          .select({
            id: lrs.id,
            lrNumber: lrs.lrNumber,
            lrDate: lrs.lrDate,
            vehicleId: lrs.vehicleId,
            loadingStation: lrs.loadingStation,
            destinationStation: lrs.destinationStation,
            productName: lrs.productName,
            netWeight: lrs.netWeight,
            shortageQty: lrs.shortageQty,
            totalFreight: lrs.totalFreight,
          })
          .from(lrs)
          .where(eq(lrs.companyId, cid)),
        db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(eq(vehicles.companyId, cid)),
      ]);

      const custMap = new Map(custRows.map((c) => [c.id, c]));
      const lrMap = new Map(lrRows.map((l) => [l.id, l]));
      const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));

      const itemsByBill = new Map<number, typeof itemRows>();
      for (const it of itemRows) {
        const list = itemsByBill.get(it.freightBillId) || [];
        list.push(it);
        itemsByBill.set(it.freightBillId, list);
      }

      res.json(
        billRows.map((b) => {
          const cust = custMap.get(b.customerId);
          return {
            ...b,
            totalFreight: num(b.totalFreight),
            taxableValue: num(b.taxableValue),
            gstPercent: num(b.gstPercent),
            cgstAmount: num(b.cgstAmount),
            sgstAmount: num(b.sgstAmount),
            igstAmount: num(b.igstAmount),
            roundOff: num(b.roundOff),
            finalBillAmount: num(b.finalBillAmount),
            customerName: cust?.customerName || '',
            customerGstin: cust?.gstin || null,
            customerAddress: cust?.billingAddress || cust?.address || null,
            items: (itemsByBill.get(b.id) || []).map((it) => {
              const lr = it.lrId ? lrMap.get(it.lrId) : undefined;
              const resolvedVehId = it.vehicleId || lr?.vehicleId || null;
              return {
                ...it,
                days: num(it.days),
                rate: num(it.rate),
                amount: num(it.amount),
                shortageDeduction: num(it.shortageDeduction),
                lrNumber: lr?.lrNumber || null,
                lrDate: lr?.lrDate || null,
                vehicleId: resolvedVehId,
                vehicleNumber: resolvedVehId ? vehMap.get(resolvedVehId) || null : null,
                routeSummary: lr ? `${lr.loadingStation} -> ${lr.destinationStation}` : null,
                productName: lr?.productName || null,
                netWeight: lr ? num(lr.netWeight) : null,
                shortageQty: lr ? num(lr.shortageQty) : null,
              };
            }),
          };
        })
      );
    } catch (error) {
      handleErr(res, error, 'Failed to load freight bills register');
    }
  }
);

function computeFreightBillFinancials(
  data: z.infer<typeof freightBillSchema>,
  resolvedGstModeOverride?: 'CGST_SGST' | 'IGST' | 'Exempt'
) {
  const modeInput = resolvedGstModeOverride || (data.gstMode === 'AUTO' ? 'CGST_SGST' : data.gstMode);
  const isBillOfSupply = data.billType === 'trip_bill_of_supply' || modeInput === 'Exempt';
  const normalizedItems = data.items.map((it, idx) => {
    let amount = round2(it.amount);
    if (it.itemType === 'detention' && amount === 0 && it.days > 0 && it.rate > 0) {
      amount = round2(it.days * it.rate);
    }
    return {
      ...it,
      days: round2(it.days),
      rate: round2(it.rate),
      amount,
      shortageDeduction: round2(it.shortageDeduction || 0),
      sortOrder: idx + 1,
    };
  });

  const totalTrips = normalizedItems.filter((i) => i.itemType === 'trip_lr').length;
  const totalFreight = round2(normalizedItems.reduce((s, i) => s + i.amount, 0));
  const totalShortageDed = round2(normalizedItems.reduce((s, i) => s + i.shortageDeduction, 0));
  const taxableValue = round2(Math.max(0, totalFreight - totalShortageDed));
  const effectiveGstPercent = isBillOfSupply ? 0 : round2(data.gstPercent);
  const effectiveGstMode = isBillOfSupply ? 'Exempt' : modeInput;

  const totalGst = round2((taxableValue * effectiveGstPercent) / 100);
  const cgstAmount = effectiveGstMode === 'CGST_SGST' ? round2(totalGst / 2) : 0;
  const sgstAmount = effectiveGstMode === 'CGST_SGST' ? round2(totalGst - cgstAmount) : 0;
  const igstAmount = effectiveGstMode === 'IGST' ? totalGst : 0;

  const exactTotal = round2(taxableValue + cgstAmount + sgstAmount + igstAmount);
  const roundOff =
    data.roundOff !== undefined && !data.autoRoundOff
      ? round2(data.roundOff)
      : round2(Math.round(exactTotal) - exactTotal);
  const finalBillAmount = round2(exactTotal + roundOff);
  const amountInWords = numberToIndianRupeesWords(finalBillAmount);

  return {
    normalizedItems,
    totalTrips,
    totalFreight,
    taxableValue,
    effectiveGstPercent,
    effectiveGstMode,
    cgstAmount,
    sgstAmount,
    igstAmount,
    roundOff,
    finalBillAmount,
    amountInWords,
  };
}

financeExtensionRouter.post(
  '/freight-bills',
  requirePermission('finance.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const data = freightBillSchema.parse(req.body);

      const [[cust], [compProfile]] = await Promise.all([
        db
          .select({
            id: customers.id,
            customerName: customers.customerName,
            gstin: customers.gstin,
            state: customers.state,
            gstApplicability: customers.gstApplicability,
            customGstRate: customers.customGstRate,
          })
          .from(customers)
          .where(and(eq(customers.id, data.customerId), eq(customers.companyId, cid)))
          .limit(1),
        db
          .select({
            gstin: companies.gstin,
            state: companies.state,
            defaultGstRate: companies.defaultGstRate,
          })
          .from(companies)
          .where(eq(companies.id, cid))
          .limit(1),
      ]);
      if (!cust) return res.status(403).json({ error: 'Selected customer does not belong to this company.' });

      const lrIds = Array.from(
        new Set(data.items.map((i) => i.lrId).filter((x): x is number => Boolean(x)))
      );
      if (lrIds.length > 0) {
        const validLrs = await db
          .select({ id: lrs.id, vehicleId: lrs.vehicleId })
          .from(lrs)
          .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        if (validLrs.length !== lrIds.length) {
          return res.status(403).json({ error: 'One or more linked LRs do not belong to this company.' });
        }
        const alreadyBilled = await db
          .select({ lrId: freightBillItems.lrId, freightBillId: freightBillItems.freightBillId })
          .from(freightBillItems)
          .where(and(eq(freightBillItems.companyId, cid), inArray(freightBillItems.lrId, lrIds)))
          .limit(1);
        if (alreadyBilled.length > 0) {
          return res.status(409).json({
            error: `One or more selected LRs are already linked to saved Freight Bill #${alreadyBilled[0].freightBillId}.`,
          });
        }
      }

      const vehIds = Array.from(
        new Set(data.items.map((i) => i.vehicleId).filter((x): x is number => Boolean(x)))
      );
      if (vehIds.length > 0) {
        const validVehs = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(and(eq(vehicles.companyId, cid), inArray(vehicles.id, vehIds)));
        if (validVehs.length !== vehIds.length) {
          return res.status(403).json({ error: 'One or more selected vehicles do not belong to this company.' });
        }
      }

      // Auto-resolve CGST+SGST (intra-state) vs IGST (inter-state) vs Non-GST Exempt from Party Master + GSTIN State
      const gstResolution = resolveGstModeForParty({
        companyGstin: compProfile?.gstin,
        companyState: compProfile?.state,
        customerGstin: cust.gstin,
        customerState: cust.state,
        customerGstApplicability: cust.gstApplicability,
        customerCustomGstRate: cust.customGstRate,
        companyDefaultGstRate: compProfile?.defaultGstRate,
        requestedMode: data.gstMode,
      });

      const financialYear =
        (data.financialYear || '').trim() || computeFinancialYearFromDate(data.billDate);
      const calc = computeFreightBillFinancials(
        {
          ...data,
          gstPercent: gstResolution.gstMode === 'Exempt' ? 0 : data.gstPercent,
        },
        gstResolution.gstMode
      );

      const created = await db.transaction(async (tx) => {
        let billNumber = (data.billNumber || '').trim().toUpperCase();
        if (!billNumber) {
          const [comp] = await tx
            .select({
              invoicePrefix: companies.invoicePrefix,
              invoiceNextNumber: companies.invoiceNextNumber,
            })
            .from(companies)
            .where(eq(companies.id, cid))
            .for('update')
            .limit(1);
          const prefix =
            data.billType === 'detention_bill'
              ? 'DET'
              : data.billType === 'fix_monthly_hire'
              ? 'FIX'
              : comp?.invoicePrefix || 'INV';
          const nextNum = comp?.invoiceNextNumber || 1001;
          billNumber = `${prefix}/${nextNum}`;
          await tx
            .update(companies)
            .set({ invoiceNextNumber: nextNum + 1, updatedAt: new Date() })
            .where(eq(companies.id, cid));
        }

        const [bill] = await tx
          .insert(freightBills)
          .values({
            companyId: cid,
            billNumber,
            financialYear,
            billDate: data.billDate,
            customerId: data.customerId,
            fromDate: data.fromDate || null,
            uptoDate: data.uptoDate || null,
            billType: data.billType,
            printFormat: data.printFormat,
            gstMode: calc.effectiveGstMode,
            totalTrips: calc.totalTrips,
            totalFreight: calc.totalFreight.toFixed(2),
            taxableValue: calc.taxableValue.toFixed(2),
            gstPercent: calc.effectiveGstPercent.toFixed(2),
            cgstAmount: calc.cgstAmount.toFixed(2),
            sgstAmount: calc.sgstAmount.toFixed(2),
            igstAmount: calc.igstAmount.toFixed(2),
            roundOff: calc.roundOff.toFixed(2),
            finalBillAmount: calc.finalBillAmount.toFixed(2),
            amountInWords: calc.amountInWords,
            paymentStatus: data.paymentStatus,
            remarks: data.remarks || null,
            createdBy: req.dbUser!.id,
          })
          .returning();

        const insertedItems = await tx
          .insert(freightBillItems)
          .values(
            calc.normalizedItems.map((it) => ({
              companyId: cid,
              freightBillId: bill.id,
              itemType: it.itemType,
              lrId: it.lrId ?? null,
              vehicleId: it.vehicleId ?? null,
              fromDate: it.fromDate || null,
              uptoDate: it.uptoDate || null,
              days: it.days.toFixed(2),
              rate: it.rate.toFixed(2),
              amount: it.amount.toFixed(2),
              shortageDeduction: it.shortageDeduction.toFixed(2),
              description: it.description || null,
              sortOrder: it.sortOrder,
            }))
          )
          .returning();

        if (lrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ billingStatus: 'billed', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        }

        // Post balanced double-entry Sales voucher inside the same DB transaction
        const voucherId = await syncFreightBillVoucher(tx, {
          companyId: cid,
          billId: bill.id,
          billNumber: bill.billNumber,
          billDate: bill.billDate,
          customerId: bill.customerId,
          customerName: cust.customerName,
          taxableAmount: calc.taxableValue,
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          roundOff: calc.roundOff,
          finalBillAmount: calc.finalBillAmount,
          gstMode: calc.effectiveGstMode,
          userId: req.dbUser!.id,
        });
        const finalBill = voucherId
          ? (
              await tx
                .update(freightBills)
                .set({ voucherId })
                .where(and(eq(freightBills.id, bill.id), eq(freightBills.companyId, cid)))
                .returning()
            )[0] || bill
          : bill;

        return { bill: finalBill, insertedItems };
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'freight_bill',
        entityId: created.bill.id,
        summary: `Saved Freight Bill ${created.bill.billNumber} (${created.bill.billType}, ${calc.effectiveGstMode}) for ${cust.customerName} — ₹${calc.finalBillAmount.toFixed(2)}`,
      });

      res.status(201).json({
        ...created.bill,
        finalBillAmount: calc.finalBillAmount,
        gstResolution,
        items: created.insertedItems,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to save freight bill');
    }
  }
);

financeExtensionRouter.put(
  '/freight-bills/:id',
  requirePermission('finance.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid bill ID' });
      const data = freightBillSchema.parse(req.body);

      const [existing] = await db
        .select()
        .from(freightBills)
        .where(and(eq(freightBills.id, id), eq(freightBills.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Freight bill not found' });

      const [[cust], [compProfile]] = await Promise.all([
        db
          .select({
            id: customers.id,
            customerName: customers.customerName,
            gstin: customers.gstin,
            state: customers.state,
            gstApplicability: customers.gstApplicability,
            customGstRate: customers.customGstRate,
          })
          .from(customers)
          .where(and(eq(customers.id, data.customerId), eq(customers.companyId, cid)))
          .limit(1),
        db
          .select({
            gstin: companies.gstin,
            state: companies.state,
            defaultGstRate: companies.defaultGstRate,
          })
          .from(companies)
          .where(eq(companies.id, cid))
          .limit(1),
      ]);
      if (!cust) return res.status(403).json({ error: 'Selected customer does not belong to this company.' });

      const lrIds = Array.from(
        new Set(data.items.map((i) => i.lrId).filter((x): x is number => Boolean(x)))
      );
      if (lrIds.length > 0) {
        const validLrs = await db
          .select({ id: lrs.id })
          .from(lrs)
          .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        if (validLrs.length !== lrIds.length) {
          return res.status(403).json({ error: 'One or more linked LRs do not belong to this company.' });
        }
        const conflictOther = await db
          .select({ lrId: freightBillItems.lrId, freightBillId: freightBillItems.freightBillId })
          .from(freightBillItems)
          .where(
            and(
              eq(freightBillItems.companyId, cid),
              inArray(freightBillItems.lrId, lrIds),
              ne(freightBillItems.freightBillId, id)
            )
          )
          .limit(1);
        if (conflictOther.length > 0) {
          return res.status(409).json({
            error: `One or more selected LRs are already billed on Freight Bill #${conflictOther[0].freightBillId}.`,
          });
        }
      }

      const vehIds = Array.from(
        new Set(data.items.map((i) => i.vehicleId).filter((x): x is number => Boolean(x)))
      );
      if (vehIds.length > 0) {
        const validVehs = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(and(eq(vehicles.companyId, cid), inArray(vehicles.id, vehIds)));
        if (validVehs.length !== vehIds.length) {
          return res.status(403).json({ error: 'One or more selected vehicles do not belong to this company.' });
        }
      }

      const gstResolution = resolveGstModeForParty({
        companyGstin: compProfile?.gstin,
        companyState: compProfile?.state,
        customerGstin: cust.gstin,
        customerState: cust.state,
        customerGstApplicability: cust.gstApplicability,
        customerCustomGstRate: cust.customGstRate,
        companyDefaultGstRate: compProfile?.defaultGstRate,
        requestedMode: data.gstMode,
      });

      const financialYear =
        (data.financialYear || existing.financialYear).trim() ||
        computeFinancialYearFromDate(data.billDate);
      const billNumber = (data.billNumber || existing.billNumber).trim().toUpperCase();
      const calc = computeFreightBillFinancials(
        {
          ...data,
          gstPercent: gstResolution.gstMode === 'Exempt' ? 0 : data.gstPercent,
        },
        gstResolution.gstMode
      );

      const updated = await db.transaction(async (tx) => {
        const oldItems = await tx
          .select({ lrId: freightBillItems.lrId })
          .from(freightBillItems)
          .where(and(eq(freightBillItems.freightBillId, id), eq(freightBillItems.companyId, cid)));
        const oldLrIds = oldItems.map((o) => o.lrId).filter((x): x is number => Boolean(x));

        const [bill] = await tx
          .update(freightBills)
          .set({
            billNumber,
            financialYear,
            billDate: data.billDate,
            customerId: data.customerId,
            fromDate: data.fromDate || null,
            uptoDate: data.uptoDate || null,
            billType: data.billType,
            printFormat: data.printFormat,
            gstMode: calc.effectiveGstMode,
            totalTrips: calc.totalTrips,
            totalFreight: calc.totalFreight.toFixed(2),
            taxableValue: calc.taxableValue.toFixed(2),
            gstPercent: calc.effectiveGstPercent.toFixed(2),
            cgstAmount: calc.cgstAmount.toFixed(2),
            sgstAmount: calc.sgstAmount.toFixed(2),
            igstAmount: calc.igstAmount.toFixed(2),
            roundOff: calc.roundOff.toFixed(2),
            finalBillAmount: calc.finalBillAmount.toFixed(2),
            amountInWords: calc.amountInWords,
            paymentStatus: data.paymentStatus,
            remarks: data.remarks || null,
            updatedAt: new Date(),
          })
          .where(and(eq(freightBills.id, id), eq(freightBills.companyId, cid)))
          .returning();

        await tx
          .delete(freightBillItems)
          .where(and(eq(freightBillItems.freightBillId, id), eq(freightBillItems.companyId, cid)));

        const insertedItems = await tx
          .insert(freightBillItems)
          .values(
            calc.normalizedItems.map((it) => ({
              companyId: cid,
              freightBillId: id,
              itemType: it.itemType,
              lrId: it.lrId ?? null,
              vehicleId: it.vehicleId ?? null,
              fromDate: it.fromDate || null,
              uptoDate: it.uptoDate || null,
              days: it.days.toFixed(2),
              rate: it.rate.toFixed(2),
              amount: it.amount.toFixed(2),
              shortageDeduction: it.shortageDeduction.toFixed(2),
              description: it.description || null,
              sortOrder: it.sortOrder,
            }))
          )
          .returning();

        const removedLrIds = oldLrIds.filter((oldId) => !lrIds.includes(oldId));
        if (removedLrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ billingStatus: 'unbilled', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, removedLrIds)));
        }
        if (lrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ billingStatus: 'billed', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        }

        const voucherId = await syncFreightBillVoucher(tx, {
          companyId: cid,
          billId: bill.id,
          existingVoucherId: existing.voucherId,
          billNumber: bill.billNumber,
          billDate: bill.billDate,
          customerId: bill.customerId,
          customerName: cust.customerName,
          taxableAmount: calc.taxableValue,
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          roundOff: calc.roundOff,
          finalBillAmount: calc.finalBillAmount,
          gstMode: calc.effectiveGstMode,
          userId: req.dbUser!.id,
        });
        const finalBill =
          voucherId && voucherId !== bill.voucherId
            ? (
                await tx
                  .update(freightBills)
                  .set({ voucherId })
                  .where(and(eq(freightBills.id, bill.id), eq(freightBills.companyId, cid)))
                  .returning()
              )[0] || bill
            : bill;

        return { bill: finalBill, insertedItems };
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'freight_bill',
        entityId: id,
        summary: `Updated Freight Bill ${updated.bill.billNumber} for ${cust.customerName} — ₹${calc.finalBillAmount.toFixed(2)}`,
      });

      res.json({ ...updated.bill, finalBillAmount: calc.finalBillAmount, gstResolution, items: updated.insertedItems });
    } catch (error) {
      handleErr(res, error, 'Failed to update freight bill');
    }
  }
);

financeExtensionRouter.delete(
  '/freight-bills/:id',
  requirePermission('finance.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid bill ID' });

      const deleted = await db.transaction(async (tx) => {
        const oldItems = await tx
          .select({ lrId: freightBillItems.lrId })
          .from(freightBillItems)
          .where(and(eq(freightBillItems.freightBillId, id), eq(freightBillItems.companyId, cid)));
        const linkedLrIds = oldItems.map((i) => i.lrId).filter((x): x is number => Boolean(x));

        const [removed] = await tx
          .delete(freightBills)
          .where(and(eq(freightBills.id, id), eq(freightBills.companyId, cid)))
          .returning();
        if (!removed) return null;

        await deleteLinkedVoucher(tx, cid, removed.voucherId);

        if (linkedLrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ billingStatus: 'unbilled', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, linkedLrIds)));
        }
        return removed;
      });

      if (!deleted) return res.status(404).json({ error: 'Freight bill not found' });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'freight_bill',
        entityId: id,
        summary: `Deleted Freight Bill ${deleted.billNumber}`,
      });

      res.json({ deletedId: id });
    } catch (error) {
      handleErr(res, error, 'Failed to delete freight bill');
    }
  }
);

// ============================================================================
// MODULE 4: VEHICLE OWNER STATEMENTS REGISTER (/api/accounting/owner-statements)
// ============================================================================
const ownerStatementTripSchema = z.object({
  lrId: z.coerce.number().int().positive().optional().nullable(),
  vehicleId: z.coerce.number().int().positive().optional().nullable(),
  tripDate: z.string().trim().max(20).optional().nullable(),
  lrNumber: z.string().trim().max(40).optional().nullable(),
  routeSummary: z.string().trim().max(240).optional().nullable(),
  grossFreight: z.coerce.number().min(0).default(0),
  shortageDeduction: z.coerce.number().min(0).default(0),
  advanceDeduction: z.coerce.number().min(0).default(0),
  dieselDeduction: z.coerce.number().min(0).default(0),
  remarks: z.string().trim().max(300).optional().nullable(),
});

const ownerStatementSchema = z.object({
  statementNumber: z.string().trim().max(50).optional().nullable(),
  financialYear: z.string().trim().max(16).optional().nullable(),
  statementDate: z.string().trim().min(8, 'Statement Date is required').max(20),
  vehicleOwnerId: z.coerce.number().int().positive('Select a Vehicle Owner'),
  fromDate: z.string().trim().min(8, 'From Date is required').max(20),
  uptoDate: z.string().trim().min(8, 'Upto Date is required').max(20),
  filterVehicleId: z.coerce.number().int().positive().optional().nullable(),
  filterFromStation: z.string().trim().max(120).optional().nullable(),
  filterToStation: z.string().trim().max(120).optional().nullable(),
  grossFreightOverride: z.coerce.number().min(0).optional(),
  shortageDeduction: z.coerce.number().min(0).default(0),
  advanceDeduction: z.coerce.number().min(0).default(0),
  dieselDeduction: z.coerce.number().min(0).default(0),
  tdsPercent: z.coerce.number().min(0).max(30).default(0),
  serviceCharge: z.coerce.number().min(0).default(0),
  roundOff: z.coerce.number().min(-100).max(100).optional(),
  autoRoundOff: z.boolean().optional().default(true),
  paymentStatus: z.enum(['Unpaid', 'Partial', 'Paid']).default('Unpaid'),
  remarks: z.string().trim().max(600).optional().nullable(),
  trips: z.array(ownerStatementTripSchema).default([]),
});

financeExtensionRouter.get(
  '/owner-statements',
  requirePermission('finance.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const [stmtRows, tripRows, ownerRows, vehRows] = await Promise.all([
        db
          .select()
          .from(ownerStatements)
          .where(eq(ownerStatements.companyId, cid))
          .orderBy(desc(ownerStatements.statementDate), desc(ownerStatements.id)),
        db
          .select()
          .from(ownerStatementTrips)
          .where(eq(ownerStatementTrips.companyId, cid))
          .orderBy(asc(ownerStatementTrips.sortOrder), asc(ownerStatementTrips.id)),
        db.select().from(vehicleOwners).where(eq(vehicleOwners.companyId, cid)),
        db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(eq(vehicles.companyId, cid)),
      ]);

      const ownerMap = new Map(ownerRows.map((o) => [o.id, o]));
      const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));
      const tripsByStmt = new Map<number, typeof tripRows>();
      for (const t of tripRows) {
        const list = tripsByStmt.get(t.statementId) || [];
        list.push(t);
        tripsByStmt.set(t.statementId, list);
      }

      res.json(
        stmtRows.map((s) => {
          const owner = ownerMap.get(s.vehicleOwnerId);
          return {
            ...s,
            grossFreight: num(s.grossFreight),
            shortageDeduction: num(s.shortageDeduction),
            advanceDeduction: num(s.advanceDeduction),
            dieselDeduction: num(s.dieselDeduction),
            tdsPercent: num(s.tdsPercent),
            tdsAmount: num(s.tdsAmount),
            serviceCharge: num(s.serviceCharge),
            roundOff: num(s.roundOff),
            netPayableAmount: num(s.netPayableAmount),
            ownerName: owner?.ownerName || '',
            ownerPan: owner?.pan || null,
            ownerMobile: owner?.mobile || null,
            filterVehicleNumber: s.filterVehicleId ? vehMap.get(s.filterVehicleId) || null : null,
            trips: (tripsByStmt.get(s.id) || []).map((t) => ({
              ...t,
              grossFreight: num(t.grossFreight),
              shortageDeduction: num(t.shortageDeduction),
              advanceDeduction: num(t.advanceDeduction),
              dieselDeduction: num(t.dieselDeduction),
              vehicleNumber: t.vehicleId ? vehMap.get(t.vehicleId) || null : null,
            })),
          };
        })
      );
    } catch (error) {
      handleErr(res, error, 'Failed to load owner statements register');
    }
  }
);

financeExtensionRouter.get(
  '/owner-statements/suggest-trips',
  requirePermission('finance.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const vehicleOwnerId = Number(req.query.vehicleOwnerId);
      const fromDate = String(req.query.fromDate || '').slice(0, 10);
      const uptoDate = String(req.query.uptoDate || '').slice(0, 10);
      const filterVehicleId = req.query.vehicleId ? Number(req.query.vehicleId) : null;
      const filterFromStation = String(req.query.fromStation || '').trim().toLowerCase();
      const filterToStation = String(req.query.toStation || '').trim().toLowerCase();

      if (!Number.isInteger(vehicleOwnerId) || !fromDate || !uptoDate) {
        return res.status(400).json({ error: 'Provide vehicleOwnerId, fromDate, and uptoDate' });
      }

      const [owner] = await db
        .select()
        .from(vehicleOwners)
        .where(and(eq(vehicleOwners.id, vehicleOwnerId), eq(vehicleOwners.companyId, cid)))
        .limit(1);
      if (!owner) return res.status(404).json({ error: 'Vehicle owner not found' });

      const allVehs = await db
        .select()
        .from(vehicles)
        .where(eq(vehicles.companyId, cid));

      const ownerNameNorm = owner.ownerName.trim().toLowerCase();
      const ownerCompanyNorm = (owner.companyName || '').trim().toLowerCase();
      const matchedVehs = allVehs.filter((v) => {
        if (filterVehicleId && v.id !== filterVehicleId) return false;
        const vn = v.ownerName.trim().toLowerCase();
        return vn === ownerNameNorm || (ownerCompanyNorm && vn === ownerCompanyNorm) || Boolean(filterVehicleId);
      });
      const vehIds = matchedVehs.map((v) => v.id);
      const vehMap = new Map(allVehs.map((v) => [v.id, v.registrationNumber]));

      if (vehIds.length === 0) {
        return res.json({ trips: [], suggestedDieselTotal: 0, tdsPercent: num(owner.tdsRate) });
      }

      const [lrRows, dieselRows] = await Promise.all([
        db
          .select()
          .from(lrs)
          .where(
            and(
              eq(lrs.companyId, cid),
              inArray(lrs.vehicleId, vehIds),
              gte(lrs.lrDate, fromDate),
              lte(lrs.lrDate, uptoDate)
            )
          )
          .orderBy(asc(lrs.lrDate), asc(lrs.id)),
        db
          .select()
          .from(dieselEntries)
          .where(
            and(
              eq(dieselEntries.companyId, cid),
              inArray(dieselEntries.vehicleId, vehIds),
              gte(dieselEntries.entryDate, fromDate),
              lte(dieselEntries.entryDate, uptoDate)
            )
          ),
      ]);

      const filteredLrs = lrRows.filter((l) => {
        if (filterFromStation && !l.loadingStation.toLowerCase().includes(filterFromStation)) {
          return false;
        }
        if (filterToStation && !l.destinationStation.toLowerCase().includes(filterToStation)) {
          return false;
        }
        return true;
      });

      const suggestedDieselTotal = round2(
        dieselRows.reduce((s, d) => s + num(d.totalAmount), 0)
      );

      res.json({
        tdsPercent: num(owner.tdsRate),
        suggestedDieselTotal,
        trips: filteredLrs.map((l) => ({
          lrId: l.id,
          vehicleId: l.vehicleId,
          vehicleNumber: vehMap.get(l.vehicleId) || '',
          tripDate: l.lrDate,
          lrNumber: l.lrNumber,
          routeSummary: `${l.loadingStation} -> ${l.destinationStation} (${l.productName})`,
          grossFreight: num(l.totalFreight),
          shortageDeduction: num(l.shortageTransporterAmount),
          advanceDeduction: 0,
          dieselDeduction: 0,
          remarks: '',
        })),
      });
    } catch (error) {
      handleErr(res, error, 'Failed to suggest owner trips');
    }
  }
);

function computeOwnerStatementFinancials(data: z.infer<typeof ownerStatementSchema>) {
  const normalizedTrips = data.trips.map((t, idx) => ({
    ...t,
    grossFreight: round2(t.grossFreight),
    shortageDeduction: round2(t.shortageDeduction),
    advanceDeduction: round2(t.advanceDeduction),
    dieselDeduction: round2(t.dieselDeduction),
    sortOrder: idx + 1,
  }));

  const tripsGross = round2(normalizedTrips.reduce((s, t) => s + t.grossFreight, 0));
  const tripsShortage = round2(normalizedTrips.reduce((s, t) => s + t.shortageDeduction, 0));
  const tripsAdvance = round2(normalizedTrips.reduce((s, t) => s + t.advanceDeduction, 0));
  const tripsDiesel = round2(normalizedTrips.reduce((s, t) => s + t.dieselDeduction, 0));

  const grossFreight =
    normalizedTrips.length > 0
      ? tripsGross
      : round2(data.grossFreightOverride ?? 0);
  const shortageDeduction = round2(data.shortageDeduction || tripsShortage);
  const advanceDeduction = round2(data.advanceDeduction || tripsAdvance);
  const dieselDeduction = round2(data.dieselDeduction || tripsDiesel);
  const tdsPercent = round2(data.tdsPercent);
  const tdsAmount = round2((grossFreight * tdsPercent) / 100);
  const serviceCharge = round2(data.serviceCharge);

  const exactNet = round2(
    grossFreight -
      shortageDeduction -
      advanceDeduction -
      dieselDeduction -
      tdsAmount -
      serviceCharge
  );
  const roundOff =
    data.roundOff !== undefined && !data.autoRoundOff
      ? round2(data.roundOff)
      : round2(Math.round(exactNet) - exactNet);
  const netPayableAmount = round2(exactNet + roundOff);

  return {
    normalizedTrips,
    totalTrips: normalizedTrips.length,
    grossFreight,
    shortageDeduction,
    advanceDeduction,
    dieselDeduction,
    tdsPercent,
    tdsAmount,
    serviceCharge,
    roundOff,
    netPayableAmount,
  };
}

financeExtensionRouter.post(
  '/owner-statements',
  requirePermission('finance.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const data = ownerStatementSchema.parse(req.body);
      if (data.uptoDate < data.fromDate) {
        return res.status(400).json({ error: 'Upto Date cannot be earlier than From Date.' });
      }

      const [owner] = await db
        .select()
        .from(vehicleOwners)
        .where(and(eq(vehicleOwners.id, data.vehicleOwnerId), eq(vehicleOwners.companyId, cid)))
        .limit(1);
      if (!owner) return res.status(403).json({ error: 'Selected vehicle owner does not belong to this company.' });

      if (data.filterVehicleId) {
        const [veh] = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(and(eq(vehicles.id, data.filterVehicleId), eq(vehicles.companyId, cid)))
          .limit(1);
        if (!veh) return res.status(403).json({ error: 'Filter vehicle does not belong to this company.' });
      }

      const lrIds = Array.from(
        new Set(data.trips.map((t) => t.lrId).filter((x): x is number => Boolean(x)))
      );
      if (lrIds.length > 0) {
        const validLrs = await db
          .select({ id: lrs.id })
          .from(lrs)
          .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        if (validLrs.length !== lrIds.length) {
          return res.status(403).json({ error: 'One or more linked LRs do not belong to this company.' });
        }
      }

      const financialYear =
        (data.financialYear || '').trim() || computeFinancialYearFromDate(data.statementDate);
      const calc = computeOwnerStatementFinancials(data);

      const created = await db.transaction(async (tx) => {
        let statementNumber = (data.statementNumber || '').trim().toUpperCase();
        if (!statementNumber) {
          const existing = await tx
            .select({ id: ownerStatements.id })
            .from(ownerStatements)
            .where(and(eq(ownerStatements.companyId, cid), eq(ownerStatements.financialYear, financialYear)));
          statementNumber = `OWN/${financialYear}/${String(existing.length + 1).padStart(3, '0')}`;
        }

        const [stmt] = await tx
          .insert(ownerStatements)
          .values({
            companyId: cid,
            statementNumber,
            financialYear,
            statementDate: data.statementDate,
            vehicleOwnerId: data.vehicleOwnerId,
            fromDate: data.fromDate,
            uptoDate: data.uptoDate,
            filterVehicleId: data.filterVehicleId ?? null,
            filterFromStation: data.filterFromStation || null,
            filterToStation: data.filterToStation || null,
            totalTrips: calc.totalTrips,
            grossFreight: calc.grossFreight.toFixed(2),
            shortageDeduction: calc.shortageDeduction.toFixed(2),
            advanceDeduction: calc.advanceDeduction.toFixed(2),
            dieselDeduction: calc.dieselDeduction.toFixed(2),
            tdsPercent: calc.tdsPercent.toFixed(2),
            tdsAmount: calc.tdsAmount.toFixed(2),
            serviceCharge: calc.serviceCharge.toFixed(2),
            roundOff: calc.roundOff.toFixed(2),
            netPayableAmount: calc.netPayableAmount.toFixed(2),
            paymentStatus: data.paymentStatus,
            remarks: data.remarks || null,
            createdBy: req.dbUser!.id,
          })
          .returning();

        const insertedTrips =
          calc.normalizedTrips.length > 0
            ? await tx
                .insert(ownerStatementTrips)
                .values(
                  calc.normalizedTrips.map((t) => ({
                    companyId: cid,
                    statementId: stmt.id,
                    lrId: t.lrId ?? null,
                    vehicleId: t.vehicleId ?? null,
                    tripDate: t.tripDate || null,
                    lrNumber: t.lrNumber || null,
                    routeSummary: t.routeSummary || null,
                    grossFreight: t.grossFreight.toFixed(2),
                    shortageDeduction: t.shortageDeduction.toFixed(2),
                    advanceDeduction: t.advanceDeduction.toFixed(2),
                    dieselDeduction: t.dieselDeduction.toFixed(2),
                    remarks: t.remarks || null,
                    sortOrder: t.sortOrder,
                  }))
                )
                .returning()
            : [];

        if (lrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ statementStatus: 'settled', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        }

        const voucherId = await syncOwnerStatementVoucher(tx, {
          companyId: cid,
          statementId: stmt.id,
          statementNumber: stmt.statementNumber,
          statementDate: stmt.statementDate,
          ownerName: owner.ownerName,
          grossFreight: calc.grossFreight,
          shortageDeduction: calc.shortageDeduction,
          advanceDeduction: calc.advanceDeduction,
          dieselDeduction: calc.dieselDeduction,
          tdsAmount: calc.tdsAmount,
          serviceCharge: calc.serviceCharge,
          roundOff: calc.roundOff,
          netPayableAmount: calc.netPayableAmount,
          paymentStatus: stmt.paymentStatus,
          userId: req.dbUser!.id,
        });
        const finalStmt = voucherId
          ? (
              await tx
                .update(ownerStatements)
                .set({ voucherId })
                .where(and(eq(ownerStatements.id, stmt.id), eq(ownerStatements.companyId, cid)))
                .returning()
            )[0] || stmt
          : stmt;

        return { stmt: finalStmt, insertedTrips };
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'owner_statement',
        entityId: created.stmt.id,
        summary: `Saved Owner Statement ${created.stmt.statementNumber} for ${owner.ownerName} (Net Payable ₹${calc.netPayableAmount.toFixed(2)})`,
      });

      res.status(201).json({
        ...created.stmt,
        netPayableAmount: calc.netPayableAmount,
        ownerName: owner.ownerName,
        trips: created.insertedTrips,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to save owner statement');
    }
  }
);

financeExtensionRouter.put(
  '/owner-statements/:id',
  requirePermission('finance.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid statement ID' });
      const data = ownerStatementSchema.parse(req.body);
      if (data.uptoDate < data.fromDate) {
        return res.status(400).json({ error: 'Upto Date cannot be earlier than From Date.' });
      }

      const [existing] = await db
        .select()
        .from(ownerStatements)
        .where(and(eq(ownerStatements.id, id), eq(ownerStatements.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Owner statement not found' });

      const [owner] = await db
        .select()
        .from(vehicleOwners)
        .where(and(eq(vehicleOwners.id, data.vehicleOwnerId), eq(vehicleOwners.companyId, cid)))
        .limit(1);
      if (!owner) return res.status(403).json({ error: 'Selected vehicle owner does not belong to this company.' });

      const lrIds = Array.from(
        new Set(data.trips.map((t) => t.lrId).filter((x): x is number => Boolean(x)))
      );
      if (lrIds.length > 0) {
        const validLrs = await db
          .select({ id: lrs.id })
          .from(lrs)
          .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        if (validLrs.length !== lrIds.length) {
          return res.status(403).json({ error: 'One or more linked LRs do not belong to this company.' });
        }
      }

      const financialYear =
        (data.financialYear || existing.financialYear).trim() ||
        computeFinancialYearFromDate(data.statementDate);
      const statementNumber = (data.statementNumber || existing.statementNumber).trim().toUpperCase();
      const calc = computeOwnerStatementFinancials(data);

      const updated = await db.transaction(async (tx) => {
        const prevTrips = await tx
          .select({ lrId: ownerStatementTrips.lrId })
          .from(ownerStatementTrips)
          .where(and(eq(ownerStatementTrips.statementId, id), eq(ownerStatementTrips.companyId, cid)));
        const oldLrIds = prevTrips.map((t) => t.lrId).filter((x): x is number => Boolean(x));

        const [stmt] = await tx
          .update(ownerStatements)
          .set({
            statementNumber,
            financialYear,
            statementDate: data.statementDate,
            vehicleOwnerId: data.vehicleOwnerId,
            fromDate: data.fromDate,
            uptoDate: data.uptoDate,
            filterVehicleId: data.filterVehicleId ?? null,
            filterFromStation: data.filterFromStation || null,
            filterToStation: data.filterToStation || null,
            totalTrips: calc.totalTrips,
            grossFreight: calc.grossFreight.toFixed(2),
            shortageDeduction: calc.shortageDeduction.toFixed(2),
            advanceDeduction: calc.advanceDeduction.toFixed(2),
            dieselDeduction: calc.dieselDeduction.toFixed(2),
            tdsPercent: calc.tdsPercent.toFixed(2),
            tdsAmount: calc.tdsAmount.toFixed(2),
            serviceCharge: calc.serviceCharge.toFixed(2),
            roundOff: calc.roundOff.toFixed(2),
            netPayableAmount: calc.netPayableAmount.toFixed(2),
            paymentStatus: data.paymentStatus,
            remarks: data.remarks || null,
            updatedAt: new Date(),
          })
          .where(and(eq(ownerStatements.id, id), eq(ownerStatements.companyId, cid)))
          .returning();

        await tx
          .delete(ownerStatementTrips)
          .where(and(eq(ownerStatementTrips.statementId, id), eq(ownerStatementTrips.companyId, cid)));

        const insertedTrips =
          calc.normalizedTrips.length > 0
            ? await tx
                .insert(ownerStatementTrips)
                .values(
                  calc.normalizedTrips.map((t) => ({
                    companyId: cid,
                    statementId: id,
                    lrId: t.lrId ?? null,
                    vehicleId: t.vehicleId ?? null,
                    tripDate: t.tripDate || null,
                    lrNumber: t.lrNumber || null,
                    routeSummary: t.routeSummary || null,
                    grossFreight: t.grossFreight.toFixed(2),
                    shortageDeduction: t.shortageDeduction.toFixed(2),
                    advanceDeduction: t.advanceDeduction.toFixed(2),
                    dieselDeduction: t.dieselDeduction.toFixed(2),
                    remarks: t.remarks || null,
                    sortOrder: t.sortOrder,
                  }))
                )
                .returning()
            : [];

        const removedLrIds = oldLrIds.filter((oid) => !lrIds.includes(oid));
        if (removedLrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ statementStatus: 'unsettled', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, removedLrIds)));
        }
        if (lrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ statementStatus: 'settled', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, lrIds)));
        }

        const voucherId = await syncOwnerStatementVoucher(tx, {
          companyId: cid,
          statementId: stmt.id,
          existingVoucherId: existing.voucherId,
          statementNumber: stmt.statementNumber,
          statementDate: stmt.statementDate,
          ownerName: owner.ownerName,
          grossFreight: calc.grossFreight,
          shortageDeduction: calc.shortageDeduction,
          advanceDeduction: calc.advanceDeduction,
          dieselDeduction: calc.dieselDeduction,
          tdsAmount: calc.tdsAmount,
          serviceCharge: calc.serviceCharge,
          roundOff: calc.roundOff,
          netPayableAmount: calc.netPayableAmount,
          paymentStatus: stmt.paymentStatus,
          userId: req.dbUser!.id,
        });
        const finalStmt =
          voucherId && voucherId !== stmt.voucherId
            ? (
                await tx
                  .update(ownerStatements)
                  .set({ voucherId })
                  .where(and(eq(ownerStatements.id, stmt.id), eq(ownerStatements.companyId, cid)))
                  .returning()
              )[0] || stmt
            : stmt;

        return { stmt: finalStmt, insertedTrips };
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'owner_statement',
        entityId: id,
        summary: `Updated Owner Statement ${updated.stmt.statementNumber} for ${owner.ownerName} (Net Payable ₹${calc.netPayableAmount.toFixed(2)})`,
      });

      res.json({
        ...updated.stmt,
        netPayableAmount: calc.netPayableAmount,
        ownerName: owner.ownerName,
        trips: updated.insertedTrips,
      });
    } catch (error) {
      handleErr(res, error, 'Failed to update owner statement');
    }
  }
);

financeExtensionRouter.delete(
  '/owner-statements/:id',
  requirePermission('finance.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid statement ID' });

      const deleted = await db.transaction(async (tx) => {
        const linkedTrips = await tx
          .select({ lrId: ownerStatementTrips.lrId })
          .from(ownerStatementTrips)
          .where(and(eq(ownerStatementTrips.statementId, id), eq(ownerStatementTrips.companyId, cid)));
        const linkedLrIds = linkedTrips.map((t) => t.lrId).filter((x): x is number => Boolean(x));

        const [del] = await tx
          .delete(ownerStatements)
          .where(and(eq(ownerStatements.id, id), eq(ownerStatements.companyId, cid)))
          .returning();
        if (!del) return null;

        await deleteLinkedVoucher(tx, cid, del.voucherId);

        if (linkedLrIds.length > 0) {
          await tx
            .update(lrs)
            .set({ statementStatus: 'unsettled', updatedAt: new Date() })
            .where(and(eq(lrs.companyId, cid), inArray(lrs.id, linkedLrIds)));
        }
        return del;
      });
      if (!deleted) return res.status(404).json({ error: 'Owner statement not found' });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'owner_statement',
        entityId: id,
        summary: `Deleted Owner Statement ${deleted.statementNumber}`,
      });

      res.json({ deletedId: id });
    } catch (error) {
      handleErr(res, error, 'Failed to delete owner statement');
    }
  }
);
