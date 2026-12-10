import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FileText,
  Fuel,
  Loader2,
  Receipt,
  Route,
  Truck,
  X,
} from 'lucide-react';
import { apiRequest, formatINR, formatINRDecimals } from '../lib/api';
import { navigateToEdit } from '../lib/navigation';

export interface ReportDrilldownTarget {
  entityType: 'lr' | 'vehicle';
  id: number;
  label?: string;
}

interface LrDrilldownPayload {
  entityType: 'lr';
  lr: {
    id: number;
    lrNumber: string;
    lrDate: string;
    unloadingDate?: string | null;
    loadingStation: string;
    destinationStation: string;
    vehicleNumber?: string;
    driverName?: string;
    customerName?: string;
    productName: string;
    netWeight: number;
    totalFreight: number;
    billingStatus: string;
    podStatus: string;
    remarks?: string | null;
  };
  metrics: {
    totalFuelLitres: number;
    totalFuelCost: number;
    totalFastagAmount: number;
    totalOtherExpenses: number;
    totalTripCost: number;
    tripBachat: number;
  };
  benchmark: {
    fromStation: string;
    toStation: string;
    vehicleType?: string | null;
    idealFuelQty: number;
    idealFastagAmount: number;
  } | null;
  dieselEntries: Array<{
    id: number;
    entryDate: string;
    pumpName?: string | null;
    quantityLitres: number;
    ratePerLitre: number;
    totalAmount: number;
    invoiceNumber?: string | null;
  }>;
  expenses: Array<{
    id: number;
    expenseDate: string;
    category: string;
    amount: number;
    paymentMode?: string | null;
    referenceNumber?: string | null;
    remarks?: string | null;
  }>;
}

interface VehicleDrilldownPayload {
  entityType: 'vehicle';
  vehicle: {
    id: number;
    registrationNumber: string;
    vehicleType?: string | null;
    ownerName?: string | null;
    ownershipType?: string | null;
    capacityMt?: number | null;
    fastagId?: string | null;
    status: string;
  };
  recentLrs: Array<{
    id: number;
    lrNumber: string;
    lrDate: string;
    loadingStation: string;
    destinationStation: string;
    netWeight: number;
    totalFreight: number;
    unloadingStatus: string;
    podStatus: string;
  }>;
  dieselEntries: Array<{
    id: number;
    entryDate: string;
    pumpName?: string | null;
    quantityLitres: number;
    totalAmount: number;
  }>;
  expenses: Array<{
    id: number;
    expenseDate: string;
    category: string;
    amount: number;
    remarks?: string | null;
  }>;
}

type DrilldownPayload = LrDrilldownPayload | VehicleDrilldownPayload;

export function ReportRecordDrilldownModal({
  target,
  onClose,
  onOpenBenchmarkMaster,
}: {
  target: ReportDrilldownTarget | null;
  onClose: () => void;
  onOpenBenchmarkMaster?: (fromStation?: string, toStation?: string) => void;
}) {
  const [activeTarget, setActiveTarget] = useState<ReportDrilldownTarget | null>(target);
  const [data, setData] = useState<DrilldownPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTarget(target);
  }, [target]);

  useEffect(() => {
    if (!activeTarget) {
      setData(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await apiRequest<DrilldownPayload>(
          `/api/reports/drilldown/${activeTarget.entityType}/${activeTarget.id}`
        );
        if (!cancelled) setData(res);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Could not load record details.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTarget]);

  if (!activeTarget) return null;

  const fuelVariance =
    data?.entityType === 'lr' && data.benchmark
      ? Number((data.metrics.totalFuelLitres - Number(data.benchmark.idealFuelQty || 0)).toFixed(2))
      : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
              {activeTarget.entityType === 'lr' ? (
                <FileText className="w-4 h-4" />
              ) : (
                <Truck className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {activeTarget.entityType === 'lr'
                  ? `LR Audit Quick View — ${data?.entityType === 'lr' ? data.lr.lrNumber : activeTarget.label || `#${activeTarget.id}`}`
                  : `Vehicle Quick View — ${data?.entityType === 'vehicle' ? data.vehicle.registrationNumber : activeTarget.label || `#${activeTarget.id}`}`}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Click-to-open drill-down with live linked Diesel, Fastag, Expenses &amp; Route Benchmark
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400" />
              <span>Loading live trip &amp; fleet details...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          ) : data?.entityType === 'lr' ? (
            <>
              {/* Route & Party Meta */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 dark:bg-slate-950/60 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Route</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {data.lr.loadingStation} &rarr; {data.lr.destinationStation}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Vehicle / Driver</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 font-mono">
                    {data.lr.vehicleNumber || '-'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {data.lr.driverName || 'No driver linked'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Loading Date &amp; Material</div>
                  <div className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">{data.lr.lrDate}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{data.lr.productName}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Party &amp; Status</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                    {data.lr.customerName || '-'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                    {data.lr.billingStatus} &middot; POD: {data.lr.podStatus}
                  </div>
                </div>
              </div>

              {/* 4 KPI Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Net Wt / Freight</div>
                  <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {Number(data.lr.netWeight || 0).toFixed(2)} MT
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                    {formatINR(data.lr.totalFreight)}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Actual Fuel Used</div>
                  <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {data.metrics.totalFuelLitres.toFixed(2)} L
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                    {formatINR(data.metrics.totalFuelCost)}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Fastag / Toll Spent</div>
                  <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {formatINR(data.metrics.totalFastagAmount)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Other Exp: {formatINR(data.metrics.totalOtherExpenses)}
                  </div>
                </div>
                <div
                  className={`p-3 rounded-lg border ${
                    !data.benchmark
                      ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/35'
                      : fuelVariance !== null && fuelVariance > 0
                      ? 'border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/35'
                      : 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/35'
                  }`}
                >
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">Route Benchmark</div>
                  {data.benchmark ? (
                    <>
                      <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                        Ideal: {Number(data.benchmark.idealFuelQty || 0).toFixed(1)} L
                      </div>
                      <div
                        className={`text-[11px] font-mono font-semibold tabular-nums ${
                          fuelVariance !== null && fuelVariance > 0
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {fuelVariance !== null && fuelVariance > 0
                          ? `Excess +${fuelVariance} L`
                          : `Within (${fuelVariance} L)`}{' '}
                        &middot; Fastag {formatINR(data.benchmark.idealFastagAmount)}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Not Set</span>
                      </div>
                      {onOpenBenchmarkMaster && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenBenchmarkMaster(data.lr.loadingStation, data.lr.destinationStation);
                          }}
                          className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline mt-0.5 cursor-pointer"
                        >
                          + Set benchmark
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Linked Diesel Slips */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Fuel className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Linked Diesel Slips ({data.dieselEntries.length})</span>
                </div>
                {data.dieselEntries.length === 0 ? (
                  <div className="p-3.5 text-xs text-slate-500 dark:text-slate-400">
                    No diesel slips linked in this trip window.
                  </div>
                ) : (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 px-3">Date</th>
                        <th className="py-1.5 px-3">Invoice / Slip</th>
                        <th className="py-1.5 px-3">Pump</th>
                        <th className="py-1.5 px-3 text-right">Qty (L)</th>
                        <th className="py-1.5 px-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                      {data.dieselEntries.map((d) => (
                        <tr key={d.id}>
                          <td className="py-1.5 px-3 font-mono">{d.entryDate}</td>
                          <td className="py-1.5 px-3 font-mono">{d.invoiceNumber || '-'}</td>
                          <td className="py-1.5 px-3">{d.pumpName || '-'}</td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">{Number(d.quantityLitres || 0).toFixed(2)}</td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatINRDecimals(d.totalAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Linked Fastag & Vehicle Expenses */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Receipt className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Linked Fastag &amp; Trip Expenses ({data.expenses.length})</span>
                </div>
                {data.expenses.length === 0 ? (
                  <div className="p-3.5 text-xs text-slate-500 dark:text-slate-400">
                    No Fastag or vehicle expenses found in this trip window.
                  </div>
                ) : (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 px-3">Date</th>
                        <th className="py-1.5 px-3">Category</th>
                        <th className="py-1.5 px-3">Remarks</th>
                        <th className="py-1.5 px-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                      {data.expenses.map((ex) => (
                        <tr key={ex.id}>
                          <td className="py-1.5 px-3 font-mono">{ex.expenseDate}</td>
                          <td className="py-1.5 px-3 font-medium text-slate-800 dark:text-slate-200">{ex.category}</td>
                          <td className="py-1.5 px-3 text-slate-500 dark:text-slate-400">{ex.remarks || ex.referenceNumber || '-'}</td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatINRDecimals(ex.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          ) : data?.entityType === 'vehicle' ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 dark:bg-slate-950/60 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Vehicle No.</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5 font-mono">{data.vehicle.registrationNumber}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Category / Owner</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{data.vehicle.vehicleType || '-'}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{data.vehicle.ownerName || ''}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Ownership &amp; Capacity</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 capitalize">
                    {data.vehicle.ownershipType || '-'} &middot; {data.vehicle.capacityMt || '-'} MT
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Status</div>
                  <div className="font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5 capitalize">{data.vehicle.status}</div>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Route className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Recent Trips / LRs ({data.recentLrs.length})</span>
                </div>
                {data.recentLrs.length === 0 ? (
                  <div className="p-3.5 text-xs text-slate-500 dark:text-slate-400">
                    No trips recorded for this vehicle yet.
                  </div>
                ) : (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 px-3">LR No.</th>
                        <th className="py-1.5 px-3">Date</th>
                        <th className="py-1.5 px-3">Route</th>
                        <th className="py-1.5 px-3 text-right">Net Wt</th>
                        <th className="py-1.5 px-3 text-right">Freight</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                      {data.recentLrs.map((l) => (
                        <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="py-1.5 px-3 font-mono">
                            <button
                              type="button"
                              onClick={() =>
                                setActiveTarget({ entityType: 'lr', id: l.id, label: l.lrNumber })
                              }
                              className="text-blue-700 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                            >
                              {l.lrNumber}
                            </button>
                          </td>
                          <td className="py-1.5 px-3 font-mono">{l.lrDate}</td>
                          <td className="py-1.5 px-3">
                            {l.loadingStation} &rarr; {l.destinationStation}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">{Number(l.netWeight || 0).toFixed(2)} MT</td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatINR(l.totalFreight)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Recent Diesel ({data.dieselEntries.length})
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-48 overflow-y-auto">
                    {data.dieselEntries.length === 0 ? (
                      <div className="p-3 text-slate-500 dark:text-slate-400">No diesel entries.</div>
                    ) : (
                      data.dieselEntries.map((d) => (
                        <div key={d.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-mono text-slate-800 dark:text-slate-200">{d.entryDate}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">{d.pumpName || 'Pump'}</div>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">{Number(d.quantityLitres || 0).toFixed(1)} L</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">{formatINR(d.totalAmount)}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Recent Expenses &amp; Fastag ({data.expenses.length})
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-48 overflow-y-auto">
                    {data.expenses.length === 0 ? (
                      <div className="p-3 text-slate-500 dark:text-slate-400">No expense entries.</div>
                    ) : (
                      data.expenses.map((ex) => (
                        <div key={ex.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-slate-800 dark:text-slate-200">{ex.category}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">{ex.expenseDate}</div>
                          </div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">{formatINR(ex.amount)}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
          {data && (
            <button
              type="button"
              onClick={() => {
                if (data.entityType === 'lr') {
                  navigateToEdit({ type: 'lr', id: data.lr.id, identifier: data.lr.lrNumber });
                } else {
                  navigateToEdit({
                    type: 'vehicle',
                    id: data.vehicle.id,
                    identifier: data.vehicle.registrationNumber,
                  });
                }
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{data.entityType === 'lr' ? 'Open LR in Operations' : 'Open Vehicle Master'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
