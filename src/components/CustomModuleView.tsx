import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Calculator,
  Columns3,
  Download,
  Edit3,
  Eye,
  FileText,
  Info,
  Lock,
  Paperclip,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Upload,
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
import { downloadDynamicModulePdf, DynamicPdfChildTable } from '../lib/loading-pdf';
import {
  CustomChildTableColumn,
  CustomModuleAttachmentMeta,
  CustomModuleChildRowItem,
  CustomModuleChildTableDef,
  CustomModuleDef,
  CustomModuleFieldDef,
  CustomModuleListColumn,
  CustomModulePermissionSet,
  CustomModuleRecordRow,
  formatCustomRecordNumber,
  LookupOptionItem,
} from '../shared/dev-tools-types';
import { isCompanyOwnerRole } from '../shared/erp-types';
import {
  isVisualHelperFieldType,
  PrintFieldConfig,
  PrintLayoutConfig,
} from '../shared/form-config-types';
import {
  evaluateVisibilityRules,
  recomputeAllChildTables,
  recomputeParentFormulas,
  recomputeRowFormulas,
} from '../shared/formula-engine';
import { ConfirmModal } from './ConfirmModal';
import { DynamicPrintChildTable, DynamicPrintDocument } from './DynamicPrintDocument';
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

const ALLOWED_ATTACHMENT_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

function normalizePrintColSpan(span: number): 3 | 4 | 6 | 8 | 12 {
  if (span === 3 || span === 4 || span === 6 || span === 8 || span === 12) return span;
  return 6;
}

function getLookupCacheKey(targetSource?: string, displayField?: string): string {
  return `${targetSource || ''}::${displayField || ''}`;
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

function getTodayDateString(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function getTodayDatetimeLocalString(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function formatFileSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatFormulaValue(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '-';
  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
  const n = Number(raw);
  if (typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(n))) {
    return n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
  }
  return String(raw);
}

function formatChildCellDisplay(
  col: CustomChildTableColumn,
  raw: unknown,
  lookupOptionsMap: Record<string, LookupOptionItem[]>
): string {
  if (raw === null || raw === undefined || raw === '') return '-';
  if (col.colType === 'lookup' && col.lookupConfig?.targetSource) {
    const cacheKey = getLookupCacheKey(col.lookupConfig.targetSource, col.lookupConfig.displayField);
    const opts = lookupOptionsMap[cacheKey] || [];
    const found = opts.find((o) => o.value === String(raw));
    return found ? found.label : String(raw);
  }
  if (col.colType === 'currency') {
    const n = Number(raw);
    return Number.isFinite(n) ? formatINRDecimals(n) : String(raw);
  }
  if (col.colType === 'decimal') {
    const n = Number(raw);
    return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 3 }) : String(raw);
  }
  if (col.colType === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : String(raw);
  }
  if (col.colType === 'formula') {
    return formatFormulaValue(raw);
  }
  return formatCustomFieldCellValue(raw);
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

  if (field.fieldType === 'attachment') {
    const meta = record.attachments?.[field.fieldKey];
    if (meta?.fileName) return meta.fileName;
    const raw = record.data?.[field.fieldKey];
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      return 'Attached File';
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
    case 'percentage': {
      const n = Number(raw);
      return Number.isFinite(n) ? `${n}%` : String(raw);
    }
    case 'formula':
      return formatFormulaValue(raw);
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

function buildBlankChildRowData(table: CustomModuleChildTableDef): Record<string, unknown> {
  const rowData: Record<string, unknown> = {};
  for (const col of table.columns || []) {
    if (col.colType === 'formula') {
      rowData[col.colKey] = 0;
    } else if (col.defaultValue !== null && col.defaultValue !== undefined && col.defaultValue !== '') {
      if (col.colType === 'date' && col.defaultValue.toLowerCase() === 'today') {
        rowData[col.colKey] = getTodayDateString();
      } else {
        rowData[col.colKey] = col.defaultValue;
      }
    } else {
      rowData[col.colKey] = '';
    }
  }
  return recomputeRowFormulas(table.columns || [], rowData);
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
      bold:
        f.required ||
        f.fieldType === 'currency' ||
        f.fieldType === 'lookup' ||
        f.fieldType === 'formula',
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
  const [childRows, setChildRows] = useState<Record<string, CustomModuleChildRowItem[]>>({});
  const [attachmentMetaMap, setAttachmentMetaMap] = useState<
    Record<string, CustomModuleAttachmentMeta>
  >({});
  const [uploadingFieldKey, setUploadingFieldKey] = useState<string | null>(null);
  const [autoFillInfo, setAutoFillInfo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Attachment Preview Modal state
  const [previewAttachment, setPreviewAttachment] = useState<{
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    dataUrl: string;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<number | null>(null);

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
    setPreviewAttachment(null);
    setLookupOptionsMap({});
    void fetchRecords();
  }, [moduleKey, erp?.activeCompany.id, fetchRecords]);

  // Collect all unique lookup specs across parent fields AND active child table columns
  const allLookupSpecs = useMemo(() => {
    const map = new Map<string, { source: string; displayField: string }>();
    for (const f of moduleDef?.fields || []) {
      if (f.status === 'active' && f.fieldType === 'lookup' && f.lookupConfig?.targetSource) {
        const key = getLookupCacheKey(f.lookupConfig.targetSource, f.lookupConfig.displayField);
        if (!map.has(key)) {
          map.set(key, {
            source: f.lookupConfig.targetSource,
            displayField: f.lookupConfig.displayField || '',
          });
        }
      }
    }
    for (const tbl of moduleDef?.childTables || []) {
      if (tbl.status !== 'active') continue;
      for (const col of tbl.columns || []) {
        if (col.colType === 'lookup' && col.lookupConfig?.targetSource) {
          const key = getLookupCacheKey(
            col.lookupConfig.targetSource,
            col.lookupConfig.displayField
          );
          if (!map.has(key)) {
            map.set(key, {
              source: col.lookupConfig.targetSource,
              displayField: col.lookupConfig.displayField || '',
            });
          }
        }
      }
    }
    return map;
  }, [moduleDef]);

  const loadAllLookupOptions = useCallback(async () => {
    if (allLookupSpecs.size === 0) return;

    const entries = await Promise.all(
      Array.from(allLookupSpecs.entries()).map(async ([cacheKey, spec]) => {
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
  }, [moduleKey, allLookupSpecs]);

  useEffect(() => {
    if (allLookupSpecs.size > 0) {
      void loadAllLookupOptions();
    }
  }, [allLookupSpecs, loadAllLookupOptions]);

  const permissions: CustomModulePermissionSet = moduleDef?.permissions || {
    canView: true,
    canCreate: isOwner,
    canEdit: isOwner,
    canDelete: isOwner,
    canPrint: isOwner,
    canExport: isOwner,
    canUploadAttachments: isOwner,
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

  const activeChildTables = useMemo(
    () =>
      [...(moduleDef?.childTables || [])]
        .filter((t) => t.status === 'active')
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    [moduleDef]
  );

  const activeEntryChildTables = useMemo(
    () => activeChildTables.filter((t) => t.showInEntry),
    [activeChildTables]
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

  const visibleEntryFields = useMemo(
    () => activeEntryFields.filter((f) => evaluateVisibilityRules(f.visibilityRules, formData)),
    [activeEntryFields, formData]
  );

  const openCreateModal = () => {
    if (!moduleDef || !permissions.canCreate) return;
    const defaults: Record<string, unknown> = {};
    for (const f of activeFields) {
      if (isVisualHelperFieldType(f.fieldType)) continue;
      if (f.fieldType === 'formula') {
        defaults[f.fieldKey] = 0;
      } else if (f.fieldType === 'autonumber') {
        defaults[f.fieldKey] = '';
      } else if (f.fieldType === 'checkbox') {
        defaults[f.fieldKey] = f.defaultValue === 'true';
      } else if (f.fieldType === 'multiselect') {
        defaults[f.fieldKey] = f.defaultValue
          ? String(f.defaultValue).split(',').map((s) => s.trim()).filter(Boolean)
          : [];
      } else if (f.defaultValue !== null && f.defaultValue !== undefined && f.defaultValue !== '') {
        if (f.fieldType === 'date' && f.defaultValue.toLowerCase() === 'today') {
          defaults[f.fieldKey] = getTodayDateString();
        } else if (f.fieldType === 'datetime' && f.defaultValue.toLowerCase() === 'today') {
          defaults[f.fieldKey] = getTodayDatetimeLocalString();
        } else {
          defaults[f.fieldKey] = f.defaultValue;
        }
      } else {
        defaults[f.fieldKey] = '';
      }
    }

    const seededChild: Record<string, CustomModuleChildRowItem[]> = {};
    for (const tbl of activeChildTables) {
      const count = tbl.showInEntry ? Math.max(0, tbl.minRows) : 0;
      const rows: CustomModuleChildRowItem[] = [];
      for (let i = 0; i < count; i++) {
        rows.push({
          rowOrder: i + 1,
          data: buildBlankChildRowData(tbl),
        });
      }
      seededChild[tbl.tableKey] = rows;
    }

    const computedChild = recomputeAllChildTables(activeChildTables, seededChild);
    const computedParent = recomputeParentFormulas(
      activeFields,
      defaults,
      activeChildTables,
      computedChild
    );

    setEditingRecord(null);
    setManualRecordNo('');
    setFormData(computedParent);
    setChildRows(computedChild);
    setAttachmentMetaMap({});
    setAutoFillInfo(null);
    setFormError(null);
    setFormOpen(true);
    if (allLookupSpecs.size > 0) {
      void loadAllLookupOptions();
    }
  };

  const openEditModal = (rec: CustomModuleRecordRow) => {
    if (!moduleDef || !permissions.canEdit) return;
    const initial: Record<string, unknown> = {};
    for (const f of activeFields) {
      if (isVisualHelperFieldType(f.fieldType)) continue;
      const val = rec.data?.[f.fieldKey];
      if (f.fieldType === 'checkbox') {
        initial[f.fieldKey] = val === true || val === 'true' || val === 1 || val === '1';
      } else if (f.fieldType === 'multiselect') {
        initial[f.fieldKey] = Array.isArray(val)
          ? val
          : typeof val === 'string' && val.trim()
          ? val.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
      } else if (f.fieldType === 'datetime') {
        initial[f.fieldKey] = toDatetimeLocalInput(val);
      } else if (f.fieldType === 'formula') {
        initial[f.fieldKey] = val ?? 0;
      } else {
        initial[f.fieldKey] = val ?? '';
      }
    }

    const seededChild: Record<string, CustomModuleChildRowItem[]> = {};
    for (const tbl of activeChildTables) {
      const existing: CustomModuleChildRowItem[] = [...(rec.childRows?.[tbl.tableKey] || [])].map(
        (r, idx) => ({
          id: r.id,
          rowOrder: idx + 1,
          data: { ...(r.data || {}) },
        })
      );
      if (tbl.showInEntry) {
        while (existing.length < tbl.minRows) {
          existing.push({
            rowOrder: existing.length + 1,
            data: buildBlankChildRowData(tbl),
          });
        }
      }
      seededChild[tbl.tableKey] = existing;
    }

    const computedChild = recomputeAllChildTables(activeChildTables, seededChild);
    const computedParent = recomputeParentFormulas(
      activeFields,
      initial,
      activeChildTables,
      computedChild
    );

    setEditingRecord(rec);
    setManualRecordNo(rec.recordNumber);
    setFormData(computedParent);
    setChildRows(computedChild);
    setAttachmentMetaMap({ ...(rec.attachments || {}) });
    setAutoFillInfo(null);
    setFormError(null);
    setFormOpen(true);
    if (allLookupSpecs.size > 0) {
      void loadAllLookupOptions();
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
        const cacheKey = getLookupCacheKey(
          field.lookupConfig.targetSource,
          field.lookupConfig.displayField
        );
        const opts = lookupOptionsMap[cacheKey] || [];
        const selectedOpt = opts.find((o) => o.value === String(nextValue));
        if (selectedOpt) {
          const filledLabels: string[] = [];
          for (const rule of field.lookupConfig.autoFillRules) {
            const targetField = fieldsByKey.get(rule.targetFieldKey);
            if (!targetField || targetField.status !== 'active' || targetField.fieldType === 'formula') {
              continue;
            }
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

      return recomputeParentFormulas(activeFields, next, activeChildTables, childRows);
    });
  };

  const handleChildCellChange = (
    table: CustomModuleChildTableDef,
    rowIdx: number,
    col: CustomChildTableColumn,
    nextVal: unknown
  ) => {
    setChildRows((prev) => {
      const rows = [...(prev[table.tableKey] || [])];
      const targetRow = rows[rowIdx];
      if (!targetRow) return prev;
      const updatedRawData = { ...targetRow.data, [col.colKey]: nextVal };
      rows[rowIdx] = {
        ...targetRow,
        data: recomputeRowFormulas(table.columns || [], updatedRawData),
      };
      const nextChild = { ...prev, [table.tableKey]: rows };
      setFormData((prevForm) =>
        recomputeParentFormulas(activeFields, prevForm, activeChildTables, nextChild)
      );
      return nextChild;
    });
  };

  const handleAddChildRow = (table: CustomModuleChildTableDef) => {
    setChildRows((prev) => {
      const current = prev[table.tableKey] || [];
      if (current.length >= table.maxRows) return prev;
      const nextRows = [
        ...current,
        {
          rowOrder: current.length + 1,
          data: buildBlankChildRowData(table),
        },
      ];
      const nextChild = { ...prev, [table.tableKey]: nextRows };
      setFormData((prevForm) =>
        recomputeParentFormulas(activeFields, prevForm, activeChildTables, nextChild)
      );
      return nextChild;
    });
  };

  const handleRemoveChildRow = (table: CustomModuleChildTableDef, rowIdx: number) => {
    setChildRows((prev) => {
      const current = prev[table.tableKey] || [];
      if (current.length <= table.minRows) return prev;
      const nextRows = current
        .filter((_, idx) => idx !== rowIdx)
        .map((r, idx) => ({ ...r, rowOrder: idx + 1 }));
      const nextChild = { ...prev, [table.tableKey]: nextRows };
      setFormData((prevForm) =>
        recomputeParentFormulas(activeFields, prevForm, activeChildTables, nextChild)
      );
      return nextChild;
    });
  };

  const handleUploadAttachment = async (field: CustomModuleFieldDef, file: File) => {
    if (!permissions.canUploadAttachments) {
      setFormError('You do not have permission to upload attachments.');
      return;
    }
    if (!ALLOWED_ATTACHMENT_MIME.has(file.type)) {
      setFormError('Only PNG, JPEG, WebP images and PDF files up to 4 MB are permitted.');
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setFormError(`"${file.name}" exceeds the 4 MB upload limit.`);
      return;
    }

    setFormError(null);
    setUploadingFieldKey(field.fieldKey);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected file'));
        reader.readAsDataURL(file);
      });

      const uploaded = await apiRequest<CustomModuleAttachmentMeta>(
        `/api/custom-modules/${encodeURIComponent(moduleKey)}/attachments`,
        {
          method: 'POST',
          body: {
            fieldKey: field.fieldKey,
            recordId: editingRecord?.id ?? null,
            fileName: file.name,
            mimeType: file.type,
            dataBase64: dataUrl,
          },
        }
      );

      setAttachmentMetaMap((prev) => ({
        ...prev,
        [field.fieldKey]: uploaded,
      }));
      handleFieldValueChange(field, String(uploaded.id));
    } catch (err: any) {
      setFormError(err?.message || 'Failed to upload attachment.');
    } finally {
      setUploadingFieldKey(null);
    }
  };

  const handleRemoveAttachment = async (field: CustomModuleFieldDef) => {
    if (!permissions.canUploadAttachments) return;
    const rawVal = formData[field.fieldKey];
    const attId = Number(rawVal);

    if (!editingRecord && Number.isInteger(attId) && attId > 0) {
      try {
        await apiRequest(
          `/api/custom-modules/${encodeURIComponent(moduleKey)}/attachments/${attId}`,
          { method: 'DELETE' }
        );
      } catch {
        // Ignore cleanup failure for unlinked draft attachment
      }
    }

    setAttachmentMetaMap((prev) => {
      const copy = { ...prev };
      delete copy[field.fieldKey];
      return copy;
    });
    handleFieldValueChange(field, '');
  };

  const handleOpenAttachmentPreview = async (attId: number) => {
    if (!Number.isInteger(attId) || attId <= 0) return;
    try {
      setLoadingPreviewId(attId);
      setErrorMsg(null);
      const data = await apiRequest<{
        id: number;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
        dataUrl: string;
      }>(`/api/custom-modules/${encodeURIComponent(moduleKey)}/attachments/${attId}`);
      setPreviewAttachment(data);
    } catch (err: any) {
      const msg = err?.message || 'Failed to load attachment preview.';
      if (formOpen) setFormError(msg);
      else setErrorMsg(msg);
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moduleDef) return;
    setFormError(null);

    // Client-side required check on active, conditionally-visible entry fields
    for (const f of activeEntryFields) {
      if (
        f.fieldType === 'formula' ||
        f.fieldType === 'autonumber' ||
        isVisualHelperFieldType(f.fieldType) ||
        !f.required
      ) {
        continue;
      }
      if (!evaluateVisibilityRules(f.visibilityRules, formData)) continue;
      const val = formData[f.fieldKey];
      if (f.fieldType === 'checkbox') {
        if (val !== true) {
          setFormError(`"${f.label}" must be checked.`);
          return;
        }
        continue;
      }
      if (f.fieldType === 'multiselect') {
        if (!Array.isArray(val) || val.length === 0) {
          setFormError(`"${f.label}" requires at least one selection.`);
          return;
        }
        continue;
      }
      if (val === null || val === undefined || String(val).trim() === '') {
        setFormError(`"${f.label}" is required.`);
        return;
      }
    }

    // Client-side validation for active entry child tables
    for (const tbl of activeEntryChildTables) {
      const rows = childRows[tbl.tableKey] || [];
      if (rows.length < tbl.minRows) {
        setFormError(`"${tbl.title}" requires at least ${tbl.minRows} row(s).`);
        return;
      }
      if (rows.length > tbl.maxRows) {
        setFormError(`"${tbl.title}" allows a maximum of ${tbl.maxRows} row(s).`);
        return;
      }
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const rData = rows[rIdx]?.data || {};
        for (const col of tbl.columns || []) {
          if (col.colType === 'formula' || !col.required) continue;
          const cellVal = rData[col.colKey];
          if (cellVal === null || cellVal === undefined || String(cellVal).trim() === '') {
            setFormError(`"${tbl.title}" Row #${rIdx + 1}: "${col.label}" is required.`);
            return;
          }
        }
      }
    }

    const normalizedChild = recomputeAllChildTables(activeChildTables, childRows);
    const normalizedParent = recomputeParentFormulas(
      activeFields,
      formData,
      activeChildTables,
      normalizedChild
    );

    try {
      setSaving(true);
      if (editingRecord) {
        await apiRequest(
          `/api/custom-modules/${encodeURIComponent(moduleKey)}/records/${editingRecord.id}`,
          {
            method: 'PUT',
            body: {
              data: normalizedParent,
              childRows: normalizedChild,
            },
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
              data: normalizedParent,
              childRows: normalizedChild,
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
      if (f && f.status === 'active' && f.showInCsv && !isVisualHelperFieldType(f.fieldType)) {
        csvFieldCols.push(f);
        seen.add(f.fieldKey);
      }
    }
    for (const f of activeFields) {
      if (f.showInCsv && !isVisualHelperFieldType(f.fieldType) && !seen.has(f.fieldKey)) {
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

  const printLayoutConfig = useMemo(() => {
    if (!moduleDef) return null;
    const fieldsForPrint = printRecord
      ? activeFields.filter(
          (f) =>
            f.showInPrint &&
            !isVisualHelperFieldType(f.fieldType) &&
            evaluateVisibilityRules(f.visibilityRules, printRecord.data || {})
        )
      : activeFields.filter((f) => f.showInPrint && !isVisualHelperFieldType(f.fieldType));
    return buildCustomPrintLayout(moduleDef, fieldsForPrint);
  }, [moduleDef, activeFields, printRecord]);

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

  const buildPrintChildTables = useCallback(
    (rec: CustomModuleRecordRow): DynamicPrintChildTable[] & DynamicPdfChildTable[] => {
      return activeChildTables
        .filter((tbl) => tbl.showInPrint && (tbl.columns || []).length > 0)
        .map((tbl) => {
          const rawRows = rec.childRows?.[tbl.tableKey] || [];
          const resolvedRows = rawRows.map((row) => {
            const mappedData: Record<string, unknown> = { ...(row.data || {}) };
            for (const col of tbl.columns || []) {
              if (col.colType === 'lookup' && col.lookupConfig?.targetSource) {
                mappedData[col.colKey] = formatChildCellDisplay(
                  col,
                  row.data?.[col.colKey],
                  lookupOptionsMap
                );
              }
            }
            return { data: mappedData };
          });
          return {
            title: tbl.title,
            columns: (tbl.columns || []).map((c) => ({
              colKey: c.colKey,
              label: c.label,
              colType: c.colType,
              align: c.align || (c.colType === 'currency' || c.colType === 'number' || c.colType === 'decimal' || c.colType === 'formula' ? 'right' : 'left'),
              sumInFooter: Boolean(c.sumInFooter),
            })),
            rows: resolvedRows,
          };
        });
    },
    [activeChildTables, lookupOptionsMap]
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

  const detailVisibleFields = useMemo(() => {
    if (!detailRecord) return [];
    return activeFields.filter(
      (f) =>
        !isVisualHelperFieldType(f.fieldType) &&
        evaluateVisibilityRules(f.visibilityRules, detailRecord.data || {})
    );
  }, [activeFields, detailRecord]);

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
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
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
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          )}
          {permissions.canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer whitespace-nowrap shrink-0"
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
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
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
                          {rec.approvalStatus === 'pending' && (
                            <span className="ml-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-sans font-semibold text-amber-800">
                              <Lock className="w-2.5 h-2.5" />
                              Pending Approval
                            </span>
                          )}
                          {rec.approvalStatus === 'approved' && (
                            <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-sans font-semibold text-emerald-700">
                              Approved
                            </span>
                          )}
                          {rec.approvalStatus === 'rejected' && (
                            <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-red-50 border border-red-200 text-[10px] font-sans font-semibold text-red-700">
                              Rejected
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
                      f.fieldType === 'decimal' ||
                      f.fieldType === 'formula';
                    const display = formatCustomFieldDisplay(f, rec, false);
                    const attMeta = f.fieldType === 'attachment' ? rec.attachments?.[f.fieldKey] : undefined;

                    return (
                      <td
                        key={col.key}
                        className={`py-2.5 px-3.5 max-w-[260px] truncate ${alignCls} ${
                          isNumeric ? 'font-mono tabular-nums text-slate-900' : 'text-slate-800'
                        }`}
                        title={display}
                      >
                        {attMeta ? (
                          <button
                            type="button"
                            onClick={() => handleOpenAttachmentPreview(attMeta.id)}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium cursor-pointer max-w-full truncate"
                          >
                            <Paperclip className="w-3 h-3 shrink-0" />
                            <span className="truncate">{attMeta.fileName}</span>
                          </button>
                        ) : (
                          display
                        )}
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
                      {rec.approvalStatus === 'pending' ? (
                        <span
                          title="Locked while awaiting decision in Approver Inbox"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-50 text-amber-800 text-[10px] font-semibold"
                        >
                          <Lock className="w-3 h-3" />
                          Locked
                        </span>
                      ) : (
                        <>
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
                        </>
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
          <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  {editingRecord
                    ? `Edit ${moduleDef.name} (${editingRecord.recordNumber})`
                    : `New ${moduleDef.name}`}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {editingRecord
                    ? 'Update record fields; formulas, line items, and historical values remain safely calculated.'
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

            <form onSubmit={handleSaveRecord} className="flex-1 overflow-y-auto p-5 space-y-5">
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

              {visibleEntryFields.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No active entry fields visible for the current state.
                </div>
              ) : (
                <div className="grid grid-cols-12 gap-4">
                  {visibleEntryFields.map((field) => {
                    const spanCls = FORM_COL_SPAN_CLASS[field.colSpan] || 'col-span-12 sm:col-span-6';
                    const val = formData[field.fieldKey];

                    if (field.fieldType === 'section_header') {
                      return (
                        <div key={field.fieldKey} className="col-span-12 pt-2 border-b border-slate-200 pb-1.5">
                          <div className="text-xs font-bold uppercase tracking-wider text-slate-800">
                            {field.label}
                          </div>
                          {(field.defaultValue || field.placeholder) && (
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {field.defaultValue || field.placeholder}
                            </p>
                          )}
                        </div>
                      );
                    }
                    if (field.fieldType === 'divider') {
                      return (
                        <div key={field.fieldKey} className="col-span-12 py-1">
                          <hr className="border-slate-200" />
                        </div>
                      );
                    }
                    if (field.fieldType === 'info_note') {
                      return (
                        <div
                          key={field.fieldKey}
                          className="col-span-12 p-3 rounded-lg border border-blue-200 bg-blue-50/70 text-xs text-blue-900 flex items-start gap-2"
                        >
                          <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                          <div>
                            <div className="font-semibold">{field.label}</div>
                            {(field.defaultValue || field.placeholder) && (
                              <div className="text-[11px] text-blue-800 mt-0.5">
                                {field.defaultValue || field.placeholder}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={field.fieldKey} className={spanCls}>
                        {field.fieldType !== 'checkbox' && (
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            {field.label}
                            {field.required && field.fieldType !== 'formula' && field.fieldType !== 'autonumber' && (
                              <span className="text-red-600 ml-0.5">*</span>
                            )}
                            {field.isUnique && (
                              <span className="ml-1.5 text-[10px] font-normal text-amber-700">
                                (Unique)
                              </span>
                            )}
                          </label>
                        )}

                        {field.fieldType === 'formula' ? (
                          <div className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 bg-slate-50 text-slate-900 font-mono font-bold tabular-nums flex items-center justify-between gap-2">
                            <span className="truncate">{formatFormulaValue(val)}</span>
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-sans font-medium text-indigo-700 shrink-0"
                              title={field.formulaExpression || ''}
                            >
                              <Calculator className="w-3 h-3" />
                              Auto
                            </span>
                          </div>
                        ) : field.fieldType === 'autonumber' ? (
                          <div className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 bg-slate-50 text-slate-700 font-mono font-semibold flex items-center justify-between gap-2">
                            <span className="truncate">
                              {val ? String(val) : 'Generated automatically on save'}
                            </span>
                            <span className="text-[10px] font-sans text-slate-500 shrink-0">
                              Auto-Number
                            </span>
                          </div>
                        ) : field.fieldType === 'attachment' ? (
                          <div className="space-y-1.5">
                            {val && String(val).trim() !== '' ? (
                              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border border-slate-200 bg-slate-50 text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                  <Paperclip className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                                  <span className="truncate font-medium text-slate-800">
                                    {attachmentMetaMap[field.fieldKey]?.fileName || 'Attached File'}
                                  </span>
                                  {attachmentMetaMap[field.fieldKey]?.sizeBytes ? (
                                    <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">
                                      ({formatFileSize(attachmentMetaMap[field.fieldKey].sizeBytes)})
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={loadingPreviewId === Number(val)}
                                    onClick={() => handleOpenAttachmentPreview(Number(val))}
                                    className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-blue-700 hover:bg-blue-50 cursor-pointer"
                                  >
                                    {loadingPreviewId === Number(val) ? 'Loading...' : 'View'}
                                  </button>
                                  {permissions.canUploadAttachments && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveAttachment(field)}
                                      className="p-1 text-slate-500 hover:text-red-700 rounded cursor-pointer"
                                      title="Remove file"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : permissions.canUploadAttachments ? (
                              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border border-dashed border-slate-300 bg-white hover:bg-slate-50 text-xs text-slate-600 cursor-pointer">
                                <span className="flex items-center gap-2 truncate">
                                  <Upload className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                  <span>
                                    {uploadingFieldKey === field.fieldKey
                                      ? 'Uploading file...'
                                      : 'Choose PNG, JPG, WebP or PDF (max 4 MB)'}
                                  </span>
                                </span>
                                <input
                                  type="file"
                                  accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf"
                                  disabled={uploadingFieldKey === field.fieldKey}
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) void handleUploadAttachment(field, file);
                                    e.currentTarget.value = '';
                                  }}
                                  className="hidden"
                                />
                              </label>
                            ) : (
                              <div className="px-3 py-2 rounded-md border border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                                Attachment upload disabled for your account.
                              </div>
                            )}
                          </div>
                        ) : field.fieldType === 'textarea' ? (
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
                        ) : field.fieldType === 'radio' ? (
                          <div className="flex flex-wrap gap-3 pt-1">
                            {(field.options || []).map((opt) => (
                              <label key={opt} className="inline-flex items-center gap-1.5 text-xs text-slate-800 cursor-pointer">
                                <input
                                  type="radio"
                                  name={`cm_${field.fieldKey}`}
                                  value={opt}
                                  checked={String(val ?? '') === opt}
                                  onChange={() => handleFieldValueChange(field, opt)}
                                  className="text-blue-700 focus:ring-blue-600"
                                />
                                <span>{opt}</span>
                              </label>
                            ))}
                          </div>
                        ) : field.fieldType === 'multiselect' ? (
                          <div className="flex flex-wrap gap-1.5 p-2 rounded-md border border-slate-300 bg-white">
                            {(field.options || []).map((opt) => {
                              const arr = Array.isArray(val) ? val.map(String) : [];
                              const checked = arr.includes(opt);
                              return (
                                <label
                                  key={opt}
                                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                                    checked
                                      ? 'border-blue-600 bg-blue-50 text-blue-900 font-medium'
                                      : 'border-slate-200 bg-slate-50 text-slate-700'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      const nextArr = e.target.checked
                                        ? [...arr, opt]
                                        : arr.filter((item) => item !== opt);
                                      handleFieldValueChange(field, nextArr);
                                    }}
                                    className="rounded border-slate-300 text-blue-700"
                                  />
                                  <span>{opt}</span>
                                </label>
                              );
                            })}
                          </div>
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
                            options={(
                              lookupOptionsMap[
                                getLookupCacheKey(
                                  field.lookupConfig?.targetSource,
                                  field.lookupConfig?.displayField
                                )
                              ] || []
                            ).map((o) => ({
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
                        ) : field.fieldType === 'percentage' ? (
                          <div className="relative">
                            <input
                              type="number"
                              step="0.01"
                              required={field.required}
                              value={String(val ?? '')}
                              onChange={(e) => handleFieldValueChange(field, e.target.value)}
                              placeholder={field.placeholder || '0'}
                              className="w-full pl-3 pr-7 py-2 text-xs font-mono tabular-nums rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-mono">
                              %
                            </span>
                          </div>
                        ) : (
                          <input
                            type={
                              field.fieldType === 'date'
                                ? 'date'
                                : field.fieldType === 'time'
                                ? 'time'
                                : field.fieldType === 'datetime'
                                ? 'datetime-local'
                                : field.fieldType === 'email'
                                ? 'email'
                                : field.fieldType === 'url'
                                ? 'url'
                                : field.fieldType === 'phone'
                                ? 'tel'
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

              {/* Repeatable Child Tables */}
              {activeEntryChildTables.map((tbl) => {
                const rows = childRows[tbl.tableKey] || [];
                const cols = tbl.columns || [];
                const hasFooterSum = cols.some((c) => c.sumInFooter);

                return (
                  <div
                    key={tbl.tableKey}
                    className="rounded-xl border border-slate-200 bg-slate-50/40 overflow-hidden"
                  >
                    <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {tbl.title}
                          <span className="ml-2 text-[10px] font-mono font-normal text-slate-500">
                            ({rows.length}/{tbl.maxRows} rows)
                          </span>
                        </div>
                        {tbl.description && (
                          <div className="text-[11px] text-slate-500">{tbl.description}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddChildRow(tbl)}
                        disabled={rows.length >= tbl.maxRows}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Row</span>
                      </button>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-white text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                            <th className="py-2 px-2.5 w-8 text-center">#</th>
                            {cols.map((col) => (
                              <th
                                key={col.colKey}
                                className={`py-2 px-2.5 whitespace-nowrap ${
                                  TEXT_ALIGN_CLASS[col.align || 'left'] || 'text-left'
                                }`}
                              >
                                {col.label}
                                {col.required && col.colType !== 'formula' && (
                                  <span className="text-red-600 ml-0.5">*</span>
                                )}
                              </th>
                            ))}
                            <th className="py-2 px-2.5 w-10 text-right" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {rows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={cols.length + 2}
                                className="py-4 text-center text-[11px] text-slate-400"
                              >
                                No line items added yet. Click &ldquo;Add Row&rdquo; above.
                              </td>
                            </tr>
                          ) : (
                            rows.map((row, rIdx) => (
                              <tr key={rIdx} className="align-top">
                                <td className="py-2 px-2.5 text-center font-mono text-[11px] text-slate-500 tabular-nums">
                                  {rIdx + 1}
                                </td>
                                {cols.map((col) => {
                                  const cVal = row.data?.[col.colKey];
                                  return (
                                    <td
                                      key={col.colKey}
                                      className="py-1.5 px-2 min-w-[120px]"
                                    >
                                      {col.colType === 'formula' ? (
                                        <div
                                          className={`px-2.5 py-1.5 rounded border border-slate-200 bg-slate-50 text-xs font-mono font-semibold text-slate-900 tabular-nums ${
                                            TEXT_ALIGN_CLASS[col.align || 'right'] || 'text-right'
                                          }`}
                                          title={col.formulaExpression || ''}
                                        >
                                          {formatFormulaValue(cVal)}
                                        </div>
                                      ) : col.colType === 'select' ? (
                                        <select
                                          required={Boolean(col.required)}
                                          value={String(cVal ?? '')}
                                          onChange={(e) =>
                                            handleChildCellChange(tbl, rIdx, col, e.target.value)
                                          }
                                          className="w-full px-2 py-1.5 text-xs rounded border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                                        >
                                          <option value="">Select...</option>
                                          {(col.options || []).map((opt) => (
                                            <option key={opt} value={opt}>
                                              {opt}
                                            </option>
                                          ))}
                                        </select>
                                      ) : col.colType === 'lookup' ? (
                                        <SearchableSelect
                                          options={(
                                            lookupOptionsMap[
                                              getLookupCacheKey(
                                                col.lookupConfig?.targetSource,
                                                col.lookupConfig?.displayField
                                              )
                                            ] || []
                                          ).map((o) => ({
                                            value: o.value,
                                            label: o.label,
                                            subLabel: o.subLabel,
                                          }))}
                                          value={String(cVal ?? '')}
                                          onChange={(nv) =>
                                            handleChildCellChange(tbl, rIdx, col, nv)
                                          }
                                          required={Boolean(col.required)}
                                          allowEmpty={!col.required}
                                          placeholder={col.placeholder || `Select ${col.label}...`}
                                        />
                                      ) : (
                                        <input
                                          type={
                                            col.colType === 'date'
                                              ? 'date'
                                              : col.colType === 'number' ||
                                                col.colType === 'decimal' ||
                                                col.colType === 'currency'
                                              ? 'number'
                                              : 'text'
                                          }
                                          step={
                                            col.colType === 'number'
                                              ? '1'
                                              : col.colType === 'decimal'
                                              ? '0.001'
                                              : col.colType === 'currency'
                                              ? '0.01'
                                              : undefined
                                          }
                                          required={Boolean(col.required)}
                                          value={String(cVal ?? '')}
                                          onChange={(e) =>
                                            handleChildCellChange(tbl, rIdx, col, e.target.value)
                                          }
                                          placeholder={col.placeholder || ''}
                                          className={`w-full px-2 py-1.5 text-xs rounded border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                                            col.colType === 'number' ||
                                            col.colType === 'decimal' ||
                                            col.colType === 'currency'
                                              ? 'font-mono tabular-nums text-right'
                                              : ''
                                          }`}
                                        />
                                      )}
                                    </td>
                                  );
                                })}
                                <td className="py-2 px-2 text-right">
                                  <button
                                    type="button"
                                    disabled={rows.length <= tbl.minRows}
                                    onClick={() => handleRemoveChildRow(tbl, rIdx)}
                                    title={
                                      rows.length <= tbl.minRows
                                        ? `Minimum ${tbl.minRows} row(s) required`
                                        : 'Remove row'
                                    }
                                    className="p-1 text-slate-400 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                        {hasFooterSum && rows.length > 0 && (
                          <tfoot>
                            <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                              <td className="py-2 px-2.5 text-[10px] uppercase text-slate-600 text-center">
                                Sum
                              </td>
                              {cols.map((col) => {
                                if (!col.sumInFooter) {
                                  return <td key={col.colKey} className="py-2 px-2.5" />;
                                }
                                const sum = rows.reduce((acc, r) => {
                                  const n = Number(r.data?.[col.colKey] ?? 0);
                                  return Number.isFinite(n) ? acc + n : acc;
                                }, 0);
                                return (
                                  <td
                                    key={col.colKey}
                                    className={`py-2 px-2.5 font-mono tabular-nums ${
                                      TEXT_ALIGN_CLASS[col.align || 'right'] || 'text-right'
                                    }`}
                                  >
                                    {col.colType === 'currency'
                                      ? formatINRDecimals(sum)
                                      : sum.toLocaleString('en-IN', { maximumFractionDigits: 3 })}
                                  </td>
                                );
                              })}
                              <td className="py-2 px-2.5" />
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                );
              })}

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
                    ? 'Save Changes'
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
            className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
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
                {detailVisibleFields.map((f) => {
                  const spanCls = FORM_COL_SPAN_CLASS[f.colSpan] || 'col-span-12 sm:col-span-6';
                  const resolvedSub =
                    f.fieldType === 'lookup'
                      ? detailRecord.resolvedLookups?.[f.fieldKey]?.subLabel
                      : undefined;
                  const attMeta =
                    f.fieldType === 'attachment' ? detailRecord.attachments?.[f.fieldKey] : undefined;
                  const rawAttId =
                    f.fieldType === 'attachment' ? Number(detailRecord.data?.[f.fieldKey]) : 0;

                  return (
                    <div
                      key={f.fieldKey}
                      className={`${spanCls} p-3 rounded-lg border border-slate-200 bg-slate-50/50`}
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {f.label}
                      </div>
                      {f.fieldType === 'attachment' && (attMeta || (Number.isInteger(rawAttId) && rawAttId > 0)) ? (
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                            <Paperclip className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                            <span className="truncate">{attMeta?.fileName || 'Attached File'}</span>
                          </div>
                          <button
                            type="button"
                            disabled={loadingPreviewId === (attMeta?.id || rawAttId)}
                            onClick={() => handleOpenAttachmentPreview(attMeta?.id || rawAttId)}
                            className="px-2 py-1 text-[11px] font-semibold rounded border border-slate-200 bg-white text-blue-700 hover:bg-blue-50 cursor-pointer shrink-0"
                          >
                            {loadingPreviewId === (attMeta?.id || rawAttId) ? 'Opening...' : 'Preview'}
                          </button>
                        </div>
                      ) : (
                        <div className="mt-1 text-xs font-semibold text-slate-900 break-words tabular-nums">
                          {formatCustomFieldDisplay(f, detailRecord, false)}
                        </div>
                      )}
                      {resolvedSub && (
                        <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                          {resolvedSub}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Read-only Child Tables in Detail View */}
              {activeChildTables.map((tbl) => {
                const rows = detailRecord.childRows?.[tbl.tableKey] || [];
                const cols = tbl.columns || [];
                if (!tbl.showInEntry && rows.length === 0) return null;
                if (cols.length === 0) return null;
                const hasFooterSum = cols.some((c) => c.sumInFooter);

                return (
                  <div
                    key={tbl.tableKey}
                    className="rounded-lg border border-slate-200 overflow-hidden"
                  >
                    <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 text-xs font-bold text-slate-900">
                      {tbl.title}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                            <th className="py-2 px-3 w-8">#</th>
                            {cols.map((col) => (
                              <th
                                key={col.colKey}
                                className={`py-2 px-3 whitespace-nowrap ${
                                  TEXT_ALIGN_CLASS[col.align || 'left'] || 'text-left'
                                }`}
                              >
                                {col.label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {rows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={cols.length + 1}
                                className="py-4 text-center text-slate-400"
                              >
                                No line items recorded.
                              </td>
                            </tr>
                          ) : (
                            rows.map((r, rIdx) => (
                              <tr key={rIdx}>
                                <td className="py-2 px-3 font-mono text-slate-500 tabular-nums">
                                  {rIdx + 1}
                                </td>
                                {cols.map((col) => (
                                  <td
                                    key={col.colKey}
                                    className={`py-2 px-3 tabular-nums text-slate-900 ${
                                      TEXT_ALIGN_CLASS[col.align || 'left'] || 'text-left'
                                    } ${
                                      col.colType === 'currency' ||
                                      col.colType === 'number' ||
                                      col.colType === 'decimal' ||
                                      col.colType === 'formula'
                                        ? 'font-mono'
                                        : ''
                                    }`}
                                  >
                                    {formatChildCellDisplay(col, r.data?.[col.colKey], lookupOptionsMap)}
                                  </td>
                                ))}
                              </tr>
                            ))
                          )}
                        </tbody>
                        {hasFooterSum && rows.length > 0 && (
                          <tfoot>
                            <tr className="bg-slate-50 border-t border-slate-300 font-bold text-slate-900">
                              <td className="py-2 px-3 text-[10px] uppercase text-slate-600">Total</td>
                              {cols.map((col) => {
                                if (!col.sumInFooter) {
                                  return <td key={col.colKey} className="py-2 px-3" />;
                                }
                                const sum = rows.reduce((acc, r) => {
                                  const n = Number(r.data?.[col.colKey] ?? 0);
                                  return Number.isFinite(n) ? acc + n : acc;
                                }, 0);
                                return (
                                  <td
                                    key={col.colKey}
                                    className={`py-2 px-3 font-mono tabular-nums ${
                                      TEXT_ALIGN_CLASS[col.align || 'right'] || 'text-right'
                                    }`}
                                  >
                                    {col.colType === 'currency'
                                      ? formatINRDecimals(sum)
                                      : sum.toLocaleString('en-IN', { maximumFractionDigits: 3 })}
                                  </td>
                                );
                              })}
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                );
              })}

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
                  All linked fields, calculated totals, and line-item tables are included cleanly.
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
                      childTables: buildPrintChildTables(printRecord),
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
                childTables={buildPrintChildTables(printRecord)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Attachment Preview Modal */}
      {previewAttachment && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/75 flex items-center justify-center p-4 no-print"
          onClick={() => setPreviewAttachment(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 truncate">
                  {previewAttachment.fileName}
                </div>
                <div className="text-[11px] text-slate-500">
                  {previewAttachment.mimeType} · {formatFileSize(previewAttachment.sizeBytes)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewAttachment.dataUrl}
                  download={previewAttachment.fileName}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewAttachment(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-200/60 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 flex-1 overflow-auto flex items-center justify-center">
              {previewAttachment.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewAttachment.dataUrl}
                  title={previewAttachment.fileName}
                  className="w-full h-[70vh] rounded border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={previewAttachment.dataUrl}
                  alt={previewAttachment.fileName}
                  className="max-h-[72vh] max-w-full object-contain rounded border border-slate-200 bg-white"
                />
              )}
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
