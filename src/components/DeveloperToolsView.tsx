import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Blocks,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileJson,
  Link2,
  Plus,
  Power,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useCustomModules } from '../context/CustomModulesContext';
import { getCustomModuleIcon } from '../lib/custom-module-icons';
import { isCompanyOwnerRole, ROLE_DEFINITIONS, RoleKey } from '../shared/erp-types';
import {
  AutoFillRule,
  CUSTOM_FIELD_TYPE_META,
  CUSTOM_MODULE_ICON_OPTIONS,
  CUSTOM_SIDEBAR_GROUPS,
  CustomFieldType,
  CustomModuleBlueprintJson,
  CustomModuleDef,
  CustomModuleEmployeePermRow,
  CustomModuleFieldDef,
  CustomModuleStatus,
  CustomSidebarGroup,
  formatCustomRecordNumber,
  LookupSourceOptionMeta,
  LookupTargetSource,
  TRANSPORT_STARTER_TEMPLATES,
} from '../shared/dev-tools-types';
import { ConfirmModal } from './ConfirmModal';

type BuilderSubTab = 'fields' | 'settings' | 'permissions';

interface FieldDraft {
  id?: number;
  label: string;
  fieldKey: string;
  fieldType: CustomFieldType;
  placeholder: string;
  defaultValue: string;
  required: boolean;
  colSpan: 3 | 4 | 6 | 8 | 12;
  align: 'left' | 'center' | 'right';
  optionsText: string;
  targetSource: string;
  displayField: string;
  autoFillRules: AutoFillRule[];
  showInEntry: boolean;
  showInList: boolean;
  showInPrint: boolean;
  showInCsv: boolean;
}

const EMPTY_FIELD_DRAFT: FieldDraft = {
  label: '',
  fieldKey: '',
  fieldType: 'text',
  placeholder: '',
  defaultValue: '',
  required: false,
  colSpan: 6,
  align: 'left',
  optionsText: '',
  targetSource: 'vehicles',
  displayField: 'registrationNumber',
  autoFillRules: [],
  showInEntry: true,
  showInList: true,
  showInPrint: true,
  showInCsv: true,
};

export function DeveloperToolsView({
  onOpenCustomModule,
}: {
  onOpenCustomModule?: (moduleKey: string) => void;
}) {
  const { erp } = useAuth();
  const { refreshAccessibleModules } = useCustomModules();
  const isOwner = isCompanyOwnerRole(erp?.activeRole, erp?.user.isSuperAdmin);

  const [modules, setModules] = useState<CustomModuleDef[]>([]);
  const [lookupSources, setLookupSources] = useState<LookupSourceOptionMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedModuleId, setSelectedModuleId] = useState<number | null>(null);
  const [subTab, setSubTab] = useState<BuilderSubTab>('fields');
  const [moduleFilter, setModuleFilter] = useState<'all' | 'active' | 'inactive' | 'archived'>('all');
  const [search, setSearch] = useState('');

  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Create Module Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<'template' | 'blank'>('template');
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>(
    TRANSPORT_STARTER_TEMPLATES[0].templateKey
  );
  const [createForm, setCreateForm] = useState({
    name: TRANSPORT_STARTER_TEMPLATES[0].name,
    pluralName: TRANSPORT_STARTER_TEMPLATES[0].pluralName,
    description: TRANSPORT_STARTER_TEMPLATES[0].description,
    icon: TRANSPORT_STARTER_TEMPLATES[0].icon as string,
    sidebarGroup: TRANSPORT_STARTER_TEMPLATES[0].sidebarGroup as CustomSidebarGroup,
    numberPrefix: TRANSPORT_STARTER_TEMPLATES[0].numberPrefix,
    nextNumber: 1,
  });

  // Import JSON Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');

  // Settings Draft
  const [settingsForm, setSettingsForm] = useState({
    name: '',
    pluralName: '',
    description: '',
    icon: 'Layers',
    sidebarGroup: 'Custom Modules' as CustomSidebarGroup,
    numberPrefix: 'MOD',
    nextNumber: 1,
    status: 'active' as CustomModuleStatus,
  });

  // Field Designer Modal
  const [fieldModalOpen, setFieldModalOpen] = useState(false);
  const [fieldDraft, setFieldDraft] = useState<FieldDraft>(EMPTY_FIELD_DRAFT);
  const [showArchivedFields, setShowArchivedFields] = useState(false);
  const [archiveConfirmField, setArchiveConfirmField] = useState<CustomModuleFieldDef | null>(null);

  // Permissions State
  const [permRows, setPermRows] = useState<CustomModuleEmployeePermRow[]>([]);
  const [permLoading, setPermLoading] = useState(false);
  const [permDirty, setPermDirty] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isOwner || !erp?.activeCompany.id) return;
    try {
      setLoading(true);
      const [mods, sources] = await Promise.all([
        apiRequest<CustomModuleDef[]>('/api/dev-tools/modules'),
        apiRequest<LookupSourceOptionMeta[]>('/api/dev-tools/lookup-sources'),
      ]);
      setModules(mods);
      setLookupSources(sources);
      setSelectedModuleId((prev) => {
        if (prev && mods.some((m) => m.id === prev)) return prev;
        return mods[0]?.id ?? null;
      });
    } catch (e: any) {
      setBanner({ type: 'err', text: e?.message || 'Failed to load Developer Tools' });
    } finally {
      setLoading(false);
    }
  }, [isOwner, erp?.activeCompany.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedModule = useMemo(
    () => modules.find((m) => m.id === selectedModuleId) || null,
    [modules, selectedModuleId]
  );

  useEffect(() => {
    if (!selectedModule) return;
    setSettingsForm({
      name: selectedModule.name,
      pluralName: selectedModule.pluralName,
      description: selectedModule.description || '',
      icon: selectedModule.icon || 'Layers',
      sidebarGroup: (selectedModule.sidebarGroup as CustomSidebarGroup) || 'Custom Modules',
      numberPrefix: selectedModule.numberPrefix || 'MOD',
      nextNumber: selectedModule.nextNumber || 1,
      status: selectedModule.status,
    });
  }, [selectedModule]);

  const loadPermissions = useCallback(
    async (moduleId: number) => {
      if (!isOwner) return;
      try {
        setPermLoading(true);
        const rows = await apiRequest<CustomModuleEmployeePermRow[]>(
          `/api/dev-tools/modules/${moduleId}/permissions`
        );
        setPermRows(rows);
        setPermDirty(false);
      } catch (e: any) {
        setBanner({ type: 'err', text: e?.message || 'Failed to load employee permissions' });
      } finally {
        setPermLoading(false);
      }
    },
    [isOwner]
  );

  useEffect(() => {
    if (selectedModule && subTab === 'permissions') {
      void loadPermissions(selectedModule.id);
    }
  }, [selectedModule, subTab, loadPermissions]);

  if (!isOwner) {
    return (
      <div className="p-8 rounded-lg bg-white border border-slate-200 text-center space-y-2 max-w-xl mx-auto">
        <h2 className="font-display text-base font-bold text-slate-900">Owner Access Required</h2>
        <p className="text-xs text-slate-500">
          Developer Tools is restricted strictly to the Company Owner. Built-in ERP workflows remain unaffected.
        </p>
      </div>
    );
  }

  const filteredModules = modules.filter((m) => {
    if (moduleFilter !== 'all' && m.status !== moduleFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.moduleKey.toLowerCase().includes(q) ||
      m.numberPrefix.toLowerCase().includes(q)
    );
  });

  const handleTemplateSelect = (tplKey: string) => {
    setSelectedTemplateKey(tplKey);
    const tpl = TRANSPORT_STARTER_TEMPLATES.find((t) => t.templateKey === tplKey);
    if (tpl) {
      setCreateForm({
        name: tpl.name,
        pluralName: tpl.pluralName,
        description: tpl.description,
        icon: tpl.icon,
        sidebarGroup: tpl.sidebarGroup,
        numberPrefix: tpl.numberPrefix,
        nextNumber: 1,
      });
    }
  };

  const openBlankCreator = () => {
    setCreateMode('blank');
    setCreateForm({
      name: '',
      pluralName: '',
      description: '',
      icon: 'Layers',
      sidebarGroup: 'Custom Modules',
      numberPrefix: 'MOD',
      nextNumber: 1,
    });
    setCreateOpen(true);
  };

  const openTemplateCreator = () => {
    setCreateMode('template');
    handleTemplateSelect(TRANSPORT_STARTER_TEMPLATES[0].templateKey);
    setCreateOpen(true);
  };

  const handleCreateModule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setBusyAction(true);
      setBanner(null);
      const created = await apiRequest<CustomModuleDef>('/api/dev-tools/modules', {
        method: 'POST',
        body: {
          templateKey: createMode === 'template' ? selectedTemplateKey : undefined,
          name: createForm.name,
          pluralName: createForm.pluralName || `${createForm.name} Records`,
          description: createForm.description || null,
          icon: createForm.icon,
          sidebarGroup: createForm.sidebarGroup,
          numberPrefix: createForm.numberPrefix,
          nextNumber: Number(createForm.nextNumber) || 1,
        },
      });
      setCreateOpen(false);
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setSelectedModuleId(created.id);
      setSubTab('fields');
      setBanner({
        type: 'ok',
        text: `Custom module "${created.name}" created and live in "${created.sidebarGroup}".`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to create custom module' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedModule) return;
    try {
      setBusyAction(true);
      setBanner(null);
      await apiRequest(`/api/dev-tools/modules/${selectedModule.id}`, {
        method: 'PUT',
        body: settingsForm,
      });
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setBanner({ type: 'ok', text: `Saved settings for "${settingsForm.name}".` });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to update module settings' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleStatusChange = async (mod: CustomModuleDef, nextStatus: CustomModuleStatus) => {
    try {
      setBusyAction(true);
      setBanner(null);
      await apiRequest(`/api/dev-tools/modules/${mod.id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setBanner({
        type: 'ok',
        text: `Module "${mod.name}" marked ${nextStatus}. Existing records remain safely preserved.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to update status' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDuplicate = async (mod: CustomModuleDef) => {
    try {
      setBusyAction(true);
      setBanner(null);
      const copy = await apiRequest<CustomModuleDef>(
        `/api/dev-tools/modules/${mod.id}/duplicate`,
        { method: 'POST' }
      );
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setSelectedModuleId(copy.id);
      setBanner({
        type: 'ok',
        text: `Duplicated "${mod.name}" as "${copy.name}" (set Inactive until ready to publish).`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to duplicate module' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleExportBlueprint = async (mod: CustomModuleDef) => {
    try {
      const bp = await apiRequest<CustomModuleBlueprintJson>(
        `/api/dev-tools/modules/${mod.id}/blueprint`
      );
      const blob = new Blob([JSON.stringify(bp, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${mod.moduleKey}_blueprint.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBanner({ type: 'ok', text: `Exported blueprint JSON for "${mod.name}".` });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to export blueprint' });
    }
  };

  const handleImportBlueprint = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setBusyAction(true);
      setBanner(null);
      const parsed = JSON.parse(importJsonText);
      const created = await apiRequest<CustomModuleDef>('/api/dev-tools/modules/import', {
        method: 'POST',
        body: parsed,
      });
      setImportOpen(false);
      setImportJsonText('');
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setSelectedModuleId(created.id);
      setBanner({
        type: 'ok',
        text: `Imported module "${created.name}" (${created.fields.length} fields).`,
      });
    } catch (err: any) {
      setBanner({
        type: 'err',
        text: err?.message || 'Invalid JSON blueprint file. Check syntax and format.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  // ==================== FIELD DESIGNER HANDLERS ====================
  const openAddField = () => {
    const defaultSource = lookupSources[0];
    setFieldDraft({
      ...EMPTY_FIELD_DRAFT,
      targetSource: defaultSource?.sourceKey || 'vehicles',
      displayField: defaultSource?.displayFields[0]?.key || 'registrationNumber',
    });
    setFieldModalOpen(true);
  };

  const openEditField = (f: CustomModuleFieldDef) => {
    const targetSrc = f.lookupConfig?.targetSource || 'vehicles';
    const srcMeta = lookupSources.find((s) => s.sourceKey === targetSrc);
    setFieldDraft({
      id: f.id,
      label: f.label,
      fieldKey: f.fieldKey,
      fieldType: f.fieldType,
      placeholder: f.placeholder || '',
      defaultValue: f.defaultValue || '',
      required: f.required,
      colSpan: ([3, 4, 6, 8, 12].includes(f.colSpan) ? f.colSpan : 6) as 3 | 4 | 6 | 8 | 12,
      align: f.align || 'left',
      optionsText: (f.options || []).join('\n'),
      targetSource: targetSrc,
      displayField:
        f.lookupConfig?.displayField || srcMeta?.displayFields[0]?.key || 'registrationNumber',
      autoFillRules: f.lookupConfig?.autoFillRules || [],
      showInEntry: f.showInEntry,
      showInList: f.showInList,
      showInPrint: f.showInPrint,
      showInCsv: f.showInCsv,
    });
    setFieldModalOpen(true);
  };

  const handleSaveField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedModule) return;
    try {
      setBusyAction(true);
      setBanner(null);

      const options =
        fieldDraft.fieldType === 'select'
          ? fieldDraft.optionsText
              .split(/[\n,]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];

      const payload = {
        fieldKey: fieldDraft.fieldKey || undefined,
        label: fieldDraft.label,
        fieldType: fieldDraft.fieldType,
        placeholder: fieldDraft.placeholder || null,
        defaultValue: fieldDraft.defaultValue || null,
        required: fieldDraft.required,
        colSpan: fieldDraft.colSpan,
        align: fieldDraft.align,
        options,
        lookupConfig:
          fieldDraft.fieldType === 'lookup'
            ? {
                targetSource: fieldDraft.targetSource,
                displayField: fieldDraft.displayField,
                autoFillRules: fieldDraft.autoFillRules.filter(
                  (r) => r.sourceField && r.targetFieldKey
                ),
              }
            : null,
        showInEntry: fieldDraft.showInEntry,
        showInList: fieldDraft.showInList,
        showInPrint: fieldDraft.showInPrint,
        showInCsv: fieldDraft.showInCsv,
      };

      if (fieldDraft.id) {
        await apiRequest(`/api/dev-tools/modules/${selectedModule.id}/fields/${fieldDraft.id}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest(`/api/dev-tools/modules/${selectedModule.id}/fields`, {
          method: 'POST',
          body: payload,
        });
      }

      setFieldModalOpen(false);
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setBanner({
        type: 'ok',
        text: `Field "${fieldDraft.label}" saved in "${selectedModule.name}".`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to save field' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleMoveField = async (fieldId: number, delta: -1 | 1) => {
    if (!selectedModule) return;
    const ordered = [...selectedModule.fields].sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = ordered.findIndex((f) => f.id === fieldId);
    const targetIdx = idx + delta;
    if (idx === -1 || targetIdx < 0 || targetIdx >= ordered.length) return;
    const [item] = ordered.splice(idx, 1);
    ordered.splice(targetIdx, 0, item);

    try {
      setBusyAction(true);
      await apiRequest(`/api/dev-tools/modules/${selectedModule.id}/fields-reorder`, {
        method: 'PUT',
        body: { orderedFieldIds: ordered.map((f) => f.id) },
      });
      await Promise.all([loadAll(), refreshAccessibleModules()]);
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to reorder fields' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleArchiveOrDeleteField = async () => {
    if (!selectedModule || !archiveConfirmField) return;
    try {
      setBusyAction(true);
      const res = await apiRequest<{ mode: 'archived' | 'deleted' }>(
        `/api/dev-tools/modules/${selectedModule.id}/fields/${archiveConfirmField.id}`,
        { method: 'DELETE' }
      );
      setArchiveConfirmField(null);
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setBanner({
        type: 'ok',
        text:
          res.mode === 'archived'
            ? `Field "${archiveConfirmField.label}" was archived cleanly so saved historical records remain intact.`
            : `Unused field "${archiveConfirmField.label}" removed.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to archive field' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleRestoreField = async (f: CustomModuleFieldDef) => {
    if (!selectedModule) return;
    try {
      setBusyAction(true);
      await apiRequest(`/api/dev-tools/modules/${selectedModule.id}/fields/${f.id}`, {
        method: 'PUT',
        body: {
          label: f.label,
          fieldType: f.fieldType,
          placeholder: f.placeholder,
          defaultValue: f.defaultValue,
          required: f.required,
          colSpan: f.colSpan,
          align: f.align,
          options: f.options,
          lookupConfig: f.lookupConfig,
          showInEntry: f.showInEntry,
          showInList: f.showInList,
          showInPrint: f.showInPrint,
          showInCsv: f.showInCsv,
          status: 'active',
        },
      });
      await Promise.all([loadAll(), refreshAccessibleModules()]);
      setBanner({ type: 'ok', text: `Restored field "${f.label}" to active status.` });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to restore field' });
    } finally {
      setBusyAction(false);
    }
  };

  // ==================== PERMISSIONS HANDLERS ====================
  const updatePermFlag = (
    userId: number,
    key: keyof Omit<CustomModuleEmployeePermRow, 'userId' | 'fullName' | 'email' | 'role'>,
    val: boolean
  ) => {
    setPermDirty(true);
    setPermRows((prev) =>
      prev.map((row) => {
        if (row.userId !== userId) return row;
        const next = { ...row, [key]: val };
        if (key !== 'canView' && val) next.canView = true;
        if (key === 'canView' && !val) {
          next.canCreate = false;
          next.canEdit = false;
          next.canDelete = false;
          next.canPrint = false;
          next.canExport = false;
        }
        return next;
      })
    );
  };

  const applyPermPreset = (userId: number, preset: 'none' | 'view' | 'entry' | 'full') => {
    setPermDirty(true);
    setPermRows((prev) =>
      prev.map((r) => {
        if (r.userId !== userId) return r;
        if (preset === 'none') {
          return { ...r, canView: false, canCreate: false, canEdit: false, canDelete: false, canPrint: false, canExport: false };
        }
        if (preset === 'view') {
          return { ...r, canView: true, canCreate: false, canEdit: false, canDelete: false, canPrint: true, canExport: false };
        }
        if (preset === 'entry') {
          return { ...r, canView: true, canCreate: true, canEdit: true, canDelete: false, canPrint: true, canExport: true };
        }
        return { ...r, canView: true, canCreate: true, canEdit: true, canDelete: true, canPrint: true, canExport: true };
      })
    );
  };

  const handleSavePermissions = async () => {
    if (!selectedModule) return;
    try {
      setBusyAction(true);
      setBanner(null);
      await apiRequest(`/api/dev-tools/modules/${selectedModule.id}/permissions`, {
        method: 'PUT',
        body: {
          permissions: permRows.map((r) => ({
            userId: r.userId,
            canView: r.canView,
            canCreate: r.canCreate,
            canEdit: r.canEdit,
            canDelete: r.canDelete,
            canPrint: r.canPrint,
            canExport: r.canExport,
          })),
        },
      });
      setPermDirty(false);
      await refreshAccessibleModules();
      setBanner({
        type: 'ok',
        text: `Saved per-employee access rules for "${selectedModule.name}".`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to save permissions' });
    } finally {
      setBusyAction(false);
    }
  };

  const availableLookupSourcesForSelected = lookupSources.filter(
    (s) => !selectedModule || s.sourceKey !== `custom:${selectedModule.moduleKey}`
  );
  const currentLookupMeta = availableLookupSourcesForSelected.find(
    (s) => s.sourceKey === fieldDraft.targetSource
  );
  const autoFillTargetCandidates = (selectedModule?.fields || []).filter(
    (f) => f.status === 'active' && f.fieldKey !== fieldDraft.fieldKey
  );

  const visibleModuleFields = (selectedModule?.fields || [])
    .filter((f) => (showArchivedFields ? true : f.status === 'active'))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="space-y-5 max-w-[1380px]">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Developer Tools — Custom Module Builder
            </h1>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
              Owner Workspace
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Create no-code ERP modules for {erp?.activeCompany.name}, map linked masters with auto-fill, and grant per-employee permissions without altering built-in ERP registers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Blueprint</span>
          </button>
          <button
            type="button"
            onClick={openTemplateCreator}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>From Transport Template</span>
          </button>
          <button
            type="button"
            onClick={openBlankCreator}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Custom Module</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-0.5 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Sidebar: Custom Modules List */}
        <div className="lg:col-span-4 bg-white rounded-lg border border-slate-200 overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">
                Custom Modules ({modules.length})
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                Built-in ERP Protected
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search modules..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white"
              />
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
              {(['all', 'active', 'inactive', 'archived'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setModuleFilter(st)}
                  className={`flex-1 py-1 text-[11px] font-medium rounded capitalize cursor-pointer ${
                    moduleFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Loading custom modules...
              </div>
            ) : filteredModules.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <Blocks className="w-7 h-7 text-slate-300 mx-auto" />
                <div className="text-xs text-slate-500">
                  No custom modules yet. Start quickly from Tyre Management, Trip Advances, FASTag Log, or build from scratch.
                </div>
              </div>
            ) : (
              filteredModules.map((mod) => {
                const Icon = getCustomModuleIcon(mod.icon);
                const selected = mod.id === selectedModuleId;
                const activeFieldCount = mod.fields.filter((f) => f.status === 'active').length;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => setSelectedModuleId(mod.id)}
                    className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer ${
                      selected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 border ${
                            selected
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {mod.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 truncate">
                            {mod.numberPrefix} · {mod.sidebarGroup}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                          mod.status === 'active'
                            ? 'text-emerald-700'
                            : mod.status === 'inactive'
                            ? 'text-amber-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {mod.status}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                      <span>{activeFieldCount} fields</span>
                      <span>{mod.recordCount ?? 0} records</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: Selected Module Studio */}
        <div className="lg:col-span-8">
          {!selectedModule ? (
            <div className="bg-white rounded-lg border border-slate-200 p-8 space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Launch a Transport Module in Seconds
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Select one of the ready-made transport templates below or create a blank module tailored to your fleet workflow.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {TRANSPORT_STARTER_TEMPLATES.map((tpl) => {
                  const Icon = getCustomModuleIcon(tpl.icon);
                  return (
                    <div
                      key={tpl.templateKey}
                      className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-3 hover:border-blue-300 transition-colors"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded bg-blue-50 text-blue-700 flex items-center justify-center">
                              <Icon className="w-4 h-4" />
                            </div>
                            <h3 className="text-xs font-bold text-slate-900">{tpl.name}</h3>
                          </div>
                          <span className="text-[10px] font-mono text-slate-500">
                            {tpl.numberPrefix}-0001
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          {tpl.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[11px]">
                        <span className="font-mono text-slate-500">
                          {tpl.fields.length} pre-mapped fields
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCreateMode('template');
                            handleTemplateSelect(tpl.templateKey);
                            setCreateOpen(true);
                          }}
                          className="font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                        >
                          Use Template →
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
              {/* Module Action Header */}
              <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {(() => {
                    const Icon = getCustomModuleIcon(selectedModule.icon);
                    return (
                      <div className="w-9 h-9 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                    );
                  })()}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="font-display text-base font-bold text-slate-900 truncate">
                        {selectedModule.name}
                      </h2>
                      <span className="text-[11px] font-mono text-slate-500">
                        Next: {formatCustomRecordNumber(selectedModule.numberPrefix, selectedModule.nextNumber)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      Sidebar: {selectedModule.sidebarGroup} · Key: <span className="font-mono">{selectedModule.moduleKey}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedModule.status === 'active' && onOpenCustomModule && (
                    <button
                      type="button"
                      onClick={() => onOpenCustomModule(selectedModule.moduleKey)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Open Live Module</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      void handleStatusChange(
                        selectedModule,
                        selectedModule.status === 'active' ? 'inactive' : 'active'
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    title={
                      selectedModule.status === 'active'
                        ? 'Deactivate (hide from sidebar, keep data)'
                        : 'Activate module'
                    }
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{selectedModule.status === 'active' ? 'Deactivate' : 'Activate'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleDuplicate(selectedModule)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Duplicate</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportBlueprint(selectedModule)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export JSON</span>
                  </button>
                  {selectedModule.status !== 'archived' && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleStatusChange(selectedModule, 'archived')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 cursor-pointer"
                      title="Archive module while preserving all saved records"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>Archive</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Sub-navigation Tabs */}
              <div className="px-4 pt-3 border-b border-slate-200 flex items-center gap-4 text-xs">
                <button
                  type="button"
                  onClick={() => setSubTab('fields')}
                  className={`pb-2.5 font-semibold border-b-2 transition-colors cursor-pointer ${
                    subTab === 'fields'
                      ? 'border-blue-700 text-blue-700'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Visual Field Designer &amp; Data Mapper ({selectedModule.fields.filter((f) => f.status === 'active').length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('settings')}
                  className={`pb-2.5 font-semibold border-b-2 transition-colors cursor-pointer ${
                    subTab === 'settings'
                      ? 'border-blue-700 text-blue-700'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Module Settings &amp; Numbering
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('permissions')}
                  className={`pb-2.5 font-semibold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    subTab === 'permissions'
                      ? 'border-blue-700 text-blue-700'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Employee Permissions</span>
                </button>
              </div>

              {/* TAB 1: FIELD DESIGNER & DATA MAPPER */}
              {subTab === 'fields' && (
                <div className="p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <p className="text-xs text-slate-600">
                        Design entry fields, table columns, print visibility, and lookup auto-fill rules.
                      </p>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showArchivedFields}
                          onChange={(e) => setShowArchivedFields(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <span>Show archived fields</span>
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={openAddField}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Field</span>
                    </button>
                  </div>

                  {visibleModuleFields.length === 0 ? (
                    <div className="border border-dashed border-slate-300 rounded-lg p-8 text-center text-xs text-slate-500">
                      No fields configured yet. Click &ldquo;Add Field&rdquo; to build your form.
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {visibleModuleFields.map((field, idx) => {
                        const isArchived = field.status === 'archived';
                        const typeMeta = CUSTOM_FIELD_TYPE_META.find((t) => t.type === field.fieldType);
                        const lookupTargetLabel = field.lookupConfig?.targetSource
                          ? lookupSources.find((s) => s.sourceKey === field.lookupConfig?.targetSource)?.label ||
                            field.lookupConfig.targetSource
                          : null;

                        return (
                          <div
                            key={field.id}
                            className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              isArchived ? 'bg-slate-50/80 opacity-75' : 'hover:bg-slate-50/70'
                            }`}
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                                  #{idx + 1}
                                </span>
                                <span className="text-xs font-bold text-slate-900">
                                  {field.label}
                                  {field.required && <span className="text-red-600 ml-0.5">*</span>}
                                </span>
                                <span className="text-[11px] font-mono text-slate-500">
                                  ({field.fieldKey})
                                </span>
                                <span className="text-[11px] font-medium text-blue-700">
                                  {typeMeta?.label || field.fieldType}
                                </span>
                                <span className="text-[11px] text-slate-400 font-mono">
                                  Width {field.colSpan}/12
                                </span>
                                {isArchived && (
                                  <span className="text-[10px] font-semibold uppercase text-amber-700">
                                    Archived (Data Preserved)
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                <span>
                                  Visibility:{' '}
                                  {[
                                    field.showInEntry && 'Entry',
                                    field.showInList && 'List',
                                    field.showInPrint && 'Print',
                                    field.showInCsv && 'CSV',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || 'Hidden'}
                                </span>
                                {field.fieldType === 'lookup' && lookupTargetLabel && (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                    <Link2 className="w-3 h-3" />
                                    Links to {lookupTargetLabel}
                                    {field.lookupConfig?.autoFillRules?.length
                                      ? ` · ${field.lookupConfig.autoFillRules.length} auto-fill rule(s)`
                                      : ''}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0 || busyAction}
                                onClick={() => void handleMoveField(field.id, -1)}
                                className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                                title="Move Up"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === visibleModuleFields.length - 1 || busyAction}
                                onClick={() => void handleMoveField(field.id, 1)}
                                className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                                title="Move Down"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditField(field)}
                                className="p-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                                title="Edit Field"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {isArchived ? (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleRestoreField(field)}
                                  className="p-1.5 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                                  title="Restore Field"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setArchiveConfirmField(field)}
                                  className="p-1.5 rounded border border-slate-200 text-amber-700 hover:bg-amber-50 cursor-pointer"
                                  title="Archive / Remove Field"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: MODULE SETTINGS */}
              {subTab === 'settings' && (
                <form onSubmit={handleSaveSettings} className="p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Module Name (Sidebar Title) <span className="text-red-600">*</span>
                      </label>
                      <input
                        required
                        type="text"
                        value={settingsForm.name}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, name: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Plural / Register Heading <span className="text-red-600">*</span>
                      </label>
                      <input
                        required
                        type="text"
                        value={settingsForm.pluralName}
                        onChange={(e) =>
                          setSettingsForm((p) => ({ ...p, pluralName: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Description</label>
                      <textarea
                        rows={2}
                        value={settingsForm.description}
                        onChange={(e) =>
                          setSettingsForm((p) => ({ ...p, description: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Sidebar Placement Group
                      </label>
                      <select
                        value={settingsForm.sidebarGroup}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            sidebarGroup: e.target.value as CustomSidebarGroup,
                          }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        {CUSTOM_SIDEBAR_GROUPS.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Module Icon</label>
                      <select
                        value={settingsForm.icon}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, icon: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        {CUSTOM_MODULE_ICON_OPTIONS.map((ic) => (
                          <option key={ic.key} value={ic.key}>
                            {ic.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Auto-Number Prefix
                      </label>
                      <input
                        required
                        type="text"
                        value={settingsForm.numberPrefix}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            numberPrefix: e.target.value.toUpperCase(),
                          }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Next Sequence Number (Preview:{' '}
                        <span className="font-mono text-blue-700">
                          {formatCustomRecordNumber(
                            settingsForm.numberPrefix,
                            settingsForm.nextNumber
                          )}
                        </span>
                        )
                      </label>
                      <input
                        required
                        type="number"
                        min={1}
                        value={settingsForm.nextNumber}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            nextNumber: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Module Status
                      </label>
                      <select
                        value={settingsForm.status}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            status: e.target.value as CustomModuleStatus,
                          }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="active">Active (Visible in Sidebar &amp; Live)</option>
                        <option value="inactive">Inactive (Hidden, Data Preserved)</option>
                        <option value="archived">Archived (Retired, Historical Data Preserved)</option>
                      </select>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200 flex items-center justify-end">
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{busyAction ? 'Saving...' : 'Save Module Settings'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 3: EMPLOYEE PERMISSIONS */}
              {subTab === 'permissions' && (
                <div className="p-4 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div className="flex items-start gap-2 text-xs text-slate-700">
                      <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold">Granular Per-Employee Access:</span>{' '}
                        Company Owners always have full control. Other employees have zero access to this module until explicitly granted below.
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction || !permDirty}
                      onClick={() => void handleSavePermissions()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-40 shrink-0 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{busyAction ? 'Saving...' : 'Save Permissions'}</span>
                    </button>
                  </div>

                  {permLoading ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      Loading company team members...
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                            <th className="py-2.5 px-3">Employee</th>
                            <th className="py-2.5 px-2 text-center">View</th>
                            <th className="py-2.5 px-2 text-center">Add</th>
                            <th className="py-2.5 px-2 text-center">Edit</th>
                            <th className="py-2.5 px-2 text-center">Delete</th>
                            <th className="py-2.5 px-2 text-center">Print</th>
                            <th className="py-2.5 px-2 text-center">Export</th>
                            <th className="py-2.5 px-3 text-right">Quick Preset</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {permRows.map((row) => {
                            const isRowOwner = row.role === 'company_owner';
                            const roleLabel =
                              ROLE_DEFINITIONS[row.role as RoleKey]?.label || row.role;
                            return (
                              <tr key={row.userId} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-3">
                                  <div className="font-semibold text-slate-900">{row.fullName}</div>
                                  <div className="text-[11px] text-slate-500 font-mono">
                                    {row.email} · {roleLabel}
                                  </div>
                                </td>
                                {(
                                  [
                                    'canView',
                                    'canCreate',
                                    'canEdit',
                                    'canDelete',
                                    'canPrint',
                                    'canExport',
                                  ] as const
                                ).map((permKey) => (
                                  <td key={permKey} className="py-2.5 px-2 text-center">
                                    <input
                                      type="checkbox"
                                      checked={row[permKey]}
                                      disabled={isRowOwner}
                                      onChange={(e) =>
                                        updatePermFlag(row.userId, permKey, e.target.checked)
                                      }
                                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 disabled:opacity-50"
                                    />
                                  </td>
                                ))}
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  {isRowOwner ? (
                                    <span className="text-[11px] font-semibold text-blue-700">
                                      Always Full Access
                                    </span>
                                  ) : (
                                    <div className="inline-flex items-center gap-1">
                                      {(['none', 'view', 'entry', 'full'] as const).map((p) => (
                                        <button
                                          key={p}
                                          type="button"
                                          onClick={() => applyPermPreset(row.userId, p)}
                                          className="px-2 py-0.5 text-[10px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 capitalize cursor-pointer"
                                        >
                                          {p}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* CREATE CUSTOM MODULE MODAL */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
          onClick={() => !busyAction && setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateModule}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl overflow-hidden text-xs"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Create Custom ERP Module
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-lg w-fit">
                <button
                  type="button"
                  onClick={() => {
                    setCreateMode('template');
                    handleTemplateSelect(selectedTemplateKey);
                  }}
                  className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                    createMode === 'template' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Start from Transport Template
                </button>
                <button
                  type="button"
                  onClick={() => setCreateMode('blank')}
                  className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                    createMode === 'blank' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Build from Scratch
                </button>
              </div>

              {createMode === 'template' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Select Ready-Made Transport Template
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {TRANSPORT_STARTER_TEMPLATES.map((t) => {
                      const active = selectedTemplateKey === t.templateKey;
                      const Icon = getCustomModuleIcon(t.icon);
                      return (
                        <button
                          key={t.templateKey}
                          type="button"
                          onClick={() => handleTemplateSelect(t.templateKey)}
                          className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                            active
                              ? 'border-blue-600 bg-blue-50/70'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2 font-bold text-slate-900">
                            <Icon className="w-3.5 h-3.5 text-blue-700" />
                            <span>{t.name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                            {t.fields.length} pre-configured fields · Prefix {t.numberPrefix}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Module Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    type="text"
                    value={createForm.name}
                    onChange={(e) =>
                      setCreateForm((p) => ({
                        ...p,
                        name: e.target.value,
                        pluralName: p.pluralName || `${e.target.value} Records`,
                      }))
                    }
                    placeholder="e.g., Tyre Management"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Plural / Register Heading <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    type="text"
                    value={createForm.pluralName}
                    onChange={(e) =>
                      setCreateForm((p) => ({ ...p, pluralName: e.target.value }))
                    }
                    placeholder="e.g., Tyre Inventory & Fitments"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Sidebar Placement
                  </label>
                  <select
                    value={createForm.sidebarGroup}
                    onChange={(e) =>
                      setCreateForm((p) => ({
                        ...p,
                        sidebarGroup: e.target.value as CustomSidebarGroup,
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {CUSTOM_SIDEBAR_GROUPS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Icon</label>
                  <select
                    value={createForm.icon}
                    onChange={(e) => setCreateForm((p) => ({ ...p, icon: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {CUSTOM_MODULE_ICON_OPTIONS.map((ic) => (
                      <option key={ic.key} value={ic.key}>
                        {ic.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Auto-Number Prefix
                  </label>
                  <input
                    required
                    type="text"
                    value={createForm.numberPrefix}
                    onChange={(e) =>
                      setCreateForm((p) => ({
                        ...p,
                        numberPrefix: e.target.value.toUpperCase(),
                      }))
                    }
                    placeholder="TYR"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Starting Number (Preview:{' '}
                    <span className="font-mono text-blue-700">
                      {formatCustomRecordNumber(createForm.numberPrefix, createForm.nextNumber)}
                    </span>
                    )
                  </label>
                  <input
                    required
                    type="number"
                    min={1}
                    value={createForm.nextNumber}
                    onChange={(e) =>
                      setCreateForm((p) => ({
                        ...p,
                        nextNumber: Math.max(1, Number(e.target.value) || 1),
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={createForm.description}
                    onChange={(e) =>
                      setCreateForm((p) => ({ ...p, description: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setCreateOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-1.5 rounded-lg bg-blue-700 text-white font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {busyAction ? 'Creating...' : 'Create & Launch Module'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD / EDIT FIELD + DATA MAPPER MODAL */}
      {fieldModalOpen && selectedModule && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
          onClick={() => !busyAction && setFieldModalOpen(false)}
        >
          <form
            onSubmit={handleSaveField}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl overflow-hidden text-xs"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {fieldDraft.id ? `Edit Field — ${fieldDraft.label}` : `Add Field to ${selectedModule.name}`}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Configure field type, validation, visibility, and module lookup auto-fill rules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFieldModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Field Label <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    type="text"
                    value={fieldDraft.label}
                    onChange={(e) => setFieldDraft((p) => ({ ...p, label: e.target.value }))}
                    placeholder="e.g., Tyre Serial No."
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Field Type <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={fieldDraft.fieldType}
                    onChange={(e) =>
                      setFieldDraft((p) => ({
                        ...p,
                        fieldType: e.target.value as CustomFieldType,
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {CUSTOM_FIELD_TYPE_META.map((t) => (
                      <option key={t.type} value={t.type}>
                        {t.label} — {t.hint}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Column Width (12-Column Grid)
                  </label>
                  <select
                    value={fieldDraft.colSpan}
                    onChange={(e) =>
                      setFieldDraft((p) => ({
                        ...p,
                        colSpan: Number(e.target.value) as 3 | 4 | 6 | 8 | 12,
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value={3}>25% (3 Columns)</option>
                    <option value={4}>33% (4 Columns)</option>
                    <option value={6}>50% (6 Columns)</option>
                    <option value={8}>66% (8 Columns)</option>
                    <option value={12}>100% Full Width (12 Columns)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Alignment</label>
                  <select
                    value={fieldDraft.align}
                    onChange={(e) =>
                      setFieldDraft((p) => ({
                        ...p,
                        align: e.target.value as 'left' | 'center' | 'right',
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select>
                </div>

                {fieldDraft.fieldType !== 'checkbox' && fieldDraft.fieldType !== 'lookup' && (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Placeholder</label>
                      <input
                        type="text"
                        value={fieldDraft.placeholder}
                        onChange={(e) =>
                          setFieldDraft((p) => ({ ...p, placeholder: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Default Value</label>
                      <input
                        type="text"
                        value={fieldDraft.defaultValue}
                        onChange={(e) =>
                          setFieldDraft((p) => ({ ...p, defaultValue: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                  </>
                )}
              </div>

              {fieldDraft.fieldType === 'select' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Dropdown Options (one per line or comma-separated) <span className="text-red-600">*</span>
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={fieldDraft.optionsText}
                    onChange={(e) =>
                      setFieldDraft((p) => ({ ...p, optionsText: e.target.value }))
                    }
                    placeholder={'New\nRetreaded\nWorn Out\nScrap'}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              )}

              {/* DATA MAPPER & AUTO-FILL RULES */}
              {fieldDraft.fieldType === 'lookup' && (
                <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/40 space-y-3">
                  <div className="flex items-center gap-1.5 font-bold text-slate-900">
                    <Link2 className="w-4 h-4 text-blue-700" />
                    <span>Data Mapper &amp; Auto-Fill Relationship</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Link to Module <span className="text-red-600">*</span>
                      </label>
                      <select
                        value={fieldDraft.targetSource}
                        onChange={(e) => {
                          const nextSrc = e.target.value;
                          const meta = availableLookupSourcesForSelected.find(
                            (s) => s.sourceKey === nextSrc
                          );
                          setFieldDraft((p) => ({
                            ...p,
                            targetSource: nextSrc,
                            displayField: meta?.displayFields[0]?.key || 'recordNumber',
                            autoFillRules: [],
                          }));
                        }}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <optgroup label="Built-in ERP Modules">
                          {availableLookupSourcesForSelected
                            .filter((s) => s.category === 'Built-in ERP Module')
                            .map((s) => (
                              <option key={s.sourceKey} value={s.sourceKey}>
                                {s.label}
                              </option>
                            ))}
                        </optgroup>
                        {availableLookupSourcesForSelected.some(
                          (s) => s.category === 'Custom Module'
                        ) && (
                          <optgroup label="Other Custom Modules">
                            {availableLookupSourcesForSelected
                              .filter((s) => s.category === 'Custom Module')
                              .map((s) => (
                                <option key={s.sourceKey} value={s.sourceKey}>
                                  {s.label}
                                </option>
                              ))}
                          </optgroup>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Readable Display Column
                      </label>
                      <select
                        value={fieldDraft.displayField}
                        onChange={(e) =>
                          setFieldDraft((p) => ({ ...p, displayField: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        {(currentLookupMeta?.displayFields || []).map((df) => (
                          <option key={df.key} value={df.key}>
                            {df.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Auto-Fill Rules */}
                  <div className="space-y-2 pt-2 border-t border-blue-200/70">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-700">
                        Auto-Fill Rules (populate other fields when user picks a record)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const firstSrc = currentLookupMeta?.autoFillSourceFields[0]?.key || '';
                          const firstTarget = autoFillTargetCandidates[0]?.fieldKey || '';
                          if (!firstSrc || !firstTarget) return;
                          setFieldDraft((p) => ({
                            ...p,
                            autoFillRules: [
                              ...p.autoFillRules,
                              { sourceField: firstSrc, targetFieldKey: firstTarget },
                            ],
                          }));
                        }}
                        disabled={autoFillTargetCandidates.length === 0}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-300 bg-white text-blue-700 font-semibold hover:bg-blue-50 disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Auto-Fill Rule</span>
                      </button>
                    </div>
                    {autoFillTargetCandidates.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Add target fields (such as Vehicle Type or Driver Name) to this module first to map auto-fill rules.
                      </p>
                    ) : fieldDraft.autoFillRules.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        No auto-fill rules yet. Click &ldquo;Add Auto-Fill Rule&rdquo; to auto-populate fields when selecting a {currentLookupMeta?.label || 'record'}.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {fieldDraft.autoFillRules.map((rule, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <select
                              value={rule.sourceField}
                              onChange={(e) =>
                                setFieldDraft((p) => ({
                                  ...p,
                                  autoFillRules: p.autoFillRules.map((r, i) =>
                                    i === idx ? { ...r, sourceField: e.target.value } : r
                                  ),
                                }))
                              }
                              className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                            >
                              {(currentLookupMeta?.autoFillSourceFields || []).map((sf) => (
                                <option key={sf.key} value={sf.key}>
                                  Source: {sf.label}
                                </option>
                              ))}
                            </select>
                            <span className="text-slate-400">→</span>
                            <select
                              value={rule.targetFieldKey}
                              onChange={(e) =>
                                setFieldDraft((p) => ({
                                  ...p,
                                  autoFillRules: p.autoFillRules.map((r, i) =>
                                    i === idx ? { ...r, targetFieldKey: e.target.value } : r
                                  ),
                                }))
                              }
                              className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                            >
                              {autoFillTargetCandidates.map((tf) => (
                                <option key={tf.fieldKey} value={tf.fieldKey}>
                                  Target: {tf.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                setFieldDraft((p) => ({
                                  ...p,
                                  autoFillRules: p.autoFillRules.filter((_, i) => i !== idx),
                                }))
                              }
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Validation & Surface Visibility */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-200">
                {(
                  [
                    ['required', 'Required'],
                    ['showInEntry', 'Entry Form'],
                    ['showInList', 'List Table'],
                    ['showInPrint', 'Print / PDF'],
                    ['showInCsv', 'CSV Export'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center gap-2 px-2.5 py-2 rounded border border-slate-200 bg-slate-50/70 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={fieldDraft[key]}
                      onChange={(e) =>
                        setFieldDraft((p) => ({ ...p, [key]: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-blue-700"
                    />
                    <span className="font-medium text-slate-800">{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setFieldModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-1.5 rounded-lg bg-blue-700 text-white font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {busyAction ? 'Saving...' : fieldDraft.id ? 'Save Field Changes' : 'Add Field'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* IMPORT BLUEPRINT JSON MODAL */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
          onClick={() => !busyAction && setImportOpen(false)}
        >
          <form
            onSubmit={handleImportBlueprint}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden text-xs"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileJson className="w-4 h-4 text-blue-700" />
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Import Module Blueprint JSON
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Upload .json Blueprint File or Paste Below
                </label>
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => setImportJsonText(String(reader.result || ''));
                    reader.readAsText(file);
                  }}
                  className="text-xs text-slate-600"
                />
              </div>
              <textarea
                required
                rows={8}
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                placeholder='{"format":"vahanledger-custom-module-v1","module":{...},"fields":[...]}'
                className="w-full p-3 border border-slate-300 rounded-md font-mono text-[11px]"
              />
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setImportOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-1.5 rounded-lg bg-blue-700 text-white font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {busyAction ? 'Importing...' : 'Import Module'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ARCHIVE / REMOVE FIELD CONFIRMATION */}
      <ConfirmModal
        open={Boolean(archiveConfirmField)}
        title={`Archive / Remove "${archiveConfirmField?.label || ''}"?`}
        description="If any records already contain data for this field, it will be safely archived so historical values remain preserved. Unused fields will be removed cleanly."
        confirmLabel="Archive / Remove Field"
        busy={busyAction}
        onCancel={() => setArchiveConfirmField(null)}
        onConfirm={() => void handleArchiveOrDeleteField()}
      />
    </div>
  );
}
