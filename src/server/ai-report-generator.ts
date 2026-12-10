import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  ConditionOperator,
  ReportColumnSpec,
  ReportConfigSpec,
  ReportDashboardConfig,
  ReportEnrichmentSpec,
  ReportHighlightRule,
  ReportModuleCatalogItem,
  ReportModuleSourceKey,
} from '../shared/phase3-types.ts';
import { REPORT_ENRICHMENT_CATALOG, resolveReportColumnId } from '../shared/report-templates.ts';

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface AiReportConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface GeneratedReportPlan {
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
  model: string;
}

function sanitizeGeneratedDraft(
  raw: any,
  catalog: ReportModuleCatalogItem[],
  fallbackDraft?: {
    name?: string;
    description?: string;
    primaryModule?: string;
    config?: ReportConfigSpec;
    showOnDashboard?: boolean;
    dashboardConfig?: ReportDashboardConfig;
  } | null
): {
  name: string;
  description: string;
  primaryModule: ReportModuleSourceKey;
  config: ReportConfigSpec;
  showOnDashboard: boolean;
  dashboardConfig: ReportDashboardConfig;
} {
  const allowedModules = new Map(catalog.map((c) => [c.moduleKey, c]));
  const fallbackPrimary = (
    fallbackDraft?.primaryModule && allowedModules.has(fallbackDraft.primaryModule as ReportModuleSourceKey)
      ? fallbackDraft.primaryModule
      : allowedModules.has('lrs')
      ? 'lrs'
      : catalog[0]?.moduleKey || 'lrs'
  ) as ReportModuleSourceKey;

  const rawDraft = raw?.reportDraft || raw || {};
  const primaryModule: ReportModuleSourceKey = allowedModules.has(rawDraft.primaryModule)
    ? rawDraft.primaryModule
    : fallbackPrimary;

  const rawCfg = rawDraft.config || {};
  const primaryMeta = allowedModules.get(primaryModule);

  // Sanitize joins against accessible modules
  const validJoins: ReportConfigSpec['joins'] = [];
  if (Array.isArray(rawCfg.joins) && primaryMeta) {
    for (const j of rawCfg.joins.slice(0, 4)) {
      if (!j || typeof j !== 'object') continue;
      const matchedRel = primaryMeta.relations.find(
        (r) => r.joinId === j.joinId || r.targetModuleKey === j.targetModuleKey
      );
      if (matchedRel && allowedModules.has(matchedRel.targetModuleKey)) {
        validJoins.push({
          joinId: matchedRel.joinId,
          alias: typeof j.alias === 'string' && /^[a-zA-Z0-9_]{1,20}$/.test(j.alias)
            ? j.alias
            : `j${validJoins.length + 1}`,
          targetModuleKey: matchedRel.targetModuleKey,
          direction: matchedRel.direction,
          localFieldKey: matchedRel.localFieldKey,
          foreignFieldKey: matchedRel.foreignFieldKey,
        });
      }
    }
  }

  // Sanitize smart transport enrichments
  const allowedEnrichments = new Set([
    'previous_lr_for_vehicle',
    'trip_fuel_and_fastag',
    'route_benchmark_lookup',
  ]);
  const enrichments: ReportEnrichmentSpec[] = [];
  if (Array.isArray(rawCfg.enrichments)) {
    for (const enr of rawCfg.enrichments) {
      if (!enr || !allowedEnrichments.has(enr.type)) continue;
      if (enrichments.some((e) => e.type === enr.type)) continue;
      enrichments.push({
        type: enr.type,
        targetScope: enr.targetScope === 'previous_lr' ? 'previous_lr' : 'current_lr',
      });
    }
  }

  // Ensure enrichment alias dependencies are present if referenced in columns
  const rawCols: any[] = Array.isArray(rawCfg.columns) ? rawCfg.columns : [];
  const referencedAliases = new Set<string>();
  for (const c of rawCols) {
    if (c?.sourceAlias) referencedAliases.add(String(c.sourceAlias));
    if (c?.secondarySourceAlias) referencedAliases.add(String(c.secondarySourceAlias));
  }
  if (referencedAliases.has('prev_lr') && !enrichments.some((e) => e.type === 'previous_lr_for_vehicle')) {
    enrichments.unshift({ type: 'previous_lr_for_vehicle' });
  }
  if (referencedAliases.has('trip_metrics') && !enrichments.some((e) => e.type === 'trip_fuel_and_fastag')) {
    enrichments.push({
      type: 'trip_fuel_and_fastag',
      targetScope: enrichments.some((e) => e.type === 'previous_lr_for_vehicle') ? 'previous_lr' : 'current_lr',
    });
  }
  if (referencedAliases.has('benchmark') && !enrichments.some((e) => e.type === 'route_benchmark_lookup')) {
    enrichments.push({
      type: 'route_benchmark_lookup',
      targetScope: enrichments.some((e) => e.type === 'previous_lr_for_vehicle') ? 'previous_lr' : 'current_lr',
    });
  }

  // Build valid field map per alias
  const validAliasFields = new Map<string, Set<string>>();
  if (primaryMeta) {
    validAliasFields.set('primary', new Set(primaryMeta.fields.map((f) => f.key)));
  }
  for (const j of validJoins) {
    const tMeta = allowedModules.get(j.targetModuleKey);
    if (tMeta) validAliasFields.set(j.alias, new Set(tMeta.fields.map((f) => f.key)));
  }
  for (const grp of REPORT_ENRICHMENT_CATALOG) {
    validAliasFields.set(grp.alias, new Set(grp.fields.map((f) => f.key)));
  }

  // Sanitize columns
  const columns: ReportColumnSpec[] = [];
  rawCols.slice(0, 24).forEach((c, idx) => {
    if (!c || typeof c !== 'object') return;
    const kind =
      c.kind === 'serial' || c.kind === 'combined' || c.kind === 'formula' ? c.kind : 'field';

    if (kind === 'serial') {
      columns.push({
        id: '__sr_no',
        kind: 'serial',
        sourceAlias: 'primary',
        fieldKey: '__sr_no',
        label: String(c.label || 'Sr No').slice(0, 60),
        printWidthPct: Number(c.printWidthPct) > 0 ? Math.min(30, Number(c.printWidthPct)) : 5,
        printable: c.printable !== false,
        align: 'center',
      });
      return;
    }

    if (kind === 'formula') {
      const expr = String(c.formulaExpression || '').trim();
      if (!expr) return;
      const colId =
        typeof c.id === 'string' && c.id.trim()
          ? c.id.trim().replace(/[^a-zA-Z0-9_.]/g, '_')
          : `formula_${idx + 1}`;
      columns.push({
        id: colId,
        kind: 'formula',
        sourceAlias: 'formula',
        fieldKey: colId,
        label: String(c.label || `Calculated ${idx + 1}`).slice(0, 100),
        formulaExpression: expr.slice(0, 220),
        dataType:
          c.dataType === 'currency' || c.dataType === 'number' || c.dataType === 'text'
            ? c.dataType
            : 'number',
        printWidthPct: Number(c.printWidthPct) > 0 ? Math.min(40, Number(c.printWidthPct)) : 10,
        printable: c.printable !== false,
        align: c.align === 'left' || c.align === 'center' || c.align === 'right' ? c.align : 'right',
      });
      return;
    }

    const sa = String(c.sourceAlias || 'primary');
    const fk = String(c.fieldKey || '');
    const allowedSet = validAliasFields.get(sa);
    if (!allowedSet || !allowedSet.has(fk)) return;

    if (kind === 'combined') {
      const sa2 = String(c.secondarySourceAlias || sa);
      const fk2 = String(c.secondaryFieldKey || '');
      const allowedSet2 = validAliasFields.get(sa2);
      if (allowedSet2 && allowedSet2.has(fk2)) {
        columns.push({
          id:
            typeof c.id === 'string' && c.id.trim()
              ? c.id.trim().replace(/[^a-zA-Z0-9_.]/g, '_')
              : `comb_${idx + 1}`,
          kind: 'combined',
          sourceAlias: sa,
          fieldKey: fk,
          secondarySourceAlias: sa2,
          secondaryFieldKey: fk2,
          separator: typeof c.separator === 'string' ? c.separator.slice(0, 12) : ' / ',
          label: String(c.label || `${fk} / ${fk2}`).slice(0, 100),
          printWidthPct: Number(c.printWidthPct) > 0 ? Math.min(40, Number(c.printWidthPct)) : 14,
          printable: c.printable !== false,
          align: c.align === 'left' || c.align === 'center' || c.align === 'right' ? c.align : 'left',
        });
        return;
      }
    }

    const colId =
      typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `${sa}.${fk}`;
    columns.push({
      id: colId,
      kind: 'field',
      sourceAlias: sa,
      fieldKey: fk,
      label: String(c.label || fk).slice(0, 100),
      printWidthPct: Number(c.printWidthPct) > 0 ? Math.min(40, Number(c.printWidthPct)) : 10,
      printable: c.printable !== false,
      align: c.align === 'left' || c.align === 'center' || c.align === 'right' ? c.align : undefined,
    });
  });

  if (columns.length === 0 && primaryMeta) {
    primaryMeta.fields.slice(0, 6).forEach((f) => {
      columns.push({
        id: `primary.${f.key}`,
        kind: 'field',
        sourceAlias: 'primary',
        fieldKey: f.key,
        label: f.label,
        printable: true,
      });
    });
  }

  // Sanitize dateWindow
  const allowedPresets = new Set([
    'all',
    'today',
    'yesterday',
    'last_7_days',
    'last_30_days',
    'this_month',
    'custom',
  ]);
  const rawDw = rawCfg.dateWindow;
  const dateWindow =
    rawDw && typeof rawDw === 'object' && allowedPresets.has(rawDw.preset)
      ? {
          preset: rawDw.preset,
          dateFieldKey: typeof rawDw.dateFieldKey === 'string' ? rawDw.dateFieldKey : undefined,
          fromDate: typeof rawDw.fromDate === 'string' ? rawDw.fromDate : undefined,
          toDate: typeof rawDw.toDate === 'string' ? rawDw.toDate : undefined,
        }
      : null;

  // Sanitize filters
  const allowedOps = new Set([
    'equals',
    'not_equals',
    'gt',
    'gte',
    'lt',
    'lte',
    'contains',
    'is_empty',
    'is_not_empty',
  ]);
  const filters: ReportConfigSpec['filters'] = [];
  if (Array.isArray(rawCfg.filters)) {
    for (const f of rawCfg.filters.slice(0, 12)) {
      if (!f || !allowedOps.has(f.operator)) continue;
      const sa = String(f.sourceAlias || 'primary');
      const fk = String(f.fieldKey || '');
      if (!validAliasFields.get(sa)?.has(fk)) continue;
      filters.push({
        sourceAlias: sa,
        fieldKey: fk,
        operator: f.operator,
        value: f.value !== undefined && f.value !== null ? String(f.value).slice(0, 180) : '',
      });
    }
  }

  // Sanitize highlight rules (with tolerant alias normalization for AI output)
  const colIdSet = new Set(columns.map((c, idx) => resolveReportColumnId(c, idx)));
  const opAliasMap: Record<string, ConditionOperator> = {
    '>': 'gt',
    gt: 'gt',
    greater_than: 'gt',
    '>=': 'gte',
    gte: 'gte',
    '<': 'lt',
    lt: 'lt',
    less_than: 'lt',
    '<=': 'lte',
    lte: 'lte',
    '=': 'equals',
    '==': 'equals',
    equals: 'equals',
    '!=': 'not_equals',
    not_equals: 'not_equals',
    contains: 'contains',
    is_empty: 'is_empty',
    is_not_empty: 'is_not_empty',
  };
  const allowedTones = new Set(['red', 'green', 'amber', 'blue']);
  const highlightRules: ReportHighlightRule[] = [];
  if (Array.isArray(rawCfg.highlightRules)) {
    rawCfg.highlightRules.slice(0, 12).forEach((hr: any, idx: number) => {
      if (!hr || typeof hr !== 'object') return;
      const normOp = opAliasMap[String(hr.operator || '').trim().toLowerCase()];
      const normTone = String(hr.tone || hr.color || '').trim().toLowerCase();
      if (!normOp || !allowedTones.has(normTone)) return;
      const leftId = String(hr.leftColumnId || hr.columnId || hr.field || '').trim();
      if (!leftId) return;
      const rightCandidate = String(hr.rightColumnId || hr.compareColumnId || '').trim();
      const compareMode =
        hr.compareMode === 'column' || (rightCandidate && colIdSet.has(rightCandidate))
          ? 'column'
          : 'value';
      const rightId = compareMode === 'column' ? rightCandidate : undefined;
      if (compareMode === 'column' && !rightId) return;
      const target = hr.target === 'row' ? 'row' : 'cell';
      const targetColumnId =
        target === 'cell'
          ? hr.targetColumnId && colIdSet.has(String(hr.targetColumnId))
            ? String(hr.targetColumnId)
            : leftId
          : undefined;
      highlightRules.push({
        id: typeof hr.id === 'string' && hr.id.trim() ? hr.id.trim() : `hr_ai_${idx + 1}`,
        label: typeof hr.label === 'string' ? hr.label.slice(0, 100) : undefined,
        target,
        targetColumnId,
        leftColumnId: leftId,
        operator: normOp,
        compareMode,
        value: compareMode === 'value' ? String(hr.value ?? '') : undefined,
        rightColumnId: rightId,
        tone: normTone as 'red' | 'green' | 'amber' | 'blue',
        isAlert:
          typeof hr.isAlert === 'boolean'
            ? hr.isAlert
            : normTone === 'red' || normTone === 'amber',
        badgeText: typeof hr.badgeText === 'string' ? hr.badgeText.slice(0, 40) : undefined,
      });
    });
  }

  const groupByColumnId =
    typeof rawCfg.groupByColumnId === 'string' && rawCfg.groupByColumnId.trim()
      ? rawCfg.groupByColumnId.trim()
      : null;

  const aggregations = Array.isArray(rawCfg.aggregations)
    ? rawCfg.aggregations
        .filter(
          (a: any) =>
            a &&
            typeof a.columnId === 'string' &&
            ['sum', 'avg', 'count', 'min', 'max'].includes(a.fn)
        )
        .slice(0, 6)
        .map((a: any) => ({
          columnId: String(a.columnId),
          fn: a.fn,
          label: String(a.label || `${a.fn.toUpperCase()}(${a.columnId})`).slice(0, 100),
        }))
    : [];

  const resolvedShowOnDashboard =
    typeof rawDraft.showOnDashboard === 'boolean'
      ? rawDraft.showOnDashboard
      : Boolean(fallbackDraft?.showOnDashboard);

  const resolvedDefaultAlertsOnly =
    typeof rawDraft.dashboardConfig?.defaultAlertsOnly === 'boolean'
      ? rawDraft.dashboardConfig.defaultAlertsOnly
      : Boolean(fallbackDraft?.dashboardConfig?.defaultAlertsOnly);

  const resolvedMaxRows =
    Number(rawDraft.dashboardConfig?.maxRows) > 0
      ? Math.min(50, Number(rawDraft.dashboardConfig.maxRows))
      : Number(fallbackDraft?.dashboardConfig?.maxRows) > 0
      ? Math.min(50, Number(fallbackDraft?.dashboardConfig?.maxRows))
      : 15;

  const resolvedName =
    typeof rawDraft.name === 'string' && rawDraft.name.trim()
      ? rawDraft.name.trim().slice(0, 120)
      : (fallbackDraft?.name || 'AI Custom Transport Report').trim().slice(0, 120);

  const resolvedDesc =
    typeof rawDraft.description === 'string'
      ? rawDraft.description.trim().slice(0, 360)
      : (fallbackDraft?.description || '').trim().slice(0, 360);

  return {
    name: resolvedName,
    description: resolvedDesc,
    primaryModule,
    config: {
      joins: validJoins,
      enrichments,
      dateWindow: dateWindow ?? fallbackDraft?.config?.dateWindow ?? null,
      columns,
      filters,
      highlightRules,
      groupByColumnId,
      aggregations,
      sortByColumnId:
        typeof rawCfg.sortByColumnId === 'string' && rawCfg.sortByColumnId.trim()
          ? rawCfg.sortByColumnId.trim()
          : null,
      sortDir: rawCfg.sortDir === 'asc' ? 'asc' : 'desc',
      chartType: ['none', 'bar', 'line', 'pie'].includes(rawCfg.chartType)
        ? rawCfg.chartType
        : fallbackDraft?.config?.chartType || 'bar',
      chartLabelColumnId:
        typeof rawCfg.chartLabelColumnId === 'string' ? rawCfg.chartLabelColumnId : null,
      chartValueColumnId:
        typeof rawCfg.chartValueColumnId === 'string' ? rawCfg.chartValueColumnId : null,
      printOrientation:
        rawCfg.printOrientation === 'portrait' || rawCfg.printOrientation === 'landscape'
          ? rawCfg.printOrientation
          : fallbackDraft?.config?.printOrientation || 'landscape',
    },
    showOnDashboard: resolvedShowOnDashboard,
    dashboardConfig: {
      defaultAlertsOnly: resolvedDefaultAlertsOnly,
      maxRows: resolvedMaxRows,
    },
  };
}

export async function generateAiReportConfiguration(params: {
  companyName: string;
  prompt: string;
  catalog: ReportModuleCatalogItem[];
  conversationHistory?: AiReportConversationTurn[];
  currentDraft?: {
    name?: string;
    description?: string;
    primaryModule?: string;
    config?: ReportConfigSpec;
    showOnDashboard?: boolean;
    dashboardConfig?: ReportDashboardConfig;
  } | null;
  isEditingSavedReport?: boolean;
}): Promise<GeneratedReportPlan> {
  const ai = getClient();

  const compactCatalog = params.catalog.map((m) => ({
    moduleKey: m.moduleKey,
    label: m.label,
    category: m.category,
    fields: m.fields.map((f) => ({ key: f.key, label: f.label, dataType: f.dataType })),
    relations: m.relations.map((r) => ({
      joinId: r.joinId,
      targetModuleKey: r.targetModuleKey,
      label: r.label,
    })),
  }));

  const enrichmentsSummary = REPORT_ENRICHMENT_CATALOG.map((g) => ({
    enrichmentType: g.enrichmentType,
    alias: g.alias,
    description: g.description,
    fields: g.fields.map((f) => ({ key: f.key, label: f.label, dataType: f.dataType })),
  }));

  const systemInstruction = `You are the VahanLedger ERP AI Report Architect for "${params.companyName}", an Indian transport & fleet management company.
Your job is to convert the user's plain-English report request (or follow-up refinement) into a COMPLETE, executable, transparent JSON report configuration that works directly in VahanLedger's Visual Report Builder.

AVAILABLE MODULES & FIELDS (use ONLY these exact moduleKey and field keys):
${JSON.stringify(compactCatalog)}

SMART MULTI-STEP TRANSPORT ENRICHMENTS (powerful chains computed server-side):
${JSON.stringify(enrichmentsSummary)}

CRITICAL MULTI-STEP LOGIC RULES:
1. When the user asks to start from "today's loading entries" (or recent LRs), find the vehicle's PREVIOUS LR, fetch total fuel qty & total Fastag amount from that previous LR, and compare with Ideal Fuel Qty / Ideal Fastag from Route Benchmark Master:
   - Set primaryModule: "lrs"
   - Set dateWindow: { "preset": "today", "dateFieldKey": "lrDate" } (use "today" when user says "today's", "last_7_days" for "this week", "this_month" for "this month", or "all" if no date restriction mentioned)
   - Set enrichments:
     [
       { "type": "previous_lr_for_vehicle" },
       { "type": "trip_fuel_and_fastag", "targetScope": "previous_lr" },
       { "type": "route_benchmark_lookup", "targetScope": "previous_lr" }
     ]
   - Use columns referencing exact aliases:
     - Sr No: { "id": "__sr_no", "kind": "serial", "sourceAlias": "primary", "fieldKey": "__sr_no", "label": "Sr No", "printWidthPct": 5, "printable": true, "align": "center" }
     - Vehicle No from today's loading: sourceAlias "primary", fieldKey "vehicleNumber", label "Vehicle No."
     - Loading Date: sourceAlias "primary", fieldKey "lrDate", label "Loading Date"
     - From Station / To Station: if auditing previous LR's route, use sourceAlias "prev_lr", fieldKey "loadingStation" and "destinationStation" (or primary if user asked for today's route—when matching Route Benchmark against previous LR, prefer prev_lr.loadingStation & prev_lr.destinationStation so route matches Ideal Fuel!)
     - Previous LR No: sourceAlias "prev_lr", fieldKey "lrNumber", label "Prev LR No."
     - Driver Name: sourceAlias "prev_lr", fieldKey "driverName", label "Driver Name"
     - Total Fuel Consumption: sourceAlias "trip_metrics", fieldKey "totalFuelLitres", label "Total Fuel (L)"
     - Total Fastag: sourceAlias "trip_metrics", fieldKey "totalFastagAmount", label "Total Fastag (₹)"
     - Ideal Fuel Qty: sourceAlias "benchmark", fieldKey "idealFuelQty", label "Ideal Fuel Qty (L)"
     - Optional Fuel Variance formula column: { "id": "fuel_variance", "kind": "formula", "sourceAlias": "formula", "fieldKey": "fuel_variance", "label": "Fuel Variance (L)", "formulaExpression": "ROUND(totalFuelLitres - idealFuelQty, 2)", "dataType": "number", "printWidthPct": 8, "printable": true, "align": "right" }
   - Set highlightRules using EXACT keys ("id", "target": "cell"|"row", "targetColumnId", "leftColumnId", "operator": "gt"|"gte"|"lt"|"lte"|"equals"|"not_equals"|"contains", "compareMode": "column"|"value", "rightColumnId" or "value", "tone": "red"|"green"|"amber"|"blue", "isAlert", "badgeText"). Example:
     [
       { "id": "hr_excess_fuel", "target": "cell", "targetColumnId": "trip_metrics.totalFuelLitres", "leftColumnId": "trip_metrics.totalFuelLitres", "operator": "gt", "compareMode": "column", "rightColumnId": "benchmark.idealFuelQty", "tone": "red", "isAlert": true, "badgeText": "Higher than Ideal" },
       { "id": "hr_normal_fuel", "target": "cell", "targetColumnId": "trip_metrics.totalFuelLitres", "leftColumnId": "trip_metrics.totalFuelLitres", "operator": "lte", "compareMode": "column", "rightColumnId": "benchmark.idealFuelQty", "tone": "green", "isAlert": false, "badgeText": "Within Ideal" }
     ]
2. When user asks for "show it on the Dashboard" / "pin to dashboard", set showOnDashboard: true.
3. For combined columns (two fields in one column, e.g., LR No / Consignee), use kind: "combined", sourceAlias, fieldKey, secondarySourceAlias, secondaryFieldKey, separator: " / ".
4. For formula columns, use kind: "formula" with safe math expressions referencing fieldKeys (e.g., "ROUND(totalFuelLitres - idealFuelQty, 2)", "ROUND(totalFreight - totalTripCost, 2)").
5. EDITING AN EXISTING SAVED REPORT (CRITICAL — WHEN currentDraft IS PROVIDED):
   - Treat currentDraft as the authoritative base configuration. Make ONLY the surgical changes the user requested and keep ALL untouched properties (report name, description, primaryModule, dateWindow, joins, enrichments, existing columns & their order/labels/printWidthPct, filters, formulas, highlightRules, chartType, printOrientation, showOnDashboard, dashboardConfig) 100% intact!
   - If the user asks to "change Loading Date to fetch the previous LR date before today" (or use previous LR date): ensure { "type": "previous_lr_for_vehicle" } is in enrichments, and update the Loading Date column to sourceAlias: "prev_lr", fieldKey: "lrDate" (keeping all other columns unchanged).
   - If the user asks to "add Driver Mobile No column": on LRs reports you can directly add { "id": "primary.driverMobile", "kind": "field", "sourceAlias": "primary", "fieldKey": "driverMobile", "label": "Driver Mobile No." } (or "prev_lr.driverMobile" if the report audits the previous LR's driver).
   - If the user asks to "change excess fuel highlight threshold to +10 Ltrs" (or a numeric margin): compare a fuel variance column (either "benchmark.fuelVariance" or a formula column "ROUND(totalFuelLitres - idealFuelQty, 2)") with compareMode: "value", operator: "gt", value: "10", tone: "red", isAlert: true (and optionally a matching green rule with operator: "lte", value: "10").
   - If the user asks to "unpin from Dashboard" set showOnDashboard: false; if they ask to "pin to Dashboard" set showOnDashboard: true; otherwise ALWAYS preserve currentDraft.showOnDashboard unchanged!
   - In "explanation", concisely state WHICH exact changes were applied to the saved report and confirm all other columns/settings were kept intact.
6. Return ONLY valid JSON matching this exact structure (no markdown code fences):
{
  "reportDraft": {
    "name": "string",
    "description": "string",
    "primaryModule": "lrs",
    "showOnDashboard": true,
    "dashboardConfig": { "defaultAlertsOnly": false, "maxRows": 15 },
    "config": {
      "joins": [],
      "enrichments": [],
      "dateWindow": { "preset": "today", "dateFieldKey": "lrDate" },
      "columns": [],
      "filters": [],
      "highlightRules": [],
      "groupByColumnId": null,
      "aggregations": [],
      "sortByColumnId": null,
      "sortDir": "desc",
      "chartType": "bar",
      "chartLabelColumnId": null,
      "chartValueColumnId": null,
      "printOrientation": "landscape"
    }
  },
  "explanation": "Short, clear 2-4 sentence plain-English explanation of how this report fetches records, joins/chains data across modules, computes formulas, and applies highlights.",
  "suggestions": [
    "Concise actionable refinement idea 1?",
    "Concise actionable refinement idea 2?",
    "Concise actionable refinement idea 3?"
  ]
}`;

  const historyBlock =
    params.conversationHistory && params.conversationHistory.length > 0
      ? `Previous Conversation:\n${params.conversationHistory
          .slice(-8)
          .map((t) => `${t.role === 'user' ? 'Owner' : 'AI'}: ${t.content}`)
          .join('\n')}\n\n`
      : '';

  const draftBlock = params.currentDraft
    ? `${
        params.isEditingSavedReport
          ? 'EXISTING SAVED REPORT BEING EDITED (preserve ALL untouched columns, rules, enrichments, and showOnDashboard unless requested):'
          : 'Current Report Draft Being Refined:'
      }\n${JSON.stringify(params.currentDraft, null, 2)}\n\n`
    : '';

  const userMessage = `${historyBlock}${draftBlock}Latest User Request:\n${params.prompt}`;

  const modelChain: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
  ];

  let lastErr: any = null;
  for (const candidate of modelChain) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: userMessage,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            thinkingConfig: {
              thinkingLevel: candidate.thinkingLevel,
            },
          },
        });

        const rawText = (response.text || '').trim();
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        const sanitized = sanitizeGeneratedDraft(parsed, params.catalog, params.currentDraft);
        const explanation =
          typeof parsed?.explanation === 'string' && parsed.explanation.trim()
            ? parsed.explanation.trim()
            : `Updated "${sanitized.name}" on ${sanitized.primaryModule} with ${sanitized.config.columns.length} columns.`;
        const suggestions = Array.isArray(parsed?.suggestions)
          ? parsed.suggestions
              .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
              .slice(0, 3)
          : params.isEditingSavedReport
          ? [
              'Add Driver Mobile No. column?',
              'Change excess fuel highlight threshold to +10 Ltrs?',
              sanitized.showOnDashboard ? 'Unpin this report from Dashboard?' : 'Pin this report to Dashboard?',
            ]
          : [
              'Add a Fuel Variance (Ltrs) formula column?',
              'Enable "Show Only Alerts" by default on the Dashboard?',
              'Add Ideal Fastag comparison with Red/Green highlighting?',
            ];

        return {
          reportDraft: sanitized,
          explanation,
          suggestions,
          model: candidate.model,
        };
      } catch (err: any) {
        lastErr = err;
        const msg = String(err?.message || '').toLowerCase();
        const transient =
          err?.status === 503 ||
          err?.code === 503 ||
          msg.includes('503') ||
          msg.includes('unavailable') ||
          msg.includes('high demand');
        if (!transient) break;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 700));
        }
      }
    }
  }

  throw new Error(
    String(lastErr?.message || '').includes('503')
      ? 'AI Report Generator is temporarily busy due to high demand. Please retry in a few seconds.'
      : lastErr?.message || 'AI Report Generator could not generate a report plan.'
  );
}
