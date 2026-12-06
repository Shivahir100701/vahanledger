import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Trash2, X } from 'lucide-react';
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
import { REFERENCE_MASTER_TYPES, ReferenceMasterType } from '../shared/erp-types';
import { CustomerRow } from './CustomersMasterView';
import { SearchableSelect } from './SearchableSelect';
import { QuickAddMasterModal } from './QuickAddMasterModal';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { ListColumnCustomizer } from './ListColumnCustomizer';

type OtherQuickAddTarget =
  | { kind: 'customer'; searchText?: string }
  | {
      kind: 'reference';
      masterType: 'product' | 'station';
      field: 'productName' | 'fromStation' | 'toStation';
      searchText?: string;
    };

interface ReferenceRow {
  id: number;
  masterType: ReferenceMasterType;
  name: string;
  code: string | null;
  status: string;
  customFields?: Record<string, unknown> | null;
}

interface FreightRateRow {
  id: number;
  customerId: number;
  productName: string;
  fromStation: string;
  toStation: string;
  rateBasis: 'per_mt' | 'per_trip' | 'per_km';
  rateAmount: string;
  driverSalaryRate: string;
  effectiveFrom: string | null;
  customFields?: Record<string, unknown> | null;
}

export function OtherMastersView() {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const refTemplate = getModuleConfig('reference_masters');
  const rateTemplate = getModuleConfig('freight_rates');
  const visibleRefCols = useMemo(
    () => getListColumns('reference_masters').filter((c) => c.visible),
    [getListColumns]
  );
  const visibleRateCols = useMemo(
    () => getListColumns('freight_rates').filter((c) => c.visible),
    [getListColumns]
  );
  const [activeTab, setActiveTab] = useState<ReferenceMasterType | 'freight_rates'>('product');
  const [refs, setRefs] = useState<ReferenceRow[]>([]);
  const [rates, setRates] = useState<FreightRateRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingRefId, setEditingRefId] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [refCustomFields, setRefCustomFields] = useState<Record<string, unknown>>({});
  const [editingRateId, setEditingRateId] = useState<number | null>(null);
  const [rateForm, setRateForm] = useState({
    customerId: '',
    productName: '',
    fromStation: '',
    toStation: '',
    rateBasis: 'per_mt' as 'per_mt' | 'per_trip' | 'per_km',
    rateAmount: '',
    driverSalaryRate: '0',
    effectiveFrom: new Date().toISOString().slice(0, 10),
  });
  const [rateCustomFields, setRateCustomFields] = useState<Record<string, unknown>>({});
  const [quickAddTarget, setQuickAddTarget] = useState<OtherQuickAddTarget | null>(null);
  const canQuickAddMaster = hasPermission('masters.write');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [rRes, frRes, cRes] = await Promise.all([
        apiRequest<ReferenceRow[]>('/api/masters/references'),
        apiRequest<FreightRateRow[]>('/api/masters/freight-rates'),
        apiRequest<CustomerRow[]>('/api/masters/customers'),
      ]);
      setRefs(rRes);
      setRates(frRes);
      setCustomers(cRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load reference masters');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c.customerName])), [customers]);
  const stations = useMemo(() => refs.filter((r) => r.masterType === 'station'), [refs]);
  const products = useMemo(() => refs.filter((r) => r.masterType === 'product'), [refs]);

  const activeMeta = REFERENCE_MASTER_TYPES.find((t) => t.key === activeTab);
  const visibleRefs = useMemo(
    () => (activeTab === 'freight_rates' ? [] : refs.filter((r) => r.masterType === activeTab)),
    [refs, activeTab]
  );

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: c.gstin || c.companyName || undefined,
      })),
    [customers]
  );
  const productOptions = useMemo(
    () =>
      products.map((p) => ({
        value: p.name,
        label: p.name,
        subLabel: p.code || undefined,
      })),
    [products]
  );
  const stationOptions = useMemo(
    () =>
      stations.map((s) => ({
        value: s.name,
        label: s.name,
        subLabel: s.code || undefined,
      })),
    [stations]
  );

  const resetRefForm = () => {
    setEditingRefId(null);
    setNewName('');
    setNewCode('');
    setRefCustomFields({});
  };

  const resetRateForm = () => {
    setEditingRateId(null);
    setRateCustomFields({});
    setRateForm({
      customerId: '',
      productName: '',
      fromStation: '',
      toStation: '',
      rateBasis: 'per_mt',
      rateAmount: '',
      driverSalaryRate: '0',
      effectiveFrom: new Date().toISOString().slice(0, 10),
    });
  };

  const handleSaveReference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activeTab === 'freight_rates' || !newName.trim()) return;
    try {
      setError(null);
      if (editingRefId) {
        await apiRequest(`/api/masters/references/${editingRefId}`, {
          method: 'PUT',
          body: { name: newName.trim(), code: newCode.trim() || null, customFields: refCustomFields },
        });
      } else {
        await apiRequest('/api/masters/references', {
          method: 'POST',
          body: {
            masterType: activeTab,
            name: newName.trim(),
            code: newCode.trim() || null,
            customFields: refCustomFields,
          },
        });
      }
      resetRefForm();
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save record');
    }
  };

  const startEditRef = (r: ReferenceRow) => {
    setEditingRefId(r.id);
    setNewName(r.name);
    setNewCode(r.code || '');
    setRefCustomFields(r.customFields && typeof r.customFields === 'object' ? r.customFields : {});
    setError(null);
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setError(null);
      const body = {
        ...rateForm,
        customerId: Number(rateForm.customerId),
        customFields: rateCustomFields,
      };
      if (editingRateId) {
        await apiRequest(`/api/masters/freight-rates/${editingRateId}`, {
          method: 'PUT',
          body,
        });
        resetRateForm();
      } else {
        await apiRequest('/api/masters/freight-rates', {
          method: 'POST',
          body,
        });
        setRateForm({
          ...rateForm,
          rateAmount: '',
        });
        setRateCustomFields({});
      }
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save freight rate');
    }
  };

  const startEditRate = (r: FreightRateRow) => {
    setEditingRateId(r.id);
    setRateCustomFields(r.customFields && typeof r.customFields === 'object' ? r.customFields : {});
    setRateForm({
      customerId: String(r.customerId),
      productName: r.productName,
      fromStation: r.fromStation,
      toStation: r.toStation,
      rateBasis: r.rateBasis,
      rateAmount: r.rateAmount,
      driverSalaryRate: r.driverSalaryRate,
      effectiveFrom: r.effectiveFrom || new Date().toISOString().slice(0, 10),
    });
    setError(null);
  };

  const handleDeleteRef = async (id: number) => {
    try {
      await apiRequest(`/api/masters/references/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
    }
  };

  const handleDeleteRate = async (id: number) => {
    try {
      await apiRequest(`/api/masters/freight-rates/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
    }
  };

  const handleExportRefCsv = () => {
    const csvCols: CsvColumnDef<ReferenceRow>[] = [];
    for (const col of visibleRefCols) {
      switch (col.key) {
        case 'name':
          csvCols.push({ label: activeMeta?.label ? `${activeMeta.label} Name` : col.label, value: (r) => r.name });
          break;
        case 'code':
          csvCols.push({ label: activeMeta?.codeLabel || col.label, value: (r) => r.code || '' });
          break;
        case 'status':
          csvCols.push({ label: col.label, value: (r) => r.status });
          break;
        default:
          if (col.isCustom || col.key.startsWith('cf_')) {
            csvCols.push({
              key: col.key,
              label: col.label,
              value: (r) => getCustomFieldCsvValue(r.customFields, col.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv(`master_${activeTab}`, visibleRefs as any[], csvCols as any[]);
  };

  const handleExportRatesCsv = () => {
    const csvCols: CsvColumnDef<FreightRateRow>[] = [];
    for (const col of visibleRateCols) {
      switch (col.key) {
        case 'customerProduct':
          csvCols.push(
            { label: 'Customer Name', value: (r) => customerMap.get(r.customerId) || '' },
            { label: 'Product Name', value: (r) => r.productName }
          );
          break;
        case 'route':
          csvCols.push(
            { label: 'Loading Station', value: (r) => r.fromStation },
            { label: 'Destination Station', value: (r) => r.toStation }
          );
          break;
        case 'freightRate':
          csvCols.push(
            { label: 'Freight Rate (₹)', value: (r) => r.rateAmount },
            { label: 'Rate Basis', value: (r) => r.rateBasis.replace('per_', 'Per ').toUpperCase() }
          );
          break;
        case 'driverSalaryRate':
          csvCols.push({ label: col.label, value: (r) => r.driverSalaryRate });
          break;
        case 'effectiveFrom':
          csvCols.push({ label: col.label, value: (r) => r.effectiveFrom || '' });
          break;
        case 'status':
          csvCols.push({ label: col.label, value: () => 'Active' });
          break;
        default:
          if (col.isCustom || col.key.startsWith('cf_')) {
            csvCols.push({
              key: col.key,
              label: col.label,
              value: (r) => getCustomFieldCsvValue(r.customFields, col.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('freight_rates', rates as any[], csvCols as any[]);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Other Masters &amp; Freight Rates</h1>
        <p className="text-xs text-slate-500 mt-1">
          Central lookup libraries for Products, Stations, Loading/Unloading Yards, Pumps, Banks, Accounts, Expense Categories, GST Rates &amp; Customer Freight Contracts
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Master Category Menu */}
        <div className="lg:col-span-3 bg-white rounded-lg border border-slate-200 p-2 h-fit">
          <div className="space-y-0.5">
            {REFERENCE_MASTER_TYPES.map((t) => {
              const count = refs.filter((r) => r.masterType === t.key).length;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(t.key);
                    resetRefForm();
                    setError(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="truncate">{t.label}</span>
                  <span className={`font-mono text-[11px] ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
            <div className="my-2 border-t border-slate-200" />
            <button
              type="button"
              onClick={() => {
                setActiveTab('freight_rates');
                resetRateForm();
                setError(null);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === 'freight_rates' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>Customer Freight &amp; Salary Rates</span>
              <span className={`font-mono text-[11px] ${activeTab === 'freight_rates' ? 'text-slate-300' : 'text-slate-400'}`}>
                {rates.length}
              </span>
            </button>
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-9 space-y-4">
          {activeTab !== 'freight_rates' ? (
            <>
              {hasPermission('masters.write') && (
                <form
                  onSubmit={handleSaveReference}
                  className={`bg-white p-4 rounded-lg border space-y-3 ${
                    editingRefId ? 'border-blue-300 ring-2 ring-blue-100' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900">
                      {editingRefId ? `Edit ${activeMeta?.label}` : `Add ${activeMeta?.label}`}
                    </div>
                    {editingRefId && (
                      <button
                        type="button"
                        onClick={resetRefForm}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel Edit</span>
                      </button>
                    )}
                  </div>
                  <DynamicFieldsGrid
                    config={editingRefId ? refTemplate.editConfig : refTemplate.entryConfig}
                    customFields={refCustomFields}
                    onCustomFieldChange={(key, val) => setRefCustomFields((prev) => ({ ...prev, [key]: val }))}
                    renderField={({ field, inputClassName, style }) => {
                      switch (field.key) {
                        case 'name':
                          return (
                            <input
                              required={field.required}
                              value={newName}
                              onChange={(e) => setNewName(e.target.value)}
                              placeholder={field.placeholder || `Enter ${activeMeta?.label.toLowerCase()} name...`}
                              style={style}
                              className={inputClassName}
                            />
                          );
                        case 'code':
                          return (
                            <input
                              value={newCode}
                              onChange={(e) => setNewCode(e.target.value)}
                              placeholder={field.placeholder || activeMeta?.codeLabel || 'Optional code'}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        default:
                          return null;
                      }
                    }}
                  />
                  <div className="flex justify-end gap-2">
                    {editingRefId && (
                      <button
                        type="button"
                        onClick={resetRefForm}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{editingRefId ? 'Update Entry' : 'Add Entry'}</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800">
                    {activeMeta?.label} ({visibleRefs.length})
                  </div>
                  <div className="flex items-center gap-2">
                    <ListColumnCustomizer moduleKey="reference_masters" />
                    <button
                      type="button"
                      disabled={visibleRefs.length === 0}
                      onClick={handleExportRefCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-45 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      {visibleRefCols.map((col, idx) => (
                        <th
                          key={col.key}
                          className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                            col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                          }`}
                        >
                          {col.key === 'code' ? activeMeta?.codeLabel || col.label : col.label}
                        </th>
                      ))}
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {loading ? (
                      <tr>
                        <td colSpan={visibleRefCols.length + 1} className="py-8 text-center text-slate-400">
                          Loading...
                        </td>
                      </tr>
                    ) : visibleRefs.length === 0 ? (
                      <tr>
                        <td colSpan={visibleRefCols.length + 1} className="py-8 text-center text-slate-500">
                          No entries added in this master yet.
                        </td>
                      </tr>
                    ) : (
                      visibleRefs.map((r) => {
                        const renderRefCell = (col: (typeof visibleRefCols)[number], idx: number) => {
                          const colKey = col.key;
                          const pad = idx === 0 ? 'px-4' : 'px-3';
                          switch (colKey) {
                            case 'name':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} font-medium text-slate-900`}>
                                  {r.name}
                                </td>
                              );
                            case 'code':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-600`}>
                                  {r.code || '-'}
                                </td>
                              );
                            case 'status':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-emerald-700 font-medium capitalize`}>
                                  {r.status}
                                </td>
                              );
                            default:
                              return (
                                <td
                                  key={colKey}
                                  className={`py-2.5 ${pad} text-slate-700 ${
                                    col.align === 'right'
                                      ? 'text-right font-mono tabular-nums'
                                      : col.align === 'center'
                                      ? 'text-center'
                                      : ''
                                  }`}
                                >
                                  {formatCustomFieldCellValue(r.customFields?.[colKey])}
                                </td>
                              );
                          }
                        };
                        return (
                          <tr key={r.id} className={`hover:bg-slate-50/80 ${editingRefId === r.id ? 'bg-blue-50/60' : ''}`}>
                            {visibleRefCols.map((col, idx) => renderRefCell(col, idx))}
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              {hasPermission('masters.write') && (
                                <button
                                  type="button"
                                  onClick={() => startEditRef(r)}
                                  className="p-1 text-slate-400 hover:text-blue-700 cursor-pointer"
                                  title="Edit entry"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {hasPermission('masters.delete') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRef(r.id)}
                                  className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                                  title="Delete entry"
                                >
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
            </>
          ) : (
            <>
              {hasPermission('masters.write') && (
                <form
                  onSubmit={handleSaveRate}
                  className={`bg-white p-4 rounded-lg border space-y-3 ${
                    editingRateId ? 'border-blue-300 ring-2 ring-blue-100' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900">
                      {editingRateId
                        ? 'Edit Customer Freight & Trip Salary Rate Contract'
                        : 'Define Customer-Specific Freight & Trip Salary Rate'}
                    </div>
                    {editingRateId && (
                      <button
                        type="button"
                        onClick={resetRateForm}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel Edit</span>
                      </button>
                    )}
                  </div>
                  <DynamicFieldsGrid
                    config={editingRateId ? rateTemplate.editConfig : rateTemplate.entryConfig}
                    customFields={rateCustomFields}
                    onCustomFieldChange={(key, val) => setRateCustomFields((prev) => ({ ...prev, [key]: val }))}
                    renderField={({ field, inputClassName, style }) => {
                      switch (field.key) {
                        case 'customerId':
                          return (
                            <SearchableSelect
                              required={field.required}
                              options={customerOptions}
                              value={rateForm.customerId}
                              onChange={(val) => setRateForm({ ...rateForm, customerId: val })}
                              placeholder={field.placeholder || 'Select customer (type 2+ chars)...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) => setQuickAddTarget({ kind: 'customer', searchText: q })}
                              quickAddTitle="Quick Add Customer"
                            />
                          );
                        case 'productName':
                          return (
                            <SearchableSelect
                              required={field.required}
                              allowCustom
                              options={productOptions}
                              value={rateForm.productName}
                              onChange={(val) => setRateForm({ ...rateForm, productName: val })}
                              placeholder={field.placeholder || 'Select or type product...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'reference',
                                  masterType: 'product',
                                  field: 'productName',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Product"
                            />
                          );
                        case 'rateBasis':
                          return (
                            <select
                              value={rateForm.rateBasis}
                              onChange={(e) => setRateForm({ ...rateForm, rateBasis: e.target.value as any })}
                              style={style}
                              className={inputClassName}
                            >
                              <option value="per_mt">Per MT</option>
                              <option value="per_trip">Fixed Per Trip</option>
                              <option value="per_km">Per KM</option>
                            </select>
                          );
                        case 'fromStation':
                          return (
                            <SearchableSelect
                              required={field.required}
                              allowCustom
                              options={stationOptions}
                              value={rateForm.fromStation}
                              onChange={(val) => setRateForm({ ...rateForm, fromStation: val })}
                              placeholder={field.placeholder || 'Select loading station...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'reference',
                                  masterType: 'station',
                                  field: 'fromStation',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Station"
                            />
                          );
                        case 'toStation':
                          return (
                            <SearchableSelect
                              required={field.required}
                              allowCustom
                              options={stationOptions}
                              value={rateForm.toStation}
                              onChange={(val) => setRateForm({ ...rateForm, toStation: val })}
                              placeholder={field.placeholder || 'Select destination station...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'reference',
                                  masterType: 'station',
                                  field: 'toStation',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Station"
                            />
                          );
                        case 'rateAmount':
                          return (
                            <input
                              required={field.required}
                              type="number"
                              step="0.01"
                              value={rateForm.rateAmount}
                              onChange={(e) => setRateForm({ ...rateForm, rateAmount: e.target.value })}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        case 'driverSalaryRate':
                          return (
                            <input
                              type="number"
                              step="0.01"
                              value={rateForm.driverSalaryRate}
                              onChange={(e) => setRateForm({ ...rateForm, driverSalaryRate: e.target.value })}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        case 'effectiveFrom':
                          return (
                            <input
                              type="date"
                              value={rateForm.effectiveFrom}
                              onChange={(e) => setRateForm({ ...rateForm, effectiveFrom: e.target.value })}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        default:
                          return null;
                      }
                    }}
                  />
                  <div className="flex justify-end gap-2">
                    {editingRateId && (
                      <button
                        type="button"
                        onClick={resetRateForm}
                        className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                    <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer whitespace-nowrap">
                      <Plus className="w-3.5 h-3.5" />
                      <span>{editingRateId ? 'Update Rate Contract' : 'Save Rate Contract'}</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Freight &amp; Trip Salary Contracts ({rates.length})
                  </div>
                  <div className="flex items-center gap-2">
                    <ListColumnCustomizer moduleKey="freight_rates" />
                    <button
                      type="button"
                      disabled={rates.length === 0}
                      onClick={handleExportRatesCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-45 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      {visibleRateCols.map((col, idx) => (
                        <th
                          key={col.key}
                          className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                            col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                          }`}
                        >
                          {col.label}
                        </th>
                      ))}
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {rates.length === 0 ? (
                      <tr>
                        <td colSpan={visibleRateCols.length + 1} className="py-8 text-center text-slate-500">
                          No freight rate contracts configured yet.
                        </td>
                      </tr>
                    ) : (
                      rates.map((r) => {
                        const renderRateCell = (col: (typeof visibleRateCols)[number], idx: number) => {
                          const colKey = col.key;
                          const pad = idx === 0 ? 'px-4' : 'px-3';
                          switch (colKey) {
                            case 'customerProduct':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad}`}>
                                  <div className="font-semibold text-slate-900">
                                    {customerMap.get(r.customerId) || `#${r.customerId}`}
                                  </div>
                                  <div className="text-slate-500">{r.productName}</div>
                                </td>
                              );
                            case 'route':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-slate-700`}>
                                  {r.fromStation} &rarr; {r.toStation}
                                </td>
                              );
                            case 'freightRate':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-900`}>
                                  {formatINR(r.rateAmount)} / {r.rateBasis.replace('per_', '')}
                                </td>
                              );
                            case 'driverSalaryRate':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-700`}>
                                  {formatINR(r.driverSalaryRate)}
                                </td>
                              );
                            case 'effectiveFrom':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-600`}>
                                  {r.effectiveFrom || '-'}
                                </td>
                              );
                            case 'status':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-emerald-700 font-medium`}>
                                  Active
                                </td>
                              );
                            default:
                              return (
                                <td
                                  key={colKey}
                                  className={`py-2.5 ${pad} text-slate-700 ${
                                    col.align === 'right'
                                      ? 'text-right font-mono tabular-nums'
                                      : col.align === 'center'
                                      ? 'text-center'
                                      : ''
                                  }`}
                                >
                                  {formatCustomFieldCellValue(r.customFields?.[colKey])}
                                </td>
                              );
                          }
                        };
                        return (
                          <tr key={r.id} className={`hover:bg-slate-50/80 ${editingRateId === r.id ? 'bg-blue-50/60' : ''}`}>
                            {visibleRateCols.map((col, idx) => renderRateCell(col, idx))}
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              {hasPermission('masters.write') && (
                                <button
                                  type="button"
                                  onClick={() => startEditRate(r)}
                                  className="p-1 text-slate-400 hover:text-blue-700 cursor-pointer"
                                  title="Edit rate contract"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {hasPermission('masters.delete') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRate(r.id)}
                                  className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                                  title="Delete rate contract"
                                >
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
            </>
          )}
        </div>
      </div>

      {quickAddTarget && (
        <QuickAddMasterModal
          open={Boolean(quickAddTarget)}
          masterKind={quickAddTarget.kind}
          initialSearchText={quickAddTarget.searchText}
          defaultReferenceType={
            quickAddTarget.kind === 'reference' ? quickAddTarget.masterType : 'product'
          }
          onClose={() => setQuickAddTarget(null)}
          onCreated={(created: any) => {
            if (!quickAddTarget || !created) return;
            if (quickAddTarget.kind === 'customer') {
              const cust = created as CustomerRow;
              setCustomers((prev) => [cust, ...prev.filter((c) => c.id !== cust.id)]);
              setRateForm((prev) => ({ ...prev, customerId: String(cust.id) }));
            } else {
              const ref = created as ReferenceRow;
              setRefs((prev) => [ref, ...prev.filter((r) => r.id !== ref.id)]);
              setRateForm((prev) => ({ ...prev, [quickAddTarget.field]: ref.name }));
            }
          }}
        />
      )}
    </div>
  );
}
