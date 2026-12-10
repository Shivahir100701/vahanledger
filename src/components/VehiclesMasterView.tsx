import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileCheck2, FileSpreadsheet, Landmark, Pencil, Plus, Printer, Settings2, Trash2, X } from 'lucide-react';
import {
  apiDownloadBlob,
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
import { SuggestFilterInput } from './SuggestFilterInput';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import { getCompanyBranding } from '../lib/branding';
import { QuickAddMasterModal } from './QuickAddMasterModal';
import { ListColumnCustomizer } from './ListColumnCustomizer';
import {
  VEHICLE_TOLL_CATEGORIES,
  getTollCategoryMeta,
  inferTollCategoryFromVehicleType,
} from '../shared/route-planner-types';
import {
  VEHICLE_STATUS_LIFECYCLE,
  VehicleStatusKey,
  getVehicleStatusMeta,
  normalizeVehicleStatus,
} from '../shared/erp-types';
import { VehicleDocsExpiryTab } from './vehicles/VehicleDocsExpiryTab';
import { VehicleDocTypesModal } from './vehicles/VehicleDocTypesModal';
import { VehicleLoansTab } from './vehicles/VehicleLoansTab';

export interface VehicleRow {
  id: number;
  registrationNumber: string;
  vehicleType: string;
  ownerName: string;
  ownershipType: 'owned' | 'attached' | 'market_hired';
  marketVendorId?: number | null;
  vehicleOwnerId?: number | null;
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
  loadedMileageKmpl?: string | null;
  emptyMileageKmpl?: string | null;
  tollCategory?: string | null;
  purchaseDate: string | null;
  status: VehicleStatusKey | 'running' | 'idle' | 'maintenance' | 'inactive' | string;
  customFields?: Record<string, unknown> | null;
}

const emptyVehicle = {
  registrationNumber: '',
  vehicleType: '12-Wheeler Tanker (25 KL)',
  ownerName: '',
  ownershipType: 'owned' as VehicleRow['ownershipType'],
  marketVendorId: '' as string,
  vehicleOwnerId: '' as string,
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
  loadedMileageKmpl: '',
  emptyMileageKmpl: '',
  tollCategory: '4_6_axle',
  purchaseDate: '',
  status: 'available' as VehicleStatusKey,
};

function ExpiryCell({ date }: { date: string | null }) {
  if (!date) return <span className="text-slate-400 dark:text-slate-500">-</span>;
  const days = daysUntilDate(date);
  if (days === null) return <span className="font-mono text-slate-600 dark:text-slate-400">{date}</span>;
  if (days < 0) {
    return (
      <div>
        <div className="font-mono text-red-700 dark:text-red-400 font-semibold">{date}</div>
        <div className="text-[11px] text-red-600 dark:text-red-400">Expired {Math.abs(days)}d</div>
      </div>
    );
  }
  if (days <= 30) {
    return (
      <div>
        <div className="font-mono text-amber-700 dark:text-amber-400 font-semibold">{date}</div>
        <div className="text-[11px] text-amber-700 dark:text-amber-400">Due {days}d</div>
      </div>
    );
  }
  return <span className="font-mono text-slate-700 dark:text-slate-300">{date}</span>;
}

export interface VehiclesMasterViewProps {
  targetId?: number;
  targetIdentifier?: string;
  targetSubTab?: string;
  onTargetHandled?: () => void;
}

export function VehiclesMasterView({ targetId, targetIdentifier, targetSubTab, onTargetHandled }: VehiclesMasterViewProps = {}) {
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
  const [suppliers, setSuppliers] = useState<Array<{ id: number; supplierName: string; supplierType: string }>>([]);
  const [vehicleTypes, setVehicleTypes] = useState<string[]>([]);
  const [vehicleTypeRefs, setVehicleTypeRefs] = useState<Array<{ name: string; meta?: Record<string, any> | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [ownershipFilter, setOwnershipFilter] = useState<'all' | 'owned' | 'market'>('all');
  const [updatingStatusId, setUpdatingStatusId] = useState<number | null>(null);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'details' | 'docs_expiry' | 'loan'>('details');
  const [docTypesModalOpen, setDocTypesModalOpen] = useState(false);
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
  const [condBlockErrors, setCondBlockErrors] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [vRes, refRes, supRes] = await Promise.all([
        apiRequest<VehicleRow[]>('/api/masters/vehicles'),
        apiRequest<Array<{ name: string; meta?: Record<string, any> | null }>>('/api/masters/references?type=vehicle_type'),
        apiRequest<Array<{ id: number; supplierName: string; supplierType: string }>>('/api/masters/suppliers').catch(() => []),
      ]);
      setRows(vRes);
      setVehicleTypeRefs(refRes);
      setVehicleTypes(refRes.map((r) => r.name));
      setSuppliers(supRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load fleet');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  const supplierMap = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s.supplierName])),
    [suppliers]
  );

  const marketVendorOptions = useMemo(
    () =>
      suppliers
        .slice()
        .sort((a, b) => {
          const aOwn = a.supplierType === 'market_vehicle_owner' ? 0 : 1;
          const bOwn = b.supplierType === 'market_vehicle_owner' ? 0 : 1;
          return aOwn - bOwn || a.supplierName.localeCompare(b.supplierName);
        })
        .map((s) => ({
          value: String(s.id),
          label: s.supplierName,
          subLabel: s.supplierType.replace(/_/g, ' '),
        })),
    [suppliers]
  );

  const openEdit = useCallback((v: VehicleRow, initialTab: 'details' | 'docs_expiry' | 'loan' = 'details') => {
    setEditingId(v.id);
    setDrawerTab(initialTab);
    setError(null);
    setOcrBanner(null);
    setCondBlockErrors([]);
    setCustomFields(v.customFields && typeof v.customFields === 'object' ? v.customFields : {});
    setForm({
      registrationNumber: v.registrationNumber,
      vehicleType: v.vehicleType,
      ownerName: v.ownerName,
      ownershipType: v.ownershipType,
      marketVendorId: v.marketVendorId ? String(v.marketVendorId) : '',
      vehicleOwnerId: v.vehicleOwnerId ? String(v.vehicleOwnerId) : '',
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
      loadedMileageKmpl: v.loadedMileageKmpl || '',
      emptyMileageKmpl: v.emptyMileageKmpl || '',
      tollCategory: v.tollCategory || inferTollCategoryFromVehicleType(v.vehicleType),
      purchaseDate: v.purchaseDate || '',
      status: normalizeVehicleStatus(v.status),
    });
    setDrawerOpen(true);
  }, []);

  // Auto-open target vehicle when passed via prop or event (supports direct Docs. Expiry tab)
  useEffect(() => {
    if ((targetId || targetIdentifier) && rows.length > 0) {
      const match = rows.find(
        (r) =>
          (targetId && r.id === targetId) ||
          (targetIdentifier && r.registrationNumber.toUpperCase() === targetIdentifier.toUpperCase())
      );
      if (match) {
        const nextTab =
          targetSubTab === 'docs_expiry'
            ? 'docs_expiry'
            : targetSubTab === 'loan'
            ? 'loan'
            : 'details';
        openEdit(match, nextTab);
        onTargetHandled?.();
      }
    }
  }, [targetId, targetIdentifier, targetSubTab, rows, openEdit, onTargetHandled]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((v) => {
      const normalized = normalizeVehicleStatus(v.status);
      if (statusFilter !== 'all' && normalized !== statusFilter) return false;
      if (ownershipFilter === 'owned' && v.ownershipType !== 'owned') return false;
      if (ownershipFilter === 'market' && v.ownershipType === 'owned') return false;
      if (!q) return true;
      return (
        v.registrationNumber.toLowerCase().includes(q) ||
        v.ownerName.toLowerCase().includes(q) ||
        v.vehicleType.toLowerCase().includes(q) ||
        (v.fastagId || '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter, ownershipFilter]);

  const vehicleSuggestions = useMemo(
    () =>
      rows.map((v) => ({
        value: v.registrationNumber,
        label: v.registrationNumber,
        subLabel: `${v.vehicleType} · ${getVehicleStatusMeta(v.status).label}`,
      })),
    [rows]
  );

  const handleQuickStatusChange = async (vehicleId: number, newStatus: VehicleStatusKey) => {
    try {
      setUpdatingStatusId(vehicleId);
      setError(null);
      await apiRequest(`/api/masters/vehicles/${vehicleId}/status`, {
        method: 'PATCH',
        body: { status: newStatus },
      });
      setRows((prev) =>
        prev.map((row) => (row.id === vehicleId ? { ...row, status: newStatus } : row))
      );
    } catch (err: any) {
      setError(err?.message || 'Could not update vehicle status');
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleExportVehicleDriverXlsx = async () => {
    try {
      setExportingXlsx(true);
      setError(null);
      await apiDownloadBlob('/api/masters/vehicles-drivers/export-xlsx', {
        fallbackFilename: 'VahanLedger_Vehicle_Driver_Master.xlsx',
      });
    } catch (err: any) {
      setError(err?.message || 'Could not export Vehicle-Driver Excel file');
    } finally {
      setExportingXlsx(false);
    }
  };

  const vehicleTypeOptions = useMemo(
    () => vehicleTypes.map((vt) => ({ value: vt, label: vt })),
    [vehicleTypes]
  );

  const openCreate = () => {
    setEditingId(null);
    setDrawerTab('details');
    setError(null);
    setOcrBanner(null);
    setCondBlockErrors([]);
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
    if (condBlockErrors.length > 0) {
      setError(condBlockErrors[0]);
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const payload = {
        ...form,
        marketVendorId: form.ownershipType !== 'owned' && form.marketVendorId ? Number(form.marketVendorId) : null,
        vehicleOwnerId: form.ownershipType !== 'owned' && form.vehicleOwnerId ? Number(form.vehicleOwnerId) : null,
        customFields,
      };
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
        case 'mileageCategory':
          csvCols.push(
            { label: 'Loaded KM/L', value: (v) => v.loadedMileageKmpl || '' },
            { label: 'Empty KM/L', value: (v) => v.emptyMileageKmpl || '' },
            {
              label: 'Axle / Toll Category',
              value: (v) => getTollCategoryMeta(v.tollCategory || inferTollCategoryFromVehicleType(v.vehicleType)).shortLabel,
            }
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
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">Vehicle & Fleet Compliance Master</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Registration duplicate guard · HDFC FASTag mapping · Insurance, Fitness, Permit & PUC expiry alerts
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <ListColumnCustomizer moduleKey="vehicle_master" />
          <button
            type="button"
            onClick={handleExportVehiclesCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            disabled={exportingXlsx}
            onClick={handleExportVehicleDriverXlsx}
            title="Download Excel workbook with Vehicle-Driver Master & Assignment Dates"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{exportingXlsx ? 'Exporting...' : 'Vehicle-Driver .xlsx'}</span>
          </button>
          {hasPermission('masters.write') && (
            <button
              type="button"
              onClick={() => setDocTypesModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Document Types</span>
            </button>
          )}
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
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Vehicle</span>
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
          suggestions={vehicleSuggestions}
          placeholder="Type 2+ chars to search vehicle no., owner, type, or FASTag ID..."
          className="flex-1 max-w-md"
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            {(
              [
                { key: 'all', label: 'All Fleet' },
                { key: 'owned', label: 'Own Fleet' },
                { key: 'market', label: 'Market / Attached' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setOwnershipFilter(opt.key)}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  ownershipFilter === opt.key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
          >
            <option value="all">All Lifecycle Stages</option>
            {VEHICLE_STATUS_LIFECYCLE.map((st) => (
              <option key={st.key} value={st.key}>
                {st.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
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
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={visibleVehicleCols.length + 1} className="py-8 text-center text-slate-400">
                    Loading fleet...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleVehicleCols.length + 1} className="py-10 text-center text-slate-500 dark:text-slate-400">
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
                              className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 hover:underline cursor-pointer text-left block"
                              title={`Click to edit vehicle ${v.registrationNumber}`}
                            >
                              {v.registrationNumber}
                            </button>
                            <div className="text-slate-500 dark:text-slate-400">{v.vehicleType}</div>
                          </td>
                        );
                      case 'ownerCapacity':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="text-slate-800 dark:text-slate-200">
                              {v.ownerName}
                              {v.marketVendorId && supplierMap.get(v.marketVendorId) && (
                                <span className="ml-1 text-[11px] text-indigo-700 dark:text-indigo-400">
                                  ({supplierMap.get(v.marketVendorId)})
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500 dark:text-slate-400 capitalize">
                              {v.ownershipType === 'owned' ? 'Own Fleet' : v.ownershipType.replace('_', ' ')} ·{' '}
                              {Number(v.capacityMt).toFixed(1)} MT · {v.fuelType}
                            </div>
                          </td>
                        );
                      case 'mileageCategory': {
                        const catMeta = getTollCategoryMeta(
                          v.tollCategory || inferTollCategoryFromVehicleType(v.vehicleType)
                        );
                        const hasMileage = Boolean(v.loadedMileageKmpl || v.emptyMileageKmpl);
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} whitespace-nowrap`}>
                            <div className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                              {hasMileage ? (
                                <>
                                  <span>L: {v.loadedMileageKmpl || '-'}</span>
                                  <span className="text-slate-400 mx-1">·</span>
                                  <span>E: {v.emptyMileageKmpl || '-'}</span>
                                  <span className="text-[10px] text-slate-500 ml-1">km/L</span>
                                </>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500 text-[11px] font-sans">Not set</span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {catMeta.shortLabel}
                            </div>
                          </td>
                        );
                      }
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
                              <span className="text-slate-400 dark:text-slate-500">P:</span>
                              <ExpiryCell date={v.permitExpiry} />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-slate-400 dark:text-slate-500">PUC:</span>
                              <ExpiryCell date={v.pucExpiry} />
                            </div>
                          </td>
                        );
                      case 'fastag':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="font-mono text-slate-800 dark:text-slate-200">{v.fastagId || '-'}</div>
                            <div className="text-slate-500 dark:text-slate-400">{v.fastagBank || 'HDFC Bank'}</div>
                          </td>
                        );
                      case 'fuelType':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} uppercase font-mono text-slate-700 dark:text-slate-300`}>
                            {v.fuelType}
                          </td>
                        );
                      case 'status': {
                        const normalized = normalizeVehicleStatus(v.status);
                        const meta = getVehicleStatusMeta(normalized);
                        const toneClass =
                          meta.tone === 'emerald'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : meta.tone === 'blue' || meta.tone === 'indigo'
                            ? 'text-blue-700 dark:text-blue-400'
                            : meta.tone === 'amber'
                            ? 'text-amber-700 dark:text-amber-400'
                            : meta.tone === 'sky' || meta.tone === 'violet'
                            ? 'text-sky-700 dark:text-sky-400'
                            : meta.tone === 'rose'
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400';
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} whitespace-nowrap`}>
                            {hasPermission('masters.write') ? (
                              <select
                                value={normalized}
                                disabled={updatingStatusId === v.id}
                                onChange={(e) =>
                                  handleQuickStatusChange(v.id, e.target.value as VehicleStatusKey)
                                }
                                className={`text-xs font-medium bg-transparent border border-slate-200 dark:border-slate-700 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-blue-600 cursor-pointer ${toneClass}`}
                              >
                                {VEHICLE_STATUS_LIFECYCLE.map((st) => (
                                  <option
                                    key={st.key}
                                    value={st.key}
                                    className="text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900"
                                  >
                                    {st.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className={`font-medium ${toneClass}`}>{meta.label}</span>
                            )}
                          </td>
                        );
                      }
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
                              v.customFields?.[colKey],
                              undefined,
                              v.customFields?.[`${colKey}__label`]
                            )}
                          </td>
                        );
                    }
                  };
                  return (
                    <tr key={v.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                      {visibleVehicleCols.map((col, idx) => renderVehicleCell(col, idx))}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(v, 'docs_expiry')}
                        title={`Open Docs. Expiry & PDFs for ${v.registrationNumber}`}
                        className="p-1.5 text-teal-600 dark:text-teal-400 hover:text-teal-800 dark:hover:text-teal-300 cursor-pointer"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(v, 'loan')}
                        title={`Open Vehicle Loans & Auto-Debit EMIs for ${v.registrationNumber}`}
                        className="p-1.5 text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                      >
                        <Landmark className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrintTarget(v)}
                        title={`Print ${v.registrationNumber} profile`}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-indigo-700 dark:hover:text-indigo-400 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {hasPermission('masters.write') && (
                        <button type="button" onClick={() => openEdit(v, 'details')} className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {hasPermission('masters.delete') && (
                        <button type="button" onClick={() => setDeleteTarget(v)} className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer">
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
          <div
            className={`w-full ${
              (drawerTab === 'docs_expiry' || drawerTab === 'loan') && editingId
                ? 'max-w-6xl'
                : 'max-w-xl'
            } bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 p-6 flex flex-col transition-[max-width] duration-150`}
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  {editingId
                    ? `Vehicle — ${form.registrationNumber || 'Edit Vehicle'}`
                    : 'Register New Vehicle'}
                </h2>
                {editingId && form.vehicleType && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {form.vehicleType} · {form.ownerName}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {drawerTab === 'details' && (
                  <AiOcrButton compact label="AI OCR Scan" onClick={() => setOcrOpen(true)} />
                )}
                <button type="button" onClick={() => setDrawerOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {editingId && (
              <div className="mt-3 flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDrawerTab('details')}
                  className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    drawerTab === 'details'
                      ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Vehicle Profile
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('docs_expiry')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    drawerTab === 'docs_expiry'
                      ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>Docs. Expiry</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('loan')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    drawerTab === 'loan'
                      ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>Loan</span>
                </button>
              </div>
            )}

            {drawerTab === 'docs_expiry' && editingId ? (
              <div className="mt-4 flex-1">
                <VehicleDocsExpiryTab
                  vehicleId={editingId}
                  canWrite={hasPermission('masters.write')}
                  onSaved={() => {
                    void loadData();
                  }}
                />
              </div>
            ) : drawerTab === 'loan' && editingId ? (
              <div className="mt-4 flex-1">
                <VehicleLoansTab
                  vehicleId={editingId}
                  canWrite={hasPermission('masters.write')}
                  canDelete={hasPermission('masters.delete')}
                  onChanged={() => {
                    void loadData();
                  }}
                />
              </div>
            ) : (
              <>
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
                config={editingId ? vehicleTemplate.editConfig : vehicleTemplate.entryConfig}
                moduleKey="vehicle_master"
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
                          onChange={(val) => {
                            const matchedRef = vehicleTypeRefs.find(
                              (r) => r.name.trim().toLowerCase() === val.trim().toLowerCase()
                            );
                            const inferredCat =
                              (matchedRef?.meta?.defaultTollCategory as string) ||
                              inferTollCategoryFromVehicleType(val);
                            setForm((prev) => ({
                              ...prev,
                              vehicleType: val,
                              loadedMileageKmpl:
                                prev.loadedMileageKmpl ||
                                (matchedRef?.meta?.defaultLoadedMileage
                                  ? String(matchedRef.meta.defaultLoadedMileage)
                                  : prev.loadedMileageKmpl),
                              emptyMileageKmpl:
                                prev.emptyMileageKmpl ||
                                (matchedRef?.meta?.defaultEmptyMileage
                                  ? String(matchedRef.meta.defaultEmptyMileage)
                                  : prev.emptyMileageKmpl),
                              tollCategory: prev.tollCategory || inferredCat,
                            }));
                          }}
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
                    case 'loadedMileageKmpl':
                      return (
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          max="30"
                          value={form.loadedMileageKmpl}
                          onChange={(e) => setForm({ ...form, loadedMileageKmpl: e.target.value })}
                          placeholder={field.placeholder || 'e.g. 3.20'}
                          style={style}
                          className={`${inputClassName} font-mono tabular-nums`}
                        />
                      );
                    case 'emptyMileageKmpl':
                      return (
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          max="35"
                          value={form.emptyMileageKmpl}
                          onChange={(e) => setForm({ ...form, emptyMileageKmpl: e.target.value })}
                          placeholder={field.placeholder || 'e.g. 4.40'}
                          style={style}
                          className={`${inputClassName} font-mono tabular-nums`}
                        />
                      );
                    case 'tollCategory':
                      return (
                        <select
                          value={form.tollCategory}
                          onChange={(e) => setForm({ ...form, tollCategory: e.target.value })}
                          style={style}
                          className={inputClassName}
                        >
                          {VEHICLE_TOLL_CATEGORIES.map((cat) => (
                            <option key={cat.value} value={cat.value}>
                              {cat.label}
                            </option>
                          ))}
                        </select>
                      );
                    case 'status':
                      return (
                        <select
                          value={normalizeVehicleStatus(form.status)}
                          onChange={(e) => setForm({ ...form, status: e.target.value as VehicleStatusKey })}
                          style={style}
                          className={inputClassName}
                        >
                          {VEHICLE_STATUS_LIFECYCLE.map((st) => (
                            <option key={st.key} value={st.key}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                      );
                    default:
                      return null;
                  }
                }}
              />
              {form.ownershipType !== 'owned' && (
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    Market / Attached Vehicle Owner Link
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Linked Market Vendor / Supplier (for Bhada Challan &amp; TDS Settlement)
                    </label>
                    <SearchableSelect
                      options={marketVendorOptions}
                      value={form.marketVendorId}
                      onChange={(val) => {
                        const matchedSup = suppliers.find((s) => String(s.id) === val);
                        setForm((prev) => ({
                          ...prev,
                          marketVendorId: val,
                          ownerName: matchedSup && !prev.ownerName ? matchedSup.supplierName : prev.ownerName,
                        }));
                      }}
                      placeholder="Type 2+ chars to link market vehicle vendor..."
                    />
                  </div>
                </div>
              )}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button type="button" onClick={() => setDrawerOpen(false)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer">
                  {saving ? 'Saving...' : 'Save Vehicle'}
                </button>
              </div>
            </form>
              </>
            )}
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

      {docTypesModalOpen && (
        <VehicleDocTypesModal onClose={() => setDocTypesModalOpen(false)} />
      )}
    </div>
  );
}
