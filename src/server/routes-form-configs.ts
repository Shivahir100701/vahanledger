import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { formConfigs } from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  EntryLayoutConfig,
  ERP_FORM_MODULES,
  ErpFormModuleKey,
  FormLayoutTemplate,
  ListLayoutConfig,
  PrintLayoutConfig,
} from '../shared/form-config-types.ts';
import {
  applyCoreFieldProtections,
  applyCorePrintProtections,
  buildDefaultListConfig,
  buildDefaultTemplatesForModule,
  cloneDeep,
  mergeMissingListColumns,
  mergeMissingSystemFields,
  validateProtectedFormTemplate,
} from '../shared/form-presets.ts';

export const formConfigRouter = Router();

const VALID_MODULE_KEYS = new Set<string>(ERP_FORM_MODULES.map((m) => m.key));

function isValidModuleKey(val: string): val is ErpFormModuleKey {
  return VALID_MODULE_KEYS.has(val);
}

const formSectionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(140),
  order: z.coerce.number().int().min(0),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  spacing: z.enum(['compact', 'normal', 'relaxed']),
  visible: z.boolean(),
});

const formFieldSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  defaultLabel: z.string().trim().min(1).max(120),
  fieldType: z.enum([
    'text',
    'number',
    'date',
    'select',
    'searchable_select',
    'textarea',
    'readonly',
  ]),
  sectionId: z.string().trim().min(1).max(60),
  order: z.coerce.number().int().min(0),
  colSpan: z.union([
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(6),
    z.literal(8),
    z.literal(9),
    z.literal(12),
  ]),
  minHeightPx: z.coerce.number().int().min(28).max(320).optional(),
  align: z.enum(['left', 'center', 'right']),
  visible: z.boolean(),
  required: z.boolean(),
  readOnly: z.boolean().optional(),
  lockedVisible: z.boolean().optional(),
  lockedRequired: z.boolean().optional(),
  placeholder: z.string().max(180).optional(),
  options: z.array(z.string().max(100)).optional(),
  isCustom: z.boolean().optional(),
});

const entryLayoutSchema = z.object({
  formStyleVariant: z.enum(['physical_lr', 'sectioned_modal', 'legacy_matrix', 'standard']),
  sections: z.array(formSectionSchema).min(1),
  fields: z.array(formFieldSchema).min(1),
});

const printSectionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(140),
  order: z.coerce.number().int().min(0),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  visible: z.boolean(),
});

const printFieldSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  sectionId: z.string().trim().min(1).max(60),
  order: z.coerce.number().int().min(0),
  colSpan: z.union([
    z.literal(3),
    z.literal(4),
    z.literal(6),
    z.literal(8),
    z.literal(12),
  ]),
  align: z.enum(['left', 'center', 'right']),
  visible: z.boolean(),
  bold: z.boolean().optional(),
  lockedVisible: z.boolean().optional(),
  isCustom: z.boolean().optional(),
});

const printLayoutSchema = z.object({
  variant: z.enum(['physical_lr', 'sectioned_docket', 'legacy_compact', 'custom']),
  paperSize: z.enum(['A4', 'A5', 'custom']),
  customWidthMm: z.coerce.number().min(80).max(450),
  customHeightMm: z.coerce.number().min(80).max(650),
  orientation: z.enum(['portrait', 'landscape']),
  marginsMm: z.object({
    top: z.coerce.number().min(0).max(50),
    right: z.coerce.number().min(0).max(50),
    bottom: z.coerce.number().min(0).max(50),
    left: z.coerce.number().min(0).max(50),
  }),
  paddingPx: z.coerce.number().min(4).max(48),
  fontSizePt: z.coerce.number().min(7).max(16),
  fontFamily: z.enum(['sans', 'serif', 'mono']),
  borderStyle: z.enum(['solid', 'dashed', 'none']),
  borderWidthPx: z.union([z.literal(1), z.literal(2)]),
  borderColor: z.string().trim().min(3).max(30),
  accentColor: z.string().trim().min(3).max(30),
  showLogo: z.boolean(),
  showSignature: z.boolean(),
  showReceiverSign: z.boolean(),
  showJurisdictionHeader: z.boolean(),
  documentTitle: z.string().trim().max(160),
  headerSubtitle: z.string().trim().max(200),
  footerNote: z.string().max(1000),
  sections: z.array(printSectionSchema),
  fields: z.array(printFieldSchema),
});

const listColumnSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  defaultLabel: z.string().trim().min(1).max(120),
  visible: z.boolean(),
  order: z.coerce.number().int().min(0),
  align: z.enum(['left', 'center', 'right']).optional(),
  lockedVisible: z.boolean().optional(),
  isCustom: z.boolean().optional(),
});

const listLayoutSchema = z.object({
  columns: z.array(listColumnSchema).min(1),
});

function formatTemplateRow(row: typeof formConfigs.$inferSelect): FormLayoutTemplate {
  const modKey = isValidModuleKey(row.moduleKey) ? row.moduleKey : 'loading';
  const entryConfig = mergeMissingSystemFields(row.entryConfig as unknown as EntryLayoutConfig, modKey);
  const editConfig = mergeMissingSystemFields(row.editConfig as unknown as EntryLayoutConfig, modKey);
  const printConfig = applyCorePrintProtections(row.printConfig as unknown as PrintLayoutConfig, modKey);
  return {
    id: row.id,
    companyId: row.companyId,
    moduleKey: modKey,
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
      modKey,
      entryConfig,
      editConfig
    ),
    createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : undefined,
  };
}

export async function ensureModuleSystemPresets(companyId: number, moduleKey?: ErpFormModuleKey) {
  const keys: ErpFormModuleKey[] = moduleKey
    ? [moduleKey]
    : ERP_FORM_MODULES.map((m) => m.key);

  const existing = await db
    .select({
      id: formConfigs.id,
      moduleKey: formConfigs.moduleKey,
      templateKey: formConfigs.templateKey,
      isActive: formConfigs.isActive,
    })
    .from(formConfigs)
    .where(
      moduleKey
        ? and(eq(formConfigs.companyId, companyId), eq(formConfigs.moduleKey, moduleKey))
        : eq(formConfigs.companyId, companyId)
    );

  const existingByPair = new Set(existing.map((r) => `${r.moduleKey}::${r.templateKey}`));
  const activeByModule = new Set(
    existing.filter((r) => r.isActive).map((r) => r.moduleKey)
  );

  for (const mk of keys) {
    const defs = buildDefaultTemplatesForModule(mk);
    const hasActive = activeByModule.has(mk);
    for (const def of defs) {
      const pairKey = `${mk}::${def.templateKey}`;
      if (!existingByPair.has(pairKey)) {
        await db
          .insert(formConfigs)
          .values({
            companyId,
            moduleKey: mk,
            templateKey: def.templateKey,
            name: def.name,
            description: def.description,
            isSystemPreset: def.isSystemPreset,
            isActive: !hasActive && def.isDefaultActive,
            syncEditWithEntry: def.syncEditWithEntry,
            entryConfig: cloneDeep(def.entryConfig) as unknown as Record<string, unknown>,
            editConfig: cloneDeep(def.editConfig) as unknown as Record<string, unknown>,
            printConfig: cloneDeep(def.printConfig) as unknown as Record<string, unknown>,
            listConfig: cloneDeep(def.listConfig) as unknown as Record<string, unknown>,
          })
          .onConflictDoNothing();
        if (!hasActive && def.isDefaultActive) {
          activeByModule.add(mk);
        }
      }
    }
  }
}

// ==================== GET ALL TEMPLATES FOR ACTIVE COMPANY ====================
formConfigRouter.get('/', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(eq(formConfigs.companyId, cid))
      .orderBy(asc(formConfigs.moduleKey), desc(formConfigs.isSystemPreset), asc(formConfigs.id));

    res.json(rows.map(formatTemplateRow));
  } catch (error) {
    console.error('[FormConfig API] GET / error:', error);
    res.status(500).json({ error: 'Failed to load form configurations' });
  }
});

// ==================== GET ACTIVE LAYOUT PER MODULE ====================
formConfigRouter.get('/active', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(eq(formConfigs.companyId, cid))
      .orderBy(desc(formConfigs.isActive), asc(formConfigs.id));

    const result: Record<string, FormLayoutTemplate> = {};
    for (const row of rows) {
      if (!result[row.moduleKey] && (row.isActive || row.templateKey === 'current')) {
        result[row.moduleKey] = formatTemplateRow(row);
      }
    }
    for (const row of rows) {
      if (!result[row.moduleKey]) {
        result[row.moduleKey] = formatTemplateRow(row);
      }
    }

    res.json(result);
  } catch (error) {
    console.error('[FormConfig API] GET /active error:', error);
    res.status(500).json({ error: 'Failed to load active form layouts' });
  }
});

// ==================== GET TEMPLATES FOR A SINGLE MODULE ====================
formConfigRouter.get('/:moduleKey', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid, moduleKey);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isSystemPreset), asc(formConfigs.id));

    res.json(rows.map(formatTemplateRow));
  } catch (error) {
    console.error('[FormConfig API] GET /:moduleKey error:', error);
    res.status(500).json({ error: 'Failed to load module templates' });
  }
});

// ==================== CREATE / DUPLICATE CUSTOM LAYOUT ====================
const createTemplateSchema = z.object({
  moduleKey: z.string().refine(isValidModuleKey, 'Invalid module key'),
  name: z.string().trim().min(2, 'Layout name is required').max(100),
  description: z.string().trim().max(240).optional().nullable(),
  syncEditWithEntry: z.boolean().default(true),
  entryConfig: entryLayoutSchema,
  editConfig: entryLayoutSchema,
  printConfig: printLayoutSchema,
  listConfig: listLayoutSchema.optional(),
  activateImmediately: z.boolean().optional().default(false),
});

formConfigRouter.post('/', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const data = createTemplateSchema.parse(req.body);
    const modKey = data.moduleKey as ErpFormModuleKey;
    const rawEditConfig = data.syncEditWithEntry ? data.entryConfig : data.editConfig;
    const protectionCheck = validateProtectedFormTemplate(modKey, {
      entryConfig: data.entryConfig as EntryLayoutConfig,
      editConfig: rawEditConfig as EntryLayoutConfig,
      printConfig: data.printConfig as PrintLayoutConfig,
      syncEditWithEntry: data.syncEditWithEntry,
    });
    if (!protectionCheck.valid) {
      return res.status(400).json({ error: protectionCheck.error });
    }

    const normalizedEntry = applyCoreFieldProtections(data.entryConfig as EntryLayoutConfig, modKey);
    const normalizedEdit = applyCoreFieldProtections(rawEditConfig as EntryLayoutConfig, modKey);
    const normalizedPrint = applyCorePrintProtections(data.printConfig as PrintLayoutConfig, modKey);

    const slug = data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32);
    const templateKey = `custom_${slug || 'layout'}_${Date.now().toString(36)}`;
    const normalizedListConfig = mergeMissingListColumns(
      data.listConfig,
      modKey,
      normalizedEntry,
      normalizedEdit
    );

    const created = await db.transaction(async (tx) => {
      if (data.activateImmediately) {
        await tx
          .update(formConfigs)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, data.moduleKey)));
      }

      const [row] = await tx
        .insert(formConfigs)
        .values({
          companyId: cid,
          moduleKey: data.moduleKey,
          templateKey,
          name: data.name,
          description: data.description || 'Custom user layout',
          isSystemPreset: false,
          isActive: Boolean(data.activateImmediately),
          syncEditWithEntry: data.syncEditWithEntry,
          entryConfig: normalizedEntry as unknown as Record<string, unknown>,
          editConfig: (data.syncEditWithEntry ? normalizedEntry : normalizedEdit) as unknown as Record<string, unknown>,
          printConfig: normalizedPrint as unknown as Record<string, unknown>,
          listConfig: normalizedListConfig as unknown as Record<string, unknown>,
          createdBy: req.dbUser!.id,
        })
        .returning();
      return row;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'form_config',
      entityId: created.id,
      summary: `Created custom form layout "${created.name}" for ${created.moduleKey}`,
    });

    res.status(201).json(formatTemplateRow(created));
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid form configuration payload' });
    }
    console.error('[FormConfig API] POST / error:', error);
    res.status(500).json({ error: 'Failed to save custom form layout' });
  }
});

// ==================== UPDATE EXISTING TEMPLATE ====================
const updateTemplateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(240).optional().nullable(),
  syncEditWithEntry: z.boolean().optional(),
  entryConfig: entryLayoutSchema,
  editConfig: entryLayoutSchema,
  printConfig: printLayoutSchema,
  listConfig: listLayoutSchema.optional(),
});

formConfigRouter.put('/:id', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid layout ID' });
    const cid = req.companyId!;
    const data = updateTemplateSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Form layout not found' });

    const modKey = isValidModuleKey(existing.moduleKey) ? existing.moduleKey : 'loading';
    const syncEdit = data.syncEditWithEntry ?? existing.syncEditWithEntry;
    const rawEditConfig = syncEdit ? data.entryConfig : data.editConfig;
    const protectionCheck = validateProtectedFormTemplate(modKey, {
      entryConfig: data.entryConfig as EntryLayoutConfig,
      editConfig: rawEditConfig as EntryLayoutConfig,
      printConfig: data.printConfig as PrintLayoutConfig,
      syncEditWithEntry: syncEdit,
    });
    if (!protectionCheck.valid) {
      return res.status(400).json({ error: protectionCheck.error });
    }

    const normalizedEntry = applyCoreFieldProtections(data.entryConfig as EntryLayoutConfig, modKey);
    const normalizedEdit = applyCoreFieldProtections(rawEditConfig as EntryLayoutConfig, modKey);
    const normalizedPrint = applyCorePrintProtections(data.printConfig as PrintLayoutConfig, modKey);

    const nextListConfig = mergeMissingListColumns(
      (data.listConfig ?? existing.listConfig) as ListLayoutConfig | null | undefined,
      modKey,
      normalizedEntry,
      normalizedEdit
    ) as unknown as Record<string, unknown>;

    const [updated] = await db
      .update(formConfigs)
      .set({
        name: existing.isSystemPreset ? existing.name : data.name || existing.name,
        description: data.description !== undefined ? data.description : existing.description,
        syncEditWithEntry: syncEdit,
        entryConfig: normalizedEntry as unknown as Record<string, unknown>,
        editConfig: (syncEdit ? normalizedEntry : normalizedEdit) as unknown as Record<string, unknown>,
        printConfig: normalizedPrint as unknown as Record<string, unknown>,
        listConfig: nextListConfig,
        updatedAt: new Date(),
      })
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'form_config',
      entityId: updated.id,
      summary: `Updated form & print configuration "${updated.name}" (${updated.moduleKey})`,
    });

    res.json(formatTemplateRow(updated));
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid form configuration update' });
    }
    console.error('[FormConfig API] PUT /:id error:', error);
    res.status(500).json({ error: 'Failed to update form configuration' });
  }
});

// ==================== APPLY / SWITCH ACTIVE LAYOUT ====================
formConfigRouter.post('/:id/apply', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid layout ID' });
    const cid = req.companyId!;

    const [target] = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .limit(1);

    if (!target) return res.status(404).json({ error: 'Target form layout not found' });

    const updated = await db.transaction(async (tx) => {
      await tx
        .update(formConfigs)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, target.moduleKey)));

      const [activeRow] = await tx
        .update(formConfigs)
        .set({ isActive: true, updatedAt: new Date() })
        .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
        .returning();

      return activeRow;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'APPLY_LAYOUT',
      entityType: 'form_config',
      entityId: updated.id,
      summary: `Applied "${updated.name}" as active layout for ${updated.moduleKey}`,
    });

    res.json(formatTemplateRow(updated));
  } catch (error) {
    console.error('[FormConfig API] POST /:id/apply error:', error);
    res.status(500).json({ error: 'Failed to apply selected form layout' });
  }
});

// ==================== RESET MODULE PRESETS TO FACTORY DEFAULTS ====================
formConfigRouter.post('/:moduleKey/reset', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    const templateKey = typeof req.body?.templateKey === 'string' ? req.body.templateKey : null;
    const defs = buildDefaultTemplatesForModule(moduleKey);

    await ensureModuleSystemPresets(cid, moduleKey);

    await db.transaction(async (tx) => {
      const targets = templateKey
        ? defs.filter((d) => d.templateKey === templateKey)
        : defs;

      if (!templateKey) {
        await tx
          .update(formConfigs)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)));
      }

      for (const def of targets) {
        await tx
          .update(formConfigs)
          .set({
            name: def.name,
            description: def.description,
            syncEditWithEntry: def.syncEditWithEntry,
            entryConfig: cloneDeep(def.entryConfig) as unknown as Record<string, unknown>,
            editConfig: cloneDeep(def.editConfig) as unknown as Record<string, unknown>,
            printConfig: cloneDeep(def.printConfig) as unknown as Record<string, unknown>,
            listConfig: cloneDeep(def.listConfig) as unknown as Record<string, unknown>,
            ...(templateKey ? {} : { isActive: def.isDefaultActive }),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(formConfigs.companyId, cid),
              eq(formConfigs.moduleKey, moduleKey),
              eq(formConfigs.templateKey, def.templateKey)
            )
          );
      }
    });

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isSystemPreset), asc(formConfigs.id));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'RESET',
      entityType: 'form_config',
      summary: `Reset ${templateKey || 'all system'} layout(s) for ${moduleKey} to factory default`,
    });

    res.json(rows.map(formatTemplateRow));
  } catch (error) {
    console.error('[FormConfig API] POST /:moduleKey/reset error:', error);
    res.status(500).json({ error: 'Failed to reset module form configuration' });
  }
});

// ==================== DELETE NON-ACTIVE CUSTOM LAYOUT ====================
formConfigRouter.delete('/:id', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid layout ID' });
    const cid = req.companyId!;

    const [existing] = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Form layout not found' });
    if (existing.isSystemPreset) {
      return res.status(400).json({ error: 'System preset layouts cannot be deleted. Use Reset to Default instead.' });
    }
    if (existing.isActive) {
      return res.status(400).json({ error: 'Cannot delete the currently active layout. Apply another layout first.' });
    }

    await db
      .delete(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'form_config',
      entityId: id,
      summary: `Deleted custom layout "${existing.name}" (${existing.moduleKey})`,
    });

    res.json({ deletedId: id });
  } catch (error) {
    console.error('[FormConfig API] DELETE /:id error:', error);
    res.status(500).json({ error: 'Failed to delete custom layout' });
  }
});

// ==================== UPDATE / RESET LIST TABLE COLUMNS FROM ANY MODULE PAGE ====================
formConfigRouter.put('/list/:moduleKey', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    const parsed = listLayoutSchema.parse(req.body);
    await ensureModuleSystemPresets(cid, moduleKey);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isActive), asc(formConfigs.id));

    const target = rows.find((r) => r.isActive) || rows.find((r) => r.templateKey === 'current') || rows[0];
    if (!target) {
      return res.status(404).json({ error: 'Module layout not found' });
    }

    const normalized = mergeMissingListColumns(
      parsed,
      moduleKey,
      target.entryConfig as unknown as EntryLayoutConfig,
      target.editConfig as unknown as EntryLayoutConfig
    );
    const [updated] = await db
      .update(formConfigs)
      .set({
        listConfig: normalized as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(and(eq(formConfigs.id, target.id), eq(formConfigs.companyId, cid)))
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE_LIST_COLUMNS',
      entityType: 'form_config',
      entityId: updated.id,
      summary: `Customized list table columns for ${moduleKey}`,
    });

    res.json(formatTemplateRow(updated));
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid list columns payload' });
    }
    console.error('[FormConfig API] PUT /list/:moduleKey error:', error);
    res.status(500).json({ error: 'Failed to save list column preferences' });
  }
});

formConfigRouter.post('/list/:moduleKey/reset', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid, moduleKey);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isActive), asc(formConfigs.id));

    const target = rows.find((r) => r.isActive) || rows.find((r) => r.templateKey === 'current') || rows[0];
    if (!target) {
      return res.status(404).json({ error: 'Module layout not found' });
    }

    const defaultList = mergeMissingListColumns(
      buildDefaultListConfig(moduleKey),
      moduleKey,
      target.entryConfig as unknown as EntryLayoutConfig,
      target.editConfig as unknown as EntryLayoutConfig
    );
    const [updated] = await db
      .update(formConfigs)
      .set({
        listConfig: defaultList as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(and(eq(formConfigs.id, target.id), eq(formConfigs.companyId, cid)))
      .returning();

    res.json(formatTemplateRow(updated));
  } catch (error) {
    console.error('[FormConfig API] POST /list/:moduleKey/reset error:', error);
    res.status(500).json({ error: 'Failed to reset list column preferences' });
  }
});
