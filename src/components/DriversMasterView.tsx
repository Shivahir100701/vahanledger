import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Download, FileSpreadsheet, History, Link2, Pencil, Plus, Printer, Trash2, Unlink, X } from 'lucide-react';
import {
  apiDownloadBlob,
  apiRequest,
  CsvColumnDef,
  daysUntilDate,
  exportStructuredCsv,
  formatCustomFieldCellValue,
  formatINR,
  getCustomFieldCsvValue,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { ConfirmModal } from './ConfirmModal';
import { VehicleRow } from './VehiclesMasterView';
import { AiOcrButton, AiOcrScannerModal, OcrExtractedRecord } from './AiOcrScannerModal';
import { SearchableSelect } from './SearchableSelect';
import { SuggestFilterInput } from './SuggestFilterInput';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import { getCompanyBranding } from '../lib/branding';
import { QuickAddMasterModal } from './QuickAddMasterModal';
import { ListColumnCustomizer } from './ListColumnCustomizer';
import { DriverSalaryModule } from './DriverSalaryModule';

export interface DriverRow {
  id: number;
  fullName: string;
  fatherName: string;
  mobile: string;
  address: string | null;
  licenceNumber: string;
  licenceExpiry: string | null;
  joiningDate: string | null;
  salaryType: 'per_trip' | 'per_km' | 'per_day' | 'fixed_monthly' | 'custom';
  salaryRate: string;
  openingBalance: string;
  advanceBalance: string;
  assignedVehicleId: number | null;
  vehicleAssignedFrom: string | null;
  vehicleAssignedTo: string | null;
  documentNotes: string | null;
  status: 'active' | 'on_trip' | 'on_leave' | 'inactive';
  customFields?: Record<string, unknown> | null;
}

export interface DriverVehicleAssignmentRow {
  id: number;
  companyId: number;
  driverId: number;
  vehicleId: number;
  assignedDate: string;
  unassignedDate: string | null;
  remarks: string | null;
  createdAt: string;
}

const emptyDriver = {
  fullName: '',
  fatherName: '',
  mobile: '',
  address: '',
  licenceNumber: '',
  licenceExpiry: '',
  joiningDate: '',
  salaryType: 'per_trip' as DriverRow['salaryType'],
  salaryRate: '4200',
  openingBalance: '0',
  advanceBalance: '0',
  documentNotes: '',
  status: 'active' as DriverRow['status'],
};

export function DriversMasterView({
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
  const driverTemplate = getModuleConfig('driver_master');
  const visibleDriverCols = useMemo(
    () => getListColumns('driver_master').filter((c) => c.visible),
    [getListColumns]
  );
  const branding = useMemo(
    () => (erp?.activeCompany.id ? getCompanyBranding(erp.activeCompany.id) : {}),
    [erp?.activeCompany.id]
  );
  const today = new Date().toISOString().slice(0, 10);

  const [subTab, setSubTab] = useState<'directory' | 'vehicle_rates' | 'settlements'>('directory');
  const [rows, setRows] = useState<DriverRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [assignments, setAssignments] = useState<DriverVehicleAssignmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [checkDate, setCheckDate] = useState<string>(today);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyDriver);
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DriverRow | null>(null);
  const [printTarget, setPrintTarget] = useState<DriverRow | null>(null);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrBanner, setOcrBanner] = useState<string | null>(null);
  const [condBlockErrors, setCondBlockErrors] = useState<string[]>([]);

  // List-page Assign / Unassign / History modals
  const [assignTarget, setAssignTarget] = useState<DriverRow | null>(null);
  const [assignForm, setAssignForm] = useState({ vehicleId: '', assignedDate: today, remarks: '' });
  const [assignError, setAssignError] = useState<string | null>(null);

  const [unassignTarget, setUnassignTarget] = useState<DriverRow | null>(null);
  const [unassignForm, setUnassignForm] = useState({ unassignedDate: today, remarks: '' });
  const [unassignError, setUnassignError] = useState<string | null>(null);

  const [historyTarget, setHistoryTarget] = useState<DriverRow | null>(null);
  const [quickAddVehOpen, setQuickAddVehOpen] = useState(false);
  const [quickAddVehSearch, setQuickAddVehSearch] = useState<string | undefined>(undefined);
  const [exportingXlsx, setExportingXlsx] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [dRes, vRes, aRes] = await Promise.all([
        apiRequest<DriverRow[]>('/api/masters/drivers'),
        apiRequest<VehicleRow[]>('/api/masters/vehicles'),
        apiRequest<DriverVehicleAssignmentRow[]>('/api/masters/driver-assignments'),
      ]);
      setRows(dRes);
      setVehicles(vRes);
      setAssignments(aRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load drivers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  const vehicleMap = useMemo(
    () => new Map(vehicles.map((v) => [v.id, v.registrationNumber])),
    [vehicles]
  );

  const driverMap = useMemo(
    () => new Map(rows.map((d) => [d.id, `${d.fullName} S/o ${d.fatherName}`])),
    [rows]
  );

  const activeAssignmentByDriver = useMemo(() => {
    const map = new Map<number, DriverVehicleAssignmentRow>();
    for (const a of assignments) {
      if (!a.unassignedDate && !map.has(a.driverId)) {
        map.set(a.driverId, a);
      }
    }
    return map;
  }, [assignments]);

  const activeDriverByVehicle = useMemo(() => {
    const map = new Map<number, DriverVehicleAssignmentRow>();
    for (const a of assignments) {
      if (!a.unassignedDate && !map.has(a.vehicleId)) {
        map.set(a.vehicleId, a);
      }
    }
    return map;
  }, [assignments]);

  const getAssignmentForDriverOnDate = useCallback(
    (driver: DriverRow, dateStr: string): DriverVehicleAssignmentRow | null => {
      if (!dateStr) {
        return activeAssignmentByDriver.get(driver.id) || null;
      }
      const driverMatches = assignments.filter(
        (a) =>
          a.driverId === driver.id &&
          a.assignedDate <= dateStr &&
          (!a.unassignedDate || dateStr <= a.unassignedDate)
      );
      if (driverMatches.length > 0) {
        return driverMatches[0];
      }
      if (
        driver.assignedVehicleId &&
        (!driver.vehicleAssignedFrom || driver.vehicleAssignedFrom <= dateStr) &&
        (!driver.vehicleAssignedTo || dateStr <= driver.vehicleAssignedTo)
      ) {
        return {
          id: -driver.id,
          companyId: 0,
          driverId: driver.id,
          vehicleId: driver.assignedVehicleId,
          assignedDate: driver.vehicleAssignedFrom || driver.joiningDate || dateStr,
          unassignedDate: driver.vehicleAssignedTo,
          remarks: null,
          createdAt: '',
        };
      }
      return null;
    },
    [assignments, activeAssignmentByDriver]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((d) => {
      const activeAssign = getAssignmentForDriverOnDate(d, checkDate);
      const vehReg = activeAssign ? (vehicleMap.get(activeAssign.vehicleId) || '').toLowerCase() : '';
      return (
        d.fullName.toLowerCase().includes(q) ||
        d.fatherName.toLowerCase().includes(q) ||
        d.mobile.includes(q) ||
        d.licenceNumber.toLowerCase().includes(q) ||
        vehReg.includes(q)
      );
    });
  }, [rows, search, checkDate, getAssignmentForDriverOnDate, vehicleMap]);

  const vehicleOptions = useMemo(
    () =>
      vehicles.map((v) => {
        const activeOnVeh = activeDriverByVehicle.get(v.id);
        const busyLabel = activeOnVeh
          ? `Assigned to ${driverMap.get(activeOnVeh.driverId) || 'Driver'} since ${activeOnVeh.assignedDate}`
          : `${v.vehicleType} · Available`;
        return {
          value: String(v.id),
          label: v.registrationNumber,
          subLabel: busyLabel,
        };
      }),
    [vehicles, activeDriverByVehicle, driverMap]
  );

  const openCreate = () => {
    setEditingId(null);
    setError(null);
    setOcrBanner(null);
    setCondBlockErrors([]);
    setCustomFields({});
    setForm(emptyDriver);
    setDrawerOpen(true);
  };

  const driverSuggestions = useMemo(
    () =>
      rows.map((d) => {
        const activeAssign = activeAssignmentByDriver.get(d.id);
        const vehReg = activeAssign ? vehicleMap.get(activeAssign.vehicleId) : undefined;
        return {
          value: d.fullName,
          label: `${d.fullName} S/o ${d.fatherName}`,
          subLabel: [vehReg, d.mobile, d.licenceNumber].filter(Boolean).join(' · '),
        };
      }),
    [rows, activeAssignmentByDriver, vehicleMap]
  );

  const openEdit = useCallback((d: DriverRow) => {
    setSubTab('directory');
    setEditingId(d.id);
    setError(null);
    setOcrBanner(null);
    setCondBlockErrors([]);
    setCustomFields(d.customFields && typeof d.customFields === 'object' ? d.customFields : {});
    setForm({
      fullName: d.fullName,
      fatherName: d.fatherName,
      mobile: d.mobile,
      address: d.address || '',
      licenceNumber: d.licenceNumber,
      licenceExpiry: d.licenceExpiry || '',
      joiningDate: d.joiningDate || '',
      salaryType: d.salaryType,
      salaryRate: d.salaryRate,
      openingBalance: d.openingBalance,
      advanceBalance: d.advanceBalance,
      documentNotes: d.documentNotes || '',
      status: d.status,
    });
    setDrawerOpen(true);
  }, []);

  useEffect(() => {
    if ((targetId || targetIdentifier) && rows.length > 0) {
      const match = rows.find(
        (d) =>
          (targetId && d.id === targetId) ||
          (targetIdentifier &&
            (d.fullName.toLowerCase() === targetIdentifier.toLowerCase() ||
              d.licenceNumber.toUpperCase() === targetIdentifier.toUpperCase()))
      );
      if (match) {
        openEdit(match);
        onTargetHandled?.();
      }
    }
  }, [targetId, targetIdentifier, rows, openEdit, onTargetHandled]);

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

  const applyOcrDriver = (rec: OcrExtractedRecord) => {
    const f = rec.fields || {};
    setForm((prev) => ({
      ...prev,
      fullName: f.fullName ? String(f.fullName) : prev.fullName,
      fatherName: f.fatherName ? String(f.fatherName) : prev.fatherName,
      mobile: f.mobile ? String(f.mobile) : prev.mobile,
      address: f.address ? String(f.address) : prev.address,
      licenceNumber: f.licenceNumber ? String(f.licenceNumber).toUpperCase() : prev.licenceNumber,
      licenceExpiry: f.licenceExpiry ? String(f.licenceExpiry) : prev.licenceExpiry,
      joiningDate: f.joiningDate ? String(f.joiningDate) : prev.joiningDate,
      documentNotes: f.documentNotes ? String(f.documentNotes) : prev.documentNotes,
    }));
    setOcrBanner(`AI OCR applied from ${rec.sourceFileName}. Review fields and save.`);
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
        await apiRequest(`/api/masters/drivers/${editingId}`, { method: 'PUT', body: payload });
      } else {
        await apiRequest('/api/masters/drivers', { method: 'POST', body: payload });
      }
      setDrawerOpen(false);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save driver');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setSaving(true);
      await apiRequest(`/api/masters/drivers/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not delete driver');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const openAssignModal = (d: DriverRow) => {
    setAssignTarget(d);
    setAssignError(null);
    setAssignForm({
      vehicleId: '',
      assignedDate: checkDate || today,
      remarks: '',
    });
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget) return;
    if (!assignForm.vehicleId) {
      setAssignError('Please select a vehicle.');
      return;
    }
    if (!assignForm.assignedDate) {
      setAssignError('Please select an assign date.');
      return;
    }
    try {
      setSaving(true);
      setAssignError(null);
      await apiRequest(`/api/masters/drivers/${assignTarget.id}/assign-vehicle`, {
        method: 'POST',
        body: {
          vehicleId: Number(assignForm.vehicleId),
          assignedDate: assignForm.assignedDate,
          remarks: assignForm.remarks.trim() || null,
        },
      });
      setAssignTarget(null);
      await loadData();
    } catch (err: any) {
      setAssignError(err?.message || 'Could not assign vehicle');
    } finally {
      setSaving(false);
    }
  };

  const openUnassignModal = (d: DriverRow) => {
    const active = activeAssignmentByDriver.get(d.id);
    const minDate = active?.assignedDate || d.vehicleAssignedFrom || '';
    const defaultDate = checkDate && (!minDate || checkDate >= minDate) ? checkDate : today;
    setUnassignTarget(d);
    setUnassignError(null);
    setUnassignForm({
      unassignedDate: minDate && defaultDate < minDate ? minDate : defaultDate,
      remarks: '',
    });
  };

  const handleUnassignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unassignTarget) return;
    if (!unassignForm.unassignedDate) {
      setUnassignError('Please select an unassign date.');
      return;
    }
    try {
      setSaving(true);
      setUnassignError(null);
      await apiRequest(`/api/masters/drivers/${unassignTarget.id}/unassign-vehicle`, {
        method: 'POST',
        body: {
          unassignedDate: unassignForm.unassignedDate,
          remarks: unassignForm.remarks.trim() || null,
        },
      });
      setUnassignTarget(null);
      await loadData();
    } catch (err: any) {
      setUnassignError(err?.message || 'Could not unassign vehicle');
    } finally {
      setSaving(false);
    }
  };

  const historyAssignments = useMemo(() => {
    if (!historyTarget) return [];
    return assignments.filter((a) => a.driverId === historyTarget.id);
  }, [assignments, historyTarget]);

  const handleExportDriversCsv = () => {
    const csvCols: CsvColumnDef<DriverRow>[] = [];
    for (const col of visibleDriverCols) {
      switch (col.key) {
        case 'driverFather':
          csvCols.push(
            { label: 'Driver Name', value: (d) => d.fullName },
            { label: "Father's Name (S/o)", value: (d) => d.fatherName },
            { label: 'Address', value: (d) => d.address || '' }
          );
          break;
        case 'mobile':
          csvCols.push({ label: col.label, value: (d) => d.mobile });
          break;
        case 'assignedVehicle':
          csvCols.push({
            label: checkDate ? `${col.label} (${checkDate})` : col.label,
            value: (d) => {
              const a = getAssignmentForDriverOnDate(d, checkDate);
              if (!a) return checkDate ? `Unassigned on ${checkDate}` : 'Unassigned';
              const reg = vehicleMap.get(a.vehicleId) || '';
              return `${reg} (${a.assignedDate} to ${a.unassignedDate || 'Active'})`;
            },
          });
          break;
        case 'licenceExpiry':
          csvCols.push(
            { label: 'Driving Licence No.', value: (d) => d.licenceNumber },
            { label: 'Licence Expiry', value: (d) => d.licenceExpiry || '' }
          );
          break;
        case 'salaryAdvance':
          csvCols.push(
            { label: 'Salary Basis', value: (d) => d.salaryType.replace(/_/g, ' ') },
            { label: 'Salary Rate (₹)', value: (d) => d.salaryRate },
            { label: 'Advance Balance (₹)', value: (d) => d.advanceBalance }
          );
          break;
        case 'joiningDate':
          csvCols.push({ label: col.label, value: (d) => d.joiningDate || '' });
          break;
        case 'status':
          csvCols.push({ label: col.label, value: (d) => d.status.replace(/_/g, ' ') });
          break;
        default:
          if (col.isCustom || col.key.startsWith('cf_')) {
            csvCols.push({
              key: col.key,
              label: col.label,
              value: (d) => getCustomFieldCsvValue(d.customFields, col.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('driver_master', filtered as any[], csvCols as any[]);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">Drivers &amp; Salary Management</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Driver Master (S/o Father&apos;s Name &amp; Vehicle Assignments) · Vehicle Daily Salary Rates · Driver Salary Settlements
          </p>
        </div>
        {subTab === 'directory' && (
          <div className="flex items-center gap-2 flex-wrap">
            <ListColumnCustomizer moduleKey="driver_master" />
            <button
              type="button"
              onClick={handleExportDriversCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              disabled={exportingXlsx}
              onClick={handleExportVehicleDriverXlsx}
              title="Export Vehicle-Driver Master & Assignment Dates to Excel (.xlsx)"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{exportingXlsx ? 'Exporting...' : 'Vehicle-Driver .xlsx'}</span>
            </button>
            {hasPermission('masters.write') && (
              <>
                <AiOcrButton
                  label="AI OCR DL / ID"
                  onClick={() => {
                    if (!drawerOpen) {
                      setEditingId(null);
                      setForm(emptyDriver);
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
                  <span>Add Driver</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            { key: 'directory', label: `Drivers Directory (${rows.length})` },
            { key: 'vehicle_rates', label: 'Vehicle Salary Rate Master' },
            { key: 'settlements', label: 'Driver Settlement & Payout' },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSubTab(t.key)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              subTab === t.key
                ? 'bg-slate-900 dark:bg-[var(--vl-accent)] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab !== 'directory' ? (
        <DriverSalaryModule
          mode={subTab === 'vehicle_rates' ? 'rates' : 'settlements'}
          companyId={erp?.activeCompany.id}
          companyName={erp?.activeCompany.name}
          drivers={rows}
          vehicles={vehicles}
          canWrite={hasPermission('masters.write')}
          canDelete={hasPermission('masters.delete')}
          onDriversUpdated={loadData}
        />
      ) : (
        <>
          {error && !drawerOpen && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">{error}</div>
          )}

          <div className="bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SuggestFilterInput
          value={search}
          onChange={setSearch}
          suggestions={driverSuggestions}
          placeholder="Type 2+ chars to search driver, father's name, mobile, DL, or vehicle no..."
          className="flex-1 max-w-md"
        />
        <div className="flex items-center gap-2 flex-wrap">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
            <Calendar className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
            <span>Check Vehicle Assigned On Date:</span>
          </label>
          <input
            type="date"
            value={checkDate}
            onChange={(e) => setCheckDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          {checkDate !== today && (
            <button
              type="button"
              onClick={() => setCheckDate(today)}
              className="px-2 py-1.5 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Today
            </button>
          )}
          {checkDate && (
            <button
              type="button"
              onClick={() => setCheckDate('')}
              className="px-2 py-1.5 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                {visibleDriverCols.map((col, idx) => (
                  <th
                    key={col.key}
                    className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                    }`}
                  >
                    {col.key === 'assignedVehicle' && checkDate
                      ? `${col.label} (${checkDate})`
                      : col.label}
                  </th>
                ))}
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={visibleDriverCols.length + 1} className="py-8 text-center text-slate-400">
                    Loading drivers...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleDriverCols.length + 1} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No drivers registered yet.
                  </td>
                </tr>
              ) : (
                filtered.map((d) => {
                  const dlDays = daysUntilDate(d.licenceExpiry);
                  const dateAssignment = getAssignmentForDriverOnDate(d, checkDate);
                  const currentActive = activeAssignmentByDriver.get(d.id);
                  const hasCurrentVehicle = Boolean(currentActive || d.assignedVehicleId);
                  const driverAssignCount = assignments.filter((a) => a.driverId === d.id).length;

                  const renderDriverCell = (col: (typeof visibleDriverCols)[number], idx: number) => {
                    const colKey = col.key;
                    const pad = idx === 0 ? 'px-4' : 'px-3';
                    switch (colKey) {
                      case 'driverFather':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {d.fullName} <span className="font-normal text-slate-500 dark:text-slate-400">S/o</span> {d.fatherName}
                            </div>
                            <div className="text-slate-500 dark:text-slate-400">{d.address || '-'}</div>
                          </td>
                        );
                      case 'mobile':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap`}>
                            {d.mobile}
                          </td>
                        );
                      case 'assignedVehicle':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="flex flex-wrap items-center gap-2">
                              <div>
                                {dateAssignment ? (
                                  <>
                                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                      {vehicleMap.get(dateAssignment.vehicleId) || `Vehicle #${dateAssignment.vehicleId}`}
                                    </div>
                                    <div className="font-mono text-[11px] text-blue-700 dark:text-blue-400">
                                      {dateAssignment.assignedDate}{' '}
                                      {dateAssignment.unassignedDate ? `to ${dateAssignment.unassignedDate}` : '→ Active'}
                                    </div>
                                  </>
                                ) : (
                                  <span className="text-slate-400 dark:text-slate-500 italic">
                                    {checkDate ? `Unassigned on ${checkDate}` : 'Unassigned'}
                                  </span>
                                )}
                                {checkDate &&
                                  currentActive &&
                                  (!dateAssignment || currentActive.vehicleId !== dateAssignment.vehicleId) && (
                                    <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                                      Live now: {vehicleMap.get(currentActive.vehicleId)} (since {currentActive.assignedDate})
                                    </div>
                                  )}
                              </div>
                            </div>
                          </td>
                        );
                      case 'licenceExpiry':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad}`}>
                            <div className="font-mono text-slate-900 dark:text-slate-100">{d.licenceNumber}</div>
                            <div
                              className={`font-mono text-[11px] ${
                                dlDays !== null && dlDays < 0
                                  ? 'text-red-700 dark:text-red-400 font-semibold'
                                  : dlDays !== null && dlDays <= 30
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {d.licenceExpiry ? `Exp ${d.licenceExpiry}` : 'No expiry date'}
                            </div>
                          </td>
                        );
                      case 'salaryAdvance':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums`}>
                            <div className="text-slate-900 dark:text-slate-100">
                              {formatINR(d.salaryRate)} ({d.salaryType.replace('_', ' ')})
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">Adv: {formatINR(d.advanceBalance)}</div>
                          </td>
                        );
                      case 'joiningDate':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap`}>
                            {d.joiningDate || '-'}
                          </td>
                        );
                      case 'status':
                        return (
                          <td key={colKey} className={`py-2.5 ${pad} capitalize font-medium text-slate-700 dark:text-slate-300`}>
                            {d.status.replace('_', ' ')}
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
                              d.customFields?.[colKey],
                              undefined,
                              d.customFields?.[`${colKey}__label`]
                            )}
                          </td>
                        );
                    }
                  };

                  return (
                    <tr key={d.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                      {visibleDriverCols.map((col, idx) => renderDriverCell(col, idx))}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {hasPermission('masters.write') && !hasCurrentVehicle && (
                            <button
                              type="button"
                              onClick={() => openAssignModal(d)}
                              title="Assign Vehicle with Date"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 cursor-pointer"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>Assign Vehicle</span>
                            </button>
                          )}
                          {hasPermission('masters.write') && hasCurrentVehicle && (
                            <button
                              type="button"
                              onClick={() => openUnassignModal(d)}
                              title="Unassign Current Vehicle with Date"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 cursor-pointer"
                            >
                              <Unlink className="w-3 h-3" />
                              <span>Unassign Vehicle</span>
                            </button>
                          )}
                          {driverAssignCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setHistoryTarget(d)}
                              title="View Vehicle Assignment History"
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-indigo-700 dark:hover:text-indigo-400 cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPrintTarget(d)}
                            title="Print Driver KYC Dossier"
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-indigo-700 dark:hover:text-indigo-400 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {hasPermission('masters.write') && (
                            <button
                              type="button"
                              onClick={() => openEdit(d)}
                              title="Edit Driver"
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {hasPermission('masters.delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(d)}
                              title="Delete Driver"
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Driver Drawer (NO vehicle assignment during creating time) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 dark:bg-slate-950/75">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {editingId ? 'Edit Driver' : 'Register New Driver'}
              </h2>
              <div className="flex items-center gap-2">
                <AiOcrButton compact label="AI OCR DL" onClick={() => setOcrOpen(true)} />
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
                config={editingId ? driverTemplate.editConfig : driverTemplate.entryConfig}
                moduleKey="driver_master"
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
                    case 'fullName':
                      return (
                        <input
                          required={field.required}
                          value={form.fullName}
                          onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                          placeholder={field.placeholder || 'Ramesh Yadav'}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    case 'fatherName':
                      return (
                        <input
                          required={field.required}
                          value={form.fatherName}
                          onChange={(e) => setForm({ ...form, fatherName: e.target.value })}
                          placeholder={field.placeholder || 'Shivprasad Yadav'}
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
                    case 'joiningDate':
                      return (
                        <input
                          type="date"
                          value={form.joiningDate}
                          onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'licenceNumber':
                      return (
                        <input
                          required={field.required}
                          value={form.licenceNumber}
                          onChange={(e) => setForm({ ...form, licenceNumber: e.target.value.toUpperCase() })}
                          style={style}
                          className={`${inputClassName} font-mono uppercase`}
                        />
                      );
                    case 'licenceExpiry':
                      return (
                        <input
                          type="date"
                          value={form.licenceExpiry}
                          onChange={(e) => setForm({ ...form, licenceExpiry: e.target.value })}
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'salaryType':
                      return (
                        <select
                          value={form.salaryType}
                          onChange={(e) => setForm({ ...form, salaryType: e.target.value as any })}
                          style={style}
                          className={inputClassName}
                        >
                          <option value="per_trip">Per Trip</option>
                          <option value="per_km">Per Kilometre</option>
                          <option value="per_day">Per Day</option>
                          <option value="fixed_monthly">Fixed Monthly</option>
                          <option value="custom">Custom Rate</option>
                        </select>
                      );
                    case 'salaryRate':
                      return (
                        <input
                          type="number"
                          step="0.01"
                          value={form.salaryRate}
                          onChange={(e) => setForm({ ...form, salaryRate: e.target.value })}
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
                    case 'advanceBalance':
                      return (
                        <input
                          type="number"
                          step="0.01"
                          value={form.advanceBalance}
                          onChange={(e) => setForm({ ...form, advanceBalance: e.target.value })}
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
                          <option value="active">Active</option>
                          <option value="on_trip">On Trip</option>
                          <option value="on_leave">On Leave</option>
                          <option value="inactive">Inactive</option>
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
                    case 'documentNotes':
                      return (
                        <input
                          value={form.documentNotes}
                          onChange={(e) => setForm({ ...form, documentNotes: e.target.value })}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    default:
                      return null;
                  }
                }}
              />
              {!editingId && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                  Vehicle assignment is managed from the Driver Master list page using <strong>Assign Vehicle</strong> / <strong>Unassign Vehicle</strong> with dates.
                </div>
              )}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button type="button" onClick={() => setDrawerOpen(false)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer">
                  {saving ? 'Saving...' : 'Save Driver'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Vehicle Modal (from Driver Master List Page) */}
      {assignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/75 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">Assign Vehicle to Driver</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {assignTarget.fullName} S/o {assignTarget.fatherName}
                </p>
              </div>
              <button type="button" onClick={() => setAssignTarget(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            {assignError && (
              <div className="mt-3 p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300">
                {assignError}
              </div>
            )}
            <form onSubmit={handleAssignSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Select Vehicle *</label>
                <SearchableSelect
                  required
                  options={vehicleOptions}
                  value={assignForm.vehicleId}
                  onChange={(val) => setAssignForm({ ...assignForm, vehicleId: val })}
                  placeholder="Type 2+ chars to search vehicle..."
                  canQuickAdd={hasPermission('masters.write')}
                  onQuickAdd={(q) => {
                    setQuickAddVehSearch(q);
                    setQuickAddVehOpen(true);
                  }}
                  quickAddTitle="Quick Add Vehicle"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Assign Date *</label>
                <input
                  type="date"
                  required
                  value={assignForm.assignedDate}
                  onChange={(e) => setAssignForm({ ...assignForm, assignedDate: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Remarks (Optional)</label>
                <input
                  value={assignForm.remarks}
                  onChange={(e) => setAssignForm({ ...assignForm, remarks: e.target.value })}
                  placeholder="e.g., Handover at Kalamboli yard"
                  className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button type="button" onClick={() => setAssignTarget(null)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer">
                  {saving ? 'Assigning...' : 'Assign Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unassign Vehicle Modal (from Driver Master List Page) */}
      {unassignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/75 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">Unassign Vehicle</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {unassignTarget.fullName} S/o {unassignTarget.fatherName}
                </p>
              </div>
              <button type="button" onClick={() => setUnassignTarget(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            {unassignError && (
              <div className="mt-3 p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300">
                {unassignError}
              </div>
            )}
            <form onSubmit={handleUnassignSubmit} className="mt-4 space-y-4">
              {(() => {
                const active = activeAssignmentByDriver.get(unassignTarget.id);
                const vehId = active?.vehicleId || unassignTarget.assignedVehicleId;
                const since = active?.assignedDate || unassignTarget.vehicleAssignedFrom;
                return (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                    <div className="text-slate-500 dark:text-slate-400">Currently Assigned Vehicle</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {vehId ? vehicleMap.get(vehId) || `Vehicle #${vehId}` : '-'}
                    </div>
                    {since && (
                      <div className="font-mono text-[11px] text-blue-700 dark:text-blue-400">Assigned Since: {since}</div>
                    )}
                  </div>
                );
              })()}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Unassign Date *</label>
                <input
                  type="date"
                  required
                  min={activeAssignmentByDriver.get(unassignTarget.id)?.assignedDate || unassignTarget.vehicleAssignedFrom || undefined}
                  value={unassignForm.unassignedDate}
                  onChange={(e) => setUnassignForm({ ...unassignForm, unassignedDate: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Remarks (Optional)</label>
                <input
                  value={unassignForm.remarks}
                  onChange={(e) => setUnassignForm({ ...unassignForm, remarks: e.target.value })}
                  placeholder="e.g., Driver on leave / Vehicle shifted"
                  className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button type="button" onClick={() => setUnassignTarget(null)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 cursor-pointer">
                  {saving ? 'Unassigning...' : 'Unassign Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Driver Vehicle Assignment History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/75 p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">Vehicle Assignment History</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {historyTarget.fullName} S/o {historyTarget.fatherName}
                </p>
              </div>
              <button type="button" onClick={() => setHistoryTarget(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="mt-4 max-h-80 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                    <th className="py-2 px-3">Vehicle No</th>
                    <th className="py-2 px-3">Assigned Date</th>
                    <th className="py-2 px-3">Unassigned Date</th>
                    <th className="py-2 px-3">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {historyAssignments.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-400">No vehicle assignment history found.</td>
                    </tr>
                  ) : (
                    historyAssignments.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {vehicleMap.get(a.vehicleId) || `#${a.vehicleId}`}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">{a.assignedDate}</td>
                        <td className="py-2 px-3 font-mono">
                          {a.unassignedDate ? (
                            <span className="text-slate-700 dark:text-slate-300">{a.unassignedDate}</span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Active</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400">{a.remarks || '-'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setHistoryTarget(null)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                Close
              </button>
            </div>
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
                Driver KYC Print — {printTarget.fullName} S/o {printTarget.fatherName}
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
                      refBadge: printTarget.licenceNumber,
                      values: {
                        fullName: printTarget.fullName,
                        fatherName: printTarget.fatherName,
                        mobile: printTarget.mobile,
                        licenceNumber: printTarget.licenceNumber,
                        licenceExpiry: printTarget.licenceExpiry || '-',
                        joiningDate: printTarget.joiningDate || '-',
                        salaryType: printTarget.salaryType.replace('_', ' '),
                        salaryRate: printTarget.salaryRate,
                        advanceBalance: printTarget.advanceBalance,
                        status: printTarget.status.replace('_', ' '),
                        address: printTarget.address || '-',
                      },
                      customFields: printTarget.customFields || {},
                      printConfig: driverTemplate.printConfig,
                      fileName: `Driver_${printTarget.fullName.replace(/\s+/g, '_')}.pdf`,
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
                printConfig={driverTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                values={{
                  fullName: printTarget.fullName,
                  fatherName: printTarget.fatherName,
                  mobile: printTarget.mobile,
                  licenceNumber: printTarget.licenceNumber,
                  licenceExpiry: printTarget.licenceExpiry || '-',
                  joiningDate: printTarget.joiningDate || '-',
                  salaryType: printTarget.salaryType.replace('_', ' '),
                  salaryRate: printTarget.salaryRate,
                  advanceBalance: printTarget.advanceBalance,
                  status: printTarget.status.replace('_', ' '),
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
        title={`Delete driver ${deleteTarget?.fullName} S/o ${deleteTarget?.fatherName}?`}
        description="Drivers linked to LRs or diesel entries cannot be removed. Set status to Inactive instead."
        busy={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <AiOcrScannerModal
        open={ocrOpen}
        module="driver"
        title="AI OCR — Driving Licence & Driver KYC Scanner"
        subtitle="Upload Indian Driving Licence (front/back), Aadhaar, or KYC docs to auto-fill Driver Name, S/o Father's Name, DL Number & Expiry."
        onClose={() => setOcrOpen(false)}
        onApplyRecord={applyOcrDriver}
      />

      <QuickAddMasterModal
        open={quickAddVehOpen}
        masterKind="vehicle"
        initialSearchText={quickAddVehSearch}
        onClose={() => setQuickAddVehOpen(false)}
        onCreated={(created: VehicleRow) => {
          setVehicles((prev) => [created, ...prev.filter((v) => v.id !== created.id)]);
          setAssignForm((prev) => ({ ...prev, vehicleId: String(created.id) }));
        }}
      />
        </>
      )}
    </div>
  );
}
