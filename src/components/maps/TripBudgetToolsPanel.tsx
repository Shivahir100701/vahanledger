import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  CheckCircle2,
  CloudSun,
  Copy,
  ExternalLink,
  Fuel,
  IndianRupee,
  Loader2,
  Printer,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  LrActualsComparisonResponse,
  RouteTollAndIntelResponse,
  TripRouteMode,
} from '../../shared/route-planner-types';

export type BudgetToolTab = 'budget' | 'quote' | 'intel' | 'actuals';

export interface TripBudgetToolsPanelProps {
  companyName: string;
  activeTab: BudgetToolTab;
  onTabChange: (tab: BudgetToolTab) => void;
  // Route summary
  originLabel: string;
  destinationLabel: string;
  returnLabel: string;
  stopLabels?: string[];
  routeLegs?: Array<{
    fromLabel: string;
    toLabel: string;
    distanceKm: number;
    durationText: string;
    isEmptyReturn: boolean;
  }>;
  tripMode: TripRouteMode;
  loadedKm: number;
  returnKm: number;
  totalKm: number;
  loadedDurationText: string;
  returnDurationText: string;
  totalDurationText: string;
  // Vehicle & Fuel
  vehicleLabel: string;
  vehicleTypeLabel: string;
  tollCategoryLabel: string;
  loadedMileageKmpl: number;
  emptyMileageKmpl: number;
  loadedDieselLitres: number;
  returnDieselLitres: number;
  totalDieselLitres: number;
  dieselRatePerLitre: number;
  totalDieselCost: number;
  companyRegularDieselRate: number;
  onApplyDieselRate: (rate: number) => void;
  // Tolls & Costs
  tollCost: number;
  onTollCostChange: (val: number) => void;
  driverSalary: number;
  onDriverSalaryChange: (val: number) => void;
  miscCost: number;
  onMiscCostChange: (val: number) => void;
  // Freight Revenue & Weight
  loadWeightMt: number;
  onLoadWeightMtChange: (val: number) => void;
  freightRevenue: number;
  onFreightRevenueChange: (val: number) => void;
  // Intelligence & Actuals
  routeIntel: RouteTollAndIntelResponse | null;
  intelLoading: boolean;
  onFetchIntel: (forceRefresh?: boolean) => void;
  lrActuals: LrActualsComparisonResponse | null;
  lrActualsLoading: boolean;
  linkedLrNumber?: string | null;
}

function fmtInr(n: number): string {
  return `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
}

function fmtDec(n: number, digits = 1): string {
  return Number.isFinite(n) ? n.toFixed(digits) : '0.0';
}

export function TripBudgetToolsPanel({
  companyName,
  activeTab,
  onTabChange,
  originLabel,
  destinationLabel,
  returnLabel,
  stopLabels,
  routeLegs,
  tripMode,
  loadedKm,
  returnKm,
  totalKm,
  loadedDurationText,
  returnDurationText,
  totalDurationText,
  vehicleLabel,
  vehicleTypeLabel,
  tollCategoryLabel,
  loadedMileageKmpl,
  emptyMileageKmpl,
  loadedDieselLitres,
  returnDieselLitres,
  totalDieselLitres,
  dieselRatePerLitre,
  totalDieselCost,
  companyRegularDieselRate,
  onApplyDieselRate,
  tollCost,
  onTollCostChange,
  driverSalary,
  onDriverSalaryChange,
  miscCost,
  onMiscCostChange,
  loadWeightMt,
  onLoadWeightMtChange,
  freightRevenue,
  onFreightRevenueChange,
  routeIntel,
  intelLoading,
  onFetchIntel,
  lrActuals,
  lrActualsLoading,
  linkedLrNumber,
}: TripBudgetToolsPanelProps) {
  const [desiredMarginPct, setDesiredMarginPct] = useState<number>(15);
  const [clientOfferRate, setClientOfferRate] = useState<string>('');
  const [quoteBasis, setQuoteBasis] = useState<'per_mt' | 'flat_trip'>('per_mt');
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [showPrintSheet, setShowPrintSheet] = useState(false);

  // Core Budget Calculations
  const totalTripBudget = useMemo(
    () => Math.max(0, totalDieselCost + tollCost + driverSalary + miscCost),
    [totalDieselCost, tollCost, driverSalary, miscCost]
  );

  const expectedNetProfit = freightRevenue - totalTripBudget;
  const profitMarginPct = freightRevenue > 0 ? (expectedNetProfit / freightRevenue) * 100 : 0;
  const costPerKm = totalKm > 0 ? totalTripBudget / totalKm : 0;
  const safeWeight = loadWeightMt > 0 ? loadWeightMt : 0;
  const breakEvenPerMt = safeWeight > 0 ? totalTripBudget / safeWeight : 0;

  // Freight Rate Quoting Calculations
  const marginDivisor = Math.max(0.05, 1 - Math.min(85, Math.max(0, desiredMarginPct)) / 100);
  const recommendedFlatTrip = totalTripBudget / marginDivisor;
  const recommendedPerMt = safeWeight > 0 ? recommendedFlatTrip / safeWeight : 0;
  const targetProfitAmount = recommendedFlatTrip - totalTripBudget;

  const clientOfferNum = Number(clientOfferRate);
  const clientOfferFlat =
    Number.isFinite(clientOfferNum) && clientOfferNum > 0
      ? quoteBasis === 'per_mt'
        ? clientOfferNum * (safeWeight || 1)
        : clientOfferNum
      : 0;
  const clientOfferProfit = clientOfferFlat > 0 ? clientOfferFlat - totalTripBudget : 0;
  const clientOfferMargin = clientOfferFlat > 0 ? (clientOfferProfit / clientOfferFlat) * 100 : 0;

  // Leak Detector Metrics
  const actualsSummary = useMemo(() => {
    if (!lrActuals) return null;
    const actDieselL = lrActuals.actualDiesel.totalLitres;
    const actDieselCost = lrActuals.actualDiesel.totalCost;
    const actToll = lrActuals.actualTollAndExpenses.totalTollCost;
    const actOther = lrActuals.actualTollAndExpenses.totalOtherCost;
    const plannedCompareTotal = totalDieselCost + tollCost + miscCost;
    const actualCompareTotal = actDieselCost + actToll + actOther;

    const dieselLitreDiff = actDieselL - totalDieselLitres;
    const dieselLitrePct = totalDieselLitres > 0 ? (dieselLitreDiff / totalDieselLitres) * 100 : 0;
    const tollDiff = actToll - tollCost;
    const tollPct = tollCost > 0 ? (tollDiff / tollCost) * 100 : 0;
    const totalDiff = actualCompareTotal - plannedCompareTotal;
    const totalPct = plannedCompareTotal > 0 ? (totalDiff / plannedCompareTotal) * 100 : 0;

    const hasDieselLeak = actDieselL > 0 && dieselLitrePct > 8;
    const hasTollOverrun = actToll > 0 && tollPct > 12;
    const hasCostOverrun = actualCompareTotal > 0 && totalPct > 10;
    const hasAnyEntries = actDieselL > 0 || actToll > 0 || actOther > 0;

    return {
      actDieselL,
      actDieselCost,
      actToll,
      actOther,
      plannedCompareTotal,
      actualCompareTotal,
      dieselLitreDiff,
      dieselLitrePct,
      tollDiff,
      tollPct,
      totalDiff,
      totalPct,
      hasDieselLeak,
      hasTollOverrun,
      hasCostOverrun,
      hasAnyEntries,
    };
  }, [lrActuals, totalDieselLitres, totalDieselCost, tollCost, miscCost]);

  const tripModeDisplay =
    tripMode === 'one_way'
      ? 'One-Way'
      : tripMode === 'backload_return'
      ? 'Round-Trip (Backload Return)'
      : tripMode === 'custom_return'
      ? 'Round-Trip (Custom Return)'
      : 'Round-Trip (Back to Station)';

  const fullRouteDisplay = useMemo(() => {
    if (stopLabels && stopLabels.length >= 2) {
      return stopLabels.join(' → ');
    }
    return tripMode === 'one_way'
      ? `${originLabel || 'Origin'} → ${destinationLabel || 'Destination'}`
      : `${originLabel || 'Origin'} → ${destinationLabel || 'Destination'} → ${
          returnLabel || originLabel || 'Return'
        }`;
  }, [stopLabels, tripMode, originLabel, destinationLabel, returnLabel]);

  const buildWhatsAppSummary = () => {
    const routeLine =
      stopLabels && stopLabels.length >= 2
        ? stopLabels.join(' -> ')
        : tripMode === 'one_way'
        ? `${originLabel} -> ${destinationLabel}`
        : `${originLabel} -> ${destinationLabel} -> ${returnLabel || originLabel}`;
    const legLines =
      routeLegs && routeLegs.length > 2
        ? routeLegs.map(
            (leg, i) =>
              `  Leg ${i + 1}: ${leg.fromLabel} -> ${leg.toLabel} (${leg.distanceKm.toLocaleString('en-IN')} km, ${leg.durationText}, ${
                leg.isEmptyReturn ? 'Empty' : 'Loaded'
              })`
          )
        : [];
    const lines = [
      `*${companyName} — TRIP BUDGET SHEET*`,
      linkedLrNumber ? `LR No: ${linkedLrNumber}` : null,
      `Route: ${routeLine} (${tripModeDisplay})`,
      `Vehicle: ${vehicleLabel} (${vehicleTypeLabel || tollCategoryLabel})`,
      safeWeight > 0 ? `Load Weight: ${safeWeight.toFixed(2)} MT` : null,
      `--------------------------------`,
      ...legLines,
      `Loaded Distance: ${loadedKm.toLocaleString('en-IN')} km (${loadedDurationText})`,
      returnKm > 0 || tripMode !== 'one_way'
        ? `Return / Empty Leg: ${returnKm.toLocaleString('en-IN')} km (${returnDurationText})`
        : null,
      `*Total Distance: ${totalKm.toLocaleString('en-IN')} km* (${totalDurationText})`,
      `--------------------------------`,
      `*Approved Diesel:* ${totalDieselLitres.toFixed(1)} L @ ₹${dieselRatePerLitre.toFixed(2)}/L = *${fmtInr(totalDieselCost)}*`,
      `  (Loaded ${loadedDieselLitres.toFixed(1)} L @ ${loadedMileageKmpl} km/L${
        returnDieselLitres > 0
          ? ` + Return ${returnDieselLitres.toFixed(1)} L @ ${
              tripMode === 'backload_return' ? loadedMileageKmpl : emptyMileageKmpl
            } km/L`
          : ''
      })`,
      `*Est. Toll / FASTag:* ${fmtInr(tollCost)}`,
      `*Driver Bata / Salary:* ${fmtInr(driverSalary)}`,
      miscCost > 0 ? `*Misc / Border / Loading:* ${fmtInr(miscCost)}` : null,
      `--------------------------------`,
      `*TOTAL TRIP BUDGET: ${fmtInr(totalTripBudget)}* (₹${costPerKm.toFixed(1)}/km)`,
      freightRevenue > 0
        ? `Freight Revenue: ${fmtInr(freightRevenue)} | Net Margin: ${fmtInr(expectedNetProfit)} (${profitMarginPct.toFixed(1)}%)`
        : null,
    ].filter(Boolean);
    return lines.join('\n');
  };

  const handleCopyWhatsApp = async () => {
    const text = buildWhatsAppSummary();
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2500);
    } catch {
      // Fallback copy via textarea
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2500);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
      {/* Tool Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'budget', label: 'Trip Budget & Profit', icon: Calculator },
              { id: 'quote', label: 'Rate Quoting Tool', icon: TrendingUp },
              { id: 'intel', label: 'Highway & Diesel Intel', icon: CloudSun },
              {
                id: 'actuals',
                label: linkedLrNumber ? `Leak Detector (LR ${linkedLrNumber})` : 'Budget vs Actuals',
                icon: ShieldAlert,
                alert: Boolean(
                  actualsSummary?.hasDieselLeak ||
                    actualsSummary?.hasTollOverrun ||
                    actualsSummary?.hasCostOverrun
                ),
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {'alert' in tab && tab.alert && (
                  <span className="w-2 h-2 rounded-full bg-red-600 inline-block" title="Expense overrun flagged" />
                )}
              </button>
            );
          })}
        </div>

        {/* One-Click Driver / Supervisor Sheet Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void handleCopyWhatsApp();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer whitespace-nowrap"
          >
            {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedSummary ? 'WhatsApp Summary Copied' : 'Copy WhatsApp Summary'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPrintSheet(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Trip Budget</span>
          </button>
        </div>
      </div>

      {/* TAB 1: COMPLETE TRIP BUDGET & PROFIT CALCULATOR */}
      {activeTab === 'budget' && (
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Editable Cost & Revenue Inputs */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  1. Estimated Diesel Cost (Auto)
                </div>
                <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {fmtInr(totalDieselCost)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                  {fmtDec(totalDieselLitres, 1)} L × ₹{dieselRatePerLitre.toFixed(2)}/L
                </div>
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  2. Estimated Toll / FASTag (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={Math.round(tollCost)}
                  onChange={(e) => onTollCostChange(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  3. Driver Salary / Trip Bata (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={Math.round(driverSalary)}
                  onChange={(e) => onDriverSalaryChange(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  4. Misc / Border / Tyre / Loading (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={Math.round(miscCost)}
                  onChange={(e) => onMiscCostChange(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-900/70 bg-blue-50/40 dark:bg-blue-950/20">
                <label className="block text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                  Freight Revenue / Trip Billing (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={Math.round(freightRevenue)}
                  onChange={(e) => onFreightRevenueChange(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="Auto-fetched or enter manually"
                  className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-bold rounded-md border border-blue-300 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Payload Weight (MT) — for ₹/MT calc
                </label>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={loadWeightMt || ''}
                  onChange={(e) => onLoadWeightMtChange(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="e.g. 25"
                  className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
            </div>

            {/* Owner Profit Summary Panel */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Total Trip Budget
                  </span>
                  <span className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {fmtInr(totalTripBudget)}
                  </span>
                </div>

                {/* Cost Proportion Bar */}
                {totalTripBudget > 0 && (
                  <div className="space-y-1">
                    <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
                      <div
                        style={{ width: `${(totalDieselCost / totalTripBudget) * 100}%` }}
                        className="bg-amber-500"
                        title={`Diesel: ${fmtInr(totalDieselCost)}`}
                      />
                      <div
                        style={{ width: `${(tollCost / totalTripBudget) * 100}%` }}
                        className="bg-blue-600"
                        title={`Toll: ${fmtInr(tollCost)}`}
                      />
                      <div
                        style={{ width: `${(driverSalary / totalTripBudget) * 100}%` }}
                        className="bg-teal-600"
                        title={`Driver: ${fmtInr(driverSalary)}`}
                      />
                      <div
                        style={{ width: `${(miscCost / totalTripBudget) * 100}%` }}
                        className="bg-slate-500"
                        title={`Misc: ${fmtInr(miscCost)}`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                        Diesel {Math.round((totalDieselCost / totalTripBudget) * 100)}%
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-blue-600" />
                        Toll {Math.round((tollCost / totalTripBudget) * 100)}%
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-teal-600" />
                        Driver {Math.round((driverSalary / totalTripBudget) * 100)}%
                      </span>
                      {miscCost > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-slate-500" />
                          Misc {Math.round((miscCost / totalTripBudget) * 100)}%
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Expected Net Profit</div>
                    <div
                      className={`font-mono text-lg font-bold tabular-nums ${
                        freightRevenue <= 0
                          ? 'text-slate-400'
                          : expectedNetProfit >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {freightRevenue > 0
                        ? `${expectedNetProfit >= 0 ? '+' : ''}${fmtInr(expectedNetProfit)}`
                        : 'Enter Freight'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Profit Margin</div>
                    <div
                      className={`font-mono text-lg font-bold tabular-nums ${
                        freightRevenue <= 0
                          ? 'text-slate-400'
                          : profitMarginPct >= 12
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : profitMarginPct >= 0
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {freightRevenue > 0 ? `${profitMarginPct.toFixed(1)}%` : '—'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block text-[11px]">Cost per KM</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {totalKm > 0 ? `₹${costPerKm.toFixed(2)}/km` : '—'}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500 dark:text-slate-400 block text-[11px]">
                    Break-Even Freight
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {fmtInr(totalTripBudget)}
                    {safeWeight > 0 ? ` (₹${Math.round(breakEvenPerMt).toLocaleString('en-IN')}/MT)` : ''}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: FREIGHT RATE QUOTING TOOL ("DECIDE RATE BEFORE BOOKING") */}
      {activeTab === 'quote' && (
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Decide Freight Rate Before Booking
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Uses your active route ({fullRouteDisplay}, {totalKm.toLocaleString('en-IN')} km) and real Trip Budget ({fmtInr(totalTripBudget)}) to suggest a profitable quote.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950 text-xs">
              <button
                type="button"
                onClick={() => setQuoteBasis('per_mt')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  quoteBasis === 'per_mt'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-500'
                }`}
              >
                Per MT Rate
              </button>
              <button
                type="button"
                onClick={() => setQuoteBasis('flat_trip')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  quoteBasis === 'flat_trip'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-500'
                }`}
              >
                Flat Trip Rate
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Load Weight (MT)
              </label>
              <input
                type="number"
                min={1}
                step={0.5}
                value={loadWeightMt || ''}
                onChange={(e) => onLoadWeightMtChange(Math.max(0, Number(e.target.value) || 0))}
                placeholder="e.g. 25 MT"
                className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Desired Profit Margin (%)
                </label>
                <div className="flex items-center gap-1">
                  {[10, 15, 20, 25].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setDesiredMarginPct(pct)}
                      className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded cursor-pointer ${
                        desiredMarginPct === pct
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                min={0}
                max={75}
                step={1}
                value={desiredMarginPct}
                onChange={(e) => setDesiredMarginPct(Math.min(75, Math.max(0, Number(e.target.value) || 0)))}
                className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Test Party Offered Rate ({quoteBasis === 'per_mt' ? '₹ / MT' : '₹ Flat Trip'})
              </label>
              <input
                type="number"
                min={0}
                step={quoteBasis === 'per_mt' ? 25 : 500}
                value={clientOfferRate}
                onChange={(e) => setClientOfferRate(e.target.value)}
                placeholder={quoteBasis === 'per_mt' ? 'e.g. 1650' : 'e.g. 42000'}
                className="mt-1 w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Break-Even Floor (0% Profit)
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {fmtInr(totalTripBudget)} <span className="text-xs font-normal text-slate-500">flat</span>
              </div>
              {safeWeight > 0 && (
                <div className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums mt-0.5">
                  ₹{Math.round(breakEvenPerMt).toLocaleString('en-IN')} / MT (for {safeWeight} MT)
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/30">
              <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                Recommended Quote ({desiredMarginPct}% Margin)
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                {safeWeight > 0
                  ? `₹${Math.round(recommendedPerMt).toLocaleString('en-IN')} / MT`
                  : fmtInr(recommendedFlatTrip)}
              </div>
              <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                Flat Trip: {fmtInr(recommendedFlatTrip)} · Profit {fmtInr(targetProfitAmount)}
              </div>
              <button
                type="button"
                onClick={() => {
                  onFreightRevenueChange(Math.round(recommendedFlatTrip));
                  onTabChange('budget');
                }}
                className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:underline cursor-pointer"
              >
                <IndianRupee className="w-3 h-3" />
                <span>Apply Quote to Trip Budget</span>
              </button>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Party Offer Profitability Check
              </div>
              {clientOfferFlat > 0 ? (
                <div className="mt-1 space-y-1">
                  <div
                    className={`font-mono text-lg font-bold tabular-nums ${
                      clientOfferProfit < 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : clientOfferMargin < desiredMarginPct
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {clientOfferProfit >= 0 ? '+' : ''}
                    {fmtInr(clientOfferProfit)} ({clientOfferMargin.toFixed(1)}%)
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {clientOfferProfit < 0
                      ? 'Loss-making rate! Negotiate above break-even.'
                      : clientOfferMargin < desiredMarginPct
                      ? `Profitable, but below your ${desiredMarginPct}% target margin.`
                      : 'Strong rate — meets or beats your target profit margin.'}
                  </div>
                </div>
              ) : (
                <div className="mt-1.5 text-xs text-slate-400">
                  Enter a party offered rate above to test whether it is profitable before confirming booking.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LIVE HIGHWAY, WEATHER & DIESEL INTELLIGENCE */}
      {activeTab === 'intel' && (
        <div className="p-4 space-y-4">
          {!routeIntel ? (
            <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 space-y-2.5">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Fetch live NHAI highways, traffic &amp; weather conditions, heavy-vehicle no-entry advisories, and State/District Diesel Prices along this corridor.
              </div>
              <button
                type="button"
                disabled={intelLoading || !originLabel || !destinationLabel}
                onClick={() => onFetchIntel(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: 'var(--vl-accent)' }}
              >
                {intelLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Fetch Live Highway, Toll &amp; Diesel Intelligence</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Highways + Traffic + Weather */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                    Major Highways
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {routeIntel.highways.length > 0 ? (
                      routeIntel.highways.map((nh, idx) => (
                        <span
                          key={`${nh}-${idx}`}
                          className="px-2 py-0.5 text-xs font-mono font-bold rounded bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                        >
                          {nh}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-500">National Highway Corridor</span>
                    )}
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                    Traffic &amp; Road Condition
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {routeIntel.trafficSummary}
                  </p>
                </div>

                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                    Weather Advisory
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {routeIntel.weatherSummary}
                  </p>
                </div>
              </div>

              {/* Heavy Vehicle Advisories */}
              {routeIntel.heavyVehicleAdvisories.length > 0 && (
                <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/25 space-y-1.5">
                  <div className="text-xs font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Heavy-Vehicle No-Entry &amp; Corridor Advisories</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-amber-900/90 dark:text-amber-200/90">
                    {routeIntel.heavyVehicleAdvisories.map((adv, idx) => (
                      <li key={idx}>{adv}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* State / District Diesel Prices Comparison */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Fuel className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>En-Route State &amp; District Diesel Prices vs. Regular Pump (₹{companyRegularDieselRate.toFixed(2)}/L)</span>
                  </div>
                  <button
                    type="button"
                    disabled={intelLoading}
                    onClick={() => onFetchIntel(true)}
                    className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
                  >
                    {intelLoading ? 'Refreshing...' : 'Refresh Live Intel'}
                  </button>
                </div>

                {routeIntel.bestRefuelTip && (
                  <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-300">
                    <span className="font-semibold">Refuel Strategy:</span> {routeIntel.bestRefuelTip}
                  </div>
                )}

                {routeIntel.dieselPrices.length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="text-left px-3 py-2 font-semibold">Location / District</th>
                          <th className="text-left px-3 py-2 font-semibold">State</th>
                          <th className="text-right px-3 py-2 font-semibold">Approx Rate</th>
                          <th className="text-right px-3 py-2 font-semibold">vs. Your Pump</th>
                          <th className="text-right px-3 py-2 font-semibold">Est. Trip Impact</th>
                          <th className="text-right px-3 py-2 font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {routeIntel.dieselPrices.map((dp, idx) => {
                          const diff = dp.pricePerLitre - companyRegularDieselRate;
                          const tripImpact = diff * totalDieselLitres;
                          const isCheaper = diff < -0.05;
                          return (
                            <tr key={`${dp.location}-${idx}`} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                              <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                                {dp.location}
                                {dp.recommendation && (
                                  <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                    {dp.recommendation}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{dp.state}</td>
                              <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                                ₹{dp.pricePerLitre.toFixed(2)}/L
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                                  isCheaper
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : diff > 0.05
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : 'text-slate-500'
                                }`}
                              >
                                {diff >= 0 ? '+' : ''}₹{diff.toFixed(2)}/L
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                                  isCheaper
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : diff > 0.05
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : 'text-slate-500'
                                }`}
                              >
                                {totalDieselLitres > 0
                                  ? isCheaper
                                    ? `Save ${fmtInr(Math.abs(tripImpact))}`
                                    : diff > 0.05
                                    ? `+${fmtInr(tripImpact)}`
                                    : 'Same'
                                  : '—'}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => onApplyDieselRate(dp.pricePerLitre)}
                                  className="px-2 py-1 text-[11px] font-semibold rounded border border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-blue-700 dark:text-blue-400 cursor-pointer whitespace-nowrap"
                                >
                                  Use Rate
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Google Search Grounding Sources */}
              {routeIntel.sources && routeIntel.sources.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Sources (Google Search Grounding)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {routeIntel.sources.map((src, idx) => (
                      <a
                        key={`${src.uri}-${idx}`}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-blue-700 dark:text-blue-400 hover:underline max-w-[260px] truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PLANNED BUDGET VS ACTUAL EXPENSE LEAK DETECTOR */}
      {activeTab === 'actuals' && (
        <div className="p-4 space-y-4">
          {lrActualsLoading ? (
            <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading actual diesel slips and vehicle/FASTag expenses for this LR...</span>
            </div>
          ) : !lrActuals || !actualsSummary ? (
            <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
              Select an LR from the left panel (or click <strong>View on Map / Trip Budget</strong> from the LR List) to compare Planned Trip Budget against actual Diesel Slips and FASTag / Vehicle Expenses recorded in the ERP.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Alert Banner */}
              {actualsSummary.hasDieselLeak || actualsSummary.hasTollOverrun || actualsSummary.hasCostOverrun ? (
                <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold">Overrun / Potential Fuel Leakage Flagged for LR {lrActuals.lr.lrNumber}</div>
                    <div>
                      {actualsSummary.hasDieselLeak && (
                        <span>
                          Actual diesel issued ({actualsSummary.actDieselL.toFixed(1)} L) exceeds planned budget ({totalDieselLitres.toFixed(1)} L) by{' '}
                          <strong>+{actualsSummary.dieselLitreDiff.toFixed(1)} L (+{actualsSummary.dieselLitrePct.toFixed(1)}%)</strong>.{' '}
                        </span>
                      )}
                      {actualsSummary.hasTollOverrun && (
                        <span>
                          Actual toll/FASTag ({fmtInr(actualsSummary.actToll)}) exceeds planned toll ({fmtInr(tollCost)}) by{' '}
                          <strong>+{fmtInr(actualsSummary.tollDiff)} (+{actualsSummary.tollPct.toFixed(1)}%)</strong>.{' '}
                        </span>
                      )}
                      Review driver route adherence, odometer readings, and diesel slips below.
                    </div>
                  </div>
                </div>
              ) : actualsSummary.hasAnyEntries ? (
                <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    Actual recorded diesel and toll expenses for LR <strong>{lrActuals.lr.lrNumber}</strong> are within acceptable variance of your planned Trip Budget.
                  </span>
                </div>
              ) : (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-400">
                  No diesel slips or toll/vehicle expenses have been logged yet for LR <strong>{lrActuals.lr.lrNumber}</strong> ({lrActuals.lr.vehicleNumber}, {lrActuals.lr.lrDate}). Once recorded in Diesel &amp; Expenses, variance tracking appears here automatically.
                </div>
              )}

              {/* Planned vs Actual Comparison Table */}
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Expense Head</th>
                      <th className="text-right px-3 py-2 font-semibold">Planned Budget</th>
                      <th className="text-right px-3 py-2 font-semibold">Actual Recorded</th>
                      <th className="text-right px-3 py-2 font-semibold">Variance</th>
                      <th className="text-right px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    <tr>
                      <td className="px-3 py-2 font-sans font-medium text-slate-900 dark:text-slate-100">
                        Diesel Quantity (Litres)
                      </td>
                      <td className="px-3 py-2 text-right">{totalDieselLitres.toFixed(1)} L</td>
                      <td className="px-3 py-2 text-right font-semibold">{actualsSummary.actDieselL.toFixed(1)} L</td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          actualsSummary.actDieselL === 0
                            ? 'text-slate-400'
                            : actualsSummary.hasDieselLeak
                            ? 'text-rose-700 dark:text-rose-400'
                            : actualsSummary.dieselLitreDiff <= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {actualsSummary.actDieselL > 0
                          ? `${actualsSummary.dieselLitreDiff >= 0 ? '+' : ''}${actualsSummary.dieselLitreDiff.toFixed(1)} L (${actualsSummary.dieselLitrePct.toFixed(1)}%)`
                          : 'Pending'}
                      </td>
                      <td className="px-3 py-2 text-right font-sans">
                        {actualsSummary.actDieselL === 0 ? (
                          <span className="text-slate-400">No slip yet</span>
                        ) : actualsSummary.hasDieselLeak ? (
                          <span className="text-rose-700 dark:text-rose-400 font-semibold">Fuel Overrun</span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Within Limit</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-sans font-medium text-slate-900 dark:text-slate-100">
                        Diesel Expense (₹)
                      </td>
                      <td className="px-3 py-2 text-right">{fmtInr(totalDieselCost)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{fmtInr(actualsSummary.actDieselCost)}</td>
                      <td className="px-3 py-2 text-right">
                        {actualsSummary.actDieselCost > 0
                          ? `${actualsSummary.actDieselCost - totalDieselCost >= 0 ? '+' : ''}${fmtInr(actualsSummary.actDieselCost - totalDieselCost)}`
                          : 'Pending'}
                      </td>
                      <td className="px-3 py-2 text-right font-sans text-slate-500">
                        {lrActuals.actualDiesel.entries.length} slip(s)
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-sans font-medium text-slate-900 dark:text-slate-100">
                        Toll / FASTag (₹)
                      </td>
                      <td className="px-3 py-2 text-right">{fmtInr(tollCost)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{fmtInr(actualsSummary.actToll)}</td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          actualsSummary.actToll === 0
                            ? 'text-slate-400'
                            : actualsSummary.hasTollOverrun
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {actualsSummary.actToll > 0
                          ? `${actualsSummary.tollDiff >= 0 ? '+' : ''}${fmtInr(actualsSummary.tollDiff)}`
                          : 'Pending'}
                      </td>
                      <td className="px-3 py-2 text-right font-sans">
                        {actualsSummary.actToll === 0 ? (
                          <span className="text-slate-400">No entry</span>
                        ) : actualsSummary.hasTollOverrun ? (
                          <span className="text-rose-700 dark:text-rose-400 font-semibold">Toll High</span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Normal</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-sans font-medium text-slate-900 dark:text-slate-100">
                        Other Trip Expenses (₹)
                      </td>
                      <td className="px-3 py-2 text-right">{fmtInr(miscCost)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{fmtInr(actualsSummary.actOther)}</td>
                      <td className="px-3 py-2 text-right">
                        {actualsSummary.actOther > 0
                          ? `${actualsSummary.actOther - miscCost >= 0 ? '+' : ''}${fmtInr(actualsSummary.actOther - miscCost)}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-sans text-slate-500">
                        {lrActuals.actualTollAndExpenses.otherEntries.length} voucher(s)
                      </td>
                    </tr>
                    <tr className="bg-slate-50/80 dark:bg-slate-950/80 font-bold">
                      <td className="px-3 py-2.5 font-sans text-slate-900 dark:text-slate-100">
                        Total Variable Spend (Diesel + Toll + Misc)
                      </td>
                      <td className="px-3 py-2.5 text-right">{fmtInr(actualsSummary.plannedCompareTotal)}</td>
                      <td className="px-3 py-2.5 text-right">{fmtInr(actualsSummary.actualCompareTotal)}</td>
                      <td
                        className={`px-3 py-2.5 text-right ${
                          actualsSummary.actualCompareTotal === 0
                            ? 'text-slate-400'
                            : actualsSummary.hasCostOverrun
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {actualsSummary.actualCompareTotal > 0
                          ? `${actualsSummary.totalDiff >= 0 ? '+' : ''}${fmtInr(actualsSummary.totalDiff)} (${actualsSummary.totalPct.toFixed(1)}%)`
                          : 'Pending'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-sans text-[11px] text-slate-500">
                        Driver Bata excl.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Matched Slips Details */}
              {(lrActuals.actualDiesel.entries.length > 0 ||
                lrActuals.actualTollAndExpenses.tollEntries.length > 0 ||
                lrActuals.actualTollAndExpenses.otherEntries.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {lrActuals.actualDiesel.entries.length > 0 && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Matched Diesel Slips ({lrActuals.actualDiesel.entries.length})
                      </div>
                      <div className="space-y-1.5">
                        {lrActuals.actualDiesel.entries.map((d) => (
                          <div
                            key={d.id}
                            className="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-slate-100 dark:border-slate-800 last:border-0"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {d.entryDate} · {d.pumpName}
                              </div>
                              <div className="text-slate-500">
                                {d.matchType === 'exact_lr' ? 'Linked to LR' : 'Trip Date Window'}
                                {d.odometerReading ? ` · Odo ${d.odometerReading.toLocaleString('en-IN')}` : ''}
                              </div>
                            </div>
                            <div className="text-right font-mono tabular-nums shrink-0">
                              <div className="font-bold text-slate-900 dark:text-slate-100">
                                {d.quantityLitres.toFixed(1)} L
                              </div>
                              <div className="text-slate-500">{fmtInr(d.totalAmount)}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(lrActuals.actualTollAndExpenses.tollEntries.length > 0 ||
                    lrActuals.actualTollAndExpenses.otherEntries.length > 0) && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Matched Toll &amp; Trip Expenses
                      </div>
                      <div className="space-y-1.5">
                        {[
                          ...lrActuals.actualTollAndExpenses.tollEntries,
                          ...lrActuals.actualTollAndExpenses.otherEntries,
                        ].map((ex) => (
                          <div
                            key={ex.id}
                            className="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-slate-100 dark:border-slate-800 last:border-0"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {ex.expenseDate} · {ex.category}
                              </div>
                              <div className="text-slate-500 truncate">
                                {ex.paymentMode}
                                {ex.remarks ? ` · ${ex.remarks}` : ''}
                              </div>
                            </div>
                            <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                              {fmtInr(ex.amount)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* PRINTABLE DRIVER / SUPERVISOR TRIP BUDGET SHEET MODAL */}
      {showPrintSheet && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div className="bg-white text-slate-900 rounded-xl border border-slate-200 max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl print:shadow-none print:border-0 print:max-w-none print:max-h-none">
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 bg-slate-50 print:hidden">
              <div className="text-sm font-bold text-slate-900">Driver / Supervisor Trip Budget Sheet</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Sheet</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintSheet(false)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-slate-900">{companyName}</h2>
                  <div className="text-slate-600 font-medium">TRIP BUDGET &amp; ROUTE DISPATCH SHEET</div>
                </div>
                <div className="text-right font-mono text-[11px] text-slate-600">
                  <div>Date: {new Date().toLocaleDateString('en-IN')}</div>
                  {linkedLrNumber && <div className="font-bold text-slate-900">LR No: {linkedLrNumber}</div>}
                  <div>Mode: {tripModeDisplay}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
                <div>
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">Route Corridor</div>
                  <div className="font-bold text-slate-900 mt-0.5">{fullRouteDisplay}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">Vehicle &amp; Payload</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {vehicleLabel} · {vehicleTypeLabel || tollCategoryLabel}
                    {safeWeight > 0 ? ` · ${safeWeight} MT` : ''}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 font-mono tabular-nums">
                <div className="p-2.5 border border-slate-200 rounded">
                  <div className="font-sans text-[10px] text-slate-500">Loaded Onward</div>
                  <div className="text-sm font-bold">{loadedKm.toLocaleString('en-IN')} km</div>
                  <div className="text-[11px] text-slate-500">{loadedDurationText}</div>
                </div>
                <div className="p-2.5 border border-slate-200 rounded">
                  <div className="font-sans text-[10px] text-slate-500">Return Leg</div>
                  <div className="text-sm font-bold">{returnKm.toLocaleString('en-IN')} km</div>
                  <div className="text-[11px] text-slate-500">{returnDurationText}</div>
                </div>
                <div className="p-2.5 border border-slate-900 rounded bg-slate-50">
                  <div className="font-sans text-[10px] text-slate-600 font-semibold">Total Round-Trip</div>
                  <div className="text-sm font-bold">{totalKm.toLocaleString('en-IN')} km</div>
                  <div className="text-[11px] text-slate-600">{totalDurationText}</div>
                </div>
              </div>

              <table className="w-full border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="text-left p-2 border border-slate-300">Budget Head</th>
                    <th className="text-left p-2 border border-slate-300">Calculation / Basis</th>
                    <th className="text-right p-2 border border-slate-300">Approved Amount</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  <tr>
                    <td className="p-2 border border-slate-300 font-sans font-semibold">Approved Diesel</td>
                    <td className="p-2 border border-slate-300">
                      {totalDieselLitres.toFixed(1)} L (Onward {loadedDieselLitres.toFixed(1)} L @ {loadedMileageKmpl} km/L
                      {tripMode !== 'one_way'
                        ? ` + Return ${returnDieselLitres.toFixed(1)} L @ ${
                            tripMode === 'backload_return' ? loadedMileageKmpl : emptyMileageKmpl
                          } km/L`
                        : ''}
                      ) × ₹{dieselRatePerLitre.toFixed(2)}/L
                    </td>
                    <td className="p-2 border border-slate-300 text-right font-bold">{fmtInr(totalDieselCost)}</td>
                  </tr>
                  <tr>
                    <td className="p-2 border border-slate-300 font-sans font-semibold">Toll / FASTag Budget</td>
                    <td className="p-2 border border-slate-300 font-sans">
                      {tollCategoryLabel}
                      {routeIntel?.tollPlazas?.length
                        ? ` (${routeIntel.tollPlazas.length} plazas)`
                        : ''}
                    </td>
                    <td className="p-2 border border-slate-300 text-right font-bold">{fmtInr(tollCost)}</td>
                  </tr>
                  <tr>
                    <td className="p-2 border border-slate-300 font-sans font-semibold">Driver Bata / Salary</td>
                    <td className="p-2 border border-slate-300 font-sans">Trip Allowance / Driver Rate</td>
                    <td className="p-2 border border-slate-300 text-right font-bold">{fmtInr(driverSalary)}</td>
                  </tr>
                  <tr>
                    <td className="p-2 border border-slate-300 font-sans font-semibold">Misc / Border / Loading</td>
                    <td className="p-2 border border-slate-300 font-sans">Weighbridge / Border / Tyre / Other</td>
                    <td className="p-2 border border-slate-300 text-right font-bold">{fmtInr(miscCost)}</td>
                  </tr>
                  <tr className="bg-slate-100 font-bold text-sm">
                    <td colSpan={2} className="p-2.5 border border-slate-300 font-sans">
                      TOTAL APPROVED TRIP BUDGET (₹{costPerKm.toFixed(2)}/km)
                    </td>
                    <td className="p-2.5 border border-slate-300 text-right">{fmtInr(totalTripBudget)}</td>
                  </tr>
                </tbody>
              </table>

              {routeIntel && routeIntel.tollPlazas.length > 0 && (
                <div>
                  <div className="font-bold text-slate-800 mb-1">Major Toll Plazas on Corridor</div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    {routeIntel.tollPlazas.map((tp, idx) => (
                      <div key={idx} className="flex justify-between border border-slate-200 rounded px-2 py-1">
                        <span className="truncate pr-2">
                          {tp.name} {tp.highway ? `(${tp.highway})` : ''}
                        </span>
                        <span className="font-mono font-semibold shrink-0">
                          {fmtInr(tripMode === 'one_way' ? tp.oneWayFee : tp.roundTripFee)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-8 grid grid-cols-3 gap-6 text-center text-[11px] text-slate-600">
                <div className="border-t border-slate-400 pt-1">Driver Signature</div>
                <div className="border-t border-slate-400 pt-1">Fleet Supervisor</div>
                <div className="border-t border-slate-400 pt-1">Authorized Signatory</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
