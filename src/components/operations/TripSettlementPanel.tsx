import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Clock,
  Fuel,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import { apiRequest, formatINR } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { round2 } from '../../shared/erp-new-modules';
import {
  TripSettlementDetailResponse,
  TripSettlementKpis,
  TripSettlementSummaryRow,
} from '../../shared/ops-settlement-types';

interface TripSettlementPanelProps {
  canWrite: boolean;
  onSettled?: () => void;
}

const EMPTY_KPIS: TripSettlementKpis = {
  totalTrips: 0,
  pendingCount: 0,
  settledCount: 0,
  totalFreight: 0,
  totalDieselCost: 0,
  totalExpenseCost: 0,
  totalDriverBhatta: 0,
  totalShortageDeduction: 0,
  totalTripCost: 0,
  totalNetProfit: 0,
  avgProfitMarginPct: 0,
};

export const TripSettlementPanel: React.FC<TripSettlementPanelProps> = ({
  canWrite,
  onSettled,
}) => {
  const { erp } = useAuth();
  const activeCompany = erp?.activeCompany;
  const [rows, setRows] = useState<TripSettlementSummaryRow[]>([]);
  const [kpis, setKpis] = useState<TripSettlementKpis>(EMPTY_KPIS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'settled'>('all');

  // Active settlement drawer/modal
  const [activeLrId, setActiveLrId] = useState<number | null>(null);
  const [detail, setDetail] = useState<TripSettlementDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [includeAllUnlinked, setIncludeAllUnlinked] = useState(false);
  const [selectedDieselIds, setSelectedDieselIds] = useState<number[]>([]);
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<number[]>([]);
  const [driverBhattaInput, setDriverBhattaInput] = useState('0');
  const [shortageInput, setShortageInput] = useState('0');
  const [settledDateInput, setSettledDateInput] = useState(new Date().toISOString().slice(0, 10));
  const [notesInput, setNotesInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');

  // Print modal
  const [printDetail, setPrintDetail] = useState<TripSettlementDetailResponse | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ rows: TripSettlementSummaryRow[]; kpis: TripSettlementKpis }>(
        '/api/operations/trip-settlements'
      );
      setRows(res.rows || []);
      setKpis(res.kpis || EMPTY_KPIS);
    } catch (err: any) {
      setError(err.message || 'Failed to load trip settlements');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const loadDetail = useCallback(async (lrId: number, allUnlinked: boolean) => {
    setDetailLoading(true);
    setSaveErr('');
    try {
      const res = await apiRequest<TripSettlementDetailResponse>(
        `/api/operations/trip-settlements/${lrId}${allUnlinked ? '?includeAllUnlinked=1' : ''}`
      );
      setDetail(res);
      setSelectedDieselIds(res.linkedDiesel.map((d) => d.id));
      setSelectedExpenseIds(res.linkedExpenses.map((e) => e.id));
      setDriverBhattaInput(String(res.summary.tripDriverBhatta || 0));
      setShortageInput(
        String(
          res.summary.tripShortageDeduction > 0
            ? res.summary.tripShortageDeduction
            : res.summary.tripSettlementStatus === 'pending' && res.suggestedShortageDeduction > 0
              ? res.suggestedShortageDeduction
              : 0
        )
      );
      setSettledDateInput(
        res.summary.tripSettledDate || new Date().toISOString().slice(0, 10)
      );
      setNotesInput(res.summary.tripSettlementNotes || '');
    } catch (err: any) {
      setSaveErr(err.message || 'Failed to load trip settlement details');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openSettleModal = (lrId: number) => {
    setActiveLrId(lrId);
    setIncludeAllUnlinked(false);
    loadDetail(lrId, false);
  };

  const openPrintSheet = async (lrId: number) => {
    try {
      const res = await apiRequest<TripSettlementDetailResponse>(
        `/api/operations/trip-settlements/${lrId}`
      );
      setPrintDetail(res);
    } catch (err: any) {
      setError(err.message || 'Failed to open printable summary');
    }
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.tripSettlementStatus !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        r.lrNumber,
        r.lrDate,
        r.vehicleNumber,
        r.driverName,
        r.customerName,
        r.loadingStation,
        r.destinationStation,
        r.productName,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, statusFilter]);

  const allModalDiesel = useMemo(() => {
    if (!detail) return [];
    return [...detail.linkedDiesel, ...detail.availableDiesel];
  }, [detail]);

  const allModalExpenses = useMemo(() => {
    if (!detail) return [];
    return [...detail.linkedExpenses, ...detail.availableExpenses];
  }, [detail]);

  const liveCalc = useMemo(() => {
    const freight = detail ? detail.summary.totalFreight : 0;
    const dieselSet = new Set(selectedDieselIds);
    const expSet = new Set(selectedExpenseIds);
    const dieselCost = round2(
      allModalDiesel.filter((d) => dieselSet.has(d.id)).reduce((s, d) => s + d.totalAmount, 0)
    );
    const dieselLitres = round2(
      allModalDiesel.filter((d) => dieselSet.has(d.id)).reduce((s, d) => s + d.quantityLitres, 0)
    );
    const expenseCost = round2(
      allModalExpenses.filter((e) => expSet.has(e.id)).reduce((s, e) => s + e.amount, 0)
    );
    const bhatta = Math.max(0, round2(Number(driverBhattaInput) || 0));
    const shortage = Math.max(0, round2(Number(shortageInput) || 0));
    const totalCost = round2(dieselCost + expenseCost + bhatta + shortage);
    const netProfit = round2(freight - totalCost);
    const marginPct = freight > 0 ? round2((netProfit / freight) * 100) : 0;
    return {
      freight,
      dieselCost,
      dieselLitres,
      expenseCost,
      bhatta,
      shortage,
      totalCost,
      netProfit,
      marginPct,
    };
  }, [detail, allModalDiesel, allModalExpenses, selectedDieselIds, selectedExpenseIds, driverBhattaInput, shortageInput]);

  const toggleDiesel = (id: number) => {
    setSelectedDieselIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleExpense = (id: number) => {
    setSelectedExpenseIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSaveSettlement = async (targetStatus: 'settled' | 'pending') => {
    if (!activeLrId) return;
    setSaving(true);
    setSaveErr('');
    try {
      const updated = await apiRequest<TripSettlementDetailResponse>(
        `/api/operations/trip-settlements/${activeLrId}/settle`,
        {
          method: 'POST',
          body: {
            dieselEntryIds: selectedDieselIds,
            vehicleExpenseIds: selectedExpenseIds,
            tripDriverBhatta: Math.max(0, Number(driverBhattaInput) || 0),
            tripShortageDeduction: Math.max(0, Number(shortageInput) || 0),
            tripSettledDate: settledDateInput || new Date().toISOString().slice(0, 10),
            tripSettlementStatus: targetStatus,
            tripSettlementNotes: notesInput.trim() || null,
          },
        }
      );
      setDetail(updated);
      await loadList();
      onSettled?.();
      if (targetStatus === 'settled') {
        setActiveLrId(null);
      }
    } catch (err: any) {
      setSaveErr(err.message || 'Failed to save trip settlement');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="underline ml-2">
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Trip Settlement Status
            </span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">
              {kpis.pendingCount}
            </span>
            <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">Pending</span>
            <span className="text-xs text-slate-400">·</span>
            <span className="font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-400">
              {kpis.settledCount} Settled
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {kpis.totalTrips} total LRs tracked
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Freight Earned
            </span>
            <Truck className="w-4 h-4 text-blue-500" />
          </div>
          <p className="mt-2 font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatINR(kpis.totalFreight)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Across all company LRs
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Linked Trip Cost
            </span>
            <Fuel className="w-4 h-4 text-orange-500" />
          </div>
          <p className="mt-2 font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatINR(kpis.totalTripCost)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
            Diesel {formatINR(kpis.totalDieselCost)} · Exp {formatINR(kpis.totalExpenseCost)} · Bhatta {formatINR(kpis.totalDriverBhatta)}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Net Trip Profit
            </span>
            {kpis.totalNetProfit >= 0 ? (
              <TrendingUp className="w-4 h-4 text-emerald-500" />
            ) : (
              <TrendingDown className="w-4 h-4 text-rose-500" />
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`font-mono text-xl font-bold tabular-nums ${
                kpis.totalNetProfit >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatINR(kpis.totalNetProfit)}
            </span>
            <span
              className={`text-xs font-semibold px-1.5 py-0.5 rounded ${
                kpis.avgProfitMarginPct >= 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
              }`}
            >
              {kpis.avgProfitMarginPct.toFixed(1)}%
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Avg profit margin across trips
          </p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search LR No., vehicle, driver, route, customer..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
            {(['all', 'pending', 'settled'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={loadList}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Main Trip Settlement Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="text-left px-3 py-2.5 font-semibold">LR & Date</th>
                <th className="text-left px-3 py-2.5 font-semibold">Vehicle / Driver</th>
                <th className="text-left px-3 py-2.5 font-semibold">Route & Customer</th>
                <th className="text-right px-3 py-2.5 font-semibold">Freight</th>
                <th className="text-right px-3 py-2.5 font-semibold">Diesel</th>
                <th className="text-right px-3 py-2.5 font-semibold">Expenses</th>
                <th className="text-right px-3 py-2.5 font-semibold">Bhatta / Short.</th>
                <th className="text-right px-3 py-2.5 font-semibold">Net Profit</th>
                <th className="text-center px-3 py-2.5 font-semibold">Status</th>
                <th className="text-right px-3 py-2.5 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {loading && (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                    Loading trip settlements...
                  </td>
                </tr>
              )}
              {!loading && filteredRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                    No matching trips found. Create LRs under LR & Loading to settle trips and track profitability.
                  </td>
                </tr>
              )}
              {!loading &&
                filteredRows.map((row) => {
                  const isPositive = row.netTripProfit >= 0;
                  return (
                    <tr
                      key={row.lrId}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {row.lrNumber}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                          <span className="font-mono">{row.lrDate}</span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${
                              row.unloadingStatus === 'completed'
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            }`}
                          >
                            {row.unloadingStatus === 'completed' ? 'Unloaded' : 'In Transit'}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {row.vehicleNumber}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.driverName}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 max-w-[220px]">
                        <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {row.loadingStation} → {row.destinationStation}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {row.customerName} · {row.productName}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                        {formatINR(row.totalFreight)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-800 dark:text-slate-200">
                          {formatINR(row.linkedDieselCost)}
                        </div>
                        {row.linkedDieselCount > 0 && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {row.linkedDieselCount} slip{row.linkedDieselCount > 1 ? 's' : ''} · {row.linkedDieselLitres.toFixed(0)} L
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-800 dark:text-slate-200">
                          {formatINR(row.linkedExpenseCost)}
                        </div>
                        {row.linkedExpenseCount > 0 && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {row.linkedExpenseCount} item{row.linkedExpenseCount > 1 ? 's' : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-800 dark:text-slate-200">
                          {formatINR(row.tripDriverBhatta)}
                        </div>
                        {row.tripShortageDeduction > 0 && (
                          <div className="text-[10px] text-rose-600 dark:text-rose-400">
                            Short. {formatINR(row.tripShortageDeduction)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            isPositive
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatINR(row.netTripProfit)}
                        </div>
                        <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                          {row.profitMarginPct.toFixed(1)}% margin
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {row.tripSettlementStatus === 'settled' ? (
                          <div className="inline-flex flex-col items-center">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              Settled
                            </span>
                            {row.tripSettledDate && (
                              <span className="text-[10px] font-mono text-slate-400 mt-0.5">
                                {row.tripSettledDate}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 text-[11px] font-semibold">
                            <Clock className="w-3 h-3" />
                            Pending
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openSettleModal(row.lrId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            <Calculator className="w-3 h-3" />
                            {row.tripSettlementStatus === 'settled' ? 'Edit' : 'Settle'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openPrintSheet(row.lrId)}
                            title="Print Trip Settlement Summary"
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Trip Settlement Workspace Modal */}
      {activeLrId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-slate-950/80 p-3 sm:p-5">
          <div className="w-full max-w-5xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/50">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Calculator className="w-4 h-4 text-[var(--vl-accent)]" />
                  Trip Settlement & Profitability
                  {detail && (
                    <span className="font-mono text-sm px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                      LR #{detail.summary.lrNumber}
                    </span>
                  )}
                </h3>
                {detail && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {detail.summary.vehicleNumber} · Driver: {detail.summary.driverName} ·{' '}
                    {detail.summary.loadingStation} → {detail.summary.destinationStation} ({detail.summary.productName})
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveLrId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5">
              {detailLoading || !detail ? (
                <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
                  Loading trip details, diesel slips, and vehicle expenses...
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Left: Link Diesel & Expenses */}
                  <div className="lg:col-span-7 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Select Diesel & Vehicle Expenses for this Trip
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeAllUnlinked}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setIncludeAllUnlinked(next);
                            loadDetail(activeLrId, next);
                          }}
                          className="rounded border-slate-300"
                        />
                        Show unlinked entries from all vehicles
                      </label>
                    </div>

                    {/* Linked & Available Diesel */}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Fuel className="w-3.5 h-3.5 text-orange-500" />
                          Diesel Entries ({selectedDieselIds.length} linked)
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                          {formatINR(liveCalc.dieselCost)}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                        {allModalDiesel.length === 0 ? (
                          <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                            No unlinked diesel entries found for {detail.summary.vehicleNumber}.
                          </div>
                        ) : (
                          allModalDiesel.map((d) => {
                            const checked = selectedDieselIds.includes(d.id);
                            return (
                              <label
                                key={d.id}
                                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-orange-50/60 dark:bg-orange-950/20'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    disabled={!canWrite}
                                    checked={checked}
                                    onChange={() => toggleDiesel(d.id)}
                                    className="mt-0.5 rounded border-slate-300"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {d.pumpName}
                                      {d.invoiceNumber && (
                                        <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                                          #{d.invoiceNumber}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {d.entryDate} · {d.vehicleNumber} · {d.quantityLitres.toFixed(1)} L × ₹{d.ratePerLitre.toFixed(2)}
                                    </div>
                                  </div>
                                </div>
                                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                                  {formatINR(d.totalAmount)}
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Linked & Available Vehicle Expenses */}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Receipt className="w-3.5 h-3.5 text-indigo-500" />
                          Vehicle / Trip Expenses ({selectedExpenseIds.length} linked)
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                          {formatINR(liveCalc.expenseCost)}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                        {allModalExpenses.length === 0 ? (
                          <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                            No unlinked vehicle expenses found for {detail.summary.vehicleNumber}.
                          </div>
                        ) : (
                          allModalExpenses.map((e) => {
                            const checked = selectedExpenseIds.includes(e.id);
                            return (
                              <label
                                key={e.id}
                                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-indigo-50/60 dark:bg-indigo-950/20'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    disabled={!canWrite}
                                    checked={checked}
                                    onChange={() => toggleExpense(e.id)}
                                    className="mt-0.5 rounded border-slate-300"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {e.category}
                                      {e.referenceNumber && (
                                        <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                                          Ref: {e.referenceNumber}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {e.expenseDate} · {e.vehicleNumber} · {e.paymentMode.toUpperCase()}
                                      {e.remarks ? ` · ${e.remarks}` : ''}
                                    </div>
                                  </div>
                                </div>
                                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                                  {formatINR(e.amount)}
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right: Trip Charges & Live Profitability Card */}
                  <div className="lg:col-span-5 space-y-4">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/40 dark:bg-slate-950/30">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                        Trip Allowances & Deductions
                      </h4>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Driver Trip Bhatta / Salary (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canWrite}
                            value={driverBhattaInput}
                            onChange={(e) => setDriverBhattaInput(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Shortage Deduction (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canWrite}
                            value={shortageInput}
                            onChange={(e) => setShortageInput(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                          {detail.suggestedShortageDeduction > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setShortageInput(String(detail.suggestedShortageDeduction))
                              }
                              className="mt-1 text-[10px] text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                            >
                              Rule shortage: {formatINR(detail.suggestedShortageDeduction)} (apply)
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Settlement Date
                          </label>
                          <input
                            type="date"
                            disabled={!canWrite}
                            value={settledDateInput}
                            onChange={(e) => setSettledDateInput(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Settlement Notes / Office Remarks
                          </label>
                          <textarea
                            rows={2}
                            disabled={!canWrite}
                            value={notesInput}
                            onChange={(e) => setNotesInput(e.target.value)}
                            placeholder="Border charges verified, FASTag reconciled..."
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Live Trip P&L Breakdown */}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 pb-2 border-b border-slate-100 dark:border-slate-800">
                        Trip Profitability Summary
                      </h4>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">
                          Total Freight Earned
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {formatINR(liveCalc.freight)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">
                          Less: Diesel Cost ({selectedDieselIds.length})
                        </span>
                        <span className="font-mono text-rose-600 dark:text-rose-400">
                          − {formatINR(liveCalc.dieselCost)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">
                          Less: Vehicle / Trip Expenses ({selectedExpenseIds.length})
                        </span>
                        <span className="font-mono text-rose-600 dark:text-rose-400">
                          − {formatINR(liveCalc.expenseCost)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">
                          Less: Driver Trip Bhatta / Salary
                        </span>
                        <span className="font-mono text-rose-600 dark:text-rose-400">
                          − {formatINR(liveCalc.bhatta)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">
                          Less: Shortage Deduction
                        </span>
                        <span className="font-mono text-rose-600 dark:text-rose-400">
                          − {formatINR(liveCalc.shortage)}
                        </span>
                      </div>

                      <div className="pt-2 border-t border-dashed border-slate-200 dark:border-slate-800 flex justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Total Trip Cost
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {formatINR(liveCalc.totalCost)}
                        </span>
                      </div>

                      <div
                        className={`mt-2 p-3 rounded-lg flex items-center justify-between ${
                          liveCalc.netProfit >= 0
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60'
                            : 'bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60'
                        }`}
                      >
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Net Trip {liveCalc.netProfit >= 0 ? 'Profit' : 'Loss'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Profit Margin: <strong>{liveCalc.marginPct.toFixed(1)}%</strong>
                          </div>
                        </div>
                        <div
                          className={`font-mono text-lg font-bold tabular-nums ${
                            liveCalc.netProfit >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {formatINR(liveCalc.netProfit)}
                        </div>
                      </div>
                    </div>

                    {saveErr && (
                      <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                        {saveErr}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={!detail}
                onClick={() => {
                  if (detail) setPrintDetail(detail);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Summary Sheet
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveLrId(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Close
                </button>
                {canWrite && (
                  <>
                    <button
                      type="button"
                      disabled={saving || detailLoading}
                      onClick={() => handleSaveSettlement('pending')}
                      className="px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 cursor-pointer"
                    >
                      {saving ? 'Saving...' : 'Save as Pending'}
                    </button>
                    <button
                      type="button"
                      disabled={saving || detailLoading}
                      onClick={() => handleSaveSettlement('settled')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shadow-xs"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {saving ? 'Settling...' : 'Save & Mark Settled'}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable / PDF Trip Settlement Summary Modal */}
      {printDetail && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/70 p-4 print:p-0 print:bg-white print:static">
          <div className="w-full max-w-3xl rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-2xl max-h-[92vh] overflow-y-auto print:max-h-none print:shadow-none print:border-0 print:rounded-none">
            {/* Screen Controls */}
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50 print:hidden">
              <span className="text-xs font-semibold text-slate-700">
                Trip Settlement Summary — LR #{printDetail.summary.lrNumber}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPrintDetail(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Print Body */}
            <div className="p-6 space-y-5 text-xs">
              {/* Company Header */}
              <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between">
                <div>
                  <h2 className="text-lg font-bold uppercase tracking-wide text-slate-900">
                    {activeCompany?.name || activeCompany?.legalName || 'Transport Operations'}
                  </h2>
                  {activeCompany?.address && (
                    <p className="text-[11px] text-slate-600 mt-0.5">{activeCompany.address}</p>
                  )}
                  {activeCompany?.gstin && (
                    <p className="text-[11px] font-mono text-slate-600">
                      GSTIN: {activeCompany.gstin}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold uppercase tracking-wider text-slate-900">
                    TRIP SETTLEMENT SUMMARY
                  </div>
                  <div className="font-mono text-xs mt-1">
                    LR No.: <strong>{printDetail.summary.lrNumber}</strong>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Status:{' '}
                    <strong className="uppercase">{printDetail.summary.tripSettlementStatus}</strong>
                    {printDetail.summary.tripSettledDate
                      ? ` · ${printDetail.summary.tripSettledDate}`
                      : ''}
                  </div>
                </div>
              </div>

              {/* Trip Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <div className="text-[10px] uppercase text-slate-500">LR Date</div>
                  <div className="font-mono font-semibold">{printDetail.summary.lrDate}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Vehicle No.</div>
                  <div className="font-mono font-semibold">{printDetail.summary.vehicleNumber}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Driver</div>
                  <div className="font-semibold">{printDetail.summary.driverName}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Customer</div>
                  <div className="font-semibold truncate">{printDetail.summary.customerName}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-[10px] uppercase text-slate-500">Route</div>
                  <div className="font-semibold">
                    {printDetail.summary.loadingStation} → {printDetail.summary.destinationStation}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Material</div>
                  <div className="font-semibold">{printDetail.summary.productName}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Loaded / Unloaded Wt</div>
                  <div className="font-mono font-semibold">
                    {printDetail.summary.netWeight.toFixed(3)} MT
                    {printDetail.summary.unloadingNetWeight !== null
                      ? ` / ${printDetail.summary.unloadingNetWeight.toFixed(3)} MT`
                      : ''}
                  </div>
                </div>
              </div>

              {/* Linked Diesel Breakdown */}
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  1. Linked Diesel Entries ({printDetail.linkedDiesel.length})
                </h4>
                <table className="w-full border border-slate-300 border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-300 px-2 py-1 text-left">Date</th>
                      <th className="border border-slate-300 px-2 py-1 text-left">Fuel Pump / Slip</th>
                      <th className="border border-slate-300 px-2 py-1 text-right">Litres</th>
                      <th className="border border-slate-300 px-2 py-1 text-right">Rate (₹)</th>
                      <th className="border border-slate-300 px-2 py-1 text-right">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printDetail.linkedDiesel.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="border border-slate-300 px-2 py-2 text-center text-slate-500">
                          No diesel entries linked to this trip.
                        </td>
                      </tr>
                    ) : (
                      printDetail.linkedDiesel.map((d) => (
                        <tr key={d.id}>
                          <td className="border border-slate-300 px-2 py-1 font-mono">{d.entryDate}</td>
                          <td className="border border-slate-300 px-2 py-1">
                            {d.pumpName} {d.invoiceNumber ? `(#${d.invoiceNumber})` : ''}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono">
                            {d.quantityLitres.toFixed(2)}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono">
                            {d.ratePerLitre.toFixed(2)}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono font-semibold">
                            {formatINR(d.totalAmount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Linked Vehicle Expenses Breakdown */}
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  2. Linked Vehicle & Trip Expenses ({printDetail.linkedExpenses.length})
                </h4>
                <table className="w-full border border-slate-300 border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-300 px-2 py-1 text-left">Date</th>
                      <th className="border border-slate-300 px-2 py-1 text-left">Category</th>
                      <th className="border border-slate-300 px-2 py-1 text-left">Mode / Ref / Notes</th>
                      <th className="border border-slate-300 px-2 py-1 text-right">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printDetail.linkedExpenses.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="border border-slate-300 px-2 py-2 text-center text-slate-500">
                          No other vehicle expenses linked to this trip.
                        </td>
                      </tr>
                    ) : (
                      printDetail.linkedExpenses.map((e) => (
                        <tr key={e.id}>
                          <td className="border border-slate-300 px-2 py-1 font-mono">{e.expenseDate}</td>
                          <td className="border border-slate-300 px-2 py-1 font-medium">{e.category}</td>
                          <td className="border border-slate-300 px-2 py-1">
                            {e.paymentMode.toUpperCase()}
                            {e.referenceNumber ? ` · ${e.referenceNumber}` : ''}
                            {e.remarks ? ` · ${e.remarks}` : ''}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono font-semibold">
                            {formatINR(e.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Final Profitability Statement */}
              <div className="border border-slate-300 rounded-lg overflow-hidden">
                <div className="bg-slate-100 px-3 py-2 font-bold uppercase tracking-wider text-[11px] border-b border-slate-300">
                  3. Trip Profitability & Settlement Calculation
                </div>
                <div className="p-3 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span>Total Freight Earned (LR #{printDetail.summary.lrNumber})</span>
                    <span className="font-mono font-bold">{formatINR(printDetail.summary.totalFreight)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Less: Diesel Cost</span>
                    <span className="font-mono">− {formatINR(printDetail.summary.linkedDieselCost)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Less: Other Vehicle / Trip Expenses</span>
                    <span className="font-mono">− {formatINR(printDetail.summary.linkedExpenseCost)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Less: Driver Trip Bhatta / Salary</span>
                    <span className="font-mono">− {formatINR(printDetail.summary.tripDriverBhatta)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Less: Shortage Deduction</span>
                    <span className="font-mono">− {formatINR(printDetail.summary.tripShortageDeduction)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-slate-300 font-semibold">
                    <span>Total Trip Cost</span>
                    <span className="font-mono">{formatINR(printDetail.summary.totalTripCost)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t-2 border-slate-900 text-sm font-bold">
                    <span>
                      Net Trip {printDetail.summary.netTripProfit >= 0 ? 'Profit' : 'Loss'} (
                      {printDetail.summary.profitMarginPct.toFixed(1)}% Margin)
                    </span>
                    <span className="font-mono">{formatINR(printDetail.summary.netTripProfit)}</span>
                  </div>
                </div>
              </div>

              {printDetail.summary.tripSettlementNotes && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px]">
                  <strong>Notes:</strong> {printDetail.summary.tripSettlementNotes}
                </div>
              )}

              {/* Signatures */}
              <div className="grid grid-cols-3 gap-6 pt-10 text-center text-[11px]">
                <div className="border-t border-slate-400 pt-1.5">Prepared By (Operations)</div>
                <div className="border-t border-slate-400 pt-1.5">Verified By (Accounts)</div>
                <div className="border-t border-slate-400 pt-1.5">Authorised Signatory</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
