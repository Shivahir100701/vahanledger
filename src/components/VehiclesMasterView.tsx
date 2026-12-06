import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Printer, Search, Trash2, X } from 'lucide-react';
import {
  apiRequest,
  CsvColumnDef,
  daysUntilDate,
  exportStructuredCsv,
  formatCustomFieldCellValue,
  getCustomFieldCsvValue,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { ConfirmModal } from './ConfirmModal';
import { AiOcrButton, AiOcrScannerModal, OcrExtractedRecord } from './AiOcrScannerModal';
import { SearchableSelect } from './SearchableSelect';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import { getCompanyBranding } from '../lib/branding';
import { QuickAddMasterModal } from './QuickAddMasterModal';
import { ListColumnCustomizer } from './ListColumnCustomizer';

export interface VehicleRow {
  id: number;
  registrationNumber: string;
  vehicleType: string;
  ownerName: string;
  ownershipType: 'owned' | 'attached' | 'market_hired';
  chassisNumber: string | null;
  engineNumber: string | null;
  insuranceExpiry: string | null;
  fitnessExpiry: string | null;
  permitExpiry: string | null;
  pucExpiry: string | null;
  fastagId: string | null;
  fastagBank: string | null;
  fuelType: 'diesel' | 'cng' | 'electric';
  capacityMt: string;
  purchaseDate: string | null;
  status: 'running' | 'idle' | 'maintenance' | 'inactive';
  customFields?: Record<string, unknown> | null;
}

const emptyVehicle = {
  registrationNumber: '',
  vehicleType: '12-Wheeler Tanker (25 KL)',
  ownerName: '',
  ownershipType: 'owned' as VehicleRow['ownershipType'],
  chassisNumber: '',
  engineNumber: '',
  insuranceExpiry: '',
  fitnessExpiry: '',
  permitExpiry: '',
  pucExpiry: '',
  fastagId: '',
  fastagBank: 'HDFC Bank',
  fuelType: 'diesel' as VehicleRow['fuelType'],
  capacityMt: '25',
  purchaseDate: '',
  status: 'idle' as VehicleRow['status'],
};

function ExpiryCell({ date }: { date: string | null }) {
  if (!date) return <span className="text-slate-400">-</span>;
  const days = daysUntilDate(date);
  if (days === null) return <span className="font-mono text-slate-600">{date}</span>;
  if (days < 0) {
    return (
      <div>
        <div className="font-mono text-red-700 font-semibold">{date}</div>
        <div className="text-[11px] text-red-600">Expired {Math.abs(days)}d</div>
      </div>
    );
  }
  if (days <= 30) {
    return (
      <div>
        <div className="font-mono text-amber-700 font-semibold">{date}</div>
        <div className="text-[11px] text-amber-700">Due {days}d</div>
      </div>
    );
  }
  return <span className="font-mono text-slate-700">{date}</span>;
}

export interface VehiclesMasterViewProps {
  targetId?: number;
  targetIdentifier?: string;
  onTargetHandled?: () => void;
}

export function VehiclesMasterView({ targetId, targetIdentifier, onTargetHandled }: VehiclesMasterViewProps = {}) {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const vehicleTemplate = getModuleConfig('vehicle_master');
  const visibleVehicleCols = useMemo(
    () => getListColumns('vehicle_master').filter((c) => c.visible),
    [getListColumns]
  );
  const branding = useMemo(
    () => (erp?.activeCompany.id ? getCompanyBranding(erp.activeCompany.id) : {}),
    [erp?.activeCompany.id]
  );

  const [rows, setRows] = useState<VehicleRow[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyVehicle);
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VehicleRow | null>(null);
  const [printTarget, setPrintTarget] = useState<VehicleRow | null>(null);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrBanner, setOcrBanner] = useState<string | null>(null);
  const [quickAddTypeOpen, setQuickAddTypeOpen] = useState(false);
  const [quickAddTypeSearch, setQuickAddTypeSearch] = useState<string | undefined>(undefined);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [vRes, refRes] = await Promise.all([
        apiRequest<VehicleRow[]>('/api/masters/vehicles'),
        apiRequest<Array<{ name: string }>>('/api/masters/references?type=vehicle_type'),
      ]);
      setRows(vRes);
      setVehicleTypes(refRes.map((r) => r.name));
    } catch (err: any) {
      setError(err?.message || 'Failed to load fleet');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  const openEdit = useCallback((v: VehicleRow) => {
    setEditingId(v.id);
    setError(null);
    setOcrBanner(null);
    setCustomFields(v.customFields && typeof v.customFields === 'object' ? v.customFields : {});
    setForm({
      registrationNumber: v.registrationNumber,
      vehicleType: v.vehicleType,
      ownerName: v.ownerName,
      ownershipType: v.ownershipType,
      chassisNumber: v.chassisNumber || '',
      engineNumber: v.engineNumber || '',
      insuranceExpiry: v.insuranceExpiry || '',
      fitnessExpiry: v.fitnessExpiry || '',
      permitExpiry: v.permitExpiry || '',
      pucExpiry: v.pucExpiry || '',
      fastagId: v.fastagId || '',
      fastagBank: v.fastagBank || 'HDFC Bank',
      fuelType: v.fuelType,
      capacityMt: v.capacityMt,
      purchaseDate: v.purchaseDate || '',
      status: v.status,
    });
    setDrawerOpen(true);
  }, []);

  // Auto-open target vehicle when passed via prop or event
  useEffect(() => {
    if ((targetId || targetIdentifier) && rows.length > 0) {
      const match = rows.find(
        (r) =>
          (targetId && r.id === targetId) ||
          (targetIdentifier && r.registrationNumber.toUpperCase() === targetIdentifier.toUpperCase())
      );
      if (match) {
        openEdit(match);
        onTargetHandled?.();
      }
    }
  }, [targetId, targetIdentifier, rows, openEdit, onTargetHandled]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((v) => {
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (!q) return true;
      return (
        v.registrationNumber.toLowerCase().includes(q) ||
        v.ownerName.toLowerCase().includes(q) ||
        v.vehicleType.toLowerCase().includes(q) ||
        (v.fastagId || '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const vehicleTypeOptions = useMemo(
    () => vehicleTypes.map((vt) => ({ value: vt, label: vt })),
    [vehicleTypes]
  );

  const openCreate = () => {
    setEditingId(null);
    setError(null);
    setOcrBanner(null);
    setCustomFields({});
    setForm({
      ...emptyVehicle,
      ownerName: erp?.activeCompany.name || '',
      vehicleType: vehicleTypes[0] || emptyVehicle.vehicleType,
    });
    setDrawerOpen(true);
  };



  const applyOcrVehicle = (rec: OcrExtractedRecord) => {
    const f = rec.fields || {};
    const m = rec.matchedMasters || {};
    const validOwnership = ['owned', 'attached', 'market_hired'];
    const validFuel = ['diesel', 'cng', 'electric'];

    setForm((prev) => ({
      ...prev,
      registrationNumber: f.registrationNumber ? String(f.registrationNumber).toUpperCase() : prev.registrationNumber,
      vehicleType: m.vehicleType?.label || (f.vehicleType ? String(f.vehicleType) : prev.vehicleType),
      ownerName: f.ownerName ? String(f.ownerName) : prev.ownerName || erp?.activeCompany.name || '',
      ownershipType: validOwnership.includes(String(f.ownershipType))
        ? (f.ownershipType as VehicleRow['ownershipType'])
        : prev.ownershipType,
      chassisNumber: f.chassisNumber ? String(f.chassisNumber).toUpperCase() : prev.chassisNumber,
      engineNumber: f.engineNumber ? String(f.engineNumber).toUpperCase() : prev.engineNumber,
      insuranceExpiry: f.insuranceExpiry ? String(f.insuranceExpiry) : prev.insuranceExpiry,
      fitnessExpiry: f.fitnessExpiry ? String(f.fitnessExpiry) : prev.fitnessExpiry,
      permitExpiry: f.permitExpiry ? String(f.permitExpiry) : prev.permitExpiry,
      pucExpiry: f.pucExpiry ? String(f.pucExpiry) : prev.pucExpiry,
      fastagId: f.fastagId ? String(f.fastagId) : prev.fastagId,
      fastagBank: f.fastagBank ? String(f.fastagBank) : prev.fastagBank,
      fuelType: validFuel.includes(String(f.fuelType))
        ? (f.fuelType as VehicleRow['fuelType'])
        : prev.fuelType,
      capacityMt: f.capacityMt !== undefined && f.capacityMt !== '' ? String(f.capacityMt) : prev.capacityMt,
      purchaseDate: f.purchaseDate ? String(f.purchaseDate) : prev.purchaseDate,
    }));
    const matchedKeys = Object.entries(m).map(([k, v]) => `${k}: ${v.label}`);
    setOcrBanner(
      matchedKeys.length > 0
        ? `AI OCR applied from ${rec.sourceFileName} · Matched ${matchedKeys.join(', ')}`
        : `AI OCR applied from ${rec.sourceFileName}. Review fields and save.`
    );
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      const payload = { ...form, customFields };
      if (editingId) {
        await apiRequest(`/api/masters/vehicles/${editingId}`, { method: 'PUT', body: payload });
      } else {
        await apiRequest('/api/masters/vehicles', { method: 'POST', body: payload });
      }
      setDrawerOpen(false);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save vehicle');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setSaving(true);
      await apiRequest(`/api/masters/vehicles/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not delete vehicle');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleExportVehiclesCsv = () => {
    const csvCols: CsvColumnDef<VehicleRow>[] = [];
    for (const col of visibleVehicleCols) {
      switch (col.key) {
        case 'registrationNumber':
          csvCols.push(
            { label: 'Vehicle Reg. No.', value: (v) => v.registrationNumber },
            { label: 'Vehicle Type', value: (v) => v.vehicleType }
          );
          break;
        case 'ownerCapacity':
          csvCols.push(
            { label: 'Owner Name', value: (v) => v.ownerName },
            { label: 'Ownership Type', value: (v) => v.ownershipType.replace(/_/g, ' ') },
            { label: 'Capacity (MT)', value: (v) => Number(v.capacityMt).toFixed(1) }
          );
          break;
        case 'insuranceExpiry':
          csvCols.push({ label: col.label, value: (v) => v.insuranceExpiry || '' });
          break;
        case 'fitnessExpiry':
          csvCols.push({ label: col.label, value: (v) => v.fitnessExpiry || '' });
          break;
        case 'permitPuc':
          csvCols.push(
            { label: 'Permit Expiry', value: (v) => v.permitExpiry || '' },
            { label: 'PUC Expiry', value: (v) => v.pucExpiry || '' }
          );
          break;
        case 'fastag':
          csvCols.push(
            { label: 'FASTag ID', value: (v) => v.fastagId || '' },
            { label: 'FASTag Bank', value: (v) => v.fastagBank || '' }
          );
          break;
        case 'fuelType':
          csvCols.push({ label: col.label, value: (v) => v.fuelType.toUpperCase() });
          break;
        case 'status':
          csvCols.push({ label: col.label, value: (v) => v.status });
          break;
        default:
          if (col.isCustom || col.key.startsWith('cf_')) {
            csvCols.push({
              key: col.key,
              label: col.label,
              value: (v) => getCustomFieldCsvValue(v.customFields, col.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('vehicle_master', filtered as any[], csvCols as any[]);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Vehicle & Fleet Compliance Master</h1>
          <p className="text-xs text-slate-500 mt-1">
            Registration duplicate guard · HDFC FASTag mapping · Insurance, Fitness, Permit & PUC expiry alerts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ListColumnCustomizer moduleKey="vehicle_master" />
          <button
            type="button"
            onClick={handleExportVehiclesCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {hasPermission('masters.write') && (
            <>
              <AiOcrButton
                label="AI OCR RC / Docs"
                onClick={() => {
                  if (!drawerOpen) {
                    setEditingId(null);
                    setForm({
                      ...emptyVehicle,
                      ownerName: erp?.activeCompany.name || '',
                      vehicleType: vehicleTypes[0] || emptyVehicle.vehicleType,
                    });
                  }
                  setOcrOpen(true);
                }}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Vehicle</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && !drawerOpen && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-lg border border-slate-200">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vehicle no., owner, type, or FASTag ID..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(['all', 'running', 'idle', 'maintenance', 'inactive'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 text-xs font-medium rounded capitalize cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-lg bg-white border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                {visibleVehicleCols.map((col, idx) => (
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
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={visibleVehicleCols.length + 1} className="py-8 text-center text-slate-400">
                    Loading fleet...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleVehicleCols.length + 1} className="py-10 text-center text-slate-500">
                    No vehicles registered yet.
                  </td>
                </tr>
              ) : (
                filtered.map((v) => {
                  const renderVehicleCell = (col: (typeof visibleVehicleCols)[number], idx: number) => {
                    const colKey = col.key;
                    const pad = idx === 0 ? 'px-4' : 'px-3';
                    switch (colKey) {
                      case 'registrationNumber':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <button
                              type="button"
                              onClick={() => openEdit(v)}
                              className="font-mono font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer text-left block"
                              title={`Click to edit vehicle ${v.registrationNumber}`}
                            >
                              {v.registrationNumber}
                            </button>
                            <div className="text-slate-500">{v.vehicleType}</div>
                          </td>
                        );
                      case 'ownerCapacity':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="text-slate-800">{v.ownerName}</div>
                            <div className="text-slate-500 capitalize">
                              {v.ownershipType.replace('_', ' ')} · {Number(v.capacityMt).toFixed(1)} MT · {v.fuelType}
                            </div>
                          </td>
                        );
                      case 'insuranceExpiry':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <ExpiryCell date={v.insuranceExpiry} />
                          </td>
                        );
                      case 'fitnessExpiry':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <ExpiryCell date={v.fitnessExpiry} />
                          </td>
                        );
                      case 'permitPuc':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} space-y-0.5`}>
                            <div className="flex items-center gap-1">
                              <span className="text-slate-400">P:</span>
                              <ExpiryCell date={v.permitExpiry} />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-slate-400">PUC:</span>
                              <ExpiryCell date={v.pucExpiry} />
                            </div>
                          </td>
                        );
                      case 'fastag':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="font-mono text-slate-800">{v.fastagId || '-'}</div>
                            <div className="text-slate-500">{v.fastagBank || 'HDFC Bank'}</div>
                          </td>
                        );
                      case 'fuelType':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} uppercase font-mono text-slate-700`}>
                            {v.fuelType}
                          </td>
                        );
                      case 'status':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} capitalize font-medium`}>
                            <span
                              className={
                                v.status === 'running'
                                  ? 'text-emerald-700'
                                  : v.status === 'maintenance'
                                  ? 'text-amber-700'
                                  : v.status === 'inactive'
                                  ? 'text-slate-400'
                                  : 'text-slate-700'
                              }
                            >
                              {v.status}
                            </span>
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
                            {formatCustomFieldCellValue(v.customFields?.[colKey])}
                          </td>
                        );
                    }
                  };
                  return (
                    <tr key={v.id} className="hover:bg-slate-50/80">
                      {visibleVehicleCols.map((col, idx) => renderVehicleCell(col, idx))}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setPrintTarget(v)}
                        title={`Print ${v.registrationNumber} profile`}
                        className="p-1.5 text-slate-500 hover:text-indigo-700 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {hasPermission('masters.write') && (
                        <button type="button" onClick={() => openEdit(v)} className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {hasPermission('masters.delete') && (
                        <button type="button" onClick={() => setDeleteTarget(v)} className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer">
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
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto border-l border-slate-200 p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editingId ? 'Edit Vehicle' : 'Register New Vehicle'}
              </h2>
              <div className="flex items-center gap-2">
                <AiOcrButton compact label="AI OCR Scan" onClick={() => setOcrOpen(true)} />
                <button type="button" onClick={() => setDrawerOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {ocrBanner && (
              <div className="mt-4 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-800 flex items-center justify-between gap-2">
                <span>{ocrBanner}</span>
                <button type="button" onClick={() => setOcrBanner(null)} className="text-indigo-500 hover:text-indigo-800 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {error && <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
            <form onSubmit={handleSave} className="mt-5 space-y-4 flex-1">
              <DynamicFieldsGrid
                config={editingId ? vehicleTemplate.editConfig : vehicleTemplate.entryConfig}
                customFields={customFields}
                onCustomFieldChange={(key, val) => setCustomFields((prev) => ({ ...prev, [key]: val }))}
                renderField={({ field, inputClassName, style }) => {
                  switch (field.key) {
                    case 'registrationNumber':
                      return (
                        <input
                          required={field.required}
                          value={form.registrationNumber}
                          onChange={(e) => setForm({ ...form, registrationNumber: e.target.value.toUpperCase() })}
                          placeholder={field.placeholder || 'MH-46-BB-4821'}
                          style={style}
                          className={`${inputClassName} font-mono uppercase`}
                        />
                      );
                    case 'vehicleType':
                      return (
                        <SearchableSelect
                          required={field.required}
                          allowCustom
                          options={vehicleTypeOptions}
                          value={form.vehicleType}
                          onChange={(val) => setForm({ ...form, vehicleType: val })}
                          placeholder="Select or type vehicle type..."
                          canQuickAdd={hasPermission('masters.write')}
                          onQuickAdd={(q) => {
                            setQuickAddTypeSearch(q);
                            setQuickAddTypeOpen(true);
                          }}
                          quickAddTitle="Quick Add Vehicle Type"
                        />
                      );
                    case 'ownerName':
                      return (
                        <input
                          required={field.required}
                          value={form.ownerName}
                          onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    case 'ownershipType':
                      return (
                        <select
                          value={form.ownershipType}
                          onChange={(e) => setForm({ ...form, ownershipType: e.target.value as any })}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="owned">Company Owned</option>
                          <option value="attached">Attached Owner</option>
                          <option value="market_hired">Market Hired</option>
                        </select>
                      );
                    case 'chassisNumber':
                      return (
                        <input
                          value={form.chassisNumber}
                          onChange={(e) => setForm({ ...form, chassisNumber: e.target.value.toUpperCase() })}
                          style={style}
                          className={`${inputClassName} font-mono uppercase`}
                        />
                      );
                    case 'engineNumber':
                      return (
                        <input
                          value={form.engineNumber}
                          onChange={(e) => setForm({ ...form, engineNumber: e.target.value.toUpperCase() })}
                          style={style}
                          className={`${inputClassName} font-mono uppercase`}
                        />
                      );
                    case 'insuranceExpiry':
                      return (
                        <input
                          type="date"
                          value={form.insuranceExpiry}
                          onChange={(e) => setForm({ ...form, insuranceExpiry: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'fitnessExpiry':
                      return (
                        <input
                          type="date"
                          value={form.fitnessExpiry}
                          onChange={(e) => setForm({ ...form, fitnessExpiry: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'permitExpiry':
                      return (
                        <input
                          type="date"
                          value={form.permitExpiry}
                          onChange={(e) => setForm({ ...form, permitExpiry: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'pucExpiry':
                      return (
                        <input
                          type="date"
                          value={form.pucExpiry}
                          onChange={(e) => setForm({ ...form, pucExpiry: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'fastagId':
                      return (
                        <input
                          value={form.fastagId}
                          onChange={(e) => setForm({ ...form, fastagId: e.target.value })}
                          placeholder="HDFC-FT-904821"
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'fastagBank':
                      return (
                        <input
                          value={form.fastagBank}
                          onChange={(e) => setForm({ ...form, fastagBank: e.target.value })}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    case 'capacityMt':
                      return (
                        <input
                          type="number"
                          step="0.1"
                          value={form.capacityMt}
                          onChange={(e) => setForm({ ...form, capacityMt: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'fuelType':
                      return (
                        <select
                          value={form.fuelType}
                          onChange={(e) => setForm({ ...form, fuelType: e.target.value as any })}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="diesel">Diesel</option>
                          <option value="cng">CNG</option>
                          <option value="electric">Electric</option>
                        </select>
                      );
                    case 'purchaseDate':
                      return (
                        <input
                          type="date"
                          value={form.purchaseDate}
                          onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'status':
                      return (
                        <select
                          value={form.status}
                          onChange={(e) => setForm({ ...form, status: e.target.value as any })}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="running">Running</option>
                          <option value="idle">Idle</option>
                          <option value="maintenance">Maintenance</option>
                          <option value="inactive">Inactive</option>
                        </select>
                      );
                    default:
                      return null;
                  }
                }}
              />
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
                <button type="button" onClick={() => setDrawerOpen(false)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer">
                  {saving ? 'Saving...' : 'Save Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setPrintTarget(null)}
        >
          <div
            className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full my-auto shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between no-print">
              <span className="font-semibold text-xs">
                Vehicle Profile Print — {printTarget.registrationNumber}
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
                      refBadge: printTarget.registrationNumber,
                      values: {
                        registrationNumber: printTarget.registrationNumber,
                        vehicleType: printTarget.vehicleType,
                        ownerName: printTarget.ownerName,
                        ownershipType: printTarget.ownershipType.replace('_', ' '),
                        capacityMt: printTarget.capacityMt,
                        status: printTarget.status,
                        insuranceExpiry: printTarget.insuranceExpiry || '-',
                        fitnessExpiry: printTarget.fitnessExpiry || '-',
                        permitExpiry: printTarget.permitExpiry || '-',
                        pucExpiry: printTarget.pucExpiry || '-',
                        fastagId: printTarget.fastagId || '-',
                        fastagBank: printTarget.fastagBank || '-',
                      },
                      customFields: printTarget.customFields || {},
                      printConfig: vehicleTemplate.printConfig,
                      fileName: `Vehicle_${printTarget.registrationNumber}.pdf`,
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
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
            <div className="p-5 bg-slate-100 print:p-0 print:bg-white">
              <DynamicPrintDocument
                printConfig={vehicleTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                values={{
                  registrationNumber: printTarget.registrationNumber,
                  vehicleType: printTarget.vehicleType,
                  ownerName: printTarget.ownerName,
                  ownershipType: printTarget.ownershipType.replace('_', ' '),
                  capacityMt: printTarget.capacityMt,
                  status: printTarget.status,
                  insuranceExpiry: printTarget.insuranceExpiry || '-',
                  fitnessExpiry: printTarget.fitnessExpiry || '-',
                  permitExpiry: printTarget.permitExpiry || '-',
                  pucExpiry: printTarget.pucExpiry || '-',
                  fastagId: printTarget.fastagId || '-',
                  fastagBank: printTarget.fastagBank || '-',
                }}
                customFields={printTarget.customFields || {}}
              />
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete vehicle ${deleteTarget?.registrationNumber}?`}
        description="Vehicles linked to historical LRs or diesel entries cannot be removed. Set status to Inactive to retire a truck."
        busy={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <AiOcrScannerModal
        open={ocrOpen}
        module="vehicle"
        title="AI OCR — Vehicle RC, Insurance, Fitness & Permit Scanner"
        subtitle="Upload RC book, insurance policy, fitness or permit PDFs/photos to auto-fill vehicle compliance details."
        onClose={() => setOcrOpen(false)}
        onApplyRecord={applyOcrVehicle}
      />

      <QuickAddMasterModal
        open={quickAddTypeOpen}
        masterKind="reference"
        defaultReferenceType="vehicle_type"
        initialSearchText={quickAddTypeSearch}
        onClose={() => setQuickAddTypeOpen(false)}
        onCreated={(created: { name: string }) => {
          if (!created?.name) return;
          setVehicleTypes((prev) => (prev.includes(created.name) ? prev : [...prev, created.name]));
          setForm((prev) => ({ ...prev, vehicleType: created.name }));
        }}
      />
    </div>
  );
}
