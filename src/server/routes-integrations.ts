import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  bpclTransactions,
  fastagTransactions,
  gpsDailyRollups,
  gpsPositions,
  integrationConfigs,
  integrationSyncLogs,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  getGpsEnvReadiness,
  getLatestVehicleGpsSnapshot,
  runCompanyGpsSync,
} from './connectors/gps-connector.ts';
import {
  getHdfcFastagEnvReadiness,
  HDFC_FASTAG_SAMPLE_CSV,
  MockHdfcFastagAdapter,
  parseHdfcFastagStatement,
} from './connectors/hdfc-fastag-connector.ts';
import {
  BPCL_SMARTFLEET_SAMPLE_CSV,
  getBpclSmartFleetEnvReadiness,
  MockBpclSmartFleetAdapter,
  parseBpclSmartFleetStatement,
} from './connectors/bpcl-smartfleet-connector.ts';
import {
  importBpclTransactions,
  importFastagTransactions,
  runReconciliationAndAnomalyDetection,
} from './reconciliation-engine.ts';

export const integrationsRouter = Router();

// Overview of all 3 connectors (never returns encryptedCredentials!)
integrationsRouter.get('/overview', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const [configs, syncLogs, gpsSnapshot, dailyRollups, fastagRows, bpclRows] = await Promise.all([
      db
        .select({
          id: integrationConfigs.id,
          providerType: integrationConfigs.providerType,
          providerLabel: integrationConfigs.providerLabel,
          mode: integrationConfigs.mode,
          enabled: integrationConfigs.enabled,
          pollingIntervalSec: integrationConfigs.pollingIntervalSec,
          lastSyncedAt: integrationConfigs.lastSyncedAt,
          configMeta: integrationConfigs.configMeta,
          updatedAt: integrationConfigs.updatedAt,
        })
        .from(integrationConfigs)
        .where(eq(integrationConfigs.companyId, cid)),
      db
        .select()
        .from(integrationSyncLogs)
        .where(eq(integrationSyncLogs.companyId, cid))
        .orderBy(desc(integrationSyncLogs.startedAt))
        .limit(40),
      getLatestVehicleGpsSnapshot(cid),
      db
        .select()
        .from(gpsDailyRollups)
        .where(eq(gpsDailyRollups.companyId, cid))
        .orderBy(desc(gpsDailyRollups.rollupDate))
        .limit(60),
      db
        .select()
        .from(fastagTransactions)
        .where(eq(fastagTransactions.companyId, cid))
        .orderBy(desc(fastagTransactions.txnTimestamp))
        .limit(100),
      db
        .select()
        .from(bpclTransactions)
        .where(eq(bpclTransactions.companyId, cid))
        .orderBy(desc(bpclTransactions.txnTimestamp))
        .limit(100),
    ]);

    res.json({
      configs,
      envReadiness: {
        gps: getGpsEnvReadiness(),
        hdfc_fastag: getHdfcFastagEnvReadiness(),
        bpcl_smartfleet: getBpclSmartFleetEnvReadiness(),
      },
      syncLogs,
      gpsSnapshot,
      dailyRollups,
      fastagTransactions: fastagRows,
      bpclTransactions: bpclRows,
    });
  } catch (error) {
    console.error('[Integrations API] Overview failed:', error);
    res.status(500).json({ error: 'Failed to load integrations overview' });
  }
});

// Update connector mode/polling config (Company Owner / Admin)
integrationsRouter.put(
  '/config/:providerType',
  requirePermission('company.manage'),
  async (req: AuthRequest, res) => {
    try {
      const providerType = String(req.params.providerType || '');
      if (!['gps', 'hdfc_fastag', 'bpcl_smartfleet'].includes(providerType)) {
        return res.status(400).json({ error: 'Invalid providerType' });
      }
      const schema = z.object({
        providerLabel: z.string().trim().min(2).max(120).optional(),
        mode: z.enum(['MOCK', 'LIVE', 'CSV_ONLY']),
        enabled: z.boolean().default(true),
        pollingIntervalSec: z.coerce.number().int().min(60).max(86400).default(300),
        configMeta: z.record(z.string(), z.unknown()).optional(),
      });
      const data = schema.parse(req.body);

      const defaultLabels: Record<string, string> = {
        gps: 'GPS Fleet Telematics Connector',
        hdfc_fastag: 'HDFC Bank Corporate FASTag Connector',
        bpcl_smartfleet: 'BPCL SmartFleet MIS Connector',
      };

      const [saved] = await db
        .insert(integrationConfigs)
        .values({
          companyId: req.companyId!,
          providerType,
          providerLabel: data.providerLabel || defaultLabels[providerType],
          mode: data.mode,
          enabled: data.enabled,
          pollingIntervalSec: data.pollingIntervalSec,
          configMeta: data.configMeta || {},
          updatedBy: req.dbUser!.id,
        })
        .onConflictDoUpdate({
          target: [integrationConfigs.companyId, integrationConfigs.providerType],
          set: {
            providerLabel: data.providerLabel || defaultLabels[providerType],
            mode: data.mode,
            enabled: data.enabled,
            pollingIntervalSec: data.pollingIntervalSec,
            configMeta: data.configMeta || {},
            updatedBy: req.dbUser!.id,
            updatedAt: new Date(),
          },
        })
        .returning({
          id: integrationConfigs.id,
          providerType: integrationConfigs.providerType,
          providerLabel: integrationConfigs.providerLabel,
          mode: integrationConfigs.mode,
          enabled: integrationConfigs.enabled,
          pollingIntervalSec: integrationConfigs.pollingIntervalSec,
          lastSyncedAt: integrationConfigs.lastSyncedAt,
          configMeta: integrationConfigs.configMeta,
        });

      await logAudit({
        companyId: req.companyId!,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'integration_config',
        entityId: saved.id,
        summary: `Updated ${providerType} connector mode=${saved.mode}, enabled=${saved.enabled}, interval=${saved.pollingIntervalSec}s`,
      });

      res.json(saved);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid integration config' });
      }
      console.error('[Integrations API] Update config failed:', error);
      res.status(500).json({ error: 'Failed to save connector configuration' });
    }
  }
);

// Trigger GPS sync or explicit MOCK trip simulation
integrationsRouter.post('/gps/sync', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      mode: z.enum(['MOCK', 'LIVE']).optional(),
      vehicleId: z.coerce.number().int().positive().optional(),
      lrId: z.coerce.number().int().positive().optional(),
      injectDeviationKm: z.coerce.number().min(0).max(200).optional(),
      extraDistanceFactor: z.coerce.number().min(0.5).max(3).optional(),
    });
    const data = schema.parse(req.body || {});
    const result = await runCompanyGpsSync({
      companyId: req.companyId!,
      modeOverride: data.mode,
      triggerType: data.mode === 'MOCK' ? 'mock_simulation' : 'manual',
      vehicleId: data.vehicleId,
      lrId: data.lrId,
      injectDeviationKm: data.injectDeviationKm,
      extraDistanceFactor: data.extraDistanceFactor,
      userId: req.dbUser!.id,
    });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'SYNC',
      entityType: 'gps_connector',
      summary: `GPS ${result.mode} sync: fetched ${result.fetchedCount}, imported ${result.importedCount}, duplicates ${result.duplicateCount}`,
    });

    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message });
    }
    const msg = error instanceof Error ? error.message : 'GPS sync failed';
    res.status(400).json({ error: msg });
  }
});

integrationsRouter.get(
  '/gps/history/:vehicleId',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const vehicleId = Number(req.params.vehicleId);
      if (!Number.isInteger(vehicleId)) return res.status(400).json({ error: 'Invalid vehicle ID' });
      const rows = await db
        .select()
        .from(gpsPositions)
        .where(
          and(eq(gpsPositions.companyId, req.companyId!), eq(gpsPositions.vehicleId, vehicleId))
        )
        .orderBy(desc(gpsPositions.recordedAt))
        .limit(200);
      res.json(rows);
    } catch (error) {
      res.status(500).json({ error: 'Failed to load GPS history' });
    }
  }
);

// HDFC FASTag CSV / Excel Importer
integrationsRouter.get('/fastag/template', requirePermission('operations.view'), (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="hdfc-fastag-statement-template.csv"');
  res.send(HDFC_FASTAG_SAMPLE_CSV);
});

integrationsRouter.post(
  '/fastag/import',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        fileName: z.string().trim().min(1).max(200).default('hdfc-fastag.csv'),
        fileBase64: z.string().optional(),
        csvText: z.string().optional(),
        runMockSample: z.boolean().optional(),
      });
      const data = schema.parse(req.body || {});

      let transactions;
      let skippedRows: Array<{ rowNumber: number; reason: string }> = [];
      let sourceMode: 'MOCK' | 'CSV_IMPORT' = 'CSV_IMPORT';

      if (data.runMockSample) {
        const mock = new MockHdfcFastagAdapter();
        const today = new Date().toISOString().slice(0, 10);
        transactions = await mock.fetchTransactions({
          companyId: req.companyId!,
          fromDate: today,
          toDate: today,
        });
        sourceMode = 'MOCK';
      } else {
        if (!data.fileBase64 && !data.csvText) {
          return res.status(400).json({ error: 'Upload an HDFC FASTag CSV or Excel (.xlsx) file.' });
        }
        const parsed = await parseHdfcFastagStatement({
          fileName: data.fileName,
          fileBase64: data.fileBase64,
          csvText: data.csvText,
        });
        transactions = parsed.transactions;
        skippedRows = parsed.skippedRows;
      }

      const result = await importFastagTransactions({
        companyId: req.companyId!,
        transactions,
        sourceMode,
        triggerType: sourceMode === 'MOCK' ? 'mock_simulation' : 'csv_import',
        fileName: data.fileName,
        userId: req.dbUser!.id,
      });

      // Refresh anomaly flags after new toll import
      await runReconciliationAndAnomalyDetection(req.companyId!, { persistAnomalies: true });

      await logAudit({
        companyId: req.companyId!,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'IMPORT',
        entityType: 'hdfc_fastag',
        summary: `HDFC FASTag ${sourceMode} import (${data.fileName}): ${result.importedCount} imported (${result.autoMatchedCount} auto-matched, ${result.queuedCount} queued), ${result.duplicateCount} duplicates skipped`,
      });

      res.json({ ...result, skippedRows });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message });
      }
      console.error('[Integrations API] FASTag import failed:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to import HDFC FASTag statement',
      });
    }
  }
);

// BPCL SmartFleet MIS CSV / Excel Importer
integrationsRouter.get('/bpcl/template', requirePermission('operations.view'), (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="bpcl-smartfleet-mis-template.csv"');
  res.send(BPCL_SMARTFLEET_SAMPLE_CSV);
});

integrationsRouter.post(
  '/bpcl/import',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        fileName: z.string().trim().min(1).max(200).default('bpcl-smartfleet.csv'),
        fileBase64: z.string().optional(),
        csvText: z.string().optional(),
        runMockSample: z.boolean().optional(),
      });
      const data = schema.parse(req.body || {});

      let transactions;
      let skippedRows: Array<{ rowNumber: number; reason: string }> = [];
      let sourceMode: 'MOCK' | 'CSV_IMPORT' = 'CSV_IMPORT';

      if (data.runMockSample) {
        const mock = new MockBpclSmartFleetAdapter();
        const today = new Date().toISOString().slice(0, 10);
        transactions = await mock.fetchTransactions({
          companyId: req.companyId!,
          fromDate: today,
          toDate: today,
        });
        sourceMode = 'MOCK';
      } else {
        if (!data.fileBase64 && !data.csvText) {
          return res.status(400).json({ error: 'Upload a BPCL SmartFleet MIS CSV or Excel (.xlsx) file.' });
        }
        const parsed = await parseBpclSmartFleetStatement({
          fileName: data.fileName,
          fileBase64: data.fileBase64,
          csvText: data.csvText,
        });
        transactions = parsed.transactions;
        skippedRows = parsed.skippedRows;
      }

      const result = await importBpclTransactions({
        companyId: req.companyId!,
        transactions,
        sourceMode,
        triggerType: sourceMode === 'MOCK' ? 'mock_simulation' : 'csv_import',
        fileName: data.fileName,
        userId: req.dbUser!.id,
      });

      // Refresh anomaly flags after new fuel import
      await runReconciliationAndAnomalyDetection(req.companyId!, { persistAnomalies: true });

      await logAudit({
        companyId: req.companyId!,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'IMPORT',
        entityType: 'bpcl_smartfleet',
        summary: `BPCL SmartFleet ${sourceMode} import (${data.fileName}): ${result.importedCount} imported (${result.autoMatchedCount} auto-matched, ${result.queuedCount} queued), ${result.duplicateCount} duplicates skipped`,
      });

      res.json({ ...result, skippedRows });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message });
      }
      console.error('[Integrations API] BPCL import failed:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to import BPCL SmartFleet statement',
      });
    }
  }
);
