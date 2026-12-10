import { Router } from 'express';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  customers,
  dieselEntries,
  drivers,
  lrs,
  vehicleExpenses,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { round2 } from '../shared/erp-new-modules.ts';
import {
  TripLinkedDieselItem,
  TripLinkedExpenseItem,
  TripSettlementDetailResponse,
  TripSettlementKpis,
  TripSettlementSummaryRow,
} from '../shared/ops-settlement-types.ts';

export const tripSettlementRouter = Router();

const settleTripSchema = z.object({
  dieselEntryIds: z.array(z.coerce.number().int().positive()).default([]),
  vehicleExpenseIds: z.array(z.coerce.number().int().positive()).default([]),
  tripDriverBhatta: z.coerce.number().min(0, 'Driver bhatta cannot be negative').default(0),
  tripShortageDeduction: z.coerce.number().min(0, 'Shortage deduction cannot be negative').default(0),
  tripSettledDate: z.string().trim().max(20).optional().nullable(),
  tripSettlementStatus: z.enum(['pending', 'settled']).default('settled'),
  tripSettlementNotes: z.string().trim().max(600).optional().nullable(),
});

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

async function buildTripSettlementDetail(
  companyId: number,
  lrId: number,
  includeAllUnlinked = false
): Promise<TripSettlementDetailResponse | null> {
  const [lrRow] = await db
    .select()
    .from(lrs)
    .where(and(eq(lrs.id, lrId), eq(lrs.companyId, companyId)))
    .limit(1);

  if (!lrRow) return null;

  const [vehRows, drvRows, custRows, dieselRows, expenseRows] = await Promise.all([
    db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
    db.select().from(drivers).where(eq(drivers.companyId, companyId)),
    db.select().from(customers).where(eq(customers.companyId, companyId)),
    db
      .select()
      .from(dieselEntries)
      .where(
        and(
          eq(dieselEntries.companyId, companyId),
          includeAllUnlinked
            ? or(eq(dieselEntries.lrId, lrId), isNull(dieselEntries.lrId))
            : or(
                eq(dieselEntries.lrId, lrId),
                and(eq(dieselEntries.vehicleId, lrRow.vehicleId), isNull(dieselEntries.lrId))
              )
        )
      )
      .orderBy(desc(dieselEntries.entryDate), desc(dieselEntries.id)),
    db
      .select()
      .from(vehicleExpenses)
      .where(
        and(
          eq(vehicleExpenses.companyId, companyId),
          includeAllUnlinked
            ? or(eq(vehicleExpenses.lrId, lrId), isNull(vehicleExpenses.lrId))
            : or(
                eq(vehicleExpenses.lrId, lrId),
                and(eq(vehicleExpenses.vehicleId, lrRow.vehicleId), isNull(vehicleExpenses.lrId))
              )
        )
      )
      .orderBy(desc(vehicleExpenses.expenseDate), desc(vehicleExpenses.id)),
  ]);

  const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));
  const drvMap = new Map(drvRows.map((d) => [d.id, d.fullName]));
  const custMap = new Map(custRows.map((c) => [c.id, c.customerName]));

  const mappedDiesel: TripLinkedDieselItem[] = dieselRows.map((d) => ({
    id: d.id,
    entryDate: d.entryDate,
    vehicleId: d.vehicleId,
    vehicleNumber: vehMap.get(d.vehicleId) || `VEH-${d.vehicleId}`,
    lrId: d.lrId ?? null,
    lrNumber: d.lrNumber ?? null,
    pumpName: d.pumpName,
    invoiceNumber: d.invoiceNumber ?? null,
    quantityLitres: num(d.quantityLitres),
    ratePerLitre: num(d.ratePerLitre),
    totalAmount: num(d.totalAmount),
    paymentMode: d.paymentMode,
    remarks: d.remarks ?? null,
    isLinkedToThisLr: d.lrId === lrId,
  }));

  const mappedExpenses: TripLinkedExpenseItem[] = expenseRows.map((e) => ({
    id: e.id,
    expenseDate: e.expenseDate,
    vehicleId: e.vehicleId,
    vehicleNumber: vehMap.get(e.vehicleId) || `VEH-${e.vehicleId}`,
    lrId: e.lrId ?? null,
    lrNumber: e.lrNumber ?? null,
    category: e.category,
    accountName: e.accountName,
    paymentMode: e.paymentMode,
    referenceNumber: e.referenceNumber ?? null,
    amount: num(e.amount),
    remarks: e.remarks ?? null,
    isLinkedToThisLr: e.lrId === lrId,
  }));

  const linkedDiesel = mappedDiesel.filter((d) => d.isLinkedToThisLr);
  const availableDiesel = mappedDiesel.filter((d) => !d.isLinkedToThisLr);
  const linkedExpenses = mappedExpenses.filter((e) => e.isLinkedToThisLr);
  const availableExpenses = mappedExpenses.filter((e) => !e.isLinkedToThisLr);

  const totalFreight = round2(num(lrRow.totalFreight));
  const linkedDieselCost = round2(linkedDiesel.reduce((s, d) => s + d.totalAmount, 0));
  const linkedDieselLitres = round2(linkedDiesel.reduce((s, d) => s + d.quantityLitres, 0));
  const linkedExpenseCost = round2(linkedExpenses.reduce((s, e) => s + e.amount, 0));
  const tripDriverBhatta = round2(num(lrRow.tripDriverBhatta));
  const tripShortageDeduction = round2(num(lrRow.tripShortageDeduction));
  const totalTripCost = round2(
    linkedDieselCost + linkedExpenseCost + tripDriverBhatta + tripShortageDeduction
  );
  const netTripProfit = round2(totalFreight - totalTripCost);
  const profitMarginPct = totalFreight > 0 ? round2((netTripProfit / totalFreight) * 100) : 0;

  const shortageTransporterAmount = round2(num(lrRow.shortageTransporterAmount));
  const shortageDriverAmount = round2(num(lrRow.shortageDriverAmount));
  const shortagePartyAmount = round2(num(lrRow.shortagePartyAmount));
  const suggestedShortageDeduction =
    shortageTransporterAmount > 0
      ? shortageTransporterAmount
      : shortagePartyAmount > 0
        ? shortagePartyAmount
        : 0;

  const summary: TripSettlementSummaryRow = {
    lrId: lrRow.id,
    lrNumber: lrRow.lrNumber,
    lrDate: lrRow.lrDate,
    vehicleId: lrRow.vehicleId,
    vehicleNumber: vehMap.get(lrRow.vehicleId) || `VEH-${lrRow.vehicleId}`,
    driverId: lrRow.driverId,
    driverName: drvMap.get(lrRow.driverId) || `DRV-${lrRow.driverId}`,
    customerId: lrRow.customerId,
    customerName: custMap.get(lrRow.customerId) || `CUST-${lrRow.customerId}`,
    loadingStation: lrRow.loadingStation,
    destinationStation: lrRow.destinationStation,
    productName: lrRow.productName,
    netWeight: num(lrRow.netWeight),
    unloadingNetWeight: lrRow.unloadingNetWeight !== null ? num(lrRow.unloadingNetWeight) : null,
    unloadingStatus: lrRow.unloadingStatus,
    unloadingDate: lrRow.unloadingDate ?? null,
    totalFreight,
    linkedDieselCount: linkedDiesel.length,
    linkedDieselCost,
    linkedDieselLitres,
    linkedExpenseCount: linkedExpenses.length,
    linkedExpenseCost,
    tripDriverBhatta,
    tripShortageDeduction,
    totalTripCost,
    netTripProfit,
    profitMarginPct,
    tripSettlementStatus: lrRow.tripSettlementStatus === 'settled' ? 'settled' : 'pending',
    tripSettledDate: lrRow.tripSettledDate ?? null,
    tripSettlementNotes: lrRow.tripSettlementNotes ?? null,
    ewayBillNumber: lrRow.ewayBillNumber ?? null,
    ewayBillValidUntil: lrRow.ewayBillValidUntil ?? null,
  };

  return {
    summary,
    suggestedShortageDeduction,
    shortageTransporterAmount,
    shortageDriverAmount,
    shortagePartyAmount,
    linkedDiesel,
    availableDiesel,
    linkedExpenses,
    availableExpenses,
  };
}

// GET /api/operations/trip-settlements
tripSettlementRouter.get(
  '/trip-settlements',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const companyId = req.companyId!;
      const [lrRows, vehRows, drvRows, custRows, dieselRows, expenseRows] = await Promise.all([
        db
          .select()
          .from(lrs)
          .where(eq(lrs.companyId, companyId))
          .orderBy(desc(lrs.lrDate), desc(lrs.id)),
        db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
        db.select().from(drivers).where(eq(drivers.companyId, companyId)),
        db.select().from(customers).where(eq(customers.companyId, companyId)),
        db
          .select({
            id: dieselEntries.id,
            lrId: dieselEntries.lrId,
            quantityLitres: dieselEntries.quantityLitres,
            totalAmount: dieselEntries.totalAmount,
          })
          .from(dieselEntries)
          .where(eq(dieselEntries.companyId, companyId)),
        db
          .select({
            id: vehicleExpenses.id,
            lrId: vehicleExpenses.lrId,
            amount: vehicleExpenses.amount,
          })
          .from(vehicleExpenses)
          .where(eq(vehicleExpenses.companyId, companyId)),
      ]);

      const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));
      const drvMap = new Map(drvRows.map((d) => [d.id, d.fullName]));
      const custMap = new Map(custRows.map((c) => [c.id, c.customerName]));

      const dieselByLr = new Map<number, { count: number; cost: number; litres: number }>();
      for (const d of dieselRows) {
        if (!d.lrId) continue;
        const cur = dieselByLr.get(d.lrId) || { count: 0, cost: 0, litres: 0 };
        cur.count += 1;
        cur.cost = round2(cur.cost + num(d.totalAmount));
        cur.litres = round2(cur.litres + num(d.quantityLitres));
        dieselByLr.set(d.lrId, cur);
      }

      const expByLr = new Map<number, { count: number; cost: number }>();
      for (const e of expenseRows) {
        if (!e.lrId) continue;
        const cur = expByLr.get(e.lrId) || { count: 0, cost: 0 };
        cur.count += 1;
        cur.cost = round2(cur.cost + num(e.amount));
        expByLr.set(e.lrId, cur);
      }

      const rows: TripSettlementSummaryRow[] = lrRows.map((lr) => {
        const dAgg = dieselByLr.get(lr.id) || { count: 0, cost: 0, litres: 0 };
        const eAgg = expByLr.get(lr.id) || { count: 0, cost: 0 };
        const totalFreight = round2(num(lr.totalFreight));
        const tripDriverBhatta = round2(num(lr.tripDriverBhatta));
        const tripShortageDeduction = round2(num(lr.tripShortageDeduction));
        const totalTripCost = round2(
          dAgg.cost + eAgg.cost + tripDriverBhatta + tripShortageDeduction
        );
        const netTripProfit = round2(totalFreight - totalTripCost);
        const profitMarginPct = totalFreight > 0 ? round2((netTripProfit / totalFreight) * 100) : 0;

        return {
          lrId: lr.id,
          lrNumber: lr.lrNumber,
          lrDate: lr.lrDate,
          vehicleId: lr.vehicleId,
          vehicleNumber: vehMap.get(lr.vehicleId) || `VEH-${lr.vehicleId}`,
          driverId: lr.driverId,
          driverName: drvMap.get(lr.driverId) || `DRV-${lr.driverId}`,
          customerId: lr.customerId,
          customerName: custMap.get(lr.customerId) || `CUST-${lr.customerId}`,
          loadingStation: lr.loadingStation,
          destinationStation: lr.destinationStation,
          productName: lr.productName,
          netWeight: num(lr.netWeight),
          unloadingNetWeight: lr.unloadingNetWeight !== null ? num(lr.unloadingNetWeight) : null,
          unloadingStatus: lr.unloadingStatus,
          unloadingDate: lr.unloadingDate ?? null,
          totalFreight,
          linkedDieselCount: dAgg.count,
          linkedDieselCost: dAgg.cost,
          linkedDieselLitres: dAgg.litres,
          linkedExpenseCount: eAgg.count,
          linkedExpenseCost: eAgg.cost,
          tripDriverBhatta,
          tripShortageDeduction,
          totalTripCost,
          netTripProfit,
          profitMarginPct,
          tripSettlementStatus: lr.tripSettlementStatus === 'settled' ? 'settled' : 'pending',
          tripSettledDate: lr.tripSettledDate ?? null,
          tripSettlementNotes: lr.tripSettlementNotes ?? null,
          ewayBillNumber: lr.ewayBillNumber ?? null,
          ewayBillValidUntil: lr.ewayBillValidUntil ?? null,
        };
      });

      const totalFreight = round2(rows.reduce((s, r) => s + r.totalFreight, 0));
      const totalDieselCost = round2(rows.reduce((s, r) => s + r.linkedDieselCost, 0));
      const totalExpenseCost = round2(rows.reduce((s, r) => s + r.linkedExpenseCost, 0));
      const totalDriverBhatta = round2(rows.reduce((s, r) => s + r.tripDriverBhatta, 0));
      const totalShortageDeduction = round2(rows.reduce((s, r) => s + r.tripShortageDeduction, 0));
      const totalTripCost = round2(rows.reduce((s, r) => s + r.totalTripCost, 0));
      const totalNetProfit = round2(totalFreight - totalTripCost);

      const kpis: TripSettlementKpis = {
        totalTrips: rows.length,
        pendingCount: rows.filter((r) => r.tripSettlementStatus === 'pending').length,
        settledCount: rows.filter((r) => r.tripSettlementStatus === 'settled').length,
        totalFreight,
        totalDieselCost,
        totalExpenseCost,
        totalDriverBhatta,
        totalShortageDeduction,
        totalTripCost,
        totalNetProfit,
        avgProfitMarginPct: totalFreight > 0 ? round2((totalNetProfit / totalFreight) * 100) : 0,
      };

      res.json({ rows, kpis });
    } catch (error) {
      console.error('[TripSettlement API] List failed:', error);
      res.status(500).json({ error: 'Failed to load trip settlements' });
    }
  }
);

// GET /api/operations/trip-settlements/:lrId
tripSettlementRouter.get(
  '/trip-settlements/:lrId',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const lrId = Number(req.params.lrId);
      if (!Number.isInteger(lrId) || lrId <= 0) {
        return res.status(400).json({ error: 'Invalid LR ID' });
      }
      const includeAllUnlinked = req.query.includeAllUnlinked === '1';
      const detail = await buildTripSettlementDetail(req.companyId!, lrId, includeAllUnlinked);
      if (!detail) return res.status(404).json({ error: 'LR not found' });
      res.json(detail);
    } catch (error) {
      console.error('[TripSettlement API] Detail failed:', error);
      res.status(500).json({ error: 'Failed to load trip settlement details' });
    }
  }
);

// POST /api/operations/trip-settlements/:lrId/settle
tripSettlementRouter.post(
  '/trip-settlements/:lrId/settle',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const lrId = Number(req.params.lrId);
      if (!Number.isInteger(lrId) || lrId <= 0) {
        return res.status(400).json({ error: 'Invalid LR ID' });
      }
      const data = settleTripSchema.parse(req.body);
      const companyId = req.companyId!;

      const uniqueDieselIds = Array.from(new Set(data.dieselEntryIds));
      const uniqueExpenseIds = Array.from(new Set(data.vehicleExpenseIds));

      const txResult = await db.transaction(async (tx) => {
        const [lrRow] = await tx
          .select()
          .from(lrs)
          .where(and(eq(lrs.id, lrId), eq(lrs.companyId, companyId)))
          .limit(1);

        if (!lrRow) {
          return { errorStatus: 404 as const, errorMessage: 'LR not found' };
        }

        // Verify ownership & prevent silent hijacking of entries linked to another LR
        if (uniqueDieselIds.length > 0) {
          const matchedDiesel = await tx
            .select({ id: dieselEntries.id, lrId: dieselEntries.lrId, lrNumber: dieselEntries.lrNumber })
            .from(dieselEntries)
            .where(
              and(
                eq(dieselEntries.companyId, companyId),
                inArray(dieselEntries.id, uniqueDieselIds)
              )
            );
          if (matchedDiesel.length !== uniqueDieselIds.length) {
            return {
              errorStatus: 403 as const,
              errorMessage: 'One or more selected diesel entries do not belong to the active company.',
            };
          }
          const conflict = matchedDiesel.find((d) => d.lrId !== null && d.lrId !== lrId);
          if (conflict) {
            return {
              errorStatus: 409 as const,
              errorMessage: `Diesel entry #${conflict.id} is already linked to LR ${conflict.lrNumber || conflict.lrId}.`,
            };
          }
        }

        if (uniqueExpenseIds.length > 0) {
          const matchedExp = await tx
            .select({ id: vehicleExpenses.id, lrId: vehicleExpenses.lrId, lrNumber: vehicleExpenses.lrNumber })
            .from(vehicleExpenses)
            .where(
              and(
                eq(vehicleExpenses.companyId, companyId),
                inArray(vehicleExpenses.id, uniqueExpenseIds)
              )
            );
          if (matchedExp.length !== uniqueExpenseIds.length) {
            return {
              errorStatus: 403 as const,
              errorMessage: 'One or more selected vehicle expenses do not belong to the active company.',
            };
          }
          const conflict = matchedExp.find((e) => e.lrId !== null && e.lrId !== lrId);
          if (conflict) {
            return {
              errorStatus: 409 as const,
              errorMessage: `Vehicle expense #${conflict.id} is already linked to LR ${conflict.lrNumber || conflict.lrId}.`,
            };
          }
        }

        // Unlink previously linked entries for this LR, then link selected ones
        await tx
          .update(dieselEntries)
          .set({ lrId: null, lrNumber: null })
          .where(and(eq(dieselEntries.companyId, companyId), eq(dieselEntries.lrId, lrId)));

        if (uniqueDieselIds.length > 0) {
          await tx
            .update(dieselEntries)
            .set({ lrId, lrNumber: lrRow.lrNumber })
            .where(
              and(
                eq(dieselEntries.companyId, companyId),
                inArray(dieselEntries.id, uniqueDieselIds)
              )
            );
        }

        await tx
          .update(vehicleExpenses)
          .set({ lrId: null, lrNumber: null })
          .where(and(eq(vehicleExpenses.companyId, companyId), eq(vehicleExpenses.lrId, lrId)));

        if (uniqueExpenseIds.length > 0) {
          await tx
            .update(vehicleExpenses)
            .set({ lrId, lrNumber: lrRow.lrNumber })
            .where(
              and(
                eq(vehicleExpenses.companyId, companyId),
                inArray(vehicleExpenses.id, uniqueExpenseIds)
              )
            );
        }

        const settledDate =
          data.tripSettlementStatus === 'settled'
            ? data.tripSettledDate || new Date().toISOString().slice(0, 10)
            : data.tripSettledDate || null;

        await tx
          .update(lrs)
          .set({
            tripSettlementStatus: data.tripSettlementStatus,
            tripSettledDate: settledDate,
            tripDriverBhatta: round2(data.tripDriverBhatta).toFixed(2),
            tripShortageDeduction: round2(data.tripShortageDeduction).toFixed(2),
            tripSettlementNotes: data.tripSettlementNotes || null,
            tripSettledBy: data.tripSettlementStatus === 'settled' ? req.dbUser!.id : null,
            tripSettledAt: data.tripSettlementStatus === 'settled' ? new Date() : null,
            updatedAt: new Date(),
          })
          .where(and(eq(lrs.id, lrId), eq(lrs.companyId, companyId)));

        return { ok: true as const, lrNumber: lrRow.lrNumber };
      });

      if ('errorStatus' in txResult && typeof txResult.errorStatus === 'number') {
        return res.status(txResult.errorStatus).json({ error: txResult.errorMessage });
      }

      const detail = await buildTripSettlementDetail(companyId, lrId, false);
      if (detail) {
        await logAudit({
          companyId,
          userId: req.dbUser!.id,
          userEmail: req.dbUser!.email,
          action: 'TRIP_SETTLEMENT',
          entityType: 'lr',
          entityId: lrId,
          summary: `Trip settlement (${detail.summary.tripSettlementStatus}) for LR ${txResult.lrNumber}: Freight ₹${detail.summary.totalFreight.toFixed(2)}, Cost ₹${detail.summary.totalTripCost.toFixed(2)}, Net Profit ₹${detail.summary.netTripProfit.toFixed(2)} (${detail.summary.profitMarginPct.toFixed(1)}%)`,
        });
      }

      res.json(detail);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid trip settlement payload' });
      }
      console.error('[TripSettlement API] Settle failed:', error);
      res.status(500).json({ error: 'Failed to save trip settlement' });
    }
  }
);
