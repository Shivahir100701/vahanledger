export type ErpFormModuleKey =
  | 'loading'
  | 'unloading'
  | 'lr_entry'
  | 'billing'
  | 'vehicle_master'
  | 'driver_master'
  | 'customer_master'
  | 'supplier_master'
  | 'consignor_consignee'
  | 'freight_rates'
  | 'reference_masters'
  | 'diesel_entry'
  | 'vehicle_expense'
  | 'purchase_bill'
  | 'voucher_entry'
  | 'chart_of_accounts';

export type FieldInputType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'decimal'
  | 'currency'
  | 'percentage'
  | 'date'
  | 'time'
  | 'datetime'
  | 'select'
  | 'multiselect'
  | 'radio'
  | 'checkbox'
  | 'searchable_select'
  | 'lookup'
  | 'formula'
  | 'autonumber'
  | 'phone'
  | 'email'
  | 'url'
  | 'attachment'
  | 'readonly'
  | 'section_header'
  | 'divider'
  | 'info_note';

export const VISUAL_HELPER_FIELD_TYPES = new Set<FieldInputType>([
  'section_header',
  'divider',
  'info_note',
]);

export function isVisualHelperFieldType(fieldType: FieldInputType | string | undefined): boolean {
  return Boolean(fieldType && VISUAL_HELPER_FIELD_TYPES.has(fieldType as FieldInputType));
}

export type FieldAlignment = 'left' | 'center' | 'right';
export type SectionSpacing = 'compact' | 'normal' | 'relaxed';
export type PrintPaperSize = 'A4' | 'A5' | 'custom';
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintBorderStyle = 'solid' | 'dashed' | 'none';
export type PrintFontFamily = 'sans' | 'serif' | 'mono';
export type PrintVariant = 'physical_lr' | 'sectioned_docket' | 'legacy_compact' | 'custom';

export interface FieldAutoNumberConfig {
  prefix: string;
  startNumber: number;
  padding: number;
}

export interface BuiltinFieldLookupConfig {
  targetSource: string;
  displayField: string;
  allowQuickAdd?: boolean;
  autoFillRules?: Array<{
    sourceField: string;
    targetFieldKey: string;
    overwriteExisting?: boolean;
    mode?: 'only_when_empty' | 'always_overwrite';
  }>;
}

export interface FormSectionConfig {
  id: string;
  title: string;
  order: number;
  columns: 1 | 2 | 3 | 4;
  spacing: SectionSpacing;
  visible: boolean;
}

export interface FormFieldConfig {
  key: string;
  label: string;
  defaultLabel: string;
  fieldType: FieldInputType;
  sectionId: string;
  order: number;
  colSpan: 2 | 3 | 4 | 6 | 8 | 9 | 12;
  minHeightPx?: number;
  align: FieldAlignment;
  visible: boolean;
  required: boolean;
  readOnly?: boolean;
  unique?: boolean;
  lockedVisible?: boolean;
  lockedRequired?: boolean;
  placeholder?: string;
  helpText?: string;
  defaultValue?: string;
  options?: string[];
  formulaExpression?: string;
  autoNumberConfig?: FieldAutoNumberConfig;
  lookupConfig?: BuiltinFieldLookupConfig;
  isCustom?: boolean;
}

export type BuiltinAutoFillLookupKind = 'master' | 'recent_transaction';

export interface BuiltinAutoFillRule {
  id: string;
  triggerField: string;
  sourceModule?: string;
  lookupSource?: string;
  lookupKind?: BuiltinAutoFillLookupKind;
  sourceProperty: string;
  targetFieldKey: string;
  mode?: 'only_when_empty' | 'always_overwrite';
  overwriteExisting?: boolean;
  enabled?: boolean;
}

export type ConditionalOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'is_empty'
  | 'is_not_empty'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte';

export interface ConditionalCriterion {
  id: string;
  fieldKey: string;
  operator: ConditionalOperator;
  value?: string;
}

export type ConditionalActionType =
  | 'show'
  | 'hide'
  | 'require'
  | 'optional'
  | 'lock'
  | 'unlock'
  | 'set_value'
  | 'warn'
  | 'block_save';

export interface ConditionalAction {
  id: string;
  type: ConditionalActionType;
  targetFieldKey?: string;
  value?: string;
  message?: string;
}

export interface BuiltinConditionalRule {
  id: string;
  name: string;
  enabled: boolean;
  match: 'all' | 'any';
  conditions: ConditionalCriterion[];
  actions: ConditionalAction[];
}

export interface EntryLayoutConfig {
  formStyleVariant: 'physical_lr' | 'sectioned_modal' | 'legacy_matrix' | 'standard';
  sections: FormSectionConfig[];
  fields: FormFieldConfig[];
  autoFillRules?: BuiltinAutoFillRule[];
  conditionalRules?: BuiltinConditionalRule[];
}

export interface ListColumnConfig {
  key: string;
  label: string;
  defaultLabel: string;
  visible: boolean;
  order: number;
  align?: FieldAlignment;
  lockedVisible?: boolean;
  isCustom?: boolean;
  fieldType?: FieldInputType;
}

export interface ListLayoutConfig {
  columns: ListColumnConfig[];
}

export interface PrintFieldConfig {
  key: string;
  label: string;
  sectionId: string;
  order: number;
  colSpan: 3 | 4 | 6 | 8 | 12;
  align: FieldAlignment;
  visible: boolean;
  bold?: boolean;
  lockedVisible?: boolean;
  isCustom?: boolean;
  fieldType?: FieldInputType;
}

export interface PrintSectionConfig {
  id: string;
  title: string;
  order: number;
  columns: 1 | 2 | 3;
  visible: boolean;
}

export interface PrintLayoutConfig {
  variant: PrintVariant;
  paperSize: PrintPaperSize;
  customWidthMm: number;
  customHeightMm: number;
  orientation: PrintOrientation;
  marginsMm: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  paddingPx: number;
  fontSizePt: number;
  fontFamily: PrintFontFamily;
  borderStyle: PrintBorderStyle;
  borderWidthPx: 1 | 2;
  borderColor: string;
  accentColor: string;
  showLogo: boolean;
  showSignature: boolean;
  showReceiverSign: boolean;
  showJurisdictionHeader: boolean;
  documentTitle: string;
  headerSubtitle: string;
  footerNote: string;
  sections: PrintSectionConfig[];
  fields: PrintFieldConfig[];
}

export interface FormLayoutTemplate {
  id: number;
  companyId: number;
  moduleKey: ErpFormModuleKey;
  templateKey: string;
  name: string;
  description: string | null;
  isSystemPreset: boolean;
  isActive: boolean;
  syncEditWithEntry: boolean;
  entryConfig: EntryLayoutConfig;
  editConfig: EntryLayoutConfig;
  printConfig: PrintLayoutConfig;
  listConfig?: ListLayoutConfig;
  createdAt?: string;
  updatedAt?: string;
}

export interface BuiltinAutoFillSourceField {
  key: string;
  label: string;
}

export interface BuiltinAutoFillSourceOption {
  sourceKey: string;
  label: string;
  description?: string;
  kind: BuiltinAutoFillLookupKind;
  sourceProperties: BuiltinAutoFillSourceField[];
}

export interface BuiltinAutoFillTriggerMeta {
  triggerField: string;
  triggerLabel: string;
  sourceModuleKey?: string;
  sourceModuleLabel: string;
  sourceProperties: BuiltinAutoFillSourceField[];
  sources?: BuiltinAutoFillSourceOption[];
}

export interface BuiltinModuleAutoFillConfig {
  rules: BuiltinAutoFillRule[];
}

export interface BuiltinModuleDraft {
  id: number;
  companyId: number;
  moduleKey: ErpFormModuleKey;
  syncEditWithEntry: boolean;
  entryConfig: EntryLayoutConfig;
  editConfig: EntryLayoutConfig;
  printConfig: PrintLayoutConfig;
  listConfig: ListLayoutConfig;
  autoFillConfig: BuiltinModuleAutoFillConfig;
  updatedBy: number | null;
  updatedAt: string;
}

export interface BuiltinModuleVersion {
  id: number;
  companyId: number;
  moduleKey: ErpFormModuleKey;
  versionNumber: number;
  actionType: 'publish' | 'rollback' | 'reset';
  summary: string;
  syncEditWithEntry: boolean;
  entryConfig: EntryLayoutConfig;
  editConfig: EntryLayoutConfig;
  printConfig: PrintLayoutConfig;
  listConfig: ListLayoutConfig;
  autoFillConfig: BuiltinModuleAutoFillConfig;
  publishedBy: number | null;
  publishedByName?: string | null;
  publishedAt: string;
}

export interface BuiltinModuleSummary {
  moduleKey: ErpFormModuleKey;
  label: string;
  category: 'Operations' | 'Finance' | 'Masters';
  description: string;
  supportsPrintPdf: boolean;
  hasCustomPublished: boolean;
  hasDraft: boolean;
  versionCount: number;
  latestVersionNumber: number;
  customFieldCount: number;
  autoFillRuleCount: number;
  formulaCount?: number;
  conditionalRuleCount?: number;
  lastPublishedAt?: string | null;
  draftUpdatedAt?: string | null;
}

export interface BuiltinModuleDetailPayload {
  meta: ErpModuleMeta;
  systemDefault: FormLayoutTemplate;
  liveConfig: FormLayoutTemplate;
  hasCustomPublished: boolean;
  draft: BuiltinModuleDraft | null;
  versions: BuiltinModuleVersion[];
  supportedAutoFillTriggers: BuiltinAutoFillTriggerMeta[];
}

export interface ErpModuleMeta {
  key: ErpFormModuleKey;
  label: string;
  category: 'Operations' | 'Finance' | 'Masters';
  description: string;
  supportsPrintPdf: boolean;
  hasMultiplePresets: boolean;
}

export interface BuiltinFieldLibraryItem {
  type: FieldInputType;
  label: string;
  group:
    | 'Text & Contact'
    | 'Numbers & Money'
    | 'Dates & Time'
    | 'Choices & Toggles'
    | 'Links & Automation'
    | 'Files & Helpers';
  hint: string;
  isVisualHelper?: boolean;
  supportsOptions?: boolean;
  supportsFormula?: boolean;
  supportsLookup?: boolean;
  supportsAutoNumber?: boolean;
}

export const BUILTIN_FIELD_LIBRARY_META: BuiltinFieldLibraryItem[] = [
  { type: 'text', label: 'Short Text', group: 'Text & Contact', hint: 'Single-line text, serial no., reference' },
  { type: 'textarea', label: 'Long Text', group: 'Text & Contact', hint: 'Multi-line description or notes' },
  { type: 'phone', label: 'Phone Number', group: 'Text & Contact', hint: 'Mobile or landline with quick validation' },
  { type: 'email', label: 'Email Address', group: 'Text & Contact', hint: 'Valid email address' },
  { type: 'url', label: 'Website / Tracking URL', group: 'Text & Contact', hint: 'Web link or GPS tracking URL' },
  { type: 'number', label: 'Number (Whole)', group: 'Numbers & Money', hint: 'Whole integers like trips, cartons, KM' },
  { type: 'decimal', label: 'Decimal', group: 'Numbers & Money', hint: 'Precision quantities like weight or litres' },
  { type: 'currency', label: 'Currency (₹)', group: 'Numbers & Money', hint: 'INR monetary values with ₹ formatting' },
  { type: 'percentage', label: 'Percentage (%)', group: 'Numbers & Money', hint: 'Rates, commission, shortage or tax %' },
  { type: 'date', label: 'Date', group: 'Dates & Time', hint: 'Calendar date (supports "today" default)' },
  { type: 'time', label: 'Time', group: 'Dates & Time', hint: '24-hour clock time (HH:MM)' },
  { type: 'datetime', label: 'Date & Time', group: 'Dates & Time', hint: 'Timestamp with date and time' },
  { type: 'select', label: 'Single-Select Dropdown', group: 'Choices & Toggles', hint: 'Choose one option from a list', supportsOptions: true },
  { type: 'multiselect', label: 'Multi-Select Tags', group: 'Choices & Toggles', hint: 'Pick multiple tags or options', supportsOptions: true },
  { type: 'radio', label: 'Radio Buttons', group: 'Choices & Toggles', hint: 'Quick visible single-choice buttons', supportsOptions: true },
  { type: 'checkbox', label: 'Yes / No Toggle', group: 'Choices & Toggles', hint: 'Boolean checkbox confirmation' },
  { type: 'lookup', label: 'Module Lookup', group: 'Links & Automation', hint: 'Searchable link to ANY ERP or Custom Module', supportsLookup: true },
  { type: 'formula', label: 'Formula (Calculated)', group: 'Links & Automation', hint: 'Auto-calculated read-only value from fields', supportsFormula: true },
  { type: 'autonumber', label: 'Auto-Number Sequence', group: 'Links & Automation', hint: 'Auto-generated sequence like DOC-0001', supportsAutoNumber: true },
  { type: 'attachment', label: 'File / Image Upload', group: 'Files & Helpers', hint: 'Attach weighbridge slip, POD, or bill photo' },
  { type: 'section_header', label: 'Section Header Banner', group: 'Files & Helpers', hint: 'Visual group divider heading inside form', isVisualHelper: true },
  { type: 'divider', label: 'Divider Line', group: 'Files & Helpers', hint: 'Clean horizontal separator rule', isVisualHelper: true },
  { type: 'info_note', label: 'Info / Instruction Note', group: 'Files & Helpers', hint: 'Read-only guidance callout for data entry staff', isVisualHelper: true },
];

export const CONDITIONAL_OPERATOR_LABELS: Array<{ value: ConditionalOperator; label: string; needsValue: boolean }> = [
  { value: 'equals', label: 'Equals', needsValue: true },
  { value: 'not_equals', label: 'Does not equal', needsValue: true },
  { value: 'contains', label: 'Contains', needsValue: true },
  { value: 'not_contains', label: 'Does not contain', needsValue: true },
  { value: 'starts_with', label: 'Starts with', needsValue: true },
  { value: 'is_empty', label: 'Is empty', needsValue: false },
  { value: 'is_not_empty', label: 'Is not empty', needsValue: false },
  { value: 'gt', label: 'Greater than (>)', needsValue: true },
  { value: 'gte', label: 'Greater than or equal (>=)', needsValue: true },
  { value: 'lt', label: 'Less than (<)', needsValue: true },
  { value: 'lte', label: 'Less than or equal (<=)', needsValue: true },
];

export const CONDITIONAL_ACTION_LABELS: Array<{ value: ConditionalActionType; label: string }> = [
  { value: 'show', label: 'Show Field' },
  { value: 'hide', label: 'Hide Field' },
  { value: 'require', label: 'Make Mandatory' },
  { value: 'optional', label: 'Make Optional' },
  { value: 'lock', label: 'Lock (Read-Only)' },
  { value: 'unlock', label: 'Unlock (Editable)' },
  { value: 'set_value', label: 'Set Field Value' },
  { value: 'warn', label: 'Show Warning Message' },
  { value: 'block_save', label: 'Block Saving with Error' },
];

export const ERP_FORM_MODULES: ErpModuleMeta[] = [
  {
    key: 'loading',
    label: 'Loading Register',
    category: 'Operations',
    description: 'Loading Entry, Edit Form, Complete Details View, List Columns, Physical LR Print & PDF Export',
    supportsPrintPdf: true,
    hasMultiplePresets: true,
  },
  {
    key: 'unloading',
    label: 'Unloading Register',
    category: 'Operations',
    description: 'Record Unloading, Shortage Reconciliation Form, List Columns, Unloading Receipt Print & PDF',
    supportsPrintPdf: true,
    hasMultiplePresets: true,
  },
  {
    key: 'lr_entry',
    label: 'LR Entry (Bilty)',
    category: 'Operations',
    description: 'Consignment Note field order, Physical LR layout, Weighbridge fields & Bilty Print',
    supportsPrintPdf: true,
    hasMultiplePresets: true,
  },
  {
    key: 'diesel_entry',
    label: 'Diesel & Fuel Entry',
    category: 'Operations',
    description: 'Fuel Issue Entry Form, Diesel Register Columns & Diesel Slip Print Format',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'vehicle_expense',
    label: 'Vehicle Expense',
    category: 'Operations',
    description: 'Trip & Maintenance Expense Form, Expense List Columns & Voucher Print Format',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'billing',
    label: 'Billing & Freight Invoices',
    category: 'Finance',
    description: 'Generate Tax Invoice Form, Invoice Register Columns & GST Freight Invoice Print Layout',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'purchase_bill',
    label: 'Purchase Bills (Vendor)',
    category: 'Finance',
    description: 'Vendor Purchase Bill Form, GST ITC / TDS Fields & Purchase Register Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'voucher_entry',
    label: 'Double-Entry Vouchers & Day Book',
    category: 'Finance',
    description: 'Payment / Receipt / Journal / Contra Voucher Header Form & Day Book Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'chart_of_accounts',
    label: 'Chart of Accounts & Ledgers',
    category: 'Finance',
    description: 'Create / Edit Ledger Account Modal Fields & Trial Balance / Ledger Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'vehicle_master',
    label: 'Vehicle Master',
    category: 'Masters',
    description: 'Fleet Registration, Compliance Expiries, Capacity, FASTag Form & Fleet Table Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'driver_master',
    label: 'Driver Master',
    category: 'Masters',
    description: 'Driver KYC, S/o Father Name, Licence, Salary Form & Driver Table Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'customer_master',
    label: 'Customer Master',
    category: 'Masters',
    description: 'Billing Customer GSTIN, Credit Limit, Terms Form & Customer List Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'consignor_consignee',
    label: 'Consignor & Consignee Master',
    category: 'Masters',
    description: 'Consignor / Consignee Party Form, Billing Link Fields & Party Register Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'supplier_master',
    label: 'Supplier & Pump Master',
    category: 'Masters',
    description: 'Fuel Pump, Workshop & Tyre Vendor Form & Supplier Table Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'freight_rates',
    label: 'Freight & Driver Salary Rates',
    category: 'Masters',
    description: 'Contract Lane Freight & Driver Salary Rate Form & Rate Matrix Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'reference_masters',
    label: 'Reference & Station Masters',
    category: 'Masters',
    description: 'Products, Stations, Pumps, Expense Categories Form & Reference List Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
];
