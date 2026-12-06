import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Columns3,
  Download,
  Edit3,
  Eye,
  FileText,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCustomModules } from '../context/CustomModulesContext';
import {
  apiRequest,
  exportStructuredCsv,
  formatCustomFieldCellValue,
  formatINRDecimals,
} from '../lib/api';
import { getCompanyBranding } from '../lib/branding';
import { getCustomModuleIcon } from '../lib/custom-module-icons';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import {
  CustomModuleDef,
  CustomModuleFieldDef,
  CustomModuleListColumn,
  CustomModulePermissionSet,
  CustomModuleRecordRow,
  formatCustomRecordNumber,
  LookupOptionItem,
} from '../shared/dev-tools-types';
import { isCompanyOwnerRole } from '../shared/erp-types';
import { PrintFieldConfig, PrintLayoutConfig } from '../shared/form-config-types';
import { ConfirmModal } from './ConfirmModal';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { SearchableSelect } from './SearchableSelect';

const FORM_COL_SPAN_CLASS: Record<number, string> = {
  3: 'col-span-12 sm:col-span-6 lg:col-span-3',
  4: 'col-span-12 sm:col-span-6 lg:col-span-4',
  6: 'col-span-12 sm:col-span-6',
  8: 'col-span-12 lg:col-span-8',
  12: 'col-span-12',
};

const TEXT_ALIGN_CLASS: Record<string, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

function normalizePrintColSpan(span: number): 3 | 4 | 6 | 8 | 12 {
  if (span === 3 || span === 4 || span === 6 || span === 8 || span === 12) return span;
  return 6;
}

function getLookupCacheKey(field: CustomModuleFieldDef): string {
  const src = field.lookupConfig?.targetSource || '';
  const disp = field.lookupConfig?.displayField || '';
  return `${src}::${disp}`;
}

function toDatetimeLocalInput(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  const s = String(val);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) {
    return s.slice(0, 16);
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCustomFieldDisplay(
  field: CustomModuleFieldDef,
  record: CustomModuleRecordRow,
  forExportOrPrint = false
): string {
  if (field.fieldType === 'lookup') {
    const resolved = record.resolvedLookups?.[field.fieldKey];
    if (resolved?.label) {
      return resolved.missing ? `${resolved.label} (Missing)` : resolved.label;
    }
    return forExportOrPrint ? '' : '-';
  }

  const raw = record.data?.[field.fieldKey];
  if (raw === null || raw === undefined || raw === '') {
    if (field.fieldType === 'checkbox') return 'No';
    return forExportOrPrint ? '' : '-';
  }

  switch (field.fieldType) {
    case 'checkbox':
      return raw === true || raw === 'true' || raw === 1 || raw === '1' ? 'Yes' : 'No';
    case 'currency': {
      const n = Number(raw);
      return Number.isFinite(n) ? formatINRDecimals(n) : String(raw);
    }
    case 'number': {
      const n = Number(raw);
      return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : String(raw);
    }
    case 'decimal': {
      const n = Number(raw);
      return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 3 }) : String(raw);
    }
    case 'datetime': {
      const d = new Date(String(raw));
      return Number.isNaN(d.getTime())
        ? String(raw)
        : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    }
    default:
      return formatCustomFieldCellValue(raw);
  }
}

function buildCustomPrintLayout(
  mod: CustomModuleDef,
  printFields: CustomModuleFieldDef[]
): PrintLayoutConfig {
  const fields: PrintFieldConfig[] = [
    {
      key: '__recordNumber',
      label: `${mod.name} No.`,
      sectionId: 'summary',
      order: 1,
      colSpan: 4,
      align: 'left',
      visible: true,
      bold: true,
    },
    {
      key: '__status',
      label: 'Record Status',
      sectionId: 'summary',
      order: 2,
      colSpan: 4,
      align: 'left',
      visible: true,
    },
    {
      key: '__createdAt',
      label: 'Created On',
      sectionId: 'summary',
      order: 3,
      colSpan: 4,
      align: 'left',
      visible: true,
    },
    ...printFields.map((f, idx) => ({
      key: f.fieldKey,
      label: f.label,
      sectionId: 'details',
      order: idx + 1,
      colSpan: normalizePrintColSpan(f.colSpan),
      align: f.align,
      visible: true,
      bold: f.required || f.fieldType === 'currency' || f.fieldType === 'lookup',
    })),
  ];

  return {
    variant: 'sectioned_docket',
    paperSize: 'A4',
    customWidthMm: 210,
    customHeightMm: 297,
    orientation: 'portrait',
    marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
    paddingPx: 18,
    fontSizePt: 10,
    fontFamily: 'sans',
    borderStyle: 'solid',
    borderWidthPx: 1,
    borderColor: '#cbd5e1',
    accentColor: '#1e3a8a',
    showLogo: true,
    showSignature: true,
    showReceiverSign: false,
    showJurisdictionHeader: false,
    documentTitle: mod.name.toUpperCase(),
    headerSubtitle: mod.pluralName,
    footerNote: `System-generated ${mod.name} record from VahanLedger ERP.`,
    sections: [
      { id: 'summary', title: 'Document Reference', order: 1, columns: 3, visible: true },
      { id: 'details', title: `${mod.name} Details`, order: 2, columns: 2, visible: true },
    ],
    fields,
  };
}

export function CustomModuleView({
  moduleKey,
  onEditInDevTools,
}: {
  moduleKey: string;
  onEditInDevTools?: () => void;
}) {
  const { erp } = useAuth();
  const { refreshAccessibleModules } = useCustomModules();
  const isOwner = isCompanyOwnerRole(erp?.activeRole, erp?.user.isSuperAdmin);

  const [moduleDef, setModuleDef] = useState<CustomModuleDef | null>(null);
  const [records, setRecords] = useState<CustomModuleRecordRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [search, setSearch] = useState('');

  // Lookup cache: `${source}::${displayField}` -> LookupOptionItem[]
  const [lookupOptionsMap, setLookupOptionsMap] = useState<Record<string, LookupOptionItem[]>>({});

  // Entry / Edit Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<CustomModuleRecordRow | null>(null);
  const [manualRecordNo, setManualRecordNo] = useState('');
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [autoFillInfo, setAutoFillInfo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Detail & Print Modals
  const [detailRecord, setDetailRecord] = useState<CustomModuleRecordRow | null>(null);
  const [printRecord, setPrintRecord] = useState<CustomModuleRecordRow | null>(null);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<CustomModuleRecordRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Owner-only Column Customizer state
  const [colsMenuOpen, setColsMenuOpen] = useState(false);
  const [draftColumns, setDraftColumns] = useState<CustomModuleListColumn[]>([]);
  const [savingCols, setSavingCols] = useState(false);

  const fetchRecords = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const res = await apiRequest<{
        module: CustomModuleDef;
        records: CustomModuleRecordRow[];
      }>(`/api/custom-modules/${encodeURIComponent(moduleKey)}/records?status=${statusFilter}`);
      setModuleDef(res.module);
      setRecords(Array.isArray(res.records) ? res.records : []);
      if (res.module?.listConfig?.columns) {
        setDraftColumns([...res.module.listConfig.columns].sort((a, b) => a.order - b.order));
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load custom module records.');
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, [moduleKey, statusFilter]);

  useEffect(() => {
    setSearch('');
    setColsMenuOpen(false);
    setDetailRecord(null);
    setPrintRecord(null);
    setFormOpen(false);
    setLookupOptionsMap({});
    void fetchRecords();
  }, [moduleKey, erp?.activeCompany.id, fetchRecords]);

  // Preload lookup options for all active lookup fields in this module
  const activeLookupFields = useMemo(() => {
    return (moduleDef?.fields || []).filter(
      (f) => f.status === 'active' && f.fieldType === 'lookup' && f.lookupConfig?.targetSource
    );
  }, [moduleDef]);

  const loadLookupOptionsForFields = useCallback(
    async (fields: CustomModuleFieldDef[]) => {
      const uniqueSpecs = new Map<string, { source: string; displayField: string }>();
      for (const f of fields) {
        if (!f.lookupConfig?.targetSource) continue;
        const key = getLookupCacheKey(f);
        if (!uniqueSpecs.has(key)) {
          uniqueSpecs.set(key, {
            source: f.lookupConfig.targetSource,
            displayField: f.lookupConfig.displayField || '',
          });
        }
      }

      if (uniqueSpecs.size === 0) return;

      const entries = await Promise.all(
        Array.from(uniqueSpecs.entries()).map(async ([cacheKey, spec]) => {
          try {
            const qs = new URLSearchParams({
              source: spec.source,
              ...(spec.displayField ? { displayField: spec.displayField } : {}),
            });
            const opts = await apiRequest<LookupOptionItem[]>(
              `/api/custom-modules/${encodeURIComponent(moduleKey)}/lookup-options?${qs.toString()}`
            );
            return [cacheKey, Array.isArray(opts) ? opts : []] as const;
          } catch {
            return [cacheKey, [] as LookupOptionItem[]] as const;
          }
        })
      );

      setLookupOptionsMap((prev) => {
        const next = { ...prev };
        for (const [k, v] of entries) {
          next[k] = v;
        }
        return next;
      });
    },
    [moduleKey]
  );

  useEffect(() => {
    if (activeLookupFields.length > 0) {
      void loadLookupOptionsForFields(activeLookupFields);
    }
  }, [activeLookupFields, loadLookupOptionsForFields]);

  const permissions: CustomModulePermissionSet = moduleDef?.permissions || {
    canView: true,
    canCreate: isOwner,
    canEdit: isOwner,
    canDelete: isOwner,
    canPrint: isOwner,
    canExport: isOwner,
  };

  const fieldsByKey = useMemo(() => {
    const map = new Map<string, CustomModuleFieldDef>();
    for (const f of moduleDef?.fields || []) {
      map.set(f.fieldKey, f);
    }
    return map;
  }, [moduleDef]);

  const activeFields = useMemo(
    () =>
      [...(moduleDef?.fields || [])]
        .filter((f) => f.status === 'active')
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    [moduleDef]
  );

  const activeEntryFields = useMemo(
    () => activeFields.filter((f) => f.showInEntry),
    [activeFields]
  );

  const visibleTableColumns = useMemo(() => {
    const cols = moduleDef?.listConfig?.columns || [];
    if (cols.length > 0) {
      return [...cols].filter((c) => c.visible).sort((a, b) => a.order - b.order);
    }
    return [
      { key: 'recordNumber', label: 'Record No.', visible: true, order: 1, lockedVisible: true },
      ...activeFields
        .filter((f) => f.showInList)
        .map((f, idx) => ({
          key: f.fieldKey,
          label: f.label,
          visible: true,
          order: idx + 2,
        })),
    ];
  }, [moduleDef, activeFields]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return records;
    return records.filter((rec) => {
      if (rec.recordNumber.toLowerCase().includes(q)) return true;
      if (rec.status.toLowerCase().includes(q)) return true;
      for (const f of activeFields) {
        const display = formatCustomFieldDisplay(f, rec, false).toLowerCase();
        if (display.includes(q)) return true;
      }
      return false;
    });
  }, [records, search, activeFields]);

  const openCreateModal = () => {
    if (!moduleDef || !permissions.canCreate) return;
    const defaults: Record<string, unknown> = {};
    for (const f of activeEntryFields) {
      if (f.fieldType === 'checkbox') {
        defaults[f.fieldKey] = f.defaultValue === 'true';
      } else if (f.defaultValue !== null && f.defaultValue !== undefined && f.defaultValue !== '') {
        if (f.fieldType === 'date' && f.defaultValue.toLowerCase() === 'today') {
          defaults[f.fieldKey] = new Date().toISOString().slice(0, 10);
        } else {
          defaults[f.fieldKey] = f.defaultValue;
        }
      } else {
        defaults[f.fieldKey] = '';
      }
    }
    setEditingRecord(null);
    setManualRecordNo('');
    setFormData(defaults);
    setAutoFillInfo(null);
    setFormError(null);
    setFormOpen(true);
    if (activeLookupFields.length > 0) {
      void loadLookupOptionsForFields(activeLookupFields);
    }
  };

  const openEditModal = (rec: CustomModuleRecordRow) => {
    if (!moduleDef || !permissions.canEdit) return;
    const initial: Record<string, unknown> = {};
    for (const f of activeEntryFields) {
      const val = rec.data?.[f.fieldKey];
      if (f.fieldType === 'checkbox') {
        initial[f.fieldKey] = val === true || val === 'true' || val === 1 || val === '1';
      } else if (f.fieldType === 'datetime') {
        initial[f.fieldKey] = toDatetimeLocalInput(val);
      } else {
        initial[f.fieldKey] = val ?? '';
      }
    }
    setEditingRecord(rec);
    setManualRecordNo(rec.recordNumber);
    setFormData(initial);
    setAutoFillInfo(null);
    setFormError(null);
    setFormOpen(true);
    if (activeLookupFields.length > 0) {
      void loadLookupOptionsForFields(activeLookupFields);
    }
  };

  const handleFieldValueChange = (field: CustomModuleFieldDef, nextValue: unknown) => {
    setFormData((prev) => {
      const next: Record<string, unknown> = { ...prev, [field.fieldKey]: nextValue };

      if (
        field.fieldType === 'lookup' &&
        field.lookupConfig?.autoFillRules?.length &&
        nextValue !== null &&
        nextValue !== undefined &&
        String(nextValue).trim() !== ''
      ) {
        const cacheKey = getLookupCacheKey(field);
        const opts = lookupOptionsMap[cacheKey] || [];
        const selectedOpt = opts.find((o) => o.value === String(nextValue));
        if (selectedOpt) {
          const filledLabels: string[] = [];
          for (const rule of field.lookupConfig.autoFillRules) {
            const targetField = fieldsByKey.get(rule.targetFieldKey);
            if (!targetField || targetField.status !== 'active') continue;
            const rawFilled = selectedOpt.fields?.[rule.sourceField];
            if (rawFilled !== undefined && rawFilled !== null && rawFilled !== '') {
              if (targetField.fieldType === 'checkbox') {
                next[rule.targetFieldKey] =
                  rawFilled === 'true' || rawFilled === 'Yes' || rawFilled === '1';
              } else {
                next[rule.targetFieldKey] = rawFilled;
              }
              filledLabels.push(targetField.label);
            }
          }
          if (filledLabels.length > 0) {
            setAutoFillInfo(
              `Auto-filled ${filledLabels.length} field${filledLabels.length === 1 ? '' : 's'}: ${filledLabels.join(', ')}`
            );
          } else {
            setAutoFillInfo(null);
          }
        }
      }

      return next;
    });
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moduleDef) return;
    setFormError(null);

    // Client-side required check on active visible entry fields
    for (const f of activeEntryFields) {
      if (!f.required) continue;
      const val = formData[f.fieldKey];
      if (f.fieldType === 'checkbox') continue;
      if (val === null || val === undefined || String(val).trim() === '') {
        setFormError(`"${f.label}" is required.`);
        return;
      }
    }

    try {
      setSaving(true);
      if (editingRecord) {
        await apiRequest(
          `/api/custom-modules/${encodeURIComponent(moduleKey)}/records/${editingRecord.id}`,
          {
            method: 'PUT',
            body: { data: formData },
          }
        );
        setNoticeMsg(`Updated ${editingRecord.recordNumber} successfully.`);
      } else {
        const created = await apiRequest<CustomModuleRecordRow>(
          `/api/custom-modules/${encodeURIComponent(moduleKey)}/records`,
          {
            method: 'POST',
            body: {
              ...(manualRecordNo.trim() ? { recordNumber: manualRecordNo.trim() } : {}),
              data: formData,
            },
          }
        );
        setNoticeMsg(`Created ${created.recordNumber} successfully.`);
      }
      setFormOpen(false);
      await fetchRecords();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save record.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (rec: CustomModuleRecordRow) => {
    if (!permissions.canEdit) return;
    const nextStatus = rec.status === 'archived' ? 'active' : 'archived';
    try {
      setErrorMsg(null);
      await apiRequest(
        `/api/custom-modules/${encodeURIComponent(moduleKey)}/records/${rec.id}/archive`,
        {
          method: 'PATCH',
          body: { status: nextStatus },
        }
      );
      setNoticeMsg(
        `${nextStatus === 'archived' ? 'Archived' : 'Restored'} ${rec.recordNumber}.`
      );
      await fetchRecords();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update record status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      setErrorMsg(null);
      await apiRequest(
        `/api/custom-modules/${encodeURIComponent(moduleKey)}/records/${deleteTarget.id}`,
        { method: 'DELETE' }
      );
      setNoticeMsg(`Deleted ${deleteTarget.recordNumber}.`);
      setDeleteTarget(null);
      await fetchRecords();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Cannot delete this record.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleExportCsv = () => {
    if (!moduleDef || !permissions.canExport || filteredRecords.length === 0) return;

    const csvFieldCols: CustomModuleFieldDef[] = [];
    const seen = new Set<string>();
    const listOrder = moduleDef.listConfig?.columns || [];

    for (const col of [...listOrder].sort((a, b) => a.order - b.order)) {
      const f = fieldsByKey.get(col.key);
      if (f && f.status === 'active' && f.showInCsv) {
        csvFieldCols.push(f);
        seen.add(f.fieldKey);
      }
    }
    for (const f of activeFields) {
      if (f.showInCsv && !seen.has(f.fieldKey)) {
        csvFieldCols.push(f);
        seen.add(f.fieldKey);
      }
    }

    exportStructuredCsv(
      `${moduleDef.moduleKey}_register`,
      filteredRecords,
      [
        { label: `${moduleDef.name} No.`, value: (r) => r.recordNumber },
        { label: 'Status', value: (r) => (r.status === 'archived' ? 'Archived' : 'Active') },
        ...csvFieldCols.map((f) => ({
          label: f.label,
          value: (r: CustomModuleRecordRow) => formatCustomFieldDisplay(f, r, true),
        })),
        {
          label: 'Created At',
          value: (r) =>
            r.createdAt ? new Date(r.createdAt).toLocaleString('en-IN') : '',
        },
      ]
    );
  };

  const handleSaveListColumns = async () => {
    if (!isOwner || !moduleDef) return;
    try {
      setSavingCols(true);
      setErrorMsg(null);
      const normalized = draftColumns.map((c, idx) => ({ ...c, order: idx + 1 }));
      await apiRequest(
        `/api/custom-modules/${encodeURIComponent(moduleKey)}/list-config`,
        {
          method: 'PUT',
          body: { columns: normalized },
        }
      );
      setColsMenuOpen(false);
      setNoticeMsg('Saved company-wide table column layout.');
      await Promise.all([fetchRecords(), refreshAccessibleModules()]);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save list columns.');
    } finally {
      setSavingCols(false);
    }
  };

  const moveDraftCol = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= draftColumns.length) return;
    const copy = [...draftColumns];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    setDraftColumns(copy.map((c, i) => ({ ...c, order: i + 1 })));
  };

  const printFields = useMemo(
    () => activeFields.filter((f) => f.showInPrint),
    [activeFields]
  );

  const printLayoutConfig = useMemo(() => {
    if (!moduleDef) return null;
    return buildCustomPrintLayout(moduleDef, printFields);
  }, [moduleDef, printFields]);

  const buildPrintValues = useCallback(
    (rec: CustomModuleRecordRow): Record<string, string> => {
      const vals: Record<string, string> = {
        __recordNumber: rec.recordNumber,
        __status: rec.status === 'archived' ? 'Archived' : 'Active',
        __createdAt: rec.createdAt
          ? new Date(rec.createdAt).toLocaleDateString('en-IN')
          : '-',
      };
      for (const f of activeFields) {
        vals[f.fieldKey] = formatCustomFieldDisplay(f, rec, false);
      }
      return vals;
    },
    [activeFields]
  );

  const branding = useMemo(
    () => (erp?.activeCompany.id ? getCompanyBranding(erp.activeCompany.id) : {}),
    [erp?.activeCompany.id]
  );

  const archivedHistoricalEntries = useMemo(() => {
    if (!editingRecord || !moduleDef) return [];
    const archivedFields = moduleDef.fields.filter((f) => f.status === 'archived');
    return archivedFields
      .map((f) => ({
        field: f,
        display: formatCustomFieldDisplay(f, editingRecord, false),
        hasRaw:
          editingRecord.data?.[f.fieldKey] !== undefined &&
          editingRecord.data?.[f.fieldKey] !== null &&
          editingRecord.data?.[f.fieldKey] !== '',
      }))
      .filter((x) => x.hasRaw);
  }, [editingRecord, moduleDef]);

  const detailHistoricalEntries = useMemo(() => {
    if (!detailRecord || !moduleDef) return [];
    return moduleDef.fields
      .filter((f) => f.status === 'archived')
      .map((f) => ({
        field: f,
        display: formatCustomFieldDisplay(f, detailRecord, false),
        hasRaw:
          detailRecord.data?.[f.fieldKey] !== undefined &&
          detailRecord.data?.[f.fieldKey] !== null &&
          detailRecord.data?.[f.fieldKey] !== '',
      }))
      .filter((x) => x.hasRaw);
  }, [detailRecord, moduleDef]);

  if (loading && !moduleDef) {
    return (
      <div className="p-10 rounded-xl bg-white border border-slate-200 text-center text-xs text-slate-500">
        Loading custom module workspace...
      </div>
    );
  }

  if (!moduleDef) {
    return (
      <div className="p-8 rounded-xl bg-white border border-slate-200 text-center space-y-2">
        <h2 className="font-display text-base font-bold text-slate-900">
          Module Unavailable
        </h2>
        <p className="text-xs text-slate-500">
          {errorMsg || 'This custom module is inactive, archived, or not assigned to your account.'}
        </p>
      </div>
    );
  }

  const ModIcon = getCustomModuleIcon(moduleDef.icon);

  return (
    <div className="space-y-5 max-w-7xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 no-print">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <ModIcon className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {moduleDef.pluralName}
              </h1>
              <span className="text-[11px] font-mono text-slate-500 border border-slate-200 bg-white px-2 py-0.5 rounded">
                {moduleDef.numberPrefix}-0000
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {moduleDef.description ||
                `Custom register for ${erp?.activeCompany.name} · ${filteredRecords.length} record${filteredRecords.length === 1 ? '' : 's'}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner && onEditInDevTools && (
            <button
              type="button"
              onClick={onEditInDevTools}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Customize in Developer Tools</span>
            </button>
          )}
          {permissions.canExport && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRecords.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          )}
          {permissions.canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New {moduleDef.name}</span>
            </button>
          )}
        </div>
      </div>

      {/* Banners */}
      {errorMsg && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 flex items-center justify-between gap-3 no-print">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-700 hover:text-red-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {noticeMsg && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 flex items-center justify-between gap-3 no-print">
          <span>{noticeMsg}</span>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search, Filter & Owner Column Customizer */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 no-print">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${moduleDef.pluralName.toLowerCase()}...`}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums px-1.5">
            {filteredRecords.length} of {records.length} shown
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['active', 'archived', 'all'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize cursor-pointer ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {isOwner && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setColsMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Columns3 className="w-3.5 h-3.5" />
                <span>Columns</span>
              </button>
              {colsMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-xl z-40 p-3 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-bold text-slate-900">
                      Visible Columns (Owner)
                    </span>
                    <button
                      type="button"
                      onClick={() => setColsMenuOpen(false)}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                    {draftColumns.map((col, idx) => (
                      <div key={col.key} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                        <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={col.visible}
                            disabled={col.lockedVisible}
                            onChange={(e) =>
                              setDraftColumns((prev) =>
                                prev.map((c) =>
                                  c.key === col.key ? { ...c, visible: e.target.checked } : c
                                )
                              )
                            }
                          />
                          <span className="truncate text-slate-800">{col.label}</span>
                        </label>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveDraftCol(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                            title="Move up"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveDraftCol(idx, 1)}
                            disabled={idx === draftColumns.length - 1}
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                            title="Move down"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveListColumns}
                    disabled={savingCols}
                    className="w-full py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {savingCols ? 'Saving...' : 'Save Company Columns'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Records Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto no-print">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              {visibleTableColumns.map((col) => {
                const f = fieldsByKey.get(col.key);
                const alignCls = f ? TEXT_ALIGN_CLASS[f.align] || 'text-left' : 'text-left';
                return (
                  <th key={col.key} className={`py-2.5 px-3.5 whitespace-nowrap ${alignCls}`}>
                    {col.label}
                  </th>
                );
              })}
              <th className="py-2.5 px-3.5 text-right whitespace-nowrap sticky right-0 bg-slate-50 border-l border-slate-200">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {loading ? (
              <tr>
                <td colSpan={visibleTableColumns.length + 1} className="py-10 text-center text-slate-400">
                  Loading records...
                </td>
              </tr>
            ) : filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={visibleTableColumns.length + 1} className="py-12 text-center text-slate-500">
                  <div className="space-y-1">
                    <div className="font-medium text-slate-700">
                      No {moduleDef.pluralName.toLowerCase()} found.
                    </div>
                    {permissions.canCreate && (
                      <div className="text-[11px] text-slate-400">
                        Click &ldquo;New {moduleDef.name}&rdquo; to add the first entry.
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filteredRecords.map((rec) => (
                <tr key={rec.id} className="hover:bg-slate-50/80">
                  {visibleTableColumns.map((col) => {
                    if (col.key === 'recordNumber') {
                      return (
                        <td
                          key={col.key}
                          className="py-2.5 px-3.5 whitespace-nowrap font-mono font-semibold text-slate-900 tabular-nums"
                        >
                          <button
                            type="button"
                            onClick={() => setDetailRecord(rec)}
                            className="hover:text-blue-700 underline-offset-2 hover:underline cursor-pointer"
                          >
                            {rec.recordNumber}
                          </button>
                          {rec.status === 'archived' && (
                            <span className="ml-2 text-[10px] font-sans font-medium text-amber-700">
                              (Archived)
                            </span>
                          )}
                        </td>
                      );
                    }
                    const f = fieldsByKey.get(col.key);
                    if (!f) {
                      return (
                        <td key={col.key} className="py-2.5 px-3.5 text-slate-500">
                          {formatCustomFieldCellValue(rec.data?.[col.key])}
                        </td>
                      );
                    }
                    const alignCls = TEXT_ALIGN_CLASS[f.align] || 'text-left';
                    const isNumeric =
                      f.fieldType === 'currency' ||
                      f.fieldType === 'number' ||
                      f.fieldType === 'decimal';
                    return (
                      <td
                        key={col.key}
                        className={`py-2.5 px-3.5 max-w-[260px] truncate ${alignCls} ${
                          isNumeric ? 'font-mono tabular-nums text-slate-900' : 'text-slate-800'
                        }`}
                        title={formatCustomFieldDisplay(f, rec, false)}
                      >
                        {formatCustomFieldDisplay(f, rec, false)}
                      </td>
                    );
                  })}
                  <td className="py-2 px-3.5 whitespace-nowrap text-right sticky right-0 bg-white border-l border-slate-100">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setDetailRecord(rec)}
                        title="View details"
                        className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      {permissions.canPrint && (
                        <button
                          type="button"
                          onClick={() => setPrintRecord(rec)}
                          title="Print / Download PDF"
                          className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {permissions.canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(rec)}
                          title="Edit record"
                          className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {permissions.canEdit && (
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(rec)}
                          title={rec.status === 'archived' ? 'Restore record' : 'Archive record'}
                          className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                        >
                          {rec.status === 'archived' ? (
                            <ArchiveRestore className="w-3.5 h-3.5" />
                          ) : (
                            <Archive className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      {permissions.canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(rec)}
                          title="Delete permanently"
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Record Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  {editingRecord
                    ? `Edit ${moduleDef.name} (${editingRecord.recordNumber})`
                    : `New ${moduleDef.name}`}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {editingRecord
                    ? 'Update record fields; linked modules and historical values remain safely preserved.'
                    : `Auto-number preview: ${formatCustomRecordNumber(
                        moduleDef.numberPrefix,
                        moduleDef.nextNumber
                      )}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1.5 text-slate-500 hover:bg-slate-200/60 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRecord} className="flex-1 overflow-y-auto p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
                  {formError}
                </div>
              )}

              {autoFillInfo && (
                <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50 text-xs text-blue-900 flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                  <span>{autoFillInfo}</span>
                </div>
              )}

              {!editingRecord && (
                <div className="grid grid-cols-12 gap-3 pb-3 border-b border-slate-100">
                  <div className="col-span-12 sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Record Number (Optional Override)
                    </label>
                    <input
                      type="text"
                      value={manualRecordNo}
                      onChange={(e) => setManualRecordNo(e.target.value)}
                      placeholder={`Auto (${formatCustomRecordNumber(
                        moduleDef.numberPrefix,
                        moduleDef.nextNumber
                      )})`}
                      className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
              )}

              {activeEntryFields.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No active entry fields configured for this module yet.
                </div>
              ) : (
                <div className="grid grid-cols-12 gap-4">
                  {activeEntryFields.map((field) => {
                    const spanCls = FORM_COL_SPAN_CLASS[field.colSpan] || 'col-span-12 sm:col-span-6';
                    const val = formData[field.fieldKey];

                    return (
                      <div key={field.fieldKey} className={spanCls}>
                        {field.fieldType !== 'checkbox' && (
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            {field.label}
                            {field.required && <span className="text-red-600 ml-0.5">*</span>}
                          </label>
                        )}

                        {field.fieldType === 'textarea' ? (
                          <textarea
                            rows={3}
                            required={field.required}
                            value={String(val ?? '')}
                            onChange={(e) => handleFieldValueChange(field, e.target.value)}
                            placeholder={field.placeholder || ''}
                            className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        ) : field.fieldType === 'select' ? (
                          <select
                            required={field.required}
                            value={String(val ?? '')}
                            onChange={(e) => handleFieldValueChange(field, e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                          >
                            <option value="">Select {field.label}...</option>
                            {(field.options || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.fieldType === 'checkbox' ? (
                          <label className="flex items-center gap-2.5 pt-5 text-xs font-medium text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) => handleFieldValueChange(field, e.target.checked)}
                              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                            />
                            <span>{field.label}</span>
                          </label>
                        ) : field.fieldType === 'lookup' ? (
                          <SearchableSelect
                            options={(lookupOptionsMap[getLookupCacheKey(field)] || []).map((o) => ({
                              value: o.value,
                              label: o.label,
                              subLabel: o.subLabel,
                            }))}
                            value={String(val ?? '')}
                            onChange={(nextVal) => handleFieldValueChange(field, nextVal)}
                            required={field.required}
                            allowEmpty={!field.required}
                            placeholder={field.placeholder || `Search ${field.label}...`}
                          />
                        ) : (
                          <input
                            type={
                              field.fieldType === 'date'
                                ? 'date'
                                : field.fieldType === 'datetime'
                                ? 'datetime-local'
                                : field.fieldType === 'number' ||
                                  field.fieldType === 'decimal' ||
                                  field.fieldType === 'currency'
                                ? 'number'
                                : 'text'
                            }
                            step={
                              field.fieldType === 'number'
                                ? '1'
                                : field.fieldType === 'decimal'
                                ? '0.001'
                                : field.fieldType === 'currency'
                                ? '0.01'
                                : undefined
                            }
                            required={field.required}
                            value={String(val ?? '')}
                            onChange={(e) => handleFieldValueChange(field, e.target.value)}
                            placeholder={field.placeholder || ''}
                            className={`w-full px-3 py-2 text-xs rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                              field.fieldType === 'number' ||
                              field.fieldType === 'decimal' ||
                              field.fieldType === 'currency'
                                ? 'font-mono tabular-nums'
                                : ''
                            }`}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {archivedHistoricalEntries.length > 0 && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Preserved Historical Fields (Archived from Form)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    {archivedHistoricalEntries.map(({ field, display }) => (
                      <div key={field.fieldKey}>
                        <div className="text-[10px] text-slate-500">{field.label}</div>
                        <div className="font-medium text-slate-800">{display}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving
                    ? 'Saving...'
                    : editingRecord
                    ? `Save Changes`
                    : `Create ${moduleDef.name}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail View Modal */}
      {detailRecord && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 no-print"
          onClick={() => setDetailRecord(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <FileText className="w-4 h-4 text-blue-700" />
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900 font-mono">
                    {detailRecord.recordNumber}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {moduleDef.name} ·{' '}
                    {detailRecord.status === 'archived' ? 'Archived' : 'Active'} · Created{' '}
                    {new Date(detailRecord.createdAt).toLocaleString('en-IN')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {permissions.canPrint && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailRecord;
                      setDetailRecord(null);
                      setPrintRecord(target);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print / PDF</span>
                  </button>
                )}
                {permissions.canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailRecord;
                      setDetailRecord(null);
                      openEditModal(target);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailRecord(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-200/60 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-12 gap-3">
                {activeFields.map((f) => {
                  const spanCls = FORM_COL_SPAN_CLASS[f.colSpan] || 'col-span-12 sm:col-span-6';
                  const resolvedSub =
                    f.fieldType === 'lookup'
                      ? detailRecord.resolvedLookups?.[f.fieldKey]?.subLabel
                      : undefined;
                  return (
                    <div
                      key={f.fieldKey}
                      className={`${spanCls} p-3 rounded-lg border border-slate-200 bg-slate-50/50`}
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {f.label}
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-900 break-words tabular-nums">
                        {formatCustomFieldDisplay(f, detailRecord, false)}
                      </div>
                      {resolvedSub && (
                        <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                          {resolvedSub}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {detailHistoricalEntries.length > 0 && (
                <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Archived Fields (Historical Data)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    {detailHistoricalEntries.map(({ field, display }) => (
                      <div key={field.fieldKey}>
                        <div className="text-[10px] text-slate-500">{field.label}</div>
                        <div className="font-medium text-slate-800">{display}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Print / PDF Preview Modal */}
      {printRecord && printLayoutConfig && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-100 rounded-xl max-w-4xl w-full max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-3 no-print">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {moduleDef.name} Print &amp; PDF Preview ({printRecord.recordNumber})
                </h3>
                <p className="text-[11px] text-slate-500">
                  All linked fields resolve to human-readable business names.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const company = erp?.activeCompany;
                    downloadDynamicModulePdf({
                      companyName: company?.name || 'VahanLedger Transport',
                      companyAddress: [
                        company?.address,
                        company?.city,
                        company?.state,
                        company?.pincode,
                      ]
                        .filter(Boolean)
                        .join(', '),
                      companyGstin: company?.gstin,
                      companyPhone: company?.phone,
                      refBadge: printRecord.recordNumber,
                      values: buildPrintValues(printRecord),
                      printConfig: printLayoutConfig,
                      fileName: `${moduleDef.moduleKey}_${printRecord.recordNumber.replace(
                        /[^a-zA-Z0-9_-]/g,
                        '_'
                      )}.pdf`,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintRecord(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto">
              <DynamicPrintDocument
                printConfig={printLayoutConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                values={buildPrintValues(printRecord)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.recordNumber || 'Record'}?`}
        description="This permanently deletes the record from PostgreSQL. If other custom modules link to this record, deletion will be blocked to protect data integrity (you can archive it instead)."
        confirmLabel="Delete Permanently"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
}
