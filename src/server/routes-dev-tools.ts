import { Router } from 'express';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  customModuleFields,
  customModulePermissions,
  customModuleRecords,
  customModules,
  userCompanyRoles,
  users,
} from '../db/schema.ts';
import { ConflictError, logAudit } from '../db/erp-repo.ts';
import { AuthRequest } from '../middleware/auth.ts';
import {
  BUILTIN_LOOKUP_SOURCES,
  CustomModuleBlueprintJson,
  TRANSPORT_STARTER_TEMPLATES,
} from '../shared/dev-tools-types.ts';
import {
  buildDefaultListConfigForFields,
  ensureUniqueModuleKey,
  getLookupSourcesForCompany,
  isCompanyOwnerRequest,
  slugifyFieldKey,
  slugifyModuleKey,
  syncListConfigWithFields,
} from './custom-module-service.ts';

export const devToolsRouter = Router();

// Strictly Owner-Only gate for every Developer Tools endpoint
devToolsRouter.use((req: AuthRequest, res, next) => {
  if (!isCompanyOwnerRequest(req)) {
    return res.status(403).json({
      error: 'Developer Tools is restricted strictly to the Company Owner.',
    });
  }
  return next();
});

const autoFillRuleSchema = z.object({
  sourceField: z.string().trim().min(1).max(80),
  targetFieldKey: z.string().trim().min(1).max(80),
});

const lookupConfigSchema = z
  .object({
    targetSource: z.string().trim().min(1).max(100),
    displayField: z.string().trim().min(1).max(80),
    autoFillRules: z.array(autoFillRuleSchema).default([]),
  })
  .nullable()
  .optional();

const fieldTypeEnum = z.enum([
  'text',
  'textarea',
  'number',
  'decimal',
  'currency',
  'date',
  'datetime',
  'select',
  'checkbox',
  'lookup',
]);

const sidebarGroupEnum = z.enum([
  'Custom Modules',
  'Live Operations',
  'Master Management',
  'Finance & Accounting',
  'Overview',
  'Administration',
]);

const createModuleSchema = z.object({
  templateKey: z.string().trim().optional(),
  moduleKey: z.string().trim().min(2).max(48).optional(),
  name: z.string().trim().min(2, 'Module name is required').max(80),
  pluralName: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(400).optional().nullable(),
  icon: z.string().trim().min(1).max(40).default('Layers'),
  sidebarGroup: sidebarGroupEnum.default('Custom Modules'),
  numberPrefix: z.string().trim().min(1).max(12).default('MOD'),
  nextNumber: z.coerce.number().int().min(1).max(9999999).default(1),
});

const updateModuleSchema = z.object({
  name: z.string().trim().min(2, 'Module name is required').max(80),
  pluralName: z.string().trim().min(2).max(100),
  description: z.string().trim().max(400).optional().nullable(),
  icon: z.string().trim().min(1).max(40),
  sidebarGroup: sidebarGroupEnum,
  numberPrefix: z.string().trim().min(1).max(12),
  nextNumber: z.coerce.number().int().min(1).max(9999999),
  status: z.enum(['active', 'inactive', 'archived']),
});

const createFieldSchema = z.object({
  fieldKey: z.string().trim().min(1).max(48).optional(),
  label: z.string().trim().min(1, 'Field label is required').max(80),
  fieldType: fieldTypeEnum,
  placeholder: z.string().trim().max(160).optional().nullable(),
  defaultValue: z.string().trim().max(160).optional().nullable(),
  required: z.boolean().default(false),
  colSpan: z.coerce.number().int().refine((n) => [3, 4, 6, 8, 12].includes(n), 'Invalid width').default(6),
  align: z.enum(['left', 'center', 'right']).default('left'),
  options: z.array(z.string().trim().min(1).max(120)).default([]),
  lookupConfig: lookupConfigSchema,
  showInEntry: z.boolean().default(true),
  showInList: z.boolean().default(true),
  showInPrint: z.boolean().default(true),
  showInCsv: z.boolean().default(true),
});

const updateFieldSchema = createFieldSchema.extend({
  status: z.enum(['active', 'archived']).optional(),
});

async function validateLookupTarget(
  companyId: number,
  targetSource: string,
  selfModuleKey?: string
): Promise<string | null> {
  const builtinKeys = new Set<string>(BUILTIN_LOOKUP_SOURCES.map((b) => b.sourceKey));
  if (builtinKeys.has(targetSource)) return null;
  if (targetSource.startsWith('custom:')) {
    const targetKey = targetSource.slice('custom:'.length);
    if (selfModuleKey && targetKey === selfModuleKey) {
      return 'A module cannot link a lookup directly to itself.';
    }
    const [mod] = await db
      .select({ id: customModules.id })
      .from(customModules)
      .where(and(eq(customModules.companyId, companyId), eq(customModules.moduleKey, targetKey)))
      .limit(1);
    if (!mod) {
      return `Target custom module "${targetKey}" does not exist in the active company.`;
    }
    return null;
  }
  return `Unsupported lookup target "${targetSource}".`;
}

async function loadModulesWithFields(companyId: number) {
  const mods = await db
    .select()
    .from(customModules)
    .where(eq(customModules.companyId, companyId))
    .orderBy(desc(customModules.id));

  if (mods.length === 0) return [];
  const modIds = mods.map((m) => m.id);

  const [fields, counts] = await Promise.all([
    db
      .select()
      .from(customModuleFields)
      .where(
        and(
          eq(customModuleFields.companyId, companyId),
          inArray(customModuleFields.moduleId, modIds)
        )
      )
      .orderBy(asc(customModuleFields.sortOrder), asc(customModuleFields.id)),
    db
      .select({
        moduleId: customModuleRecords.moduleId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(customModuleRecords)
      .where(
        and(
          eq(customModuleRecords.companyId, companyId),
          inArray(customModuleRecords.moduleId, modIds)
        )
      )
      .groupBy(customModuleRecords.moduleId),
  ]);

  const countMap = new Map(counts.map((c) => [c.moduleId, Number(c.cnt || 0)]));
  return mods.map((m) => ({
    ...m,
    fields: fields.filter((f) => f.moduleId === m.id),
    recordCount: countMap.get(m.id) ?? 0,
  }));
}

// ==================== LOOKUP SOURCES METADATA ====================
devToolsRouter.get('/lookup-sources', async (req: AuthRequest, res) => {
  try {
    const excludeId = req.query.excludeModuleId ? Number(req.query.excludeModuleId) : undefined;
    const sources = await getLookupSourcesForCompany(req.companyId!, excludeId);
    res.json(sources);
  } catch (error) {
    console.error('[DevTools API] lookup-sources error:', error);
    res.status(500).json({ error: 'Failed to load lookup sources' });
  }
});

// ==================== LIST CUSTOM MODULES ====================
devToolsRouter.get('/modules', async (req: AuthRequest, res) => {
  try {
    const rows = await loadModulesWithFields(req.companyId!);
    res.json(rows);
  } catch (error) {
    console.error('[DevTools API] GET /modules error:', error);
    res.status(500).json({ error: 'Failed to load custom modules' });
  }
});

// ==================== CREATE CUSTOM MODULE (BLANK OR TEMPLATE) ====================
devToolsRouter.post('/modules', async (req: AuthRequest, res) => {
  try {
    const data = createModuleSchema.parse(req.body);
    const cid = req.companyId!;
    const template = data.templateKey
      ? TRANSPORT_STARTER_TEMPLATES.find((t) => t.templateKey === data.templateKey)
      : undefined;

    if (data.templateKey && !template) {
      return res.status(400).json({ error: 'Selected starter template was not found.' });
    }

    const desiredKey = data.moduleKey
      ? slugifyModuleKey(data.moduleKey)
      : slugifyModuleKey(template?.moduleKey || data.name);
    const uniqueKey = await ensureUniqueModuleKey(cid, desiredKey);
    const cleanPrefix = (data.numberPrefix || template?.numberPrefix || 'MOD')
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '') || 'MOD';

    const result = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(customModules)
        .values({
          companyId: cid,
          moduleKey: uniqueKey,
          name: data.name.trim(),
          pluralName: (data.pluralName || template?.pluralName || `${data.name.trim()} Records`).trim(),
          description: data.description ?? template?.description ?? null,
          icon: data.icon || template?.icon || 'Layers',
          sidebarGroup: data.sidebarGroup || template?.sidebarGroup || 'Custom Modules',
          numberPrefix: cleanPrefix,
          nextNumber: data.nextNumber || 1,
          status: 'active',
          createdBy: req.dbUser!.id,
        })
        .returning();

      const seedFields = template ? template.fields : [];
      let insertedFields: (typeof customModuleFields.$inferSelect)[] = [];
      if (seedFields.length > 0) {
        insertedFields = await tx
          .insert(customModuleFields)
          .values(
            seedFields.map((f, idx) => ({
              companyId: cid,
              moduleId: created.id,
              fieldKey: f.fieldKey,
              label: f.label,
              fieldType: f.fieldType,
              placeholder: f.placeholder || null,
              defaultValue: f.defaultValue || null,
              required: f.required,
              sortOrder: f.sortOrder || idx + 1,
              colSpan: f.colSpan || 6,
              align: f.align || 'left',
              options: f.options || [],
              lookupConfig: (f.lookupConfig as Record<string, unknown> | null) ?? null,
              showInEntry: f.showInEntry,
              showInList: f.showInList,
              showInPrint: f.showInPrint,
              showInCsv: f.showInCsv,
              status: 'active',
            }))
          )
          .returning();
      }

      const listConfig = buildDefaultListConfigForFields(insertedFields);
      const [updatedMod] = await tx
        .update(customModules)
        .set({ listConfig: listConfig as unknown as Record<string, unknown> })
        .where(eq(customModules.id, created.id))
        .returning();

      return { ...updatedMod, fields: insertedFields, recordCount: 0 };
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'custom_module',
      entityId: result.id,
      summary: `Created custom module "${result.name}" (${result.moduleKey})${
        template ? ` from template "${template.name}"` : ''
      }`,
      changes: {
        after: {
          moduleKey: result.moduleKey,
          name: result.name,
          numberPrefix: result.numberPrefix,
          sidebarGroup: result.sidebarGroup,
          fieldCount: result.fields.length,
        },
      },
    });

    res.status(201).json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid module details' });
    }
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[DevTools API] POST /modules error:', error);
    res.status(500).json({ error: 'Failed to create custom module' });
  }
});

// ==================== UPDATE CUSTOM MODULE SETTINGS ====================
devToolsRouter.put('/modules/:id', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid module ID' });
    const data = updateModuleSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, id), eq(customModules.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Custom module not found' });

    const cleanPrefix =
      data.numberPrefix.toUpperCase().replace(/[^A-Z0-9_-]/g, '') || existing.numberPrefix;

    const [updated] = await db
      .update(customModules)
      .set({
        name: data.name,
        pluralName: data.pluralName,
        description: data.description ?? null,
        icon: data.icon,
        sidebarGroup: data.sidebarGroup,
        numberPrefix: cleanPrefix,
        nextNumber: data.nextNumber,
        status: data.status,
        updatedAt: new Date(),
      })
      .where(and(eq(customModules.id, id), eq(customModules.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'custom_module',
      entityId: updated.id,
      summary: `Updated custom module "${updated.name}" (${updated.status})`,
      changes: {
        before: {
          name: existing.name,
          pluralName: existing.pluralName,
          sidebarGroup: existing.sidebarGroup,
          numberPrefix: existing.numberPrefix,
          nextNumber: existing.nextNumber,
          status: existing.status,
        },
        after: {
          name: updated.name,
          pluralName: updated.pluralName,
          sidebarGroup: updated.sidebarGroup,
          numberPrefix: updated.numberPrefix,
          nextNumber: updated.nextNumber,
          status: updated.status,
        },
      },
    });

    const fields = await db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, req.companyId!), eq(customModuleFields.moduleId, id)))
      .orderBy(asc(customModuleFields.sortOrder));

    res.json({ ...updated, fields });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid module update' });
    }
    console.error('[DevTools API] PUT /modules/:id error:', error);
    res.status(500).json({ error: 'Failed to update custom module' });
  }
});

// ==================== CHANGE STATUS (ACTIVE / INACTIVE / ARCHIVED) ====================
devToolsRouter.patch('/modules/:id/status', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid module ID' });
    const { status } = z.object({ status: z.enum(['active', 'inactive', 'archived']) }).parse(req.body);

    const [existing] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, id), eq(customModules.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Custom module not found' });

    const [updated] = await db
      .update(customModules)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(customModules.id, id), eq(customModules.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'custom_module',
      entityId: updated.id,
      summary: `Changed custom module "${updated.name}" status from ${existing.status} to ${updated.status}`,
      changes: {
        before: { status: existing.status },
        after: { status: updated.status },
      },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    res.status(500).json({ error: 'Failed to change module status' });
  }
});

// ==================== DUPLICATE CUSTOM MODULE ====================
devToolsRouter.post('/modules/:id/duplicate', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid module ID' });

    const [source] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, id), eq(customModules.companyId, req.companyId!)))
      .limit(1);
    if (!source) return res.status(404).json({ error: 'Source module not found' });

    const sourceFields = await db
      .select()
      .from(customModuleFields)
      .where(
        and(
          eq(customModuleFields.companyId, req.companyId!),
          eq(customModuleFields.moduleId, id),
          eq(customModuleFields.status, 'active')
        )
      )
      .orderBy(asc(customModuleFields.sortOrder));

    const uniqueKey = await ensureUniqueModuleKey(req.companyId!, `${source.moduleKey}_copy`);
    const newName = `${source.name} (Copy)`;

    const created = await db.transaction(async (tx) => {
      const [mod] = await tx
        .insert(customModules)
        .values({
          companyId: req.companyId!,
          moduleKey: uniqueKey,
          name: newName,
          pluralName: `${source.pluralName} (Copy)`,
          description: source.description,
          icon: source.icon,
          sidebarGroup: source.sidebarGroup,
          numberPrefix: `${source.numberPrefix.slice(0, 8)}2`,
          nextNumber: 1,
          status: 'inactive',
          listConfig: source.listConfig,
          printConfig: source.printConfig,
          createdBy: req.dbUser!.id,
        })
        .returning();

      let copiedFields: (typeof customModuleFields.$inferSelect)[] = [];
      if (sourceFields.length > 0) {
        copiedFields = await tx
          .insert(customModuleFields)
          .values(
            sourceFields.map((f) => ({
              companyId: req.companyId!,
              moduleId: mod.id,
              fieldKey: f.fieldKey,
              label: f.label,
              fieldType: f.fieldType,
              placeholder: f.placeholder,
              defaultValue: f.defaultValue,
              required: f.required,
              sortOrder: f.sortOrder,
              colSpan: f.colSpan,
              align: f.align,
              options: f.options,
              lookupConfig: f.lookupConfig,
              showInEntry: f.showInEntry,
              showInList: f.showInList,
              showInPrint: f.showInPrint,
              showInCsv: f.showInCsv,
              status: 'active',
            }))
          )
          .returning();
      }
      return { ...mod, fields: copiedFields, recordCount: 0 };
    });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'custom_module',
      entityId: created.id,
      summary: `Duplicated custom module "${source.name}" as "${created.name}" (${created.moduleKey})`,
      changes: {
        before: { sourceModuleKey: source.moduleKey, sourceModuleId: source.id },
        after: { moduleKey: created.moduleKey, name: created.name, fieldCount: created.fields.length },
      },
    });

    res.status(201).json(created);
  } catch (error) {
    console.error('[DevTools API] duplicate error:', error);
    res.status(500).json({ error: 'Failed to duplicate module' });
  }
});

// ==================== EXPORT / IMPORT MODULE BLUEPRINT JSON ====================
devToolsRouter.get('/modules/:id/blueprint', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid module ID' });

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, id), eq(customModules.companyId, req.companyId!)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Module not found' });

    const fields = await db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, req.companyId!), eq(customModuleFields.moduleId, id)))
      .orderBy(asc(customModuleFields.sortOrder));

    const blueprint: CustomModuleBlueprintJson = {
      format: 'vahanledger-custom-module-v1',
      exportedAt: new Date().toISOString(),
      module: {
        moduleKey: mod.moduleKey,
        name: mod.name,
        pluralName: mod.pluralName,
        description: mod.description,
        icon: mod.icon,
        sidebarGroup: mod.sidebarGroup,
        numberPrefix: mod.numberPrefix,
        nextNumber: mod.nextNumber,
      },
      fields: fields
        .filter((f) => f.status === 'active')
        .map((f) => ({
          fieldKey: f.fieldKey,
          label: f.label,
          fieldType: f.fieldType as CustomModuleBlueprintJson['fields'][number]['fieldType'],
          placeholder: f.placeholder,
          defaultValue: f.defaultValue,
          required: f.required,
          sortOrder: f.sortOrder,
          colSpan: f.colSpan,
          align: (f.align as 'left' | 'center' | 'right') || 'left',
          options: f.options || [],
          lookupConfig: (f.lookupConfig as CustomModuleBlueprintJson['fields'][number]['lookupConfig']) ?? null,
          showInEntry: f.showInEntry,
          showInList: f.showInList,
          showInPrint: f.showInPrint,
          showInCsv: f.showInCsv,
          status: 'active',
        })),
    };

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'EXPORT',
      entityType: 'custom_module_blueprint',
      entityId: mod.id,
      summary: `Exported blueprint JSON for custom module "${mod.name}"`,
    });

    res.json(blueprint);
  } catch (error) {
    res.status(500).json({ error: 'Failed to export module blueprint' });
  }
});

devToolsRouter.post('/modules/import', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      format: z.literal('vahanledger-custom-module-v1'),
      module: z.object({
        moduleKey: z.string().trim().min(2).max(48),
        name: z.string().trim().min(2).max(80),
        pluralName: z.string().trim().min(2).max(100),
        description: z.string().trim().max(400).optional().nullable(),
        icon: z.string().trim().min(1).max(40).default('Layers'),
        sidebarGroup: sidebarGroupEnum.default('Custom Modules'),
        numberPrefix: z.string().trim().min(1).max(12).default('MOD'),
        nextNumber: z.coerce.number().int().min(1).default(1),
      }),
      fields: z.array(createFieldSchema.extend({ sortOrder: z.coerce.number().int().min(1).optional() })).default([]),
    });

    const parsed = schema.parse(req.body);
    const cid = req.companyId!;
    const uniqueKey = await ensureUniqueModuleKey(cid, parsed.module.moduleKey);

    for (const f of parsed.fields) {
      if (f.fieldType === 'lookup' && f.lookupConfig?.targetSource) {
        const err = await validateLookupTarget(cid, f.lookupConfig.targetSource, uniqueKey);
        if (err) return res.status(400).json({ error: `Field "${f.label}": ${err}` });
      }
    }

    const created = await db.transaction(async (tx) => {
      const [mod] = await tx
        .insert(customModules)
        .values({
          companyId: cid,
          moduleKey: uniqueKey,
          name: parsed.module.name,
          pluralName: parsed.module.pluralName,
          description: parsed.module.description ?? null,
          icon: parsed.module.icon,
          sidebarGroup: parsed.module.sidebarGroup,
          numberPrefix:
            parsed.module.numberPrefix.toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'MOD',
          nextNumber: parsed.module.nextNumber,
          status: 'active',
          createdBy: req.dbUser!.id,
        })
        .returning();

      const usedKeys = new Set<string>();
      const fieldValues = parsed.fields.map((f, idx) => {
        let key = slugifyFieldKey(f.fieldKey || f.label);
        let suffix = 2;
        while (usedKeys.has(key)) {
          key = `${slugifyFieldKey(f.fieldKey || f.label)}_${suffix++}`;
        }
        usedKeys.add(key);
        return {
          companyId: cid,
          moduleId: mod.id,
          fieldKey: key,
          label: f.label,
          fieldType: f.fieldType,
          placeholder: f.placeholder ?? null,
          defaultValue: f.defaultValue ?? null,
          required: f.required,
          sortOrder: f.sortOrder ?? idx + 1,
          colSpan: f.colSpan,
          align: f.align,
          options: f.options || [],
          lookupConfig: (f.lookupConfig as Record<string, unknown> | null) ?? null,
          showInEntry: f.showInEntry,
          showInList: f.showInList,
          showInPrint: f.showInPrint,
          showInCsv: f.showInCsv,
          status: 'active' as const,
        };
      });

      const insertedFields =
        fieldValues.length > 0
          ? await tx.insert(customModuleFields).values(fieldValues).returning()
          : [];

      const listConfig = buildDefaultListConfigForFields(insertedFields);
      const [updatedMod] = await tx
        .update(customModules)
        .set({ listConfig: listConfig as unknown as Record<string, unknown> })
        .where(eq(customModules.id, mod.id))
        .returning();

      return { ...updatedMod, fields: insertedFields, recordCount: 0 };
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'custom_module_import',
      entityId: created.id,
      summary: `Imported custom module blueprint "${created.name}" (${created.moduleKey}) with ${created.fields.length} field(s)`,
      changes: {
        after: { moduleKey: created.moduleKey, name: created.name, fieldCount: created.fields.length },
      },
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid module blueprint JSON' });
    }
    console.error('[DevTools API] import error:', error);
    res.status(500).json({ error: 'Failed to import module blueprint' });
  }
});

// ==================== VISUAL FIELD DESIGNER ENDPOINTS ====================
devToolsRouter.post('/modules/:id/fields', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    if (!Number.isInteger(moduleId)) return res.status(400).json({ error: 'Invalid module ID' });
    const data = createFieldSchema.parse(req.body);
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    if (data.fieldType === 'select' && data.options.length === 0) {
      return res.status(400).json({ error: 'Dropdown fields must include at least one option.' });
    }
    if (data.fieldType === 'lookup') {
      if (!data.lookupConfig?.targetSource) {
        return res.status(400).json({ error: 'Select a target module for the Lookup field.' });
      }
      const err = await validateLookupTarget(cid, data.lookupConfig.targetSource, mod.moduleKey);
      if (err) return res.status(400).json({ error: err });
    }

    const existingFields = await db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId)));

    const usedKeys = new Set(existingFields.map((f) => f.fieldKey.toLowerCase()));
    const baseKey = slugifyFieldKey(data.fieldKey || data.label);
    let uniqueFieldKey = baseKey;
    let counter = 2;
    while (usedKeys.has(uniqueFieldKey.toLowerCase())) {
      uniqueFieldKey = `${baseKey}_${counter++}`;
    }

    const nextOrder =
      existingFields.reduce((max, f) => Math.max(max, f.sortOrder), 0) + 1;

    const [created] = await db
      .insert(customModuleFields)
      .values({
        companyId: cid,
        moduleId,
        fieldKey: uniqueFieldKey,
        label: data.label,
        fieldType: data.fieldType,
        placeholder: data.placeholder ?? null,
        defaultValue: data.defaultValue ?? null,
        required: data.required,
        sortOrder: nextOrder,
        colSpan: data.colSpan,
        align: data.align,
        options: data.fieldType === 'select' ? data.options : [],
        lookupConfig:
          data.fieldType === 'lookup'
            ? ((data.lookupConfig as Record<string, unknown> | null) ?? null)
            : null,
        showInEntry: data.showInEntry,
        showInList: data.showInList,
        showInPrint: data.showInPrint,
        showInCsv: data.showInCsv,
        status: 'active',
      })
      .returning();

    const updatedListConfig = syncListConfigWithFields(
      mod.listConfig as CustomModuleBlueprintJson['module'] & any,
      [...existingFields, created]
    );
    await db
      .update(customModules)
      .set({
        listConfig: updatedListConfig as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(customModules.id, moduleId));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'custom_module_field',
      entityId: created.id,
      summary: `Added field "${created.label}" (${created.fieldType}) to custom module "${mod.name}"`,
      changes: {
        after: {
          moduleKey: mod.moduleKey,
          fieldKey: created.fieldKey,
          label: created.label,
          fieldType: created.fieldType,
          required: created.required,
          lookupConfig: created.lookupConfig,
        },
      },
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid field configuration' });
    }
    console.error('[DevTools API] POST field error:', error);
    res.status(500).json({ error: 'Failed to add custom field' });
  }
});

devToolsRouter.put('/modules/:id/fields/:fieldId', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    const fieldId = Number(req.params.fieldId);
    if (!Number.isInteger(moduleId) || !Number.isInteger(fieldId)) {
      return res.status(400).json({ error: 'Invalid module or field ID' });
    }
    const data = updateFieldSchema.parse(req.body);
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const [existing] = await db
      .select()
      .from(customModuleFields)
      .where(
        and(
          eq(customModuleFields.id, fieldId),
          eq(customModuleFields.moduleId, moduleId),
          eq(customModuleFields.companyId, cid)
        )
      )
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Field not found' });

    if (data.fieldType === 'select' && data.options.length === 0) {
      return res.status(400).json({ error: 'Dropdown fields must include at least one option.' });
    }
    if (data.fieldType === 'lookup') {
      if (!data.lookupConfig?.targetSource) {
        return res.status(400).json({ error: 'Select a target module for the Lookup field.' });
      }
      const err = await validateLookupTarget(cid, data.lookupConfig.targetSource, mod.moduleKey);
      if (err) return res.status(400).json({ error: err });
    }

    const [updated] = await db
      .update(customModuleFields)
      .set({
        label: data.label,
        fieldType: data.fieldType,
        placeholder: data.placeholder ?? null,
        defaultValue: data.defaultValue ?? null,
        required: data.required,
        colSpan: data.colSpan,
        align: data.align,
        options: data.fieldType === 'select' ? data.options : [],
        lookupConfig:
          data.fieldType === 'lookup'
            ? ((data.lookupConfig as Record<string, unknown> | null) ?? null)
            : null,
        showInEntry: data.showInEntry,
        showInList: data.showInList,
        showInPrint: data.showInPrint,
        showInCsv: data.showInCsv,
        status: data.status || existing.status,
        updatedAt: new Date(),
      })
      .where(and(eq(customModuleFields.id, fieldId), eq(customModuleFields.companyId, cid)))
      .returning();

    const allFields = await db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId)))
      .orderBy(asc(customModuleFields.sortOrder));

    const updatedListConfig = syncListConfigWithFields(
      mod.listConfig as any,
      allFields
    );
    await db
      .update(customModules)
      .set({
        listConfig: updatedListConfig as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(customModules.id, moduleId));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'custom_module_field',
      entityId: updated.id,
      summary: `Updated field "${updated.label}" in custom module "${mod.name}"`,
      changes: {
        before: {
          label: existing.label,
          fieldType: existing.fieldType,
          required: existing.required,
          status: existing.status,
          lookupConfig: existing.lookupConfig,
        },
        after: {
          label: updated.label,
          fieldType: updated.fieldType,
          required: updated.required,
          status: updated.status,
          lookupConfig: updated.lookupConfig,
        },
      },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid field update' });
    }
    console.error('[DevTools API] PUT field error:', error);
    res.status(500).json({ error: 'Failed to update field' });
  }
});

devToolsRouter.put('/modules/:id/fields-reorder', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    if (!Number.isInteger(moduleId)) return res.status(400).json({ error: 'Invalid module ID' });
    const { orderedFieldIds } = z
      .object({ orderedFieldIds: z.array(z.coerce.number().int().positive()).min(1) })
      .parse(req.body);
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const beforeFields = await db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId)))
      .orderBy(asc(customModuleFields.sortOrder));

    await db.transaction(async (tx) => {
      for (let i = 0; i < orderedFieldIds.length; i++) {
        await tx
          .update(customModuleFields)
          .set({ sortOrder: i + 1, updatedAt: new Date() })
          .where(
            and(
              eq(customModuleFields.id, orderedFieldIds[i]),
              eq(customModuleFields.moduleId, moduleId),
              eq(customModuleFields.companyId, cid)
            )
          );
      }
    });

    const afterFields = await db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId)))
      .orderBy(asc(customModuleFields.sortOrder));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'custom_module_field_order',
      entityId: moduleId,
      summary: `Reordered ${afterFields.length} fields in custom module "${mod.name}"`,
      changes: {
        before: beforeFields.map((f) => f.fieldKey),
        after: afterFields.map((f) => f.fieldKey),
      },
    });

    res.json(afterFields);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid field order payload' });
    }
    res.status(500).json({ error: 'Failed to reorder fields' });
  }
});

// Archive or safe-delete field (never wipes saved historical data!)
devToolsRouter.delete('/modules/:id/fields/:fieldId', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    const fieldId = Number(req.params.fieldId);
    if (!Number.isInteger(moduleId) || !Number.isInteger(fieldId)) {
      return res.status(400).json({ error: 'Invalid ID' });
    }
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const [field] = await db
      .select()
      .from(customModuleFields)
      .where(
        and(
          eq(customModuleFields.id, fieldId),
          eq(customModuleFields.moduleId, moduleId),
          eq(customModuleFields.companyId, cid)
        )
      )
      .limit(1);
    if (!field) return res.status(404).json({ error: 'Field not found' });

    const recs = await db
      .select({ data: customModuleRecords.data })
      .from(customModuleRecords)
      .where(and(eq(customModuleRecords.companyId, cid), eq(customModuleRecords.moduleId, moduleId)));

    const hasSavedValues = recs.some((r) => {
      const v = r.data?.[field.fieldKey];
      return v !== undefined && v !== null && v !== '';
    });

    let mode: 'archived' | 'deleted' = 'archived';
    let resultField = field;

    if (hasSavedValues) {
      const [archived] = await db
        .update(customModuleFields)
        .set({ status: 'archived', updatedAt: new Date() })
        .where(eq(customModuleFields.id, fieldId))
        .returning();
      resultField = archived;
    } else {
      await db.delete(customModuleFields).where(eq(customModuleFields.id, fieldId));
      mode = 'deleted';
    }

    const remainingFields = await db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId)))
      .orderBy(asc(customModuleFields.sortOrder));
    const syncedListConfig = syncListConfigWithFields(mod.listConfig as any, remainingFields);
    await db
      .update(customModules)
      .set({
        listConfig: syncedListConfig as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(customModules.id, moduleId));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: mode === 'deleted' ? 'DELETE' : 'UPDATE',
      entityType: 'custom_module_field',
      entityId: field.id,
      summary:
        mode === 'archived'
          ? `Safely archived field "${field.label}" in "${mod.name}" (saved historical record values preserved)`
          : `Removed unused field "${field.label}" from "${mod.name}"`,
      changes: {
        before: { fieldKey: field.fieldKey, label: field.label, status: field.status },
        after: { mode, status: mode === 'archived' ? 'archived' : 'deleted' },
      },
    });

    res.json({ mode, field: resultField });
  } catch (error) {
    console.error('[DevTools API] DELETE field error:', error);
    res.status(500).json({ error: 'Failed to archive or remove field' });
  }
});

// ==================== PER-EMPLOYEE MODULE PERMISSIONS ====================
devToolsRouter.get('/modules/:id/permissions', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    if (!Number.isInteger(moduleId)) return res.status(400).json({ error: 'Invalid module ID' });
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const [members, perms] = await Promise.all([
      db
        .select({
          userId: users.id,
          fullName: users.fullName,
          email: users.email,
          role: userCompanyRoles.role,
          isSuperAdmin: users.isSuperAdmin,
        })
        .from(userCompanyRoles)
        .innerJoin(users, eq(userCompanyRoles.userId, users.id))
        .where(and(eq(userCompanyRoles.companyId, cid), eq(userCompanyRoles.status, 'active')))
        .orderBy(asc(users.fullName)),
      db
        .select()
        .from(customModulePermissions)
        .where(
          and(
            eq(customModulePermissions.companyId, cid),
            eq(customModulePermissions.moduleId, moduleId)
          )
        ),
    ]);

    const permMap = new Map(perms.map((p) => [p.userId, p]));

    const rows = members.map((m) => {
      const p = permMap.get(m.userId);
      const isOwnerMember = m.role === 'company_owner' || m.isSuperAdmin;
      return {
        userId: m.userId,
        fullName: m.fullName,
        email: m.email,
        role: m.role,
        canView: isOwnerMember ? true : Boolean(p?.canView),
        canCreate: isOwnerMember ? true : Boolean(p?.canCreate),
        canEdit: isOwnerMember ? true : Boolean(p?.canEdit),
        canDelete: isOwnerMember ? true : Boolean(p?.canDelete),
        canPrint: isOwnerMember ? true : Boolean(p?.canPrint),
        canExport: isOwnerMember ? true : Boolean(p?.canExport),
      };
    });

    res.json(rows);
  } catch (error) {
    console.error('[DevTools API] GET permissions error:', error);
    res.status(500).json({ error: 'Failed to load employee permissions' });
  }
});

devToolsRouter.put('/modules/:id/permissions', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    if (!Number.isInteger(moduleId)) return res.status(400).json({ error: 'Invalid module ID' });
    const cid = req.companyId!;

    const schema = z.object({
      permissions: z.array(
        z.object({
          userId: z.coerce.number().int().positive(),
          canView: z.boolean(),
          canCreate: z.boolean(),
          canEdit: z.boolean(),
          canDelete: z.boolean(),
          canPrint: z.boolean(),
          canExport: z.boolean(),
        })
      ),
    });
    const { permissions } = schema.parse(req.body);

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const activeMembers = await db
      .select({ userId: userCompanyRoles.userId, role: userCompanyRoles.role })
      .from(userCompanyRoles)
      .where(and(eq(userCompanyRoles.companyId, cid), eq(userCompanyRoles.status, 'active')));
    const memberSet = new Set(activeMembers.map((m) => m.userId));

    for (const row of permissions) {
      if (!memberSet.has(row.userId)) {
        return res.status(403).json({
          error: 'Cannot assign permissions to a user outside the active company.',
        });
      }
    }

    const beforePerms = await db
      .select()
      .from(customModulePermissions)
      .where(
        and(
          eq(customModulePermissions.companyId, cid),
          eq(customModulePermissions.moduleId, moduleId)
        )
      );

    await db.transaction(async (tx) => {
      for (const row of permissions) {
        // Any write/print/export implies view access so the user can open the screen
        const effectiveView =
          row.canView ||
          row.canCreate ||
          row.canEdit ||
          row.canDelete ||
          row.canPrint ||
          row.canExport;

        await tx
          .insert(customModulePermissions)
          .values({
            companyId: cid,
            moduleId,
            userId: row.userId,
            canView: effectiveView,
            canCreate: row.canCreate,
            canEdit: row.canEdit,
            canDelete: row.canDelete,
            canPrint: row.canPrint,
            canExport: row.canExport,
            updatedBy: req.dbUser!.id,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [
              customModulePermissions.companyId,
              customModulePermissions.moduleId,
              customModulePermissions.userId,
            ],
            set: {
              canView: effectiveView,
              canCreate: row.canCreate,
              canEdit: row.canEdit,
              canDelete: row.canDelete,
              canPrint: row.canPrint,
              canExport: row.canExport,
              updatedBy: req.dbUser!.id,
              updatedAt: new Date(),
            },
          });
      }
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'ROLE_CHANGE',
      entityType: 'custom_module_permissions',
      entityId: moduleId,
      summary: `Updated employee permissions for custom module "${mod.name}"`,
      changes: {
        before: beforePerms.map((p) => ({
          userId: p.userId,
          canView: p.canView,
          canCreate: p.canCreate,
          canEdit: p.canEdit,
          canDelete: p.canDelete,
          canPrint: p.canPrint,
          canExport: p.canExport,
        })),
        after: permissions,
      },
    });

    res.json({ ok: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid permissions payload' });
    }
    console.error('[DevTools API] PUT permissions error:', error);
    res.status(500).json({ error: 'Failed to update employee permissions' });
  }
});
