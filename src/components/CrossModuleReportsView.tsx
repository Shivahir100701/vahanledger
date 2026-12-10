import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  Copy,
  FileCheck2,
  Filter,
  FolderOpen,
  GripVertical,
  LayoutTemplate,
  Link2,
  Loader2,
  Lock,
  Palette,
  Pin,
  PinOff,
  Play,
  Plus,
  Route,
  Save,
  Send,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { isCompanyOwnerRole } from '../shared/erp-types';
import {
  AiReportGeneratorResponse,
  CONDITION_OPERATORS,
  ConditionOperator,
  ReportAggFn,
  ReportChartType,
  ReportColumnSpec,
  ReportConfigSpec,
  ReportDatePreset,
  ReportEnrichmentSpec,
  ReportEnrichmentType,
  ReportExecutionResult,
  ReportFilterSpec,
  ReportHighlightRule,
  ReportHighlightTone,
  ReportJoinSpec,
  ReportModuleCatalogItem,
  ReportModuleSourceKey,
  SavedReportDef,
} from '../shared/phase3-types';
import {
  REPORT_ENRICHMENT_CATALOG,
  resolveReportColumnId,
  TRANSPORT_REPORT_STARTER_TEMPLATES,
  TransportStarterReportTemplate,
} from '../shared/report-templates';
import { ConfirmModal } from './ConfirmModal';
import { ReportResultViewer } from './ReportResultViewer';
import { VehicleDocExpiryReportPanel } from './vehicles/VehicleDocExpiryReportPanel';

interface SavedReportListItem extends SavedReportDef {
  canRun?: boolean;
  blockedReason?: string | null;
}

type StudioTab = 'builder' | 'ai' | 'templates' | 'vehicle_doc_expiry';

interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
  suggestions?: string[];
}

const AI_EXAMPLE_PROMPTS: Array<{ title: string; prompt: string }> = [
  {
    title: 'Daily Fuel & Fastag Audit (Previous LR vs. Benchmark)',
    prompt:
      "Create an LR Fuel & Fastag Audit report and show it on the Dashboard. Look at today's Loading entries, find each vehicle's previous LR, show the linked Fuel & Fastag used for that LR, compare Fuel Qty against the Ideal Fuel Qty from Route Benchmarks, highlight excess fuel in Red and normal fuel in Green, and let me copy a WhatsApp summary.",
  },
  {
    title: 'Vehicle-Wise Monthly Trip Bachat',
    prompt:
      'Build a Vehicle-Wise Trip Bachat summary for this month showing Vehicle No., Route, Freight, Diesel Amount, Fastag/Expenses, and a Formula column for Net Bachat. Highlight negative bachat in Red and profitable trips in Green.',
  },
  {
    title: 'Pending POD & Unbilled LR Tracker',
    prompt:
      'Show all LRs from the last 30 days where POD is still unreturned or billing is unbilled, with combined From/To Station, Vehicle No., Consignor, Freight Amount, and Billing Status highlighted in Amber.',
  },
];

const DATE_PRESETS: Array<{ value: ReportDatePreset; label: string }> = [
  { value: 'all', label: 'All Dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7_days', label: 'Last 7 Days' },
  { value: 'last_30_days', label: 'Last 30 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'custom', label: 'Custom Range' },
];

const HIGHLIGHT_OPERATORS: Array<{ value: ConditionOperator; label: string }> = [
  { value: 'gt', label: 'Greater than (>)' },
  { value: 'gte', label: 'Greater or equal (>=)' },
  { value: 'lt', label: 'Less than (<)' },
  { value: 'lte', label: 'Less or equal (<=)' },
  { value: 'equals', label: 'Equals (=)' },
  { value: 'not_equals', label: 'Not equals (!=)' },
  { value: 'contains', label: 'Contains text' },
];

export function CrossModuleReportsView({
  embedded = false,
  onNavigate,
}: {
  embedded?: boolean;
  onNavigate?: (tab: string) => void;
}) {
  const { erp } = useAuth();
  const isOwner = isCompanyOwnerRole(erp?.activeRole, erp?.user.isSuperAdmin);

  const [catalog, setCatalog] = useState<ReportModuleCatalogItem[]>([]);
  const [savedReports, setSavedReports] = useState<SavedReportListItem[]>([]);
  const [loadingInit, setLoadingInit] = useState(true);
  const [activeStudioTab, setActiveStudioTab] = useState<StudioTab>(() => {
    try {
      const requested = window.sessionStorage.getItem('vl_reports_open_tab');
      if (requested === 'vehicle_doc_expiry') {
        window.sessionStorage.removeItem('vl_reports_open_tab');
        return 'vehicle_doc_expiry';
      }
    } catch {
      // ignore storage errors
    }
    return 'builder';
  });

  // Selected / Draft Report State
  const [selectedReportId, setSelectedReportId] = useState<number | null>(null);
  const [reportName, setReportName] = useState('');
  const [reportDesc, setReportDesc] = useState('');
  const [isSharedWithCompany, setIsSharedWithCompany] = useState(true);
  const [showOnDashboard, setShowOnDashboard] = useState(false);
  const [dashboardAlertsOnlyDefault, setDashboardAlertsOnlyDefault] = useState(false);

  const [primaryModule, setPrimaryModule] = useState<ReportModuleSourceKey | ''>('');
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [joins, setJoins] = useState<ReportJoinSpec[]>([]);
  const [enrichments, setEnrichments] = useState<ReportEnrichmentSpec[]>([]);
  const [columns, setColumns] = useState<ReportColumnSpec[]>([]);
  const [filters, setFilters] = useState<ReportFilterSpec[]>([]);
  const [highlightRules, setHighlightRules] = useState<ReportHighlightRule[]>([]);
  const [groupByColumnId, setGroupByColumnId] = useState<string>('');
  const [aggFn, setAggFn] = useState<ReportAggFn>('sum');
  const [aggColumnId, setAggColumnId] = useState<string>('');
  const [sortByColumnId, setSortByColumnId] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [chartType, setChartType] = useState<ReportChartType>('none');
  const [chartLabelColumnId, setChartLabelColumnId] = useState<string>('');
  const [chartValueColumnId, setChartValueColumnId] = useState<string>('');
  const [printOrientation, setPrintOrientation] = useState<'portrait' | 'landscape'>('landscape');

  const [showAdvancedBuilder, setShowAdvancedBuilder] = useState(false);
  const [dragColIdx, setDragColIdx] = useState<number | null>(null);

  const [result, setResult] = useState<ReportExecutionResult | null>(null);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedReportListItem | null>(null);

  // AI Report Generator & "Edit with AI" State
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiResponse, setAiResponse] = useState<AiReportGeneratorResponse | null>(null);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiEditingReport, setAiEditingReport] = useState<SavedReportListItem | null>(null);
  const [aiBaseDraft, setAiBaseDraft] = useState<AiReportGeneratorResponse['reportDraft'] | null>(null);
  const [aiInitialLoading, setAiInitialLoading] = useState(false);
  const [aiLoadedPreview, setAiLoadedPreview] = useState<ReportExecutionResult | null>(null);
  const [aiHasUnsavedChanges, setAiHasUnsavedChanges] = useState(false);

  const openBenchmarkMaster = useCallback(
    (fromStation?: string, toStation?: string) => {
      try {
        window.sessionStorage.setItem('vl_other_masters_tab', 'route_benchmarks');
      } catch {
        // ignore
      }
      window.dispatchEvent(
        new CustomEvent('vahanledger:other-masters-tab', {
          detail: { tab: 'route_benchmarks', fromStation, toStation },
        })
      );
      onNavigate?.('other_masters');
    },
    [onNavigate]
  );

  const loadInit = useCallback(async () => {
    try {
      setLoadingInit(true);
      setError(null);
      const [cat, saved] = await Promise.all([
        apiRequest<ReportModuleCatalogItem[]>('/api/reports/catalog'),
        apiRequest<SavedReportListItem[]>('/api/reports/saved'),
      ]);
      const catList = Array.isArray(cat) ? cat : [];
      setCatalog(catList);
      setSavedReports(Array.isArray(saved) ? saved : []);
      if (catList.length > 0 && !primaryModule) {
        const defaultMod = catList.find((m) => m.moduleKey === 'lrs') || catList[0];
        setPrimaryModule(defaultMod.moduleKey);
        setColumns(
          defaultMod.fields.slice(0, 6).map((f) => ({
            id: `primary.${f.key}`,
            kind: 'field',
            sourceAlias: 'primary',
            fieldKey: f.key,
            label: f.label,
            dataType: f.dataType,
            printable: true,
          }))
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load reporting catalog');
    } finally {
      setLoadingInit(false);
    }
  }, [primaryModule]);

  useEffect(() => {
    if (erp?.activeCompany.id) loadInit();
  }, [erp?.activeCompany.id, loadInit]);

  const catalogMap = useMemo(
    () => new Map(catalog.map((m) => [m.moduleKey, m])),
    [catalog]
  );

  const primaryMeta = primaryModule ? catalogMap.get(primaryModule) : undefined;

  // All selectable sources in Column Builder & Filters (Primary + Joins + Active Enrichments)
  const availableSources = useMemo(() => {
    const list: Array<{
      alias: string;
      label: string;
      fields: Array<{ key: string; label: string; dataType: 'text' | 'number' | 'currency' | 'date' | 'boolean' }>;
    }> = [];
    if (primaryMeta) {
      list.push({
        alias: 'primary',
        label: `Primary: ${primaryMeta.label}`,
        fields: primaryMeta.fields.map((f) => ({ key: f.key, label: f.label, dataType: f.dataType })),
      });
    }
    for (const j of joins) {
      const m = catalogMap.get(j.targetModuleKey);
      if (m) {
        list.push({
          alias: j.alias,
          label: `Joined: ${m.label} (${j.alias})`,
          fields: m.fields.map((f) => ({ key: f.key, label: f.label, dataType: f.dataType })),
        });
      }
    }
    for (const enr of enrichments) {
      const catEntry = REPORT_ENRICHMENT_CATALOG.find((e) => e.enrichmentType === enr.type);
      if (catEntry) {
        list.push({
          alias: catEntry.alias,
          label: `Smart Chain: ${catEntry.groupLabel}`,
          fields: catEntry.fields.map((f) => ({ key: f.key, label: f.label, dataType: f.dataType })),
        });
      }
    }
    return list;
  }, [primaryMeta, joins, enrichments, catalogMap]);

  const resolvedColumnsWithId = useMemo(
    () =>
      columns.map((c, idx) => ({
        ...c,
        resolvedId: resolveReportColumnId(c, idx),
      })),
    [columns]
  );

  const currentConfig: ReportConfigSpec = useMemo(
    () => ({
      dateWindow:
        datePreset === 'all'
          ? { preset: 'all' }
          : {
              preset: datePreset,
              fromDate: datePreset === 'custom' ? dateFrom : undefined,
              toDate: datePreset === 'custom' ? dateTo : undefined,
            },
      joins,
      enrichments,
      columns: columns.map((c, idx) => ({
        ...c,
        id: resolveReportColumnId(c, idx),
      })),
      filters,
      highlightRules,
      groupByColumnId: groupByColumnId || null,
      aggregations:
        groupByColumnId && aggColumnId
          ? [{ fn: aggFn, columnId: aggColumnId, label: `${aggFn.toUpperCase()} (${aggColumnId})` }]
          : [],
      sortByColumnId: sortByColumnId || null,
      sortDir,
      chartType,
      chartLabelColumnId: chartLabelColumnId || null,
      chartValueColumnId: chartValueColumnId || null,
      printOrientation,
    }),
    [
      datePreset,
      dateFrom,
      dateTo,
      joins,
      enrichments,
      columns,
      filters,
      highlightRules,
      groupByColumnId,
      aggFn,
      aggColumnId,
      sortByColumnId,
      sortDir,
      chartType,
      chartLabelColumnId,
      chartValueColumnId,
      printOrientation,
    ]
  );

  const applyConfigToBuilder = useCallback(
    (
      modKey: ReportModuleSourceKey,
      cfg: ReportConfigSpec,
      meta?: {
        id?: number | null;
        name?: string;
        description?: string;
        isSharedWithCompany?: boolean;
        showOnDashboard?: boolean;
        defaultAlertsOnly?: boolean;
      }
    ) => {
      setSelectedReportId(meta?.id ?? null);
      if (meta?.name !== undefined) setReportName(meta.name);
      if (meta?.description !== undefined) setReportDesc(meta.description);
      if (meta?.isSharedWithCompany !== undefined) setIsSharedWithCompany(meta.isSharedWithCompany);
      if (meta?.showOnDashboard !== undefined) setShowOnDashboard(meta.showOnDashboard);
      if (meta?.defaultAlertsOnly !== undefined) setDashboardAlertsOnlyDefault(meta.defaultAlertsOnly);

      setPrimaryModule(modKey);
      setDatePreset(cfg.dateWindow?.preset || 'all');
      setDateFrom(cfg.dateWindow?.fromDate || '');
      setDateTo(cfg.dateWindow?.toDate || '');
      setJoins(cfg.joins || []);
      setEnrichments(cfg.enrichments || []);
      setColumns(
        (cfg.columns || []).map((c, idx) => ({
          ...c,
          id: resolveReportColumnId(c, idx),
          kind: c.kind || 'field',
          printable: c.printable !== false,
        }))
      );
      setFilters(cfg.filters || []);
      setHighlightRules(cfg.highlightRules || []);
      setGroupByColumnId(cfg.groupByColumnId || '');
      const firstAgg = cfg.aggregations?.[0];
      setAggFn(firstAgg?.fn || 'sum');
      setAggColumnId(firstAgg?.columnId || '');
      setSortByColumnId(cfg.sortByColumnId || '');
      setSortDir(cfg.sortDir || 'desc');
      setChartType(cfg.chartType || 'none');
      setChartLabelColumnId(cfg.chartLabelColumnId || '');
      setChartValueColumnId(cfg.chartValueColumnId || '');
      setPrintOrientation(cfg.printOrientation || 'landscape');
    },
    []
  );

  const handlePrimaryModuleChange = (modKey: ReportModuleSourceKey) => {
    setPrimaryModule(modKey);
    setJoins([]);
    if (modKey !== 'lrs') {
      setEnrichments([]);
    }
    setFilters([]);
    setHighlightRules([]);
    setGroupByColumnId('');
    setAggColumnId('');
    const mod = catalogMap.get(modKey);
    if (mod) {
      setColumns(
        mod.fields.slice(0, 6).map((f) => ({
          id: `primary.${f.key}`,
          kind: 'field',
          sourceAlias: 'primary',
          fieldKey: f.key,
          label: f.label,
          dataType: f.dataType,
          printable: true,
        }))
      );
    } else {
      setColumns([]);
    }
    setResult(null);
  };

  const toggleEnrichment = (enrType: ReportEnrichmentType) => {
    const exists = enrichments.find((e) => e.type === enrType);
    if (exists) {
      setEnrichments((prev) => prev.filter((e) => e.type !== enrType));
      return;
    }
    const defaultScope: 'current_lr' | 'previous_lr' =
      enrichments.some((e) => e.type === 'previous_lr_for_vehicle') && enrType !== 'previous_lr_for_vehicle'
        ? 'previous_lr'
        : 'current_lr';
    setEnrichments((prev) => [
      ...prev,
      {
        type: enrType,
        targetScope: enrType === 'previous_lr_for_vehicle' ? undefined : defaultScope,
      },
    ]);
  };

  const updateEnrichmentScope = (enrType: ReportEnrichmentType, targetScope: 'current_lr' | 'previous_lr') => {
    setEnrichments((prev) => prev.map((e) => (e.type === enrType ? { ...e, targetScope } : e)));
  };

  const addJoinFromRelation = (joinId: string) => {
    const rel = primaryMeta?.relations.find((r) => r.joinId === joinId);
    if (!rel) return;
    if (joins.some((j) => j.joinId === joinId)) return;
    const alias = `j${joins.length + 1}`;
    setJoins((prev) => [
      ...prev,
      {
        joinId: rel.joinId,
        alias,
        targetModuleKey: rel.targetModuleKey,
        direction: rel.direction,
        localFieldKey: rel.localFieldKey,
        foreignFieldKey: rel.foreignFieldKey,
      },
    ]);
  };

  const addColumn = (kind: 'field' | 'combined' | 'formula' | 'serial' = 'field') => {
    const firstSource = availableSources[0];
    const firstField = firstSource?.fields[0];
    const secondField = firstSource?.fields[1] || firstField;
    const uid = `col_${Date.now().toString(36).slice(-4)}_${columns.length}`;
    if (kind === 'serial') {
      setColumns((prev) => [
        {
          id: '__sr_no',
          kind: 'serial',
          sourceAlias: 'primary',
          fieldKey: '__sr_no',
          label: 'Sr No',
          dataType: 'number',
          printWidthPct: 6,
          printable: true,
          align: 'center',
        },
        ...prev,
      ]);
      return;
    }
    if (kind === 'formula') {
      setColumns((prev) => [
        ...prev,
        {
          id: uid,
          kind: 'formula',
          sourceAlias: 'primary',
          fieldKey: uid,
          label: 'Calculated Column',
          formulaExpression: '',
          dataType: 'number',
          printWidthPct: 12,
          printable: true,
          align: 'right',
        },
      ]);
      return;
    }
    if (kind === 'combined') {
      setColumns((prev) => [
        ...prev,
        {
          id: uid,
          kind: 'combined',
          sourceAlias: firstSource?.alias || 'primary',
          fieldKey: firstField?.key || 'id',
          secondarySourceAlias: firstSource?.alias || 'primary',
          secondaryFieldKey: secondField?.key || 'id',
          separator: ' / ',
          label: `${firstField?.label || 'Field 1'} / ${secondField?.label || 'Field 2'}`,
          dataType: 'text',
          printWidthPct: 16,
          printable: true,
          align: 'left',
        },
      ]);
      return;
    }
    setColumns((prev) => [
      ...prev,
      {
        id: `${firstSource?.alias || 'primary'}.${firstField?.key || 'id'}`,
        kind: 'field',
        sourceAlias: firstSource?.alias || 'primary',
        fieldKey: firstField?.key || 'id',
        label: firstField?.label || 'Column',
        dataType: firstField?.dataType || 'text',
        printWidthPct: 12,
        printable: true,
        align: firstField?.dataType === 'number' || firstField?.dataType === 'currency' ? 'right' : 'left',
      },
    ]);
  };

  const moveColumn = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= columns.length || fromIdx === toIdx) return;
    setColumns((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const addHighlightRule = () => {
    const firstCol = resolvedColumnsWithId[0]?.resolvedId || '';
    const secondCol = resolvedColumnsWithId[1]?.resolvedId || firstCol;
    setHighlightRules((prev) => [
      ...prev,
      {
        id: `hl_${Date.now().toString(36).slice(-4)}`,
        target: 'cell',
        targetColumnId: firstCol,
        leftColumnId: firstCol,
        operator: 'gt',
        compareMode: 'column',
        rightColumnId: secondCol,
        value: '0',
        tone: 'red',
        isAlert: true,
        badgeText: 'Alert',
      },
    ]);
  };

  const runPreview = async (modOverride?: ReportModuleSourceKey, configOverride?: ReportConfigSpec) => {
    const mod = modOverride || primaryModule;
    const cfg = configOverride || currentConfig;
    if (!mod) return;
    try {
      setRunning(true);
      setError(null);
      const res = await apiRequest<ReportExecutionResult>('/api/reports/run', {
        method: 'POST',
        body: { primaryModule: mod, config: cfg },
      });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || 'Report execution failed');
    } finally {
      setRunning(false);
    }
  };

  const handleOpenSaved = async (rep: SavedReportListItem) => {
    if (rep.canRun === false) {
      setError(rep.blockedReason || 'You do not have permission to run this report.');
      return;
    }
    applyConfigToBuilder(rep.primaryModule, rep.config, {
      id: rep.id,
      name: rep.name,
      description: rep.description || '',
      isSharedWithCompany: rep.isSharedWithCompany,
      showOnDashboard: Boolean(rep.showOnDashboard),
      defaultAlertsOnly: Boolean(rep.dashboardConfig?.defaultAlertsOnly),
    });
    if (aiEditingReport && aiEditingReport.id !== rep.id) {
      setAiEditingReport(null);
      setAiBaseDraft(null);
      setAiLoadedPreview(null);
      setAiResponse(null);
      setAiMessages([]);
      setAiHasUnsavedChanges(false);
    }
    setActiveStudioTab('builder');
    try {
      setRunning(true);
      setError(null);
      const res = await apiRequest<{ report?: SavedReportDef; result?: ReportExecutionResult } | ReportExecutionResult>(
        `/api/reports/saved/${rep.id}/run`,
        { method: 'POST' }
      );
      const execResult =
        'result' in res && res.result ? res.result : (res as ReportExecutionResult);
      setResult(execResult);
    } catch (err: any) {
      setError(err?.message || 'Failed to run saved report');
    } finally {
      setRunning(false);
    }
  };

  const handleSaveReport = async (pinOverride?: boolean) => {
    if (!reportName.trim()) {
      setError('Please enter a report name before saving.');
      return;
    }
    if (!primaryModule) return;
    try {
      setSaving(true);
      setError(null);
      setNotice(null);
      const pinValue = pinOverride !== undefined ? pinOverride : showOnDashboard;
      const payload = {
        name: reportName.trim(),
        description: reportDesc.trim() || null,
        primaryModule,
        isSharedWithCompany,
        showOnDashboard: pinValue,
        dashboardConfig: {
          defaultAlertsOnly: dashboardAlertsOnlyDefault,
          autoRefreshSec: 180,
          maxRows: 10,
        },
        config: currentConfig,
      };
      if (selectedReportId) {
        await apiRequest(`/api/reports/saved/${selectedReportId}`, {
          method: 'PUT',
          body: payload,
        });
        setShowOnDashboard(pinValue);
        if (aiEditingReport && aiEditingReport.id === selectedReportId) {
          setAiHasUnsavedChanges(false);
          setAiBaseDraft({
            name: payload.name,
            description: payload.description || '',
            primaryModule: payload.primaryModule,
            showOnDashboard: pinValue,
            dashboardConfig: payload.dashboardConfig,
            config: payload.config,
          });
        }
        setNotice(
          pinValue
            ? 'Report updated and pinned to Dashboard!'
            : 'Saved report updated successfully.'
        );
      } else {
        const created = await apiRequest<SavedReportListItem>('/api/reports/saved', {
          method: 'POST',
          body: payload,
        });
        setSelectedReportId(created.id);
        setShowOnDashboard(pinValue);
        setNotice(
          pinValue
            ? 'Report saved and pinned to Dashboard!'
            : 'Report saved to library!'
        );
      }
      await loadInit();
    } catch (err: any) {
      setError(err?.message || 'Could not save report');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePinSaved = async (rep: SavedReportListItem) => {
    try {
      setError(null);
      const nextPin = !rep.showOnDashboard;
      await apiRequest(`/api/reports/saved/${rep.id}/dashboard-pin`, {
        method: 'PATCH',
        body: { showOnDashboard: nextPin },
      });
      if (selectedReportId === rep.id) setShowOnDashboard(nextPin);
      setNotice(
        nextPin
          ? `"${rep.name}" pinned to main Dashboard.`
          : `"${rep.name}" removed from Dashboard.`
      );
      await loadInit();
    } catch (err: any) {
      setError(err?.message || 'Could not update Dashboard pin.');
    }
  };

  const handleDuplicateSaved = async (rep: SavedReportListItem) => {
    try {
      setError(null);
      const created = await apiRequest<SavedReportListItem>(
        `/api/reports/saved/${rep.id}/duplicate`,
        { method: 'POST' }
      );
      setNotice(`Duplicated as "${created.name}".`);
      await loadInit();
    } catch (err: any) {
      setError(err?.message || 'Could not duplicate report.');
    }
  };

  const handleSaveAsCopyFromBuilder = async () => {
    if (!primaryModule) return;
    const baseName = reportName.trim() || 'Custom Report';
    const copyName = baseName.endsWith('(Copy)') ? baseName : `${baseName} (Copy)`;
    try {
      setSaving(true);
      setError(null);
      setNotice(null);
      const created = await apiRequest<SavedReportListItem>('/api/reports/saved', {
        method: 'POST',
        body: {
          name: copyName,
          description: reportDesc.trim() || null,
          primaryModule,
          isSharedWithCompany,
          showOnDashboard,
          dashboardConfig: {
            defaultAlertsOnly: dashboardAlertsOnlyDefault,
            autoRefreshSec: 180,
            maxRows: 10,
          },
          config: currentConfig,
        },
      });
      setSelectedReportId(created.id);
      setReportName(created.name);
      setNotice(`Saved as new copy "${created.name}". Original report remains untouched.`);
      await loadInit();
    } catch (err: any) {
      setError(err?.message || 'Could not save report copy');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/reports/saved/${deleteTarget.id}`, { method: 'DELETE' });
      if (selectedReportId === deleteTarget.id) {
        setSelectedReportId(null);
        setReportName('');
        setReportDesc('');
        setShowOnDashboard(false);
      }
      if (aiEditingReport?.id === deleteTarget.id) {
        setAiEditingReport(null);
        setAiBaseDraft(null);
        setAiLoadedPreview(null);
        setAiResponse(null);
        setAiMessages([]);
      }
      setDeleteTarget(null);
      setNotice('Saved report deleted.');
      await loadInit();
    } catch (err: any) {
      setError(err?.message || 'Could not delete report.');
      setDeleteTarget(null);
    }
  };

  const handleStartNew = () => {
    setSelectedReportId(null);
    setReportName('');
    setReportDesc('');
    setShowOnDashboard(false);
    setDashboardAlertsOnlyDefault(false);
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setJoins([]);
    setEnrichments([]);
    setFilters([]);
    setHighlightRules([]);
    setGroupByColumnId('');
    setAggColumnId('');
    setSortByColumnId('');
    setChartType('none');
    setResult(null);
    setAiEditingReport(null);
    setAiBaseDraft(null);
    setAiLoadedPreview(null);
    setAiResponse(null);
    setAiMessages([]);
    setNotice(null);
    setError(null);
    setActiveStudioTab('builder');
  };

  const handleLoadStarterTemplate = async (tpl: TransportStarterReportTemplate, autoRun = true) => {
    applyConfigToBuilder(tpl.primaryModule, tpl.config, {
      id: null,
      name: tpl.name,
      description: tpl.description,
      isSharedWithCompany: true,
      showOnDashboard: tpl.recommendedDashboardPin,
      defaultAlertsOnly: Boolean(tpl.defaultAlertsOnly),
    });
    setAiEditingReport(null);
    setAiBaseDraft(null);
    setActiveStudioTab('builder');
    setNotice(`Loaded "${tpl.name}" template. Customize columns or click Save.`);
    if (autoRun) {
      await runPreview(tpl.primaryModule, tpl.config);
    }
  };

  // ==================== AI REPORT GENERATOR & EDIT WITH AI ====================
  const activeAiDraft: AiReportGeneratorResponse['reportDraft'] | null =
    aiResponse?.reportDraft || aiBaseDraft || null;

  const activeAiPreview: ReportExecutionResult | null =
    aiResponse?.previewResult || aiLoadedPreview || null;

  const handleStartEditWithAi = useCallback(
    async (rep: SavedReportListItem, useLiveBuilderDraft = false) => {
      if (!isOwner) {
        setError('Only Company Owners can edit saved reports with AI.');
        return;
      }
      if (rep.canRun === false) {
        setError(rep.blockedReason || 'You do not have permission to edit this report.');
        return;
      }

      const initialDraft: AiReportGeneratorResponse['reportDraft'] =
        useLiveBuilderDraft && selectedReportId === rep.id && primaryModule
          ? {
              name: reportName.trim() || rep.name,
              description: reportDesc.trim(),
              primaryModule,
              showOnDashboard,
              dashboardConfig: {
                defaultAlertsOnly: dashboardAlertsOnlyDefault,
                autoRefreshSec: rep.dashboardConfig?.autoRefreshSec ?? 180,
                maxRows: rep.dashboardConfig?.maxRows ?? 10,
              },
              config: currentConfig,
            }
          : {
              name: rep.name,
              description: rep.description || '',
              primaryModule: rep.primaryModule,
              showOnDashboard: Boolean(rep.showOnDashboard),
              dashboardConfig: {
                defaultAlertsOnly: Boolean(rep.dashboardConfig?.defaultAlertsOnly),
                autoRefreshSec: rep.dashboardConfig?.autoRefreshSec ?? 180,
                maxRows: rep.dashboardConfig?.maxRows ?? 10,
              },
              config: rep.config,
            };

      applyConfigToBuilder(initialDraft.primaryModule, initialDraft.config, {
        id: rep.id,
        name: initialDraft.name,
        description: initialDraft.description,
        isSharedWithCompany: rep.isSharedWithCompany,
        showOnDashboard: initialDraft.showOnDashboard,
        defaultAlertsOnly: Boolean(initialDraft.dashboardConfig?.defaultAlertsOnly),
      });

      setAiEditingReport(rep);
      setAiBaseDraft(initialDraft);
      setAiMessages([]);
      setAiResponse(null);
      setAiPrompt('');
      setAiHasUnsavedChanges(false);
      setError(null);
      setNotice(null);
      setActiveStudioTab('ai');

      if (useLiveBuilderDraft && result && selectedReportId === rep.id) {
        setAiLoadedPreview(result);
        setAiInitialLoading(false);
        return;
      }

      setAiLoadedPreview(null);
      try {
        setAiInitialLoading(true);
        const execRes = useLiveBuilderDraft
          ? await apiRequest<ReportExecutionResult>('/api/reports/run', {
              method: 'POST',
              body: {
                primaryModule: initialDraft.primaryModule,
                config: initialDraft.config,
              },
            })
          : await apiRequest<
              { report?: SavedReportDef; result?: ReportExecutionResult } | ReportExecutionResult
            >(`/api/reports/saved/${rep.id}/run`, { method: 'POST' });

        const previewData =
          execRes && typeof execRes === 'object' && 'result' in execRes && execRes.result
            ? execRes.result
            : (execRes as ReportExecutionResult);
        setAiLoadedPreview(previewData);
        setResult(previewData);
      } catch (err: any) {
        setError(err?.message || 'Loaded saved report configuration, but live preview could not execute.');
      } finally {
        setAiInitialLoading(false);
      }
    },
    [
      isOwner,
      selectedReportId,
      primaryModule,
      reportName,
      reportDesc,
      showOnDashboard,
      dashboardAlertsOnlyDefault,
      currentConfig,
      applyConfigToBuilder,
      result,
    ]
  );

  // Deep-link listener so Pinned Dashboard Widgets can jump straight into "Edit with AI"
  useEffect(() => {
    const consumePendingEditAi = (explicitReportId?: number) => {
      if (!isOwner || savedReports.length === 0) return;
      let targetId = explicitReportId;
      if (!targetId) {
        try {
          const raw = window.sessionStorage.getItem('vl_reports_edit_ai_id');
          if (raw) {
            const parsed = Number(raw);
            if (Number.isFinite(parsed) && parsed > 0) targetId = parsed;
          }
        } catch {
          // ignore
        }
      }
      if (!targetId) return;
      const matched = savedReports.find((r) => r.id === targetId);
      if (matched) {
        try {
          window.sessionStorage.removeItem('vl_reports_edit_ai_id');
        } catch {
          // ignore
        }
        handleStartEditWithAi(matched, false);
      }
    };

    consumePendingEditAi();

    const onCustomEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ reportId?: number }>).detail;
      if (detail?.reportId) {
        consumePendingEditAi(detail.reportId);
      }
    };
    window.addEventListener('vahanledger:reports-edit-ai', onCustomEvent);
    return () => window.removeEventListener('vahanledger:reports-edit-ai', onCustomEvent);
  }, [isOwner, savedReports, handleStartEditWithAi]);

  const handleExitAiEditMode = () => {
    setAiEditingReport(null);
    setAiBaseDraft(null);
    setAiLoadedPreview(null);
    setAiResponse(null);
    setAiMessages([]);
    setAiPrompt('');
    setAiHasUnsavedChanges(false);
    setNotice(null);
    setError(null);
  };

  const handleSendAiPrompt = async (promptText?: string) => {
    const text = (promptText ?? aiPrompt).trim();
    if (!text) return;
    try {
      setAiGenerating(true);
      setError(null);
      setNotice(null);
      const nextHistory: AiChatMessage[] = [...aiMessages, { role: 'user', content: text }];
      setAiMessages(nextHistory);
      if (!promptText) setAiPrompt('');

      const res = await apiRequest<AiReportGeneratorResponse>('/api/reports/ai-generate', {
        method: 'POST',
        body: {
          prompt: text,
          currentDraft: activeAiDraft,
          editingReportId: aiEditingReport?.id ?? null,
          conversationHistory: aiMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        },
      });

      setAiResponse(res);
      setAiLoadedPreview(res.previewResult);
      setAiHasUnsavedChanges(true);
      setAiMessages([
        ...nextHistory,
        {
          role: 'assistant',
          content: res.explanation,
          suggestions: res.suggestions,
        },
      ]);

      // Keep Visual Column Builder bidirectionally synchronized when editing a saved report
      if (aiEditingReport) {
        const d = res.reportDraft;
        applyConfigToBuilder(d.primaryModule, d.config, {
          id: aiEditingReport.id,
          name: d.name,
          description: d.description,
          isSharedWithCompany: aiEditingReport.isSharedWithCompany,
          showOnDashboard: d.showOnDashboard,
          defaultAlertsOnly: Boolean(d.dashboardConfig?.defaultAlertsOnly),
        });
        setResult(res.previewResult);
      }
    } catch (err: any) {
      setError(err?.message || 'AI Report Generator failed. Please try rephrasing.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleLoadAiIntoBuilder = () => {
    if (!activeAiDraft) return;
    const d = activeAiDraft;
    applyConfigToBuilder(d.primaryModule, d.config, {
      id: aiEditingReport?.id ?? null,
      name: d.name,
      description: d.description,
      isSharedWithCompany: aiEditingReport?.isSharedWithCompany ?? true,
      showOnDashboard: d.showOnDashboard,
      defaultAlertsOnly: Boolean(d.dashboardConfig?.defaultAlertsOnly),
    });
    if (activeAiPreview) {
      setResult(activeAiPreview);
    }
    setActiveStudioTab('builder');
    setNotice(
      aiEditingReport
        ? `Synced "${d.name}" into Visual Column Builder. Tweak any column, formula, or highlight rule, then click Update Saved Report.`
        : 'AI report loaded into the Visual Column Builder! You can tweak any column, formula, or highlight rule.'
    );
  };

  const handleUpdateAiSavedReport = async () => {
    if (!aiEditingReport || !activeAiDraft) return;
    const d = activeAiDraft;
    try {
      setAiSaving(true);
      setError(null);
      setNotice(null);
      const updated = await apiRequest<SavedReportListItem>(
        `/api/reports/saved/${aiEditingReport.id}`,
        {
          method: 'PUT',
          body: {
            name: d.name.trim() || aiEditingReport.name,
            description: d.description?.trim() || null,
            primaryModule: d.primaryModule,
            isSharedWithCompany: aiEditingReport.isSharedWithCompany,
            showOnDashboard: d.showOnDashboard,
            dashboardConfig: {
              defaultAlertsOnly: Boolean(d.dashboardConfig?.defaultAlertsOnly),
              autoRefreshSec: d.dashboardConfig?.autoRefreshSec ?? aiEditingReport.dashboardConfig?.autoRefreshSec ?? 180,
              maxRows: d.dashboardConfig?.maxRows ?? aiEditingReport.dashboardConfig?.maxRows ?? 10,
            },
            config: d.config,
          },
        }
      );

      const refreshedSaved: SavedReportListItem = {
        ...aiEditingReport,
        ...updated,
      };
      setAiEditingReport(refreshedSaved);
      setAiBaseDraft({
        name: refreshedSaved.name,
        description: refreshedSaved.description || '',
        primaryModule: refreshedSaved.primaryModule,
        showOnDashboard: Boolean(refreshedSaved.showOnDashboard),
        dashboardConfig: {
          defaultAlertsOnly: Boolean(refreshedSaved.dashboardConfig?.defaultAlertsOnly),
          autoRefreshSec: refreshedSaved.dashboardConfig?.autoRefreshSec ?? 180,
          maxRows: refreshedSaved.dashboardConfig?.maxRows ?? 10,
        },
        config: refreshedSaved.config,
      });
      setSelectedReportId(refreshedSaved.id);
      setShowOnDashboard(Boolean(refreshedSaved.showOnDashboard));
      setAiHasUnsavedChanges(false);
      await loadInit();
      setNotice(
        refreshedSaved.showOnDashboard
          ? `Updated "${refreshedSaved.name}"! Your pinned Dashboard widget now reflects the changes.`
          : `Updated saved report "${refreshedSaved.name}" cleanly.`
      );
    } catch (err: any) {
      setError(err?.message || 'Could not update saved report.');
    } finally {
      setAiSaving(false);
    }
  };

  const handleSaveAiAsCopy = async () => {
    if (!activeAiDraft) return;
    const d = activeAiDraft;
    const rawName = d.name.trim() || aiEditingReport?.name || 'Custom Report';
    const copyName =
      aiEditingReport && rawName.toLowerCase() === aiEditingReport.name.trim().toLowerCase()
        ? `${rawName} (Copy)`
        : rawName;
    try {
      setAiSaving(true);
      setError(null);
      setNotice(null);
      const created = await apiRequest<SavedReportListItem>('/api/reports/saved', {
        method: 'POST',
        body: {
          name: copyName,
          description: d.description?.trim() || null,
          primaryModule: d.primaryModule,
          isSharedWithCompany: aiEditingReport?.isSharedWithCompany ?? true,
          showOnDashboard: d.showOnDashboard,
          dashboardConfig: {
            defaultAlertsOnly: Boolean(d.dashboardConfig?.defaultAlertsOnly),
            autoRefreshSec: d.dashboardConfig?.autoRefreshSec ?? 180,
            maxRows: d.dashboardConfig?.maxRows ?? 10,
          },
          config: d.config,
        },
      });
      await loadInit();
      setSelectedReportId(created.id);
      setAiEditingReport(created);
      setAiBaseDraft({
        name: created.name,
        description: created.description || '',
        primaryModule: created.primaryModule,
        showOnDashboard: Boolean(created.showOnDashboard),
        dashboardConfig: {
          defaultAlertsOnly: Boolean(created.dashboardConfig?.defaultAlertsOnly),
          autoRefreshSec: created.dashboardConfig?.autoRefreshSec ?? 180,
          maxRows: created.dashboardConfig?.maxRows ?? 10,
        },
        config: created.config,
      });
      setAiHasUnsavedChanges(false);
      setNotice(`Saved modified version as "${created.name}". The original report remains untouched.`);
    } catch (err: any) {
      setError(err?.message || 'Could not save report copy.');
    } finally {
      setAiSaving(false);
    }
  };

  const handleSaveAiReport = async (pinToDashboard: boolean) => {
    if (!aiResponse) return;
    const d = aiResponse.reportDraft;
    try {
      setAiSaving(true);
      setError(null);
      const created = await apiRequest<SavedReportListItem>('/api/reports/saved', {
        method: 'POST',
        body: {
          name: d.name,
          description: d.description,
          primaryModule: d.primaryModule,
          isSharedWithCompany: true,
          showOnDashboard: pinToDashboard,
          dashboardConfig: {
            defaultAlertsOnly: Boolean(d.dashboardConfig?.defaultAlertsOnly),
            autoRefreshSec: 180,
            maxRows: 10,
          },
          config: d.config,
        },
      });
      await loadInit();
      setSelectedReportId(created.id);
      setNotice(
        pinToDashboard
          ? `Saved "${created.name}" and pinned it to the main Dashboard!`
          : `Saved "${created.name}" to your Saved Reports library!`
      );
    } catch (err: any) {
      setError(err?.message || 'Could not save AI report.');
    } finally {
      setAiSaving(false);
    }
  };

  const availableRelationsToAdd = useMemo(
    () => (primaryMeta?.relations || []).filter((r) => !joins.some((j) => j.joinId === r.joinId)),
    [primaryMeta, joins]
  );

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Custom Report Studio &amp; AI Report Generator
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Build transport-ready multi-step reports with custom columns, formulas, Red/Green benchmark highlights, WhatsApp summaries &amp; one-click Dashboard pinning.
            </p>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => openBenchmarkMaster()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Route className="w-3.5 h-3.5 text-blue-600" />
              <span>Manage Route Benchmarks</span>
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-500 hover:text-red-800 text-[11px] font-semibold cursor-pointer">
            Dismiss
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            <span>{notice}</span>
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-600 hover:text-emerald-900 text-[11px] font-semibold cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left Saved Reports Library */}
        <div className="xl:col-span-3 space-y-3 print:hidden">
          <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Compliance Reports
            </div>
            <button
              type="button"
              onClick={() => setActiveStudioTab('vehicle_doc_expiry')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeStudioTab === 'vehicle_doc_expiry'
                  ? 'bg-teal-700 text-white'
                  : 'bg-teal-50/80 text-teal-900 border border-teal-200 hover:bg-teal-100/80'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <FileCheck2 className="w-4 h-4 shrink-0" />
                <span>Vehicle Document Expiry</span>
              </span>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                  activeStudioTab === 'vehicle_doc_expiry'
                    ? 'bg-teal-800 text-teal-100'
                    : 'bg-white text-teal-700'
                }`}
              >
                LIVE
              </span>
            </button>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-blue-600" />
                <span>Saved Reports ({savedReports.length})</span>
              </div>
              {isOwner && (
                <button
                  type="button"
                  onClick={handleStartNew}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>New</span>
                </button>
              )}
            </div>

            {loadingInit ? (
              <div className="py-6 text-center text-xs text-slate-400">Loading reports...</div>
            ) : savedReports.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 space-y-2">
                <p>No saved reports yet.</p>
                <p className="text-[11px] text-slate-400">
                  Start with a Transport Template or Generate with AI!
                </p>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[540px] overflow-y-auto pr-0.5">
                {savedReports.map((rep) => {
                  const active = selectedReportId === rep.id;
                  const blocked = rep.canRun === false;
                  return (
                    <div
                      key={rep.id}
                      className={`rounded-lg border p-2.5 transition-colors ${
                        active
                          ? 'border-blue-400 bg-blue-50/70'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenSaved(rep)}
                          className="text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                            {blocked && <Lock className="w-3 h-3 text-slate-400 shrink-0" />}
                            <span className="truncate">{rep.name}</span>
                          </div>
                          {rep.description && (
                            <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                              {rep.description}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                            {rep.showOnDashboard && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                                <Pin className="w-2.5 h-2.5" />
                                <span>Pinned</span>
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400 uppercase font-mono">
                              {rep.primaryModule.replace('custom:', '')}
                            </span>
                          </div>
                        </button>

                        {isOwner && (
                          <div className="flex flex-col gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleTogglePinSaved(rep)}
                              className={`p-1 rounded cursor-pointer ${
                                rep.showOnDashboard
                                  ? 'text-blue-700 bg-blue-100 hover:bg-blue-200'
                                  : 'text-slate-400 hover:text-blue-700 hover:bg-slate-100'
                              }`}
                              title={rep.showOnDashboard ? 'Unpin from Dashboard' : 'Pin to Dashboard'}
                            >
                              {rep.showOnDashboard ? (
                                <PinOff className="w-3.5 h-3.5" />
                              ) : (
                                <Pin className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicateSaved(rep)}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                              title="Duplicate report template"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(rep)}
                              className="p-1 rounded text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                              title="Delete report"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {isOwner && !blocked && (
                        <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleStartEditWithAi(rep, false)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                              aiEditingReport?.id === rep.id && activeStudioTab === 'ai'
                                ? 'bg-blue-700 text-white'
                                : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200'
                            }`}
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Edit with AI</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenSaved(rep)}
                            className="text-[11px] font-medium text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                          >
                            Open Builder
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Main Studio Workspace */}
        <div className="xl:col-span-9 print:col-span-12 space-y-4">
          {/* Mode Switcher Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-1.5 flex flex-wrap items-center justify-between gap-2 print:hidden">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveStudioTab('builder')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeStudioTab === 'builder'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Visual Column Builder</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveStudioTab('ai')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeStudioTab === 'ai'
                    ? 'bg-blue-700 text-white'
                    : 'text-blue-700 bg-blue-50/70 hover:bg-blue-100'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{aiEditingReport ? 'Edit with AI' : 'Generate with AI'}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveStudioTab('templates')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeStudioTab === 'templates'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <LayoutTemplate className="w-3.5 h-3.5" />
                <span>Starter Templates ({TRANSPORT_REPORT_STARTER_TEMPLATES.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveStudioTab('vehicle_doc_expiry')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeStudioTab === 'vehicle_doc_expiry'
                    ? 'bg-teal-700 text-white'
                    : 'text-teal-800 bg-teal-50/80 hover:bg-teal-100'
                }`}
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Vehicle Doc Expiry Report</span>
              </button>
            </div>

            {embedded && onNavigate && (
              <button
                type="button"
                onClick={() => openBenchmarkMaster()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Route className="w-3.5 h-3.5 text-blue-600" />
                <span>Route Benchmarks</span>
              </button>
            )}
          </div>

          {/* ==================== TAB 0: VEHICLE DOCUMENT EXPIRY REPORT ==================== */}
          {activeStudioTab === 'vehicle_doc_expiry' && <VehicleDocExpiryReportPanel />}

          {/* ==================== TAB 1: STARTER TEMPLATES ==================== */}
          {activeStudioTab === 'templates' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {TRANSPORT_REPORT_STARTER_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.key}
                  className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3 hover:border-blue-300 transition-colors"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold uppercase tracking-wide">
                        {tpl.badge}
                      </span>
                      {tpl.recommendedDashboardPin && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700">
                          <Pin className="w-3 h-3" />
                          <span>Dashboard Ready</span>
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{tpl.name}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{tpl.description}</p>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {tpl.config.columns.slice(0, 6).map((c) => (
                        <span
                          key={c.id || c.label}
                          className="px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 text-[10px] text-slate-600"
                        >
                          {c.label}
                        </span>
                      ))}
                      {tpl.config.columns.length > 6 && (
                        <span className="px-1.5 py-0.5 text-[10px] text-slate-400">
                          +{tpl.config.columns.length - 6} more
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleLoadStarterTemplate(tpl, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Run &amp; Customize</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleLoadStarterTemplate(tpl, false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      <span>Open in Builder</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ==================== TAB 2: AI REPORT GENERATOR / EDIT WITH AI ==================== */}
          {activeStudioTab === 'ai' && (
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-blue-200 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Wand2 className="w-4 h-4 text-blue-700" />
                        <span>
                          {aiEditingReport ? 'Edit Saved Report with AI' : 'AI Report Generator'}
                        </span>
                      </h2>
                      {aiEditingReport && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                          Editing: {aiEditingReport.name}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {aiEditingReport
                        ? 'Describe only the changes you want in plain English. All untouched columns, formulas, highlight rules, and Dashboard settings stay intact.'
                        : 'Describe any transport audit or financial report in plain English. VahanLedger builds the exact columns, multi-step vehicle/LR chains, formulas, and Red/Green highlights on your live data.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {aiEditingReport ? (
                      <button
                        type="button"
                        onClick={handleExitAiEditMode}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        <X className="w-3 h-3" />
                        <span>New AI Report</span>
                      </button>
                    ) : (
                      aiMessages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setAiMessages([]);
                            setAiResponse(null);
                          }}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
                        >
                          Reset Chat
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Loaded Saved Report Current Configuration Summary */}
                {aiEditingReport && activeAiDraft && (
                  <div className="rounded-lg border border-blue-200/80 bg-blue-50/40 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-bold text-slate-800 uppercase tracking-wide">
                        Current Loaded Report Structure
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                          {catalogMap.get(activeAiDraft.primaryModule)?.label ||
                            activeAiDraft.primaryModule}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                          {DATE_PRESETS.find(
                            (p) => p.value === (activeAiDraft.config.dateWindow?.preset || 'all')
                          )?.label || 'All Dates'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold ${
                            activeAiDraft.showOnDashboard
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <Pin className="w-2.5 h-2.5" />
                          <span>
                            {activeAiDraft.showOnDashboard
                              ? 'Pinned to Dashboard'
                              : 'Not Pinned'}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="font-semibold text-slate-600">
                          Columns ({activeAiDraft.config.columns.length}):{' '}
                        </span>
                        <span className="text-slate-800">
                          {activeAiDraft.config.columns.map((c) => c.label).join(' · ') || 'None'}
                        </span>
                      </div>
                      <div className="space-y-0.5">
                        <div>
                          <span className="font-semibold text-slate-600">Lookups &amp; Joins: </span>
                          <span className="text-slate-800">
                            {[
                              ...(activeAiDraft.config.enrichments || []).map((e) => {
                                const def = REPORT_ENRICHMENT_CATALOG.find(
                                  (c) => c.enrichmentType === e.type
                                );
                                return def ? def.groupLabel : e.type;
                              }),
                              ...(activeAiDraft.config.joins || []).map(
                                (j) =>
                                  catalogMap.get(j.targetModuleKey)?.label || j.targetModuleKey
                              ),
                            ].join(', ') || 'Direct fields only'}
                          </span>
                        </div>
                        <div>
                          <span className="font-semibold text-slate-600">Rules &amp; Formulas: </span>
                          <span className="text-slate-800">
                            {
                              activeAiDraft.config.columns.filter((c) => c.kind === 'formula')
                                .length
                            }{' '}
                            formula(s) · {(activeAiDraft.config.highlightRules || []).length}{' '}
                            highlight rule(s) · {(activeAiDraft.config.filters || []).length}{' '}
                            filter(s)
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* One-click prompt chips (Edit suggestions when editing a saved report, Starter prompts when creating new) */}
                {aiMessages.length === 0 && (
                  aiEditingReport && activeAiDraft ? (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Try a plain-English edit request:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'Change Loading Date to fetch the previous LR date before today',
                          'Add Driver Mobile No column',
                          'Change excess fuel highlight threshold to +10 Ltrs',
                          activeAiDraft.showOnDashboard
                            ? 'Unpin this report from Dashboard'
                            : 'Pin this report to Dashboard',
                        ].map((example) => (
                          <button
                            key={example}
                            type="button"
                            onClick={() => setAiPrompt(example)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:border-blue-300 hover:bg-blue-50 text-[11px] font-medium text-slate-700 hover:text-blue-800 transition-colors cursor-pointer"
                          >
                            &ldquo;{example}&rdquo;
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {AI_EXAMPLE_PROMPTS.map((ex) => (
                        <button
                          key={ex.title}
                          type="button"
                          onClick={() => setAiPrompt(ex.prompt)}
                          className="text-left p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 hover:border-blue-300 hover:bg-blue-50/50 transition-colors cursor-pointer"
                        >
                          <div className="text-[11px] font-semibold text-blue-800">{ex.title}</div>
                          <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                            {ex.prompt}
                          </div>
                        </button>
                      ))}
                    </div>
                  )
                )}

                {/* Conversation History */}
                {aiMessages.length > 0 && (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                    {aiMessages.map((msg, idx) => (
                      <div
                        key={idx}
                        className={`rounded-lg px-3.5 py-2.5 text-xs ${
                          msg.role === 'user'
                            ? 'bg-slate-900 text-white ml-8'
                            : 'bg-blue-50/70 border border-blue-200 text-slate-800 mr-4'
                        }`}
                      >
                        <div className="text-[10px] font-semibold uppercase tracking-wider opacity-70 mb-1">
                          {msg.role === 'user' ? 'Your Request' : 'AI Report Plan'}
                        </div>
                        <div className="leading-relaxed whitespace-pre-line">{msg.content}</div>
                        {msg.suggestions && msg.suggestions.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {msg.suggestions.map((sug, sIdx) => (
                              <button
                                key={sIdx}
                                type="button"
                                disabled={aiGenerating}
                                onClick={() => handleSendAiPrompt(sug)}
                                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white border border-blue-200 text-blue-800 hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
                              >
                                + {sug}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Prompt Input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendAiPrompt();
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <textarea
                    rows={2}
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder={
                      aiEditingReport
                        ? 'Describe what to change (e.g. "Change Loading Date to fetch the previous LR date before today", "Add Driver Mobile No column", or "Unpin from Dashboard")...'
                        : aiResponse
                        ? 'Ask a follow-up refinement (e.g. "Also add Ideal Fastag and highlight excess Fastag in Amber")...'
                        : 'Describe the report you want in plain English...'
                    }
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-none"
                  />
                  <button
                    type="submit"
                    disabled={aiGenerating || !aiPrompt.trim()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    {aiGenerating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{aiEditingReport ? 'Updating...' : 'Building...'}</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {aiEditingReport
                            ? 'Apply AI Edit'
                            : aiResponse
                            ? 'Refine Report'
                            : 'Generate Report'}
                        </span>
                      </>
                    )}
                  </button>
                </form>
              </div>

              {/* AI Draft / Loaded Saved Report Live Preview */}
              {activeAiDraft && (aiInitialLoading || activeAiPreview) && (
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-sm font-bold text-slate-900">
                          {activeAiDraft.name}
                        </div>
                        {aiEditingReport && aiHasUnsavedChanges && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                            Previewing AI Edits (Not Yet Saved)
                          </span>
                        )}
                      </div>
                      {activeAiDraft.description && (
                        <div className="text-xs text-slate-500 mt-0.5">
                          {activeAiDraft.description}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleLoadAiIntoBuilder}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>
                          {aiEditingReport ? 'Tweak in Visual Builder' : 'Open in Visual Builder'}
                        </span>
                      </button>

                      {isOwner &&
                        (aiEditingReport ? (
                          <>
                            <button
                              type="button"
                              disabled={aiSaving}
                              onClick={handleSaveAiAsCopy}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Save as Copy</span>
                            </button>
                            <button
                              type="button"
                              disabled={aiSaving}
                              onClick={handleUpdateAiSavedReport}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>{aiSaving ? 'Updating...' : 'Update Saved Report'}</span>
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={aiSaving}
                              onClick={() => handleSaveAiReport(false)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>Save Report</span>
                            </button>
                            <button
                              type="button"
                              disabled={aiSaving}
                              onClick={() => handleSaveAiReport(true)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Pin className="w-3.5 h-3.5" />
                              <span>Save &amp; Pin to Dashboard</span>
                            </button>
                          </>
                        ))}
                    </div>
                  </div>

                  {aiInitialLoading ? (
                    <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                      <span>Loading live preview for saved report...</span>
                    </div>
                  ) : activeAiPreview ? (
                    <ReportResultViewer
                      reportName={activeAiDraft.name}
                      companyName={erp?.activeCompany.name}
                      primaryModule={activeAiDraft.primaryModule}
                      config={activeAiDraft.config}
                      result={activeAiPreview}
                      onOpenBenchmarkMaster={openBenchmarkMaster}
                    />
                  ) : null}
                </div>
              )}
            </div>
          )}

          {/* ==================== TAB 3: VISUAL COLUMN BUILDER ==================== */}
          {activeStudioTab === 'builder' && (
            <div className="space-y-4">
              {/* Step 1: Data Source, Date Window & Smart Transport Chains */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Primary Module
                    </label>
                    <select
                      disabled={!isOwner}
                      value={primaryModule}
                      onChange={(e) => handlePrimaryModuleChange(e.target.value as ReportModuleSourceKey)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    >
                      {catalog.map((m) => (
                        <option key={m.moduleKey} value={m.moduleKey}>
                          {m.label} {m.category === 'Custom Module' ? '(Custom)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Date Window
                    </label>
                    <select
                      disabled={!isOwner}
                      value={datePreset}
                      onChange={(e) => setDatePreset(e.target.value as ReportDatePreset)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                    >
                      {DATE_PRESETS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {datePreset === 'custom' ? (
                    <>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">From</label>
                        <input
                          type="date"
                          value={dateFrom}
                          onChange={(e) => setDateFrom(e.target.value)}
                          className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">To</label>
                        <input
                          type="date"
                          value={dateTo}
                          onChange={(e) => setDateTo(e.target.value)}
                          className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200"
                        />
                      </div>
                    </>
                  ) : (
                    <div className="md:col-span-5 flex items-end justify-end gap-2">
                      {isOwner && availableRelationsToAdd.length > 0 && (
                        <div className="flex items-center gap-1">
                          <Link2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) {
                                addJoinFromRelation(e.target.value);
                                e.target.value = '';
                              }
                            }}
                            className="px-2.5 py-2 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700"
                          >
                            <option value="">+ Link Related Module...</option>
                            {availableRelationsToAdd.map((rel) => (
                              <option key={rel.joinId} value={rel.joinId}>
                                {rel.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => runPreview()}
                        disabled={running || !primaryModule}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{running ? 'Running...' : 'Run Live Preview'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Smart Multi-Step Transport Chains (available when Primary is LRs) */}
                {primaryModule === 'lrs' && isOwner && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                      Smart Transport Multi-Step Lookups (LR Chains)
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      {REPORT_ENRICHMENT_CATALOG.map((enrDef) => {
                        const activeEnr = enrichments.find((e) => e.type === enrDef.enrichmentType);
                        return (
                          <div
                            key={enrDef.enrichmentType}
                            className={`rounded-lg border p-2.5 transition-colors ${
                              activeEnr
                                ? 'border-blue-300 bg-blue-50/60'
                                : 'border-slate-200 bg-slate-50/40'
                            }`}
                          >
                            <label className="flex items-start gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(activeEnr)}
                                onChange={() => toggleEnrichment(enrDef.enrichmentType)}
                                className="mt-0.5 rounded border-slate-300 text-blue-600"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900">{enrDef.groupLabel}</div>
                                <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                                  {enrDef.description}
                                </div>
                              </div>
                            </label>
                            {activeEnr && enrDef.enrichmentType !== 'previous_lr_for_vehicle' && (
                              <div className="mt-2 pl-5 flex items-center gap-1.5 text-[11px]">
                                <span className="text-slate-500">Match on:</span>
                                <select
                                  value={activeEnr.targetScope || 'current_lr'}
                                  onChange={(e) =>
                                    updateEnrichmentScope(
                                      enrDef.enrichmentType,
                                      e.target.value as 'current_lr' | 'previous_lr'
                                    )
                                  }
                                  className="px-2 py-0.5 rounded border border-blue-200 bg-white text-[11px] font-medium text-slate-800"
                                >
                                  <option value="current_lr">Current LR</option>
                                  <option value="previous_lr">Vehicle&apos;s Previous LR</option>
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Active Linked Module Joins */}
                {joins.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                      Linked Modules ({joins.length})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {joins.map((j, idx) => {
                        const targetMod = catalogMap.get(j.targetModuleKey);
                        return (
                          <div
                            key={j.alias}
                            className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                          >
                            <Link2 className="w-3.5 h-3.5 text-blue-600" />
                            <span className="font-semibold text-slate-800">
                              {targetMod?.label || j.targetModuleKey}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono">
                              ({j.localFieldKey} = {j.foreignFieldKey})
                            </span>
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() => setJoins((prev) => prev.filter((_, i) => i !== idx))}
                                className="text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Step 2: Row-by-Row Column Builder */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Column Builder ({columns.length} columns)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Drag rows to reorder, rename titles, combine two fields, write formulas, and control Print Width %.
                    </p>
                  </div>
                  {isOwner && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => addColumn('serial')}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        + Sr No
                      </button>
                      <button
                        type="button"
                        onClick={() => addColumn('field')}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                      >
                        + Field Column
                      </button>
                      <button
                        type="button"
                        onClick={() => addColumn('combined')}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer"
                      >
                        + Combine 2 Fields
                      </button>
                      <button
                        type="button"
                        onClick={() => addColumn('formula')}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        + Formula Column
                      </button>
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                        <th className="py-2 px-2 w-12">Order</th>
                        <th className="py-2 px-2 w-24">Type</th>
                        <th className="py-2 px-2 min-w-[140px]">Column Title</th>
                        <th className="py-2 px-2 min-w-[240px]">Data Source / Expression</th>
                        <th className="py-2 px-2 w-24">Format</th>
                        <th className="py-2 px-2 w-16 text-center">Width %</th>
                        <th className="py-2 px-2 w-14 text-center">Print</th>
                        {isOwner && <th className="py-2 px-2 w-8" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {columns.map((col, idx) => {
                        const kind = col.kind || 'field';
                        const colId = resolveReportColumnId(col, idx);
                        return (
                          <tr
                            key={colId + '_' + idx}
                            draggable={isOwner}
                            onDragStart={() => setDragColIdx(idx)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => {
                              if (dragColIdx !== null) moveColumn(dragColIdx, idx);
                              setDragColIdx(null);
                            }}
                            className="hover:bg-slate-50/70"
                          >
                            <td className="py-1.5 px-2 whitespace-nowrap">
                              <div className="flex items-center gap-0.5 text-slate-400">
                                <GripVertical className="w-3.5 h-3.5 cursor-grab" />
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveColumn(idx, idx - 1)}
                                  className="p-0.5 hover:text-slate-800 disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === columns.length - 1}
                                  onClick={() => moveColumn(idx, idx + 1)}
                                  className="p-0.5 hover:text-slate-800 disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                            <td className="py-1.5 px-2">
                              <select
                                disabled={!isOwner}
                                value={kind}
                                onChange={(e) => {
                                  const nextKind = e.target.value as ReportColumnSpec['kind'];
                                  setColumns((prev) =>
                                    prev.map((c, i) =>
                                      i === idx
                                        ? {
                                            ...c,
                                            kind: nextKind,
                                            separator: nextKind === 'combined' ? c.separator || ' / ' : c.separator,
                                          }
                                        : c
                                    )
                                  );
                                }}
                                className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                              >
                                <option value="field">Field</option>
                                <option value="combined">Combine 2</option>
                                <option value="formula">Formula</option>
                                <option value="serial">Sr No</option>
                              </select>
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                disabled={!isOwner}
                                value={col.label}
                                onChange={(e) =>
                                  setColumns((prev) =>
                                    prev.map((c, i) => (i === idx ? { ...c, label: e.target.value } : c))
                                  )
                                }
                                className="w-full px-2 py-1 rounded border border-slate-200 text-xs font-medium"
                                placeholder="Column Header"
                              />
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate max-w-[160px]">
                                {colId}
                              </div>
                            </td>
                            <td className="py-1.5 px-2">
                              {kind === 'serial' ? (
                                <span className="text-[11px] text-slate-500">Auto-numbered (1, 2, 3...)</span>
                              ) : kind === 'formula' ? (
                                <div className="space-y-1">
                                  <input
                                    disabled={!isOwner}
                                    value={col.formulaExpression || ''}
                                    onChange={(e) =>
                                      setColumns((prev) =>
                                        prev.map((c, i) =>
                                          i === idx ? { ...c, formulaExpression: e.target.value } : c
                                        )
                                      )
                                    }
                                    placeholder="e.g. totalFuelLitres - idealFuelQty"
                                    className="w-full px-2 py-1 rounded border border-emerald-200 bg-emerald-50/30 font-mono text-[11px]"
                                  />
                                  <div className="flex flex-wrap gap-1">
                                    {resolvedColumnsWithId
                                      .filter((other, oIdx) => oIdx !== idx && other.kind !== 'serial')
                                      .slice(0, 6)
                                      .map((other) => {
                                        const token = other.fieldKey || other.resolvedId;
                                        return (
                                          <button
                                            key={other.resolvedId}
                                            type="button"
                                            onClick={() =>
                                              setColumns((prev) =>
                                                prev.map((c, i) =>
                                                  i === idx
                                                    ? {
                                                        ...c,
                                                        formulaExpression: `${c.formulaExpression || ''}${
                                                          c.formulaExpression ? ' ' : ''
                                                        }${token}`,
                                                      }
                                                    : c
                                                )
                                              )
                                            }
                                            className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-emerald-100 text-[10px] font-mono text-slate-600 cursor-pointer"
                                            title={`Insert ${other.label}`}
                                          >
                                            +{token}
                                          </button>
                                        );
                                      })}
                                  </div>
                                </div>
                              ) : kind === 'combined' ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  <select
                                    disabled={!isOwner}
                                    value={`${col.sourceAlias}::${col.fieldKey}`}
                                    onChange={(e) => {
                                      const [sa, fk] = e.target.value.split('::');
                                      setColumns((prev) =>
                                        prev.map((c, i) =>
                                          i === idx ? { ...c, sourceAlias: sa, fieldKey: fk } : c
                                        )
                                      );
                                    }}
                                    className="flex-1 min-w-[110px] px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                                  >
                                    {availableSources.map((src) => (
                                      <optgroup key={src.alias} label={src.label}>
                                        {src.fields.map((f) => (
                                          <option key={`${src.alias}::${f.key}`} value={`${src.alias}::${f.key}`}>
                                            {f.label}
                                          </option>
                                        ))}
                                      </optgroup>
                                    ))}
                                  </select>
                                  <input
                                    disabled={!isOwner}
                                    value={col.separator ?? ' / '}
                                    onChange={(e) =>
                                      setColumns((prev) =>
                                        prev.map((c, i) => (i === idx ? { ...c, separator: e.target.value } : c))
                                      )
                                    }
                                    className="w-12 px-1.5 py-1 rounded border border-slate-200 text-center font-mono text-[11px]"
                                    title="Separator"
                                  />
                                  <select
                                    disabled={!isOwner}
                                    value={`${col.secondarySourceAlias || col.sourceAlias}::${col.secondaryFieldKey || col.fieldKey}`}
                                    onChange={(e) => {
                                      const [sa, fk] = e.target.value.split('::');
                                      setColumns((prev) =>
                                        prev.map((c, i) =>
                                          i === idx
                                            ? { ...c, secondarySourceAlias: sa, secondaryFieldKey: fk }
                                            : c
                                        )
                                      );
                                    }}
                                    className="flex-1 min-w-[110px] px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                                  >
                                    {availableSources.map((src) => (
                                      <optgroup key={src.alias} label={src.label}>
                                        {src.fields.map((f) => (
                                          <option key={`${src.alias}::${f.key}`} value={`${src.alias}::${f.key}`}>
                                            {f.label}
                                          </option>
                                        ))}
                                      </optgroup>
                                    ))}
                                  </select>
                                </div>
                              ) : (
                                <select
                                  disabled={!isOwner}
                                  value={`${col.sourceAlias}::${col.fieldKey}`}
                                  onChange={(e) => {
                                    const [sa, fk] = e.target.value.split('::');
                                    const foundField = availableSources
                                      .find((s) => s.alias === sa)
                                      ?.fields.find((f) => f.key === fk);
                                    setColumns((prev) =>
                                      prev.map((c, i) =>
                                        i === idx
                                          ? {
                                              ...c,
                                              id: `${sa}.${fk}`,
                                              sourceAlias: sa,
                                              fieldKey: fk,
                                              label: foundField?.label || c.label,
                                              dataType: foundField?.dataType || c.dataType,
                                            }
                                          : c
                                      )
                                    );
                                  }}
                                  className="w-full px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                                >
                                  {availableSources.map((src) => (
                                    <optgroup key={src.alias} label={src.label}>
                                      {src.fields.map((f) => (
                                        <option key={`${src.alias}::${f.key}`} value={`${src.alias}::${f.key}`}>
                                          {f.label}
                                        </option>
                                      ))}
                                    </optgroup>
                                  ))}
                                </select>
                              )}
                            </td>
                            <td className="py-1.5 px-2">
                              <select
                                disabled={!isOwner}
                                value={col.dataType || 'text'}
                                onChange={(e) =>
                                  setColumns((prev) =>
                                    prev.map((c, i) =>
                                      i === idx ? { ...c, dataType: e.target.value as any } : c
                                    )
                                  )
                                }
                                className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                              >
                                <option value="text">Text</option>
                                <option value="number">Number</option>
                                <option value="currency">Currency (₹)</option>
                                <option value="date">Date</option>
                              </select>
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <input
                                disabled={!isOwner}
                                type="number"
                                min={4}
                                max={60}
                                value={col.printWidthPct ?? 12}
                                onChange={(e) =>
                                  setColumns((prev) =>
                                    prev.map((c, i) =>
                                      i === idx
                                        ? { ...c, printWidthPct: Number(e.target.value) || undefined }
                                        : c
                                    )
                                  )
                                }
                                className="w-14 px-1.5 py-1 rounded border border-slate-200 text-center font-mono text-[11px]"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <input
                                disabled={!isOwner}
                                type="checkbox"
                                checked={col.printable !== false}
                                onChange={(e) =>
                                  setColumns((prev) =>
                                    prev.map((c, i) =>
                                      i === idx ? { ...c, printable: e.target.checked } : c
                                    )
                                  )
                                }
                                className="rounded border-slate-300 text-blue-600"
                              />
                            </td>
                            {isOwner && (
                              <td className="py-1.5 px-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => setColumns((prev) => prev.filter((_, i) => i !== idx))}
                                  className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Step 3: Conditional Highlighting (Red/Green/Amber/Blue) */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-red-600" />
                      <span>Conditional Highlighting &amp; Alerts ({highlightRules.length})</span>
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Compare any column against a fixed value OR another column (e.g. Actual Fuel &gt; Ideal Fuel in Red, &lt;= Ideal Fuel in Green).
                    </p>
                  </div>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={addHighlightRule}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Highlight Rule</span>
                    </button>
                  )}
                </div>

                {highlightRules.length > 0 && (
                  <div className="space-y-2">
                    {highlightRules.map((rule, rIdx) => (
                      <div
                        key={rule.id}
                        className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-slate-50 border border-slate-200 rounded-lg p-2 text-xs"
                      >
                        <div className="md:col-span-2">
                          <select
                            disabled={!isOwner}
                            value={rule.leftColumnId}
                            onChange={(e) =>
                              setHighlightRules((prev) =>
                                prev.map((r, i) =>
                                  i === rIdx
                                    ? { ...r, leftColumnId: e.target.value, targetColumnId: e.target.value }
                                    : r
                                )
                              )
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                          >
                            {resolvedColumnsWithId.map((c) => (
                              <option key={c.resolvedId} value={c.resolvedId}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-2">
                          <select
                            disabled={!isOwner}
                            value={rule.operator}
                            onChange={(e) =>
                              setHighlightRules((prev) =>
                                prev.map((r, i) =>
                                  i === rIdx ? { ...r, operator: e.target.value as ConditionOperator } : r
                                )
                              )
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                          >
                            {HIGHLIGHT_OPERATORS.map((op) => (
                              <option key={op.value} value={op.value}>
                                {op.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-1">
                          <select
                            disabled={!isOwner}
                            value={rule.compareMode}
                            onChange={(e) =>
                              setHighlightRules((prev) =>
                                prev.map((r, i) =>
                                  i === rIdx ? { ...r, compareMode: e.target.value as 'value' | 'column' } : r
                                )
                              )
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                          >
                            <option value="value">Val</option>
                            <option value="column">Col</option>
                          </select>
                        </div>
                        <div className="md:col-span-2">
                          {rule.compareMode === 'column' ? (
                            <select
                              disabled={!isOwner}
                              value={rule.rightColumnId || ''}
                              onChange={(e) =>
                                setHighlightRules((prev) =>
                                  prev.map((r, i) =>
                                    i === rIdx ? { ...r, rightColumnId: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                            >
                              {resolvedColumnsWithId.map((c) => (
                                <option key={c.resolvedId} value={c.resolvedId}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              disabled={!isOwner}
                              value={rule.value ?? ''}
                              onChange={(e) =>
                                setHighlightRules((prev) =>
                                  prev.map((r, i) => (i === rIdx ? { ...r, value: e.target.value } : r))
                                )
                              }
                              placeholder="Threshold value"
                              className="w-full px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-mono"
                            />
                          )}
                        </div>
                        <div className="md:col-span-2 flex items-center gap-1">
                          <select
                            disabled={!isOwner}
                            value={rule.tone}
                            onChange={(e) =>
                              setHighlightRules((prev) =>
                                prev.map((r, i) =>
                                  i === rIdx ? { ...r, tone: e.target.value as ReportHighlightTone } : r
                                )
                              )
                            }
                            className="flex-1 px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px] font-semibold"
                          >
                            <option value="red">Red</option>
                            <option value="green">Green</option>
                            <option value="amber">Amber</option>
                            <option value="blue">Blue</option>
                          </select>
                          <select
                            disabled={!isOwner}
                            value={rule.target}
                            onChange={(e) =>
                              setHighlightRules((prev) =>
                                prev.map((r, i) =>
                                  i === rIdx ? { ...r, target: e.target.value as 'cell' | 'row' } : r
                                )
                              )
                            }
                            className="w-16 px-1 py-1 rounded border border-slate-200 bg-white text-[11px]"
                          >
                            <option value="cell">Cell</option>
                            <option value="row">Row</option>
                          </select>
                        </div>
                        <div className="md:col-span-2 flex items-center gap-1.5">
                          <input
                            disabled={!isOwner}
                            value={rule.badgeText || ''}
                            onChange={(e) =>
                              setHighlightRules((prev) =>
                                prev.map((r, i) => (i === rIdx ? { ...r, badgeText: e.target.value } : r))
                              )
                            }
                            placeholder="Badge (opt)"
                            className="w-full px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                          />
                          <label className="inline-flex items-center gap-1 text-[10px] text-slate-600 shrink-0" title="Include in Show Only Alerts">
                            <input
                              disabled={!isOwner}
                              type="checkbox"
                              checked={rule.isAlert ?? rule.tone === 'red'}
                              onChange={(e) =>
                                setHighlightRules((prev) =>
                                  prev.map((r, i) => (i === rIdx ? { ...r, isAlert: e.target.checked } : r))
                                )
                              }
                            />
                            <span>Alert</span>
                          </label>
                        </div>
                        <div className="md:col-span-1 text-right">
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => setHighlightRules((prev) => prev.filter((_, i) => i !== rIdx))}
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Step 4: Advanced Filters, Grouping, Sorting & Chart (collapsible) */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAdvancedBuilder((v) => !v)}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 bg-slate-50/70 hover:bg-slate-100/70 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Filter className="w-3.5 h-3.5 text-slate-500" />
                    <span>
                      Filters ({filters.length}), Grouping, Sorting, Chart &amp; Print Layout
                    </span>
                  </span>
                  <span className="text-[11px] text-blue-700">
                    {showAdvancedBuilder ? 'Hide' : 'Configure'}
                  </span>
                </button>

                {showAdvancedBuilder && (
                  <div className="p-4 space-y-4 border-t border-slate-200">
                    {/* Filters */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-700 uppercase">Filters</span>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => {
                              const first = availableSources[0];
                              setFilters((prev) => [
                                ...prev,
                                {
                                  sourceAlias: first?.alias || 'primary',
                                  fieldKey: first?.fields[0]?.key || 'id',
                                  operator: 'equals',
                                  value: '',
                                },
                              ]);
                            }}
                            className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            + Add Filter
                          </button>
                        )}
                      </div>
                      {filters.map((f, fIdx) => (
                        <div key={fIdx} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                          <div className="md:col-span-4">
                            <select
                              value={`${f.sourceAlias}::${f.fieldKey}`}
                              onChange={(e) => {
                                const [sa, fk] = e.target.value.split('::');
                                setFilters((prev) =>
                                  prev.map((item, i) =>
                                    i === fIdx ? { ...item, sourceAlias: sa, fieldKey: fk } : item
                                  )
                                );
                              }}
                              className="w-full px-2 py-1.5 text-xs rounded border border-slate-200 bg-white"
                            >
                              {availableSources.map((src) => (
                                <optgroup key={src.alias} label={src.label}>
                                  {src.fields.map((fld) => (
                                    <option key={`${src.alias}::${fld.key}`} value={`${src.alias}::${fld.key}`}>
                                      {fld.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          </div>
                          <div className="md:col-span-3">
                            <select
                              value={f.operator}
                              onChange={(e) =>
                                setFilters((prev) =>
                                  prev.map((item, i) =>
                                    i === fIdx ? { ...item, operator: e.target.value as ConditionOperator } : item
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 text-xs rounded border border-slate-200 bg-white"
                            >
                              {CONDITION_OPERATORS.map((op) => (
                                <option key={op.value} value={op.value}>
                                  {op.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="md:col-span-4">
                            <input
                              value={f.value ?? ''}
                              onChange={(e) =>
                                setFilters((prev) =>
                                  prev.map((item, i) => (i === fIdx ? { ...item, value: e.target.value } : item))
                                )
                              }
                              placeholder="Filter value..."
                              className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200"
                            />
                          </div>
                          <div className="md:col-span-1 text-right">
                            <button
                              type="button"
                              onClick={() => setFilters((prev) => prev.filter((_, i) => i !== fIdx))}
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Grouping, Sorting, Chart, Print */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-3 border-t border-slate-100 text-xs">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Group By</label>
                        <select
                          value={groupByColumnId}
                          onChange={(e) => setGroupByColumnId(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white"
                        >
                          <option value="">None (Detailed Rows)</option>
                          {resolvedColumnsWithId.map((c) => (
                            <option key={c.resolvedId} value={c.resolvedId}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Aggregate</label>
                        <div className="flex gap-1">
                          <select
                            disabled={!groupByColumnId}
                            value={aggFn}
                            onChange={(e) => setAggFn(e.target.value as ReportAggFn)}
                            className="w-20 px-1.5 py-1.5 rounded border border-slate-200 bg-white disabled:opacity-50"
                          >
                            <option value="sum">SUM</option>
                            <option value="avg">AVG</option>
                            <option value="count">CNT</option>
                            <option value="min">MIN</option>
                            <option value="max">MAX</option>
                          </select>
                          <select
                            disabled={!groupByColumnId}
                            value={aggColumnId}
                            onChange={(e) => setAggColumnId(e.target.value)}
                            className="flex-1 px-1.5 py-1.5 rounded border border-slate-200 bg-white disabled:opacity-50"
                          >
                            <option value="">Column...</option>
                            {resolvedColumnsWithId.map((c) => (
                              <option key={c.resolvedId} value={c.resolvedId}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Sort By</label>
                        <div className="flex gap-1">
                          <select
                            value={sortByColumnId}
                            onChange={(e) => setSortByColumnId(e.target.value)}
                            className="flex-1 px-1.5 py-1.5 rounded border border-slate-200 bg-white"
                          >
                            <option value="">Default</option>
                            {resolvedColumnsWithId.map((c) => (
                              <option key={c.resolvedId} value={c.resolvedId}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <select
                            value={sortDir}
                            onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')}
                            className="w-16 px-1 py-1.5 rounded border border-slate-200 bg-white"
                          >
                            <option value="desc">Desc</option>
                            <option value="asc">Asc</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Chart Visual</label>
                        <select
                          value={chartType}
                          onChange={(e) => setChartType(e.target.value as ReportChartType)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white"
                        >
                          <option value="none">Table Only</option>
                          <option value="bar">Bar Chart</option>
                          <option value="line">Line Chart</option>
                          <option value="pie">Pie Chart</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Print Orientation</label>
                        <select
                          value={printOrientation}
                          onChange={(e) => setPrintOrientation(e.target.value as 'portrait' | 'landscape')}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white"
                        >
                          <option value="landscape">Landscape (Wide)</option>
                          <option value="portrait">Portrait</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Save & Dashboard Pin Bar */}
              {isOwner && (
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Report Title
                      </label>
                      <input
                        value={reportName}
                        onChange={(e) => setReportName(e.target.value)}
                        placeholder="e.g. Daily Fuel & Fastag Audit"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                      />
                    </div>
                    <div className="md:col-span-5">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Description (Optional)
                      </label>
                      <input
                        value={reportDesc}
                        onChange={(e) => setReportDesc(e.target.value)}
                        placeholder="Short note for fleet & accounts team..."
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                      />
                    </div>
                    <div className="md:col-span-3 flex flex-wrap items-end justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={running || !primaryModule}
                        onClick={() => runPreview()}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Run</span>
                      </button>
                      {selectedReportId && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={handleSaveAsCopyFromBuilder}
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          title="Save as a new separate report copy"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Save as Copy</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveReport()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {saving
                            ? 'Saving...'
                            : selectedReportId
                            ? 'Update Saved Report'
                            : 'Save'}
                        </span>
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isSharedWithCompany}
                        onChange={(e) => setIsSharedWithCompany(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Share with authorized staff</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-blue-800">
                      <input
                        type="checkbox"
                        checked={showOnDashboard}
                        onChange={(e) => setShowOnDashboard(e.target.checked)}
                        className="rounded border-blue-300 text-blue-600"
                      />
                      <Pin className="w-3.5 h-3.5" />
                      <span>Show on Dashboard (Pin Live Widget)</span>
                    </label>
                    {showOnDashboard && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-red-700">
                        <input
                          type="checkbox"
                          checked={dashboardAlertsOnlyDefault}
                          onChange={(e) => setDashboardAlertsOnlyDefault(e.target.checked)}
                          className="rounded border-red-300 text-red-600"
                        />
                        <span>Default Dashboard view to &ldquo;Alerts Only&rdquo;</span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {/* Live Report Results Panel */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <BarChart3 className="w-4 h-4 text-blue-700" />
                    <span>{reportName || 'Live Report Preview'}</span>
                  </div>
                  {isOwner && selectedReportId && (() => {
                    const matchedSaved = savedReports.find((r) => r.id === selectedReportId);
                    if (!matchedSaved || matchedSaved.canRun === false) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => handleStartEditWithAi(matchedSaved, true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Edit with AI</span>
                      </button>
                    );
                  })()}
                </div>

                {running ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                    <span>Executing report across company records...</span>
                  </div>
                ) : result && primaryModule ? (
                  <ReportResultViewer
                    reportName={reportName || 'Custom Report'}
                    companyName={erp?.activeCompany.name}
                    primaryModule={primaryModule}
                    config={currentConfig}
                    result={result}
                    onOpenBenchmarkMaster={openBenchmarkMaster}
                  />
                ) : (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Click <strong>Run Live Preview</strong> above, pick a <strong>Starter Template</strong>, or try <strong>Generate with AI</strong> to see live results.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Saved Report"
        description={`Are you sure you want to delete "${deleteTarget?.name || ''}"? This will also remove it from the Dashboard if pinned.`}
        confirmLabel="Delete Report"
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
