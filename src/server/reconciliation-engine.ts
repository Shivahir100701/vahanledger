import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  bpclTransactions,
  dieselEntries,
  drivers,
  fastagTransactions,
  gpsDailyRollups,
  gpsPositions,
  integrationSyncLogs,
  lrs,
  tripAnomalies,
  vehicleExpenses,
  vehicles,
} from '../db/schema.ts';
import {
  syncDieselEntryVoucher,
  syncVehicleExpenseVoucher,
} from './accounting-engine.ts';
import {
  BpclTransactionInput,
  FastagTransactionInput,
  normalizeVehicleReg,
} from './connectors/types.ts';
import { decodePolyline, haversineDistanceKm } from './osm-routing-service.ts';

type DbLike = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

interface MatchEvaluation {
  vehicleId: number | null;
  vehicleReg: string | null;
  driverId: number | null;
  lrId: number | null;
  lrNumber: string | null;
  confidence: number;
  matchStatus: 'auto_matched' | 'manual_queue';
  reason: string;
  candidateLrIds: number[];
  nearestGpsDistanceKm: number | null;
}

const AUTO_MATCH_THRESHOLD = 80;

function parseLrWindow(lr: { lrDate: string; unloadingDate: string | null; unloadingStatus: string }) {
  const startDt = new Date(`${lr.lrDate}T00:00:00+05:30`);
  const startMs = (Number.isNaN(startDt.getTime()) ? Date.now() : startDt.getTime()) - 12 * 3600_000;
  let endMs: number;
  if (lr.unloadingDate) {
    const endDt = new Date(`${lr.unloadingDate}T23:59:59+05:30`);
    endMs = (Number.isNaN(endDt.getTime()) ? startMs + 7 * 86400_000 : endDt.getTime()) + 12 * 3600_000;
  } else {
    // Open / pending trip: allow 10-day transit window from lrDate
    endMs = startMs + 10 * 86400_000;
  }
  return { startMs, endMs };
}

function minDistanceToPolylineOrWaypointsKm(
  lat: number,
  lng: number,
  polyline?: string | null,
  waypoints?: Array<{ lat: number; lng: number }> | null
): number | null {
  const pts: Array<{ lat: number; lng: number }> = [];
  if (polyline && polyline.length > 0) {
    try {
      pts.push(...decodePolyline(polyline));
    } catch {
      // ignore malformed polyline
    }
  }
  if (Array.isArray(waypoints)) {
    for (const w of waypoints) {
      if (Number.isFinite(Number(w.lat)) && Number.isFinite(Number(w.lng))) {
        pts.push({ lat: Number(w.lat), lng: Number(w.lng) });
      }
    }
  }
  if (pts.length === 0) return null;
  let minKm = Infinity;
  for (const pt of pts) {
    const d = haversineDistanceKm(lat, lng, pt.lat, pt.lng);
    if (d < minKm) minKm = d;
  }
  return Number.isFinite(minKm) ? Math.round(minKm * 100) / 100 : null;
}

async function evaluateTransactionMatch(
  tx: DbLike,
  params: {
    companyId: number;
    vehicleRegRaw: string;
    driverNameRaw?: string | null;
    txnTimestamp: Date;
    lat?: number | null;
    lng?: number | null;
  }
): Promise<MatchEvaluation> {
  const normReg = normalizeVehicleReg(params.vehicleRegRaw);
  const companyVehicles = await tx
    .select({
      id: vehicles.id,
      registrationNumber: vehicles.registrationNumber,
    })
    .from(vehicles)
    .where(eq(vehicles.companyId, params.companyId));

  const matchedVehicle = companyVehicles.find(
    (v) => normalizeVehicleReg(v.registrationNumber) === normReg
  );

  if (!matchedVehicle) {
    const recentLrs = await tx
      .select({ id: lrs.id })
      .from(lrs)
      .where(eq(lrs.companyId, params.companyId))
      .orderBy(desc(lrs.lrDate), desc(lrs.id))
      .limit(5);
    return {
      vehicleId: null,
      vehicleReg: null,
      driverId: null,
      lrId: null,
      lrNumber: null,
      confidence: 10,
      matchStatus: 'manual_queue',
      reason: `Vehicle "${params.vehicleRegRaw}" not found in Vehicle Master — queued for manual verification.`,
      candidateLrIds: recentLrs.map((r) => r.id),
      nearestGpsDistanceKm: null,
    };
  }

  // Optional driver name resolution
  let matchedDriverId: number | null = null;
  if (params.driverNameRaw && params.driverNameRaw.trim().length > 1) {
    const companyDrivers = await tx
      .select({ id: drivers.id, fullName: drivers.fullName })
      .from(drivers)
      .where(eq(drivers.companyId, params.companyId));
    const target = params.driverNameRaw.trim().toLowerCase();
    const drv = companyDrivers.find(
      (d) =>
        d.fullName.toLowerCase() === target ||
        d.fullName.toLowerCase().includes(target) ||
        target.includes(d.fullName.toLowerCase())
    );
    if (drv) matchedDriverId = drv.id;
  }

  const vehLrs = await tx
    .select()
    .from(lrs)
    .where(and(eq(lrs.companyId, params.companyId), eq(lrs.vehicleId, matchedVehicle.id)))
    .orderBy(desc(lrs.lrDate), desc(lrs.id))
    .limit(20);

  const txnMs = params.txnTimestamp.getTime();
  const overlapping = vehLrs.filter((lr) => {
    const w = parseLrWindow(lr);
    return txnMs >= w.startMs && txnMs <= w.endMs;
  });

  // Check nearest GPS ping within ±3 hours if coordinates are provided
  let nearestGpsDistanceKm: number | null = null;
  let gpsLinkedLrId: number | null = null;
  if (
    params.lat !== undefined &&
    params.lat !== null &&
    params.lng !== undefined &&
    params.lng !== null
  ) {
    const vehPings = await tx
      .select()
      .from(gpsPositions)
      .where(and(eq(gpsPositions.companyId, params.companyId), eq(gpsPositions.vehicleId, matchedVehicle.id)))
      .orderBy(desc(gpsPositions.recordedAt))
      .limit(200);

    const nearbyTimePings = vehPings.filter(
      (p) => Math.abs(p.recordedAt.getTime() - txnMs) <= 3 * 3600_000
    );
    if (nearbyTimePings.length > 0) {
      let bestDist = Infinity;
      for (const p of nearbyTimePings) {
        const d = haversineDistanceKm(
          params.lat,
          params.lng,
          Number(p.latitude),
          Number(p.longitude)
        );
        if (d < bestDist) {
          bestDist = d;
          gpsLinkedLrId = p.lrId ?? null;
        }
      }
      if (Number.isFinite(bestDist)) {
        nearestGpsDistanceKm = Math.round(bestDist * 100) / 100;
      }
    }
  }

  if (overlapping.length === 0) {
    return {
      vehicleId: matchedVehicle.id,
      vehicleReg: matchedVehicle.registrationNumber,
      driverId: matchedDriverId,
      lrId: null,
      lrNumber: null,
      confidence: 45,
      matchStatus: 'manual_queue',
      reason: `Matched vehicle ${matchedVehicle.registrationNumber}, but no active LR trip window covers ${params.txnTimestamp.toISOString().slice(0, 16)}.`,
      candidateLrIds: vehLrs.slice(0, 5).map((r) => r.id),
      nearestGpsDistanceKm,
    };
  }

  // Pick best overlapping LR (prefer GPS-linked LR or closest lrDate)
  let bestLr = overlapping[0];
  if (overlapping.length > 1) {
    if (gpsLinkedLrId) {
      const gpsHit = overlapping.find((r) => r.id === gpsLinkedLrId);
      if (gpsHit) bestLr = gpsHit;
    } else {
      bestLr = overlapping.reduce((best, curr) => {
        const dBest = Math.abs(new Date(`${best.lrDate}T12:00:00+05:30`).getTime() - txnMs);
        const dCurr = Math.abs(new Date(`${curr.lrDate}T12:00:00+05:30`).getTime() - txnMs);
        return dCurr < dBest ? curr : best;
      });
    }
  }

  let confidence = 45 + 35; // Vehicle match (45) + Trip timestamp window match (35) = 80
  const reasons: string[] = [
    `Vehicle ${matchedVehicle.registrationNumber} matched`,
    `Within LR ${bestLr.lrNumber} trip window`,
  ];

  if (overlapping.length > 1) {
    confidence -= 15;
    reasons.push(`${overlapping.length} overlapping LRs found (-15)`);
  }

  if (nearestGpsDistanceKm !== null) {
    if (nearestGpsDistanceKm <= 25) {
      confidence += 18;
      reasons.push(`GPS proximity verified (${nearestGpsDistanceKm} km away, +18)`);
    } else if (nearestGpsDistanceKm <= 60) {
      confidence += 8;
      reasons.push(`Near GPS corridor (${nearestGpsDistanceKm} km away, +8)`);
    } else {
      confidence -= 25;
      reasons.push(`GPS location mismatch (${nearestGpsDistanceKm} km away, -25)`);
    }
  } else if (
    params.lat !== undefined &&
    params.lat !== null &&
    params.lng !== undefined &&
    params.lng !== null
  ) {
    const routeDist = minDistanceToPolylineOrWaypointsKm(
      params.lat,
      params.lng,
      bestLr.plannedPolyline,
      bestLr.plannedWaypoints as Array<{ lat: number; lng: number }> | null
    );
    if (routeDist !== null && routeDist <= 35) {
      confidence += 10;
      reasons.push(`Near planned route (${routeDist} km, +10)`);
    }
  }

  confidence = Math.max(0, Math.min(100, confidence));
  const autoMatched = confidence >= AUTO_MATCH_THRESHOLD;

  return {
    vehicleId: matchedVehicle.id,
    vehicleReg: matchedVehicle.registrationNumber,
    driverId: matchedDriverId ?? bestLr.driverId ?? null,
    lrId: autoMatched ? bestLr.id : null,
    lrNumber: autoMatched ? bestLr.lrNumber : null,
    confidence,
    matchStatus: autoMatched ? 'auto_matched' : 'manual_queue',
    reason: reasons.join(' · '),
    candidateLrIds: overlapping.map((r) => r.id),
    nearestGpsDistanceKm,
  };
}

// ==================== IDEMPOTENT IMPORT + AUTO-MATCHING ====================

export async function importFastagTransactions(params: {
  companyId: number;
  transactions: FastagTransactionInput[];
  sourceMode: 'MOCK' | 'CSV_IMPORT' | 'LIVE';
  triggerType: 'manual' | 'csv_import' | 'mock_simulation' | 'scheduled_poll';
  fileName?: string;
  userId?: number | null;
}) {
  const startedAt = new Date();
  let importedCount = 0;
  let duplicateCount = 0;
  let autoMatchedCount = 0;
  let queuedCount = 0;
  const importedIds: number[] = [];

  await db.transaction(async (tx) => {
    for (const item of params.transactions) {
      const [existing] = await tx
        .select({ id: fastagTransactions.id })
        .from(fastagTransactions)
        .where(
          and(
            eq(fastagTransactions.companyId, params.companyId),
            eq(fastagTransactions.externalTxnId, item.externalTxnId)
          )
        )
        .limit(1);

      if (existing) {
        duplicateCount++;
        continue;
      }

      const evalRes = await evaluateTransactionMatch(tx, {
        companyId: params.companyId,
        vehicleRegRaw: item.vehicleRegRaw,
        txnTimestamp: item.txnTimestamp,
        lat: item.tollPlazaLat ?? null,
        lng: item.tollPlazaLng ?? null,
      });

      let vehicleExpenseId: number | null = null;
      let voucherId: number | null = null;

      if (evalRes.matchStatus === 'auto_matched' && evalRes.vehicleId) {
        const expenseDate = item.txnTimestamp.toISOString().slice(0, 10);
        const [createdExpense] = await tx
          .insert(vehicleExpenses)
          .values({
            companyId: params.companyId,
            expenseDate,
            vehicleId: evalRes.vehicleId,
            lrId: evalRes.lrId,
            lrNumber: evalRes.lrNumber,
            category: 'Toll & HDFC FASTag',
            amount: item.amount.toFixed(2),
            paymentMode: 'fastag',
            accountName: 'HDFC Corporate FASTag Wallet',
            referenceNumber: item.externalTxnId,
            externalTxnId: item.externalTxnId,
            integrationSource: 'hdfc_fastag',
            reconciliationStatus: 'auto_matched',
            remarks: `Auto-reconciled HDFC FASTag toll at ${item.tollPlazaName}${
              item.laneDirection ? ` (${item.laneDirection})` : ''
            }`,
          })
          .returning();

        vehicleExpenseId = createdExpense.id;
        voucherId = await syncVehicleExpenseVoucher(tx, {
          companyId: params.companyId,
          expenseId: createdExpense.id,
          expenseDate,
          vehicleReg: evalRes.vehicleReg || item.vehicleRegRaw,
          lrNumber: evalRes.lrNumber,
          category: createdExpense.category,
          amount: item.amount,
          paymentMode: 'fastag',
          accountName: 'HDFC Corporate FASTag Wallet',
          referenceNumber: item.externalTxnId,
          userId: params.userId ?? null,
        });
        if (voucherId) {
          await tx
            .update(vehicleExpenses)
            .set({ voucherId })
            .where(eq(vehicleExpenses.id, createdExpense.id));
        }
        autoMatchedCount++;
      } else {
        queuedCount++;
      }

      const [inserted] = await tx
        .insert(fastagTransactions)
        .values({
          companyId: params.companyId,
          vehicleId: evalRes.vehicleId,
          lrId: evalRes.lrId,
          vehicleRegRaw: item.vehicleRegRaw,
          tagId: item.tagId ?? null,
          tollPlazaName: item.tollPlazaName,
          tollPlazaLat:
            item.tollPlazaLat !== undefined && item.tollPlazaLat !== null
              ? item.tollPlazaLat.toFixed(6)
              : null,
          tollPlazaLng:
            item.tollPlazaLng !== undefined && item.tollPlazaLng !== null
              ? item.tollPlazaLng.toFixed(6)
              : null,
          laneDirection: item.laneDirection ?? null,
          txnTimestamp: item.txnTimestamp,
          amount: item.amount.toFixed(2),
          externalTxnId: item.externalTxnId,
          sourceMode: params.sourceMode,
          matchStatus: evalRes.matchStatus,
          matchConfidence: evalRes.confidence,
          matchReason: evalRes.reason,
          candidateLrIds: evalRes.candidateLrIds,
          vehicleExpenseId,
          voucherId,
          rawPayload: item.rawPayload ?? null,
        })
        .returning({ id: fastagTransactions.id });

      importedIds.push(inserted.id);
      importedCount++;
    }
  });

  const [syncLog] = await db
    .insert(integrationSyncLogs)
    .values({
      companyId: params.companyId,
      providerType: 'hdfc_fastag',
      mode: params.sourceMode,
      triggerType: params.triggerType,
      status: 'success',
      fetchedCount: params.transactions.length,
      importedCount,
      duplicateCount,
      autoMatchedCount,
      queuedCount,
      details: { fileName: params.fileName || null },
      triggeredBy: params.userId ?? null,
      startedAt,
      completedAt: new Date(),
    })
    .returning();

  return {
    fetchedCount: params.transactions.length,
    importedCount,
    duplicateCount,
    autoMatchedCount,
    queuedCount,
    importedIds,
    syncLog,
  };
}

export async function importBpclTransactions(params: {
  companyId: number;
  transactions: BpclTransactionInput[];
  sourceMode: 'MOCK' | 'CSV_IMPORT' | 'LIVE';
  triggerType: 'manual' | 'csv_import' | 'mock_simulation' | 'scheduled_poll';
  fileName?: string;
  userId?: number | null;
}) {
  const startedAt = new Date();
  let importedCount = 0;
  let duplicateCount = 0;
  let autoMatchedCount = 0;
  let queuedCount = 0;
  const importedIds: number[] = [];

  await db.transaction(async (tx) => {
    for (const item of params.transactions) {
      const [existing] = await tx
        .select({ id: bpclTransactions.id })
        .from(bpclTransactions)
        .where(
          and(
            eq(bpclTransactions.companyId, params.companyId),
            eq(bpclTransactions.externalTxnId, item.externalTxnId)
          )
        )
        .limit(1);

      if (existing) {
        duplicateCount++;
        continue;
      }

      const evalRes = await evaluateTransactionMatch(tx, {
        companyId: params.companyId,
        vehicleRegRaw: item.vehicleRegRaw,
        driverNameRaw: item.driverNameRaw ?? null,
        txnTimestamp: item.txnTimestamp,
        lat: item.stationLat ?? null,
        lng: item.stationLng ?? null,
      });

      let dieselEntryId: number | null = null;
      let voucherId: number | null = null;

      if (evalRes.matchStatus === 'auto_matched' && evalRes.vehicleId) {
        const entryDate = item.txnTimestamp.toISOString().slice(0, 10);
        const [createdDiesel] = await tx
          .insert(dieselEntries)
          .values({
            companyId: params.companyId,
            entryDate,
            vehicleId: evalRes.vehicleId,
            driverId: evalRes.driverId,
            supplierId: null,
            lrId: evalRes.lrId,
            lrNumber: evalRes.lrNumber,
            pumpName: item.fuelStationName,
            quantityLitres: item.quantityLitres.toFixed(2),
            ratePerLitre: item.ratePerLitre.toFixed(2),
            totalAmount: item.totalAmount.toFixed(2),
            paymentMode: 'card',
            invoiceNumber: item.externalTxnId.toUpperCase(),
            externalTxnId: item.externalTxnId,
            integrationSource: 'bpcl_smartfleet',
            reconciliationStatus: 'auto_matched',
            remarks: `Auto-reconciled BPCL SmartFleet MIS fill${
              item.stationCity ? ` (${item.stationCity})` : ''
            }`,
          })
          .returning();

        dieselEntryId = createdDiesel.id;
        voucherId = await syncDieselEntryVoucher(tx, {
          companyId: params.companyId,
          dieselId: createdDiesel.id,
          entryDate,
          vehicleReg: evalRes.vehicleReg || item.vehicleRegRaw,
          lrNumber: evalRes.lrNumber,
          pumpName: createdDiesel.pumpName,
          quantityLitres: item.quantityLitres,
          totalAmount: item.totalAmount,
          paymentMode: 'card',
          invoiceNumber: createdDiesel.invoiceNumber,
          supplierId: null,
          userId: params.userId ?? null,
        });
        if (voucherId) {
          await tx
            .update(dieselEntries)
            .set({ voucherId })
            .where(eq(dieselEntries.id, createdDiesel.id));
        }
        autoMatchedCount++;
      } else {
        queuedCount++;
      }

      const [inserted] = await tx
        .insert(bpclTransactions)
        .values({
          companyId: params.companyId,
          vehicleId: evalRes.vehicleId,
          driverId: evalRes.driverId,
          lrId: evalRes.lrId,
          vehicleRegRaw: item.vehicleRegRaw,
          driverNameRaw: item.driverNameRaw ?? null,
          cardNumber: item.cardNumber ?? null,
          fuelStationName: item.fuelStationName,
          stationCity: item.stationCity ?? null,
          stationLat:
            item.stationLat !== undefined && item.stationLat !== null
              ? item.stationLat.toFixed(6)
              : null,
          stationLng:
            item.stationLng !== undefined && item.stationLng !== null
              ? item.stationLng.toFixed(6)
              : null,
          txnTimestamp: item.txnTimestamp,
          quantityLitres: item.quantityLitres.toFixed(2),
          ratePerLitre: item.ratePerLitre.toFixed(2),
          totalAmount: item.totalAmount.toFixed(2),
          externalTxnId: item.externalTxnId,
          sourceMode: params.sourceMode,
          matchStatus: evalRes.matchStatus,
          matchConfidence: evalRes.confidence,
          matchReason: evalRes.reason,
          candidateLrIds: evalRes.candidateLrIds,
          dieselEntryId,
          voucherId,
          rawPayload: item.rawPayload ?? null,
        })
        .returning({ id: bpclTransactions.id });

      importedIds.push(inserted.id);
      importedCount++;
    }
  });

  const [syncLog] = await db
    .insert(integrationSyncLogs)
    .values({
      companyId: params.companyId,
      providerType: 'bpcl_smartfleet',
      mode: params.sourceMode,
      triggerType: params.triggerType,
      status: 'success',
      fetchedCount: params.transactions.length,
      importedCount,
      duplicateCount,
      autoMatchedCount,
      queuedCount,
      details: { fileName: params.fileName || null },
      triggeredBy: params.userId ?? null,
      startedAt,
      completedAt: new Date(),
    })
    .returning();

  return {
    fetchedCount: params.transactions.length,
    importedCount,
    duplicateCount,
    autoMatchedCount,
    queuedCount,
    importedIds,
    syncLog,
  };
}

// ==================== MANUAL VERIFICATION QUEUE RESOLUTION ====================

export async function resolveQueuedTransaction(params: {
  companyId: number;
  source: 'fastag' | 'bpcl';
  transactionId: number;
  action: 'confirm' | 'reject';
  vehicleId?: number | null;
  lrId?: number | null;
  note?: string | null;
  userId: number;
}) {
  return await db.transaction(async (tx) => {
    if (params.source === 'fastag') {
      const [txn] = await tx
        .select()
        .from(fastagTransactions)
        .where(
          and(
            eq(fastagTransactions.id, params.transactionId),
            eq(fastagTransactions.companyId, params.companyId)
          )
        )
        .limit(1);
      if (!txn) throw new Error('FASTag transaction not found');

      if (params.action === 'reject') {
        const [updated] = await tx
          .update(fastagTransactions)
          .set({
            matchStatus: 'rejected',
            matchReason: params.note || 'Rejected during manual reconciliation review',
            reviewedBy: params.userId,
            reviewedAt: new Date(),
          })
          .where(eq(fastagTransactions.id, txn.id))
          .returning();
        return updated;
      }

      const resolvedVehicleId = params.vehicleId || txn.vehicleId;
      if (!resolvedVehicleId) {
        throw new Error('Select a Vehicle before confirming this FASTag toll transaction.');
      }

      const [veh] = await tx
        .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(and(eq(vehicles.id, resolvedVehicleId), eq(vehicles.companyId, params.companyId)))
        .limit(1);
      if (!veh) throw new Error('Selected vehicle does not belong to this company.');

      let lrNumber: string | null = null;
      const resolvedLrId = params.lrId ?? txn.lrId ?? null;
      if (resolvedLrId) {
        const [lr] = await tx
          .select({ id: lrs.id, lrNumber: lrs.lrNumber })
          .from(lrs)
          .where(and(eq(lrs.id, resolvedLrId), eq(lrs.companyId, params.companyId)))
          .limit(1);
        if (!lr) throw new Error('Selected LR does not belong to this company.');
        lrNumber = lr.lrNumber;
      }

      let vehicleExpenseId = txn.vehicleExpenseId;
      let voucherId = txn.voucherId;
      if (!vehicleExpenseId) {
        const expenseDate = txn.txnTimestamp.toISOString().slice(0, 10);
        const amount = Number(txn.amount);
        const [exp] = await tx
          .insert(vehicleExpenses)
          .values({
            companyId: params.companyId,
            expenseDate,
            vehicleId: veh.id,
            lrId: resolvedLrId,
            lrNumber,
            category: 'Toll & HDFC FASTag',
            amount: amount.toFixed(2),
            paymentMode: 'fastag',
            accountName: 'HDFC Corporate FASTag Wallet',
            referenceNumber: txn.externalTxnId,
            externalTxnId: txn.externalTxnId,
            integrationSource: 'hdfc_fastag',
            reconciliationStatus: 'verified',
            remarks: params.note || `Manually verified FASTag toll at ${txn.tollPlazaName}`,
          })
          .returning();
        vehicleExpenseId = exp.id;
        voucherId = await syncVehicleExpenseVoucher(tx, {
          companyId: params.companyId,
          expenseId: exp.id,
          expenseDate,
          vehicleReg: veh.registrationNumber,
          lrNumber,
          category: exp.category,
          amount,
          paymentMode: 'fastag',
          accountName: 'HDFC Corporate FASTag Wallet',
          referenceNumber: txn.externalTxnId,
          userId: params.userId,
        });
        if (voucherId) {
          await tx
            .update(vehicleExpenses)
            .set({ voucherId })
            .where(eq(vehicleExpenses.id, exp.id));
        }
      }

      const [updated] = await tx
        .update(fastagTransactions)
        .set({
          vehicleId: veh.id,
          lrId: resolvedLrId,
          matchStatus: 'confirmed',
          matchConfidence: 100,
          matchReason: params.note || `Manually confirmed to ${veh.registrationNumber}${lrNumber ? ` / ${lrNumber}` : ''}`,
          vehicleExpenseId,
          voucherId,
          reviewedBy: params.userId,
          reviewedAt: new Date(),
        })
        .where(eq(fastagTransactions.id, txn.id))
        .returning();
      return updated;
    }

    // BPCL SmartFleet
    const [txn] = await tx
      .select()
      .from(bpclTransactions)
      .where(
        and(
          eq(bpclTransactions.id, params.transactionId),
          eq(bpclTransactions.companyId, params.companyId)
        )
      )
      .limit(1);
    if (!txn) throw new Error('BPCL SmartFleet transaction not found');

    if (params.action === 'reject') {
      const [updated] = await tx
        .update(bpclTransactions)
        .set({
          matchStatus: 'rejected',
          matchReason: params.note || 'Rejected during manual reconciliation review',
          reviewedBy: params.userId,
          reviewedAt: new Date(),
        })
        .where(eq(bpclTransactions.id, txn.id))
        .returning();
      return updated;
    }

    const resolvedVehicleId = params.vehicleId || txn.vehicleId;
    if (!resolvedVehicleId) {
      throw new Error('Select a Vehicle before confirming this BPCL SmartFleet fuel transaction.');
    }

    const [veh] = await tx
      .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
      .from(vehicles)
      .where(and(eq(vehicles.id, resolvedVehicleId), eq(vehicles.companyId, params.companyId)))
      .limit(1);
    if (!veh) throw new Error('Selected vehicle does not belong to this company.');

    let lrNumber: string | null = null;
    let resolvedDriverId = txn.driverId;
    const resolvedLrId = params.lrId ?? txn.lrId ?? null;
    if (resolvedLrId) {
      const [lr] = await tx
        .select({ id: lrs.id, lrNumber: lrs.lrNumber, driverId: lrs.driverId })
        .from(lrs)
        .where(and(eq(lrs.id, resolvedLrId), eq(lrs.companyId, params.companyId)))
        .limit(1);
      if (!lr) throw new Error('Selected LR does not belong to this company.');
      lrNumber = lr.lrNumber;
      if (!resolvedDriverId) resolvedDriverId = lr.driverId;
    }

    let dieselEntryId = txn.dieselEntryId;
    let voucherId = txn.voucherId;
    if (!dieselEntryId) {
      const entryDate = txn.txnTimestamp.toISOString().slice(0, 10);
      const litres = Number(txn.quantityLitres);
      const rate = Number(txn.ratePerLitre);
      const total = Number(txn.totalAmount);
      const [dsl] = await tx
        .insert(dieselEntries)
        .values({
          companyId: params.companyId,
          entryDate,
          vehicleId: veh.id,
          driverId: resolvedDriverId,
          supplierId: null,
          lrId: resolvedLrId,
          lrNumber,
          pumpName: txn.fuelStationName,
          quantityLitres: litres.toFixed(2),
          ratePerLitre: rate.toFixed(2),
          totalAmount: total.toFixed(2),
          paymentMode: 'card',
          invoiceNumber: txn.externalTxnId.toUpperCase(),
          externalTxnId: txn.externalTxnId,
          integrationSource: 'bpcl_smartfleet',
          reconciliationStatus: 'verified',
          remarks: params.note || `Manually verified BPCL SmartFleet fill at ${txn.fuelStationName}`,
        })
        .returning();
      dieselEntryId = dsl.id;
      voucherId = await syncDieselEntryVoucher(tx, {
        companyId: params.companyId,
        dieselId: dsl.id,
        entryDate,
        vehicleReg: veh.registrationNumber,
        lrNumber,
        pumpName: dsl.pumpName,
        quantityLitres: litres,
        totalAmount: total,
        paymentMode: 'card',
        invoiceNumber: dsl.invoiceNumber,
        supplierId: null,
        userId: params.userId,
      });
      if (voucherId) {
        await tx
          .update(dieselEntries)
          .set({ voucherId })
          .where(eq(dieselEntries.id, dsl.id));
      }
    }

    const [updated] = await tx
      .update(bpclTransactions)
      .set({
        vehicleId: veh.id,
        driverId: resolvedDriverId,
        lrId: resolvedLrId,
        matchStatus: 'confirmed',
        matchConfidence: 100,
        matchReason: params.note || `Manually confirmed to ${veh.registrationNumber}${lrNumber ? ` / ${lrNumber}` : ''}`,
        dieselEntryId,
        voucherId,
        reviewedBy: params.userId,
        reviewedAt: new Date(),
      })
      .where(eq(bpclTransactions.id, txn.id))
      .returning();
    return updated;
  });
}

// ==================== TRIP PROFITABILITY & ANOMALY ENGINE ====================

export interface TripProfitabilityRow {
  lrId: number;
  lrNumber: string;
  lrDate: string;
  vehicleId: number;
  vehicleNumber: string;
  route: string;
  unloadingStatus: string;
  billingStatus: string;
  plannedKm: number;
  actualGpsKm: number;
  kmVariance: number;
  kmVariancePct: number | null;
  dieselLitres: number;
  dieselCost: number;
  mileageKmpl: number | null;
  fastagTollCost: number;
  otherExpenses: number;
  driverSalaryCost: number;
  totalOperatingCost: number;
  costPerKm: number | null;
  freightRevenue: number;
  netTripProfit: number;
  waitingMinutes: number;
  anomalyCount: number;
}

export async function runReconciliationAndAnomalyDetection(
  companyId: number,
  options?: { persistAnomalies?: boolean; lrId?: number }
) {
  const persist = options?.persistAnomalies !== false;
  const [
    companyLrs,
    companyVehicles,
    companyDrivers,
    companyDiesel,
    companyExpenses,
    companyGps,
    companyRollups,
    companyFastag,
    companyBpcl,
  ] = await Promise.all([
    db
      .select()
      .from(lrs)
      .where(
        options?.lrId
          ? and(eq(lrs.companyId, companyId), eq(lrs.id, options.lrId))
          : eq(lrs.companyId, companyId)
      )
      .orderBy(desc(lrs.lrDate), desc(lrs.id)),
    db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
    db.select().from(drivers).where(eq(drivers.companyId, companyId)),
    db.select().from(dieselEntries).where(eq(dieselEntries.companyId, companyId)),
    db.select().from(vehicleExpenses).where(eq(vehicleExpenses.companyId, companyId)),
    db.select().from(gpsPositions).where(eq(gpsPositions.companyId, companyId)),
    db.select().from(gpsDailyRollups).where(eq(gpsDailyRollups.companyId, companyId)),
    db.select().from(fastagTransactions).where(eq(fastagTransactions.companyId, companyId)),
    db.select().from(bpclTransactions).where(eq(bpclTransactions.companyId, companyId)),
  ]);

  const vehMap = new Map(companyVehicles.map((v) => [v.id, v]));
  const drvMap = new Map(companyDrivers.map((d) => [d.id, d]));

  const detectedAnomalies: Array<{
    lrId: number | null;
    vehicleId: number | null;
    anomalyKey: string;
    anomalyType:
      | 'route_deviation'
      | 'excess_km'
      | 'duplicate_entry'
      | 'toll_gps_mismatch'
      | 'fuel_exceeds_tank'
      | 'abnormal_mileage_drop';
    severity: 'low' | 'medium' | 'high' | 'critical';
    title: string;
    description: string;
    expectedValue: string;
    actualValue: string;
    variancePct: number | null;
    meta: Record<string, unknown>;
  }> = [];

  const tripRows: TripProfitabilityRow[] = [];

  for (const lr of companyLrs) {
    const veh = vehMap.get(lr.vehicleId);
    const drv = drvMap.get(lr.driverId);
    const vehReg = veh?.registrationNumber || `VEH-${lr.vehicleId}`;

    const plannedKm = Number(lr.plannedKm || 0);
    const actualGpsKm = Number(lr.actualGpsKm || 0);
    const effectiveKm = actualGpsKm > 0 ? actualGpsKm : plannedKm;

    const lrDiesel = companyDiesel.filter((d) => d.lrId === lr.id);
    const dieselLitres = lrDiesel.reduce((s, d) => s + Number(d.quantityLitres || 0), 0);
    const dieselCost = lrDiesel.reduce((s, d) => s + Number(d.totalAmount || 0), 0);

    const lrExpenses = companyExpenses.filter((e) => e.lrId === lr.id);
    const fastagTollCost = lrExpenses
      .filter((e) => e.paymentMode === 'fastag' || /toll|fastag/i.test(e.category))
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const otherExpenses = lrExpenses
      .filter((e) => !(e.paymentMode === 'fastag' || /toll|fastag/i.test(e.category)))
      .reduce((s, e) => s + Number(e.amount || 0), 0);

    const driverSalaryCost =
      drv && drv.salaryType === 'per_trip' ? Number(drv.salaryRate || 0) : 0;

    const lrPings = companyGps.filter((p) => p.lrId === lr.id);
    const waitingMinutes = lrPings.reduce((s, p) => s + (p.waitingMinutes || 0), 0);

    const totalOperatingCost =
      Math.round((dieselCost + fastagTollCost + otherExpenses + driverSalaryCost) * 100) / 100;
    const freightRevenue = Number(lr.totalFreight || 0);
    const netTripProfit = Math.round((freightRevenue - totalOperatingCost) * 100) / 100;
    const mileageKmpl =
      dieselLitres > 0 && effectiveKm > 0
        ? Math.round((effectiveKm / dieselLitres) * 100) / 100
        : null;
    const costPerKm =
      effectiveKm > 0 ? Math.round((totalOperatingCost / effectiveKm) * 100) / 100 : null;
    const kmVariance =
      plannedKm > 0 && actualGpsKm > 0
        ? Math.round((actualGpsKm - plannedKm) * 100) / 100
        : 0;
    const kmVariancePct =
      plannedKm > 0 && actualGpsKm > 0
        ? Math.round(((actualGpsKm - plannedKm) / plannedKm) * 10000) / 100
        : null;

    let tripAnomalyCount = 0;

    // 1. Excess KM anomaly (>15% above planned)
    if (plannedKm > 0 && actualGpsKm > plannedKm * 1.15) {
      const pct = Math.round(((actualGpsKm - plannedKm) / plannedKm) * 10000) / 100;
      tripAnomalyCount++;
      detectedAnomalies.push({
        lrId: lr.id,
        vehicleId: lr.vehicleId,
        anomalyKey: `excess_km::lr:${lr.id}`,
        anomalyType: 'excess_km',
        severity: pct > 25 ? 'high' : 'medium',
        title: `Excess GPS Distance on ${lr.lrNumber}`,
        description: `${vehReg} logged ${actualGpsKm.toFixed(1)} km via GPS vs planned ${plannedKm.toFixed(1)} km (+${pct.toFixed(1)}%).`,
        expectedValue: `${plannedKm.toFixed(1)} km`,
        actualValue: `${actualGpsKm.toFixed(1)} km`,
        variancePct: pct,
        meta: { lrNumber: lr.lrNumber, vehicleReg: vehReg },
      });
    }

    // 2. Route deviation anomaly (>25 km off planned polyline/waypoints)
    if (lrPings.length > 0 && (lr.plannedPolyline || lr.plannedWaypoints)) {
      let maxDevKm = 0;
      let worstPing: (typeof lrPings)[number] | null = null;
      for (const p of lrPings) {
        const dist = minDistanceToPolylineOrWaypointsKm(
          Number(p.latitude),
          Number(p.longitude),
          lr.plannedPolyline,
          lr.plannedWaypoints as Array<{ lat: number; lng: number }> | null
        );
        if (dist !== null && dist > maxDevKm) {
          maxDevKm = dist;
          worstPing = p;
        }
      }
      if (maxDevKm > 25 && worstPing) {
        tripAnomalyCount++;
        detectedAnomalies.push({
          lrId: lr.id,
          vehicleId: lr.vehicleId,
          anomalyKey: `route_deviation::lr:${lr.id}`,
          anomalyType: 'route_deviation',
          severity: maxDevKm > 40 ? 'high' : 'medium',
          title: `Route Deviation Detected on ${lr.lrNumber}`,
          description: `${vehReg} deviated ${maxDevKm.toFixed(1)} km off the planned route corridor at ${worstPing.recordedAt.toISOString().slice(0, 16)}.`,
          expectedValue: '<= 25 km corridor',
          actualValue: `${maxDevKm.toFixed(1)} km off-route`,
          variancePct: null,
          meta: {
            lrNumber: lr.lrNumber,
            lat: Number(worstPing.latitude),
            lng: Number(worstPing.longitude),
          },
        });
      }
    }

    // 3. Abnormal mileage drop (>25% below vehicle benchmark)
    const baselineKmpl = Number(veh?.loadedMileageKmpl || 3.5);
    if (mileageKmpl !== null && mileageKmpl < baselineKmpl * 0.75) {
      const dropPct = Math.round(((baselineKmpl - mileageKmpl) / baselineKmpl) * 10000) / 100;
      tripAnomalyCount++;
      detectedAnomalies.push({
        lrId: lr.id,
        vehicleId: lr.vehicleId,
        anomalyKey: `abnormal_mileage_drop::lr:${lr.id}`,
        anomalyType: 'abnormal_mileage_drop',
        severity: dropPct > 40 ? 'high' : 'medium',
        title: `Abnormal Mileage Drop on ${lr.lrNumber}`,
        description: `${vehReg} achieved ${mileageKmpl.toFixed(2)} km/L vs expected ${baselineKmpl.toFixed(2)} km/L (-${dropPct.toFixed(1)}%).`,
        expectedValue: `${baselineKmpl.toFixed(2)} km/L`,
        actualValue: `${mileageKmpl.toFixed(2)} km/L`,
        variancePct: -dropPct,
        meta: { lrNumber: lr.lrNumber, dieselLitres, effectiveKm },
      });
    }

    // 4. Fuel purchase exceeds tank capacity
    const tankCap = Number(veh?.tankCapacityLitres || 450);
    for (const d of lrDiesel) {
      const qty = Number(d.quantityLitres || 0);
      if (qty > tankCap) {
        const overPct = Math.round(((qty - tankCap) / tankCap) * 10000) / 100;
        tripAnomalyCount++;
        detectedAnomalies.push({
          lrId: lr.id,
          vehicleId: lr.vehicleId,
          anomalyKey: `fuel_exceeds_tank::diesel:${d.id}`,
          anomalyType: 'fuel_exceeds_tank',
          severity: qty > tankCap * 1.2 ? 'critical' : 'high',
          title: `Fuel Fill Exceeds Tank Capacity (${vehReg})`,
          description: `Single fill of ${qty.toFixed(1)} L at ${d.pumpName} exceeds ${vehReg} tank capacity of ${tankCap.toFixed(0)} L.`,
          expectedValue: `<= ${tankCap.toFixed(0)} L`,
          actualValue: `${qty.toFixed(1)} L`,
          variancePct: overPct,
          meta: { dieselEntryId: d.id, invoiceNumber: d.invoiceNumber, lrNumber: lr.lrNumber },
        });
      }
    }

    tripRows.push({
      lrId: lr.id,
      lrNumber: lr.lrNumber,
      lrDate: lr.lrDate,
      vehicleId: lr.vehicleId,
      vehicleNumber: vehReg,
      route: `${lr.loadingStation} -> ${lr.destinationStation}`,
      unloadingStatus: lr.unloadingStatus,
      billingStatus: lr.billingStatus,
      plannedKm,
      actualGpsKm,
      kmVariance,
      kmVariancePct,
      dieselLitres: Math.round(dieselLitres * 100) / 100,
      dieselCost: Math.round(dieselCost * 100) / 100,
      mileageKmpl,
      fastagTollCost: Math.round(fastagTollCost * 100) / 100,
      otherExpenses: Math.round(otherExpenses * 100) / 100,
      driverSalaryCost: Math.round(driverSalaryCost * 100) / 100,
      totalOperatingCost,
      costPerKm,
      freightRevenue,
      netTripProfit,
      waitingMinutes,
      anomalyCount: tripAnomalyCount,
    });
  }

  // 5. Fuel exceeds tank capacity for unlinked BPCL / diesel fills too
  for (const d of companyDiesel) {
    if (d.lrId) continue;
    const veh = vehMap.get(d.vehicleId);
    const tankCap = Number(veh?.tankCapacityLitres || 450);
    const qty = Number(d.quantityLitres || 0);
    if (qty > tankCap) {
      const overPct = Math.round(((qty - tankCap) / tankCap) * 10000) / 100;
      detectedAnomalies.push({
        lrId: null,
        vehicleId: d.vehicleId,
        anomalyKey: `fuel_exceeds_tank::diesel:${d.id}`,
        anomalyType: 'fuel_exceeds_tank',
        severity: qty > tankCap * 1.2 ? 'critical' : 'high',
        title: `Fuel Fill Exceeds Tank Capacity (${veh?.registrationNumber || d.vehicleId})`,
        description: `Single fill of ${qty.toFixed(1)} L at ${d.pumpName} exceeds tank capacity of ${tankCap.toFixed(0)} L.`,
        expectedValue: `<= ${tankCap.toFixed(0)} L`,
        actualValue: `${qty.toFixed(1)} L`,
        variancePct: overPct,
        meta: { dieselEntryId: d.id, invoiceNumber: d.invoiceNumber },
      });
    }
  }

  // 6. Toll plaza GPS location mismatch (>40 km from vehicle GPS within ±2 hours)
  for (const ft of companyFastag) {
    if (!ft.vehicleId || !ft.tollPlazaLat || !ft.tollPlazaLng) continue;
    const ftTime = ft.txnTimestamp.getTime();
    const nearbyPings = companyGps.filter(
      (p) => p.vehicleId === ft.vehicleId && Math.abs(p.recordedAt.getTime() - ftTime) <= 2 * 3600_000
    );
    if (nearbyPings.length === 0) continue;
    let minKm = Infinity;
    for (const p of nearbyPings) {
      const d = haversineDistanceKm(
        Number(ft.tollPlazaLat),
        Number(ft.tollPlazaLng),
        Number(p.latitude),
        Number(p.longitude)
      );
      if (d < minKm) minKm = d;
    }
    if (Number.isFinite(minKm) && minKm > 40) {
      detectedAnomalies.push({
        lrId: ft.lrId,
        vehicleId: ft.vehicleId,
        anomalyKey: `toll_gps_mismatch::fastag:${ft.id}`,
        anomalyType: 'toll_gps_mismatch',
        severity: 'high',
        title: `Toll Plaza vs GPS Mismatch (${ft.vehicleRegRaw})`,
        description: `FASTag debit ₹${ft.amount} at ${ft.tollPlazaName} occurred ${minKm.toFixed(1)} km away from vehicle's nearest GPS position within ±2h.`,
        expectedValue: '<= 40 km from GPS',
        actualValue: `${minKm.toFixed(1)} km away`,
        variancePct: null,
        meta: { fastagId: ft.id, externalTxnId: ft.externalTxnId, tollPlazaName: ft.tollPlazaName },
      });
    }
  }

  // 7. Potential duplicate toll / fuel entries (same vehicle + same amount within 30 min across distinct txn IDs)
  const sortedFastag = [...companyFastag].sort(
    (a, b) => a.txnTimestamp.getTime() - b.txnTimestamp.getTime()
  );
  for (let i = 1; i < sortedFastag.length; i++) {
    const prev = sortedFastag[i - 1];
    const curr = sortedFastag[i];
    if (
      prev.vehicleRegRaw === curr.vehicleRegRaw &&
      prev.tollPlazaName.toLowerCase() === curr.tollPlazaName.toLowerCase() &&
      Number(prev.amount) === Number(curr.amount) &&
      Math.abs(curr.txnTimestamp.getTime() - prev.txnTimestamp.getTime()) <= 30 * 60_000
    ) {
      detectedAnomalies.push({
        lrId: curr.lrId,
        vehicleId: curr.vehicleId,
        anomalyKey: `duplicate_entry::fastag:${prev.id}:${curr.id}`,
        anomalyType: 'duplicate_entry',
        severity: 'high',
        title: `Possible Duplicate FASTag Charge (${curr.vehicleRegRaw})`,
        description: `Two ₹${curr.amount} charges at ${curr.tollPlazaName} within 30 min (${prev.externalTxnId} & ${curr.externalTxnId}).`,
        expectedValue: 'Single plaza pass',
        actualValue: '2 charges within 30m',
        variancePct: 100,
        meta: { firstTxn: prev.externalTxnId, secondTxn: curr.externalTxnId },
      });
    }
  }

  const sortedBpcl = [...companyBpcl].sort(
    (a, b) => a.txnTimestamp.getTime() - b.txnTimestamp.getTime()
  );
  for (let i = 1; i < sortedBpcl.length; i++) {
    const prev = sortedBpcl[i - 1];
    const curr = sortedBpcl[i];
    if (
      prev.vehicleRegRaw === curr.vehicleRegRaw &&
      Number(prev.quantityLitres) === Number(curr.quantityLitres) &&
      Number(prev.totalAmount) === Number(curr.totalAmount) &&
      Math.abs(curr.txnTimestamp.getTime() - prev.txnTimestamp.getTime()) <= 30 * 60_000
    ) {
      detectedAnomalies.push({
        lrId: curr.lrId,
        vehicleId: curr.vehicleId,
        anomalyKey: `duplicate_entry::bpcl:${prev.id}:${curr.id}`,
        anomalyType: 'duplicate_entry',
        severity: 'high',
        title: `Possible Duplicate BPCL Fuel Slip (${curr.vehicleRegRaw})`,
        description: `Two identical ${curr.quantityLitres}L / ₹${curr.totalAmount} fills within 30 min (${prev.externalTxnId} & ${curr.externalTxnId}).`,
        expectedValue: 'Single fuel fill',
        actualValue: '2 fills within 30m',
        variancePct: 100,
        meta: { firstTxn: prev.externalTxnId, secondTxn: curr.externalTxnId },
      });
    }
  }

  // Persist anomalies idempotently without reopening resolved/false_positive alerts
  if (persist && detectedAnomalies.length > 0) {
    for (const a of detectedAnomalies) {
      await db
        .insert(tripAnomalies)
        .values({
          companyId,
          lrId: a.lrId,
          vehicleId: a.vehicleId,
          anomalyKey: a.anomalyKey,
          anomalyType: a.anomalyType,
          severity: a.severity,
          title: a.title,
          description: a.description,
          expectedValue: a.expectedValue,
          actualValue: a.actualValue,
          variancePct: a.variancePct !== null ? a.variancePct.toFixed(2) : null,
          status: 'open',
          meta: a.meta,
        })
        .onConflictDoNothing();
    }
  }

  // Per-vehicle profitability rollup
  const vehicleRollups = companyVehicles.map((v) => {
    const vTrips = tripRows.filter((t) => t.vehicleId === v.id);
    const vGpsRollups = companyRollups.filter((r) => r.vehicleId === v.id);
    const plannedKm = vTrips.reduce((s, t) => s + t.plannedKm, 0);
    const actualGpsKm = Math.max(
      vTrips.reduce((s, t) => s + t.actualGpsKm, 0),
      vGpsRollups.reduce((s, r) => s + Number(r.totalKm || 0), 0)
    );
    const dieselLitres = companyDiesel
      .filter((d) => d.vehicleId === v.id)
      .reduce((s, d) => s + Number(d.quantityLitres || 0), 0);
    const dieselCost = companyDiesel
      .filter((d) => d.vehicleId === v.id)
      .reduce((s, d) => s + Number(d.totalAmount || 0), 0);
    const vExp = companyExpenses.filter((e) => e.vehicleId === v.id);
    const fastagTollCost = vExp
      .filter((e) => e.paymentMode === 'fastag' || /toll|fastag/i.test(e.category))
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const otherExpenses = vExp
      .filter((e) => !(e.paymentMode === 'fastag' || /toll|fastag/i.test(e.category)))
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const freightRevenue = vTrips.reduce((s, t) => s + t.freightRevenue, 0);
    const totalOperatingCost = dieselCost + fastagTollCost + otherExpenses;
    const effectiveKm = actualGpsKm > 0 ? actualGpsKm : plannedKm;
    return {
      vehicleId: v.id,
      registrationNumber: v.registrationNumber,
      vehicleType: v.vehicleType,
      status: v.status,
      tripCount: vTrips.length,
      plannedKm: Math.round(plannedKm * 100) / 100,
      actualGpsKm: Math.round(actualGpsKm * 100) / 100,
      dieselLitres: Math.round(dieselLitres * 100) / 100,
      dieselCost: Math.round(dieselCost * 100) / 100,
      mileageKmpl:
        dieselLitres > 0 && effectiveKm > 0
          ? Math.round((effectiveKm / dieselLitres) * 100) / 100
          : null,
      fastagTollCost: Math.round(fastagTollCost * 100) / 100,
      otherExpenses: Math.round(otherExpenses * 100) / 100,
      totalOperatingCost: Math.round(totalOperatingCost * 100) / 100,
      costPerKm:
        effectiveKm > 0 ? Math.round((totalOperatingCost / effectiveKm) * 100) / 100 : null,
      freightRevenue: Math.round(freightRevenue * 100) / 100,
      netProfit: Math.round((freightRevenue - totalOperatingCost) * 100) / 100,
    };
  });

  const persistedAnomalies = await db
    .select()
    .from(tripAnomalies)
    .where(eq(tripAnomalies.companyId, companyId))
    .orderBy(desc(tripAnomalies.createdAt));

  return {
    tripProfitability: tripRows,
    vehicleRollups,
    detectedCount: detectedAnomalies.length,
    anomalies: persistedAnomalies,
  };
}
