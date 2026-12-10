import { Router } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  builtinModuleCustomDrafts,
  builtinModuleCustomVersions,
  customModuleChildRows,
  customModuleChildTables,
  customModuleFields,
  customModulePermissions,
  customModuleRecords,
  customModules,
  formConfigs,
  userCompanyRoles,
  users,
} from '../db/schema.ts';
import { ConflictError, logAudit } from '../db/erp-repo.ts';
import { AuthRequest } from '../middleware/auth.ts';
import {
  BUILTIN_LOOKUP_SOURCES,
  CustomChildTableColumn,
  CustomModuleBlueprintJson,
  CustomModuleChildTableDef,
  CustomModuleFieldDef,
  TRANSPORT_STARTER_TEMPLATES,
} from '../shared/dev-tools-types.ts';
import {
  detectFormulaCycle,
  validateBuiltinFormulas,
  validateFormulaSyntax,
} from '../shared/formula-engine.ts';
import {
  BuiltinAutoFillRule,
  BuiltinModuleDetailPayload,
  BuiltinModuleDraft,
  BuiltinModuleSummary,
  BuiltinModuleVersion,
  EntryLayoutConfig,
  ERP_FORM_MODULES,
  ErpFormModuleKey,
  FormLayoutTemplate,
  isVisualHelperFieldType,
  ListLayoutConfig,
  PrintLayoutConfig,
} from '../shared/form-config-types.ts';
import {
  applyCoreFieldProtections,
  applyCorePrintProtections,
  buildDefaultListConfig,
  buildDefaultTemplatesForModule,
  cloneDeep,
  getSupportedAutoFillTriggersForModule,
  mergeMissingListColumns,
  mergeMissingSystemFields,
  validateProtectedFormTemplate,
} from '../shared/form-presets.ts';
import {
  builtinAutoFillRuleSchema,
  builtinEntryLayoutSchema,
  builtinListLayoutSchema,
  builtinPrintLayoutSchema,
} from './builtin-schema.ts';
import {
  buildDefaultListConfigForFields,
  ensureUniqueModuleKey,
  getLookupSourcesForCompany,
  isCompanyOwnerRequest,
  loadChildTablesForModules,
  slugifyFieldKey,
  slugifyModuleKey,
  slugifyTableKey,
  syncListConfigWithFields,
} from './custom-module-service.ts';
import { ensureModuleSystemPresets } from './routes-form-configs.ts';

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

const visibilityOperatorEnum = z.enum([
  'equals',
  'not_equals',
  'contains',
  'is_empty',
  'is_not_empty',
  'gt',
  'lt',
]);

const visibilityRulesSchema = z
  .object({
    match: z.enum(['all', 'any']).default('all'),
    rules: z
      .array(
        z.object({
          fieldKey: z.string().trim().min(1).max(80),
          operator: visibilityOperatorEnum,
          value: z.string().max(200).optional(),
        })
      )
      .default([]),
  })
  .nullable()
  .optional();

const fieldTypeEnum = z.enum([
  'text',
  'textarea',
  'phone',
  'email',
  'url',
  'number',
  'decimal',
  'currency',
  'percentage',
  'date',
  'time',
  'datetime',
  'select',
  'multiselect',
  'radio',
  'checkbox',
  'lookup',
  'formula',
  'autonumber',
  'attachment',
  'section_header',
  'divider',
  'info_note',
]);

const childColTypeEnum = z.enum([
  'text',
  'number',
  'decimal',
  'currency',
  'date',
  'select',
  'lookup',
  'formula',
]);

const childColumnSchema = z.object({
  colKey: z.string().trim().min(1).max(48).optional(),
  label: z.string().trim().min(1, 'Column label is required').max(80),
  colType: childColTypeEnum,
  required: z.boolean().default(false),
  widthPx: z.coerce.number().int().min(60).max(480).optional(),
  align: z.enum(['left', 'center', 'right']).default('left'),
  options: z.array(z.string().trim().min(1).max(120)).optional().default([]),
  lookupConfig: lookupConfigSchema,
  formulaExpression: z.string().trim().max(500).optional().nullable(),
  sumInFooter: z.boolean().optional().default(false),
  defaultValue: z.string().trim().max(160).optional().nullable(),
  placeholder: z.string().trim().max(160).optional().nullable(),
});

const childTableSchema = z
  .object({
    tableKey: z.string().trim().min(1).max(48).optional(),
    title: z.string().trim().min(1, 'Table title is required').max(100),
    description: z.string().trim().max(300).optional().nullable(),
    sortOrder: z.coerce.number().int().min(1).optional(),
    minRows: z.coerce.number().int().min(0).max(50).default(0),
    maxRows: z.coerce.number().int().min(1).max(200).default(50),
    columns: z.array(childColumnSchema).min(1, 'Child table must include at least one column'),
    showInEntry: z.boolean().default(true),
    showInPrint: z.boolean().default(true),
    status: z.enum(['active', 'archived']).optional(),
  })
  .refine((val) => val.maxRows >= val.minRows, {
    message: 'Maximum rows must be greater than or equal to minimum rows.',
  });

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
  isUnique: z.boolean().default(false),
  formulaExpression: z.string().trim().max(500).optional().nullable(),
  visibilityRules: visibilityRulesSchema,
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

function validateModuleFormulasOrError(params: {
  fields: Array<{
    fieldKey: string;
    label: string;
    fieldType: string;
    formulaExpression?: string | null;
    status?: string;
  }>;
  childTables: Array<{
    tableKey: string;
    title: string;
    columns: CustomChildTableColumn[];
    status?: string;
  }>;
}): string | null {
  const activeFields = params.fields.filter((f) => (f.status ?? 'active') === 'active');
  const activeTables = params.childTables.filter((t) => (t.status ?? 'active') === 'active');

  // 1. Validate child-table row formulas & row cycles
  for (const table of activeTables) {
    const cols = table.columns || [];
    const colKeys = cols.map((c) => c.colKey);
    const rowDeps = new Map<string, string[]>();

    for (const col of cols) {
      if (col.colType !== 'formula') continue;
      const expr = (col.formulaExpression || '').trim();
      if (!expr) {
        return `Child table "${table.title}", column "${col.label}": Formula expression is required.`;
      }
      const check = validateFormulaSyntax(expr, {
        scope: 'child',
        allowedFieldKeys: colKeys,
      });
      if (!check.valid) {
        return `Child table "${table.title}", column "${col.label}": ${check.error}`;
      }
      if (check.referencedFields.includes(col.colKey)) {
        return `Child table "${table.title}", column "${col.label}": Formula cannot reference itself.`;
      }
      rowDeps.set(col.colKey, check.referencedFields);
    }

    const cycleCheck = detectFormulaCycle(rowDeps);
    if (cycleCheck.hasCycle) {
      return `Circular formula reference in "${table.title}": ${cycleCheck.cyclePath?.join(' → ')}`;
    }
  }

  // 2. Validate parent-level formulas & rollups + cycle detection
  const allowedParentKeys = activeFields.map((f) => f.fieldKey);
  const parentDeps = new Map<string, string[]>();

  for (const field of activeFields) {
    if (field.fieldType !== 'formula') continue;
    const expr = (field.formulaExpression || '').trim();
    if (!expr) {
      return `Formula field "${field.label}": Formula expression is required.`;
    }
    const check = validateFormulaSyntax(expr, {
      scope: 'parent',
      allowedFieldKeys: allowedParentKeys,
      childTables: activeTables.map((t) => ({
        tableKey: t.tableKey,
        columns: (t.columns || []).map((c) => ({ colKey: c.colKey })),
      })),
    });
    if (!check.valid) {
      return `Formula field "${field.label}": ${check.error}`;
    }
    if (check.referencedFields.includes(field.fieldKey)) {
      return `Formula field "${field.label}" cannot reference itself.`;
    }
    parentDeps.set(field.fieldKey, check.referencedFields);
  }

  const parentCycle = detectFormulaCycle(parentDeps);
  if (parentCycle.hasCycle) {
    return `Circular formula reference detected: ${parentCycle.cyclePath?.join(' → ')}`;
  }

  return null;
}

function normalizeChildColumns(
  rawCols: z.infer<typeof childColumnSchema>[]
): { columns: CustomChildTableColumn[]; error?: string } {
  const usedKeys = new Set<string>();
  const columns: CustomChildTableColumn[] = [];

  for (const col of rawCols) {
    const baseKey = slugifyFieldKey(col.colKey || col.label);
    let uniqueKey = baseKey;
    let counter = 2;
    while (usedKeys.has(uniqueKey.toLowerCase())) {
      uniqueKey = `${baseKey}_${counter++}`;
    }
    usedKeys.add(uniqueKey.toLowerCase());

    if (col.colType === 'select' && (!col.options || col.options.length === 0)) {
      return { columns: [], error: `Column "${col.label}": Dropdown columns require at least one option.` };
    }
    if (col.colType === 'lookup' && !col.lookupConfig?.targetSource) {
      return { columns: [], error: `Column "${col.label}": Select a target module for the Lookup column.` };
    }
    if (col.colType === 'formula' && !(col.formulaExpression || '').trim()) {
      return { columns: [], error: `Column "${col.label}": Formula expression is required.` };
    }

    const canSum = ['number', 'decimal', 'currency', 'formula'].includes(col.colType);
    columns.push({
      colKey: uniqueKey,
      label: col.label.trim(),
      colType: col.colType,
      required: col.colType === 'formula' ? false : Boolean(col.required),
      widthPx: col.widthPx,
      align:
        col.align ||
        (['number', 'decimal', 'currency', 'formula'].includes(col.colType) ? 'right' : 'left'),
      options: col.colType === 'select' ? col.options : [],
      lookupConfig:
        col.colType === 'lookup'
          ? (col.lookupConfig as CustomChildTableColumn['lookupConfig']) ?? null
          : null,
      formulaExpression:
        col.colType === 'formula' ? (col.formulaExpression || '').trim() : null,
      sumInFooter: canSum ? Boolean(col.sumInFooter) : false,
      defaultValue: col.defaultValue ?? null,
      placeholder: col.placeholder ?? null,
    });
  }

  return { columns };
}

async function loadModulesWithFields(companyId: number) {
  const mods = await db
    .select()
    .from(customModules)
    .where(eq(customModules.companyId, companyId))
    .orderBy(desc(customModules.id));

  if (mods.length === 0) return [];
  const modIds = mods.map((m) => m.id);

  const [fields, childTables, counts] = await Promise.all([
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
    loadChildTablesForModules(companyId, modIds, true),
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
    childTables: childTables.filter((t) => t.moduleId === m.id),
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
              isUnique: Boolean(f.isUnique),
              formulaExpression: f.formulaExpression ?? null,
              visibilityRules: (f.visibilityRules as Record<string, unknown> | null) ?? null,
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

      return { ...updatedMod, fields: insertedFields, childTables: [], recordCount: 0 };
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

    const [fields, childTables] = await Promise.all([
      db
        .select()
        .from(customModuleFields)
        .where(and(eq(customModuleFields.companyId, req.companyId!), eq(customModuleFields.moduleId, id)))
        .orderBy(asc(customModuleFields.sortOrder)),
      loadChildTablesForModules(req.companyId!, [id], true),
    ]);

    res.json({ ...updated, fields, childTables });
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

    const [sourceFields, sourceChildTables] = await Promise.all([
      db
        .select()
        .from(customModuleFields)
        .where(
          and(
            eq(customModuleFields.companyId, req.companyId!),
            eq(customModuleFields.moduleId, id),
            eq(customModuleFields.status, 'active')
          )
        )
        .orderBy(asc(customModuleFields.sortOrder)),
      loadChildTablesForModules(req.companyId!, [id], false),
    ]);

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
              isUnique: f.isUnique,
              formulaExpression: f.formulaExpression,
              visibilityRules: f.visibilityRules,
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

      let copiedTables: (typeof customModuleChildTables.$inferSelect)[] = [];
      if (sourceChildTables.length > 0) {
        copiedTables = await tx
          .insert(customModuleChildTables)
          .values(
            sourceChildTables.map((t) => ({
              companyId: req.companyId!,
              moduleId: mod.id,
              tableKey: t.tableKey,
              title: t.title,
              description: t.description,
              sortOrder: t.sortOrder,
              minRows: t.minRows,
              maxRows: t.maxRows,
              columns: t.columns as unknown as Array<Record<string, unknown>>,
              showInEntry: t.showInEntry,
              showInPrint: t.showInPrint,
              status: 'active',
            }))
          )
          .returning();
      }

      return { ...mod, fields: copiedFields, childTables: copiedTables, recordCount: 0 };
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
        after: {
          moduleKey: created.moduleKey,
          name: created.name,
          fieldCount: created.fields.length,
          childTableCount: created.childTables.length,
        },
      },
    });

    res.status(201).json(created);
  } catch (error) {
    console.error('[DevTools API] duplicate error:', error);
    res.status(500).json({ error: 'Failed to duplicate module' });
  }
});

// ==================== EXPORT / IMPORT MODULE BLUEPRINT JSON (v1 & v2) ====================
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

    const [fields, childTables] = await Promise.all([
      db
        .select()
        .from(customModuleFields)
        .where(and(eq(customModuleFields.companyId, req.companyId!), eq(customModuleFields.moduleId, id)))
        .orderBy(asc(customModuleFields.sortOrder)),
      loadChildTablesForModules(req.companyId!, [id], false),
    ]);

    const blueprint: CustomModuleBlueprintJson = {
      format: 'vahanledger-custom-module-v2',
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
          isUnique: Boolean(f.isUnique),
          formulaExpression: f.formulaExpression ?? null,
          visibilityRules: (f.visibilityRules as CustomModuleFieldDef['visibilityRules']) ?? null,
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
      childTables: childTables.map((t) => ({
        tableKey: t.tableKey,
        title: t.title,
        description: t.description,
        sortOrder: t.sortOrder,
        minRows: t.minRows,
        maxRows: t.maxRows,
        columns: t.columns,
        showInEntry: t.showInEntry,
        showInPrint: t.showInPrint,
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
      summary: `Exported v2 blueprint JSON for custom module "${mod.name}"`,
    });

    res.json(blueprint);
  } catch (error) {
    res.status(500).json({ error: 'Failed to export module blueprint' });
  }
});

devToolsRouter.post('/modules/import', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      format: z.enum(['vahanledger-custom-module-v1', 'vahanledger-custom-module-v2']),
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
      childTables: z.array(childTableSchema).optional().default([]),
    });

    const parsed = schema.parse(req.body);
    const cid = req.companyId!;
    const uniqueKey = await ensureUniqueModuleKey(cid, parsed.module.moduleKey);

    const usedFieldKeys = new Set<string>();
    const preparedFields = parsed.fields.map((f, idx) => {
      const base = slugifyFieldKey(f.fieldKey || f.label);
      let key = base;
      let suffix = 2;
      while (usedFieldKeys.has(key.toLowerCase())) {
        key = `${base}_${suffix++}`;
      }
      usedFieldKeys.add(key.toLowerCase());
      return {
        fieldKey: key,
        label: f.label,
        fieldType: f.fieldType,
        placeholder: f.placeholder ?? null,
        defaultValue: f.defaultValue ?? null,
        required: f.fieldType === 'formula' ? false : f.required,
        isUnique:
          f.fieldType === 'formula' || f.fieldType === 'attachment' || f.fieldType === 'checkbox'
            ? false
            : Boolean(f.isUnique),
        formulaExpression: f.fieldType === 'formula' ? (f.formulaExpression || '').trim() : null,
        visibilityRules: (f.visibilityRules as Record<string, unknown> | null) ?? null,
        sortOrder: f.sortOrder ?? idx + 1,
        colSpan: f.colSpan,
        align: f.align,
        options: f.fieldType === 'select' ? f.options || [] : [],
        lookupConfig: f.fieldType === 'lookup' ? ((f.lookupConfig as Record<string, unknown> | null) ?? null) : null,
        showInEntry: f.showInEntry,
        showInList: f.showInList,
        showInPrint: f.showInPrint,
        showInCsv: f.showInCsv,
        status: 'active' as const,
      };
    });

    for (const f of preparedFields) {
      if (f.fieldType === 'select' && f.options.length === 0) {
        return res.status(400).json({ error: `Field "${f.label}": Dropdown fields require at least one option.` });
      }
      if (f.fieldType === 'lookup') {
        const target = (f.lookupConfig as { targetSource?: string } | null)?.targetSource;
        if (!target) {
          return res.status(400).json({ error: `Field "${f.label}": Lookup target is missing.` });
        }
        const err = await validateLookupTarget(cid, target, uniqueKey);
        if (err) return res.status(400).json({ error: `Field "${f.label}": ${err}` });
      }
    }

    const usedTableKeys = new Set<string>();
    const preparedTables: Array<{
      tableKey: string;
      title: string;
      description: string | null;
      sortOrder: number;
      minRows: number;
      maxRows: number;
      columns: CustomChildTableColumn[];
      showInEntry: boolean;
      showInPrint: boolean;
    }> = [];

    for (let idx = 0; idx < parsed.childTables.length; idx++) {
      const t = parsed.childTables[idx];
      const baseKey = slugifyTableKey(t.tableKey || t.title);
      let tableKey = baseKey;
      let counter = 2;
      while (usedTableKeys.has(tableKey.toLowerCase())) {
        tableKey = `${baseKey}_${counter++}`;
      }
      usedTableKeys.add(tableKey.toLowerCase());

      const colNorm = normalizeChildColumns(t.columns);
      if (colNorm.error) {
        return res.status(400).json({ error: `Child table "${t.title}": ${colNorm.error}` });
      }
      for (const col of colNorm.columns) {
        if (col.colType === 'lookup' && col.lookupConfig?.targetSource) {
          const err = await validateLookupTarget(cid, col.lookupConfig.targetSource, uniqueKey);
          if (err) {
            return res.status(400).json({ error: `Child table "${t.title}", "${col.label}": ${err}` });
          }
        }
      }
      preparedTables.push({
        tableKey,
        title: t.title,
        description: t.description ?? null,
        sortOrder: t.sortOrder ?? idx + 1,
        minRows: t.minRows,
        maxRows: t.maxRows,
        columns: colNorm.columns,
        showInEntry: t.showInEntry,
        showInPrint: t.showInPrint,
      });
    }

    const formulaErr = validateModuleFormulasOrError({
      fields: preparedFields,
      childTables: preparedTables,
    });
    if (formulaErr) {
      return res.status(400).json({ error: formulaErr });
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

      const insertedFields =
        preparedFields.length > 0
          ? await tx
              .insert(customModuleFields)
              .values(preparedFields.map((f) => ({ ...f, companyId: cid, moduleId: mod.id })))
              .returning()
          : [];

      const insertedTables =
        preparedTables.length > 0
          ? await tx
              .insert(customModuleChildTables)
              .values(
                preparedTables.map((t) => ({
                  companyId: cid,
                  moduleId: mod.id,
                  tableKey: t.tableKey,
                  title: t.title,
                  description: t.description,
                  sortOrder: t.sortOrder,
                  minRows: t.minRows,
                  maxRows: t.maxRows,
                  columns: t.columns as unknown as Array<Record<string, unknown>>,
                  showInEntry: t.showInEntry,
                  showInPrint: t.showInPrint,
                  status: 'active',
                }))
              )
              .returning()
          : [];

      const listConfig = buildDefaultListConfigForFields(insertedFields);
      const [updatedMod] = await tx
        .update(customModules)
        .set({ listConfig: listConfig as unknown as Record<string, unknown> })
        .where(eq(customModules.id, mod.id))
        .returning();

      return { ...updatedMod, fields: insertedFields, childTables: insertedTables, recordCount: 0 };
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'custom_module_import',
      entityId: created.id,
      summary: `Imported custom module blueprint "${created.name}" (${created.moduleKey}) with ${created.fields.length} field(s) & ${created.childTables.length} child table(s)`,
      changes: {
        after: {
          moduleKey: created.moduleKey,
          name: created.name,
          fieldCount: created.fields.length,
          childTableCount: created.childTables.length,
        },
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

    const [existingFields, activeChildTables] = await Promise.all([
      db
        .select()
        .from(customModuleFields)
        .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId))),
      loadChildTablesForModules(cid, [moduleId], false),
    ]);

    const usedKeys = new Set(existingFields.map((f) => f.fieldKey.toLowerCase()));
    const baseKey = slugifyFieldKey(data.fieldKey || data.label);
    let uniqueFieldKey = baseKey;
    let counter = 2;
    while (usedKeys.has(uniqueFieldKey.toLowerCase())) {
      uniqueFieldKey = `${baseKey}_${counter++}`;
    }

    const candidateField = {
      fieldKey: uniqueFieldKey,
      label: data.label,
      fieldType: data.fieldType,
      formulaExpression:
        data.fieldType === 'formula' ? (data.formulaExpression || '').trim() : null,
      status: 'active',
    };

    const formulaErr = validateModuleFormulasOrError({
      fields: [...existingFields, candidateField],
      childTables: activeChildTables,
    });
    if (formulaErr) {
      return res.status(400).json({ error: formulaErr });
    }

    const nextOrder =
      existingFields.reduce((max, f) => Math.max(max, f.sortOrder), 0) + 1;

    const isChoiceType =
      data.fieldType === 'select' ||
      data.fieldType === 'multiselect' ||
      data.fieldType === 'radio';
    const isNonInput =
      data.fieldType === 'formula' ||
      data.fieldType === 'autonumber' ||
      isVisualHelperFieldType(data.fieldType);

    const effectiveRequired = isNonInput ? false : data.required;
    const effectiveUnique =
      isNonInput ||
      data.fieldType === 'attachment' ||
      data.fieldType === 'checkbox'
        ? false
        : Boolean(data.isUnique);

    const [created] = await db
      .insert(customModuleFields)
      .values({
        companyId: cid,
        moduleId,
        fieldKey: uniqueFieldKey,
        label: data.label,
        fieldType: data.fieldType,
        placeholder: data.placeholder ?? null,
        defaultValue:
          data.fieldType === 'formula' ||
          data.fieldType === 'attachment' ||
          isVisualHelperFieldType(data.fieldType)
            ? null
            : (data.defaultValue ?? null),
        required: effectiveRequired,
        isUnique: effectiveUnique,
        formulaExpression: candidateField.formulaExpression,
        visibilityRules: (data.visibilityRules as Record<string, unknown> | null) ?? null,
        sortOrder: nextOrder,
        colSpan: data.colSpan,
        align: data.align,
        options: isChoiceType ? data.options : [],
        lookupConfig:
          data.fieldType === 'lookup'
            ? ((data.lookupConfig as Record<string, unknown> | null) ?? null)
            : null,
        showInEntry: data.showInEntry,
        showInList: isVisualHelperFieldType(data.fieldType) ? false : data.showInList,
        showInPrint: data.showInPrint,
        showInCsv: isVisualHelperFieldType(data.fieldType) ? false : data.showInCsv,
        status: 'active',
      })
      .returning();

    const updatedListConfig = syncListConfigWithFields(
      mod.listConfig as any,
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
          isUnique: created.isUnique,
          formulaExpression: created.formulaExpression,
          visibilityRules: created.visibilityRules,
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

    const nextStatus = data.status || existing.status;
    const nextFormula =
      data.fieldType === 'formula' ? (data.formulaExpression || '').trim() : null;

    const [moduleFields, activeChildTables] = await Promise.all([
      db
        .select()
        .from(customModuleFields)
        .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId))),
      loadChildTablesForModules(cid, [moduleId], false),
    ]);

    const candidateFields = moduleFields.map((f) =>
      f.id === fieldId
        ? {
            fieldKey: f.fieldKey,
            label: data.label,
            fieldType: data.fieldType,
            formulaExpression: nextFormula,
            status: nextStatus,
          }
        : f
    );

    const formulaErr = validateModuleFormulasOrError({
      fields: candidateFields,
      childTables: activeChildTables,
    });
    if (formulaErr) {
      return res.status(400).json({ error: formulaErr });
    }

    const isChoiceType =
      data.fieldType === 'select' ||
      data.fieldType === 'multiselect' ||
      data.fieldType === 'radio';
    const isNonInput =
      data.fieldType === 'formula' ||
      data.fieldType === 'autonumber' ||
      isVisualHelperFieldType(data.fieldType);

    const effectiveRequired = isNonInput ? false : data.required;
    const effectiveUnique =
      isNonInput ||
      data.fieldType === 'attachment' ||
      data.fieldType === 'checkbox'
        ? false
        : Boolean(data.isUnique);

    const [updated] = await db
      .update(customModuleFields)
      .set({
        label: data.label,
        fieldType: data.fieldType,
        placeholder: data.placeholder ?? null,
        defaultValue:
          data.fieldType === 'formula' ||
          data.fieldType === 'attachment' ||
          isVisualHelperFieldType(data.fieldType)
            ? null
            : (data.defaultValue ?? null),
        required: effectiveRequired,
        isUnique: effectiveUnique,
        formulaExpression: nextFormula,
        visibilityRules: (data.visibilityRules as Record<string, unknown> | null) ?? null,
        colSpan: data.colSpan,
        align: data.align,
        options: isChoiceType ? data.options : [],
        lookupConfig:
          data.fieldType === 'lookup'
            ? ((data.lookupConfig as Record<string, unknown> | null) ?? null)
            : null,
        showInEntry: data.showInEntry,
        showInList: isVisualHelperFieldType(data.fieldType) ? false : data.showInList,
        showInPrint: data.showInPrint,
        showInCsv: isVisualHelperFieldType(data.fieldType) ? false : data.showInCsv,
        status: nextStatus,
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
          isUnique: existing.isUnique,
          formulaExpression: existing.formulaExpression,
          visibilityRules: existing.visibilityRules,
          status: existing.status,
          lookupConfig: existing.lookupConfig,
        },
        after: {
          label: updated.label,
          fieldType: updated.fieldType,
          required: updated.required,
          isUnique: updated.isUnique,
          formulaExpression: updated.formulaExpression,
          visibilityRules: updated.visibilityRules,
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

// ==================== PHASE 2: CHILD TABLES (REPEATING SUB-ENTRIES) ====================
devToolsRouter.post('/modules/:id/child-tables', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    if (!Number.isInteger(moduleId)) return res.status(400).json({ error: 'Invalid module ID' });
    const data = childTableSchema.parse(req.body);
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const [existingTables, existingFields] = await Promise.all([
      loadChildTablesForModules(cid, [moduleId], true),
      db
        .select()
        .from(customModuleFields)
        .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId))),
    ]);

    const usedTableKeys = new Set(existingTables.map((t) => t.tableKey.toLowerCase()));
    const baseKey = slugifyTableKey(data.tableKey || data.title);
    let uniqueTableKey = baseKey;
    let counter = 2;
    while (usedTableKeys.has(uniqueTableKey.toLowerCase())) {
      uniqueTableKey = `${baseKey}_${counter++}`;
    }

    const colNorm = normalizeChildColumns(data.columns);
    if (colNorm.error) {
      return res.status(400).json({ error: colNorm.error });
    }
    for (const col of colNorm.columns) {
      if (col.colType === 'lookup' && col.lookupConfig?.targetSource) {
        const err = await validateLookupTarget(cid, col.lookupConfig.targetSource, mod.moduleKey);
        if (err) return res.status(400).json({ error: `Column "${col.label}": ${err}` });
      }
    }

    const candidateTable: CustomModuleChildTableDef = {
      id: 0,
      companyId: cid,
      moduleId,
      tableKey: uniqueTableKey,
      title: data.title.trim(),
      description: data.description ?? null,
      sortOrder: existingTables.reduce((m, t) => Math.max(m, t.sortOrder), 0) + 1,
      minRows: data.minRows,
      maxRows: data.maxRows,
      columns: colNorm.columns,
      showInEntry: data.showInEntry,
      showInPrint: data.showInPrint,
      status: 'active',
    };

    const formulaErr = validateModuleFormulasOrError({
      fields: existingFields,
      childTables: [...existingTables, candidateTable],
    });
    if (formulaErr) {
      return res.status(400).json({ error: formulaErr });
    }

    const [created] = await db
      .insert(customModuleChildTables)
      .values({
        companyId: cid,
        moduleId,
        tableKey: candidateTable.tableKey,
        title: candidateTable.title,
        description: candidateTable.description,
        sortOrder: data.sortOrder ?? candidateTable.sortOrder,
        minRows: candidateTable.minRows,
        maxRows: candidateTable.maxRows,
        columns: candidateTable.columns as unknown as Array<Record<string, unknown>>,
        showInEntry: candidateTable.showInEntry,
        showInPrint: candidateTable.showInPrint,
        status: 'active',
      })
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'custom_module_child_table',
      entityId: created.id,
      summary: `Added child table "${created.title}" (${created.tableKey}) with ${colNorm.columns.length} columns to "${mod.name}"`,
      changes: { after: { tableKey: created.tableKey, title: created.title, columns: colNorm.columns } },
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid child table configuration' });
    }
    console.error('[DevTools API] POST child-table error:', error);
    res.status(500).json({ error: 'Failed to create child table' });
  }
});

devToolsRouter.put('/modules/:id/child-tables/:tableId', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    const tableId = Number(req.params.tableId);
    if (!Number.isInteger(moduleId) || !Number.isInteger(tableId)) {
      return res.status(400).json({ error: 'Invalid module or child table ID' });
    }
    const data = childTableSchema.parse(req.body);
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const [existing] = await db
      .select()
      .from(customModuleChildTables)
      .where(
        and(
          eq(customModuleChildTables.id, tableId),
          eq(customModuleChildTables.moduleId, moduleId),
          eq(customModuleChildTables.companyId, cid)
        )
      )
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Child table not found' });

    const colNorm = normalizeChildColumns(data.columns);
    if (colNorm.error) {
      return res.status(400).json({ error: colNorm.error });
    }
    for (const col of colNorm.columns) {
      if (col.colType === 'lookup' && col.lookupConfig?.targetSource) {
        const err = await validateLookupTarget(cid, col.lookupConfig.targetSource, mod.moduleKey);
        if (err) return res.status(400).json({ error: `Column "${col.label}": ${err}` });
      }
    }

    const [allTables, allFields] = await Promise.all([
      loadChildTablesForModules(cid, [moduleId], true),
      db
        .select()
        .from(customModuleFields)
        .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.moduleId, moduleId))),
    ]);

    const nextStatus = data.status || (existing.status as 'active' | 'archived');
    const candidateTables = allTables.map((t) =>
      t.id === tableId
        ? {
            ...t,
            title: data.title.trim(),
            description: data.description ?? null,
            sortOrder: data.sortOrder ?? t.sortOrder,
            minRows: data.minRows,
            maxRows: data.maxRows,
            columns: colNorm.columns,
            showInEntry: data.showInEntry,
            showInPrint: data.showInPrint,
            status: nextStatus,
          }
        : t
    );

    const formulaErr = validateModuleFormulasOrError({
      fields: allFields,
      childTables: candidateTables,
    });
    if (formulaErr) {
      return res.status(400).json({ error: formulaErr });
    }

    const [updated] = await db
      .update(customModuleChildTables)
      .set({
        title: data.title.trim(),
        description: data.description ?? null,
        sortOrder: data.sortOrder ?? existing.sortOrder,
        minRows: data.minRows,
        maxRows: data.maxRows,
        columns: colNorm.columns as unknown as Array<Record<string, unknown>>,
        showInEntry: data.showInEntry,
        showInPrint: data.showInPrint,
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(customModuleChildTables.id, tableId),
          eq(customModuleChildTables.moduleId, moduleId),
          eq(customModuleChildTables.companyId, cid)
        )
      )
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'custom_module_child_table',
      entityId: updated.id,
      summary: `Updated child table "${updated.title}" in custom module "${mod.name}"`,
      changes: {
        before: { title: existing.title, status: existing.status, columns: existing.columns },
        after: { title: updated.title, status: updated.status, columns: updated.columns },
      },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid child table update' });
    }
    console.error('[DevTools API] PUT child-table error:', error);
    res.status(500).json({ error: 'Failed to update child table' });
  }
});

devToolsRouter.delete('/modules/:id/child-tables/:tableId', async (req: AuthRequest, res) => {
  try {
    const moduleId = Number(req.params.id);
    const tableId = Number(req.params.tableId);
    if (!Number.isInteger(moduleId) || !Number.isInteger(tableId)) {
      return res.status(400).json({ error: 'Invalid ID' });
    }
    const cid = req.companyId!;

    const [mod] = await db
      .select()
      .from(customModules)
      .where(and(eq(customModules.id, moduleId), eq(customModules.companyId, cid)))
      .limit(1);
    if (!mod) return res.status(404).json({ error: 'Custom module not found' });

    const [table] = await db
      .select()
      .from(customModuleChildTables)
      .where(
        and(
          eq(customModuleChildTables.id, tableId),
          eq(customModuleChildTables.moduleId, moduleId),
          eq(customModuleChildTables.companyId, cid)
        )
      )
      .limit(1);
    if (!table) return res.status(404).json({ error: 'Child table not found' });

    const existingRows = await db
      .select({ id: customModuleChildRows.id })
      .from(customModuleChildRows)
      .where(
        and(
          eq(customModuleChildRows.companyId, cid),
          eq(customModuleChildRows.childTableId, tableId)
        )
      )
      .limit(1);

    let mode: 'archived' | 'deleted' = 'archived';
    let resultTable = table;

    if (existingRows.length > 0) {
      const [archived] = await db
        .update(customModuleChildTables)
        .set({ status: 'archived', updatedAt: new Date() })
        .where(eq(customModuleChildTables.id, tableId))
        .returning();
      resultTable = archived;
    } else {
      await db.delete(customModuleChildTables).where(eq(customModuleChildTables.id, tableId));
      mode = 'deleted';
    }

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: mode === 'deleted' ? 'DELETE' : 'UPDATE',
      entityType: 'custom_module_child_table',
      entityId: table.id,
      summary:
        mode === 'archived'
          ? `Safely archived child table "${table.title}" in "${mod.name}" (saved child rows preserved)`
          : `Removed unused child table "${table.title}" from "${mod.name}"`,
    });

    res.json({ mode, childTable: resultTable });
  } catch (error) {
    console.error('[DevTools API] DELETE child-table error:', error);
    res.status(500).json({ error: 'Failed to archive or delete child table' });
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
        canUploadAttachments: isOwnerMember ? true : Boolean(p?.canUploadAttachments),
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
          canUploadAttachments: z.boolean().default(false),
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
        const effectiveView =
          row.canView ||
          row.canCreate ||
          row.canEdit ||
          row.canDelete ||
          row.canPrint ||
          row.canExport ||
          row.canUploadAttachments;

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
            canUploadAttachments: row.canUploadAttachments,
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
              canUploadAttachments: row.canUploadAttachments,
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
          canUploadAttachments: p.canUploadAttachments,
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

// ============================================================================
// PHASE 2: EXISTING BUILT-IN MODULE CUSTOMIZER (COMPANY-ISOLATED & VERSIONED)
// ============================================================================
const VALID_BUILTIN_KEYS = new Set<string>(ERP_FORM_MODULES.map((m) => m.key));

function isValidBuiltinModuleKey(val: string): val is ErpFormModuleKey {
  return VALID_BUILTIN_KEYS.has(val);
}



const builtinCustomizationPayloadSchema = z.object({
  syncEditWithEntry: z.boolean().default(true),
  entryConfig: builtinEntryLayoutSchema,
  editConfig: builtinEntryLayoutSchema,
  printConfig: builtinPrintLayoutSchema,
  listConfig: builtinListLayoutSchema,
  autoFillConfig: z
    .object({
      rules: z.array(builtinAutoFillRuleSchema).default([]),
    })
    .default({ rules: [] }),
  summary: z.string().trim().max(240).optional(),
});

function formatBuiltinFormTemplate(
  row: typeof formConfigs.$inferSelect,
  moduleKey: ErpFormModuleKey
): FormLayoutTemplate {
  const entryConfig = mergeMissingSystemFields(
    row.entryConfig as unknown as EntryLayoutConfig,
    moduleKey
  );
  const editConfig = mergeMissingSystemFields(
    row.editConfig as unknown as EntryLayoutConfig,
    moduleKey
  );
  const printConfig = applyCorePrintProtections(
    row.printConfig as unknown as PrintLayoutConfig,
    moduleKey
  );
  return {
    id: row.id,
    companyId: row.companyId,
    moduleKey,
    templateKey: row.templateKey,
    name: row.name,
    description: row.description,
    isSystemPreset: row.isSystemPreset,
    isActive: row.isActive,
    syncEditWithEntry: row.syncEditWithEntry,
    entryConfig,
    editConfig,
    printConfig,
    listConfig: mergeMissingListColumns(
      row.listConfig as unknown as ListLayoutConfig | null | undefined,
      moduleKey,
      entryConfig,
      editConfig
    ),
    createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : undefined,
  };
}

function buildFactorySystemDefaultTemplate(
  moduleKey: ErpFormModuleKey,
  companyId: number,
  systemRowId = 0
): FormLayoutTemplate {
  const def = buildDefaultTemplatesForModule(moduleKey)[0];
  return {
    id: systemRowId,
    companyId,
    moduleKey,
    templateKey: def.templateKey,
    name: def.name,
    description: def.description,
    isSystemPreset: true,
    isActive: true,
    syncEditWithEntry: def.syncEditWithEntry,
    entryConfig: cloneDeep(def.entryConfig),
    editConfig: cloneDeep(def.editConfig),
    printConfig: cloneDeep(def.printConfig),
    listConfig: cloneDeep(def.listConfig),
  };
}

function countCustomFieldsInLayout(
  entryConfig?: EntryLayoutConfig | null,
  editConfig?: EntryLayoutConfig | null
): number {
  const keys = new Set<string>();
  for (const cfg of [entryConfig, editConfig]) {
    for (const f of cfg?.fields || []) {
      if (f.isCustom || f.key.startsWith('cf_')) keys.add(f.key);
    }
  }
  return keys.size;
}

function normalizeBuiltinConfigs(
  moduleKey: ErpFormModuleKey,
  input: z.infer<typeof builtinCustomizationPayloadSchema>
):
  | {
      ok: true;
      syncEditWithEntry: boolean;
      entryConfig: EntryLayoutConfig;
      editConfig: EntryLayoutConfig;
      printConfig: PrintLayoutConfig;
      listConfig: ListLayoutConfig;
      autoFillRules: BuiltinAutoFillRule[];
    }
  | { ok: false; error: string } {
  const syncEdit = Boolean(input.syncEditWithEntry);
  const rawEdit = syncEdit ? input.entryConfig : input.editConfig;
  const check = validateProtectedFormTemplate(moduleKey, {
    entryConfig: input.entryConfig as EntryLayoutConfig,
    editConfig: rawEdit as EntryLayoutConfig,
    printConfig: input.printConfig as PrintLayoutConfig,
    syncEditWithEntry: syncEdit,
  });
  if (!check.valid) {
    return { ok: false, error: check.error || 'Core field protection check failed.' };
  }

  const autoFillRules = (input.autoFillConfig?.rules || []) as BuiltinAutoFillRule[];
  const normEntry = applyCoreFieldProtections(
    { ...(input.entryConfig as EntryLayoutConfig), autoFillRules },
    moduleKey
  );
  const normEdit = applyCoreFieldProtections(
    {
      ...((syncEdit ? input.entryConfig : rawEdit) as EntryLayoutConfig),
      autoFillRules,
    },
    moduleKey
  );
  const normPrint = applyCorePrintProtections(input.printConfig as PrintLayoutConfig, moduleKey);
  const normList = mergeMissingListColumns(
    input.listConfig as ListLayoutConfig,
    moduleKey,
    normEntry,
    normEdit
  );

  return {
    ok: true,
    syncEditWithEntry: syncEdit,
    entryConfig: normEntry,
    editConfig: syncEdit ? cloneDeep(normEntry) : normEdit,
    printConfig: normPrint,
    listConfig: normList,
    autoFillRules,
  };
}

async function loadBuiltinModuleDetail(
  companyId: number,
  moduleKey: ErpFormModuleKey
): Promise<BuiltinModuleDetailPayload> {
  await ensureModuleSystemPresets(companyId, moduleKey);

  const [configRows, draftRows, versionRows] = await Promise.all([
    db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, companyId), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isActive), asc(formConfigs.id)),
    db
      .select()
      .from(builtinModuleCustomDrafts)
      .where(
        and(
          eq(builtinModuleCustomDrafts.companyId, companyId),
          eq(builtinModuleCustomDrafts.moduleKey, moduleKey)
        )
      )
      .limit(1),
    db
      .select({
        id: builtinModuleCustomVersions.id,
        companyId: builtinModuleCustomVersions.companyId,
        moduleKey: builtinModuleCustomVersions.moduleKey,
        versionNumber: builtinModuleCustomVersions.versionNumber,
        actionType: builtinModuleCustomVersions.actionType,
        summary: builtinModuleCustomVersions.summary,
        syncEditWithEntry: builtinModuleCustomVersions.syncEditWithEntry,
        entryConfig: builtinModuleCustomVersions.entryConfig,
        editConfig: builtinModuleCustomVersions.editConfig,
        printConfig: builtinModuleCustomVersions.printConfig,
        listConfig: builtinModuleCustomVersions.listConfig,
        autoFillConfig: builtinModuleCustomVersions.autoFillConfig,
        publishedBy: builtinModuleCustomVersions.publishedBy,
        publishedByName: users.fullName,
        publishedAt: builtinModuleCustomVersions.publishedAt,
      })
      .from(builtinModuleCustomVersions)
      .leftJoin(users, eq(builtinModuleCustomVersions.publishedBy, users.id))
      .where(
        and(
          eq(builtinModuleCustomVersions.companyId, companyId),
          eq(builtinModuleCustomVersions.moduleKey, moduleKey)
        )
      )
      .orderBy(desc(builtinModuleCustomVersions.versionNumber)),
  ]);

  const activeRow =
    configRows.find((r) => r.isActive) ||
    configRows.find((r) => r.templateKey === 'current') ||
    configRows[0];
  const systemCurrentRow = configRows.find((r) => r.templateKey === 'current');

  const meta = ERP_FORM_MODULES.find((m) => m.key === moduleKey)!;
  const systemDefault = buildFactorySystemDefaultTemplate(
    moduleKey,
    companyId,
    systemCurrentRow?.id || 0
  );
  const liveConfig = activeRow
    ? formatBuiltinFormTemplate(activeRow, moduleKey)
    : cloneDeep(systemDefault);
  const hasCustomPublished = Boolean(activeRow && !activeRow.isSystemPreset);

  const rawDraft = draftRows[0];
  const draft: BuiltinModuleDraft | null = rawDraft
    ? (() => {
        const entryCfg = mergeMissingSystemFields(
          rawDraft.entryConfig as unknown as EntryLayoutConfig,
          moduleKey
        );
        const editCfg = mergeMissingSystemFields(
          rawDraft.editConfig as unknown as EntryLayoutConfig,
          moduleKey
        );
        const printCfg = applyCorePrintProtections(
          rawDraft.printConfig as unknown as PrintLayoutConfig,
          moduleKey
        );
        const listCfg = mergeMissingListColumns(
          rawDraft.listConfig as unknown as ListLayoutConfig,
          moduleKey,
          entryCfg,
          editCfg
        );
        const autoCfg = (rawDraft.autoFillConfig as { rules?: BuiltinAutoFillRule[] } | null) || {
          rules: entryCfg.autoFillRules || [],
        };
        return {
          id: rawDraft.id,
          companyId: rawDraft.companyId,
          moduleKey,
          syncEditWithEntry: rawDraft.syncEditWithEntry,
          entryConfig: { ...entryCfg, autoFillRules: autoCfg.rules || [] },
          editConfig: { ...editCfg, autoFillRules: autoCfg.rules || [] },
          printConfig: printCfg,
          listConfig: listCfg,
          autoFillConfig: { rules: autoCfg.rules || [] },
          updatedBy: rawDraft.updatedBy,
          updatedAt: rawDraft.updatedAt.toISOString(),
        };
      })()
    : null;

  const versions: BuiltinModuleVersion[] = versionRows.map((v) => ({
    id: v.id,
    companyId: v.companyId,
    moduleKey,
    versionNumber: v.versionNumber,
    actionType: (v.actionType as BuiltinModuleVersion['actionType']) || 'publish',
    summary: v.summary,
    syncEditWithEntry: v.syncEditWithEntry,
    entryConfig: v.entryConfig as unknown as EntryLayoutConfig,
    editConfig: v.editConfig as unknown as EntryLayoutConfig,
    printConfig: v.printConfig as unknown as PrintLayoutConfig,
    listConfig: v.listConfig as unknown as ListLayoutConfig,
    autoFillConfig: ((v.autoFillConfig as { rules?: BuiltinAutoFillRule[] } | null) || {
      rules: [],
    }) as { rules: BuiltinAutoFillRule[] },
    publishedBy: v.publishedBy,
    publishedByName: v.publishedByName,
    publishedAt: v.publishedAt.toISOString(),
  }));

  return {
    meta,
    systemDefault,
    liveConfig,
    hasCustomPublished,
    draft,
    versions,
    supportedAutoFillTriggers: getSupportedAutoFillTriggersForModule(moduleKey),
  };
}

devToolsRouter.get('/builtin-modules', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid);

    const [configRows, draftRows, versionRows] = await Promise.all([
      db
        .select()
        .from(formConfigs)
        .where(eq(formConfigs.companyId, cid))
        .orderBy(desc(formConfigs.isActive), asc(formConfigs.id)),
      db
        .select()
        .from(builtinModuleCustomDrafts)
        .where(eq(builtinModuleCustomDrafts.companyId, cid)),
      db
        .select({
          moduleKey: builtinModuleCustomVersions.moduleKey,
          versionNumber: builtinModuleCustomVersions.versionNumber,
          publishedAt: builtinModuleCustomVersions.publishedAt,
        })
        .from(builtinModuleCustomVersions)
        .where(eq(builtinModuleCustomVersions.companyId, cid))
        .orderBy(desc(builtinModuleCustomVersions.versionNumber)),
    ]);

    const draftByMod = new Map(draftRows.map((d) => [d.moduleKey, d]));

    const summaries: BuiltinModuleSummary[] = ERP_FORM_MODULES.map((meta) => {
      const modConfigs = configRows.filter((r) => r.moduleKey === meta.key);
      const active =
        modConfigs.find((r) => r.isActive) ||
        modConfigs.find((r) => r.templateKey === 'current') ||
        modConfigs[0];
      const modVersions = versionRows.filter((v) => v.moduleKey === meta.key);
      const draft = draftByMod.get(meta.key);

      const liveEntry = active?.entryConfig as unknown as EntryLayoutConfig | undefined;
      const liveEdit = active?.editConfig as unknown as EntryLayoutConfig | undefined;
      const liveAutoFillRules = liveEntry?.autoFillRules || [];
      const formulaKeys = new Set(
        [...(liveEntry?.fields || []), ...(liveEdit?.fields || [])]
          .filter((f) => Boolean(f.formulaExpression?.trim()) || f.fieldType === 'formula')
          .map((f) => f.key)
      );
      const conditionalCount = (liveEntry?.conditionalRules || []).length;

      return {
        moduleKey: meta.key,
        label: meta.label,
        category: meta.category,
        description: meta.description,
        supportsPrintPdf: meta.supportsPrintPdf,
        hasCustomPublished: Boolean(active && !active.isSystemPreset),
        hasDraft: Boolean(draft),
        versionCount: modVersions.length,
        latestVersionNumber: modVersions[0]?.versionNumber || 0,
        customFieldCount: countCustomFieldsInLayout(liveEntry, liveEdit),
        autoFillRuleCount: liveAutoFillRules.length,
        formulaCount: formulaKeys.size,
        conditionalRuleCount: conditionalCount,
        lastPublishedAt: modVersions[0]?.publishedAt?.toISOString() ?? null,
        draftUpdatedAt: draft?.updatedAt?.toISOString() ?? null,
      };
    });

    res.json(summaries);
  } catch (error) {
    console.error('[DevTools API] GET /builtin-modules error:', error);
    res.status(500).json({ error: 'Failed to load built-in ERP modules' });
  }
});

devToolsRouter.get('/builtin-modules/:moduleKey', async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidBuiltinModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported built-in ERP module key' });
    }
    const detail = await loadBuiltinModuleDetail(req.companyId!, moduleKey);
    res.json(detail);
  } catch (error) {
    console.error('[DevTools API] GET /builtin-modules/:moduleKey error:', error);
    res.status(500).json({ error: 'Failed to load built-in module configuration' });
  }
});

devToolsRouter.put('/builtin-modules/:moduleKey/draft', async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidBuiltinModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported built-in ERP module key' });
    }
    const parsed = builtinCustomizationPayloadSchema.parse(req.body);
    const norm = normalizeBuiltinConfigs(moduleKey, parsed);
    if (!norm.ok) {
      return res.status(400).json({ error: norm.error });
    }
    const cid = req.companyId!;

    await db
      .insert(builtinModuleCustomDrafts)
      .values({
        companyId: cid,
        moduleKey,
        syncEditWithEntry: norm.syncEditWithEntry,
        entryConfig: norm.entryConfig as unknown as Record<string, unknown>,
        editConfig: norm.editConfig as unknown as Record<string, unknown>,
        printConfig: norm.printConfig as unknown as Record<string, unknown>,
        listConfig: norm.listConfig as unknown as Record<string, unknown>,
        autoFillConfig: { rules: norm.autoFillRules } as unknown as Record<string, unknown>,
        updatedBy: req.dbUser!.id,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [builtinModuleCustomDrafts.companyId, builtinModuleCustomDrafts.moduleKey],
        set: {
          syncEditWithEntry: norm.syncEditWithEntry,
          entryConfig: norm.entryConfig as unknown as Record<string, unknown>,
          editConfig: norm.editConfig as unknown as Record<string, unknown>,
          printConfig: norm.printConfig as unknown as Record<string, unknown>,
          listConfig: norm.listConfig as unknown as Record<string, unknown>,
          autoFillConfig: { rules: norm.autoFillRules } as unknown as Record<string, unknown>,
          updatedBy: req.dbUser!.id,
          updatedAt: new Date(),
        },
      });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'SAVE_DRAFT',
      entityType: 'builtin_module_custom',
      summary: `Saved unpublished customization draft for built-in module "${moduleKey}"`,
    });

    const detail = await loadBuiltinModuleDetail(cid, moduleKey);
    res.json(detail);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid draft configuration payload' });
    }
    console.error('[DevTools API] PUT /builtin-modules/:moduleKey/draft error:', error);
    res.status(500).json({ error: 'Failed to save draft configuration' });
  }
});

devToolsRouter.delete('/builtin-modules/:moduleKey/draft', async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidBuiltinModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported built-in ERP module key' });
    }
    const cid = req.companyId!;

    await db
      .delete(builtinModuleCustomDrafts)
      .where(
        and(
          eq(builtinModuleCustomDrafts.companyId, cid),
          eq(builtinModuleCustomDrafts.moduleKey, moduleKey)
        )
      );

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DISCARD_DRAFT',
      entityType: 'builtin_module_custom',
      summary: `Discarded unpublished draft for built-in module "${moduleKey}"`,
    });

    const detail = await loadBuiltinModuleDetail(cid, moduleKey);
    res.json(detail);
  } catch (error) {
    console.error('[DevTools API] DELETE draft error:', error);
    res.status(500).json({ error: 'Failed to discard draft' });
  }
});

devToolsRouter.post('/builtin-modules/:moduleKey/publish', async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidBuiltinModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported built-in ERP module key' });
    }
    const cid = req.companyId!;
    const meta = ERP_FORM_MODULES.find((m) => m.key === moduleKey)!;

    let payloadInput: z.infer<typeof builtinCustomizationPayloadSchema>;
    if (req.body && req.body.entryConfig) {
      payloadInput = builtinCustomizationPayloadSchema.parse(req.body);
    } else {
      const [existingDraft] = await db
        .select()
        .from(builtinModuleCustomDrafts)
        .where(
          and(
            eq(builtinModuleCustomDrafts.companyId, cid),
            eq(builtinModuleCustomDrafts.moduleKey, moduleKey)
          )
        )
        .limit(1);
      if (!existingDraft) {
        return res.status(400).json({ error: 'No draft or customization payload supplied to publish.' });
      }
      payloadInput = builtinCustomizationPayloadSchema.parse({
        syncEditWithEntry: existingDraft.syncEditWithEntry,
        entryConfig: existingDraft.entryConfig,
        editConfig: existingDraft.editConfig,
        printConfig: existingDraft.printConfig,
        listConfig: existingDraft.listConfig,
        autoFillConfig: existingDraft.autoFillConfig,
        summary: req.body?.summary,
      });
    }

    const norm = normalizeBuiltinConfigs(moduleKey, payloadInput);
    if (!norm.ok) {
      return res.status(400).json({ error: norm.error });
    }

    await ensureModuleSystemPresets(cid, moduleKey);

    const publishedSummary =
      payloadInput.summary?.trim() ||
      `Published ${meta.label} customization (${countCustomFieldsInLayout(
        norm.entryConfig,
        norm.editConfig
      )} custom field(s), ${norm.autoFillRules.length} auto-fill rule(s))`;

    const versionRow = await db.transaction(async (tx) => {
      // Mark existing company templates for this module inactive (system presets stay intact!)
      await tx
        .update(formConfigs)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)));

      // Upsert company-specific 'owner_customized' template without mutating isSystemPreset rows
      await tx
        .insert(formConfigs)
        .values({
          companyId: cid,
          moduleKey,
          templateKey: 'owner_customized',
          name: `${meta.label} (Company Customized)`,
          description: publishedSummary,
          isSystemPreset: false,
          isActive: true,
          syncEditWithEntry: norm.syncEditWithEntry,
          entryConfig: norm.entryConfig as unknown as Record<string, unknown>,
          editConfig: norm.editConfig as unknown as Record<string, unknown>,
          printConfig: norm.printConfig as unknown as Record<string, unknown>,
          listConfig: norm.listConfig as unknown as Record<string, unknown>,
          createdBy: req.dbUser!.id,
        })
        .onConflictDoUpdate({
          target: [formConfigs.companyId, formConfigs.moduleKey, formConfigs.templateKey],
          set: {
            name: `${meta.label} (Company Customized)`,
            description: publishedSummary,
            isActive: true,
            syncEditWithEntry: norm.syncEditWithEntry,
            entryConfig: norm.entryConfig as unknown as Record<string, unknown>,
            editConfig: norm.editConfig as unknown as Record<string, unknown>,
            printConfig: norm.printConfig as unknown as Record<string, unknown>,
            listConfig: norm.listConfig as unknown as Record<string, unknown>,
            updatedAt: new Date(),
          },
        });

      const [maxRow] = await tx
        .select({
          maxVer: sql<number>`coalesce(max(${builtinModuleCustomVersions.versionNumber}), 0)::int`,
        })
        .from(builtinModuleCustomVersions)
        .where(
          and(
            eq(builtinModuleCustomVersions.companyId, cid),
            eq(builtinModuleCustomVersions.moduleKey, moduleKey)
          )
        );
      const nextVer = Number(maxRow?.maxVer || 0) + 1;

      const [ver] = await tx
        .insert(builtinModuleCustomVersions)
        .values({
          companyId: cid,
          moduleKey,
          versionNumber: nextVer,
          actionType: 'publish',
          summary: publishedSummary,
          syncEditWithEntry: norm.syncEditWithEntry,
          entryConfig: norm.entryConfig as unknown as Record<string, unknown>,
          editConfig: norm.editConfig as unknown as Record<string, unknown>,
          printConfig: norm.printConfig as unknown as Record<string, unknown>,
          listConfig: norm.listConfig as unknown as Record<string, unknown>,
          autoFillConfig: { rules: norm.autoFillRules } as unknown as Record<string, unknown>,
          publishedBy: req.dbUser!.id,
        })
        .returning();

      await tx
        .delete(builtinModuleCustomDrafts)
        .where(
          and(
            eq(builtinModuleCustomDrafts.companyId, cid),
            eq(builtinModuleCustomDrafts.moduleKey, moduleKey)
          )
        );

      return ver;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'PUBLISH',
      entityType: 'builtin_module_custom',
      entityId: versionRow.id,
      summary: `Published v${versionRow.versionNumber} for ${meta.label}: ${publishedSummary}`,
    });

    const detail = await loadBuiltinModuleDetail(cid, moduleKey);
    res.json(detail);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid publish configuration' });
    }
    console.error('[DevTools API] POST /builtin-modules/:moduleKey/publish error:', error);
    res.status(500).json({ error: 'Failed to publish customization' });
  }
});

devToolsRouter.post('/builtin-modules/:moduleKey/rollback/:versionId', async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    const versionId = Number(req.params.versionId);
    if (!isValidBuiltinModuleKey(moduleKey) || !Number.isInteger(versionId)) {
      return res.status(400).json({ error: 'Invalid module key or version ID' });
    }
    const cid = req.companyId!;
    const meta = ERP_FORM_MODULES.find((m) => m.key === moduleKey)!;

    const [targetVer] = await db
      .select()
      .from(builtinModuleCustomVersions)
      .where(
        and(
          eq(builtinModuleCustomVersions.id, versionId),
          eq(builtinModuleCustomVersions.companyId, cid),
          eq(builtinModuleCustomVersions.moduleKey, moduleKey)
        )
      )
      .limit(1);

    if (!targetVer) {
      return res.status(404).json({ error: 'Target version snapshot was not found for this company.' });
    }

    const autoRules = ((targetVer.autoFillConfig as { rules?: BuiltinAutoFillRule[] } | null)?.rules ||
      []) as BuiltinAutoFillRule[];
    const normEntry = applyCoreFieldProtections(
      mergeMissingSystemFields(targetVer.entryConfig as unknown as EntryLayoutConfig, moduleKey),
      moduleKey
    );
    normEntry.autoFillRules = autoRules;
    const normEdit = applyCoreFieldProtections(
      mergeMissingSystemFields(targetVer.editConfig as unknown as EntryLayoutConfig, moduleKey),
      moduleKey
    );
    normEdit.autoFillRules = autoRules;
    const normPrint = applyCorePrintProtections(
      targetVer.printConfig as unknown as PrintLayoutConfig,
      moduleKey
    );
    const normList = mergeMissingListColumns(
      targetVer.listConfig as unknown as ListLayoutConfig,
      moduleKey,
      normEntry,
      normEdit
    );

    await ensureModuleSystemPresets(cid, moduleKey);
    const rollbackSummary = `Rolled back to v${targetVer.versionNumber} (${targetVer.summary})`;

    const createdVersion = await db.transaction(async (tx) => {
      await tx
        .update(formConfigs)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)));

      await tx
        .insert(formConfigs)
        .values({
          companyId: cid,
          moduleKey,
          templateKey: 'owner_customized',
          name: `${meta.label} (Company Customized)`,
          description: rollbackSummary,
          isSystemPreset: false,
          isActive: true,
          syncEditWithEntry: targetVer.syncEditWithEntry,
          entryConfig: normEntry as unknown as Record<string, unknown>,
          editConfig: (targetVer.syncEditWithEntry ? normEntry : normEdit) as unknown as Record<
            string,
            unknown
          >,
          printConfig: normPrint as unknown as Record<string, unknown>,
          listConfig: normList as unknown as Record<string, unknown>,
          createdBy: req.dbUser!.id,
        })
        .onConflictDoUpdate({
          target: [formConfigs.companyId, formConfigs.moduleKey, formConfigs.templateKey],
          set: {
            description: rollbackSummary,
            isActive: true,
            syncEditWithEntry: targetVer.syncEditWithEntry,
            entryConfig: normEntry as unknown as Record<string, unknown>,
            editConfig: (targetVer.syncEditWithEntry ? normEntry : normEdit) as unknown as Record<
              string,
              unknown
            >,
            printConfig: normPrint as unknown as Record<string, unknown>,
            listConfig: normList as unknown as Record<string, unknown>,
            updatedAt: new Date(),
          },
        });

      const [maxRow] = await tx
        .select({
          maxVer: sql<number>`coalesce(max(${builtinModuleCustomVersions.versionNumber}), 0)::int`,
        })
        .from(builtinModuleCustomVersions)
        .where(
          and(
            eq(builtinModuleCustomVersions.companyId, cid),
            eq(builtinModuleCustomVersions.moduleKey, moduleKey)
          )
        );
      const nextVer = Number(maxRow?.maxVer || 0) + 1;

      const [ver] = await tx
        .insert(builtinModuleCustomVersions)
        .values({
          companyId: cid,
          moduleKey,
          versionNumber: nextVer,
          actionType: 'rollback',
          summary: rollbackSummary,
          syncEditWithEntry: targetVer.syncEditWithEntry,
          entryConfig: normEntry as unknown as Record<string, unknown>,
          editConfig: (targetVer.syncEditWithEntry ? normEntry : normEdit) as unknown as Record<
            string,
            unknown
          >,
          printConfig: normPrint as unknown as Record<string, unknown>,
          listConfig: normList as unknown as Record<string, unknown>,
          autoFillConfig: { rules: autoRules } as unknown as Record<string, unknown>,
          publishedBy: req.dbUser!.id,
        })
        .returning();

      await tx
        .delete(builtinModuleCustomDrafts)
        .where(
          and(
            eq(builtinModuleCustomDrafts.companyId, cid),
            eq(builtinModuleCustomDrafts.moduleKey, moduleKey)
          )
        );

      return ver;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'ROLLBACK',
      entityType: 'builtin_module_custom',
      entityId: createdVersion.id,
      summary: `${meta.label}: ${rollbackSummary}`,
    });

    const detail = await loadBuiltinModuleDetail(cid, moduleKey);
    res.json(detail);
  } catch (error) {
    console.error('[DevTools API] POST rollback error:', error);
    res.status(500).json({ error: 'Failed to roll back module customization' });
  }
});

devToolsRouter.post('/builtin-modules/:moduleKey/reset', async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidBuiltinModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported built-in ERP module key' });
    }
    const cid = req.companyId!;
    const meta = ERP_FORM_MODULES.find((m) => m.key === moduleKey)!;

    await ensureModuleSystemPresets(cid, moduleKey);
    const factoryDef = buildDefaultTemplatesForModule(moduleKey)[0];

    const versionRow = await db.transaction(async (tx) => {
      await tx
        .update(formConfigs)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)));

      await tx
        .update(formConfigs)
        .set({
          name: factoryDef.name,
          description: factoryDef.description,
          isActive: true,
          syncEditWithEntry: factoryDef.syncEditWithEntry,
          entryConfig: cloneDeep(factoryDef.entryConfig) as unknown as Record<string, unknown>,
          editConfig: cloneDeep(factoryDef.editConfig) as unknown as Record<string, unknown>,
          printConfig: cloneDeep(factoryDef.printConfig) as unknown as Record<string, unknown>,
          listConfig: cloneDeep(factoryDef.listConfig) as unknown as Record<string, unknown>,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(formConfigs.companyId, cid),
            eq(formConfigs.moduleKey, moduleKey),
            eq(formConfigs.templateKey, 'current')
          )
        );

      await tx
        .delete(builtinModuleCustomDrafts)
        .where(
          and(
            eq(builtinModuleCustomDrafts.companyId, cid),
            eq(builtinModuleCustomDrafts.moduleKey, moduleKey)
          )
        );

      const [maxRow] = await tx
        .select({
          maxVer: sql<number>`coalesce(max(${builtinModuleCustomVersions.versionNumber}), 0)::int`,
        })
        .from(builtinModuleCustomVersions)
        .where(
          and(
            eq(builtinModuleCustomVersions.companyId, cid),
            eq(builtinModuleCustomVersions.moduleKey, moduleKey)
          )
        );
      const nextVer = Number(maxRow?.maxVer || 0) + 1;

      const [ver] = await tx
        .insert(builtinModuleCustomVersions)
        .values({
          companyId: cid,
          moduleKey,
          versionNumber: nextVer,
          actionType: 'reset',
          summary: `Reset ${meta.label} to Factory System Default`,
          syncEditWithEntry: factoryDef.syncEditWithEntry,
          entryConfig: cloneDeep(factoryDef.entryConfig) as unknown as Record<string, unknown>,
          editConfig: cloneDeep(factoryDef.editConfig) as unknown as Record<string, unknown>,
          printConfig: cloneDeep(factoryDef.printConfig) as unknown as Record<string, unknown>,
          listConfig: cloneDeep(factoryDef.listConfig) as unknown as Record<string, unknown>,
          autoFillConfig: { rules: [] } as unknown as Record<string, unknown>,
          publishedBy: req.dbUser!.id,
        })
        .returning();

      return ver;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'RESET',
      entityType: 'builtin_module_custom',
      entityId: versionRow.id,
      summary: `Reset ${meta.label} (${moduleKey}) to Factory System Default (v${versionRow.versionNumber})`,
    });

    const detail = await loadBuiltinModuleDetail(cid, moduleKey);
    res.json(detail);
  } catch (error) {
    console.error('[DevTools API] POST reset error:', error);
    res.status(500).json({ error: 'Failed to reset built-in module to factory default' });
  }
});

// ==================== SMART RULE ASSISTANT (GEMINI NL -> DRAFT CONFIG) ====================
const smartAssistantRequestSchema = z.object({
  moduleKey: z.string().refine(isValidBuiltinModuleKey, 'Unsupported built-in ERP module key'),
  prompt: z.string().trim().min(4, 'Describe the field, formula, auto-fetch, or rule you want to build').max(1500),
  sections: z
    .array(z.object({ id: z.string(), title: z.string() }))
    .optional()
    .default([]),
  currentFields: z
    .array(
      z.object({
        key: z.string(),
        label: z.string(),
        fieldType: z.string(),
        sectionId: z.string().optional(),
      })
    )
    .optional()
    .default([]),
});

devToolsRouter.post('/smart-assistant', async (req: AuthRequest, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        error:
          'Smart Rule Assistant requires a configured Gemini API key (GEMINI_API_KEY) on the server.',
      });
    }

    const input = smartAssistantRequestSchema.parse(req.body);
    const modKey = input.moduleKey as ErpFormModuleKey;
    const modMeta = ERP_FORM_MODULES.find((m) => m.key === modKey)!;
    const triggers = getSupportedAutoFillTriggersForModule(modKey);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const systemContext = {
      moduleKey: modKey,
      moduleLabel: modMeta.label,
      sections: input.sections,
      existingFields: input.currentFields,
      availableAutoFillTriggers: triggers.map((t) => ({
        triggerField: t.triggerField,
        triggerLabel: t.triggerLabel,
        sourceProperties: t.sourceProperties.map((p) => p.key),
      })),
      supportedFieldTypes: [
        'text',
        'textarea',
        'phone',
        'email',
        'url',
        'number',
        'decimal',
        'currency',
        'percentage',
        'date',
        'time',
        'datetime',
        'select',
        'multiselect',
        'radio',
        'checkbox',
        'searchable_select',
        'lookup',
        'formula',
        'autonumber',
        'attachment',
      ],
      formulaFunctions: [
        'ROUND(x, 2)',
        'MIN(a, b)',
        'MAX(a, b)',
        'SUM(a, b, ...)',
        'AVG(a, b, ...)',
        'PERCENT(part, whole)',
        'PCT_OF(base, pct)',
        'COMBINE(a, " - ", b)',
        'DATE_ADD(dateField, days)',
        'DATE_DIFF(endDate, startDate)',
        'IF(cond, thenVal, elseVal)',
      ],
      conditionalOperators: [
        'equals',
        'not_equals',
        'contains',
        'not_contains',
        'gt',
        'gte',
        'lt',
        'lte',
        'is_empty',
        'is_not_empty',
      ],
      conditionalActions: [
        'show',
        'hide',
        'require',
        'optional',
        'lock',
        'unlock',
        'set_value',
        'warn',
        'block_save',
      ],
    };

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                `You are configuring the "${modMeta.label}" ERP module in VahanLedger Transport ERP.\n` +
                `User request: "${input.prompt}"\n\n` +
                `Module metadata JSON:\n${JSON.stringify(systemContext, null, 2)}\n\n` +
                `Rules:\n` +
                `1. Any NEW field you propose MUST use a snake_case key starting with "cf_" (e.g. cf_toll_charges) and valid sectionId from sections.\n` +
                `2. If updating a formula on an existing or newly proposed field, put it in suggestedFields (use existing key for existing custom fields, or create a cf_* formula field).\n` +
                `3. Only reference triggerField and sourceProperty values that exist in availableAutoFillTriggers (or lookup fields).\n` +
                `4. Conditional rules must use valid fieldKey names from existingFields or newly suggestedFields, and clear non-technical warning/block messages.\n` +
                `5. Return concise, practical suggestions strictly matching the JSON schema.`,
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            suggestedFields: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  key: { type: Type.STRING },
                  label: { type: Type.STRING },
                  fieldType: { type: Type.STRING },
                  sectionId: { type: Type.STRING },
                  colSpan: { type: Type.INTEGER },
                  required: { type: Type.BOOLEAN },
                  readOnly: { type: Type.BOOLEAN },
                  placeholder: { type: Type.STRING },
                  helpText: { type: Type.STRING },
                  defaultValue: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  formulaExpression: { type: Type.STRING },
                },
                required: ['key', 'label', 'fieldType'],
              },
            },
            suggestedAutoFillRules: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  triggerField: { type: Type.STRING },
                  sourceProperty: { type: Type.STRING },
                  targetFieldKey: { type: Type.STRING },
                  mode: { type: Type.STRING },
                },
                required: ['triggerField', 'sourceProperty', 'targetFieldKey'],
              },
            },
            suggestedConditionalRules: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  match: { type: Type.STRING },
                  criteria: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        fieldKey: { type: Type.STRING },
                        operator: { type: Type.STRING },
                        value: { type: Type.STRING },
                      },
                      required: ['fieldKey', 'operator'],
                    },
                  },
                  actions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        type: { type: Type.STRING },
                        targetFieldKey: { type: Type.STRING },
                        value: { type: Type.STRING },
                        message: { type: Type.STRING },
                      },
                      required: ['type'],
                    },
                  },
                },
                required: ['name', 'match', 'criteria', 'actions'],
              },
            },
          },
          required: ['summary', 'suggestedFields', 'suggestedAutoFillRules', 'suggestedConditionalRules'],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) {
      return res.status(502).json({ error: 'Assistant returned an empty response. Please rephrase and try again.' });
    }

    const parsedJson = JSON.parse(rawText);
    const defaultSectionId = input.sections[0]?.id || 'main';
    const validSectionIds = new Set(input.sections.map((s) => s.id));
    const existingKeySet = new Set(input.currentFields.map((f) => f.key));

    const cleanFields = Array.isArray(parsedJson.suggestedFields)
      ? parsedJson.suggestedFields
          .filter((f: any) => f && f.label && f.fieldType)
          .map((f: any) => {
            let key = String(f.key || '').trim();
            if (!existingKeySet.has(key)) {
              const slug = slugifyFieldKey(key || String(f.label))
                .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
                .toLowerCase();
              key = slug.startsWith('cf_') ? slug : `cf_${slug}`;
            }
            const rawSpan = Number(f.colSpan || 6);
            const colSpan = ([2, 3, 4, 6, 8, 9, 12].includes(rawSpan) ? rawSpan : 6) as
              | 2
              | 3
              | 4
              | 6
              | 8
              | 9
              | 12;
            const fExpr = f.formulaExpression ? String(f.formulaExpression).trim() : '';
            const formulaValid = fExpr ? validateFormulaSyntax(fExpr).valid : true;
            return {
              key,
              label: String(f.label).slice(0, 120),
              fieldType: String(f.fieldType),
              sectionId: validSectionIds.has(f.sectionId) ? f.sectionId : defaultSectionId,
              colSpan,
              required: Boolean(f.required) && f.fieldType !== 'formula',
              readOnly: Boolean(f.readOnly) || f.fieldType === 'formula',
              placeholder: f.placeholder ? String(f.placeholder).slice(0, 160) : '',
              helpText: f.helpText ? String(f.helpText).slice(0, 220) : '',
              defaultValue: f.defaultValue ? String(f.defaultValue).slice(0, 160) : '',
              options: Array.isArray(f.options)
                ? f.options.map((o: unknown) => String(o).trim()).filter(Boolean)
                : [],
              formulaExpression: formulaValid && fExpr ? fExpr : undefined,
            };
          })
      : [];

    const cleanAutoFill = Array.isArray(parsedJson.suggestedAutoFillRules)
      ? parsedJson.suggestedAutoFillRules
          .filter((r: any) => r && r.triggerField && r.sourceProperty && r.targetFieldKey)
          .map((r: any, idx: number) => ({
            id: `ai_af_${Date.now().toString(36)}_${idx}`,
            enabled: true,
            triggerField: String(r.triggerField),
            sourceProperty: String(r.sourceProperty),
            targetFieldKey: String(r.targetFieldKey),
            mode: r.mode === 'always_overwrite' ? 'always_overwrite' : 'only_when_empty',
          }))
      : [];

    const cleanCondRules = Array.isArray(parsedJson.suggestedConditionalRules)
      ? parsedJson.suggestedConditionalRules
          .filter((r: any) => r && r.name && Array.isArray(r.criteria) && Array.isArray(r.actions))
          .map((r: any, idx: number) => ({
            id: `ai_cond_${Date.now().toString(36)}_${idx}`,
            name: String(r.name).slice(0, 120),
            enabled: true,
            match: r.match === 'any' ? 'any' : 'all',
            criteria: r.criteria.map((c: any) => ({
              fieldKey: String(c.fieldKey || ''),
              operator: String(c.operator || 'equals'),
              value: c.value !== undefined ? String(c.value) : '',
            })),
            actions: r.actions.map((a: any) => ({
              type: String(a.type || 'warn'),
              targetFieldKey: a.targetFieldKey ? String(a.targetFieldKey) : undefined,
              value: a.value !== undefined ? String(a.value) : undefined,
              message: a.message ? String(a.message) : undefined,
            })),
          }))
      : [];

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'SMART_ASSISTANT',
      entityType: 'builtin_module_custom',
      summary: `Generated Smart Rule Assistant proposal for ${modMeta.label}: "${input.prompt.slice(0, 120)}"`,
    });

    res.json({
      summary: String(parsedJson.summary || 'Generated rule suggestions'),
      suggestedFields: cleanFields,
      suggestedAutoFillRules: cleanAutoFill,
      suggestedConditionalRules: cleanCondRules,
    });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid assistant request' });
    }
    console.error('[DevTools API] POST /smart-assistant error:', error);
    res.status(500).json({
      error: error?.message || 'Failed to generate rules with Smart Rule Assistant',
    });
  }
});
