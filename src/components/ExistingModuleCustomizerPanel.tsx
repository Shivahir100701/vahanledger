import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Columns3,
  Database,
  Eye,
  EyeOff,
  GitBranch,
  GripVertical,
  History,
  Layers,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
  Wand2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { getCompanyBranding } from '../lib/branding';
import {
  BUILTIN_FIELD_LIBRARY_META,
  BuiltinAutoFillRule,
  BuiltinAutoFillSourceOption,
  BuiltinAutoFillTriggerMeta,
  BuiltinConditionalRule,
  BuiltinModuleDetailPayload,
  BuiltinModuleSummary,
  BuiltinModuleVersion,
  CONDITIONAL_ACTION_LABELS,
  CONDITIONAL_OPERATOR_LABELS,
  ConditionalActionType,
  ConditionalOperator,
  EntryLayoutConfig,
  ErpFormModuleKey,
  FieldAlignment,
  FieldInputType,
  FormFieldConfig,
  isVisualHelperFieldType,
  ListLayoutConfig,
  PrintBorderStyle,
  PrintFontFamily,
  PrintLayoutConfig,
  PrintOrientation,
  PrintPaperSize,
} from '../shared/form-config-types';
import { LookupSourceOptionMeta } from '../shared/dev-tools-types';
import { applyBuiltinAutoFillRules } from '../shared/builtin-autofill';
import { validateBuiltinFormulas } from '../shared/formula-engine';
import {
  applyCoreFieldProtections,
  applyCorePrintProtections,
  isCalculatedEntryField,
  isCoreProtectedEntryField,
  isCoreProtectedPrintField,
  mergeMissingListColumns,
} from '../shared/form-presets';
import { ConfirmModal } from './ConfirmModal';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { SearchableSelect, SelectOption } from './SearchableSelect';
import { StudioFieldPropertiesDrawer } from './StudioFieldPropertiesDrawer';
import { NewStudioFieldPayload, StudioAddFieldModal } from './StudioAddFieldModal';

type StudioTab = 'forms' | 'columns' | 'print' | 'rules' | 'preview';

interface WorkingDraftState {
  syncEditWithEntry: boolean;
  entryConfig: EntryLayoutConfig;
  editConfig: EntryLayoutConfig;
  printConfig: PrintLayoutConfig;
  listConfig: ListLayoutConfig;
  autoFillRules: BuiltinAutoFillRule[];
}

interface SmartAssistantProposal {
  summary: string;
  suggestedFields: Array<{
    key: string;
    label: string;
    fieldType: FieldInputType;
    sectionId: string;
    colSpan: 2 | 3 | 4 | 6 | 8 | 9 | 12;
    required: boolean;
    readOnly: boolean;
    placeholder?: string;
    helpText?: string;
    defaultValue?: string;
    options?: string[];
    formulaExpression?: string;
  }>;
  suggestedAutoFillRules: BuiltinAutoFillRule[];
  suggestedConditionalRules: Array<{
    id: string;
    name: string;
    enabled: boolean;
    match: 'all' | 'any';
    criteria: Array<{ fieldKey: string; operator: ConditionalOperator; value?: string }>;
    actions: Array<{
      type: ConditionalActionType;
      targetFieldKey?: string;
      value?: string;
      message?: string;
    }>;
  }>;
}

interface SandboxLookupOption extends SelectOption {
  fields?: Record<string, unknown>;
}

const STANDARD_FK_LOOKUP_MAP: Record<string, string> = {
  vehicleId: 'vehicles',
  assignedVehicleId: 'vehicles',
  driverId: 'drivers',
  customerId: 'customers',
  billingPartyId: 'customers',
  linkedCustomerId: 'customers',
  consignorId: 'consignors',
  consigneeId: 'consignees',
  supplierId: 'suppliers',
  pumpSupplierId: 'suppliers',
  vehicleOwnerId: 'vehicle_owners',
};

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val));
}

function slugCustomFieldKey(label: string, existingKeys: Set<string>): string {
  const clean = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const base = `cf_${clean || 'custom_field'}`;
  let candidate = base;
  let counter = 2;
  while (existingKeys.has(candidate)) {
    candidate = `${base}_${counter++}`;
  }
  return candidate;
}

function getSourcesForTrigger(
  trigger: BuiltinAutoFillTriggerMeta
): BuiltinAutoFillSourceOption[] {
  if (trigger.sources && trigger.sources.length > 0) {
    return trigger.sources;
  }
  return [
    {
      sourceKey: trigger.sourceModuleKey || trigger.triggerField,
      label: trigger.sourceModuleLabel || trigger.triggerLabel,
      kind: 'master',
      sourceProperties: trigger.sourceProperties || [],
    },
  ];
}

function getFieldCanvasSpanClass(colSpan: number): string {
  if (colSpan >= 10) return 'col-span-12';
  if (colSpan <= 4) return 'col-span-12 md:col-span-4';
  return 'col-span-12 md:col-span-6';
}

function stateFromDetail(detail: BuiltinModuleDetailPayload): WorkingDraftState {
  const source = detail.draft
    ? {
        syncEditWithEntry: detail.draft.syncEditWithEntry,
        entryConfig: detail.draft.entryConfig,
        editConfig: detail.draft.editConfig,
        printConfig: detail.draft.printConfig,
        listConfig: detail.draft.listConfig,
        rules:
          detail.draft.autoFillConfig?.rules ||
          detail.draft.entryConfig.autoFillRules ||
          [],
      }
    : {
        syncEditWithEntry: detail.liveConfig.syncEditWithEntry,
        entryConfig: detail.liveConfig.entryConfig,
        editConfig: detail.liveConfig.editConfig,
        printConfig: detail.liveConfig.printConfig,
        listConfig:
          detail.liveConfig.listConfig ||
          mergeMissingListColumns(
            null,
            detail.meta.key,
            detail.liveConfig.entryConfig,
            detail.liveConfig.editConfig
          ),
        rules: detail.liveConfig.entryConfig.autoFillRules || [],
      };

  const entryConfig = applyCoreFieldProtections(
    deepClone(source.entryConfig),
    detail.meta.key
  );
  const editConfig = applyCoreFieldProtections(
    deepClone(source.editConfig),
    detail.meta.key
  );
  const printConfig = applyCorePrintProtections(
    deepClone(source.printConfig),
    detail.meta.key
  );
  const listConfig = mergeMissingListColumns(
    deepClone(source.listConfig),
    detail.meta.key,
    entryConfig,
    editConfig
  );

  return {
    syncEditWithEntry: source.syncEditWithEntry,
    entryConfig,
    editConfig,
    printConfig,
    listConfig,
    autoFillRules: deepClone(source.rules),
  };
}

export function ExistingModuleCustomizerPanel() {
  const { erp } = useAuth();
  const { refreshFormConfigs } = useFormConfig();

  const [summaries, setSummaries] = useState<BuiltinModuleSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<ErpFormModuleKey>('loading');
  const [detail, setDetail] = useState<BuiltinModuleDetailPayload | null>(null);
  const [working, setWorking] = useState<WorkingDraftState | null>(null);
  const [dirty, setDirty] = useState(false);

  const [lookupSources, setLookupSources] = useState<LookupSourceOptionMeta[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [subTab, setSubTab] = useState<StudioTab>('forms');
  const [editingSurface, setEditingSurface] = useState<'entry' | 'edit'>('entry');
  const [selectedFieldKey, setSelectedFieldKey] = useState<string | null>(null);

  // Quick search & Drag-Drop state
  const [fieldSearch, setFieldSearch] = useState('');
  const [columnSearch, setColumnSearch] = useState('');
  const [dragFieldState, setDragFieldState] = useState<{
    sectionId: string;
    fieldKey: string;
  } | null>(null);
  const [dragColumnKey, setDragColumnKey] = useState<string | null>(null);

  // Add Field / Add Section state
  const [addFieldOpen, setAddFieldOpen] = useState(false);
  const [addFieldSectionId, setAddFieldSectionId] = useState<string | undefined>(undefined);
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionTitle, setNewSectionTitle] = useState('');

  // Modals: History, AI Assistant, Reset, Rollback
  const [historyOpen, setHistoryOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<BuiltinModuleVersion | null>(null);

  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantPrompt, setAssistantPrompt] = useState('');
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [assistantProposal, setAssistantProposal] = useState<SmartAssistantProposal | null>(null);
  const [acceptedFieldIdx, setAcceptedFieldIdx] = useState<Set<number>>(new Set());
  const [acceptedAfIdx, setAcceptedAfIdx] = useState<Set<number>>(new Set());
  const [acceptedCondIdx, setAcceptedCondIdx] = useState<Set<number>>(new Set());

  // Live Preview Sandbox State
  const [previewCompareMode, setPreviewCompareMode] = useState<'working' | 'factory'>('working');
  const [sandboxStandardValues, setSandboxStandardValues] = useState<Record<string, unknown>>({});
  const [sandboxCustomFields, setSandboxCustomFields] = useState<Record<string, unknown>>({});
  const [sandboxLoadingSample, setSandboxLoadingSample] = useState(false);
  const [sandboxSampleNote, setSandboxSampleNote] = useState<string | null>(null);
  const [sandboxLookupOpts, setSandboxLookupOpts] = useState<
    Record<string, SandboxLookupOption[]>
  >({});

  const loadSummaries = useCallback(async () => {
    try {
      setLoadingList(true);
      const list = await apiRequest<BuiltinModuleSummary[]>('/api/dev-tools/builtin-modules');
      setSummaries(Array.isArray(list) ? list : []);
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to load ERP modules.' });
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadLookupSources = useCallback(async () => {
    try {
      const list = await apiRequest<LookupSourceOptionMeta[]>('/api/form-configs/lookup-sources');
      setLookupSources(Array.isArray(list) ? list : []);
    } catch {
      // non-fatal
    }
  }, []);

  const loadDetail = useCallback(async (moduleKey: ErpFormModuleKey) => {
    try {
      setLoadingDetail(true);
      const res = await apiRequest<BuiltinModuleDetailPayload>(
        `/api/dev-tools/builtin-modules/${moduleKey}`
      );
      setDetail(res);
      const initState = stateFromDetail(res);
      setWorking(initState);
      setDirty(false);
      setEditingSurface('entry');
      setFieldSearch('');
      setColumnSearch('');
      setSandboxStandardValues({});
      setSandboxCustomFields({});
      setSandboxSampleNote(null);
      setSelectedFieldKey(initState.entryConfig.fields[0]?.key || null);
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to load module configuration.' });
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadSummaries();
    void loadLookupSources();
  }, [loadSummaries, loadLookupSources, erp?.activeCompany.id]);

  useEffect(() => {
    void loadDetail(selectedKey);
  }, [selectedKey, loadDetail, erp?.activeCompany.id]);

  const groupedSummaries = useMemo(() => {
    const groups: Record<'Operations' | 'Finance' | 'Masters', BuiltinModuleSummary[]> = {
      Operations: [],
      Finance: [],
      Masters: [],
    };
    for (const s of summaries) {
      if (groups[s.category]) groups[s.category].push(s);
    }
    return groups;
  }, [summaries]);

  const activeSurfaceKey: 'entryConfig' | 'editConfig' =
    working?.syncEditWithEntry || editingSurface === 'entry' ? 'entryConfig' : 'editConfig';

  const currentFormConfig = working ? working[activeSurfaceKey] : null;

  const workingFormulaCheck = useMemo(() => {
    if (!currentFormConfig) return { valid: true as const };
    return validateBuiltinFormulas(currentFormConfig.fields);
  }, [currentFormConfig]);

  // Combined Auto-Fill Triggers = built-in foreign keys + custom lookup fields
  const combinedAutoFillTriggers = useMemo<BuiltinAutoFillTriggerMeta[]>(() => {
    const base = [...(detail?.supportedAutoFillTriggers || [])];
    const seen = new Set(base.map((b) => b.triggerField));
    const fields = currentFormConfig?.fields || [];
    for (const f of fields) {
      if (!(f.isCustom || f.key.startsWith('cf_')) || f.fieldType !== 'lookup') continue;
      if (seen.has(f.key)) continue;
      const srcKey = f.lookupConfig?.targetSource;
      if (!srcKey) continue;
      const srcMeta = lookupSources.find((s) => s.sourceKey === srcKey);
      if (!srcMeta) continue;
      seen.add(f.key);
      base.push({
        triggerField: f.key,
        triggerLabel: `${f.label} (Custom Lookup)`,
        sourceModuleKey: srcMeta.sourceKey,
        sourceModuleLabel: srcMeta.label,
        sourceProperties: srcMeta.autoFillSourceFields.map((af) => ({
          key: af.key,
          label: af.label,
        })),
        sources: [
          {
            sourceKey: srcMeta.sourceKey,
            label: srcMeta.label,
            kind: 'master',
            sourceProperties: srcMeta.autoFillSourceFields.map((af) => ({
              key: af.key,
              label: af.label,
            })),
          },
        ],
      });
    }
    return base;
  }, [detail?.supportedAutoFillTriggers, currentFormConfig?.fields, lookupSources]);

  const selectedField = useMemo(() => {
    if (!currentFormConfig || !selectedFieldKey) return null;
    return currentFormConfig.fields.find((f) => f.key === selectedFieldKey) || null;
  }, [currentFormConfig, selectedFieldKey]);

  const selectedFieldInList = useMemo(() => {
    if (!working || !selectedFieldKey) return false;
    return working.listConfig.columns.some((c) => c.key === selectedFieldKey && c.visible);
  }, [working, selectedFieldKey]);

  const selectedFieldInPrint = useMemo(() => {
    if (!working || !selectedFieldKey) return false;
    return working.printConfig.fields.some((f) => f.key === selectedFieldKey && f.visible);
  }, [working, selectedFieldKey]);

  const updateWorking = (updater: (prev: WorkingDraftState) => WorkingDraftState) => {
    setWorking((prev) => (prev ? updater(prev) : prev));
    setDirty(true);
  };

  const buildPayload = (w: WorkingDraftState, summary?: string) => ({
    syncEditWithEntry: w.syncEditWithEntry,
    entryConfig: { ...w.entryConfig, autoFillRules: w.autoFillRules },
    editConfig: {
      ...(w.syncEditWithEntry ? w.entryConfig : w.editConfig),
      autoFillRules: w.autoFillRules,
    },
    printConfig: w.printConfig,
    listConfig: w.listConfig,
    autoFillConfig: { rules: w.autoFillRules },
    ...(summary ? { summary } : {}),
  });

  // ==================== SAVE DRAFT / PUBLISH / RESET / ROLLBACK ====================
  const handleSaveDraft = async () => {
    if (!detail || !working) return;
    if (!workingFormulaCheck.valid) {
      setBanner({ type: 'err', text: workingFormulaCheck.error });
      return;
    }
    try {
      setBusyAction(true);
      setBanner(null);
      const updated = await apiRequest<BuiltinModuleDetailPayload>(
        `/api/dev-tools/builtin-modules/${detail.meta.key}/draft`,
        {
          method: 'PUT',
          body: buildPayload(working),
        }
      );
      setDetail(updated);
      setWorking(stateFromDetail(updated));
      setDirty(false);
      await loadSummaries();
      setBanner({
        type: 'ok',
        text: `Draft saved for "${detail.meta.label}". Click Save & Publish when ready to go live.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to save draft.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handlePublishNow = async () => {
    if (!detail || !working) return;
    if (!workingFormulaCheck.valid) {
      setBanner({ type: 'err', text: workingFormulaCheck.error });
      return;
    }
    try {
      setBusyAction(true);
      setBanner(null);
      const customCount = working.entryConfig.fields.filter(
        (f) => f.isCustom || f.key.startsWith('cf_')
      ).length;
      const ruleCount = working.autoFillRules.filter((r) => r.enabled !== false).length;
      const summaryText = `Updated ${detail.meta.label} (${customCount} custom field${
        customCount === 1 ? '' : 's'
      }, ${ruleCount} auto-fetch rule${ruleCount === 1 ? '' : 's'})`;

      const updated = await apiRequest<BuiltinModuleDetailPayload>(
        `/api/dev-tools/builtin-modules/${detail.meta.key}/publish`,
        {
          method: 'POST',
          body: buildPayload(working, summaryText),
        }
      );
      setDetail(updated);
      setWorking(stateFromDetail(updated));
      setDirty(false);
      await Promise.all([loadSummaries(), refreshFormConfigs()]);
      setBanner({
        type: 'ok',
        text: `Published live! Changes to "${detail.meta.label}" are immediately active in Entry, Edit, List, and Print views.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to publish customization.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmReset = async () => {
    if (!detail) return;
    try {
      setBusyAction(true);
      setBanner(null);
      const updated = await apiRequest<BuiltinModuleDetailPayload>(
        `/api/dev-tools/builtin-modules/${detail.meta.key}/reset`,
        { method: 'POST' }
      );
      setResetConfirmOpen(false);
      setDetail(updated);
      const nextState = stateFromDetail(updated);
      setWorking(nextState);
      setSelectedFieldKey(nextState.entryConfig.fields[0]?.key || null);
      setDirty(false);
      await Promise.all([loadSummaries(), refreshFormConfigs()]);
      setBanner({
        type: 'ok',
        text: `Reset "${detail.meta.label}" back to Factory System Default.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to reset module.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmRollback = async () => {
    if (!detail || !rollbackTarget) return;
    try {
      setBusyAction(true);
      setBanner(null);
      const updated = await apiRequest<BuiltinModuleDetailPayload>(
        `/api/dev-tools/builtin-modules/${detail.meta.key}/rollback/${rollbackTarget.id}`,
        { method: 'POST' }
      );
      const verNo = rollbackTarget.versionNumber;
      setRollbackTarget(null);
      setHistoryOpen(false);
      setDetail(updated);
      const nextState = stateFromDetail(updated);
      setWorking(nextState);
      setSelectedFieldKey(nextState.entryConfig.fields[0]?.key || null);
      setDirty(false);
      await Promise.all([loadSummaries(), refreshFormConfigs()]);
      setBanner({
        type: 'ok',
        text: `Rolled back "${detail.meta.label}" to v${verNo} and published live.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to roll back version.' });
    } finally {
      setBusyAction(false);
    }
  };

  // ==================== FIELD & SECTION MUTATORS ====================
  const updateSurfaceFields = (
    surfaceKey: 'entryConfig' | 'editConfig',
    mutate: (cfg: EntryLayoutConfig) => EntryLayoutConfig
  ) => {
    if (!detail) return;
    updateWorking((prev) => {
      const nextSurface = applyCoreFieldProtections(
        mutate(deepClone(prev[surfaceKey])),
        detail.meta.key
      );
      const nextEntry = surfaceKey === 'entryConfig' ? nextSurface : prev.entryConfig;
      const nextEdit =
        prev.syncEditWithEntry && surfaceKey === 'entryConfig'
          ? deepClone(nextSurface)
          : surfaceKey === 'editConfig'
          ? nextSurface
          : prev.editConfig;
      const nextList = mergeMissingListColumns(
        prev.listConfig,
        detail.meta.key,
        nextEntry,
        nextEdit
      );
      return {
        ...prev,
        entryConfig: nextEntry,
        editConfig: nextEdit,
        listConfig: nextList,
      };
    });
  };

  const handleUpdateField = (fieldKey: string, patch: Partial<FormFieldConfig>) => {
    if (!detail) return;
    updateWorking((prev) => {
      const applyPatch = (cfg: EntryLayoutConfig): EntryLayoutConfig =>
        applyCoreFieldProtections(
          {
            ...cfg,
            fields: cfg.fields.map((f) => (f.key === fieldKey ? { ...f, ...patch } : f)),
          },
          detail.meta.key
        );

      const nextEntry =
        activeSurfaceKey === 'entryConfig' ? applyPatch(prev.entryConfig) : prev.entryConfig;
      const nextEdit =
        prev.syncEditWithEntry && activeSurfaceKey === 'entryConfig'
          ? deepClone(nextEntry)
          : activeSurfaceKey === 'editConfig'
          ? applyPatch(prev.editConfig)
          : prev.editConfig;

      // Keep list & print labels synced when renaming a field
      let nextList = mergeMissingListColumns(
        prev.listConfig,
        detail.meta.key,
        nextEntry,
        nextEdit
      );
      let nextPrint = prev.printConfig;
      if (typeof patch.label === 'string' && patch.label.trim()) {
        nextList = {
          ...nextList,
          columns: nextList.columns.map((c) =>
            c.key === fieldKey ? { ...c, label: patch.label! } : c
          ),
        };
        nextPrint = {
          ...nextPrint,
          fields: nextPrint.fields.map((pf) =>
            pf.key === fieldKey ? { ...pf, label: patch.label! } : pf
          ),
        };
      }

      return {
        ...prev,
        entryConfig: nextEntry,
        editConfig: nextEdit,
        listConfig: nextList,
        printConfig: nextPrint,
      };
    });
  };

  const handleToggleListVisibility = (fieldKey: string, visible: boolean) => {
    if (!detail) return;
    updateWorking((prev) => {
      const merged = mergeMissingListColumns(
        prev.listConfig,
        detail.meta.key,
        prev.entryConfig,
        prev.editConfig
      );
      return {
        ...prev,
        listConfig: {
          ...merged,
          columns: merged.columns.map((c) =>
            c.key === fieldKey && !c.lockedVisible ? { ...c, visible } : c
          ),
        },
      };
    });
  };

  const handleTogglePrintVisibility = (fieldKey: string, visible: boolean) => {
    if (!detail) return;
    updateWorking((prev) => {
      const exists = prev.printConfig.fields.some((f) => f.key === fieldKey);
      let nextFields = prev.printConfig.fields;
      if (exists) {
        nextFields = prev.printConfig.fields.map((pf) =>
          pf.key === fieldKey && !isCoreProtectedPrintField(detail.meta.key, fieldKey)
            ? { ...pf, visible }
            : pf
        );
      } else if (visible) {
        const srcField = prev.entryConfig.fields.find((f) => f.key === fieldKey);
        const firstSectionId = prev.printConfig.sections[0]?.id || 'psec_main';
        const maxOrder = prev.printConfig.fields.reduce((m, f) => Math.max(m, f.order), 0);
        nextFields = [
          ...prev.printConfig.fields,
          {
            key: fieldKey,
            label: srcField?.label || fieldKey,
            sectionId: firstSectionId,
            order: maxOrder + 1,
            colSpan: 6,
            align: srcField?.align || 'left',
            visible: true,
            bold: false,
            isCustom: Boolean(srcField?.isCustom || fieldKey.startsWith('cf_')),
          },
        ];
      }
      return {
        ...prev,
        printConfig: applyCorePrintProtections(
          { ...prev.printConfig, fields: nextFields },
          detail.meta.key
        ),
      };
    });
  };

  const handleSetFieldAutoFill = (fieldKey: string, rule: BuiltinAutoFillRule | null) => {
    updateWorking((prev) => {
      const withoutTarget = prev.autoFillRules.filter((r) => r.targetFieldKey !== fieldKey);
      return {
        ...prev,
        autoFillRules: rule ? [...withoutTarget, rule] : withoutTarget,
      };
    });
  };

  const handleAddFieldFromModal = (payload: NewStudioFieldPayload) => {
    if (!detail || !working) return;
    const existingKeys = new Set([
      ...working.entryConfig.fields.map((f) => f.key),
      ...working.editConfig.fields.map((f) => f.key),
    ]);
    const cfKey = slugCustomFieldKey(payload.label, existingKeys);
    const isVisual = isVisualHelperFieldType(payload.fieldType);

    const buildNewField = (cfg: EntryLayoutConfig): FormFieldConfig => {
      const targetSecId = cfg.sections.some((s) => s.id === payload.sectionId)
        ? payload.sectionId
        : cfg.sections[0]?.id || 'sec_main';
      const maxOrder = cfg.fields
        .filter((f) => f.sectionId === targetSecId)
        .reduce((m, f) => Math.max(m, f.order), 0);

      const newFieldObj: FormFieldConfig = {
        key: cfKey,
        label: payload.label,
        defaultLabel: payload.label,
        fieldType: payload.fieldType,
        sectionId: targetSecId,
        order: maxOrder + 1,
        colSpan: payload.colSpan,
        align:
          payload.fieldType === 'number' ||
          payload.fieldType === 'decimal' ||
          payload.fieldType === 'currency' ||
          payload.fieldType === 'percentage'
            ? 'right'
            : 'left',
        visible: true,
        required: isVisual ? false : payload.required,
        readOnly: payload.fieldType === 'formula' || payload.fieldType === 'autonumber',
        placeholder: payload.placeholder,
        options: payload.options,
        formulaExpression:
          payload.fieldType === 'formula' ? payload.formulaExpression || '' : undefined,
        lookupConfig:
          payload.fieldType === 'lookup' && payload.lookupTargetSource
            ? {
                targetSource: payload.lookupTargetSource,
                displayField: payload.lookupDisplayField || 'label',
                autoFillRules: [],
              }
            : undefined,
        autoNumberConfig:
          payload.fieldType === 'autonumber'
            ? {
                prefix: payload.autoPrefix || 'DOC',
                startNumber: 1,
                padding: 4,
              }
            : undefined,
        isCustom: true,
      };
      return newFieldObj;
    };

    updateWorking((prev) => {
      const nextEntry = applyCoreFieldProtections(
        {
          ...prev.entryConfig,
          fields: [...prev.entryConfig.fields, buildNewField(prev.entryConfig)],
        },
        detail.meta.key
      );
      const nextEdit = prev.syncEditWithEntry
        ? deepClone(nextEntry)
        : applyCoreFieldProtections(
            {
              ...prev.editConfig,
              fields: [...prev.editConfig.fields, buildNewField(prev.editConfig)],
            },
            detail.meta.key
          );

      // Also add to Print Format (visible by default for non-visual fields)
      let nextPrint = prev.printConfig;
      if (!isVisual) {
        const firstPrintSec = prev.printConfig.sections[0]?.id || 'psec_main';
        const maxPrintOrder = prev.printConfig.fields.reduce((m, f) => Math.max(m, f.order), 0);
        nextPrint = applyCorePrintProtections(
          {
            ...prev.printConfig,
            fields: [
              ...prev.printConfig.fields,
              {
                key: cfKey,
                label: payload.label,
                sectionId: firstPrintSec,
                order: maxPrintOrder + 1,
                colSpan: 6,
                align: 'left',
                visible: true,
                bold: false,
                isCustom: true,
              },
            ],
          },
          detail.meta.key
        );
      }

      // Also add to List Columns (visible by default for non-visual fields!)
      let nextList = mergeMissingListColumns(
        prev.listConfig,
        detail.meta.key,
        nextEntry,
        nextEdit
      );
      if (!isVisual) {
        nextList = {
          ...nextList,
          columns: nextList.columns.map((c) =>
            c.key === cfKey ? { ...c, visible: true } : c
          ),
        };
      }

      return {
        ...prev,
        entryConfig: nextEntry,
        editConfig: nextEdit,
        printConfig: nextPrint,
        listConfig: nextList,
      };
    });

    setAddFieldOpen(false);
    setSelectedFieldKey(cfKey);
    setBanner({
      type: 'ok',
      text: `Added "${payload.label}". Configure Auto-Fetch or options on the right, then click Save & Publish.`,
    });
  };

  const handleDeleteCustomField = (fieldKey: string) => {
    if (!detail) return;
    updateWorking((prev) => {
      const nextEntry = applyCoreFieldProtections(
        {
          ...prev.entryConfig,
          fields: prev.entryConfig.fields.filter((f) => f.key !== fieldKey),
        },
        detail.meta.key
      );
      const nextEdit = prev.syncEditWithEntry
        ? deepClone(nextEntry)
        : applyCoreFieldProtections(
            {
              ...prev.editConfig,
              fields: prev.editConfig.fields.filter((f) => f.key !== fieldKey),
            },
            detail.meta.key
          );
      const nextPrint = applyCorePrintProtections(
        {
          ...prev.printConfig,
          fields: prev.printConfig.fields.filter((f) => f.key !== fieldKey),
        },
        detail.meta.key
      );
      const nextList = {
        ...prev.listConfig,
        columns: prev.listConfig.columns.filter((c) => c.key !== fieldKey),
      };
      const nextAf = prev.autoFillRules.filter(
        (r) => r.targetFieldKey !== fieldKey && r.triggerField !== fieldKey
      );
      return {
        ...prev,
        entryConfig: nextEntry,
        editConfig: nextEdit,
        printConfig: nextPrint,
        listConfig: nextList,
        autoFillRules: nextAf,
      };
    });
    if (selectedFieldKey === fieldKey) {
      setSelectedFieldKey(null);
    }
  };

  const moveFieldInSurface = (fieldKey: string, delta: -1 | 1) => {
    updateSurfaceFields(activeSurfaceKey, (cfg) => {
      const target = cfg.fields.find((f) => f.key === fieldKey);
      if (!target) return cfg;
      const secFields = cfg.fields
        .filter((f) => f.sectionId === target.sectionId)
        .sort((a, b) => a.order - b.order);
      const idx = secFields.findIndex((f) => f.key === fieldKey);
      const swapIdx = idx + delta;
      if (idx === -1 || swapIdx < 0 || swapIdx >= secFields.length) return cfg;
      const [moved] = secFields.splice(idx, 1);
      secFields.splice(swapIdx, 0, moved);
      const orderMap = new Map(secFields.map((f, i) => [f.key, i + 1]));
      return {
        ...cfg,
        fields: cfg.fields.map((f) =>
          orderMap.has(f.key) ? { ...f, order: orderMap.get(f.key)! } : f
        ),
      };
    });
  };

  const dropFieldBeforeTarget = (
    targetSectionId: string,
    sourceKey: string,
    targetKey: string
  ) => {
    if (sourceKey === targetKey) return;
    updateSurfaceFields(activeSurfaceKey, (cfg) => {
      const movedField = cfg.fields.find((f) => f.key === sourceKey);
      if (!movedField) return cfg;
      // Support both same-section and cross-section drag-and-drop
      const updatedFields = cfg.fields.map((f) =>
        f.key === sourceKey ? { ...f, sectionId: targetSectionId } : f
      );
      const secFields = updatedFields
        .filter((f) => f.sectionId === targetSectionId)
        .sort((a, b) => a.order - b.order);
      const srcIdx = secFields.findIndex((f) => f.key === sourceKey);
      const dstIdx = secFields.findIndex((f) => f.key === targetKey);
      if (srcIdx === -1 || dstIdx === -1) return cfg;
      const [moved] = secFields.splice(srcIdx, 1);
      secFields.splice(dstIdx, 0, moved);
      const orderMap = new Map(secFields.map((f, i) => [f.key, i + 1]));
      return {
        ...cfg,
        fields: updatedFields.map((f) =>
          orderMap.has(f.key) ? { ...f, order: orderMap.get(f.key)! } : f
        ),
      };
    });
  };

  const handleAddSection = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSectionTitle.trim();
    if (!title || !currentFormConfig) return;
    const secId = `sec_${Date.now()}`;
    const maxOrder = currentFormConfig.sections.reduce((m, s) => Math.max(m, s.order), 0);
    updateSurfaceFields(activeSurfaceKey, (cfg) => ({
      ...cfg,
      sections: [
        ...cfg.sections,
        { id: secId, title, order: maxOrder + 1, columns: 2, spacing: 'normal', visible: true },
      ],
    }));
    setNewSectionTitle('');
    setAddingSection(false);
  };

  // ==================== LIST COLUMNS MUTATORS ====================
  const moveListColumn = (colKey: string, delta: -1 | 1) => {
    updateWorking((prev) => {
      const sorted = [...prev.listConfig.columns].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((c) => c.key === colKey);
      const swapIdx = idx + delta;
      if (idx === -1 || swapIdx < 0 || swapIdx >= sorted.length) return prev;
      const [moved] = sorted.splice(idx, 1);
      sorted.splice(swapIdx, 0, moved);
      return {
        ...prev,
        listConfig: {
          ...prev.listConfig,
          columns: sorted.map((c, i) => ({ ...c, order: i + 1 })),
        },
      };
    });
  };

  const dropListColumnBefore = (sourceKey: string, targetKey: string) => {
    if (sourceKey === targetKey) return;
    updateWorking((prev) => {
      const sorted = [...prev.listConfig.columns].sort((a, b) => a.order - b.order);
      const srcIdx = sorted.findIndex((c) => c.key === sourceKey);
      const dstIdx = sorted.findIndex((c) => c.key === targetKey);
      if (srcIdx === -1 || dstIdx === -1) return prev;
      const [moved] = sorted.splice(srcIdx, 1);
      sorted.splice(dstIdx, 0, moved);
      return {
        ...prev,
        listConfig: {
          ...prev.listConfig,
          columns: sorted.map((c, i) => ({ ...c, order: i + 1 })),
        },
      };
    });
  };

  // ==================== AUTO-FETCH & CONDITIONAL RULES ====================
  const autoFillTargetCandidates = useMemo(() => {
    if (!working || !detail) return [];
    const seen = new Set<string>();
    const out: FormFieldConfig[] = [];
    for (const f of working.entryConfig.fields) {
      if (seen.has(f.key)) continue;
      if (isVisualHelperFieldType(f.fieldType) || f.fieldType === 'formula' || f.fieldType === 'autonumber') {
        continue;
      }
      if (isCalculatedEntryField(detail.meta.key, f.key)) continue;
      seen.add(f.key);
      out.push(f);
    }
    return out;
  }, [working, detail]);

  const handleAddAutoFillRule = () => {
    if (combinedAutoFillTriggers.length === 0) return;
    const firstTrigger = combinedAutoFillTriggers[0];
    const sources = getSourcesForTrigger(firstTrigger);
    const firstSource = sources[0];
    const firstProp = firstSource?.sourceProperties[0]?.key || '';
    const firstTarget =
      autoFillTargetCandidates.find((f) => f.key !== firstTrigger.triggerField)?.key || '';
    if (!firstSource || !firstProp || !firstTarget) return;

    updateWorking((prev) => ({
      ...prev,
      autoFillRules: [
        ...prev.autoFillRules,
        {
          id: `af_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          enabled: true,
          triggerField: firstTrigger.triggerField,
          lookupSource: firstSource.sourceKey,
          lookupKind: firstSource.kind,
          sourceModule: firstSource.sourceKey,
          sourceProperty: firstProp,
          targetFieldKey: firstTarget,
          mode: 'only_when_empty',
          overwriteExisting: false,
        },
      ],
    }));
  };

  const nonVisualFields = useMemo(
    () => (currentFormConfig?.fields || []).filter((f) => !isVisualHelperFieldType(f.fieldType)),
    [currentFormConfig?.fields]
  );

  const conditionalRulesList = currentFormConfig?.conditionalRules || [];

  const handleAddConditionalRule = () => {
    const firstField = nonVisualFields[0]?.key || '';
    if (!firstField) return;
    const newRule: BuiltinConditionalRule = {
      id: `cond_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `Rule #${conditionalRulesList.length + 1}`,
      enabled: true,
      match: 'all',
      conditions: [
        {
          id: `crit_${Date.now()}`,
          fieldKey: firstField,
          operator: 'is_not_empty',
          value: '',
        },
      ],
      actions: [
        {
          id: `act_${Date.now()}`,
          type: 'warn',
          targetFieldKey: firstField,
          message: 'Please double-check this entry.',
        },
      ],
    };
    updateSurfaceFields(activeSurfaceKey, (cfg) => ({
      ...cfg,
      conditionalRules: [...(cfg.conditionalRules || []), newRule],
    }));
  };

  // ==================== SMART AI ASSISTANT ====================
  const handleRunSmartAssistant = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!detail || !currentFormConfig || !assistantPrompt.trim()) return;
    try {
      setAssistantBusy(true);
      setAssistantError(null);
      const res = await apiRequest<SmartAssistantProposal>('/api/dev-tools/smart-assistant', {
        method: 'POST',
        body: {
          moduleKey: detail.meta.key,
          prompt: assistantPrompt.trim(),
          sections: currentFormConfig.sections.map((s) => ({ id: s.id, title: s.title })),
          currentFields: currentFormConfig.fields.map((f) => ({
            key: f.key,
            label: f.label,
            fieldType: f.fieldType,
            sectionId: f.sectionId,
            isCustom: Boolean(f.isCustom || f.key.startsWith('cf_')),
          })),
        },
      });
      setAssistantProposal(res);
      setAcceptedFieldIdx(new Set(res.suggestedFields.map((_, i) => i)));
      setAcceptedAfIdx(new Set(res.suggestedAutoFillRules.map((_, i) => i)));
      setAcceptedCondIdx(new Set(res.suggestedConditionalRules.map((_, i) => i)));
    } catch (err: any) {
      setAssistantError(
        err?.message || 'Assistant could not generate suggestions. Please try again.'
      );
    } finally {
      setAssistantBusy(false);
    }
  };

  const handleApplyAssistantProposal = () => {
    if (!assistantProposal || !detail || !working) return;
    const fieldsToAdd = assistantProposal.suggestedFields.filter((_, idx) =>
      acceptedFieldIdx.has(idx)
    );
    const afToAdd = assistantProposal.suggestedAutoFillRules.filter((_, idx) =>
      acceptedAfIdx.has(idx)
    );
    const condToAdd = assistantProposal.suggestedConditionalRules.filter((_, idx) =>
      acceptedCondIdx.has(idx)
    );

    updateWorking((prev) => {
      let nextEntry = deepClone(prev.entryConfig);
      let nextEdit = deepClone(prev.editConfig);
      let nextPrint = deepClone(prev.printConfig);

      for (const sf of fieldsToAdd) {
        const applyToSurface = (cfg: EntryLayoutConfig) => {
          const idx = cfg.fields.findIndex((f) => f.key === sf.key);
          if (idx >= 0) {
            const existing = cfg.fields[idx];
            if (existing.isCustom || existing.key.startsWith('cf_')) {
              cfg.fields[idx] = {
                ...existing,
                label: sf.label || existing.label,
                formulaExpression: sf.formulaExpression ?? existing.formulaExpression,
                helpText: sf.helpText ?? existing.helpText,
                placeholder: sf.placeholder ?? existing.placeholder,
              };
            }
          } else {
            const secId = cfg.sections.some((s) => s.id === sf.sectionId)
              ? sf.sectionId
              : cfg.sections[0]?.id || 'sec_main';
            const maxOrder = cfg.fields
              .filter((f) => f.sectionId === secId)
              .reduce((m, f) => Math.max(m, f.order), 0);
            cfg.fields.push({
              key: sf.key,
              label: sf.label,
              defaultLabel: sf.label,
              fieldType: sf.fieldType,
              sectionId: secId,
              order: maxOrder + 1,
              colSpan: sf.colSpan || 6,
              align: 'left',
              visible: true,
              required: Boolean(sf.required),
              readOnly: Boolean(sf.readOnly || sf.fieldType === 'formula'),
              placeholder: sf.placeholder,
              helpText: sf.helpText,
              defaultValue: sf.defaultValue,
              options: sf.options,
              formulaExpression: sf.formulaExpression,
              isCustom: true,
            });
          }
        };
        applyToSurface(nextEntry);
        if (!prev.syncEditWithEntry) applyToSurface(nextEdit);
      }

      if (condToAdd.length > 0) {
        const mappedConds: BuiltinConditionalRule[] = condToAdd.map((c, idx) => ({
          id: c.id || `ai_cond_${Date.now()}_${idx}`,
          name: c.name,
          enabled: c.enabled !== false,
          match: c.match === 'any' ? 'any' : 'all',
          conditions: c.criteria.map((cr, ci) => ({
            id: `ai_crit_${Date.now()}_${idx}_${ci}`,
            fieldKey: cr.fieldKey,
            operator: cr.operator,
            value: cr.value,
          })),
          actions: c.actions.map((a, ai) => ({
            id: `ai_act_${Date.now()}_${idx}_${ai}`,
            type: a.type,
            targetFieldKey: a.targetFieldKey,
            value: a.value,
            message: a.message,
          })),
        }));
        nextEntry.conditionalRules = [...(nextEntry.conditionalRules || []), ...mappedConds];
        if (!prev.syncEditWithEntry) {
          nextEdit.conditionalRules = [
            ...(nextEdit.conditionalRules || []),
            ...deepClone(mappedConds),
          ];
        }
      }

      nextEntry = applyCoreFieldProtections(nextEntry, detail.meta.key);
      nextEdit = prev.syncEditWithEntry
        ? deepClone(nextEntry)
        : applyCoreFieldProtections(nextEdit, detail.meta.key);
      nextPrint = applyCorePrintProtections(nextPrint, detail.meta.key);
      const nextList = mergeMissingListColumns(
        prev.listConfig,
        detail.meta.key,
        nextEntry,
        nextEdit
      );

      const newAf: BuiltinAutoFillRule[] = afToAdd.map((r) => ({
        id: r.id || `ai_af_${Date.now()}`,
        enabled: true,
        triggerField: r.triggerField,
        lookupSource: r.lookupSource || r.sourceModule,
        lookupKind: r.lookupKind,
        sourceProperty: r.sourceProperty,
        targetFieldKey: r.targetFieldKey,
        mode: r.mode === 'always_overwrite' ? 'always_overwrite' : 'only_when_empty',
        overwriteExisting: r.mode === 'always_overwrite',
      }));

      return {
        ...prev,
        entryConfig: nextEntry,
        editConfig: nextEdit,
        printConfig: nextPrint,
        listConfig: nextList,
        autoFillRules: [...prev.autoFillRules, ...newAf],
      };
    });

    setAssistantOpen(false);
    setAssistantProposal(null);
    setBanner({
      type: 'ok',
      text: `Applied ${fieldsToAdd.length} field(s), ${afToAdd.length} auto-fetch rule(s), and ${condToAdd.length} rule(s). Click Save & Publish to activate.`,
    });
  };

  // ==================== LIVE PREVIEW SANDBOX ====================
  const previewConfigSource =
    previewCompareMode === 'factory' && detail
      ? {
          entryConfig: detail.systemDefault.entryConfig,
          listConfig:
            detail.systemDefault.listConfig || mergeMissingListColumns(null, detail.meta.key),
          printConfig: detail.systemDefault.printConfig,
        }
      : working
      ? {
          entryConfig: {
            ...working.entryConfig,
            autoFillRules: working.autoFillRules,
          },
          listConfig: working.listConfig,
          printConfig: working.printConfig,
        }
      : null;

  const fkLookupSourcesNeeded = useMemo(() => {
    if (subTab !== 'preview' || !previewConfigSource) return [];
    const needed: Array<{ fieldKey: string; sourceKey: string }> = [];
    const seen = new Set<string>();
    for (const f of previewConfigSource.entryConfig.fields) {
      if (f.isCustom || f.key.startsWith('cf_')) continue;
      const src = STANDARD_FK_LOOKUP_MAP[f.key];
      if (src && !seen.has(src)) {
        seen.add(src);
        needed.push({ fieldKey: f.key, sourceKey: src });
      }
    }
    return needed;
  }, [subTab, previewConfigSource]);

  useEffect(() => {
    let active = true;
    for (const item of fkLookupSourcesNeeded) {
      if (sandboxLookupOpts[item.sourceKey]) continue;
      apiRequest<SandboxLookupOption[]>(
        `/api/form-configs/lookup-options/${encodeURIComponent(item.sourceKey)}`
      )
        .then((opts) => {
          if (!active) return;
          setSandboxLookupOpts((prev) => ({
            ...prev,
            [item.sourceKey]: Array.isArray(opts) ? opts : [],
          }));
        })
        .catch(() => {
          if (!active) return;
          setSandboxLookupOpts((prev) => ({ ...prev, [item.sourceKey]: [] }));
        });
    }
    return () => {
      active = false;
    };
  }, [fkLookupSourcesNeeded, sandboxLookupOpts]);

  const handleLoadSampleRecord = async () => {
    if (!detail) return;
    try {
      setSandboxLoadingSample(true);
      setSandboxSampleNote(null);
      const res = await apiRequest<{
        found: boolean;
        sampleLabel?: string;
        standardValues: Record<string, unknown>;
        customFields: Record<string, unknown>;
      }>(`/api/form-configs/sample-records/${detail.meta.key}`);
      setSandboxStandardValues(res.standardValues || {});
      setSandboxCustomFields(res.customFields || {});
      setSandboxSampleNote(
        res.found
          ? `Loaded live record (${res.sampleLabel || 'Sample'}) into preview.`
          : `Loaded built-in sample data for ${detail.meta.label}.`
      );
    } catch (err: any) {
      setSandboxSampleNote(err?.message || 'Could not load sample record.');
    } finally {
      setSandboxLoadingSample(false);
    }
  };

  const handleSandboxStandardChange = (fieldKey: string, nextVal: string) => {
    const srcKey = STANDARD_FK_LOOKUP_MAP[fieldKey];
    let formPatch: Record<string, string> = { [fieldKey]: nextVal };
    let customPatch: Record<string, unknown> = {};

    if (srcKey && nextVal && previewConfigSource) {
      const opts = sandboxLookupOpts[srcKey] || [];
      const matched = opts.find((o) => o.value === nextVal);
      if (matched) {
        const applied = applyBuiltinAutoFillRules({
          rules: previewConfigSource.entryConfig.autoFillRules || working?.autoFillRules || [],
          triggerField: fieldKey,
          sourceRecord: {
            ...(matched.fields || {}),
            id: matched.value,
            label: matched.label,
            subLabel: matched.subLabel,
          },
          currentFormValues: { ...sandboxStandardValues, [fieldKey]: nextVal },
          currentCustomFields: sandboxCustomFields,
        });
        formPatch = { ...formPatch, ...applied.formPatch };
        customPatch = { ...applied.customFieldsPatch };
      }
    }

    setSandboxStandardValues((prev) => ({ ...prev, ...formPatch }));
    if (Object.keys(customPatch).length > 0) {
      setSandboxCustomFields((prev) => ({ ...prev, ...customPatch }));
    }
  };

  // ==================== COMPUTED DISPLAY HELPERS ====================
  const autoFillByTargetKey = useMemo(() => {
    const map = new Map<string, BuiltinAutoFillRule>();
    for (const r of working?.autoFillRules || []) {
      if (r.enabled !== false) map.set(r.targetFieldKey, r);
    }
    return map;
  }, [working?.autoFillRules]);

  const totalRulesCount =
    (working?.autoFillRules.length || 0) + (currentFormConfig?.conditionalRules?.length || 0);

  const branding = getCompanyBranding(erp?.activeCompany.id || 0);

  const printPreviewValues = useMemo(() => {
    const base: Record<string, string> = {};
    for (const [k, v] of Object.entries(sandboxStandardValues)) {
      if (v !== null && v !== undefined && v !== '') base[k] = String(v);
    }
    if (Object.keys(base).length === 0 && detail) {
      base.lrNumber = 'LR-2026-0042';
      base.date = new Date().toISOString().slice(0, 10);
      base.vehicleNumber = 'MH-12-PQ-4589';
      base.driverName = 'Rajesh Kumar';
      base.fromStation = 'Mumbai';
      base.toStation = 'Pune';
      base.product = 'Industrial Steel Coils';
      base.weight = '18.50';
      base.freightAmount = '24500';
      base.litres = '140';
      base.ratePerLitre = '92.50';
      base.amount = '12950';
      base.invoiceNumber = 'INV-2026-0118';
      base.totalAmount = '48200';
    }
    return base;
  }, [sandboxStandardValues, detail]);

  const statusText = useMemo(() => {
    if (dirty) return 'Unsaved changes';
    if (detail?.draft) return 'Draft saved';
    if (detail?.hasCustomPublished) {
      const latest = detail.versions[0]?.versionNumber;
      return latest ? `Published v${latest}` : 'Published';
    }
    return 'Default layout';
  }, [dirty, detail]);

  return (
    <div className="space-y-4">
      {/* ==================== TOP STUDIO HEADER BAR ==================== */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Left: Module Picker + Live Status */}
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="flex items-center gap-2">
              <label
                htmlFor="studio-module-select"
                className="text-xs font-semibold text-slate-500 uppercase tracking-wider shrink-0"
              >
                Module
              </label>
              <select
                id="studio-module-select"
                value={selectedKey}
                onChange={(e) => setSelectedKey(e.target.value as ErpFormModuleKey)}
                disabled={loadingList}
                className="min-w-[230px] max-w-[300px] px-3 py-2 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {(['Operations', 'Finance', 'Masters'] as const).map((cat) =>
                  groupedSummaries[cat].length > 0 ? (
                    <optgroup key={cat} label={cat}>
                      {groupedSummaries[cat].map((s) => (
                        <option key={s.moduleKey} value={s.moduleKey}>
                          {s.label}
                          {s.customFieldCount > 0 ? ` (${s.customFieldCount} custom)` : ''}
                          {s.hasDraft ? ' • Draft' : ''}
                        </option>
                      ))}
                    </optgroup>
                  ) : null
                )}
              </select>
            </div>

            <div className="text-xs text-slate-500 flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  dirty
                    ? 'bg-amber-500'
                    : detail?.hasCustomPublished
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
                }`}
              />
              <span className="font-medium text-slate-700 whitespace-nowrap">{statusText}</span>
              {detail?.meta.category && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="whitespace-nowrap">{detail.meta.category}</span>
                </>
              )}
              {working && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="tabular-nums whitespace-nowrap">
                    {working.entryConfig.fields.length} fields
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right: Compact Action Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              disabled={!detail}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title="Version History & Rollback"
            >
              <History className="w-3.5 h-3.5 text-slate-500" />
              History
              {detail && detail.versions.length > 0 && (
                <span className="text-slate-400 tabular-nums">({detail.versions.length})</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setAssistantError(null);
                setAssistantOpen(true);
              }}
              disabled={!detail}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Wand2 className="w-3.5 h-3.5 text-blue-600" />
              AI Assist
            </button>

            <button
              type="button"
              onClick={() => setResetConfirmOpen(true)}
              disabled={!detail || busyAction}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title="Reset module to Factory System Default"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>

            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={!working || busyAction || !dirty}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-45 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              Save Draft
            </button>

            <button
              type="button"
              onClick={handlePublishNow}
              disabled={!working || busyAction}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-xs"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {busyAction ? 'Publishing...' : 'Save & Publish'}
            </button>
          </div>
        </div>

        {/* Clean 5-Tab Bar */}
        <div className="flex items-center gap-1 border-t border-slate-100 pt-2.5 overflow-x-auto">
          {(
            [
              { id: 'forms', label: 'Form Layout', icon: Layers },
              { id: 'columns', label: 'List Columns', icon: Columns3 },
              { id: 'print', label: 'Print Format', icon: Printer },
              {
                id: 'rules',
                label: totalRulesCount > 0 ? `Rules & Auto-Fetch (${totalRulesCount})` : 'Rules & Auto-Fetch',
                icon: Sparkles,
              },
              { id: 'preview', label: 'Live Preview', icon: Eye },
            ] as Array<{ id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }> }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs font-medium ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 hover:bg-black/5 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Formula validation alert */}
      {!workingFormulaCheck.valid && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>Formula error: {workingFormulaCheck.error}</span>
        </div>
      )}

      {/* Loading State */}
      {loadingDetail || !detail || !working || !currentFormConfig ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          Loading module workspace...
        </div>
      ) : (
        <>
          {/* ==================== TAB 1: FORM LAYOUT (ZOHO-STYLE VISUAL CANVAS) ==================== */}
          {subTab === 'forms' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left/Center: Visual Form Canvas */}
              <div className="lg:col-span-8 space-y-3 min-w-0">
                {/* Compact Canvas Controls */}
                <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={fieldSearch}
                        onChange={(e) => setFieldSearch(e.target.value)}
                        placeholder="Find field..."
                        className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-44 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <select
                      value={currentFormConfig.formStyleVariant || 'standard'}
                      onChange={(e) =>
                        updateSurfaceFields(activeSurfaceKey, (cfg) => ({
                          ...cfg,
                          formStyleVariant: e.target.value as EntryLayoutConfig['formStyleVariant'],
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                      title="Form style"
                    >
                      <option value="standard">Standard Form</option>
                      <option value="sectioned_modal">Sectioned Cards</option>
                      <option value="physical_lr">Physical Sheet Style</option>
                      <option value="legacy_matrix">Compact Grid</option>
                    </select>

                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={working.syncEditWithEntry}
                        onChange={(e) => {
                          const synced = e.target.checked;
                          updateWorking((prev) => ({
                            ...prev,
                            syncEditWithEntry: synced,
                            editConfig: synced ? deepClone(prev.entryConfig) : prev.editConfig,
                          }));
                          if (synced) setEditingSurface('entry');
                        }}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>Sync Edit form</span>
                    </label>

                    {!working.syncEditWithEntry && (
                      <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-xs">
                        <button
                          type="button"
                          onClick={() => setEditingSurface('entry')}
                          className={`px-2 py-0.5 rounded font-medium ${
                            editingSurface === 'entry'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-500'
                          }`}
                        >
                          Entry
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSurface('edit')}
                          className={`px-2 py-0.5 rounded font-medium ${
                            editingSurface === 'edit'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-500'
                          }`}
                        >
                          Edit
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAddingSection((v) => !v)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      + Section
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddFieldSectionId(currentFormConfig.sections[0]?.id);
                        setAddFieldOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Field
                    </button>
                  </div>
                </div>

                {/* Inline Add Section Form */}
                {addingSection && (
                  <form
                    onSubmit={handleAddSection}
                    className="bg-white border border-blue-200 rounded-xl px-4 py-3 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={newSectionTitle}
                      onChange={(e) => setNewSectionTitle(e.target.value)}
                      placeholder="New section title (e.g. Trip Verification)"
                      autoFocus
                      className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                    >
                      Add Section
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingSection(false);
                        setNewSectionTitle('');
                      }}
                      className="p-1.5 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </form>
                )}

                {/* Sections & Compact 2-Column Field Canvas */}
                {[...currentFormConfig.sections]
                  .sort((a, b) => a.order - b.order)
                  .map((sec) => {
                    const q = fieldSearch.trim().toLowerCase();
                    const secFields = currentFormConfig.fields
                      .filter((f) => f.sectionId === sec.id)
                      .sort((a, b) => a.order - b.order)
                      .filter(
                        (f) =>
                          !q ||
                          f.label.toLowerCase().includes(q) ||
                          f.key.toLowerCase().includes(q)
                      );

                    if (q && secFields.length === 0) return null;

                    return (
                      <div
                        key={sec.id}
                        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                      >
                        {/* Section Header */}
                        <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between gap-2">
                          <input
                            type="text"
                            value={sec.title}
                            onChange={(e) =>
                              updateSurfaceFields(activeSurfaceKey, (cfg) => ({
                                ...cfg,
                                sections: cfg.sections.map((s) =>
                                  s.id === sec.id ? { ...s, title: e.target.value } : s
                                ),
                              }))
                            }
                            className="text-xs font-semibold uppercase tracking-wider text-slate-700 bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-400 focus:bg-white rounded px-1.5 py-0.5 focus:outline-none min-w-0 flex-1 max-w-sm"
                          />
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {secFields.length} field{secFields.length === 1 ? '' : 's'}
                            </span>
                            {secFields.length === 0 && currentFormConfig.sections.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateSurfaceFields(activeSurfaceKey, (cfg) => ({
                                    ...cfg,
                                    sections: cfg.sections.filter((s) => s.id !== sec.id),
                                  }))
                                }
                                className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                title="Delete empty section"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 2-Column Visual Grid */}
                        <div className="p-3.5 grid grid-cols-12 gap-2.5">
                          {secFields.map((field, idx) => {
                            const isSelected = selectedFieldKey === field.key;
                            const isCustom = Boolean(field.isCustom || field.key.startsWith('cf_'));
                            const isCoreLocked = isCoreProtectedEntryField(detail.meta.key, field.key);
                            const autoRule = autoFillByTargetKey.get(field.key);
                            const typeMeta =
                              BUILTIN_FIELD_LIBRARY_META.find((m) => m.type === field.fieldType)
                                ?.label || field.fieldType;

                            return (
                              <div
                                key={field.key}
                                draggable
                                onDragStart={() =>
                                  setDragFieldState({ sectionId: sec.id, fieldKey: field.key })
                                }
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  if (dragFieldState && dragFieldState.fieldKey !== field.key) {
                                    dropFieldBeforeTarget(
                                      sec.id,
                                      dragFieldState.fieldKey,
                                      field.key
                                    );
                                  }
                                  setDragFieldState(null);
                                }}
                                onDragEnd={() => setDragFieldState(null)}
                                onClick={() => setSelectedFieldKey(field.key)}
                                className={`${getFieldCanvasSpanClass(
                                  field.colSpan
                                )} group relative rounded-lg border px-3 py-2.5 cursor-pointer transition-all ${
                                  isSelected
                                    ? 'border-blue-500 ring-2 ring-blue-100 bg-blue-50/25'
                                    : field.visible
                                    ? 'border-slate-200 hover:border-slate-300 bg-white'
                                    : 'border-dashed border-slate-200 bg-slate-50/70 opacity-65'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-2 min-w-0">
                                    <GripVertical className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 mt-0.5 shrink-0 cursor-grab" />
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-xs font-semibold text-slate-800 truncate">
                                          {field.label}
                                        </span>
                                        {field.required && (
                                          <span className="text-rose-500 text-xs font-bold leading-none">
                                            *
                                          </span>
                                        )}
                                        {isCoreLocked && (
                                          <Lock
                                            className="w-3 h-3 text-slate-400 shrink-0"
                                            aria-label="Core statutory field"
                                          />
                                        )}
                                      </div>

                                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                        <span>{typeMeta}</span>
                                        {isCustom && (
                                          <>
                                            <span className="mx-1 text-slate-300">·</span>
                                            <span className="text-blue-600 font-medium">Custom</span>
                                          </>
                                        )}
                                        {autoRule && (
                                          <>
                                            <span className="mx-1 text-slate-300">·</span>
                                            <span className="text-emerald-700 font-medium">
                                              Auto-Fetch
                                            </span>
                                          </>
                                        )}
                                        {!field.visible && (
                                          <>
                                            <span className="mx-1 text-slate-300">·</span>
                                            <span className="text-slate-400">Hidden</span>
                                          </>
                                        )}
                                      </p>
                                    </div>
                                  </div>

                                  {/* Hover Quick Actions */}
                                  <div
                                    className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => moveFieldInSurface(field.key, -1)}
                                      className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded"
                                      title="Move earlier"
                                    >
                                      <ArrowUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === secFields.length - 1}
                                      onClick={() => moveFieldInSurface(field.key, 1)}
                                      className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded"
                                      title="Move later"
                                    >
                                      <ArrowDown className="w-3 h-3" />
                                    </button>
                                    {!isCoreLocked && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUpdateField(field.key, { visible: !field.visible })
                                        }
                                        className="p-1 text-slate-400 hover:text-slate-700 rounded"
                                        title={field.visible ? 'Hide on form' : 'Show on form'}
                                      >
                                        {field.visible ? (
                                          <Eye className="w-3 h-3" />
                                        ) : (
                                          <EyeOff className="w-3 h-3" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}

                          {/* Quick Add Field to Section CTA */}
                          <div className="col-span-12 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setAddFieldSectionId(sec.id);
                                setAddFieldOpen(true);
                              }}
                              className="w-full py-2 border border-dashed border-slate-200 hover:border-blue-400 hover:bg-blue-50/30 rounded-lg text-xs font-medium text-slate-500 hover:text-blue-700 inline-flex items-center justify-center gap-1.5 transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add field to {sec.title}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>

              {/* Right: Docked Zoho-Style Field Properties Panel */}
              <div className="lg:col-span-4 lg:sticky lg:top-4">
                <StudioFieldPropertiesDrawer
                  moduleKey={detail.meta.key}
                  field={selectedField}
                  allFields={currentFormConfig.fields}
                  sections={currentFormConfig.sections}
                  autoFillTriggers={combinedAutoFillTriggers}
                  autoFillRules={working.autoFillRules}
                  conditionalRules={conditionalRulesList}
                  lookupSources={lookupSources}
                  showInList={selectedFieldInList}
                  showInPrint={selectedFieldInPrint}
                  supportsPrintPdf={detail.meta.supportsPrintPdf}
                  onUpdateField={handleUpdateField}
                  onToggleListVisibility={handleToggleListVisibility}
                  onTogglePrintVisibility={handleTogglePrintVisibility}
                  onSetFieldAutoFill={handleSetFieldAutoFill}
                  onDeleteField={handleDeleteCustomField}
                  onOpenRulesTab={() => setSubTab('rules')}
                  onClose={() => setSelectedFieldKey(null)}
                />
              </div>
            </div>
          )}

          {/* ==================== TAB 2: LIST COLUMNS ==================== */}
          {subTab === 'columns' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Table & Register Columns
                  </h3>
                  <p className="text-xs text-slate-500">
                    Drag rows to reorder columns, rename headers, or show/hide custom fields in the{' '}
                    {detail.meta.label} table.
                  </p>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={columnSearch}
                    onChange={(e) => setColumnSearch(e.target.value)}
                    placeholder="Filter columns..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-52 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {[...working.listConfig.columns]
                  .sort((a, b) => a.order - b.order)
                  .filter((c) => {
                    const q = columnSearch.trim().toLowerCase();
                    if (!q) return true;
                    return c.label.toLowerCase().includes(q) || c.key.toLowerCase().includes(q);
                  })
                  .map((col, idx, arr) => (
                    <div
                      key={col.key}
                      draggable
                      onDragStart={() => setDragColumnKey(col.key)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragColumnKey && dragColumnKey !== col.key) {
                          dropListColumnBefore(dragColumnKey, col.key);
                        }
                        setDragColumnKey(null);
                      }}
                      onDragEnd={() => setDragColumnKey(null)}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <GripVertical className="w-4 h-4 text-slate-300 cursor-grab shrink-0" />
                        <input
                          type="checkbox"
                          checked={col.visible}
                          disabled={Boolean(col.lockedVisible)}
                          onChange={(e) =>
                            handleToggleListVisibility(col.key, e.target.checked)
                          }
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
                        />
                        <input
                          type="text"
                          value={col.label}
                          onChange={(e) => {
                            const nextLabel = e.target.value;
                            updateWorking((prev) => ({
                              ...prev,
                              listConfig: {
                                ...prev.listConfig,
                                columns: prev.listConfig.columns.map((c) =>
                                  c.key === col.key ? { ...c, label: nextLabel } : c
                                ),
                              },
                            }));
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 w-56 max-w-full"
                        />
                        <span className="text-[11px] text-slate-400">
                          {col.isCustom || col.key.startsWith('cf_') ? 'Custom field' : 'Standard'}
                          {col.lockedVisible ? ' · Protected' : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          value={col.align || 'left'}
                          onChange={(e) => {
                            const align = e.target.value as FieldAlignment;
                            updateWorking((prev) => ({
                              ...prev,
                              listConfig: {
                                ...prev.listConfig,
                                columns: prev.listConfig.columns.map((c) =>
                                  c.key === col.key ? { ...c, align } : c
                                ),
                              },
                            }));
                          }}
                          className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
                        >
                          <option value="left">Left</option>
                          <option value="center">Center</option>
                          <option value="right">Right</option>
                        </select>

                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveListColumn(col.key, -1)}
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === arr.length - 1}
                          onClick={() => moveListColumn(col.key, 1)}
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* ==================== TAB 3: PRINT FORMAT ==================== */}
          {subTab === 'print' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Print Controls */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Print & PDF Layout</h3>
                  <p className="text-xs text-slate-500">
                    Customize paper size, styling, branding, and which fields appear on printed sheets.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Paper Size
                    </label>
                    <select
                      value={working.printConfig.paperSize}
                      onChange={(e) =>
                        updateWorking((prev) => ({
                          ...prev,
                          printConfig: {
                            ...prev.printConfig,
                            paperSize: e.target.value as PrintPaperSize,
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="A4">A4</option>
                      <option value="A5">A5</option>
                      <option value="Letter">Letter</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Orientation
                    </label>
                    <select
                      value={working.printConfig.orientation}
                      onChange={(e) =>
                        updateWorking((prev) => ({
                          ...prev,
                          printConfig: {
                            ...prev.printConfig,
                            orientation: e.target.value as PrintOrientation,
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Font</label>
                    <select
                      value={working.printConfig.fontFamily}
                      onChange={(e) =>
                        updateWorking((prev) => ({
                          ...prev,
                          printConfig: {
                            ...prev.printConfig,
                            fontFamily: e.target.value as PrintFontFamily,
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="sans">Sans-Serif</option>
                      <option value="serif">Classic Serif</option>
                      <option value="mono">Monospace</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Border Style
                    </label>
                    <select
                      value={working.printConfig.borderStyle}
                      onChange={(e) =>
                        updateWorking((prev) => ({
                          ...prev,
                          printConfig: {
                            ...prev.printConfig,
                            borderStyle: e.target.value as PrintBorderStyle,
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="solid">Solid</option>
                      <option value="dashed">Dashed</option>
                      <option value="double">Double</option>
                      <option value="none">None</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Document Title
                    </label>
                    <input
                      type="text"
                      value={working.printConfig.documentTitle}
                      onChange={(e) =>
                        updateWorking((prev) => ({
                          ...prev,
                          printConfig: { ...prev.printConfig, documentTitle: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Header Subtitle
                    </label>
                    <input
                      type="text"
                      value={working.printConfig.headerSubtitle}
                      onChange={(e) =>
                        updateWorking((prev) => ({
                          ...prev,
                          printConfig: { ...prev.printConfig, headerSubtitle: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Footer Note / Terms
                    </label>
                    <input
                      type="text"
                      value={working.printConfig.footerNote}
                      onChange={(e) =>
                        updateWorking((prev) => ({
                          ...prev,
                          printConfig: { ...prev.printConfig, footerNote: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  {(
                    [
                      ['showLogo', 'Company Logo'],
                      ['showSignature', 'Authorized Sign'],
                      ['showReceiverSign', 'Receiver Sign'],
                      ['showJurisdictionHeader', 'Jurisdiction Line'],
                    ] as const
                  ).map(([prop, label]) => (
                    <label
                      key={prop}
                      className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(working.printConfig[prop])}
                        onChange={(e) =>
                          updateWorking((prev) => ({
                            ...prev,
                            printConfig: { ...prev.printConfig, [prop]: e.target.checked },
                          }))
                        }
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                {/* Printable Fields List */}
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Fields on Printout ({working.printConfig.fields.filter((f) => f.visible).length}{' '}
                    shown)
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {[...working.printConfig.fields]
                      .sort((a, b) => a.order - b.order)
                      .map((pf) => {
                        const locked = isCoreProtectedPrintField(detail.meta.key, pf.key);
                        return (
                          <div
                            key={pf.key}
                            className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                              <input
                                type="checkbox"
                                checked={pf.visible}
                                disabled={locked}
                                onChange={(e) =>
                                  handleTogglePrintVisibility(pf.key, e.target.checked)
                                }
                                className="rounded border-slate-300 text-blue-600 disabled:opacity-50"
                              />
                              <span className="truncate text-slate-800">{pf.label}</span>
                              {locked && <Lock className="w-3 h-3 text-slate-400 shrink-0" />}
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                updateWorking((prev) => ({
                                  ...prev,
                                  printConfig: {
                                    ...prev.printConfig,
                                    fields: prev.printConfig.fields.map((f) =>
                                      f.key === pf.key ? { ...f, bold: !f.bold } : f
                                    ),
                                  },
                                }))
                              }
                              className={`px-1.5 py-0.5 rounded text-[11px] font-bold border ${
                                pf.bold
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-500 border-slate-200'
                              }`}
                              title="Bold value"
                            >
                              B
                            </button>
                          </div>
                        );
                      })}
                  </div>
                </div>
              </div>

              {/* Live Print Preview */}
              <div className="lg:col-span-7 bg-slate-100 border border-slate-200 rounded-xl p-4 overflow-x-auto">
                <div className="bg-white shadow-sm rounded-lg overflow-hidden">
                  <DynamicPrintDocument
                    printConfig={working.printConfig}
                    company={erp?.activeCompany || null}
                    logoUrl={branding.logoUrl}
                    signatureUrl={branding.signatureUrl}
                    values={printPreviewValues}
                    customFields={sandboxCustomFields}
                  />
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 4: RULES & AUTO-FETCH ==================== */}
          {subTab === 'rules' && (
            <div className="space-y-4">
              {/* Section A: Smart Auto-Fetch Rules */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-blue-600" />
                      Smart Auto-Fetch Rules
                    </h3>
                    <p className="text-xs text-slate-500">
                      Automatically pull values from Masters (Vehicle, Driver, Customer) or Recent
                      Transactions (like a Vehicle&apos;s Most Recent LR No.) when a field changes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddAutoFillRule}
                    disabled={combinedAutoFillTriggers.length === 0}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Auto-Fetch Rule
                  </button>
                </div>

                {working.autoFillRules.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No Auto-Fetch rules yet. You can also turn on <strong>Auto-Fetch Value</strong>{' '}
                    directly when clicking any field in Form Layout.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {working.autoFillRules.map((rule) => {
                      const trigger =
                        combinedAutoFillTriggers.find((t) => t.triggerField === rule.triggerField) ||
                        combinedAutoFillTriggers[0];
                      const sources = trigger ? getSourcesForTrigger(trigger) : [];
                      const selectedSource =
                        sources.find(
                          (s) => s.sourceKey === (rule.lookupSource || rule.sourceModule)
                        ) || sources[0];
                      const propsList = selectedSource?.sourceProperties || [];

                      const updateRule = (patch: Partial<BuiltinAutoFillRule>) => {
                        updateWorking((prev) => ({
                          ...prev,
                          autoFillRules: prev.autoFillRules.map((r) =>
                            r.id === rule.id ? { ...r, ...patch } : r
                          ),
                        }));
                      };

                      return (
                        <div key={rule.id} className="p-4 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                            <div className="md:col-span-3">
                              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                                When this field changes
                              </label>
                              <select
                                value={rule.triggerField}
                                onChange={(e) => {
                                  const nextTrig = combinedAutoFillTriggers.find(
                                    (t) => t.triggerField === e.target.value
                                  );
                                  const nextSrc = nextTrig
                                    ? getSourcesForTrigger(nextTrig)[0]
                                    : undefined;
                                  updateRule({
                                    triggerField: e.target.value,
                                    lookupSource: nextSrc?.sourceKey,
                                    lookupKind: nextSrc?.kind,
                                    sourceModule: nextSrc?.sourceKey,
                                    sourceProperty: nextSrc?.sourceProperties[0]?.key || '',
                                  });
                                }}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                              >
                                {combinedAutoFillTriggers.map((t) => (
                                  <option key={t.triggerField} value={t.triggerField}>
                                    {t.triggerLabel}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="md:col-span-3">
                              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                                Fetch from
                              </label>
                              <select
                                value={selectedSource?.sourceKey || ''}
                                onChange={(e) => {
                                  const nextSrc = sources.find(
                                    (s) => s.sourceKey === e.target.value
                                  );
                                  updateRule({
                                    lookupSource: nextSrc?.sourceKey,
                                    lookupKind: nextSrc?.kind,
                                    sourceModule: nextSrc?.sourceKey,
                                    sourceProperty: nextSrc?.sourceProperties[0]?.key || '',
                                  });
                                }}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                              >
                                {sources.map((s) => (
                                  <option key={s.sourceKey} value={s.sourceKey}>
                                    {s.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="md:col-span-2">
                              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                                Value to copy
                              </label>
                              <select
                                value={rule.sourceProperty}
                                onChange={(e) => updateRule({ sourceProperty: e.target.value })}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                              >
                                {propsList.map((p) => (
                                  <option key={p.key} value={p.key}>
                                    {p.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="md:col-span-2">
                              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                                Fill into field
                              </label>
                              <select
                                value={rule.targetFieldKey}
                                onChange={(e) => updateRule({ targetFieldKey: e.target.value })}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                              >
                                {autoFillTargetCandidates.map((f) => (
                                  <option key={f.key} value={f.key}>
                                    {f.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                              <select
                                value={
                                  rule.mode === 'always_overwrite' || rule.overwriteExisting
                                    ? 'always_overwrite'
                                    : 'only_when_empty'
                                }
                                onChange={(e) =>
                                  updateRule({
                                    mode: e.target.value as 'only_when_empty' | 'always_overwrite',
                                    overwriteExisting: e.target.value === 'always_overwrite',
                                  })
                                }
                                className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 text-slate-700 max-w-[115px]"
                                title="Update behavior"
                              >
                                <option value="only_when_empty">If empty</option>
                                <option value="always_overwrite">Always</option>
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  updateWorking((prev) => ({
                                    ...prev,
                                    autoFillRules: prev.autoFillRules.filter(
                                      (r) => r.id !== rule.id
                                    ),
                                  }))
                                }
                                className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                                title="Delete rule"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section B: Conditional Form Rules (IF / THEN) */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <GitBranch className="w-4 h-4 text-slate-600" />
                      Conditional Rules (IF / THEN)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Show, hide, require, lock, warn, or block saving based on field values.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddConditionalRule}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Conditional Rule
                  </button>
                </div>

                {conditionalRulesList.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No conditional rules configured for {detail.meta.label}.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {conditionalRulesList.map((rule) => {
                      const updateCondRule = (patch: Partial<BuiltinConditionalRule>) => {
                        updateSurfaceFields(activeSurfaceKey, (cfg) => ({
                          ...cfg,
                          conditionalRules: (cfg.conditionalRules || []).map((r) =>
                            r.id === rule.id ? { ...r, ...patch } : r
                          ),
                        }));
                      };

                      return (
                        <div key={rule.id} className="p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                onChange={(e) => updateCondRule({ enabled: e.target.checked })}
                                className="rounded border-slate-300 text-blue-600"
                              />
                              <input
                                type="text"
                                value={rule.name}
                                onChange={(e) => updateCondRule({ name: e.target.value })}
                                className="text-xs font-semibold text-slate-800 border border-slate-200 rounded-lg px-2.5 py-1 w-60 max-w-full"
                              />
                              <select
                                value={rule.match}
                                onChange={(e) =>
                                  updateCondRule({ match: e.target.value as 'all' | 'any' })
                                }
                                className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-slate-50"
                              >
                                <option value="all">Match ALL conditions</option>
                                <option value="any">Match ANY condition</option>
                              </select>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                updateSurfaceFields(activeSurfaceKey, (cfg) => ({
                                  ...cfg,
                                  conditionalRules: (cfg.conditionalRules || []).filter(
                                    (r) => r.id !== rule.id
                                  ),
                                }))
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-600 rounded"
                              title="Delete rule"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Conditions */}
                          <div className="space-y-1.5 pl-6">
                            {rule.conditions.map((c) => {
                              const opMeta = CONDITIONAL_OPERATOR_LABELS.find(
                                (o) => o.value === c.operator
                              );
                              return (
                                <div key={c.id} className="flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] font-semibold text-slate-500 w-7">
                                    IF
                                  </span>
                                  <select
                                    value={c.fieldKey}
                                    onChange={(e) =>
                                      updateCondRule({
                                        conditions: rule.conditions.map((x) =>
                                          x.id === c.id ? { ...x, fieldKey: e.target.value } : x
                                        ),
                                      })
                                    }
                                    className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                  >
                                    {nonVisualFields.map((f) => (
                                      <option key={f.key} value={f.key}>
                                        {f.label}
                                      </option>
                                    ))}
                                  </select>
                                  <select
                                    value={c.operator}
                                    onChange={(e) =>
                                      updateCondRule({
                                        conditions: rule.conditions.map((x) =>
                                          x.id === c.id
                                            ? { ...x, operator: e.target.value as ConditionalOperator }
                                            : x
                                        ),
                                      })
                                    }
                                    className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                  >
                                    {CONDITIONAL_OPERATOR_LABELS.map((op) => (
                                      <option key={op.value} value={op.value}>
                                        {op.label}
                                      </option>
                                    ))}
                                  </select>
                                  {opMeta?.needsValue && (
                                    <input
                                      type="text"
                                      value={c.value || ''}
                                      onChange={(e) =>
                                        updateCondRule({
                                          conditions: rule.conditions.map((x) =>
                                            x.id === c.id ? { ...x, value: e.target.value } : x
                                          ),
                                        })
                                      }
                                      placeholder="Value"
                                      className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg w-36"
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* Actions */}
                          <div className="space-y-1.5 pl-6">
                            {rule.actions.map((a) => (
                              <div key={a.id} className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-semibold text-blue-600 w-7">
                                  THEN
                                </span>
                                <select
                                  value={a.type}
                                  onChange={(e) =>
                                    updateCondRule({
                                      actions: rule.actions.map((x) =>
                                        x.id === a.id
                                          ? { ...x, type: e.target.value as ConditionalActionType }
                                          : x
                                      ),
                                    })
                                  }
                                  className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                >
                                  {CONDITIONAL_ACTION_LABELS.map((ac) => (
                                    <option key={ac.value} value={ac.value}>
                                      {ac.label}
                                    </option>
                                  ))}
                                </select>
                                {a.type !== 'warn' && a.type !== 'block_save' && (
                                  <select
                                    value={a.targetFieldKey || ''}
                                    onChange={(e) =>
                                      updateCondRule({
                                        actions: rule.actions.map((x) =>
                                          x.id === a.id
                                            ? { ...x, targetFieldKey: e.target.value }
                                            : x
                                        ),
                                      })
                                    }
                                    className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                  >
                                    {nonVisualFields.map((f) => (
                                      <option key={f.key} value={f.key}>
                                        {f.label}
                                      </option>
                                    ))}
                                  </select>
                                )}
                                {(a.type === 'warn' || a.type === 'block_save') && (
                                  <input
                                    type="text"
                                    value={a.message || ''}
                                    onChange={(e) =>
                                      updateCondRule({
                                        actions: rule.actions.map((x) =>
                                          x.id === a.id ? { ...x, message: e.target.value } : x
                                        ),
                                      })
                                    }
                                    placeholder="Message to show user..."
                                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg flex-1 min-w-[200px]"
                                  />
                                )}
                                {a.type === 'set_value' && (
                                  <input
                                    type="text"
                                    value={a.value || ''}
                                    onChange={(e) =>
                                      updateCondRule({
                                        actions: rule.actions.map((x) =>
                                          x.id === a.id ? { ...x, value: e.target.value } : x
                                        ),
                                      })
                                    }
                                    placeholder="Value to set"
                                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg w-36"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 5: LIVE PREVIEW SANDBOX ==================== */}
          {subTab === 'preview' && previewConfigSource && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Interactive Live Preview — {detail.meta.label}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Test your form layout, custom fields, formulas, and live Auto-Fetch (try selecting
                    a Vehicle or Party) without saving real ERP records.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-xs">
                    <button
                      type="button"
                      onClick={() => setPreviewCompareMode('working')}
                      className={`px-2.5 py-1 rounded font-medium ${
                        previewCompareMode === 'working'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Your Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewCompareMode('factory')}
                      className={`px-2.5 py-1 rounded font-medium ${
                        previewCompareMode === 'factory'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Default
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleLoadSampleRecord}
                    disabled={sandboxLoadingSample}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Database className="w-3.5 h-3.5 text-blue-600" />
                    {sandboxLoadingSample ? 'Loading...' : 'Load Sample Record'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSandboxStandardValues({});
                      setSandboxCustomFields({});
                      setSandboxSampleNote(null);
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 rounded-lg"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {sandboxSampleNote && (
                <div className="px-4 py-2 bg-blue-50/60 border-b border-blue-100 text-xs text-blue-800">
                  {sandboxSampleNote}
                </div>
              )}

              <div className="p-5">
                <DynamicFieldsGrid
                  config={previewConfigSource.entryConfig}
                  moduleKey={detail.meta.key}
                  standardValues={sandboxStandardValues}
                  customFields={sandboxCustomFields}
                  onStandardFieldChange={(k, v) =>
                    setSandboxStandardValues((prev) => ({ ...prev, [k]: v }))
                  }
                  onCustomFieldChange={(k, v) =>
                    setSandboxCustomFields((prev) => ({ ...prev, [k]: v }))
                  }
                  onBatchValuesChange={(patch) => {
                    if (patch.standardPatch) {
                      setSandboxStandardValues((prev) => ({ ...prev, ...patch.standardPatch }));
                    }
                    if (patch.customPatch) {
                      setSandboxCustomFields((prev) => ({ ...prev, ...patch.customPatch }));
                    }
                  }}
                  renderField={({ field, inputClassName, style, disabled, required }) => {
                    const fkSource = STANDARD_FK_LOOKUP_MAP[field.key];
                    const rawVal = sandboxStandardValues[field.key];
                    const strVal = rawVal === null || rawVal === undefined ? '' : String(rawVal);

                    if (fkSource) {
                      return (
                        <SearchableSelect
                          value={strVal}
                          onChange={(val) => handleSandboxStandardChange(field.key, val)}
                          options={sandboxLookupOpts[fkSource] || []}
                          placeholder={`Select ${field.label}...`}
                          disabled={disabled}
                        />
                      );
                    }

                    if (field.fieldType === 'select' && field.options?.length) {
                      return (
                        <select
                          value={strVal}
                          onChange={(e) => handleSandboxStandardChange(field.key, e.target.value)}
                          disabled={disabled}
                          required={required}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="">Select {field.label}...</option>
                          {field.options.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      );
                    }

                    if (field.fieldType === 'textarea') {
                      return (
                        <textarea
                          rows={2}
                          value={strVal}
                          onChange={(e) => handleSandboxStandardChange(field.key, e.target.value)}
                          placeholder={field.placeholder || `Enter ${field.label}`}
                          disabled={disabled}
                          required={required}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    }

                    return (
                      <input
                        type={
                          field.fieldType === 'date'
                            ? 'date'
                            : field.fieldType === 'number' ||
                              field.fieldType === 'decimal' ||
                              field.fieldType === 'currency'
                            ? 'number'
                            : 'text'
                        }
                        value={strVal}
                        onChange={(e) => handleSandboxStandardChange(field.key, e.target.value)}
                        placeholder={field.placeholder || `Enter ${field.label}`}
                        disabled={disabled}
                        required={required}
                        style={style}
                        className={inputClassName}
                      />
                    );
                  }}
                />
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================== ADD FIELD PALETTE MODAL ==================== */}
      {currentFormConfig && detail && (
        <StudioAddFieldModal
          open={addFieldOpen}
          sections={currentFormConfig.sections}
          defaultSectionId={addFieldSectionId || currentFormConfig.sections[0]?.id}
          lookupSources={lookupSources}
          modulePrefix={detail.meta.key.slice(0, 3).toUpperCase()}
          onClose={() => setAddFieldOpen(false)}
          onAdd={handleAddFieldFromModal}
        />
      )}

      {/* ==================== VERSION HISTORY MODAL ==================== */}
      {historyOpen && detail && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-xl max-h-[82vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Version History — {detail.meta.label}
                </h3>
                <p className="text-xs text-slate-500">
                  Restore any previously published layout in one click.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-slate-100">
              {detail.versions.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No published versions yet for this module.
                </div>
              ) : (
                detail.versions.map((v) => (
                  <div
                    key={v.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        v{v.versionNumber} · {v.actionType}
                      </div>
                      <p className="text-xs text-slate-600 truncate">{v.summary}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {new Date(v.publishedAt).toLocaleString()}
                        {v.publishedByName ? ` · by ${v.publishedByName}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRollbackTarget(v)}
                      className="px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg whitespace-nowrap shrink-0"
                    >
                      Restore v{v.versionNumber}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== SMART AI ASSISTANT MODAL ==================== */}
      {assistantOpen && detail && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-xl max-h-[86vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Wand2 className="w-4 h-4 text-blue-600" />
                  AI Field & Rule Assistant — {detail.meta.label}
                </h3>
                <p className="text-xs text-slate-500">
                  Describe the fields or rules you want in plain English.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssistantOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <form onSubmit={handleRunSmartAssistant} className="space-y-2.5">
                <textarea
                  rows={3}
                  value={assistantPrompt}
                  onChange={(e) => setAssistantPrompt(e.target.value)}
                  placeholder='Example: Add a "Seal Number" text field and warn if amount exceeds 50000.'
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="submit"
                  disabled={assistantBusy || !assistantPrompt.trim()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {assistantBusy ? 'Generating...' : 'Generate Suggestions'}
                </button>
              </form>

              {assistantError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {assistantError}
                </div>
              )}

              {assistantProposal && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <p className="text-xs text-slate-700 font-medium">{assistantProposal.summary}</p>

                  {assistantProposal.suggestedFields.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Fields ({assistantProposal.suggestedFields.length})
                      </div>
                      {assistantProposal.suggestedFields.map((sf, idx) => (
                        <label
                          key={sf.key}
                          className="flex items-center gap-2 text-xs text-slate-800 p-2 rounded-lg border border-slate-200"
                        >
                          <input
                            type="checkbox"
                            checked={acceptedFieldIdx.has(idx)}
                            onChange={(e) => {
                              const next = new Set(acceptedFieldIdx);
                              if (e.target.checked) next.add(idx);
                              else next.delete(idx);
                              setAcceptedFieldIdx(next);
                            }}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span className="font-medium">{sf.label}</span>
                          <span className="text-slate-400">({sf.fieldType})</span>
                        </label>
                      ))}
                    </div>
                  )}

                  {assistantProposal.suggestedAutoFillRules.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Auto-Fetch Rules ({assistantProposal.suggestedAutoFillRules.length})
                      </div>
                      {assistantProposal.suggestedAutoFillRules.map((r, idx) => (
                        <label
                          key={r.id || idx}
                          className="flex items-center gap-2 text-xs text-slate-800 p-2 rounded-lg border border-slate-200"
                        >
                          <input
                            type="checkbox"
                            checked={acceptedAfIdx.has(idx)}
                            onChange={(e) => {
                              const next = new Set(acceptedAfIdx);
                              if (e.target.checked) next.add(idx);
                              else next.delete(idx);
                              setAcceptedAfIdx(next);
                            }}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>
                            {r.triggerField} → {r.sourceProperty} → {r.targetFieldKey}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}

                  {assistantProposal.suggestedConditionalRules.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Conditional Rules ({assistantProposal.suggestedConditionalRules.length})
                      </div>
                      {assistantProposal.suggestedConditionalRules.map((c, idx) => (
                        <label
                          key={c.id || idx}
                          className="flex items-center gap-2 text-xs text-slate-800 p-2 rounded-lg border border-slate-200"
                        >
                          <input
                            type="checkbox"
                            checked={acceptedCondIdx.has(idx)}
                            onChange={(e) => {
                              const next = new Set(acceptedCondIdx);
                              if (e.target.checked) next.add(idx);
                              else next.delete(idx);
                              setAcceptedCondIdx(next);
                            }}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>{c.name}</span>
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setAssistantProposal(null)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyAssistantProposal}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                    >
                      Apply Selected
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== CONFIRM MODALS ==================== */}
      <ConfirmModal
        open={resetConfirmOpen}
        title="Reset to Factory Default?"
        description={`This will restore "${detail?.meta.label || 'this module'}" back to VahanLedger's original system layout. Previously saved record data stays safe and you can restore your prior version from History anytime.`}
        confirmLabel="Reset Layout"
        busy={busyAction}
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={handleConfirmReset}
      />

      <ConfirmModal
        open={Boolean(rollbackTarget)}
        title={`Restore Version v${rollbackTarget?.versionNumber || ''}?`}
        description={`This will immediately restore and publish v${rollbackTarget?.versionNumber || ''} for "${detail?.meta.label || 'this module'}".`}
        confirmLabel="Restore & Publish"
        busy={busyAction}
        onCancel={() => setRollbackTarget(null)}
        onConfirm={handleConfirmRollback}
      />
    </div>
  );
}
