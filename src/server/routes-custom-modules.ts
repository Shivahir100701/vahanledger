import { Router } from 'express';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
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
  formatCustomRecordNumber,
  LookupTargetSource,
} from '../shared/dev-tools-types.ts';
import {
  assertNoCustomModuleDependents,
  getEffectiveCustomModulePermissions,
  getLookupOptionsForSource,
  isCompanyOwnerRequest,
  resolveLookupMapsForRecords,
  syncListConfigWithFields,
  validateAndNormalizeRecordData,
} from './custom-module-service.ts';

export const customModulesRouter = Router();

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

    const [fields, userPerms] = await Promise.all([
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
        const perm = isOwner
          ? {
              canView: true,
              canCreate: true,
              canEdit: true,
              canDelete: true,
              canPrint: true,
              canExport: true,
            }
          : permMap.get(m.id)
          ? {
              canView: permMap.get(m.id)!.canView,
              canCreate: permMap.get(m.id)!.canCreate,
              canEdit: permMap.get(m.id)!.canEdit,
              canDelete: permMap.get(m.id)!.canDelete,
              canPrint: permMap.get(m.id)!.canPrint,
              canExport: permMap.get(m.id)!.canExport,
            }
          : null;

        if (!perm || !perm.canView) return null;

        const modFields = fields.filter((f) => f.moduleId === m.id);
        return {
          ...m,
          listConfig: syncListConfigWithFields(
            m.listConfig as CustomModuleListConfig | null,
            modFields
          ),
          fields: modFields,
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
  requiredAction: 'canView' | 'canCreate' | 'canEdit' | 'canDelete' | 'canPrint' | 'canExport'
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

  const fields = await db
    .select()
    .from(customModuleFields)
    .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, mod.id)))
    .orderBy(asc(customModuleFields.sortOrder), asc(customModuleFields.id));

  return { ok: true as const, mod, fields, permissions };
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

    const lookupMap = await resolveLookupMapsForRecords(
      req.companyId!,
      authMod.fields,
      rows
    );

    const enriched = rows.map((r) => ({
      ...r,
      resolvedLookups: lookupMap.get(r.id) || {},
    }));

    res.json({
      module: {
        ...authMod.mod,
        listConfig: syncListConfigWithFields(
          authMod.mod.listConfig as CustomModuleListConfig | null,
          authMod.fields
        ),
        fields: authMod.fields,
        permissions: authMod.permissions,
      },
      records: enriched,
    });
  } catch (error) {
    console.error('[CustomModules API] GET records error:', error);
    res.status(500).json({ error: 'Failed to load custom module records' });
  }
});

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
    });
    const parsedBody = bodySchema.parse(req.body);

    const validation = await validateAndNormalizeRecordData({
      companyId: req.companyId!,
      fields: authMod.fields,
      rawInput: parsedBody.data,
    });
    if (validation.error) {
      return res.status(validation.statusCode || 400).json({ error: validation.error });
    }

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
        // Ensure auto-generated number does not collide if user manually used a future number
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

      return rec;
    });

    const lookupMap = await resolveLookupMapsForRecords(
      req.companyId!,
      authMod.fields,
      [created]
    );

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

    res.status(201).json({
      ...created,
      resolvedLookups: lookupMap.get(created.id) || {},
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

    const bodySchema = z.object({
      data: z.record(z.string(), z.unknown()).default({}),
    });
    const parsedBody = bodySchema.parse(req.body);

    const validation = await validateAndNormalizeRecordData({
      companyId: req.companyId!,
      fields: authMod.fields,
      rawInput: parsedBody.data,
      existingData: existing.data || {},
    });
    if (validation.error) {
      return res.status(validation.statusCode || 400).json({ error: validation.error });
    }

    const [updated] = await db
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

    const lookupMap = await resolveLookupMapsForRecords(
      req.companyId!,
      authMod.fields,
      [updated]
    );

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

    res.json({
      ...updated,
      resolvedLookups: lookupMap.get(updated.id) || {},
    });
  } catch (error) {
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
