import { RoleKey } from './erp-types.ts';

export type ApprovalStatus = 'none' | 'pending' | 'approved' | 'rejected';

export type ApprovalTargetType = 'custom_module' | 'builtin_expense' | 'builtin_lr';

export type ConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'is_empty'
  | 'is_not_empty';

export interface RuleCondition {
  fieldKey: string;
  operator: ConditionOperator;
  value?: string;
}

export interface ApprovalRuleDef {
  id: number;
  companyId: number;
  name: string;
  description: string | null;
  targetType: ApprovalTargetType;
  targetModuleKey: string;
  conditionMode: 'always' | 'conditions';
  conditionMatch: 'all' | 'any';
  conditions: RuleCondition[];
  approverType: 'role' | 'user';
  approverRole: RoleKey | null;
  approverUserId: number | null;
  approverLabel?: string;
  lockOnPending: boolean;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ApprovalRequestItem {
  id: number;
  companyId: number;
  ruleId: number | null;
  ruleName: string;
  targetType: ApprovalTargetType;
  targetModuleKey: string;
  targetModuleName: string;
  recordId: number;
  recordRef: string;
  recordSummary: string;
  recordSnapshot: Record<string, unknown>;
  approverType: 'role' | 'user';
  approverRole: RoleKey | null;
  approverUserId: number | null;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: number | null;
  requestedByEmail: string;
  decidedBy: number | null;
  decidedByEmail: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  canCurrentUserDecide?: boolean;
}

export type AutomationTriggerEvent =
  | 'on_create'
  | 'on_update'
  | 'on_status_changed'
  | 'on_approved';

export type AutomationActionType =
  | 'update_self_field'
  | 'update_parent_custom_field'
  | 'create_custom_record'
  | 'create_notification';

export interface AutomationFieldMapping {
  targetFieldKey: string;
  sourceType: 'static' | 'field' | 'recordNumber';
  value: string;
}

export interface AutomationActionDef {
  type: AutomationActionType;
  // For update_self_field:
  fieldKey?: string;
  valueMode?: 'static' | 'field';
  value?: string;
  // For update_parent_custom_field:
  lookupFieldKey?: string;
  parentFieldKey?: string;
  parentValueMode?: 'static' | 'field';
  parentValue?: string;
  // For create_custom_record:
  targetModuleKey?: string;
  fieldMappings?: AutomationFieldMapping[];
  // For create_notification:
  recipientType?: 'role' | 'user';
  recipientRole?: RoleKey;
  recipientUserId?: number;
  notificationTitle?: string;
  notificationMessage?: string;
}

export interface AutomationRuleDef {
  id: number;
  companyId: number;
  name: string;
  description: string | null;
  moduleKey: string;
  triggerEvent: AutomationTriggerEvent;
  conditionMatch: 'all' | 'any';
  conditions: RuleCondition[];
  actions: AutomationActionDef[];
  isActive: boolean;
  executionCount: number;
  lastExecutedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface InAppNotificationItem {
  id: number;
  companyId: number;
  recipientUserId: number | null;
  recipientRole: string | null;
  title: string;
  message: string;
  category: 'approval' | 'automation' | 'system' | string;
  entityType: string | null;
  entityId: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

// ==================== ROUTE BENCHMARK MASTER TYPES ====================
export interface RouteBenchmarkRow {
  id: number;
  companyId: number;
  fromStation: string;
  toStation: string;
  vehicleType: string | null;
  idealFuelQty: string;
  idealFastagAmount: string;
  distanceKm: string | null;
  benchmarkDays?: string | null;
  remarks: string | null;
  status: string;
  createdAt?: string;
  updatedAt?: string;
}

// ==================== CROSS-MODULE REPORT BUILDER TYPES ====================
export type ReportModuleSourceKey =
  | 'lrs'
  | 'vehicles'
  | 'drivers'
  | 'customers'
  | 'consignors_consignees'
  | 'suppliers'
  | 'diesel_entries'
  | 'vehicle_expenses'
  | 'purchase_bills'
  | 'route_benchmarks'
  | `custom:${string}`;

export interface ReportFieldMeta {
  key: string; // e.g., "lrNumber", "totalFreight", or custom fieldKey
  label: string;
  dataType: 'text' | 'number' | 'currency' | 'date' | 'boolean';
  isLookup?: boolean;
  lookupTarget?: ReportModuleSourceKey;
}

export interface ReportJoinableRelation {
  joinId: string; // unique deterministic key e.g. "vehicleId->vehicles" or "rev:custom:trip_advances.lrId"
  direction: 'many_to_one' | 'one_to_many';
  targetModuleKey: ReportModuleSourceKey;
  targetModuleLabel: string;
  localFieldKey: string;
  foreignFieldKey: string;
  label: string;
}

export interface ReportModuleCatalogItem {
  moduleKey: ReportModuleSourceKey;
  label: string;
  category: 'Built-in Operations' | 'Built-in Masters' | 'Built-in Finance' | 'Custom Module';
  requiredPermission: string;
  fields: ReportFieldMeta[];
  relations: ReportJoinableRelation[];
}

export interface ReportJoinSpec {
  joinId: string;
  alias: string; // e.g., "j1"
  targetModuleKey: ReportModuleSourceKey;
  direction: 'many_to_one' | 'one_to_many';
  localFieldKey: string;
  foreignFieldKey: string;
}

export type ReportColumnKind = 'field' | 'combined' | 'formula' | 'serial';

export interface ReportColumnSpec {
  id?: string; // stable unique id; defaults to `${sourceAlias}.${fieldKey}` for 'field'
  kind?: ReportColumnKind; // defaults to 'field'
  sourceAlias: 'primary' | string; // 'primary', join alias, or enrichment alias ('prev_lr', 'trip_metrics', 'benchmark')
  fieldKey: string;
  label: string;
  // For 'combined' columns (Field 1 + separator + Field 2)
  secondarySourceAlias?: string;
  secondaryFieldKey?: string;
  separator?: string;
  // For 'formula' columns (safe AST math over row values)
  formulaExpression?: string;
  dataType?: 'text' | 'number' | 'currency' | 'date' | 'boolean';
  // Print & Layout controls
  printWidthPct?: number;
  printable?: boolean;
  align?: 'left' | 'center' | 'right';
}

export interface ReportFilterSpec {
  sourceAlias: 'primary' | string;
  fieldKey: string;
  operator: ConditionOperator;
  value?: string;
}

export type ReportDatePreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'custom';

export interface ReportDateWindow {
  preset: ReportDatePreset;
  dateFieldKey?: string; // defaults to module primary date column
  fromDate?: string;
  toDate?: string;
}

export type ReportEnrichmentType =
  | 'previous_lr_for_vehicle'
  | 'trip_fuel_and_fastag'
  | 'route_benchmark_lookup';

export interface ReportEnrichmentSpec {
  type: ReportEnrichmentType;
  /** For trip_fuel_and_fastag and route_benchmark_lookup: whether to match against current LR or previous LR */
  targetScope?: 'current_lr' | 'previous_lr';
}

export type ReportHighlightTone = 'red' | 'green' | 'amber' | 'blue';

export interface ReportHighlightRule {
  id: string;
  label?: string;
  target: 'cell' | 'row';
  targetColumnId?: string; // column to highlight when target === 'cell'
  leftColumnId: string;
  operator: ConditionOperator;
  compareMode: 'value' | 'column';
  value?: string;
  rightColumnId?: string;
  tone: ReportHighlightTone;
  isAlert?: boolean; // marks row as an alert for "Show Only Alerts" toggle
  badgeText?: string;
}

export type ReportAggFn = 'sum' | 'avg' | 'count' | 'min' | 'max';

export interface ReportAggregationSpec {
  columnId: string; // `${sourceAlias}.${fieldKey}`
  fn: ReportAggFn;
  label: string;
}

export type ReportChartType = 'none' | 'bar' | 'line' | 'pie';

export interface ReportDashboardConfig {
  defaultAlertsOnly?: boolean;
  maxRows?: number;
  autoRefreshSec?: number;
}

export interface ReportConfigSpec {
  joins: ReportJoinSpec[];
  enrichments?: ReportEnrichmentSpec[];
  dateWindow?: ReportDateWindow | null;
  columns: ReportColumnSpec[];
  filters: ReportFilterSpec[];
  highlightRules?: ReportHighlightRule[];
  groupByColumnId?: string | null; // `${sourceAlias}.${fieldKey}`
  aggregations?: ReportAggregationSpec[];
  sortByColumnId?: string | null;
  sortDir?: 'asc' | 'desc';
  chartType?: ReportChartType;
  chartLabelColumnId?: string | null;
  chartValueColumnId?: string | null;
  printOrientation?: 'portrait' | 'landscape';
}

export interface SavedReportDef {
  id: number;
  companyId: number;
  name: string;
  description: string | null;
  primaryModule: ReportModuleSourceKey;
  config: ReportConfigSpec;
  isSharedWithCompany: boolean;
  showOnDashboard?: boolean;
  dashboardOrder?: number;
  dashboardConfig?: ReportDashboardConfig;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReportRowDrilldownLinks {
  lrId?: number;
  lrNumber?: string;
  prevLrId?: number;
  prevLrNumber?: string;
  vehicleId?: number;
  vehicleNumber?: string;
  driverId?: number;
  customerId?: number;
}

export interface ReportCellHighlightMatch {
  tone: ReportHighlightTone;
  label?: string;
  badgeText?: string;
  isAlert: boolean;
}

export interface ReportKpiCard {
  id: string;
  label: string;
  value: string;
  subLabel?: string;
  tone?: 'slate' | 'blue' | 'emerald' | 'rose' | 'amber';
}

export interface ReportExecutionResult {
  columns: Array<{
    id: string;
    label: string;
    dataType: 'text' | 'number' | 'currency' | 'date' | 'boolean';
    kind?: ReportColumnKind;
    printWidthPct?: number;
    printable?: boolean;
    align?: 'left' | 'center' | 'right';
    drilldownType?: 'lr' | 'prev_lr' | 'vehicle';
  }>;
  rows: Array<Record<string, unknown>>;
  rowMeta?: Array<{
    isAlert: boolean;
    rowTone?: ReportHighlightTone;
    cellHighlights: Record<string, ReportCellHighlightMatch>;
    links: ReportRowDrilldownLinks;
  }>;
  kpiCards?: ReportKpiCard[];
  alertRowCount?: number;
  missingBenchmarks?: Array<{ fromStation: string; toStation: string; vehicleType?: string | null }>;
  warnings?: string[];
  summaryTotals: Record<string, { sum?: number; avg?: number; count: number }>;
  chartData: Array<{ label: string; value: number }>;
  totalRows: number;
  grouped: boolean;
  appliedDateWindow?: ReportDateWindow | null;
}

export interface AiReportGeneratorResponse {
  reportDraft: {
    name: string;
    description: string;
    primaryModule: ReportModuleSourceKey;
    config: ReportConfigSpec;
    showOnDashboard: boolean;
    dashboardConfig: ReportDashboardConfig;
  };
  explanation: string;
  suggestions: string[];
  previewResult: ReportExecutionResult;
  model: string;
}

export const CONDITION_OPERATORS: Array<{
  value: ConditionOperator;
  label: string;
  needsValue: boolean;
}> = [
  { value: 'equals', label: 'Equals (=)', needsValue: true },
  { value: 'not_equals', label: 'Does not equal (≠)', needsValue: true },
  { value: 'gt', label: 'Greater than (>)', needsValue: true },
  { value: 'gte', label: 'Greater or equal (≥)', needsValue: true },
  { value: 'lt', label: 'Less than (<)', needsValue: true },
  { value: 'lte', label: 'Less or equal (≤)', needsValue: true },
  { value: 'contains', label: 'Contains text', needsValue: true },
  { value: 'is_not_empty', label: 'Is not empty', needsValue: false },
  { value: 'is_empty', label: 'Is empty', needsValue: false },
];

export const BUILTIN_APPROVAL_TARGETS: Array<{
  targetType: 'builtin_expense' | 'builtin_lr';
  targetModuleKey: string;
  label: string;
  fields: Array<{ fieldKey: string; label: string; type: 'number' | 'text' }>;
}> = [
  {
    targetType: 'builtin_expense',
    targetModuleKey: 'vehicle_expense',
    label: 'Built-in: Vehicle Expenses (High-Value Expense Gate)',
    fields: [
      { fieldKey: 'amount', label: 'Expense Amount (₹)', type: 'number' },
      { fieldKey: 'category', label: 'Expense Category', type: 'text' },
      { fieldKey: 'paymentMode', label: 'Payment Mode', type: 'text' },
    ],
  },
  {
    targetType: 'builtin_lr',
    targetModuleKey: 'lr',
    label: 'Built-in: Lorry Receipts / Freight Trips (High-Value Freight Gate)',
    fields: [
      { fieldKey: 'totalFreight', label: 'Total Freight (₹)', type: 'number' },
      { fieldKey: 'netWeight', label: 'Net Weight (MT)', type: 'number' },
      { fieldKey: 'productName', label: 'Product / Material', type: 'text' },
      { fieldKey: 'loadingStation', label: 'Loading Station', type: 'text' },
      { fieldKey: 'destinationStation', label: 'Destination Station', type: 'text' },
    ],
  },
];

export const AUTOMATION_TRIGGER_OPTIONS: Array<{
  value: AutomationTriggerEvent;
  label: string;
  hint: string;
}> = [
  { value: 'on_create', label: 'On Record Created', hint: 'Runs whenever a new record is added to this module' },
  { value: 'on_update', label: 'On Record Updated', hint: 'Runs whenever an existing record is edited' },
  { value: 'on_status_changed', label: 'On Status Changed', hint: 'Runs when a status/dropdown/approval state changes' },
  { value: 'on_approved', label: 'On Approval Granted', hint: 'Runs when an approver approves the record from the Approver Inbox' },
];

export function evaluateRuleCondition(
  cond: RuleCondition,
  recordValues: Record<string, unknown>
): boolean {
  const raw = recordValues[cond.fieldKey];
  const strVal = raw === null || raw === undefined ? '' : String(raw).trim();
  const targetVal = (cond.value ?? '').trim();

  switch (cond.operator) {
    case 'is_empty':
      return strVal === '';
    case 'is_not_empty':
      return strVal !== '';
    case 'equals': {
      const nA = Number(strVal);
      const nB = Number(targetVal);
      if (strVal !== '' && targetVal !== '' && Number.isFinite(nA) && Number.isFinite(nB)) {
        return nA === nB;
      }
      return strVal.toLowerCase() === targetVal.toLowerCase();
    }
    case 'not_equals': {
      const nA = Number(strVal);
      const nB = Number(targetVal);
      if (strVal !== '' && targetVal !== '' && Number.isFinite(nA) && Number.isFinite(nB)) {
        return nA !== nB;
      }
      return strVal.toLowerCase() !== targetVal.toLowerCase();
    }
    case 'contains':
      return strVal.toLowerCase().includes(targetVal.toLowerCase());
    case 'gt': {
      const nA = Number(strVal);
      const nB = Number(targetVal);
      return strVal !== '' && targetVal !== '' && Number.isFinite(nA) && Number.isFinite(nB) && nA > nB;
    }
    case 'gte': {
      const nA = Number(strVal);
      const nB = Number(targetVal);
      return strVal !== '' && targetVal !== '' && Number.isFinite(nA) && Number.isFinite(nB) && nA >= nB;
    }
    case 'lt': {
      const nA = Number(strVal);
      const nB = Number(targetVal);
      return strVal !== '' && targetVal !== '' && Number.isFinite(nA) && Number.isFinite(nB) && nA < nB;
    }
    case 'lte': {
      const nA = Number(strVal);
      const nB = Number(targetVal);
      return strVal !== '' && targetVal !== '' && Number.isFinite(nA) && Number.isFinite(nB) && nA <= nB;
    }
    default:
      return false;
  }
}

export function evaluateRuleConditionsList(
  match: 'all' | 'any',
  conditions: RuleCondition[],
  recordValues: Record<string, unknown>
): boolean {
  if (!conditions || conditions.length === 0) return true;
  if (match === 'any') {
    return conditions.some((c) => evaluateRuleCondition(c, recordValues));
  }
  return conditions.every((c) => evaluateRuleCondition(c, recordValues));
}
