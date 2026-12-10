import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  bpclTransactions,
  fastagTransactions,
  lrs,
  tripAnomalies,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  resolveQueuedTransaction,
  runReconciliationAndAnomalyDetection,
} from './reconciliation-engine.ts';

export const reconciliationRouter = Router();

reconciliationRouter.get('/overview', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const [analysis, fastagQueue, bpclQueue, companyLrs, companyVehicles] = await Promise.all([
      runReconciliationAndAnomalyDetection(cid, { persistAnomalies: false }),
      db
        .select()
        .from(fastagTransactions)
        .where(
          and(
            eq(fastagTransactions.companyId, cid),
            eq(fastagTransactions.matchStatus, 'manual_queue')
          )
        )
        .orderBy(desc(fastagTransactions.txnTimestamp))
        .limit(100),
      db
        .select()
        .from(bpclTransactions)
        .where(
          and(
            eq(bpclTransactions.companyId, cid),
            eq(bpclTransactions.matchStatus, 'manual_queue')
          )
        )
        .orderBy(desc(bpclTransactions.txnTimestamp))
        .limit(100),
      db
        .select({
          id: lrs.id,
          lrNumber: lrs.lrNumber,
          lrDate: lrs.lrDate,
          vehicleId: lrs.vehicleId,
          loadingStation: lrs.loadingStation,
          destinationStation: lrs.destinationStation,
        })
        .from(lrs)
        .where(eq(lrs.companyId, cid))
        .orderBy(desc(lrs.lrDate), desc(lrs.id))
        .limit(100),
      db
        .select({
          id: vehicles.id,
          registrationNumber: vehicles.registrationNumber,
        })
        .from(vehicles)
        .where(eq(vehicles.companyId, cid)),
    ]);

    res.json({
      tripProfitability: analysis.tripProfitability,
      vehicleRollups: analysis.vehicleRollups,
      anomalies: analysis.anomalies,
      manualQueue: {
        fastag: fastagQueue,
        bpcl: bpclQueue,
        totalCount: fastagQueue.length + bpclQueue.length,
      },
      referenceLrs: companyLrs,
      referenceVehicles: companyVehicles,
    });
  } catch (error) {
    console.error('[Reconciliation API] Overview failed:', error);
    res.status(500).json({ error: 'Failed to load trip reconciliation dashboard' });
  }
});

reconciliationRouter.post('/run', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      lrId: z.coerce.number().int().positive().optional(),
    });
    const data = schema.parse(req.body || {});
    const result = await runReconciliationAndAnomalyDetection(req.companyId!, {
      persistAnomalies: true,
      lrId: data.lrId,
    });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'RECONCILE',
      entityType: 'trip_reconciliation',
      summary: `Executed trip reconciliation & anomaly scan (${result.tripProfitability.length} trips analyzed, ${result.detectedCount} anomalies evaluated)`,
    });

    res.json(result);
  } catch (error) {
    console.error('[Reconciliation API] Run failed:', error);
    res.status(500).json({ error: 'Failed to run trip reconciliation analysis' });
  }
});

reconciliationRouter.post(
  '/queue/:source/:id/resolve',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const source = req.params.source === 'fastag' ? 'fastag' : req.params.source === 'bpcl' ? 'bpcl' : null;
      if (!source) return res.status(400).json({ error: 'Invalid queue source (use fastag or bpcl)' });
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid transaction ID' });

      const schema = z.object({
        action: z.enum(['confirm', 'reject']),
        vehicleId: z.coerce.number().int().positive().optional().nullable(),
        lrId: z.coerce.number().int().positive().optional().nullable(),
        note: z.string().trim().max(300).optional().nullable(),
      });
      const data = schema.parse(req.body);

      const resolved = await resolveQueuedTransaction({
        companyId: req.companyId!,
        source,
        transactionId: id,
        action: data.action,
        vehicleId: data.vehicleId ?? null,
        lrId: data.lrId ?? null,
        note: data.note ?? null,
        userId: req.dbUser!.id,
      });

      await logAudit({
        companyId: req.companyId!,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'RECONCILE',
        entityType: `${source}_manual_queue`,
        entityId: id,
        summary: `${data.action.toUpperCase()} queued ${source.toUpperCase()} transaction #${id}${
          data.lrId ? ` -> LR #${data.lrId}` : ''
        }`,
      });

      res.json(resolved);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message });
      }
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to resolve queued transaction',
      });
    }
  }
);

reconciliationRouter.patch(
  '/anomalies/:id',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid anomaly ID' });
      const schema = z.object({
        status: z.enum(['open', 'acknowledged', 'resolved', 'false_positive']),
        resolvedNote: z.string().trim().max(400).optional().nullable(),
      });
      const data = schema.parse(req.body);

      const [updated] = await db
        .update(tripAnomalies)
        .set({
          status: data.status,
          resolvedNote: data.resolvedNote ?? null,
          resolvedBy: data.status === 'open' ? null : req.dbUser!.id,
          resolvedAt: data.status === 'open' ? null : new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(tripAnomalies.id, id), eq(tripAnomalies.companyId, req.companyId!)))
        .returning();

      if (!updated) return res.status(404).json({ error: 'Anomaly flag not found' });

      await logAudit({
        companyId: req.companyId!,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'trip_anomaly',
        entityId: id,
        summary: `Marked anomaly "${updated.title}" as ${data.status}`,
      });

      res.json(updated);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message });
      }
      res.status(500).json({ error: 'Failed to update anomaly status' });
    }
  }
);
