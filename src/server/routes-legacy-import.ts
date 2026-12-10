import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  executeLegacySqlImport,
  previewLegacySqlDump,
} from './legacy-sql-importer.ts';

export const legacySqlImportRouter = Router();

const MAX_SQL_LENGTH = 60 * 1024 * 1024; // 60 MB

const previewSchema = z.object({
  sqlContent: z
    .string()
    .min(10, 'Uploaded .sql file appears empty.')
    .max(MAX_SQL_LENGTH, 'SQL file exceeds 60 MB safety limit.'),
  fileName: z.string().max(255).optional(),
});

const executeSchema = z.object({
  sqlContent: z
    .string()
    .min(10, 'Uploaded .sql file appears empty.')
    .max(MAX_SQL_LENGTH, 'SQL file exceeds 60 MB safety limit.'),
  importMode: z.enum(['merge', 'clear_and_fresh']).optional().default('merge'),
  duplicateMode: z.enum(['skip', 'update']).default('skip'),
  abortOnRowFailure: z.boolean().optional().default(false),
  streamProgress: z.boolean().optional().default(false),
  confirmClearAck: z.boolean().optional().default(false),
  confirmClearText: z.string().optional(),
});

function hasBinaryNullBytes(text: string): boolean {
  const sample = text.slice(0, 4096);
  return sample.includes('\u0000');
}

legacySqlImportRouter.post(
  '/preview',
  requirePermission('company.manage'),
  async (req: AuthRequest, res) => {
    try {
      const data = previewSchema.parse(req.body);
      if (hasBinaryNullBytes(data.sqlContent)) {
        return res.status(400).json({
          error: 'Binary file detected. Please upload a plain-text MySQL (.sql) dump file.',
        });
      }
      const preview = await previewLegacySqlDump(req.companyId!, data.sqlContent);
      res.json(preview);
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid SQL preview payload' });
      }
      console.error('[Legacy SQL Preview] Error:', error);
      res.status(400).json({ error: error?.message || 'Failed to parse .sql backup file' });
    }
  }
);

legacySqlImportRouter.post(
  '/execute',
  requirePermission('company.manage'),
  async (req: AuthRequest, res) => {
    let wantsStream = Boolean(req.headers.accept?.includes('application/x-ndjson'));
    try {
      const data = executeSchema.parse(req.body);
      if (data.streamProgress) wantsStream = true;

      if (hasBinaryNullBytes(data.sqlContent)) {
        return res.status(400).json({
          error: 'Binary file detected. Please upload a plain-text MySQL (.sql) dump file.',
        });
      }

      if (data.importMode === 'clear_and_fresh') {
        if (!data.confirmClearAck || (data.confirmClearText || '').trim() !== 'CLEAR') {
          return res.status(400).json({
            error:
              'Safety confirmation required: Please check the warning acknowledgment and type CLEAR to run Clear All Existing Data & Fresh Import.',
          });
        }
      }

      if (wantsStream) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.flushHeaders?.();

        const report = await executeLegacySqlImport({
          companyId: req.companyId!,
          userId: req.dbUser!.id,
          userEmail: req.dbUser!.email,
          sqlContent: data.sqlContent,
          importMode: data.importMode,
          duplicateMode: data.duplicateMode,
          abortOnRowFailure: data.abortOnRowFailure,
          confirmClearAck: data.confirmClearAck,
          confirmClearText: data.confirmClearText,
          onProgress: (ev) => {
            res.write(`${JSON.stringify(ev)}\n`);
          },
        });

        res.write(`${JSON.stringify({ type: 'complete', report })}\n`);
        res.end();
        return;
      }

      const report = await executeLegacySqlImport({
        companyId: req.companyId!,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        sqlContent: data.sqlContent,
        importMode: data.importMode,
        duplicateMode: data.duplicateMode,
        abortOnRowFailure: data.abortOnRowFailure,
        confirmClearAck: data.confirmClearAck,
        confirmClearText: data.confirmClearText,
      });

      res.json({ ok: true, report });
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        const msg = error.issues[0]?.message || 'Invalid SQL import payload';
        if (wantsStream && res.headersSent) {
          res.write(`${JSON.stringify({ type: 'error', error: msg })}\n`);
          return res.end();
        }
        return res.status(400).json({ error: msg });
      }
      console.error('[Legacy SQL Execute] Error:', error);
      const msg = error?.message || 'Legacy SQL import failed and was safely rolled back.';
      if (wantsStream && res.headersSent) {
        res.write(`${JSON.stringify({ type: 'error', error: msg })}\n`);
        return res.end();
      }
      res.status(400).json({ error: msg });
    }
  }
);
