import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  CalendarClock,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  History,
  Landmark,
  Loader2,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { apiRequest, formatINR } from '../../lib/api';
import { navigateToEdit } from '../../lib/navigation';
import {
  calculateStandardMonthlyEmi,
  computeEndDateFromSchedule,
  getLocalTodayIso,
  isEmiSettledStatus,
  VehicleEmiStoredStatus,
  VehicleLoanEmiItem,
  VehicleLoanItem,
  VehicleLoansWorkspaceResponse,
  VehicleLoanStatus,
} from '../../shared/vehicle-loans-types';
import {
  downloadVehicleDocFile,
  formatFileSize,
  VehicleDocPreviewModal,
} from './VehicleDocPreviewModal';
import { ConfirmModal } from '../ConfirmModal';

const FINANCIER_SUGGESTIONS = [
  'HDFC Bank',
  'ICICI Bank',
  'Sundaram Finance',
  'Cholamandalam Finance',
  'Shriram Finance',
  'IndusInd Bank',
  'Axis Bank',
  'State Bank of India (SBI)',
  'Kotak Mahindra Prime',
  'Mahindra Finance',
  'Tata Motors Finance',
  'HDB Financial Services',
];

interface LoanFormState {
  financierName: string;
  loanAccountNumber: string;
  totalLoanAmount: string;
  interestRate: string;
  tenureMonths: string;
  monthlyEmiAmount: string;
  emiStartDate: string;
  emiEndDate: string;
  autoDebitDay: string;
  bankAccountId: string;
  status: VehicleLoanStatus;
  autoDebitEnabled: boolean;
  notes: string;
  historicalPaidThroughInstallment: string;
}

function makeDefaultLoanForm(defaultBankAccountId: string): LoanFormState {
  const today = getLocalTodayIso();
  const day = Number(today.slice(8, 10)) || 5;
  return {
    financierName: '',
    loanAccountNumber: '',
    totalLoanAmount: '',
    interestRate: '9.5',
    tenureMonths: '48',
    monthlyEmiAmount: '',
    emiStartDate: today,
    emiEndDate: computeEndDateFromSchedule(today, 48, day),
    autoDebitDay: String(day),
    bankAccountId: defaultBankAccountId,
    status: 'active',
    autoDebitEnabled: true,
    notes: '',
    historicalPaidThroughInstallment: '0',
  };
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file'));
    reader.readAsDataURL(file);
  });
}

function renderEmiStatusBadge(status: VehicleEmiStoredStatus) {
  switch (status) {
    case 'auto_posted':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
          <Zap className="w-3 h-3" />
          <span>Auto-Posted</span>
        </span>
      );
    case 'manually_paid':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-blue-300">
          <CheckCircle2 className="w-3 h-3" />
          <span>Manually Paid</span>
        </span>
      );
    case 'historical_paid':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
          <History className="w-3 h-3" />
          <span>Already Paid (Historical)</span>
        </span>
      );
    case 'overdue':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-red-100 dark:bg-red-900/50 text-red-800 dark:text-red-300">
          <AlertTriangle className="w-3 h-3" />
          <span>Overdue</span>
        </span>
      );
    case 'due_today':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-300">
          <CalendarClock className="w-3 h-3" />
          <span>Due Today</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400">
          Upcoming
        </span>
      );
  }
}

export function VehicleLoansTab({
  vehicleId,
  canWrite,
  canDelete,
  onChanged,
}: {
  vehicleId: number;
  canWrite: boolean;
  canDelete: boolean;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<VehicleLoansWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedLoanId, setSelectedLoanId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingLoanId, setEditingLoanId] = useState<number | null>(null);
  const [form, setForm] = useState<LoanFormState>(() => makeDefaultLoanForm(''));
  const [emiManualOverride, setEmiManualOverride] = useState(false);

  const [scheduleFilter, setScheduleFilter] = useState<'all' | 'unpaid' | 'settled' | 'overdue'>('all');
  const [saving, setSaving] = useState(false);
  const [busyEmiId, setBusyEmiId] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [uploadingSanction, setUploadingSanction] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [previewDoc, setPreviewDoc] = useState<{ docId: number; title: string } | null>(null);
  const [reverseTarget, setReverseTarget] = useState<VehicleLoanEmiItem | null>(null);
  const [deleteLoanTarget, setDeleteLoanTarget] = useState<VehicleLoanItem | null>(null);
  const sanctionInputRef = useRef<HTMLInputElement | null>(null);

  const loadWorkspace = useCallback(
    async (preserveSelection = true) => {
      try {
        setLoading(true);
        const res = await apiRequest<VehicleLoansWorkspaceResponse>(
          `/api/vehicle-loans/vehicles/${vehicleId}`
        );
        setData(res);
        setSelectedLoanId((prev) => {
          if (preserveSelection && prev && res.loans.some((l) => l.id === prev)) {
            return prev;
          }
          return res.loans[0]?.id ?? null;
        });
        if (res.lastAutoDebitRun && res.lastAutoDebitRun.postedCount > 0) {
          setFeedback({
            type: 'ok',
            msg: `Auto-Debit EMI Engine automatically booked ${res.lastAutoDebitRun.postedCount} due EMI(s) totalling ${formatINR(res.lastAutoDebitRun.postedTotal)} in Accounting.`,
          });
          onChanged?.();
        }
      } catch (err: any) {
        setFeedback({ type: 'err', msg: err?.message || 'Failed to load vehicle loans' });
      } finally {
        setLoading(false);
      }
    },
    [vehicleId, onChanged]
  );

  useEffect(() => {
    void loadWorkspace(false);
  }, [loadWorkspace]);

  const activeLoan = useMemo(
    () => data?.loans.find((l) => l.id === selectedLoanId) || data?.loans[0] || null,
    [data, selectedLoanId]
  );

  const filteredEmis = useMemo(() => {
    if (!activeLoan) return [];
    return activeLoan.emis.filter((e) => {
      if (scheduleFilter === 'unpaid') return !isEmiSettledStatus(e.status);
      if (scheduleFilter === 'settled') return isEmiSettledStatus(e.status);
      if (scheduleFilter === 'overdue') return e.status === 'overdue' || e.status === 'due_today';
      return true;
    });
  }, [activeLoan, scheduleFilter]);

  const openAddLoan = () => {
    const defaultBank = String(data?.bankAccounts[0]?.id || '');
    setEditingLoanId(null);
    setEmiManualOverride(false);
    setForm(makeDefaultLoanForm(defaultBank));
    setShowForm(true);
    setFeedback(null);
  };

  const openEditLoan = (loan: VehicleLoanItem) => {
    setEditingLoanId(loan.id);
    setEmiManualOverride(true);
    setForm({
      financierName: loan.financierName,
      loanAccountNumber: loan.loanAccountNumber,
      totalLoanAmount: String(loan.totalLoanAmount),
      interestRate: String(loan.interestRate),
      tenureMonths: String(loan.tenureMonths),
      monthlyEmiAmount: String(loan.monthlyEmiAmount),
      emiStartDate: loan.emiStartDate,
      emiEndDate: loan.emiEndDate,
      autoDebitDay: String(loan.autoDebitDay),
      bankAccountId: String(loan.bankAccountId),
      status: loan.status,
      autoDebitEnabled: loan.autoDebitEnabled,
      notes: loan.notes || '',
      historicalPaidThroughInstallment: '0',
    });
    setShowForm(true);
    setFeedback(null);
  };

  const updateLoanField = <K extends keyof LoanFormState>(key: K, value: LoanFormState[K]) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      const principal = Number(next.totalLoanAmount || 0);
      const rate = Number(next.interestRate || 0);
      const tenure = Math.max(1, Math.floor(Number(next.tenureMonths || 1)));
      const day = Math.min(31, Math.max(1, Math.floor(Number(next.autoDebitDay || 5))));

      if (
        !emiManualOverride &&
        (key === 'totalLoanAmount' || key === 'interestRate' || key === 'tenureMonths')
      ) {
        if (principal > 0 && tenure > 0) {
          next.monthlyEmiAmount = String(calculateStandardMonthlyEmi(principal, rate, tenure));
        }
      }

      if (key === 'emiStartDate' || key === 'tenureMonths' || key === 'autoDebitDay') {
        if (next.emiStartDate && /^\d{4}-\d{2}-\d{2}$/.test(next.emiStartDate)) {
          next.emiEndDate = computeEndDateFromSchedule(next.emiStartDate, tenure, day);
        }
      }

      return next;
    });
  };

  const handleRecalculateEmi = () => {
    const principal = Number(form.totalLoanAmount || 0);
    const rate = Number(form.interestRate || 0);
    const tenure = Math.max(1, Math.floor(Number(form.tenureMonths || 1)));
    if (principal > 0) {
      setEmiManualOverride(false);
      setForm((prev) => ({
        ...prev,
        monthlyEmiAmount: String(calculateStandardMonthlyEmi(principal, rate, tenure)),
      }));
    }
  };

  const handleSaveLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    try {
      setSaving(true);
      setFeedback(null);

      const payload = {
        financierName: form.financierName.trim(),
        loanAccountNumber: form.loanAccountNumber.trim(),
        totalLoanAmount: Number(form.totalLoanAmount),
        interestRate: Number(form.interestRate || 0),
        tenureMonths: Number(form.tenureMonths),
        monthlyEmiAmount: form.monthlyEmiAmount ? Number(form.monthlyEmiAmount) : undefined,
        emiStartDate: form.emiStartDate,
        emiEndDate: form.emiEndDate || undefined,
        autoDebitDay: Number(form.autoDebitDay || 5),
        bankAccountId: Number(form.bankAccountId),
        status: form.status,
        autoDebitEnabled: form.autoDebitEnabled,
        notes: form.notes.trim(),
        historicalPaidThroughInstallment: editingLoanId
          ? 0
          : Number(form.historicalPaidThroughInstallment || 0),
      };

      if (editingLoanId) {
        const res = await apiRequest<{
          loan: { id: number };
          autoDebitResult: { postedCount: number; postedTotal: number };
        }>(`/api/vehicle-loans/loans/${editingLoanId}`, {
          method: 'PUT',
          body: payload,
        });
        setShowForm(false);
        setSelectedLoanId(res.loan.id);
        await loadWorkspace(true);
        const extra =
          res.autoDebitResult.postedCount > 0
            ? ` Auto-Debit immediately posted ${res.autoDebitResult.postedCount} due EMI(s) (${formatINR(res.autoDebitResult.postedTotal)}).`
            : '';
        setFeedback({ type: 'ok', msg: `Loan details & EMI schedule updated permanently.${extra}` });
      } else {
        const res = await apiRequest<{
          loan: { id: number };
          generatedInstallments: number;
          autoDebitResult: { postedCount: number; postedTotal: number };
        }>(`/api/vehicle-loans/vehicles/${vehicleId}`, {
          method: 'POST',
          body: payload,
        });
        setShowForm(false);
        setSelectedLoanId(res.loan.id);
        await loadWorkspace(true);
        const extra =
          res.autoDebitResult.postedCount > 0
            ? ` Auto-Debit immediately booked ${res.autoDebitResult.postedCount} due EMI(s) (${formatINR(res.autoDebitResult.postedTotal)}) in Accounting!`
            : '';
        setFeedback({
          type: 'ok',
          msg: `Loan saved with ${res.generatedInstallments} monthly EMI installments generated.${extra}`,
        });
      }
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to save vehicle loan' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAutoDebit = async (loan: VehicleLoanItem) => {
    try {
      setSaving(true);
      setFeedback(null);
      const nextVal = !loan.autoDebitEnabled;
      const res = await apiRequest<{
        autoDebitResult: { postedCount: number; postedTotal: number };
      }>(`/api/vehicle-loans/loans/${loan.id}/control`, {
        method: 'PATCH',
        body: { autoDebitEnabled: nextVal },
      });
      await loadWorkspace(true);
      const extra =
        res.autoDebitResult.postedCount > 0
          ? ` Immediately booked ${res.autoDebitResult.postedCount} due EMI(s).`
          : '';
      setFeedback({
        type: 'ok',
        msg: nextVal
          ? `Auto-Debit EMI resumed for ${loan.financierName}.${extra}`
          : `Auto-Debit EMI paused for ${loan.financierName}.`,
      });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to toggle Auto-Debit' });
    } finally {
      setSaving(false);
    }
  };

  const handleChangeLoanStatus = async (loan: VehicleLoanItem, nextStatus: VehicleLoanStatus) => {
    try {
      setSaving(true);
      setFeedback(null);
      await apiRequest(`/api/vehicle-loans/loans/${loan.id}/control`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      await loadWorkspace(true);
      setFeedback({
        type: 'ok',
        msg: `Loan status updated to "${nextStatus.toUpperCase()}".`,
      });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to update loan status' });
    } finally {
      setSaving(false);
    }
  };

  const handleManualSync = async () => {
    try {
      setSyncing(true);
      setFeedback(null);
      const res = await apiRequest<{ postedCount: number; postedTotal: number }>(
        '/api/vehicle-loans/sync-auto-debit',
        { method: 'POST' }
      );
      await loadWorkspace(true);
      setFeedback({
        type: 'ok',
        msg:
          res.postedCount > 0
            ? `Auto-Debit Sync booked ${res.postedCount} due EMI(s) totalling ${formatINR(res.postedTotal)}.`
            : 'Auto-Debit Sync complete — all due EMIs are already booked (zero duplicates).',
      });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Auto-Debit Sync failed' });
    } finally {
      setSyncing(false);
    }
  };

  const handlePostEmiNow = async (emi: VehicleLoanEmiItem) => {
    try {
      setBusyEmiId(emi.id);
      setFeedback(null);
      const res = await apiRequest<{
        voucherNumber?: string;
        amount?: number;
      }>(`/api/vehicle-loans/emis/${emi.id}/post`, {
        method: 'POST',
      });
      await loadWorkspace(true);
      setFeedback({
        type: 'ok',
        msg: `EMI #${emi.installmentNumber} (${formatINR(emi.emiAmount)}) posted cleanly — Voucher ${res.voucherNumber} debited Vehicle Loan / EMI Expense & deducted linked Bank Account.`,
      });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to post EMI installment' });
    } finally {
      setBusyEmiId(null);
    }
  };

  const handleMarkHistoricalSingle = async (loanId: number, emi: VehicleLoanEmiItem) => {
    try {
      setBusyEmiId(emi.id);
      setFeedback(null);
      await apiRequest(`/api/vehicle-loans/loans/${loanId}/mark-historical`, {
        method: 'POST',
        body: { emiId: emi.id, markAsPaid: emi.status !== 'historical_paid' },
      });
      await loadWorkspace(true);
      setFeedback({
        type: 'ok',
        msg:
          emi.status === 'historical_paid'
            ? `Removed historical paid mark from EMI #${emi.installmentNumber}.`
            : `EMI #${emi.installmentNumber} marked as Already Paid (Historical) without debiting bank.`,
      });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to mark historical EMI' });
    } finally {
      setBusyEmiId(null);
    }
  };

  const handleMarkPastAsHistorical = async (loan: VehicleLoanItem) => {
    const todayIso = getLocalTodayIso();
    const pastUnpaid = loan.emis.filter(
      (e) => !isEmiSettledStatus(e.status) && e.dueDate < todayIso
    );
    if (pastUnpaid.length === 0) {
      setFeedback({ type: 'err', msg: 'No unposted past installments found to mark as historical.' });
      return;
    }
    const maxInst = Math.max(...pastUnpaid.map((e) => e.installmentNumber));
    try {
      setSaving(true);
      setFeedback(null);
      const res = await apiRequest<{ updatedCount: number }>(
        `/api/vehicle-loans/loans/${loan.id}/mark-historical`,
        {
          method: 'POST',
          body: { upToInstallment: maxInst, markAsPaid: true },
        }
      );
      await loadWorkspace(true);
      setFeedback({
        type: 'ok',
        msg: `Marked ${res.updatedCount} earlier installment(s) up to #${maxInst} as Already Paid (Historical) with zero bank debit.`,
      });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to mark historical EMIs' });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReverse = async () => {
    if (!reverseTarget) return;
    try {
      setBusyEmiId(reverseTarget.id);
      setFeedback(null);
      const res = await apiRequest<{ previousVoucherNumber: string | null }>(
        `/api/vehicle-loans/emis/${reverseTarget.id}/reverse`,
        { method: 'POST' }
      );
      setReverseTarget(null);
      await loadWorkspace(true);
      setFeedback({
        type: 'ok',
        msg: `EMI #${reverseTarget.installmentNumber} safely reversed${
          res.previousVoucherNumber ? ` (Voucher ${res.previousVoucherNumber} & linked Vehicle Expense removed)` : ''
        }. Auto-debit will not re-post this installment unless you post it manually.`,
      });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Could not reverse EMI installment' });
      setReverseTarget(null);
    } finally {
      setBusyEmiId(null);
    }
  };

  const handleConfirmDeleteLoan = async () => {
    if (!deleteLoanTarget) return;
    try {
      setSaving(true);
      setFeedback(null);
      await apiRequest(`/api/vehicle-loans/loans/${deleteLoanTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteLoanTarget(null);
      await loadWorkspace(false);
      setFeedback({ type: 'ok', msg: 'Vehicle loan deleted.' });
      onChanged?.();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Cannot delete vehicle loan' });
      setDeleteLoanTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleSanctionFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeLoan) return;
    if (file.size > 8 * 1024 * 1024) {
      setFeedback({ type: 'err', msg: 'Sanction letter file must be under 8 MB.' });
      return;
    }
    try {
      setUploadingSanction(true);
      setFeedback(null);
      const dataBase64 = await readFileAsBase64(file);
      await apiRequest(`/api/vehicle-loans/loans/${activeLoan.id}/sanction-letter`, {
        method: 'POST',
        body: {
          fileName: file.name,
          mimeType: file.type || 'application/pdf',
          dataBase64,
        },
      });
      await loadWorkspace(true);
      setFeedback({ type: 'ok', msg: `Uploaded sanction letter "${file.name}".` });
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to upload sanction letter' });
    } finally {
      setUploadingSanction(false);
    }
  };

  const handleDeleteSanction = async (loan: VehicleLoanItem) => {
    try {
      setUploadingSanction(true);
      setFeedback(null);
      await apiRequest(`/api/vehicle-loans/loans/${loan.id}/sanction-letter`, {
        method: 'DELETE',
      });
      await loadWorkspace(true);
      setFeedback({ type: 'ok', msg: 'Removed sanction letter attachment.' });
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to delete sanction letter' });
    } finally {
      setUploadingSanction(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        <span>Loading vehicle loans, EMI schedule &amp; bank accounts...</span>
      </div>
    );
  }

  const summary = data?.summary;

  return (
    <div className="space-y-4">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.msg}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Live Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Total Loan Amount
          </div>
          <div className="text-lg font-display font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {formatINR(summary?.totalLoanAmount ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {summary?.activeLoansCount ?? 0} Active Loan{(summary?.activeLoansCount ?? 0) === 1 ? '' : 's'} · Monthly {formatINR(summary?.monthlyEmiCommitment ?? 0)}
          </div>
        </div>

        <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 p-3.5">
          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            Total EMIs Paid
          </div>
          <div className="text-lg font-display font-bold font-mono tabular-nums text-emerald-900 dark:text-emerald-200 mt-0.5">
            {formatINR(summary?.totalEmisPaidAmount ?? 0)}
          </div>
          <div className="text-[11px] text-emerald-700/90 dark:text-emerald-400/90 font-mono mt-0.5">
            {summary?.totalEmisPaidCount ?? 0} of {summary?.totalEmisCount ?? 0} Installments
          </div>
        </div>

        <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/70 p-3.5">
          <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
            Remaining Principal / Balance
          </div>
          <div className="text-lg font-display font-bold font-mono tabular-nums text-blue-900 dark:text-blue-200 mt-0.5">
            {formatINR(summary?.remainingPrincipal ?? 0)}
          </div>
          <div className="text-[11px] text-blue-700/90 dark:text-blue-400/90 font-mono mt-0.5">
            Total EMI Bal: {formatINR(summary?.remainingPayable ?? 0)}
          </div>
        </div>

        <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 p-3.5">
          <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-400">
            Next EMI Due Date
          </div>
          <div className="text-lg font-display font-bold font-mono tabular-nums text-amber-950 dark:text-amber-200 mt-0.5">
            {summary?.nextEmiDueDate || 'None Due'}
          </div>
          <div className="text-[11px] text-amber-800/90 dark:text-amber-300/90 font-mono mt-0.5">
            {summary?.nextEmiDueDate ? `Amount: ${formatINR(summary.nextEmiAmount)}` : 'All settled / closed'}
          </div>
        </div>
      </div>

      {/* Loan Switcher + Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5">
          {(data?.loans || []).map((loan) => (
            <button
              key={loan.id}
              type="button"
              onClick={() => {
                setSelectedLoanId(loan.id);
                setShowForm(false);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                activeLoan?.id === loan.id && !showForm
                  ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Landmark className="w-3.5 h-3.5" />
              <span>{loan.financierName}</span>
              <span className="text-[10px] opacity-80 font-mono">
                ({loan.emisPaidCount}/{loan.tenureMonths})
              </span>
              {loan.status !== 'active' && (
                <span className="text-[10px] uppercase px-1 py-0.2 rounded bg-slate-200/80 text-slate-700">
                  {loan.status}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 hover:bg-blue-100 cursor-pointer disabled:opacity-50"
            title="Check & post any due Auto-Debit EMIs now (duplicate-protected)"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync Auto-Debit</span>
          </button>

          {canWrite && (
            <button
              type="button"
              onClick={openAddLoan}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Vehicle Loan</span>
            </button>
          )}
        </div>
      </div>

      {/* Add / Edit Loan Form */}
      {showForm && (
        <form
          onSubmit={handleSaveLoan}
          className="rounded-xl bg-slate-50/90 dark:bg-slate-950 border border-blue-200 dark:border-blue-900/70 p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {editingLoanId ? 'Edit Vehicle Loan & EMI Terms' : 'Add New Vehicle Loan / Finance'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Saving automatically generates the full month-by-month EMI schedule and enables Auto-Debit Accounting.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Financier / Bank Name *
              </label>
              <input
                required
                list="financier-suggestions-list"
                value={form.financierName}
                onChange={(e) => updateLoanField('financierName', e.target.value)}
                placeholder="e.g., HDFC Bank, Sundaram Finance"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <datalist id="financier-suggestions-list">
                {FINANCIER_SUGGESTIONS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Loan Account / Agreement No.
              </label>
              <input
                value={form.loanAccountNumber}
                onChange={(e) => updateLoanField('loanAccountNumber', e.target.value.toUpperCase())}
                placeholder="e.g., CVL-2026-88412"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Linked Company Bank Account *
              </label>
              <select
                required
                value={form.bankAccountId}
                onChange={(e) => updateLoanField('bankAccountId', e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">Select Bank Account...</option>
                {(data?.bankAccounts || []).map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.code} — {b.accountName} (Bal: {formatINR(b.closingBalance)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Total Loan Amount (₹) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="1"
                value={form.totalLoanAmount}
                onChange={(e) => updateLoanField('totalLoanAmount', e.target.value)}
                placeholder="2500000"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Interest Rate (% p.a.)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="60"
                value={form.interestRate}
                onChange={(e) => updateLoanField('interestRate', e.target.value)}
                placeholder="9.50"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Loan Tenure (Months) *
              </label>
              <input
                required
                type="number"
                min="1"
                max="240"
                value={form.tenureMonths}
                onChange={(e) => updateLoanField('tenureMonths', e.target.value)}
                placeholder="48"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Monthly EMI Amount (₹) *
                </label>
                <button
                  type="button"
                  onClick={handleRecalculateEmi}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Calculator className="w-3 h-3" />
                  <span>Auto-Calc</span>
                </button>
              </div>
              <input
                required
                type="number"
                step="0.01"
                min="1"
                value={form.monthlyEmiAmount}
                onChange={(e) => {
                  setEmiManualOverride(true);
                  updateLoanField('monthlyEmiAmount', e.target.value);
                }}
                placeholder="62800"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                EMI Start Date *
              </label>
              <input
                required
                type="date"
                value={form.emiStartDate}
                onChange={(e) => updateLoanField('emiStartDate', e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                EMI End Date
              </label>
              <input
                required
                type="date"
                value={form.emiEndDate}
                onChange={(e) => updateLoanField('emiEndDate', e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Auto-Debit Day of Month (1–31) *
              </label>
              <input
                required
                type="number"
                min="1"
                max="31"
                value={form.autoDebitDay}
                onChange={(e) => updateLoanField('autoDebitDay', e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Loan Status
              </label>
              <select
                value={form.status}
                onChange={(e) => updateLoanField('status', e.target.value as VehicleLoanStatus)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="active">Active</option>
                <option value="closed">Closed</option>
                <option value="foreclosed">Foreclosed</option>
              </select>
            </div>

            {!editingLoanId && (
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Already Paid Before ERP (Historical EMIs)
                </label>
                <input
                  type="number"
                  min="0"
                  max={Number(form.tenureMonths || 240)}
                  value={form.historicalPaidThroughInstallment}
                  onChange={(e) =>
                    updateLoanField('historicalPaidThroughInstallment', e.target.value)
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
                />
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Marks EMI #1 to #N as Historical Paid without debiting Bank.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              <input
                type="checkbox"
                checked={form.autoDebitEnabled}
                onChange={(e) => updateLoanField('autoDebitEnabled', e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Enable Automated Auto-Debit EMI Accounting
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Automatically posts a balanced Payment Voucher &amp; deducts the linked Bank Account on each due date.
                </div>
              </div>
            </label>

            <div className="flex-1 min-w-[220px]">
              <input
                value={form.notes}
                onChange={(e) => updateLoanField('notes', e.target.value)}
                placeholder="Optional notes, hypothecation remarks, branch manager contact..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 cursor-pointer disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingLoanId ? 'Update Loan & Schedule' : 'Save Loan & Generate EMI Schedule'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Empty State */}
      {!showForm && !activeLoan && (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center space-y-3 bg-slate-50/50 dark:bg-slate-950/50">
          <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Landmark className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              No Vehicle Loans Recorded Yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
              Add bank or NBFC finance details for {data?.vehicle.registrationNumber} to auto-generate the monthly EMI schedule and automate bank Auto-Debit accounting vouchers.
            </p>
          </div>
          {canWrite && (
            <button
              type="button"
              onClick={openAddLoan}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add First Vehicle Loan</span>
            </button>
          )}
        </div>
      )}

      {/* Active Loan Detail Header + Sanction Letter + EMI Schedule */}
      {!showForm && activeLoan && (
        <div className="space-y-4">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                    {activeLoan.financierName}
                  </h3>
                  {activeLoan.loanAccountNumber && (
                    <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      A/c: {activeLoan.loanAccountNumber}
                    </span>
                  )}
                  <span
                    className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded ${
                      activeLoan.status === 'active'
                        ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {activeLoan.status}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded ${
                      activeLoan.autoDebitEnabled
                        ? 'bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-blue-300'
                        : 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <Zap className="w-3 h-3" />
                    <span>
                      Auto-Debit {activeLoan.autoDebitEnabled ? `ON (Day ${activeLoan.autoDebitDay})` : 'PAUSED'}
                    </span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    Principal:{' '}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {formatINR(activeLoan.totalLoanAmount)}
                    </strong>
                  </span>
                  <span>
                    Monthly EMI:{' '}
                    <strong className="font-mono text-blue-800 dark:text-blue-400">
                      {formatINR(activeLoan.monthlyEmiAmount)}
                    </strong>
                  </span>
                  <span>
                    Rate: <strong className="font-mono">{activeLoan.interestRate}%</strong> · Tenure:{' '}
                    <strong className="font-mono">{activeLoan.tenureMonths} mo</strong>
                  </span>
                  <span>
                    Term:{' '}
                    <strong className="font-mono">
                      {activeLoan.emiStartDate} → {activeLoan.emiEndDate}
                    </strong>
                  </span>
                  <span>
                    Debit Bank:{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      {activeLoan.bankAccountName}
                    </strong>
                  </span>
                </div>
                {activeLoan.notes && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                    Note: {activeLoan.notes}
                  </p>
                )}
              </div>

              {canWrite && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeLoan.status === 'active' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleToggleAutoDebit(activeLoan)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-50 ${
                        activeLoan.autoDebitEnabled
                          ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
                          : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100'
                      }`}
                    >
                      {activeLoan.autoDebitEnabled ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>Pause Auto-Debit</span>
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5" />
                          <span>Resume Auto-Debit</span>
                        </>
                      )}
                    </button>
                  )}

                  {activeLoan.status === 'active' ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleChangeLoanStatus(activeLoan, 'closed')}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Close Loan
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleChangeLoanStatus(activeLoan, 'active')}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 cursor-pointer"
                    >
                      Reopen Loan
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openEditLoan(activeLoan)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>

                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => setDeleteLoanTarget(activeLoan)}
                      className="p-1.5 rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      title="Delete loan (allowed when no posted EMI vouchers exist)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Sanction Letter PDF Attachment Strip */}
            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Sanction Letter / Loan Agreement PDF:
                </span>
                {activeLoan.sanctionLetter ? (
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
                    {activeLoan.sanctionLetter.fileName} (
                    {formatFileSize(activeLoan.sanctionLetter.sizeBytes)})
                  </span>
                ) : (
                  <span className="text-slate-400">Not uploaded</span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  ref={sanctionInputRef}
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp"
                  onChange={handleSanctionFileChange}
                  className="hidden"
                />
                {activeLoan.sanctionLetter && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewDoc({
                          docId: activeLoan.sanctionLetter!.id,
                          title: `${activeLoan.financierName} — Sanction Letter`,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadVehicleDocFile(
                          activeLoan.sanctionLetter!.id,
                          '/api/vehicle-loans/files'
                        )
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download</span>
                    </button>
                  </>
                )}
                {canWrite && (
                  <>
                    <button
                      type="button"
                      disabled={uploadingSanction}
                      onClick={() => sanctionInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 hover:bg-teal-100 cursor-pointer disabled:opacity-50"
                    >
                      {uploadingSanction ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Upload className="w-3 h-3" />
                      )}
                      <span>{activeLoan.sanctionLetter ? 'Replace PDF' : 'Upload PDF'}</span>
                    </button>
                    {activeLoan.sanctionLetter && (
                      <button
                        type="button"
                        disabled={uploadingSanction}
                        onClick={() => handleDeleteSanction(activeLoan)}
                        className="p-1 rounded-md border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 cursor-pointer"
                        title="Delete sanction letter"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Month-by-Month EMI Schedule Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Monthly EMI Schedule ({activeLoan.emisPaidCount} of {activeLoan.tenureMonths} Paid)
                </h4>
                <div className="flex items-center gap-1">
                  {(['all', 'unpaid', 'settled', 'overdue'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setScheduleFilter(f)}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                        scheduleFilter === f
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {f === 'all'
                        ? 'All'
                        : f === 'unpaid'
                        ? 'Unpaid'
                        : f === 'settled'
                        ? 'Posted / Paid'
                        : 'Due / Overdue'}
                    </button>
                  ))}
                </div>
              </div>

              {canWrite &&
                activeLoan.emis.some(
                  (e) => !isEmiSettledStatus(e.status) && e.dueDate < getLocalTodayIso()
                ) && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleMarkPastAsHistorical(activeLoan)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                    title="Mark earlier unpaid installments before today as Already Paid (Historical) without touching your bank balance"
                  >
                    <History className="w-3.5 h-3.5 text-slate-500" />
                    <span>Mark Past EMIs as Historical Paid</span>
                  </button>
                )}
            </div>

            <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3.5">Installment</th>
                    <th className="py-2.5 px-3">Due Date</th>
                    <th className="py-2.5 px-3 text-right">EMI Amount</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Posted Date</th>
                    <th className="py-2.5 px-3">Accounting Voucher</th>
                    <th className="py-2.5 px-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredEmis.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No installments match this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredEmis.map((emi) => {
                      const settled = isEmiSettledStatus(emi.status);
                      const isBusy = busyEmiId === emi.id;
                      const rowBg =
                        emi.status === 'overdue'
                          ? 'bg-red-50/60 dark:bg-red-950/20'
                          : emi.status === 'due_today'
                          ? 'bg-amber-50/60 dark:bg-amber-950/20'
                          : emi.status === 'auto_posted' || emi.status === 'manually_paid'
                          ? 'bg-emerald-50/30 dark:bg-emerald-950/10'
                          : '';

                      return (
                        <tr key={emi.id} className={`${rowBg} hover:bg-slate-50/80 dark:hover:bg-slate-800/40`}>
                          <td className="py-2.5 px-3.5 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            #{emi.installmentNumber}{' '}
                            <span className="font-normal text-slate-400">of {emi.tenureMonths}</span>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {emi.dueDate}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {formatINR(emi.emiAmount)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              P: {formatINR(emi.principalComponent)} · I: {formatINR(emi.interestComponent)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {renderEmiStatusBadge(emi.status)}
                            {emi.autoDebitSuppressed && !settled && (
                              <div className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
                                Reversed (manual post only)
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {emi.postedDate || '—'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {emi.voucherId && emi.voucherNumber ? (
                              <button
                                type="button"
                                onClick={() =>
                                  navigateToEdit({
                                    type: 'voucher',
                                    id: emi.voucherId!,
                                    identifier: emi.voucherNumber!,
                                  })
                                }
                                className="inline-flex items-center gap-1 font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                                title="Open Payment Voucher in Accounting Daybook"
                              >
                                <span>{emi.voucherNumber}</span>
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            ) : emi.status === 'historical_paid' ? (
                              <span className="text-[11px] text-slate-400">No bank debit</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            {canWrite && (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {!settled ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handlePostEmiNow(emi)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-blue-700 text-white hover:bg-blue-800 cursor-pointer disabled:opacity-50"
                                      title="Post Payment Voucher & deduct linked Bank Account now"
                                    >
                                      {isBusy ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Zap className="w-3 h-3" />
                                      )}
                                      <span>Post EMI Now</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleMarkHistoricalSingle(activeLoan.id, emi)}
                                      className="px-2 py-1 rounded-md text-[11px] font-semibold border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                                      title="Mark as Already Paid before ERP without debiting Bank"
                                    >
                                      Historical
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setReverseTarget(emi)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
                                    title="Safely reverse linked voucher & reset installment"
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <RotateCcw className="w-3 h-3" />
                                    )}
                                    <span>Reverse / Undo</span>
                                  </button>
                                )}
                              </div>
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
      )}

      {previewDoc && (
        <VehicleDocPreviewModal
          docId={previewDoc.docId}
          title={previewDoc.title}
          endpointPrefix="/api/vehicle-loans/files"
          onClose={() => setPreviewDoc(null)}
        />
      )}

      <ConfirmModal
        open={Boolean(reverseTarget)}
        title="Reverse / Undo Posted EMI"
        description={
          reverseTarget
            ? reverseTarget.voucherNumber
              ? `This will safely delete Payment Voucher ${reverseTarget.voucherNumber} (${formatINR(reverseTarget.emiAmount)}), restore your linked Bank Account balance, remove the linked Vehicle Loan EMI expense from Vehicle P&L, and reset EMI #${reverseTarget.installmentNumber}. Auto-debit will stay suppressed for this installment until you post it manually.`
              : `Remove the "Already Paid (Historical)" status from EMI #${reverseTarget.installmentNumber}?`
            : ''
        }
        confirmLabel="Yes, Reverse EMI"
        onConfirm={handleConfirmReverse}
        onCancel={() => setReverseTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteLoanTarget)}
        title="Delete Vehicle Loan"
        description={`Are you sure you want to delete the loan from "${deleteLoanTarget?.financierName || ''}"? (Loans with posted accounting vouchers cannot be deleted until reversed.)`}
        confirmLabel="Delete Loan"
        onConfirm={handleConfirmDeleteLoan}
        onCancel={() => setDeleteLoanTarget(null)}
      />
    </div>
  );
}
