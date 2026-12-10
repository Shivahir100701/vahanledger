import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Eye,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, CsvColumnDef, exportStructuredCsv, formatINR } from '../lib/api';
import { computeFinancialYearFromDate } from '../shared/lr-register-types';
import {
  numberToIndianRupeesWords,
  OwnerStatementRow,
  OwnerStatementTripDto,
  round2,
} from '../shared/erp-new-modules';
import { SearchableSelect } from './SearchableSelect';

interface VehicleOwnerMini {
  id: number;
  ownerName: string;
  companyName?: string | null;
  mobile?: string | null;
  pan?: string | null;
  tdsRate?: string | number | null;
}

interface OwnerStatementsPanelProps {
  companyId: number | undefined;
  company: {
    name?: string;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    pincode?: string | null;
    gstin?: string | null;
    pan?: string | null;
    phone?: string | null;
  } | null;
  vehicles: Array<{
    id: number;
    registrationNumber: string;
    vehicleType: string;
    ownershipType: string;
  }>;
  canWrite: boolean;
}

interface EditableOwnerTrip {
  lrId: string;
  vehicleId: string;
  tripDate: string;
  lrNumber: string;
  routeSummary: string;
  grossFreight: string;
  shortageDeduction: string;
  advanceDeduction: string;
  dieselDeduction: string;
  remarks: string;
}

export function OwnerStatementsPanel({
  companyId,
  company,
  vehicles,
  canWrite,
}: OwnerStatementsPanelProps) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [statements, setStatements] = useState<OwnerStatementRow[]>([]);
  const [owners, setOwners] = useState<VehicleOwnerMini[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fetchingTrips, setFetchingTrips] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [fyFilter, setFyFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Unpaid' | 'Partial' | 'Paid'>('ALL');

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [previewStmt, setPreviewStmt] = useState<OwnerStatementRow | null>(null);

  const [form, setForm] = useState({
    statementNumber: '',
    financialYear: computeFinancialYearFromDate(today),
    statementDate: today,
    vehicleOwnerId: '',
    fromDate: monthStart,
    uptoDate: today,
    filterVehicleId: '',
    filterFromStation: '',
    filterToStation: '',
    grossFreightOverride: '0',
    shortageDeduction: '0',
    advanceDeduction: '0',
    dieselDeduction: '0',
    tdsPercent: '0',
    serviceCharge: '0',
    autoRoundOff: true,
    roundOff: '0',
    paymentStatus: 'Unpaid' as 'Unpaid' | 'Partial' | 'Paid',
    remarks: '',
  });
  const [trips, setTrips] = useState<EditableOwnerTrip[]>([]);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [stmtRes, ownerRes] = await Promise.all([
        apiRequest<OwnerStatementRow[]>('/api/accounting/owner-statements'),
        apiRequest<VehicleOwnerMini[]>('/api/masters/vehicle-owners'),
      ]);
      setStatements(stmtRes);
      setOwners(ownerRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load owner statements register');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (companyId) loadAll();
  }, [companyId, loadAll]);

  const ownerOptions = useMemo(
    () =>
      owners.map((o) => ({
        value: String(o.id),
        label: o.ownerName,
        subLabel: [o.companyName, o.pan ? `PAN ${o.pan}` : null, o.mobile].filter(Boolean).join(' · ') || undefined,
      })),
    [owners]
  );

  const vehicleOptions = useMemo(
    () => [
      { value: '', label: 'All Owner Vehicles' },
      ...vehicles.map((v) => ({
        value: String(v.id),
        label: v.registrationNumber,
        subLabel: `${v.vehicleType} · ${v.ownershipType}`,
      })),
    ],
    [vehicles]
  );

  const tripVehicleOptions = useMemo(
    () =>
      vehicles.map((v) => ({
        value: String(v.id),
        label: v.registrationNumber,
        subLabel: v.vehicleType,
      })),
    [vehicles]
  );

  const fyOptions = useMemo(() => {
    const set = new Set<string>(statements.map((s) => s.financialYear));
    return Array.from(set).sort().reverse();
  }, [statements]);

  const filteredStatements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return statements.filter((s) => {
      if (fyFilter !== 'ALL' && s.financialYear !== fyFilter) return false;
      if (statusFilter !== 'ALL' && s.paymentStatus !== statusFilter) return false;
      if (!q) return true;
      return `${s.statementNumber} ${s.financialYear} ${s.ownerName || ''} ${s.filterVehicleNumber || ''} ${s.filterFromStation || ''} ${s.filterToStation || ''} ${s.remarks || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [statements, search, fyFilter, statusFilter]);

  const kpis = useMemo(() => {
    const gross = round2(filteredStatements.reduce((s, r) => s + Number(r.grossFreight || 0), 0));
    const deductions = round2(
      filteredStatements.reduce(
        (s, r) =>
          s +
          Number(r.shortageDeduction || 0) +
          Number(r.advanceDeduction || 0) +
          Number(r.dieselDeduction || 0) +
          Number(r.tdsAmount || 0) +
          Number(r.serviceCharge || 0),
        0
      )
    );
    const net = round2(filteredStatements.reduce((s, r) => s + Number(r.netPayableAmount || 0), 0));
    return { count: filteredStatements.length, gross, deductions, net };
  }, [filteredStatements]);

  const openCreateModal = () => {
    setEditingId(null);
    setError(null);
    setForm({
      statementNumber: '',
      financialYear: computeFinancialYearFromDate(today),
      statementDate: today,
      vehicleOwnerId: '',
      fromDate: monthStart,
      uptoDate: today,
      filterVehicleId: '',
      filterFromStation: '',
      filterToStation: '',
      grossFreightOverride: '0',
      shortageDeduction: '0',
      advanceDeduction: '0',
      dieselDeduction: '0',
      tdsPercent: '0',
      serviceCharge: '0',
      autoRoundOff: true,
      roundOff: '0',
      paymentStatus: 'Unpaid',
      remarks: '',
    });
    setTrips([]);
    setModalOpen(true);
  };

  const openEditModal = (s: OwnerStatementRow) => {
    setEditingId(s.id);
    setError(null);
    setForm({
      statementNumber: s.statementNumber,
      financialYear: s.financialYear,
      statementDate: s.statementDate,
      vehicleOwnerId: String(s.vehicleOwnerId),
      fromDate: s.fromDate,
      uptoDate: s.uptoDate,
      filterVehicleId: s.filterVehicleId ? String(s.filterVehicleId) : '',
      filterFromStation: s.filterFromStation || '',
      filterToStation: s.filterToStation || '',
      grossFreightOverride: String(s.grossFreight),
      shortageDeduction: String(s.shortageDeduction),
      advanceDeduction: String(s.advanceDeduction),
      dieselDeduction: String(s.dieselDeduction),
      tdsPercent: String(s.tdsPercent),
      serviceCharge: String(s.serviceCharge),
      autoRoundOff: false,
      roundOff: String(s.roundOff),
      paymentStatus: s.paymentStatus,
      remarks: s.remarks || '',
    });
    setTrips(
      (s.trips || []).map((t) => ({
        lrId: t.lrId ? String(t.lrId) : '',
        vehicleId: t.vehicleId ? String(t.vehicleId) : '',
        tripDate: t.tripDate || '',
        lrNumber: t.lrNumber || '',
        routeSummary: t.routeSummary || '',
        grossFreight: String(t.grossFreight ?? 0),
        shortageDeduction: String(t.shortageDeduction ?? 0),
        advanceDeduction: String(t.advanceDeduction ?? 0),
        dieselDeduction: String(t.dieselDeduction ?? 0),
        remarks: t.remarks || '',
      }))
    );
    setModalOpen(true);
  };

  const handleSelectOwner = (ownerIdStr: string) => {
    const owner = owners.find((o) => String(o.id) === ownerIdStr);
    setForm((prev) => ({
      ...prev,
      vehicleOwnerId: ownerIdStr,
      tdsPercent: owner?.tdsRate != null ? String(owner.tdsRate) : prev.tdsPercent,
    }));
  };

  const handleFetchTrips = async () => {
    if (!form.vehicleOwnerId || !form.fromDate || !form.uptoDate) {
      setError('Select a Vehicle Owner, From Date, and Upto Date first.');
      return;
    }
    try {
      setFetchingTrips(true);
      setError(null);
      const qs = new URLSearchParams({
        vehicleOwnerId: form.vehicleOwnerId,
        fromDate: form.fromDate,
        uptoDate: form.uptoDate,
      });
      if (form.filterVehicleId) qs.set('vehicleId', form.filterVehicleId);
      if (form.filterFromStation.trim()) qs.set('fromStation', form.filterFromStation.trim());
      if (form.filterToStation.trim()) qs.set('toStation', form.filterToStation.trim());

      const res = await apiRequest<{
        tdsPercent: number;
        suggestedDieselTotal: number;
        trips: OwnerStatementTripDto[];
      }>(`/api/accounting/owner-statements/suggest-trips?${qs.toString()}`);

      const loadedTrips: EditableOwnerTrip[] = (res.trips || []).map((t) => ({
        lrId: t.lrId ? String(t.lrId) : '',
        vehicleId: t.vehicleId ? String(t.vehicleId) : '',
        tripDate: t.tripDate || '',
        lrNumber: t.lrNumber || '',
        routeSummary: t.routeSummary || '',
        grossFreight: String(t.grossFreight ?? 0),
        shortageDeduction: String(t.shortageDeduction ?? 0),
        advanceDeduction: String(t.advanceDeduction ?? 0),
        dieselDeduction: String(t.dieselDeduction ?? 0),
        remarks: t.remarks || '',
      }));
      setTrips(loadedTrips);
      const sumShortage = round2(loadedTrips.reduce((s, t) => s + Number(t.shortageDeduction || 0), 0));
      setForm((prev) => ({
        ...prev,
        tdsPercent: String(res.tdsPercent ?? prev.tdsPercent),
        shortageDeduction: String(sumShortage),
        dieselDeduction: String(res.suggestedDieselTotal ?? 0),
      }));
      if (loadedTrips.length === 0) {
        setError('No matching LRs found for this owner in the selected period. You can add trip rows manually.');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to fetch matching owner trips');
    } finally {
      setFetchingTrips(false);
    }
  };

  const addManualTrip = () => {
    setTrips((prev) => [
      ...prev,
      {
        lrId: '',
        vehicleId: form.filterVehicleId || '',
        tripDate: form.fromDate || today,
        lrNumber: '',
        routeSummary: '',
        grossFreight: '0',
        shortageDeduction: '0',
        advanceDeduction: '0',
        dieselDeduction: '0',
        remarks: '',
      },
    ]);
  };

  const updateTrip = (idx: number, patch: Partial<EditableOwnerTrip>) => {
    setTrips((prev) => prev.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  };

  const syncDeductionsFromTrips = () => {
    const sh = round2(trips.reduce((s, t) => s + Number(t.shortageDeduction || 0), 0));
    const adv = round2(trips.reduce((s, t) => s + Number(t.advanceDeduction || 0), 0));
    const dsl = round2(trips.reduce((s, t) => s + Number(t.dieselDeduction || 0), 0));
    setForm((prev) => ({
      ...prev,
      shortageDeduction: String(sh),
      advanceDeduction: String(adv),
      dieselDeduction: String(dsl),
    }));
  };

  const calc = useMemo(() => {
    const tripsGross = round2(trips.reduce((s, t) => s + Number(t.grossFreight || 0), 0));
    const grossFreight = trips.length > 0 ? tripsGross : round2(Number(form.grossFreightOverride || 0));
    const shortageDeduction = round2(Number(form.shortageDeduction || 0));
    const advanceDeduction = round2(Number(form.advanceDeduction || 0));
    const dieselDeduction = round2(Number(form.dieselDeduction || 0));
    const tdsPercent = round2(Number(form.tdsPercent || 0));
    const tdsAmount = round2((grossFreight * tdsPercent) / 100);
    const serviceCharge = round2(Number(form.serviceCharge || 0));
    const exactNet = round2(
      grossFreight - shortageDeduction - advanceDeduction - dieselDeduction - tdsAmount - serviceCharge
    );
    const roundOff = form.autoRoundOff
      ? round2(Math.round(exactNet) - exactNet)
      : round2(Number(form.roundOff || 0));
    const netPayableAmount = round2(exactNet + roundOff);
    return {
      totalTrips: trips.length,
      grossFreight,
      shortageDeduction,
      advanceDeduction,
      dieselDeduction,
      tdsPercent,
      tdsAmount,
      serviceCharge,
      roundOff,
      netPayableAmount,
    };
  }, [trips, form]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.vehicleOwnerId) {
      setError('Please select a Vehicle Owner.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const payload = {
        statementNumber: form.statementNumber.trim() || null,
        financialYear: form.financialYear.trim() || computeFinancialYearFromDate(form.statementDate),
        statementDate: form.statementDate,
        vehicleOwnerId: Number(form.vehicleOwnerId),
        fromDate: form.fromDate,
        uptoDate: form.uptoDate,
        filterVehicleId: form.filterVehicleId ? Number(form.filterVehicleId) : null,
        filterFromStation: form.filterFromStation.trim() || null,
        filterToStation: form.filterToStation.trim() || null,
        grossFreightOverride: trips.length === 0 ? Number(form.grossFreightOverride || 0) : undefined,
        shortageDeduction: Number(form.shortageDeduction || 0),
        advanceDeduction: Number(form.advanceDeduction || 0),
        dieselDeduction: Number(form.dieselDeduction || 0),
        tdsPercent: Number(form.tdsPercent || 0),
        serviceCharge: Number(form.serviceCharge || 0),
        autoRoundOff: form.autoRoundOff,
        roundOff: form.autoRoundOff ? undefined : Number(form.roundOff || 0),
        paymentStatus: form.paymentStatus,
        remarks: form.remarks.trim() || null,
        trips: trips.map((t) => ({
          lrId: t.lrId ? Number(t.lrId) : null,
          vehicleId: t.vehicleId ? Number(t.vehicleId) : null,
          tripDate: t.tripDate || null,
          lrNumber: t.lrNumber.trim() || null,
          routeSummary: t.routeSummary.trim() || null,
          grossFreight: Number(t.grossFreight || 0),
          shortageDeduction: Number(t.shortageDeduction || 0),
          advanceDeduction: Number(t.advanceDeduction || 0),
          dieselDeduction: Number(t.dieselDeduction || 0),
          remarks: t.remarks.trim() || null,
        })),
      };
      if (editingId) {
        await apiRequest(`/api/accounting/owner-statements/${editingId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest('/api/accounting/owner-statements', {
          method: 'POST',
          body: payload,
        });
      }
      setModalOpen(false);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to save owner statement');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      setError(null);
      await apiRequest(`/api/accounting/owner-statements/${id}`, { method: 'DELETE' });
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete owner statement');
    }
  };

  const exportCsv = () => {
    const cols: CsvColumnDef<OwnerStatementRow>[] = [
      { label: 'Statement No', value: (s) => s.statementNumber },
      { label: 'Financial Year', value: (s) => s.financialYear },
      { label: 'Statement Date', value: (s) => s.statementDate },
      { label: 'Vehicle Owner', value: (s) => s.ownerName || '' },
      { label: 'Owner PAN', value: (s) => s.ownerPan || '' },
      { label: 'From Date', value: (s) => s.fromDate },
      { label: 'Upto Date', value: (s) => s.uptoDate },
      { label: 'Linked Trips', value: (s) => s.totalTrips },
      { label: 'Gross Freight (₹)', value: (s) => s.grossFreight.toFixed(2) },
      { label: 'Shortage Deduction (₹)', value: (s) => s.shortageDeduction.toFixed(2) },
      { label: 'Advance Deduction (₹)', value: (s) => s.advanceDeduction.toFixed(2) },
      { label: 'Diesel Deduction (₹)', value: (s) => s.dieselDeduction.toFixed(2) },
      { label: 'TDS %', value: (s) => s.tdsPercent.toFixed(2) },
      { label: 'TDS Amount (₹)', value: (s) => s.tdsAmount.toFixed(2) },
      { label: 'Service Charge (₹)', value: (s) => s.serviceCharge.toFixed(2) },
      { label: 'Round Off (₹)', value: (s) => s.roundOff.toFixed(2) },
      { label: 'Net Payable Amount (₹)', value: (s) => s.netPayableAmount.toFixed(2) },
      { label: 'Payment Status', value: (s) => s.paymentStatus },
    ];
    exportStructuredCsv('owner_statements_register', filteredStatements, cols);
  };

  return (
    <div className="space-y-4">
      {error && !modalOpen && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">{error}</div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Owner Statements</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">{kpis.count}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Gross Freight</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">{formatINR(kpis.gross)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Deductions, TDS &amp; Charges</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1">{formatINR(kpis.deductions)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Net Payable to Owners</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">{formatINR(kpis.net)}</div>
        </div>
      </div>

      {/* Filters & Actions */}
      <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search statement no, owner, vehicle..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>
          <select
            value={fyFilter}
            onChange={(e) => setFyFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All FYs</option>
            {fyOptions.map((fy) => (
              <option key={fy} value={fy}>
                FY {fy}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Status</option>
            <option value="Unpaid">Unpaid</option>
            <option value="Partial">Partial</option>
            <option value="Paid">Paid</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={filteredStatements.length === 0}
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Owner Statement</span>
            </button>
          )}
        </div>
      </div>

      {/* Register Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-4">Statement No / FY / Date</th>
                <th className="py-2.5 px-3">Vehicle Owner</th>
                <th className="py-2.5 px-3">Period &amp; Filters</th>
                <th className="py-2.5 px-3 text-right">Trips</th>
                <th className="py-2.5 px-3 text-right">Gross Freight</th>
                <th className="py-2.5 px-3 text-right">Deductions + TDS</th>
                <th className="py-2.5 px-3 text-right">Net Payable</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400 dark:text-slate-500">
                    Loading vehicle owner statements...
                  </td>
                </tr>
              ) : filteredStatements.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No owner statements saved yet. Click &ldquo;New Owner Statement&rdquo; to settle attached or owned vehicle hire accounts.
                  </td>
                </tr>
              ) : (
                filteredStatements.map((s) => {
                  const totalDed = round2(
                    s.shortageDeduction +
                      s.advanceDeduction +
                      s.dieselDeduction +
                      s.tdsAmount +
                      s.serviceCharge
                  );
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 align-top">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{s.statementNumber}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {s.statementDate} · FY {s.financialYear}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{s.ownerName}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {s.ownerPan ? `PAN: ${s.ownerPan}` : s.ownerMobile || ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-slate-700 dark:text-slate-300">
                          {s.fromDate} &rarr; {s.uptoDate}
                        </div>
                        {(s.filterVehicleNumber || s.filterFromStation || s.filterToStation) && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {[
                              s.filterVehicleNumber,
                              s.filterFromStation || s.filterToStation
                                ? `${s.filterFromStation || '*'} -> ${s.filterToStation || '*'}`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{s.totalTrips}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatINR(s.grossFreight)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        <div>- {formatINR(totalDed)}</div>
                        {s.tdsPercent > 0 && (
                          <div className="text-[10px] text-slate-400 dark:text-slate-500">
                            incl. TDS {s.tdsPercent}% ({formatINR(s.tdsAmount)})
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {formatINR(s.netPayableAmount)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                            s.paymentStatus === 'Paid'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : s.paymentStatus === 'Partial'
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {s.paymentStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setPreviewStmt(s)}
                          className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          title="View / Print Statement"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(s)}
                              className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit Statement"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(s.id)}
                              className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                              title="Delete Statement"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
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

      {/* Create / Edit Owner Statement Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-6xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[94vh] overflow-y-auto [&_label]:dark:text-slate-400 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  {editingId
                    ? `Edit Vehicle Owner Statement (${form.statementNumber})`
                    : 'New Vehicle Owner Statement'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Settle attached/owned vehicle hire accounts with Shortage, Advance, Diesel, TDS &amp; Service Charge deductions
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-5">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">{error}</div>
              )}

              {/* Header Fields */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Statement No <span className="text-slate-400 font-normal">(Auto if blank)</span>
                  </label>
                  <input
                    value={form.statementNumber}
                    onChange={(e) => setForm((prev) => ({ ...prev, statementNumber: e.target.value }))}
                    placeholder="Auto OWN/FY/001 or legacy No"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Financial Year <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    value={form.financialYear}
                    onChange={(e) => setForm((prev) => ({ ...prev, financialYear: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Statement Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={form.statementDate}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        statementDate: e.target.value,
                        financialYear: computeFinancialYearFromDate(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment Status</label>
                  <select
                    value={form.paymentStatus}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, paymentStatus: e.target.value as any }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="Unpaid">Unpaid</option>
                    <option value="Partial">Partial</option>
                    <option value="Paid">Paid</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Vehicle Owner <span className="text-red-500">*</span>
                  </label>
                  <SearchableSelect
                    required
                    options={ownerOptions}
                    value={form.vehicleOwnerId}
                    onChange={handleSelectOwner}
                    placeholder="Select vehicle owner..."
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    From Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={form.fromDate}
                    onChange={(e) => setForm((prev) => ({ ...prev, fromDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Upto Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={form.uptoDate}
                    onChange={(e) => setForm((prev) => ({ ...prev, uptoDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>

                {/* Optional Vehicle & Route Filters */}
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Filter Vehicle <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <SearchableSelect
                    options={vehicleOptions}
                    value={form.filterVehicleId}
                    onChange={(val) => setForm((prev) => ({ ...prev, filterVehicleId: val }))}
                    placeholder="All Owner Vehicles"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    From Station Filter <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    value={form.filterFromStation}
                    onChange={(e) => setForm((prev) => ({ ...prev, filterFromStation: e.target.value }))}
                    placeholder="Any origin..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    To Station Filter <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    value={form.filterToStation}
                    onChange={(e) => setForm((prev) => ({ ...prev, filterToStation: e.target.value }))}
                    placeholder="Any destination..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                  />
                </div>
              </div>

              {/* Linked Trips Section */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Linked Trips ({trips.length})
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={fetchingTrips}
                      onClick={handleFetchTrips}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{fetchingTrips ? 'Fetching...' : 'Fetch Matching Trips & Diesel'}</span>
                    </button>
                    {trips.length > 0 && (
                      <button
                        type="button"
                        onClick={syncDeductionsFromTrips}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Sum Trip Deductions to Summary
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={addManualTrip}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Manual Trip</span>
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-2 w-28">Trip Date</th>
                        <th className="py-2 px-2 w-28">LR No.</th>
                        <th className="py-2 px-2 min-w-[150px]">Vehicle</th>
                        <th className="py-2 px-2 min-w-[170px]">Route / Product</th>
                        <th className="py-2 px-2 w-28 text-right">Gross (₹)</th>
                        <th className="py-2 px-2 w-24 text-right">Shortage</th>
                        <th className="py-2 px-2 w-24 text-right">Advance</th>
                        <th className="py-2 px-2 w-24 text-right">Diesel</th>
                        <th className="py-2 px-2 w-9"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {trips.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-5 text-center text-slate-400 dark:text-slate-500">
                            No trips attached yet. Click &ldquo;Fetch Matching Trips &amp; Diesel&rdquo;, add a manual trip, or enter summary totals below for legacy statements.
                          </td>
                        </tr>
                      ) : (
                        trips.map((t, idx) => (
                          <tr key={idx} className="align-top">
                            <td className="p-1.5">
                              <input
                                type="date"
                                value={t.tripDate}
                                onChange={(e) => updateTrip(idx, { tripDate: e.target.value })}
                                className="w-full px-1.5 py-1 text-xs font-mono rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                value={t.lrNumber}
                                onChange={(e) => updateTrip(idx, { lrNumber: e.target.value })}
                                placeholder="LR No"
                                className="w-full px-1.5 py-1 text-xs font-mono rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-1.5">
                              <SearchableSelect
                                options={tripVehicleOptions}
                                value={t.vehicleId}
                                onChange={(val) => updateTrip(idx, { vehicleId: val })}
                                placeholder="Vehicle..."
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                value={t.routeSummary}
                                onChange={(e) => updateTrip(idx, { routeSummary: e.target.value })}
                                placeholder="From -> To (Product)"
                                className="w-full px-1.5 py-1 text-xs rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={t.grossFreight}
                                onChange={(e) => updateTrip(idx, { grossFreight: e.target.value })}
                                className="w-full px-1.5 py-1 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={t.shortageDeduction}
                                onChange={(e) => updateTrip(idx, { shortageDeduction: e.target.value })}
                                className="w-full px-1.5 py-1 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={t.advanceDeduction}
                                onChange={(e) => updateTrip(idx, { advanceDeduction: e.target.value })}
                                className="w-full px-1.5 py-1 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={t.dieselDeduction}
                                onChange={(e) => updateTrip(idx, { dieselDeduction: e.target.value })}
                                className="w-full px-1.5 py-1 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => setTrips((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Deductions & Net Payable Calculator */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {trips.length === 0 && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Gross Freight (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={form.grossFreightOverride}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, grossFreightOverride: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Shortage Deduction (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.shortageDeduction}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, shortageDeduction: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Advance Deduction (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.advanceDeduction}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, advanceDeduction: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Diesel Deduction (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.dieselDeduction}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, dieselDeduction: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">TDS %</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="30"
                      value={form.tdsPercent}
                      onChange={(e) => setForm((prev) => ({ ...prev, tdsPercent: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Service Charge / Comm. (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.serviceCharge}
                      onChange={(e) => setForm((prev) => ({ ...prev, serviceCharge: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Remarks</label>
                    <input
                      value={form.remarks}
                      onChange={(e) => setForm((prev) => ({ ...prev, remarks: e.target.value }))}
                      placeholder="Settlement remarks, UTR/bank note, or legacy ref..."
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200"
                    />
                  </div>
                </div>

                <div className="md:col-span-5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-4 space-y-1.5 text-xs">
                  <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-100">
                    <span>Gross Freight ({calc.totalTrips} trips):</span>
                    <span className="font-mono">{formatINR(calc.grossFreight)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Less: Shortage Deduction:</span>
                    <span className="font-mono">- {formatINR(calc.shortageDeduction)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Less: Advance Deduction:</span>
                    <span className="font-mono">- {formatINR(calc.advanceDeduction)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Less: Diesel Deduction:</span>
                    <span className="font-mono">- {formatINR(calc.dieselDeduction)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Less: TDS ({calc.tdsPercent}%):</span>
                    <span className="font-mono">- {formatINR(calc.tdsAmount)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Less: Service Charge:</span>
                    <span className="font-mono">- {formatINR(calc.serviceCharge)}</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 pt-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.autoRoundOff}
                        onChange={(e) => setForm((prev) => ({ ...prev, autoRoundOff: e.target.checked }))}
                      />
                      <span>Auto Round-off:</span>
                    </label>
                    {form.autoRoundOff ? (
                      <span className="font-mono">{calc.roundOff.toFixed(2)}</span>
                    ) : (
                      <input
                        type="number"
                        step="0.01"
                        value={form.roundOff}
                        onChange={(e) => setForm((prev) => ({ ...prev, roundOff: e.target.value }))}
                        className="w-24 px-2 py-0.5 text-xs font-mono text-right rounded border border-slate-200 bg-white"
                      />
                    )}
                  </div>
                  <div className="flex justify-between text-sm font-bold border-t border-slate-300 dark:border-slate-700 pt-2">
                    <span className="text-slate-900 dark:text-slate-100">Net Payable Statement Amount:</span>
                    <span className="font-mono text-emerald-700 dark:text-emerald-400">{formatINR(calc.netPayableAmount)}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                    {numberToIndianRupeesWords(Math.max(0, calc.netPayableAmount))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white disabled:opacity-50 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>
                    {saving ? 'Saving...' : editingId ? 'Update Owner Statement' : 'Save Owner Statement'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Owner Statement Modal */}
      {previewStmt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-4xl rounded-xl bg-white text-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl max-h-[94vh] overflow-y-auto">
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between print:hidden">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Vehicle Owner Statement — {previewStmt.statementNumber}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Statement</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewStmt(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4 text-xs bg-white text-slate-900">
              <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between">
                <div>
                  <div className="font-display text-lg font-bold uppercase text-slate-900">
                    {company?.name || 'Transport Company'}
                  </div>
                  <div className="text-slate-600">
                    {[company?.address, company?.city, company?.state, company?.pincode].filter(Boolean).join(', ')}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold uppercase text-emerald-800">
                    VEHICLE OWNER HIRE STATEMENT
                  </div>
                  <div className="font-mono font-bold text-slate-900 mt-1">{previewStmt.statementNumber}</div>
                  <div className="font-mono text-[11px] text-slate-600">
                    Date: {previewStmt.statementDate} · FY {previewStmt.financialYear}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-500">Vehicle Owner</div>
                  <div className="font-bold text-slate-900 text-sm">{previewStmt.ownerName}</div>
                  <div className="font-mono text-[11px] text-slate-600">
                    {previewStmt.ownerPan ? `PAN: ${previewStmt.ownerPan}` : ''}{' '}
                    {previewStmt.ownerMobile ? `· Mob: ${previewStmt.ownerMobile}` : ''}
                  </div>
                </div>
                <div className="text-right space-y-0.5">
                  <div>
                    <span className="text-slate-500">Statement Period:</span>{' '}
                    <span className="font-mono font-semibold">
                      {previewStmt.fromDate} to {previewStmt.uptoDate}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Status:</span>{' '}
                    <span className="font-semibold">{previewStmt.paymentStatus}</span>
                  </div>
                </div>
              </div>

              {(previewStmt.trips || []).length > 0 && (
                <table className="w-full text-left border-collapse border border-slate-300">
                  <thead>
                    <tr className="bg-slate-100 text-[11px] font-semibold text-slate-700">
                      <th className="py-2 px-2 border border-slate-300">#</th>
                      <th className="py-2 px-2 border border-slate-300">Date</th>
                      <th className="py-2 px-2 border border-slate-300">LR No.</th>
                      <th className="py-2 px-2 border border-slate-300">Vehicle</th>
                      <th className="py-2 px-2 border border-slate-300">Route / Product</th>
                      <th className="py-2 px-2 border border-slate-300 text-right">Gross (₹)</th>
                      <th className="py-2 px-2 border border-slate-300 text-right">Shortage</th>
                      <th className="py-2 px-2 border border-slate-300 text-right">Advance</th>
                      <th className="py-2 px-2 border border-slate-300 text-right">Diesel</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewStmt.trips.map((t, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono">{idx + 1}</td>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono">{t.tripDate || '-'}</td>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono">{t.lrNumber || '-'}</td>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono font-semibold">
                          {t.vehicleNumber || '-'}
                        </td>
                        <td className="py-1.5 px-2 border border-slate-300">{t.routeSummary || '-'}</td>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                          {formatINR(t.grossFreight)}
                        </td>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                          {formatINR(t.shortageDeduction)}
                        </td>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                          {formatINR(t.advanceDeduction)}
                        </td>
                        <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                          {formatINR(t.dieselDeduction)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div className="grid grid-cols-12 gap-4 items-start">
                <div className="col-span-7 space-y-2">
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Net Payable in Words</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {numberToIndianRupeesWords(Math.max(0, previewStmt.netPayableAmount))}
                    </div>
                  </div>
                  {previewStmt.remarks && (
                    <div className="text-[11px] text-slate-600">
                      <strong>Remarks:</strong> {previewStmt.remarks}
                    </div>
                  )}
                </div>
                <div className="col-span-5 border border-slate-300 rounded p-3 space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>Gross Freight:</span>
                    <span className="font-mono">{formatINR(previewStmt.grossFreight)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Less: Shortage Deduction:</span>
                    <span className="font-mono">- {formatINR(previewStmt.shortageDeduction)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Less: Advance Deduction:</span>
                    <span className="font-mono">- {formatINR(previewStmt.advanceDeduction)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Less: Diesel Deduction:</span>
                    <span className="font-mono">- {formatINR(previewStmt.dieselDeduction)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Less: TDS ({previewStmt.tdsPercent}%):</span>
                    <span className="font-mono">- {formatINR(previewStmt.tdsAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Less: Service Charge:</span>
                    <span className="font-mono">- {formatINR(previewStmt.serviceCharge)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Round-off:</span>
                    <span className="font-mono">{previewStmt.roundOff.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-sm border-t border-slate-300 pt-1.5">
                    <span>Net Payable:</span>
                    <span className="font-mono text-emerald-700">
                      {formatINR(previewStmt.netPayableAmount)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-8 pt-10 text-center text-[11px] text-slate-600">
                <div className="border-t border-slate-400 pt-1.5">Vehicle Owner Signature</div>
                <div className="border-t border-slate-400 pt-1.5">Authorized Signatory</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
