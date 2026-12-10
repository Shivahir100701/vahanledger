import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Eye,
  IndianRupee,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest, CsvColumnDef, exportStructuredCsv, formatINR, formatINRDecimals } from '../lib/api';
import {
  DriverSalarySettlementLineDto,
  DriverSalarySettlementRow,
  inclusiveDaysBetween,
  numberToIndianRupeesWords,
  round2,
  VehicleSalaryRateRow,
} from '../shared/erp-new-modules';
import {
  DriverAdvanceRow,
  DriverPaymentMode,
  DriverSettlementAdvanceItem,
  DriverSettlementPreviewResponse,
  DriverSettlementTripItem,
} from '../shared/ops-settlement-types';
import { DriverRow } from './DriversMasterView';
import { VehicleRow } from './VehiclesMasterView';
import { SearchableSelect } from './SearchableSelect';
import { SuggestFilterInput } from './SuggestFilterInput';
import { FormulaBreakdownCard } from './FormulaBreakdownCard';

interface DriverSalaryModuleProps {
  mode: 'rates' | 'settlements';
  companyId: number | undefined;
  companyName?: string;
  drivers: DriverRow[];
  vehicles: VehicleRow[];
  canWrite: boolean;
  canDelete: boolean;
  onDriversUpdated?: () => void;
}

interface EditableSettlementLine {
  vehicleId: string;
  fromDate: string;
  uptoDate: string;
  days: string;
  dailyRate: string;
  amount: string;
  remarks: string;
}

const SALARY_TYPE_LABELS: Record<string, string> = {
  per_trip: 'Per Trip',
  per_km: 'Per KM',
  per_day: 'Per Day',
  fixed_monthly: 'Fixed Monthly',
  custom: 'Custom',
};

const PAID_MODES: Array<Exclude<DriverPaymentMode, 'Unpaid'>> = [
  'Cash',
  'Bank',
  'UPI',
  'NEFT',
  'Cheque',
];

function isSettlementPaid(s: DriverSalarySettlementRow): boolean {
  return s.paymentStatus === 'paid' || (Boolean(s.paymentMode) && s.paymentMode !== 'Unpaid');
}

export function DriverSalaryModule({
  mode,
  companyId,
  companyName,
  drivers,
  vehicles,
  canWrite,
  canDelete,
  onDriversUpdated,
}: DriverSalaryModuleProps) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [rates, setRates] = useState<VehicleSalaryRateRow[]>([]);
  const [settlements, setSettlements] = useState<DriverSalarySettlementRow[]>([]);
  const [advances, setAdvances] = useState<DriverAdvanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Vehicle Salary Rate Master state
  const [rateSearch, setRateSearch] = useState('');
  const [editingRateId, setEditingRateId] = useState<number | null>(null);
  const [rateForm, setRateForm] = useState({
    rateScope: 'vehicle' as 'vehicle' | 'vehicle_type',
    vehicleId: '',
    vehicleType: '',
    monthlySalaryRate: '',
    dailySalaryRate: '',
    effectiveFrom: today,
    effectiveTo: '',
    remarks: '',
    status: 'active' as 'active' | 'inactive',
  });

  // Driver Salary Settlements & Advances state
  const [settlementSearch, setSettlementSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'Unpaid' | 'Paid' | 'Cash' | 'Bank' | 'UPI' | 'NEFT' | 'Cheque'>('ALL');
  const [showAdvancesPanel, setShowAdvancesPanel] = useState(false);
  const [advanceStatusFilter, setAdvanceStatusFilter] = useState<'open' | 'all'>('open');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSettlementId, setEditingSettlementId] = useState<number | null>(null);
  const [viewSlip, setViewSlip] = useState<DriverSalarySettlementRow | null>(null);

  // Record Advance / Deduction modal state
  const [advanceModalOpen, setAdvanceModalOpen] = useState(false);
  const [savingAdvance, setSavingAdvance] = useState(false);
  const [advanceForm, setAdvanceForm] = useState({
    driverId: '',
    entryDate: today,
    entryType: 'advance' as 'advance' | 'deduction',
    amount: '',
    paymentMode: 'Cash' as Exclude<DriverPaymentMode, 'Unpaid'>,
    referenceNumber: '',
    remarks: '',
  });

  // Mark Paid modal state
  const [markPaidTarget, setMarkPaidTarget] = useState<DriverSalarySettlementRow | null>(null);
  const [markingPaid, setMarkingPaid] = useState(false);
  const [markPaidForm, setMarkPaidForm] = useState({
    paymentDate: today,
    paymentMode: 'Cash' as Exclude<DriverPaymentMode, 'Unpaid'>,
    paymentReference: '',
  });

  // New / Edit Settlement form state
  const [includePendingLrs, setIncludePendingLrs] = useState(false);
  const [previewInfo, setPreviewInfo] = useState<string | null>(null);
  const [settlementForm, setSettlementForm] = useState({
    settlementNumber: '',
    driverId: '',
    settlementDate: today,
    fromDate: monthStart,
    uptoDate: today,
    salaryType: 'per_day',
    salaryRate: '0',
    baseSalaryAmount: '0',
    totalTripBhatta: '0',
    totalAdvancesDeducted: '0',
    totalOtherDeductions: '0',
    paymentMode: 'Unpaid' as DriverPaymentMode,
    paymentDate: today,
    paymentReference: '',
    remarks: '',
  });
  const [lines, setLines] = useState<EditableSettlementLine[]>([]);
  const [tripItems, setTripItems] = useState<DriverSettlementTripItem[]>([]);
  const [advanceItems, setAdvanceItems] = useState<DriverSettlementAdvanceItem[]>([]);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [rateRes, setRes, advRes] = await Promise.all([
        apiRequest<VehicleSalaryRateRow[]>('/api/masters/vehicle-salary-rates'),
        apiRequest<DriverSalarySettlementRow[]>('/api/masters/driver-salary-settlements'),
        apiRequest<DriverAdvanceRow[]>('/api/masters/driver-advances'),
      ]);
      setRates(rateRes);
      setSettlements(setRes);
      setAdvances(advRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load driver salary records');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (companyId) loadAll();
  }, [companyId, loadAll]);

  const vehicleOptions = useMemo(
    () =>
      vehicles.map((v) => ({
        value: String(v.id),
        label: v.registrationNumber,
        subLabel: `${v.vehicleType} · ${v.ownershipType}`,
      })),
    [vehicles]
  );

  const driverOptions = useMemo(
    () =>
      drivers.map((d) => ({
        value: String(d.id),
        label: `${d.fullName} S/o ${d.fatherName}`,
        subLabel: `${d.mobile} · DL ${d.licenceNumber}`,
      })),
    [drivers]
  );

  const pickActiveVehicleRate = useCallback(
    (vehicleIdStr: string, refDate: string): number => {
      const vid = Number(vehicleIdStr);
      if (!vid) return 0;
      const activeRates = rates.filter((r) => r.vehicleId === vid && r.status === 'active');
      const byDate = activeRates.find((r) => r.effectiveFrom <= refDate);
      if (byDate) return Number(byDate.dailySalaryRate || 0);
      return activeRates[0] ? Number(activeRates[0].dailySalaryRate || 0) : 0;
    },
    [rates]
  );

  const vehicleTypeOptions = useMemo(() => {
    const unique = Array.from(new Set(vehicles.map((v) => v.vehicleType).filter(Boolean))).sort();
    return unique.map((vt) => ({ value: vt, label: vt }));
  }, [vehicles]);

  const rateSuggestions = useMemo(
    () =>
      rates.map((r) => ({
        value: r.vehicleNumber || r.vehicleType || '',
        label: r.vehicleNumber || `Type: ${r.vehicleType || 'General'}`,
        subLabel: `${formatINR(r.monthlySalaryRate || Number(r.dailySalaryRate) * 30)}/mo · ${formatINRDecimals(r.dailySalaryRate)}/day`,
      })),
    [rates]
  );

  // ---- Vehicle Salary Rate Master Handlers ----
  const resetRateForm = () => {
    setEditingRateId(null);
    setRateForm({
      rateScope: 'vehicle',
      vehicleId: '',
      vehicleType: '',
      monthlySalaryRate: '',
      dailySalaryRate: '',
      effectiveFrom: today,
      effectiveTo: '',
      remarks: '',
      status: 'active',
    });
    setError(null);
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rateForm.rateScope === 'vehicle' && !rateForm.vehicleId) {
      setError('Select a vehicle or switch scope to Vehicle Type.');
      return;
    }
    if (rateForm.rateScope === 'vehicle_type' && !rateForm.vehicleType.trim()) {
      setError('Select or enter a Vehicle Type.');
      return;
    }
    if (!rateForm.monthlySalaryRate && !rateForm.dailySalaryRate) {
      setError('Enter Fixed Monthly Salary (₹/mo) or Daily Salary Rate (₹/day).');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const monthly = rateForm.monthlySalaryRate
        ? Number(rateForm.monthlySalaryRate)
        : round2(Number(rateForm.dailySalaryRate) * 30);
      const daily = rateForm.dailySalaryRate
        ? Number(rateForm.dailySalaryRate)
        : round2(monthly / 30);
      const payload = {
        vehicleId: rateForm.rateScope === 'vehicle' ? Number(rateForm.vehicleId) : null,
        vehicleType:
          rateForm.rateScope === 'vehicle_type' ? rateForm.vehicleType.trim() : null,
        monthlySalaryRate: monthly,
        dailySalaryRate: daily,
        effectiveFrom: rateForm.effectiveFrom,
        effectiveTo: rateForm.effectiveTo || null,
        remarks: rateForm.remarks.trim() || null,
        status: rateForm.status,
      };
      if (editingRateId) {
        await apiRequest(`/api/masters/vehicle-salary-rates/${editingRateId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest('/api/masters/vehicle-salary-rates', {
          method: 'POST',
          body: payload,
        });
      }
      resetRateForm();
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Could not save vehicle salary rate');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRate = async (id: number) => {
    try {
      setError(null);
      await apiRequest(`/api/masters/vehicle-salary-rates/${id}`, { method: 'DELETE' });
      if (editingRateId === id) resetRateForm();
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
    }
  };

  const filteredRates = useMemo(() => {
    const q = rateSearch.trim().toLowerCase();
    if (!q) return rates;
    return rates.filter((r) =>
      `${r.vehicleNumber || ''} ${r.vehicleType || ''} ${r.effectiveFrom} ${r.remarks || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [rates, rateSearch]);

  const exportRatesCsv = () => {
    const cols: CsvColumnDef<VehicleSalaryRateRow>[] = [
      { label: 'Scope', value: (r) => (r.vehicleId ? 'Specific Vehicle' : 'Vehicle Type') },
      { label: 'Vehicle Number', value: (r) => r.vehicleNumber || '' },
      { label: 'Vehicle Type', value: (r) => r.vehicleType || '' },
      {
        label: 'Monthly Salary (₹/mo)',
        value: (r) => r.monthlySalaryRate ?? round2(Number(r.dailySalaryRate || 0) * 30),
      },
      { label: 'Daily Rate (₹/day)', value: (r) => r.dailySalaryRate },
      { label: 'Effective From (WEF)', value: (r) => r.effectiveFrom },
      { label: 'Effective To', value: (r) => r.effectiveTo || '' },
      { label: 'Status', value: (r) => r.status },
      { label: 'Remarks', value: (r) => r.remarks || '' },
    ];
    exportStructuredCsv('vehicle_salary_rates', filteredRates, cols);
  };

  // ---- Driver Salary Settlement & Advance Handlers ----
  const selectedDriverObj = useMemo(
    () => drivers.find((d) => String(d.id) === settlementForm.driverId) || null,
    [drivers, settlementForm.driverId]
  );

  const createBlankLine = (fromD: string, uptoD: string): EditableSettlementLine => {
    const d = inclusiveDaysBetween(fromD, uptoD);
    return {
      vehicleId: '',
      fromDate: fromD,
      uptoDate: uptoD,
      days: String(d),
      dailyRate: '0',
      amount: '0',
      remarks: '',
    };
  };

  const openCreateSettlement = () => {
    setEditingSettlementId(null);
    setError(null);
    setPreviewInfo(null);
    setIncludePendingLrs(false);
    setSettlementForm({
      settlementNumber: '',
      driverId: '',
      settlementDate: today,
      fromDate: monthStart,
      uptoDate: today,
      salaryType: 'per_day',
      salaryRate: '0',
      baseSalaryAmount: '0',
      totalTripBhatta: '0',
      totalAdvancesDeducted: '0',
      totalOtherDeductions: '0',
      paymentMode: 'Unpaid',
      paymentDate: today,
      paymentReference: '',
      remarks: '',
    });
    setLines([]);
    setTripItems([]);
    setAdvanceItems([]);
    setModalOpen(true);
  };

  const openEditSettlement = (row: DriverSalarySettlementRow) => {
    setEditingSettlementId(row.id);
    setError(null);
    setPreviewInfo(null);
    setIncludePendingLrs(false);
    const savedBase =
      row.baseSalaryAmount !== undefined ? Number(row.baseSalaryAmount) : Number(row.totalAmount || 0);
    setSettlementForm({
      settlementNumber: row.settlementNumber,
      driverId: String(row.driverId),
      settlementDate: row.settlementDate,
      fromDate: row.fromDate,
      uptoDate: row.uptoDate,
      salaryType: row.salaryType || 'per_day',
      salaryRate: String(row.salaryRate ?? 0),
      baseSalaryAmount: String(savedBase),
      totalTripBhatta: String(row.totalTripBhatta ?? 0),
      totalAdvancesDeducted: String(row.totalAdvancesDeducted ?? 0),
      totalOtherDeductions: String(row.totalOtherDeductions ?? 0),
      paymentMode: row.paymentMode || 'Unpaid',
      paymentDate: row.paymentDate || row.settlementDate || today,
      paymentReference: row.paymentReference || '',
      remarks: row.remarks || '',
    });
    setLines(
      (row.lines || []).map((l) => ({
        vehicleId: String(l.vehicleId),
        fromDate: l.fromDate,
        uptoDate: l.uptoDate,
        days: String(l.days),
        dailyRate: String(l.dailyRate),
        amount: String(l.amount),
        remarks: l.remarks || '',
      }))
    );
    setTripItems(
      Array.isArray(row.tripBreakdown)
        ? (row.tripBreakdown as unknown as DriverSettlementTripItem[]).map((t) => ({
            lrId: Number(t.lrId),
            lrNumber: String(t.lrNumber || ''),
            lrDate: String(t.lrDate || ''),
            unloadingDate: t.unloadingDate ? String(t.unloadingDate) : null,
            unloadingStatus: String(t.unloadingStatus || 'completed'),
            vehicleId: Number(t.vehicleId),
            vehicleNumber: String(t.vehicleNumber || ''),
            loadingStation: String(t.loadingStation || ''),
            destinationStation: String(t.destinationStation || ''),
            productName: String(t.productName || ''),
            distanceKm: Number(t.distanceKm || 0),
            tripSalary: Number(t.tripSalary || 0),
            tripBhatta: Number(t.tripBhatta || 0),
            included: t.included !== false,
          }))
        : []
    );
    setAdvanceItems(
      Array.isArray(row.advanceBreakdown)
        ? (row.advanceBreakdown as unknown as DriverSettlementAdvanceItem[]).map((a) => ({
            advanceId: Number(a.advanceId),
            entryDate: String(a.entryDate || ''),
            entryType: a.entryType === 'deduction' ? 'deduction' : 'advance',
            amount: Number(a.amount || 0),
            paymentMode: String(a.paymentMode || 'Cash'),
            referenceNumber: a.referenceNumber ? String(a.referenceNumber) : null,
            remarks: a.remarks ? String(a.remarks) : null,
            included: a.included !== false,
          }))
        : []
    );
    setModalOpen(true);
  };

  const syncLinesIntoBaseSalary = (nextLines: EditableSettlementLine[], curSalaryType: string) => {
    if (curSalaryType === 'per_day' || tripItems.length === 0) {
      const linesAmt = round2(nextLines.reduce((s, l) => s + Number(l.amount || 0), 0));
      setSettlementForm((prev) => ({ ...prev, baseSalaryAmount: String(linesAmt) }));
    }
  };

  const updateLine = (idx: number, patch: Partial<EditableSettlementLine>) => {
    setLines((prev) => {
      const nextLines = prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.vehicleId !== undefined && patch.dailyRate === undefined) {
          const suggestedRate = pickActiveVehicleRate(patch.vehicleId, next.uptoDate || settlementForm.uptoDate);
          if (suggestedRate > 0) next.dailyRate = String(suggestedRate);
        }
        if (patch.fromDate !== undefined || patch.uptoDate !== undefined) {
          const d = inclusiveDaysBetween(next.fromDate, next.uptoDate);
          next.days = String(d);
        }
        if (
          patch.amount === undefined &&
          (patch.vehicleId !== undefined ||
            patch.fromDate !== undefined ||
            patch.uptoDate !== undefined ||
            patch.days !== undefined ||
            patch.dailyRate !== undefined)
        ) {
          const calcAmt = round2(Number(next.days || 0) * Number(next.dailyRate || 0));
          next.amount = String(calcAmt);
        }
        return next;
      });
      syncLinesIntoBaseSalary(nextLines, settlementForm.salaryType);
      return nextLines;
    });
  };

  const updateTripItem = (idx: number, patch: Partial<DriverSettlementTripItem>) => {
    setTripItems((prev) => {
      const nextTrips = prev.map((t, i) => (i === idx ? { ...t, ...patch } : t));
      const inc = nextTrips.filter((t) => t.included);
      const nextBhatta = round2(inc.reduce((s, t) => s + Number(t.tripBhatta || 0), 0));
      setSettlementForm((sf) => {
        const updateBase = sf.salaryType === 'per_trip' || sf.salaryType === 'per_km';
        const nextBase = updateBase
          ? round2(inc.reduce((s, t) => s + Number(t.tripSalary || 0), 0))
          : Number(sf.baseSalaryAmount || 0);
        return {
          ...sf,
          totalTripBhatta: String(nextBhatta),
          baseSalaryAmount: String(nextBase),
        };
      });
      return nextTrips;
    });
  };

  const toggleAdvanceItem = (idx: number) => {
    setAdvanceItems((prev) => {
      const nextItems = prev.map((a, i) => (i === idx ? { ...a, included: !a.included } : a));
      const advSum = round2(
        nextItems
          .filter((a) => a.included && a.entryType === 'advance')
          .reduce((s, a) => s + Number(a.amount || 0), 0)
      );
      const dedSum = round2(
        nextItems
          .filter((a) => a.included && a.entryType === 'deduction')
          .reduce((s, a) => s + Number(a.amount || 0), 0)
      );
      setSettlementForm((sf) => ({
        ...sf,
        totalAdvancesDeducted: String(advSum),
        totalOtherDeductions: String(dedSum),
      }));
      return nextItems;
    });
  };

  const handleAutoPullPreview = async (
    overrideDriverId?: string,
    overrideIncludePending?: boolean
  ) => {
    const drvId = overrideDriverId ?? settlementForm.driverId;
    const incPending = overrideIncludePending ?? includePendingLrs;
    if (!drvId || !settlementForm.fromDate || !settlementForm.uptoDate) {
      setError('Select a Driver, From Date, and Upto Date first to auto-pull trips, bhatta, and advances.');
      return;
    }
    try {
      setPreviewing(true);
      setError(null);
      setPreviewInfo(null);
      const res = await apiRequest<DriverSettlementPreviewResponse>(
        `/api/masters/driver-salary-settlements/preview?driverId=${drvId}&fromDate=${encodeURIComponent(
          settlementForm.fromDate
        )}&uptoDate=${encodeURIComponent(settlementForm.uptoDate)}${
          incPending ? '&includePendingLrs=1' : ''
        }`
      );
      setTripItems(res.trips || []);
      setAdvanceItems(res.openAdvances || []);
      setLines(
        (res.vehicleLines || []).map((l) => ({
          vehicleId: String(l.vehicleId),
          fromDate: l.fromDate,
          uptoDate: l.uptoDate,
          days: String(l.days),
          dailyRate: String(l.dailyRate),
          amount: String(l.amount),
          remarks: l.remarks || '',
        }))
      );
      setSettlementForm((prev) => ({
        ...prev,
        driverId: drvId,
        salaryType: res.driver.salaryType || prev.salaryType,
        salaryRate: String(res.driver.salaryRate ?? 0),
        baseSalaryAmount: String(res.totals.baseSalaryAmount ?? 0),
        totalTripBhatta: String(res.totals.totalTripBhatta ?? 0),
        totalAdvancesDeducted: String(res.totals.totalAdvancesDeducted ?? 0),
        totalOtherDeductions: String(res.totals.totalOtherDeductions ?? 0),
      }));
      setPreviewInfo(
        `Auto-pulled ${res.trips.length} trip(s), ${res.vehicleLines.length} vehicle assignment(s), and ${res.openAdvances.length} open advance/deduction entry(s) for ${res.driver.fullName} (${SALARY_TYPE_LABELS[res.driver.salaryType] || res.driver.salaryType} @ ₹${res.driver.salaryRate}).`
      );
    } catch (err: any) {
      setError(err?.message || 'Could not auto-pull driver settlement preview');
    } finally {
      setPreviewing(false);
    }
  };

  const handleAutoSuggest = async () => {
    if (!settlementForm.driverId || !settlementForm.fromDate || !settlementForm.uptoDate) {
      setError('Select a Driver, From Date, and Upto Date first to auto-fill vehicle assignments.');
      return;
    }
    try {
      setSuggesting(true);
      setError(null);
      const res = await apiRequest<{ lines: DriverSalarySettlementLineDto[] }>(
        `/api/masters/driver-salary-settlements/suggest?driverId=${settlementForm.driverId}&fromDate=${encodeURIComponent(
          settlementForm.fromDate
        )}&uptoDate=${encodeURIComponent(settlementForm.uptoDate)}`
      );
      if (!res.lines || res.lines.length === 0) {
        setError('No vehicle assignments found for this driver in the selected date range. You can add rows manually.');
        return;
      }
      const nextLines = res.lines.map((l) => ({
        vehicleId: String(l.vehicleId),
        fromDate: l.fromDate,
        uptoDate: l.uptoDate,
        days: String(l.days),
        dailyRate: String(l.dailyRate),
        amount: String(l.amount),
        remarks: l.remarks || '',
      }));
      setLines(nextLines);
      syncLinesIntoBaseSalary(nextLines, settlementForm.salaryType);
    } catch (err: any) {
      setError(err?.message || 'Could not auto-fill from vehicle assignments');
    } finally {
      setSuggesting(false);
    }
  };

  const formTotals = useMemo(() => {
    const validLines = lines.filter((l) => l.vehicleId);
    const totalDays =
      validLines.length > 0
        ? round2(validLines.reduce((s, l) => s + Number(l.days || 0), 0))
        : inclusiveDaysBetween(settlementForm.fromDate, settlementForm.uptoDate);
    const includedTrips = tripItems.filter((t) => t.included);
    const totalTrips = includedTrips.length;
    const totalKm = round2(includedTrips.reduce((s, t) => s + Number(t.distanceKm || 0), 0));
    const baseSalary = Math.max(0, round2(Number(settlementForm.baseSalaryAmount || 0)));
    const totalBhatta = Math.max(0, round2(Number(settlementForm.totalTripBhatta || 0)));
    const grossPayable = round2(baseSalary + totalBhatta);
    const advancesDeducted = Math.max(0, round2(Number(settlementForm.totalAdvancesDeducted || 0)));
    const otherDeductions = Math.max(0, round2(Number(settlementForm.totalOtherDeductions || 0)));
    const netPayable = round2(grossPayable - advancesDeducted - otherDeductions);
    return {
      totalDays,
      totalTrips,
      totalKm,
      baseSalary,
      totalBhatta,
      grossPayable,
      advancesDeducted,
      otherDeductions,
      netPayable,
    };
  }, [lines, tripItems, settlementForm]);

  const handleSaveSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlementForm.driverId) {
      setError('Please select a driver.');
      return;
    }
    const validLines = lines.filter((l) => l.vehicleId);
    const includedTrips = tripItems.filter((t) => t.included);
    if (
      validLines.length === 0 &&
      includedTrips.length === 0 &&
      formTotals.baseSalary <= 0 &&
      formTotals.totalBhatta <= 0
    ) {
      setError('Auto-pull trips/assignments or add at least one salary breakdown row or base salary amount.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const isPaidNow = settlementForm.paymentMode !== 'Unpaid';
      const payload = {
        settlementNumber: settlementForm.settlementNumber.trim() || null,
        driverId: Number(settlementForm.driverId),
        settlementDate: settlementForm.settlementDate,
        fromDate: settlementForm.fromDate,
        uptoDate: settlementForm.uptoDate,
        salaryType: settlementForm.salaryType,
        salaryRate: Number(settlementForm.salaryRate || 0),
        totalTrips: formTotals.totalTrips,
        totalKm: formTotals.totalKm,
        baseSalaryAmount: formTotals.baseSalary,
        totalTripBhatta: formTotals.totalBhatta,
        totalAdvancesDeducted: formTotals.advancesDeducted,
        totalOtherDeductions: formTotals.otherDeductions,
        paymentStatus: isPaidNow ? 'paid' : 'unpaid',
        paymentDate: isPaidNow ? settlementForm.paymentDate || settlementForm.settlementDate : null,
        paymentMode: settlementForm.paymentMode,
        paymentReference: settlementForm.paymentReference.trim() || null,
        remarks: settlementForm.remarks.trim() || null,
        lines: validLines.map((l) => ({
          vehicleId: Number(l.vehicleId),
          fromDate: l.fromDate,
          uptoDate: l.uptoDate,
          days: Number(l.days || 0),
          dailyRate: Number(l.dailyRate || 0),
          amount: Number(l.amount || 0),
          remarks: l.remarks.trim() || null,
        })),
        tripBreakdown: tripItems,
        advanceBreakdown: advanceItems,
      };
      if (editingSettlementId) {
        await apiRequest(`/api/masters/driver-salary-settlements/${editingSettlementId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest('/api/masters/driver-salary-settlements', {
          method: 'POST',
          body: payload,
        });
      }
      setModalOpen(false);
      await loadAll();
      onDriversUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to save driver salary settlement');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSettlement = async (id: number) => {
    try {
      setError(null);
      await apiRequest(`/api/masters/driver-salary-settlements/${id}`, { method: 'DELETE' });
      await loadAll();
      onDriversUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete settlement');
    }
  };

  const handleSaveAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advanceForm.driverId || !advanceForm.amount || Number(advanceForm.amount) <= 0) {
      setError('Select a driver and enter an amount greater than 0.');
      return;
    }
    try {
      setSavingAdvance(true);
      setError(null);
      await apiRequest('/api/masters/driver-advances', {
        method: 'POST',
        body: {
          driverId: Number(advanceForm.driverId),
          entryDate: advanceForm.entryDate,
          entryType: advanceForm.entryType,
          amount: Number(advanceForm.amount),
          paymentMode: advanceForm.paymentMode,
          referenceNumber: advanceForm.referenceNumber.trim() || null,
          remarks: advanceForm.remarks.trim() || null,
        },
      });
      setAdvanceModalOpen(false);
      setAdvanceForm({
        driverId: '',
        entryDate: today,
        entryType: 'advance',
        amount: '',
        paymentMode: 'Cash',
        referenceNumber: '',
        remarks: '',
      });
      await loadAll();
      onDriversUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to record driver advance / deduction');
    } finally {
      setSavingAdvance(false);
    }
  };

  const handleDeleteAdvance = async (id: number) => {
    try {
      setError(null);
      await apiRequest(`/api/masters/driver-advances/${id}`, { method: 'DELETE' });
      await loadAll();
      onDriversUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete advance entry');
    }
  };

  const openMarkPaidModal = (row: DriverSalarySettlementRow) => {
    setError(null);
    setMarkPaidTarget(row);
    setMarkPaidForm({
      paymentDate: today,
      paymentMode: 'Cash',
      paymentReference: row.paymentReference || '',
    });
  };

  const handleConfirmMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!markPaidTarget) return;
    try {
      setMarkingPaid(true);
      setError(null);
      await apiRequest(`/api/masters/driver-salary-settlements/${markPaidTarget.id}/mark-paid`, {
        method: 'POST',
        body: {
          paymentDate: markPaidForm.paymentDate,
          paymentMode: markPaidForm.paymentMode,
          paymentReference: markPaidForm.paymentReference.trim() || null,
        },
      });
      setMarkPaidTarget(null);
      await loadAll();
      onDriversUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to mark settlement as paid');
    } finally {
      setMarkingPaid(false);
    }
  };

  const filteredSettlements = useMemo(() => {
    const q = settlementSearch.trim().toLowerCase();
    return settlements.filter((s) => {
      const paid = isSettlementPaid(s);
      if (modeFilter === 'Unpaid' && paid) return false;
      if (modeFilter === 'Paid' && !paid) return false;
      if (
        modeFilter !== 'ALL' &&
        modeFilter !== 'Unpaid' &&
        modeFilter !== 'Paid' &&
        s.paymentMode !== modeFilter
      ) {
        return false;
      }
      if (!q) return true;
      const vehs = (s.lines || []).map((l) => l.vehicleNumber || '').join(' ');
      const trips = (s.tripBreakdown || []).map((t) => String(t.lrNumber || '')).join(' ');
      return `${s.settlementNumber} ${s.driverName || ''} ${s.driverFatherName || ''} ${s.fromDate} ${s.uptoDate} ${s.paymentMode} ${s.paymentReference || ''} ${vehs} ${trips}`
        .toLowerCase()
        .includes(q);
    });
  }, [settlements, settlementSearch, modeFilter]);

  const openAdvancesList = useMemo(
    () => advances.filter((a) => a.status === 'open'),
    [advances]
  );

  const visibleAdvances = useMemo(
    () => (advanceStatusFilter === 'open' ? openAdvancesList : advances),
    [advances, openAdvancesList, advanceStatusFilter]
  );

  const settlementKpis = useMemo(() => {
    const paidCount = filteredSettlements.filter((r) => isSettlementPaid(r)).length;
    const unpaidCount = filteredSettlements.length - paidCount;
    const totalGross = round2(
      filteredSettlements.reduce(
        (s, r) => s + Number(r.grossPayable ?? r.totalAmount ?? 0),
        0
      )
    );
    const totalBhatta = round2(
      filteredSettlements.reduce((s, r) => s + Number(r.totalTripBhatta ?? 0), 0)
    );
    const totalRecovered = round2(
      filteredSettlements.reduce(
        (s, r) =>
          s + Number(r.totalAdvancesDeducted ?? 0) + Number(r.totalOtherDeductions ?? 0),
        0
      )
    );
    const unpaidNet = round2(
      filteredSettlements
        .filter((r) => !isSettlementPaid(r))
        .reduce((s, r) => s + Number(r.netPayable ?? r.totalAmount ?? 0), 0)
    );
    const openAdvancesTotal = round2(
      openAdvancesList.reduce((s, a) => s + Number(a.amount || 0), 0)
    );
    return {
      count: filteredSettlements.length,
      paidCount,
      unpaidCount,
      totalGross,
      totalBhatta,
      totalRecovered,
      unpaidNet,
      openAdvancesCount: openAdvancesList.length,
      openAdvancesTotal,
    };
  }, [filteredSettlements, openAdvancesList]);

  const exportSettlementsCsv = () => {
    const cols: CsvColumnDef<DriverSalarySettlementRow>[] = [
      { label: 'Settlement No', value: (r) => r.settlementNumber },
      { label: 'Settlement Date', value: (r) => r.settlementDate },
      { label: 'Driver Name', value: (r) => r.driverName || '' },
      { label: "Father's Name", value: (r) => r.driverFatherName || '' },
      { label: 'From Date', value: (r) => r.fromDate },
      { label: 'Upto Date', value: (r) => r.uptoDate },
      { label: 'Salary Type', value: (r) => SALARY_TYPE_LABELS[r.salaryType || 'per_day'] || r.salaryType || '' },
      { label: 'Trips', value: (r) => r.totalTrips ?? 0 },
      { label: 'Payable Days', value: (r) => r.totalPayableDays },
      { label: 'Base Salary (₹)', value: (r) => r.baseSalaryAmount ?? r.totalAmount },
      { label: 'Trip Bhatta (₹)', value: (r) => r.totalTripBhatta ?? 0 },
      { label: 'Gross Payable (₹)', value: (r) => r.grossPayable ?? r.totalAmount },
      { label: 'Advances Deducted (₹)', value: (r) => r.totalAdvancesDeducted ?? 0 },
      { label: 'Other Deductions (₹)', value: (r) => r.totalOtherDeductions ?? 0 },
      { label: 'Net Payable (₹)', value: (r) => r.netPayable ?? r.totalAmount },
      { label: 'Payment Status', value: (r) => (isSettlementPaid(r) ? 'Paid' : 'Unpaid') },
      { label: 'Payment Date', value: (r) => r.paymentDate || '' },
      { label: 'Payment Mode', value: (r) => r.paymentMode },
      { label: 'Payment Reference', value: (r) => r.paymentReference || '' },
      { label: 'Remarks', value: (r) => r.remarks || '' },
    ];
    exportStructuredCsv('driver_salary_settlements', filteredSettlements, cols);
  };

  if (mode === 'rates') {
    return (
      <div className="space-y-4">
        <div className="bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/70 rounded-xl px-4 py-3 flex items-start gap-3">
          <Truck className="w-4 h-4 text-blue-700 dark:text-blue-400 mt-0.5 shrink-0" />
          <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            <span className="font-semibold text-slate-900 dark:text-slate-100">Vehicle Salary Rate Master:</span>{' '}
            Define the standard daily driver salary rate per vehicle (with WEF effective date). These rates auto-populate
            whenever you prepare a Driver Salary Settlement for a vehicle.
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">{error}</div>
        )}

        {canWrite && (
          <form
            onSubmit={handleSaveRate}
            className={`bg-white dark:bg-slate-900 p-4 rounded-xl border space-y-3 [&_label]:dark:text-slate-400 [&_input]:dark:bg-slate-950 [&_input]:dark:border-slate-700 [&_input]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 ${
              editingRateId ? 'border-blue-300 dark:border-blue-700 ring-2 ring-blue-100 dark:ring-blue-900/50' : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {editingRateId ? 'Edit Vehicle Daily Salary Rate' : 'Set Vehicle Daily Driver Salary Rate'}
              </div>
              {editingRateId && (
                <button
                  type="button"
                  onClick={resetRateForm}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel Edit</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Apply Rate By
                </label>
                <select
                  value={rateForm.rateScope}
                  onChange={(e) =>
                    setRateForm((prev) => ({
                      ...prev,
                      rateScope: e.target.value as 'vehicle' | 'vehicle_type',
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                >
                  <option value="vehicle">Specific Vehicle</option>
                  <option value="vehicle_type">Vehicle Type (Fleet Class)</option>
                </select>
              </div>
              <div>
                {rateForm.rateScope === 'vehicle' ? (
                  <>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Vehicle <span className="text-red-500">*</span>
                    </label>
                    <SearchableSelect
                      required
                      options={vehicleOptions}
                      value={rateForm.vehicleId}
                      onChange={(val) => setRateForm((prev) => ({ ...prev, vehicleId: val }))}
                      placeholder="Type 2+ chars to select vehicle..."
                    />
                  </>
                ) : (
                  <>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Vehicle Type <span className="text-red-500">*</span>
                    </label>
                    <SearchableSelect
                      required
                      allowCustom
                      options={vehicleTypeOptions}
                      value={rateForm.vehicleType}
                      onChange={(val) => setRateForm((prev) => ({ ...prev, vehicleType: val }))}
                      placeholder="e.g. 12-Wheeler Tanker..."
                    />
                  </>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Fixed Monthly Salary (₹ / Month) <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={rateForm.monthlySalaryRate}
                  onChange={(e) => {
                    const mVal = e.target.value;
                    const mNum = Number(mVal);
                    setRateForm((prev) => ({
                      ...prev,
                      monthlySalaryRate: mVal,
                      dailySalaryRate:
                        mVal && Number.isFinite(mNum) ? String(round2(mNum / 30)) : '',
                    }));
                  }}
                  placeholder="e.g. 25000"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Auto Per-Day Rate (Monthly ÷ 30)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={rateForm.dailySalaryRate}
                  onChange={(e) => {
                    const dVal = e.target.value;
                    const dNum = Number(dVal);
                    setRateForm((prev) => ({
                      ...prev,
                      dailySalaryRate: dVal,
                      monthlySalaryRate:
                        dVal && Number.isFinite(dNum) ? String(round2(dNum * 30)) : '',
                    }));
                  }}
                  placeholder="e.g. 833.33"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Effective From <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={rateForm.effectiveFrom}
                    onChange={(e) => setRateForm((prev) => ({ ...prev, effectiveFrom: e.target.value }))}
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Effective To
                  </label>
                  <input
                    type="date"
                    value={rateForm.effectiveTo}
                    onChange={(e) => setRateForm((prev) => ({ ...prev, effectiveTo: e.target.value }))}
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
                <select
                  value={rateForm.status}
                  onChange={(e) =>
                    setRateForm((prev) => ({ ...prev, status: e.target.value as 'active' | 'inactive' }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            {(Number(rateForm.monthlySalaryRate) > 0 || Number(rateForm.dailySalaryRate) > 0) && (
              <FormulaBreakdownCard
                title="Vehicle Monthly Salary → Per-LR Allocation Preview"
                formulaSummary="(Monthly Salary ÷ 30) × Route Benchmark Days"
                steps={[
                  {
                    label: 'Fixed Monthly Vehicle Salary',
                    value: formatINRDecimals(
                      Number(rateForm.monthlySalaryRate) || Number(rateForm.dailySalaryRate) * 30
                    ),
                  },
                  {
                    label: 'Daily Salary Rate (÷ 30 days)',
                    value: `${formatINRDecimals(
                      Number(rateForm.dailySalaryRate) || Number(rateForm.monthlySalaryRate) / 30
                    )} / day`,
                  },
                  {
                    label: 'Example 6-Day Route (e.g. Panipat)',
                    expression: `${formatINRDecimals(
                      Number(rateForm.dailySalaryRate) || Number(rateForm.monthlySalaryRate) / 30
                    )} × 6 days`,
                    value: formatINRDecimals(
                      round2(
                        (Number(rateForm.dailySalaryRate) || Number(rateForm.monthlySalaryRate) / 30) * 6
                      )
                    ),
                    highlight: true,
                  },
                ]}
                finalLabel="Sample Per-LR Salary Cost (6-Day Benchmark)"
                finalValue={formatINRDecimals(
                  round2(
                    (Number(rateForm.dailySalaryRate) || Number(rateForm.monthlySalaryRate) / 30) * 6
                  )
                )}
              />
            )}

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="flex-1">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Remarks</label>
                <input
                  value={rateForm.remarks}
                  onChange={(e) => setRateForm((prev) => ({ ...prev, remarks: e.target.value }))}
                  placeholder="Optional note (e.g. Fixed monthly driver salary for 25 KL Tanker)"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white disabled:opacity-50 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : editingRateId ? 'Update Rate' : 'Save Salary Rate'}</span>
              </button>
            </div>
          </form>
        )}

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Vehicle Monthly &amp; Daily Salary Rates ({filteredRates.length})
            </div>
            <div className="flex items-center gap-2">
              <SuggestFilterInput
                value={rateSearch}
                onChange={setRateSearch}
                suggestions={rateSuggestions}
                placeholder="Type 2+ chars to search vehicle or type..."
                className="w-56"
              />
              <button
                type="button"
                disabled={filteredRates.length === 0}
                onClick={exportRatesCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4">Vehicle / Type Scope</th>
                  <th className="py-2.5 px-3 text-right">Monthly Salary (₹/mo)</th>
                  <th className="py-2.5 px-3 text-right">Daily Rate (÷30)</th>
                  <th className="py-2.5 px-3">Effective Dates</th>
                  <th className="py-2.5 px-3">Remarks</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400 dark:text-slate-500">
                      Loading vehicle salary rates...
                    </td>
                  </tr>
                ) : filteredRates.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500 dark:text-slate-400">
                      No vehicle salary rates configured yet.
                    </td>
                  </tr>
                ) : (
                  filteredRates.map((r) => {
                    const monthly =
                      r.monthlySalaryRate !== null && r.monthlySalaryRate !== undefined
                        ? Number(r.monthlySalaryRate)
                        : round2(Number(r.dailySalaryRate || 0) * 30);
                    return (
                      <tr
                        key={r.id}
                        className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${editingRateId === r.id ? 'bg-blue-50/60 dark:bg-blue-950/30' : ''}`}
                      >
                        <td className="py-2.5 px-4">
                          {r.vehicleId ? (
                            <>
                              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {r.vehicleNumber || `Vehicle #${r.vehicleId}`}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {r.vehicleType || 'Specific Vehicle'}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="font-semibold text-indigo-700 dark:text-indigo-400">
                                {r.vehicleType || 'Vehicle Type'}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Vehicle Type Default
                              </div>
                            </>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formatINR(monthly)} / mo
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {formatINRDecimals(r.dailySalaryRate)} / day
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {r.effectiveFrom} {r.effectiveTo ? `→ ${r.effectiveTo}` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 max-w-[220px] truncate">{r.remarks || '-'}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={
                              r.status === 'active'
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : 'text-slate-400 dark:text-slate-500'
                            }
                          >
                            {r.status === 'active' ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRateId(r.id);
                                setRateForm({
                                  rateScope: r.vehicleId ? 'vehicle' : 'vehicle_type',
                                  vehicleId: r.vehicleId ? String(r.vehicleId) : '',
                                  vehicleType: r.vehicleType || '',
                                  monthlySalaryRate: String(monthly),
                                  dailySalaryRate: String(r.dailySalaryRate),
                                  effectiveFrom: r.effectiveFrom,
                                  effectiveTo: r.effectiveTo || '',
                                  remarks: r.remarks || '',
                                  status: r.status === 'inactive' ? 'inactive' : 'active',
                                });
                              }}
                              className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit rate"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRate(r.id)}
                              className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                              title="Delete rate"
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
        </div>
      </div>
    );
  }

  // ---- Driver Salary, Bhatta & Advance Settlement Mode ----
  return (
    <div className="space-y-4">
      {error && !modalOpen && !advanceModalOpen && !markPaidTarget && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="underline ml-2">
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Driver Settlements</div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {settlementKpis.count}
            </span>
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
              {settlementKpis.paidCount} Paid
            </span>
            <span className="text-[11px] text-slate-400">·</span>
            <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
              {settlementKpis.unpaidCount} Unpaid
            </span>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Gross Salary + Bhatta</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400 mt-1">
            {formatINR(settlementKpis.totalGross)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Includes {formatINR(settlementKpis.totalBhatta)} trip bhatta
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Open Driver Advances</div>
          <div className="text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-1">
            {formatINR(settlementKpis.openAdvancesTotal)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {settlementKpis.openAdvancesCount} open · {formatINR(settlementKpis.totalRecovered)} recovered
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Unpaid Net Payout</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1">
            {formatINR(settlementKpis.unpaidNet)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Pending disbursement to drivers
          </div>
        </div>
      </div>

      {/* Filter & Actions Bar */}
      <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={settlementSearch}
              onChange={(e) => setSettlementSearch(e.target.value)}
              placeholder="Search settlement no, driver, LR, vehicle..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as any)}
            className="px-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Status / Modes</option>
            <option value="Unpaid">Unpaid Only</option>
            <option value="Paid">Paid Only</option>
            <option value="Cash">Cash</option>
            <option value="Bank">Bank</option>
            <option value="UPI">UPI</option>
            <option value="NEFT">NEFT</option>
            <option value="Cheque">Cheque</option>
          </select>
          <button
            type="button"
            onClick={() => setShowAdvancesPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              showAdvancesPanel
                ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>Advances Ledger ({openAdvancesList.length} open)</span>
            {showAdvancesPanel ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setAdvanceModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>Record Advance / Deduction</span>
            </button>
          )}
          <button
            type="button"
            disabled={filteredSettlements.length === 0}
            onClick={exportSettlementsCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openCreateSettlement}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Driver Settlement</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Driver Cash Advances & Deductions Ledger */}
      {showAdvancesPanel && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
              <Wallet className="w-3.5 h-3.5 text-rose-500" />
              Driver Cash Advances &amp; Deductions Register
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-white dark:bg-slate-900 text-[11px]">
              <button
                type="button"
                onClick={() => setAdvanceStatusFilter('open')}
                className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                  advanceStatusFilter === 'open'
                    ? 'bg-slate-900 dark:bg-slate-700 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Open ({openAdvancesList.length})
              </button>
              <button
                type="button"
                onClick={() => setAdvanceStatusFilter('all')}
                className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                  advanceStatusFilter === 'all'
                    ? 'bg-slate-900 dark:bg-slate-700 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All ({advances.length})
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-2 px-4">Date</th>
                  <th className="py-2 px-3">Driver</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Mode / Ref</th>
                  <th className="py-2 px-3">Remarks</th>
                  <th className="py-2 px-3 text-right">Amount</th>
                  <th className="py-2 px-3 text-center">Status</th>
                  <th className="py-2 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {visibleAdvances.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-slate-500 dark:text-slate-400">
                      No {advanceStatusFilter === 'open' ? 'open ' : ''}driver advances or deductions recorded.
                    </td>
                  </tr>
                ) : (
                  visibleAdvances.map((adv) => (
                    <tr key={adv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-4 font-mono text-slate-700 dark:text-slate-300">{adv.entryDate}</td>
                      <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                        {adv.driverName || `Driver #${adv.driverId}`}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            adv.entryType === 'advance'
                              ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                              : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                          }`}
                        >
                          {adv.entryType === 'advance' ? 'Cash Advance' : 'Deduction'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-400 font-mono text-[11px]">
                        {adv.paymentMode}
                        {adv.referenceNumber ? ` · ${adv.referenceNumber}` : ''}
                      </td>
                      <td className="py-2 px-3 text-slate-500 dark:text-slate-400 max-w-[200px] truncate">
                        {adv.remarks || '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {formatINR(adv.amount)}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold ${
                            adv.status === 'settled'
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              : 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {adv.status === 'settled' ? 'Recovered' : 'Open'}
                        </span>
                      </td>
                      <td className="py-2 px-4 text-right">
                        {canDelete && adv.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => handleDeleteAdvance(adv.id)}
                            title="Delete open entry"
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Settlement Register Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-4">Settlement No &amp; Date</th>
                <th className="py-2.5 px-3">Driver</th>
                <th className="py-2.5 px-3">Period</th>
                <th className="py-2.5 px-3">Trips / Vehicles</th>
                <th className="py-2.5 px-3 text-right">Gross (Sal + Bhatta)</th>
                <th className="py-2.5 px-3 text-right">Adv / Deduct</th>
                <th className="py-2.5 px-3 text-right">Net Payable</th>
                <th className="py-2.5 px-3">Payment Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400 dark:text-slate-500">
                    Loading driver settlements...
                  </td>
                </tr>
              ) : filteredSettlements.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No driver settlements recorded yet. Click &ldquo;New Driver Settlement&rdquo; to generate one.
                  </td>
                </tr>
              ) : (
                filteredSettlements.map((s) => {
                  const paid = isSettlementPaid(s);
                  const baseSal = Number(s.baseSalaryAmount ?? s.totalAmount ?? 0);
                  const bhatta = Number(s.totalTripBhatta ?? 0);
                  const gross = Number(s.grossPayable ?? round2(baseSal + bhatta));
                  const totalDed = round2(
                    Number(s.totalAdvancesDeducted ?? 0) + Number(s.totalOtherDeductions ?? 0)
                  );
                  const net = Number(s.netPayable ?? s.totalAmount ?? 0);
                  const tripsCount = Number(s.totalTrips ?? 0);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 align-top">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{s.settlementNumber}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{s.settlementDate}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {s.driverName || `Driver #${s.driverId}`}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.driverFatherName ? `S/o ${s.driverFatherName} · ` : ''}
                          {SALARY_TYPE_LABELS[s.salaryType || 'per_day'] || s.salaryType || 'Per Day'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-700 dark:text-slate-300">
                        <div>{s.fromDate}</div>
                        <div className="text-[11px] text-slate-400">&rarr; {s.uptoDate}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="space-y-0.5">
                          {tripsCount > 0 && (
                            <div className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                              {tripsCount} trip{tripsCount > 1 ? 's' : ''}
                              {Number(s.totalKm || 0) > 0 ? ` · ${Number(s.totalKm).toFixed(0)} km` : ''}
                            </div>
                          )}
                          {(s.lines || []).slice(0, 2).map((l, idx) => (
                            <div key={idx} className="text-[11px] text-slate-700 dark:text-slate-300 font-mono">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {l.vehicleNumber || `#${l.vehicleId}`}
                              </span>{' '}
                              · {l.days}d @ ₹{l.dailyRate}
                            </div>
                          ))}
                          {(s.lines || []).length > 2 && (
                            <div className="text-[10px] text-slate-400">
                              +{(s.lines || []).length - 2} more vehicle row(s)
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{formatINR(gross)}</div>
                        {bhatta > 0 && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            Sal {formatINR(baseSal)} + Bh {formatINR(bhatta)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className={totalDed > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-400'}>
                          {totalDed > 0 ? `− ${formatINR(totalDed)}` : '₹0'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{formatINR(net)}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {paid ? (
                          <div>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-3 h-3" />
                              Paid · {s.paymentMode}
                            </span>
                            <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
                              {s.paymentDate || s.settlementDate}
                              {s.paymentReference ? ` · ${s.paymentReference}` : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            <Clock className="w-3 h-3" />
                            Unpaid
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canWrite && !paid && (
                            <button
                              type="button"
                              onClick={() => openMarkPaidModal(s)}
                              className="inline-flex items-center gap-1 px-2 py-1 mr-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                              title="Mark Settlement as Paid"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Mark Paid</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setViewSlip(s)}
                            className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 cursor-pointer"
                            title="View / Print Settlement Slip"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => openEditSettlement(s)}
                              className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit settlement"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSettlement(s.id)}
                              className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                              title="Delete settlement"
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

      {/* Record Driver Advance / Deduction Modal */}
      {advanceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden [&_label]:dark:text-slate-400 [&_input]:dark:bg-slate-950 [&_input]:dark:border-slate-700 [&_input]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Record Driver Advance or Deduction
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Cash advances automatically increment the driver&apos;s Advance Balance until recovered in settlement.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdvanceModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAdvance} className="p-5 space-y-3.5">
              {error && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Driver <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  required
                  options={driverOptions}
                  value={advanceForm.driverId}
                  onChange={(val) => setAdvanceForm((prev) => ({ ...prev, driverId: val }))}
                  placeholder="Select driver..."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Entry Type <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={advanceForm.entryType}
                    onChange={(e) =>
                      setAdvanceForm((prev) => ({
                        ...prev,
                        entryType: e.target.value as 'advance' | 'deduction',
                      }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="advance">Cash Advance (Kharchi)</option>
                    <option value="deduction">Other Deduction / Penalty</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={advanceForm.entryDate}
                    onChange={(e) => setAdvanceForm((prev) => ({ ...prev, entryDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Amount (₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    step="0.01"
                    value={advanceForm.amount}
                    onChange={(e) => setAdvanceForm((prev) => ({ ...prev, amount: e.target.value }))}
                    placeholder="e.g. 3000"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment Mode</label>
                  <select
                    value={advanceForm.paymentMode}
                    onChange={(e) =>
                      setAdvanceForm((prev) => ({
                        ...prev,
                        paymentMode: e.target.value as Exclude<DriverPaymentMode, 'Unpaid'>,
                      }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    {PAID_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Reference / Voucher No.</label>
                <input
                  value={advanceForm.referenceNumber}
                  onChange={(e) => setAdvanceForm((prev) => ({ ...prev, referenceNumber: e.target.value }))}
                  placeholder="Optional cash voucher / UPI ref"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Remarks</label>
                <input
                  value={advanceForm.remarks}
                  onChange={(e) => setAdvanceForm((prev) => ({ ...prev, remarks: e.target.value }))}
                  placeholder="e.g. En-route kharchi paid at Kandla terminal"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setAdvanceModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAdvance}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 cursor-pointer"
                >
                  {savingAdvance ? 'Saving...' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mark Settlement as Paid Modal */}
      {markPaidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden [&_label]:dark:text-slate-400 [&_input]:dark:bg-slate-950 [&_input]:dark:border-slate-700 [&_input]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Mark Settlement as Paid
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {markPaidTarget.settlementNumber} · {markPaidTarget.driverName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMarkPaidTarget(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmMarkPaid} className="p-5 space-y-4">
              {error && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Gross Payable (Salary + Bhatta)</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatINR(markPaidTarget.grossPayable ?? markPaidTarget.totalAmount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Advances &amp; Deductions Recovered</span>
                  <span className="font-mono text-rose-600 dark:text-rose-400">
                    − {formatINR(
                      round2(
                        Number(markPaidTarget.totalAdvancesDeducted ?? 0) +
                          Number(markPaidTarget.totalOtherDeductions ?? 0)
                      )
                    )}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800 text-sm font-bold">
                  <span className="text-slate-900 dark:text-slate-100">Net Payout to Driver</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {formatINR(markPaidTarget.netPayable ?? markPaidTarget.totalAmount)}
                  </span>
                </div>
              </div>

              {Number(markPaidTarget.totalAdvancesDeducted ?? 0) > 0 && (
                <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-[11px] text-blue-800 dark:text-blue-200">
                  Confirming payment will mark included advances as recovered and automatically reduce{' '}
                  <strong>{markPaidTarget.driverName}</strong>&apos;s Advance Balance by{' '}
                  <strong className="font-mono">{formatINR(markPaidTarget.totalAdvancesDeducted)}</strong>.
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Payment Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={markPaidForm.paymentDate}
                    onChange={(e) => setMarkPaidForm((prev) => ({ ...prev, paymentDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Payment Mode <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={markPaidForm.paymentMode}
                    onChange={(e) =>
                      setMarkPaidForm((prev) => ({
                        ...prev,
                        paymentMode: e.target.value as Exclude<DriverPaymentMode, 'Unpaid'>,
                      }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    {PAID_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Payment Reference / UTR / Cheque No.
                </label>
                <input
                  value={markPaidForm.paymentReference}
                  onChange={(e) => setMarkPaidForm((prev) => ({ ...prev, paymentReference: e.target.value }))}
                  placeholder="Optional UTR / Cash voucher no"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setMarkPaidTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={markingPaid}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{markingPaid ? 'Processing...' : 'Confirm Payment'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Driver Settlement Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-5xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[92vh] overflow-y-auto [&_label]:dark:text-slate-400 [&_input]:dark:bg-slate-950 [&_input]:dark:border-slate-700 [&_input]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_textarea]:dark:bg-slate-950 [&_textarea]:dark:border-slate-700 [&_textarea]:dark:text-slate-100">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  {editingSettlementId ? 'Edit Driver Salary, Bhatta & Advance Settlement' : 'New Driver Salary, Bhatta & Advance Settlement'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Auto-pull completed trips, driver salary rate, trip bhatta, and open cash advances for transparent payout calculation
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

            <form onSubmit={handleSaveSettlement} className="p-6 space-y-5">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              {/* Driver & Period Header */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Settlement No <span className="text-slate-400 font-normal">(Auto if blank)</span>
                  </label>
                  <input
                    value={settlementForm.settlementNumber}
                    onChange={(e) =>
                      setSettlementForm((prev) => ({ ...prev, settlementNumber: e.target.value }))
                    }
                    placeholder="Auto e.g. DSAL-1001"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div className="md:col-span-5">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Driver <span className="text-red-500">*</span>
                  </label>
                  <SearchableSelect
                    required
                    options={driverOptions}
                    value={settlementForm.driverId}
                    onChange={(val) => {
                      const dObj = drivers.find((d) => String(d.id) === val);
                      setSettlementForm((prev) => ({
                        ...prev,
                        driverId: val,
                        salaryType: dObj?.salaryType || prev.salaryType,
                        salaryRate: dObj ? String(dObj.salaryRate || 0) : prev.salaryRate,
                      }));
                    }}
                    placeholder="Select driver..."
                  />
                </div>
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Settlement Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={settlementForm.settlementDate}
                    onChange={(e) =>
                      setSettlementForm((prev) => ({ ...prev, settlementDate: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Period From <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={settlementForm.fromDate}
                    onChange={(e) => setSettlementForm((prev) => ({ ...prev, fromDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Period Upto <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={settlementForm.uptoDate}
                    onChange={(e) => setSettlementForm((prev) => ({ ...prev, uptoDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div className="md:col-span-6 flex flex-col justify-end gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={previewing || !settlementForm.driverId}
                      onClick={() => handleAutoPullPreview()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {previewing ? 'Pulling Trips & Advances...' : 'Auto-Pull Trips, Salary, Bhatta & Advances'}
                      </span>
                    </button>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includePendingLrs}
                        onChange={(e) => setIncludePendingLrs(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Include in-transit LRs
                    </label>
                  </div>
                </div>
              </div>

              {/* Driver Salary Profile Strip */}
              {selectedDriverObj && (
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {selectedDriverObj.fullName}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium text-[11px]">
                      Pay Basis: {SALARY_TYPE_LABELS[selectedDriverObj.salaryType] || selectedDriverObj.salaryType} @{' '}
                      {formatINR(selectedDriverObj.salaryRate)}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-mono font-medium text-[11px]">
                      Current Advance Balance: {formatINR(selectedDriverObj.advanceBalance)}
                    </span>
                  </div>
                  {previewInfo && (
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                      {previewInfo}
                    </span>
                  )}
                </div>
              )}

              {/* Section 1: Completed Trips / LRs Breakdown */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    1. Completed Trips / LRs in Period ({formTotals.totalTrips} selected · {formTotals.totalKm.toFixed(0)} km)
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                    Trip Bhatta: <strong>{formatINR(formTotals.totalBhatta)}</strong>
                  </div>
                </div>
                {tripItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                    No completed trips loaded yet. Select a driver and click{' '}
                    <strong>Auto-Pull Trips, Salary, Bhatta &amp; Advances</strong>, or enter Vehicle-Wise Day Breakdown below.
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          <th className="py-2 px-2.5 w-8 text-center">Inc</th>
                          <th className="py-2 px-2.5">LR No &amp; Date</th>
                          <th className="py-2 px-2.5">Vehicle</th>
                          <th className="py-2 px-2.5">Route</th>
                          <th className="py-2 px-2.5 text-right">KM</th>
                          <th className="py-2 px-2.5 text-right w-28">Trip Salary (₹)</th>
                          <th className="py-2 px-2.5 text-right w-28">Trip Bhatta (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {tripItems.map((t, idx) => (
                          <tr
                            key={`${t.lrId}-${idx}`}
                            className={t.included ? '' : 'opacity-45 bg-slate-50/50 dark:bg-slate-950/30'}
                          >
                            <td className="py-1.5 px-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={t.included}
                                onChange={(e) => updateTripItem(idx, { included: e.target.checked })}
                                className="rounded border-slate-300"
                              />
                            </td>
                            <td className="py-1.5 px-2.5 whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {t.lrNumber}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">{t.lrDate}</div>
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {t.vehicleNumber}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700 dark:text-slate-300">
                              {t.loadingStation} → {t.destinationStation}
                            </td>
                            <td className="py-1.5 px-2.5 text-right font-mono text-slate-600 dark:text-slate-400">
                              {t.distanceKm > 0 ? t.distanceKm.toFixed(0) : '—'}
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                disabled={!t.included}
                                value={t.tripSalary}
                                onChange={(e) =>
                                  updateTripItem(idx, { tripSalary: Math.max(0, Number(e.target.value) || 0) })
                                }
                                className="w-full px-2 py-1 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                disabled={!t.included}
                                value={t.tripBhatta}
                                onChange={(e) =>
                                  updateTripItem(idx, { tripBhatta: Math.max(0, Number(e.target.value) || 0) })
                                }
                                className="w-full px-2 py-1 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Section 2: Vehicle-Wise Day Breakdown (Preserves Rate Master workflow) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    2. Vehicle-Wise Day Breakdown ({lines.length} row{lines.length === 1 ? '' : 's'})
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={suggesting}
                      onClick={handleAutoSuggest}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{suggesting ? 'Loading...' : 'Auto-Fill Vehicle Assignments'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLines((prev) => [...prev, createBlankLine(settlementForm.fromDate, settlementForm.uptoDate)])
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Vehicle Row</span>
                    </button>
                  </div>
                </div>

                {lines.length > 0 && (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          <th className="py-2 px-2.5 min-w-[180px]">Vehicle *</th>
                          <th className="py-2 px-2">From Date *</th>
                          <th className="py-2 px-2">Upto Date *</th>
                          <th className="py-2 px-2 w-20 text-right">Days</th>
                          <th className="py-2 px-2 w-28 text-right">Daily Rate (₹)</th>
                          <th className="py-2 px-2 w-32 text-right">Amount (₹)</th>
                          <th className="py-2 px-2 min-w-[140px]">Remarks</th>
                          <th className="py-2 px-2 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                        {lines.map((row, idx) => (
                          <tr key={idx} className="align-top">
                            <td className="p-2">
                              <SearchableSelect
                                options={vehicleOptions}
                                value={row.vehicleId}
                                onChange={(val) => updateLine(idx, { vehicleId: val })}
                                placeholder="Select vehicle..."
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="date"
                                required
                                value={row.fromDate}
                                onChange={(e) => updateLine(idx, { fromDate: e.target.value })}
                                className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="date"
                                required
                                value={row.uptoDate}
                                onChange={(e) => updateLine(idx, { uptoDate: e.target.value })}
                                className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                value={row.days}
                                onChange={(e) => updateLine(idx, { days: e.target.value })}
                                className="w-full px-2 py-1.5 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={row.dailyRate}
                                onChange={(e) => updateLine(idx, { dailyRate: e.target.value })}
                                className="w-full px-2 py-1.5 text-xs font-mono text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={row.amount}
                                onChange={(e) => updateLine(idx, { amount: e.target.value })}
                                className="w-full px-2 py-1.5 text-xs font-mono font-semibold text-right rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                value={row.remarks}
                                onChange={(e) => updateLine(idx, { remarks: e.target.value })}
                                placeholder="Optional note"
                                className="w-full px-2 py-1.5 text-xs rounded border border-slate-200"
                              />
                            </td>
                            <td className="p-2 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  setLines((prev) => {
                                    const next = prev.filter((_, i) => i !== idx);
                                    syncLinesIntoBaseSalary(next, settlementForm.salaryType);
                                    return next;
                                  });
                                }}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Section 3: Open Advances & Deductions to Recover */}
              {advanceItems.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    3. Open Advances &amp; Deductions to Recover ({advanceItems.filter((a) => a.included).length} selected)
                  </div>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                    {advanceItems.map((adv, idx) => (
                      <label
                        key={adv.advanceId}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2 text-xs cursor-pointer ${
                          adv.included ? 'bg-rose-50/40 dark:bg-rose-950/20' : 'opacity-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={adv.included}
                            onChange={() => toggleAdvanceItem(idx)}
                            className="rounded border-slate-300"
                          />
                          <span className="font-mono text-[11px] text-slate-500">{adv.entryDate}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              adv.entryType === 'advance'
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                            }`}
                          >
                            {adv.entryType}
                          </span>
                          <span className="text-slate-700 dark:text-slate-300 truncate">
                            {adv.remarks || `${adv.paymentMode} ${adv.referenceNumber || ''}`}
                          </span>
                        </div>
                        <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                          − {formatINR(adv.amount)}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Section 4: Editable Summary Inputs, Payment Mode & Live Equation */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-7 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Base Salary (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={settlementForm.baseSalaryAmount}
                        onChange={(e) =>
                          setSettlementForm((prev) => ({ ...prev, baseSalaryAmount: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Trip Bhatta (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={settlementForm.totalTripBhatta}
                        onChange={(e) =>
                          setSettlementForm((prev) => ({ ...prev, totalTripBhatta: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Advances Deducted (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={settlementForm.totalAdvancesDeducted}
                        onChange={(e) =>
                          setSettlementForm((prev) => ({ ...prev, totalAdvancesDeducted: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Other Deductions (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={settlementForm.totalOtherDeductions}
                        onChange={(e) =>
                          setSettlementForm((prev) => ({ ...prev, totalOtherDeductions: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment Status / Mode</label>
                      <select
                        value={settlementForm.paymentMode}
                        onChange={(e) =>
                          setSettlementForm((prev) => ({
                            ...prev,
                            paymentMode: e.target.value as DriverPaymentMode,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                      >
                        <option value="Unpaid">Unpaid (Save Draft)</option>
                        <option value="Cash">Paid — Cash</option>
                        <option value="Bank">Paid — Bank</option>
                        <option value="UPI">Paid — UPI</option>
                        <option value="NEFT">Paid — NEFT</option>
                        <option value="Cheque">Paid — Cheque</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment Date</label>
                      <input
                        type="date"
                        disabled={settlementForm.paymentMode === 'Unpaid'}
                        value={settlementForm.paymentDate}
                        onChange={(e) =>
                          setSettlementForm((prev) => ({ ...prev, paymentDate: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment Ref / UTR</label>
                      <input
                        value={settlementForm.paymentReference}
                        onChange={(e) =>
                          setSettlementForm((prev) => ({ ...prev, paymentReference: e.target.value }))
                        }
                        placeholder="Optional UTR / voucher"
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Settlement Remarks</label>
                    <textarea
                      rows={2}
                      value={settlementForm.remarks}
                      onChange={(e) => setSettlementForm((prev) => ({ ...prev, remarks: e.target.value }))}
                      placeholder="Advance adjustment, shortage recovery, or payroll remarks..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                    />
                  </div>
                </div>

                {/* Live Payout Summary Box */}
                <div className="lg:col-span-5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 pb-1 border-b border-slate-200 dark:border-slate-700">
                    Payout Equation
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Base Salary ({formTotals.totalTrips > 0 ? `${formTotals.totalTrips} trips` : `${formTotals.totalDays} days`})</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {formatINR(formTotals.baseSalary)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Plus: Trip Bhatta</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      + {formatINR(formTotals.totalBhatta)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-dashed border-slate-200 dark:border-slate-700 font-semibold">
                    <span className="text-slate-800 dark:text-slate-200">Gross Payable</span>
                    <span className="font-mono text-slate-900 dark:text-slate-100">
                      {formatINR(formTotals.grossPayable)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Less: Cash Advances Recovered</span>
                    <span className="font-mono text-rose-600 dark:text-rose-400">
                      − {formatINR(formTotals.advancesDeducted)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Less: Other Deductions</span>
                    <span className="font-mono text-rose-600 dark:text-rose-400">
                      − {formatINR(formTotals.otherDeductions)}
                    </span>
                  </div>
                  <div className="flex justify-between items-baseline text-sm border-t-2 border-slate-300 dark:border-slate-600 pt-2">
                    <span className="font-bold text-slate-900 dark:text-slate-100">Net Payable to Driver</span>
                    <span
                      className={`font-mono text-base font-bold ${
                        formTotals.netPayable >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {formatINR(formTotals.netPayable)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                    {numberToIndianRupeesWords(Math.max(0, formTotals.netPayable))}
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
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white disabled:opacity-50 cursor-pointer"
                >
                  <IndianRupee className="w-3.5 h-3.5" />
                  <span>
                    {saving
                      ? 'Saving...'
                      : editingSettlementId
                      ? 'Update Settlement'
                      : 'Save Driver Settlement'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable / PDF Driver Settlement Slip Modal */}
      {viewSlip && (() => {
        const slipPaid = isSettlementPaid(viewSlip);
        const slipBase = Number(viewSlip.baseSalaryAmount ?? viewSlip.totalAmount ?? 0);
        const slipBhatta = Number(viewSlip.totalTripBhatta ?? 0);
        const slipGross = Number(viewSlip.grossPayable ?? round2(slipBase + slipBhatta));
        const slipAdv = Number(viewSlip.totalAdvancesDeducted ?? 0);
        const slipOther = Number(viewSlip.totalOtherDeductions ?? 0);
        const slipNet = Number(viewSlip.netPayable ?? viewSlip.totalAmount ?? 0);
        const slipTrips = (Array.isArray(viewSlip.tripBreakdown)
          ? (viewSlip.tripBreakdown as unknown as DriverSettlementTripItem[])
          : []
        ).filter((t) => t.included !== false);
        const slipAdvances = (Array.isArray(viewSlip.advanceBreakdown)
          ? (viewSlip.advanceBreakdown as unknown as DriverSettlementAdvanceItem[])
          : []
        ).filter((a) => a.included !== false);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 print:p-0 print:bg-white print:static">
            <div className="w-full max-w-3xl rounded-xl bg-white text-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl max-h-[92vh] overflow-y-auto print:max-h-none print:shadow-none print:border-0 print:rounded-none">
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between print:hidden">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Driver Settlement Slip — {viewSlip.settlementNumber}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print / Save PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewSlip(null)}
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-4 text-xs bg-white text-slate-900">
                <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between">
                  <div>
                    <div className="font-display text-lg font-bold text-slate-900">
                      {companyName || 'Transport Fleet ERP'}
                    </div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-600 mt-0.5">
                      Driver Salary, Bhatta &amp; Advance Settlement Slip
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold text-slate-900">{viewSlip.settlementNumber}</div>
                    <div className="text-slate-600">Date: {viewSlip.settlementDate}</div>
                    <div className="text-slate-700 font-semibold">
                      Status: {slipPaid ? `PAID (${viewSlip.paymentMode})` : 'UNPAID'}
                    </div>
                    {slipPaid && viewSlip.paymentDate && (
                      <div className="text-[11px] text-slate-500">
                        Paid On: {viewSlip.paymentDate}
                        {viewSlip.paymentReference ? ` · Ref: ${viewSlip.paymentReference}` : ''}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 rounded-lg p-3 border border-slate-200">
                  <div className="col-span-2">
                    <div className="text-[10px] uppercase text-slate-500">Driver Name</div>
                    <div className="font-semibold text-slate-900">
                      {viewSlip.driverName}{' '}
                      {viewSlip.driverFatherName ? `S/o ${viewSlip.driverFatherName}` : ''}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500">Settlement Period</div>
                    <div className="font-mono font-semibold text-slate-900">
                      {viewSlip.fromDate} → {viewSlip.uptoDate}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500">Pay Basis</div>
                    <div className="font-semibold text-slate-900">
                      {SALARY_TYPE_LABELS[viewSlip.salaryType || 'per_day'] || viewSlip.salaryType || 'Per Day'}
                      {Number(viewSlip.salaryRate || 0) > 0 ? ` (${formatINR(viewSlip.salaryRate)})` : ''}
                    </div>
                  </div>
                </div>

                {/* Trip-Wise LR Breakdown */}
                {slipTrips.length > 0 && (
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      1. Completed Trips &amp; Trip Bhatta Breakdown ({slipTrips.length} Trips)
                    </div>
                    <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 font-semibold text-slate-700">
                          <th className="py-1.5 px-2 border border-slate-300">#</th>
                          <th className="py-1.5 px-2 border border-slate-300">LR No.</th>
                          <th className="py-1.5 px-2 border border-slate-300">Date</th>
                          <th className="py-1.5 px-2 border border-slate-300">Vehicle</th>
                          <th className="py-1.5 px-2 border border-slate-300">Route</th>
                          <th className="py-1.5 px-2 border border-slate-300 text-right">KM</th>
                          <th className="py-1.5 px-2 border border-slate-300 text-right">Trip Salary</th>
                          <th className="py-1.5 px-2 border border-slate-300 text-right">Trip Bhatta</th>
                        </tr>
                      </thead>
                      <tbody>
                        {slipTrips.map((t, idx) => (
                          <tr key={`${t.lrId}-${idx}`}>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono">{idx + 1}</td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono font-semibold">{t.lrNumber}</td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono">{t.lrDate}</td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono">{t.vehicleNumber}</td>
                            <td className="py-1.5 px-2 border border-slate-300">
                              {t.loadingStation} → {t.destinationStation}
                            </td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                              {Number(t.distanceKm || 0) > 0 ? Number(t.distanceKm).toFixed(0) : '—'}
                            </td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                              {formatINR(t.tripSalary)}
                            </td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                              {formatINR(t.tripBhatta)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Vehicle-Wise Day Breakdown */}
                {(viewSlip.lines || []).length > 0 && (
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      {slipTrips.length > 0 ? '2.' : '1.'} Vehicle-Wise Duty Days Breakdown
                    </div>
                    <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 font-semibold text-slate-700">
                          <th className="py-1.5 px-2 border border-slate-300">#</th>
                          <th className="py-1.5 px-2 border border-slate-300">Vehicle No.</th>
                          <th className="py-1.5 px-2 border border-slate-300">From Date</th>
                          <th className="py-1.5 px-2 border border-slate-300">Upto Date</th>
                          <th className="py-1.5 px-2 border border-slate-300 text-right">Days</th>
                          <th className="py-1.5 px-2 border border-slate-300 text-right">Daily Rate</th>
                          <th className="py-1.5 px-2 border border-slate-300 text-right">Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(viewSlip.lines || []).map((l, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono">{idx + 1}</td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono font-semibold">
                              {l.vehicleNumber || `#${l.vehicleId}`}
                            </td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono">{l.fromDate}</td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono">{l.uptoDate}</td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">{l.days}</td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                              {formatINR(l.dailyRate)}
                            </td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono font-semibold text-right">
                              {formatINR(l.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Advances & Deductions Itemized */}
                {slipAdvances.length > 0 && (
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      Cash Advances &amp; Deductions Adjusted
                    </div>
                    <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 font-semibold text-slate-700">
                          <th className="py-1.5 px-2 border border-slate-300">Date</th>
                          <th className="py-1.5 px-2 border border-slate-300">Type</th>
                          <th className="py-1.5 px-2 border border-slate-300">Mode / Remarks</th>
                          <th className="py-1.5 px-2 border border-slate-300 text-right">Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {slipAdvances.map((a, idx) => (
                          <tr key={`${a.advanceId}-${idx}`}>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono">{a.entryDate}</td>
                            <td className="py-1.5 px-2 border border-slate-300 uppercase font-medium">
                              {a.entryType}
                            </td>
                            <td className="py-1.5 px-2 border border-slate-300">
                              {a.paymentMode}
                              {a.referenceNumber ? ` · ${a.referenceNumber}` : ''}
                              {a.remarks ? ` · ${a.remarks}` : ''}
                            </td>
                            <td className="py-1.5 px-2 border border-slate-300 font-mono text-right">
                              {formatINR(a.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Final Payout Statement */}
                <div className="border border-slate-300 rounded-lg overflow-hidden">
                  <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase tracking-wider text-[11px] border-b border-slate-300">
                    Final Settlement Summary
                  </div>
                  <div className="p-3 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span>Base Salary Earned</span>
                      <span className="font-mono font-semibold">{formatINR(slipBase)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Plus: Trip Bhatta Earned</span>
                      <span className="font-mono font-semibold">+ {formatINR(slipBhatta)}</span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-200 font-semibold">
                      <span>Gross Payable (Salary + Bhatta)</span>
                      <span className="font-mono">{formatINR(slipGross)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Less: Cash Advances Recovered</span>
                      <span className="font-mono">− {formatINR(slipAdv)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Less: Other Deductions</span>
                      <span className="font-mono">− {formatINR(slipOther)}</span>
                    </div>
                    <div className="flex justify-between pt-2 border-t-2 border-slate-900 text-sm font-bold">
                      <span>Net Payable to Driver</span>
                      <span className="font-mono">{formatINR(slipNet)}</span>
                    </div>
                  </div>
                </div>

                <div className="text-xs font-medium text-slate-700">
                  Net Amount in Words:{' '}
                  <span className="font-semibold text-slate-900">
                    {numberToIndianRupeesWords(Math.max(0, slipNet))}
                  </span>
                </div>

                {viewSlip.remarks && (
                  <div className="text-xs text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
                    <strong>Remarks:</strong> {viewSlip.remarks}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-8 pt-10 text-center text-[11px] text-slate-600">
                  <div className="border-t border-slate-400 pt-1.5">Driver Signature (Received Full &amp; Final)</div>
                  <div className="border-t border-slate-400 pt-1.5">Authorised Signatory</div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
