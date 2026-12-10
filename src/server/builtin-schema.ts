import { z } from 'zod';

export const BUILTIN_FIELD_TYPE_ENUM = z.enum([
  'text',
  'textarea',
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
  'phone',
  'email',
  'url',
  'attachment',
  'readonly',
  'section_header',
  'divider',
  'info_note',
]);

export const builtinFormSectionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(140),
  order: z.coerce.number().int().min(0),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  spacing: z.enum(['compact', 'normal', 'relaxed']),
  visible: z.boolean(),
});

export const builtinFormFieldSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  defaultLabel: z.string().trim().min(1).max(120),
  fieldType: BUILTIN_FIELD_TYPE_ENUM,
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
  unique: z.boolean().optional(),
  lockedVisible: z.boolean().optional(),
  lockedRequired: z.boolean().optional(),
  placeholder: z.string().max(180).optional(),
  helpText: z.string().max(240).optional(),
  defaultValue: z.string().max(300).optional(),
  options: z.array(z.string().max(120)).optional(),
  formulaExpression: z.string().max(500).optional(),
  autoNumberConfig: z
    .object({
      prefix: z.string().trim().max(24).default('DOC'),
      startNumber: z.coerce.number().int().min(1).max(9999999).default(1),
      padding: z.coerce.number().int().min(1).max(10).default(4),
    })
    .optional(),
  lookupConfig: z
    .object({
      targetSource: z.string().trim().min(1).max(100),
      displayField: z.string().trim().min(1).max(80),
      allowQuickAdd: z.boolean().optional(),
      autoFillRules: z
        .array(
          z.object({
            sourceField: z.string().trim().min(1).max(100),
            targetFieldKey: z.string().trim().min(1).max(80),
            overwriteExisting: z.boolean().optional(),
            mode: z.enum(['only_when_empty', 'always_overwrite']).optional(),
          })
        )
        .optional(),
    })
    .optional(),
  isCustom: z.boolean().optional(),
});

export const builtinAutoFillRuleSchema = z.object({
  id: z.string().trim().min(1).max(80),
  triggerField: z.string().trim().min(1).max(80),
  sourceModule: z.string().trim().max(80).optional(),
  lookupSource: z.string().trim().max(80).optional(),
  lookupKind: z.enum(['master', 'recent_transaction']).optional(),
  sourceProperty: z.string().trim().min(1).max(100),
  targetFieldKey: z.string().trim().min(1).max(80),
  mode: z.enum(['only_when_empty', 'always_overwrite']).optional(),
  overwriteExisting: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

export const conditionalOperatorEnum = z.enum([
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'starts_with',
  'is_empty',
  'is_not_empty',
  'gt',
  'gte',
  'lt',
  'lte',
]);

export const conditionalCriterionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  fieldKey: z.string().trim().min(1).max(80),
  operator: conditionalOperatorEnum,
  value: z.string().max(240).optional(),
});

export const conditionalActionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  type: z.enum([
    'show',
    'hide',
    'require',
    'optional',
    'lock',
    'unlock',
    'set_value',
    'warn',
    'block_save',
  ]),
  targetFieldKey: z.string().trim().max(80).optional(),
  value: z.string().max(240).optional(),
  message: z.string().max(300).optional(),
});

export const builtinConditionalRuleSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  match: z.enum(['all', 'any']).default('all'),
  conditions: z.array(conditionalCriterionSchema).default([]),
  actions: z.array(conditionalActionSchema).min(1),
});

export const builtinEntryLayoutSchema = z.object({
  formStyleVariant: z.enum(['physical_lr', 'sectioned_modal', 'legacy_matrix', 'standard']),
  sections: z.array(builtinFormSectionSchema).min(1),
  fields: z.array(builtinFormFieldSchema).min(1),
  autoFillRules: z.array(builtinAutoFillRuleSchema).optional(),
  conditionalRules: z.array(builtinConditionalRuleSchema).optional(),
});

export const builtinPrintSectionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(140),
  order: z.coerce.number().int().min(0),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  visible: z.boolean(),
});

export const builtinPrintFieldSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  sectionId: z.string().trim().min(1).max(60),
  order: z.coerce.number().int().min(0),
  colSpan: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]),
  align: z.enum(['left', 'center', 'right']),
  visible: z.boolean(),
  bold: z.boolean().optional(),
  lockedVisible: z.boolean().optional(),
  isCustom: z.boolean().optional(),
  fieldType: BUILTIN_FIELD_TYPE_ENUM.optional(),
});

export const builtinPrintLayoutSchema = z.object({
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
  sections: z.array(builtinPrintSectionSchema),
  fields: z.array(builtinPrintFieldSchema),
});

export const builtinListColumnSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  defaultLabel: z.string().trim().min(1).max(120),
  visible: z.boolean(),
  order: z.coerce.number().int().min(0),
  align: z.enum(['left', 'center', 'right']).optional(),
  lockedVisible: z.boolean().optional(),
  isCustom: z.boolean().optional(),
  fieldType: BUILTIN_FIELD_TYPE_ENUM.optional(),
});

export const builtinListLayoutSchema = z.object({
  columns: z.array(builtinListColumnSchema).min(1),
});
