import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Printer, Trash2, X } from 'lucide-react';
import {
  apiRequest,
  CsvColumnDef,
  exportStructuredCsv,
  formatCustomFieldCellValue,
  formatINR,
  getCustomFieldCsvValue,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { ConfirmModal } from './ConfirmModal';
import { AiOcrButton, AiOcrScannerModal, OcrExtractedRecord } from './AiOcrScannerModal';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import { getCompanyBranding } from '../lib/branding';
import { ListColumnCustomizer } from './ListColumnCustomizer';
import { SuggestFilterInput } from './SuggestFilterInput';

export interface SupplierRow {
  id: number;
  supplierName: string;
  supplierType: 'fuel_pump' | 'workshop' | 'tyre_vendor' | 'spare_parts' | 'market_vehicle_owner' | 'other';
  gstin: string | null;
  address: string | null;
  contactPerson: string | null;
  mobile: string;
  email: string | null;
  paymentTermsDays: number;
  openingBalance: string;
  balanceType: 'cr' | 'dr';
  status: 'active' | 'inactive';
  customFields?: Record<string, unknown> | null;
}

const emptySupplier = {
  supplierName: '',
  supplierType: 'fuel_pump' as SupplierRow['supplierType'],
  gstin: '',
  address: '',
  contactPerson: '',
  mobile: '',
  email: '',
  paymentTermsDays: 15,
  openingBalance: '0',
  balanceType: 'cr' as 'cr' | 'dr',
  status: 'active' as 'active' | 'inactive',
};

export function SuppliersMasterView({
  targetId,
  targetIdentifier,
  onTargetHandled,
}: {
  targetId?: number;
  targetIdentifier?: string;
  onTargetHandled?: () => void;
} = {}) {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const supplierTemplate = getModuleConfig('supplier_master');
  const visibleSupplierCols = useMemo(
    () => getListColumns('supplier_master').filter((c) => c.visible),
    [getListColumns]
  );
  const branding = useMemo(
    () => (erp?.activeCompany.id ? getCompanyBranding(erp.activeCompany.id) : {}),
    [erp?.activeCompany.id]
  );

  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptySupplier);
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SupplierRow | null>(null);
  const [printTarget, setPrintTarget] = useState<SupplierRow | null>(null);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrBanner, setOcrBanner] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiRequest<SupplierRow[]>('/api/masters/suppliers');
      setRows(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load suppliers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (typeFilter !== 'all' && r.supplierType !== typeFilter) return false;
      if (!q) return true;
      return (
        r.supplierName.toLowerCase().includes(q) ||
        (r.gstin || '').toLowerCase().includes(q) ||
        r.mobile.includes(q)
      );
    });
  }, [rows, search, typeFilter]);

  const [condBlockErrors, setCondBlockErrors] = useState<string[]>([]);

  const openCreate = () => {
    setEditingId(null);
    setError(null);
    setOcrBanner(null);
    setCondBlockErrors([]);
    setCustomFields({});
    setForm(emptySupplier);
    setDrawerOpen(true);
  };

  const supplierSuggestions = useMemo(
    () =>
      rows.map((s) => ({
        value: s.supplierName,
        label: s.supplierName,
        subLabel: [s.supplierType.replace(/_/g, ' '), s.gstin || s.mobile].filter(Boolean).join(' · '),
      })),
    [rows]
  );

  const openEdit = useCallback((r: SupplierRow) => {
    setEditingId(r.id);
    setError(null);
    setOcrBanner(null);
    setCondBlockErrors([]);
    setCustomFields(r.customFields && typeof r.customFields === 'object' ? r.customFields : {});
    setForm({
      supplierName: r.supplierName,
      supplierType: r.supplierType,
      gstin: r.gstin || '',
      address: r.address || '',
      contactPerson: r.contactPerson || '',
      mobile: r.mobile,
      email: r.email || '',
      paymentTermsDays: r.paymentTermsDays,
      openingBalance: r.openingBalance,
      balanceType: r.balanceType,
      status: r.status,
    });
    setDrawerOpen(true);
  }, []);

  useEffect(() => {
    if ((targetId || targetIdentifier) && rows.length > 0) {
      const match = rows.find(
        (r) =>
          (targetId && r.id === targetId) ||
          (targetIdentifier &&
            (r.supplierName.toLowerCase() === targetIdentifier.toLowerCase() ||
              (r.gstin && r.gstin.toUpperCase() === targetIdentifier.toUpperCase())))
      );
      if (match) {
        openEdit(match);
        onTargetHandled?.();
      }
    }
  }, [targetId, targetIdentifier, rows, openEdit, onTargetHandled]);

  const applyOcrSupplier = (rec: OcrExtractedRecord) => {
    const f = rec.fields || {};
    const validTypes = ['fuel_pump', 'workshop', 'tyre_vendor', 'spare_parts', 'market_vehicle_owner', 'other'];
    setForm((prev) => ({
      ...prev,
      supplierName: f.supplierName ? String(f.supplierName) : prev.supplierName,
      supplierType: validTypes.includes(String(f.supplierType))
        ? (f.supplierType as SupplierRow['supplierType'])
        : prev.supplierType,
      gstin: f.gstin ? String(f.gstin).toUpperCase() : prev.gstin,
      address: f.address ? String(f.address) : prev.address,
      contactPerson: f.contactPerson ? String(f.contactPerson) : prev.contactPerson,
      mobile: f.mobile ? String(f.mobile) : prev.mobile,
      email: f.email ? String(f.email) : prev.email,
      paymentTermsDays: f.paymentTermsDays ? Number(f.paymentTermsDays) || prev.paymentTermsDays : prev.paymentTermsDays,
    }));
    setOcrBanner(`AI OCR applied from ${rec.sourceFileName}. Review details and save.`);
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (condBlockErrors.length > 0) {
      setError(condBlockErrors[0]);
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const payload = { ...form, customFields };
      if (editingId) {
        await apiRequest(`/api/masters/suppliers/${editingId}`, { method: 'PUT', body: payload });
      } else {
        await apiRequest('/api/masters/suppliers', { method: 'POST', body: payload });
      }
      setDrawerOpen(false);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save supplier');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setSaving(true);
      await apiRequest(`/api/masters/suppliers/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not delete supplier');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleExportSuppliersCsv = () => {
    const csvCols: CsvColumnDef<SupplierRow>[] = [];
    for (const col of visibleSupplierCols) {
      switch (col.key) {
        case 'supplierName':
          csvCols.push(
            { label: 'Supplier Name', value: (s) => s.supplierName },
            { label: 'Address', value: (s) => s.address || '' }
          );
          break;
        case 'supplierType':
          csvCols.push({ label: col.label, value: (s) => s.supplierType.replace(/_/g, ' ') });
          break;
        case 'gstin':
          csvCols.push({ label: col.label, value: (s) => s.gstin || '' });
          break;
        case 'contact':
          csvCols.push(
            { label: 'Contact Person', value: (s) => s.contactPerson || '' },
            { label: 'Mobile', value: (s) => s.mobile },
            { label: 'Email', value: (s) => s.email || '' }
          );
          break;
        case 'openingBalance':
          csvCols.push(
            { label: 'Opening Balance (₹)', value: (s) => s.openingBalance },
            { label: 'Dr / Cr', value: (s) => s.balanceType.toUpperCase() }
          );
          break;
        case 'paymentTermsDays':
          csvCols.push({ label: col.label, value: (s) => s.paymentTermsDays });
          break;
        case 'status':
          csvCols.push({ label: col.label, value: (s) => s.status });
          break;
        default:
          if (col.isCustom || col.key.startsWith('cf_')) {
            csvCols.push({
              key: col.key,
              label: col.label,
              value: (s) => getCustomFieldCsvValue(s.customFields, col.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('supplier_master', filtered as any[], csvCols as any[]);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">Supplier & Fuel Pump Master</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Diesel bunks, tyre vendors, workshops, spare parts suppliers & attached vehicle owners
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <ListColumnCustomizer moduleKey="supplier_master" />
          <button
            type="button"
            onClick={handleExportSuppliersCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {hasPermission('masters.write') && (
            <>
              <AiOcrButton
                label="AI OCR Vendor / GST"
                onClick={() => {
                  if (!drawerOpen) {
                    setEditingId(null);
                    setForm(emptySupplier);
                  }
                  setOcrOpen(true);
                }}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Supplier</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && !drawerOpen && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">{error}</div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
        <SuggestFilterInput
          value={search}
          onChange={setSearch}
          suggestions={supplierSuggestions}
          placeholder="Type 2+ chars to search supplier name, GSTIN, or mobile..."
          className="flex-1 max-w-md"
        />
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
        >
          <option value="all">All Categories</option>
          <option value="fuel_pump">Fuel Pump / Diesel Bunk</option>
          <option value="workshop">Workshop / Repair</option>
          <option value="tyre_vendor">Tyre Vendor</option>
          <option value="spare_parts">Spare Parts</option>
          <option value="market_vehicle_owner">Market Vehicle Owner</option>
          <option value="other">Other Vendor</option>
        </select>
      </div>

      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                {visibleSupplierCols.map((col, idx) => (
                  <th
                    key={col.key}
                    className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                    }`}
                  >
                    {col.label}
                  </th>
                ))}
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={visibleSupplierCols.length + 1} className="py-8 text-center text-slate-400">
                    Loading suppliers...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleSupplierCols.length + 1} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No suppliers found.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const renderSupplierCell = (col: (typeof visibleSupplierCols)[number], idx: number) => {
                    const colKey = col.key;
                    const pad = idx === 0 ? 'px-4' : 'px-3';
                    switch (colKey) {
                      case 'supplierName':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">{s.supplierName}</div>
                            <div className="text-slate-500 dark:text-slate-400">{s.address || '-'}</div>
                          </td>
                        );
                      case 'supplierType':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} capitalize text-slate-700 dark:text-slate-300`}>
                            {s.supplierType.replace(/_/g, ' ')}
                          </td>
                        );
                      case 'gstin':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700 dark:text-slate-300`}>
                            {s.gstin || '-'}
                          </td>
                        );
                      case 'contact':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="text-slate-800 dark:text-slate-200">{s.contactPerson || '-'}</div>
                            <div className="font-mono text-slate-500 dark:text-slate-400">
                              {s.mobile} · {s.paymentTermsDays}d
                            </div>
                          </td>
                        );
                      case 'openingBalance':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-900 dark:text-slate-100`}>
                            {formatINR(s.openingBalance)} {s.balanceType.toUpperCase()}
                          </td>
                        );
                      case 'paymentTermsDays':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-700 dark:text-slate-300`}>
                            {s.paymentTermsDays} days
                          </td>
                        );
                      case 'status':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} capitalize font-medium text-slate-700 dark:text-slate-300`}>
                            {s.status}
                          </td>
                        );
                      default:
                        return (
                          <td
                            key={colKey}
                            className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300 ${
                              col.align === 'right'
                                ? 'text-right font-mono tabular-nums'
                                : col.align === 'center'
                                ? 'text-center'
                                : ''
                            }`}
                          >
                            {formatCustomFieldCellValue(
                              s.customFields?.[colKey],
                              undefined,
                              s.customFields?.[`${colKey}__label`]
                            )}
                          </td>
                        );
                    }
                  };
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                      {visibleSupplierCols.map((col, idx) => renderSupplierCell(col, idx))}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setPrintTarget(s)}
                        title={`Print ${s.supplierName} profile`}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-indigo-700 dark:hover:text-indigo-400 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {hasPermission('masters.write') && (
                        <button type="button" onClick={() => openEdit(s)} className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {hasPermission('masters.delete') && (
                        <button type="button" onClick={() => setDeleteTarget(s)} className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 dark:bg-slate-950/75">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {editingId ? 'Edit Supplier' : 'New Supplier / Fuel Pump'}
              </h2>
              <div className="flex items-center gap-2">
                <AiOcrButton compact label="AI OCR Bill" onClick={() => setOcrOpen(true)} />
                <button type="button" onClick={() => setDrawerOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {ocrBanner && (
              <div className="mt-4 p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/50 text-xs text-indigo-800 dark:text-indigo-200 flex items-center justify-between gap-2">
                <span>{ocrBanner}</span>
                <button type="button" onClick={() => setOcrBanner(null)} className="text-indigo-500 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-200 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {error && <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300">{error}</div>}
            <form onSubmit={handleSave} className="mt-5 space-y-4 flex-1 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_textarea]:dark:bg-slate-950 [&_textarea]:dark:border-slate-700 [&_textarea]:dark:text-slate-100 [&_label]:dark:text-slate-300">
              <DynamicFieldsGrid
                config={editingId ? supplierTemplate.editConfig : supplierTemplate.entryConfig}
                moduleKey="supplier_master"
                customFields={customFields}
                standardValues={form as unknown as Record<string, unknown>}
                onCustomFieldChange={(key, val) => setCustomFields((prev) => ({ ...prev, [key]: val }))}
                onStandardFieldChange={(key, val) =>
                  setForm((prev) => ({ ...prev, [key]: val }))
                }
                onBatchValuesChange={({ standardPatch, customPatch }) => {
                  if (standardPatch && Object.keys(standardPatch).length > 0) {
                    setForm((prev) => ({ ...prev, ...standardPatch }));
                  }
                  if (customPatch && Object.keys(customPatch).length > 0) {
                    setCustomFields((prev) => ({ ...prev, ...customPatch }));
                  }
                }}
                onValidationStateChange={({ blockErrors }) => setCondBlockErrors(blockErrors)}
                renderField={({ field, inputClassName, style }) => {
                  switch (field.key) {
                    case 'supplierName':
                      return (
                        <input
                          required={field.required}
                          value={form.supplierName}
                          onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    case 'supplierType':
                      return (
                        <select
                          value={form.supplierType}
                          onChange={(e) => setForm({ ...form, supplierType: e.target.value as any })}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="fuel_pump">Fuel Pump / Diesel Bunk</option>
                          <option value="workshop">Workshop / Repair</option>
                          <option value="tyre_vendor">Tyre Vendor</option>
                          <option value="spare_parts">Spare Parts</option>
                          <option value="market_vehicle_owner">Market Vehicle Owner</option>
                          <option value="other">Other</option>
                        </select>
                      );
                    case 'gstin':
                      return (
                        <input
                          value={form.gstin}
                          onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                          style={style}
                          className={`${inputClassName} font-mono uppercase`}
                        />
                      );
                    case 'contactPerson':
                      return (
                        <input
                          value={form.contactPerson}
                          onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    case 'mobile':
                      return (
                        <input
                          required={field.required}
                          value={form.mobile}
                          onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'email':
                      return (
                        <input
                          type="email"
                          value={form.email}
                          onChange={(e) => setForm({ ...form, email: e.target.value })}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    case 'paymentTermsDays':
                      return (
                        <input
                          type="number"
                          min={0}
                          value={form.paymentTermsDays}
                          onChange={(e) => setForm({ ...form, paymentTermsDays: Number(e.target.value) })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'openingBalance':
                      return (
                        <input
                          type="number"
                          step="0.01"
                          value={form.openingBalance}
                          onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'balanceType':
                      return (
                        <select
                          value={form.balanceType}
                          onChange={(e) => setForm({ ...form, balanceType: e.target.value as 'cr' | 'dr' })}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="cr">Cr (Payable)</option>
                          <option value="dr">Dr (Advance)</option>
                        </select>
                      );
                    case 'address':
                      return (
                        <textarea
                          rows={2}
                          value={form.address}
                          onChange={(e) => setForm({ ...form, address: e.target.value })}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    case 'status':
                      return (
                        <select
                          value={form.status}
                          onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'inactive' })}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                        </select>
                      );
                    default:
                      return null;
                  }
                }}
              />
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button type="button" onClick={() => setDrawerOpen(false)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer">
                  {saving ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setPrintTarget(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-3xl w-full my-auto shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 dark:bg-slate-950 text-white px-4 py-3 flex items-center justify-between border-b border-slate-800 no-print">
              <span className="font-semibold text-xs">
                Supplier Profile Print — {printTarget.supplierName}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadDynamicModulePdf({
                      companyName: erp?.activeCompany.name || 'Transport Company',
                      companyAddress: [erp?.activeCompany.address, erp?.activeCompany.city, erp?.activeCompany.state]
                        .filter(Boolean)
                        .join(', '),
                      companyGstin: erp?.activeCompany.gstin,
                      companyPhone: erp?.activeCompany.phone,
                      refBadge: printTarget.gstin || printTarget.mobile,
                      values: {
                        supplierName: printTarget.supplierName,
                        supplierType: printTarget.supplierType.replace(/_/g, ' '),
                        gstin: printTarget.gstin || '-',
                        mobile: printTarget.mobile,
                        address: printTarget.address || '-',
                      },
                      customFields: printTarget.customFields || {},
                      printConfig: supplierTemplate.printConfig,
                      fileName: `Supplier_${printTarget.supplierName.replace(/\s+/g, '_')}.pdf`,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintTarget(null)}
                  className="p-1 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-5 bg-slate-100 dark:bg-slate-950 print:p-0 print:bg-white">
              <DynamicPrintDocument
                printConfig={supplierTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                values={{
                  supplierName: printTarget.supplierName,
                  supplierType: printTarget.supplierType.replace(/_/g, ' '),
                  gstin: printTarget.gstin || '-',
                  mobile: printTarget.mobile,
                  address: printTarget.address || '-',
                }}
                customFields={printTarget.customFields || {}}
              />
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete supplier "${deleteTarget?.supplierName}"?`}
        description="Suppliers linked to existing diesel slips cannot be deleted."
        busy={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <AiOcrScannerModal
        open={ocrOpen}
        module="supplier"
        title="AI OCR — Supplier, Fuel Pump & Vendor GST Scanner"
        subtitle="Upload fuel pump bill, workshop invoice, or vendor GST certificate to auto-fill Supplier Name, GSTIN, Address & Contact."
        onClose={() => setOcrOpen(false)}
        onApplyRecord={applyOcrSupplier}
      />
    </div>
  );
}
