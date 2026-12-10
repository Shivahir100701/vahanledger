import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  Play,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatINR, formatINRDecimals } from '../lib/api';

interface ReconciliationOverview {
  tripProfitability: Array<{
    lrId: number;
    lrNumber: string;
    lrDate: string;
    vehicleNumber: string;
    route: string;
    unloadingStatus: string;
    plannedKm: number;
    actualGpsKm: number;
    kmVariancePct: number | null;
    dieselLitres: number;
    dieselCost: number;
    mileageKmpl: number | null;
    fastagTollCost: number;
    otherExpenses: number;
    totalOperatingCost: number;
    costPerKm: number | null;
    freightRevenue: number;
    netTripProfit: number;
    waitingMinutes: number;
    anomalyCount: number;
  }>;
  vehicleRollups: Array<{
    vehicleId: number;
    registrationNumber: string;
    vehicleType: string;
    tripCount: number;
    plannedKm: number;
    actualGpsKm: number;
    dieselLitres: number;
    dieselCost: number;
    mileageKmpl: number | null;
    fastagTollCost: number;
    totalOperatingCost: number;
    costPerKm: number | null;
    freightRevenue: number;
    netProfit: number;
  }>;
  anomalies: Array<{
    id: number;
    anomalyType: string;
    severity: string;
    title: string;
    description: string;
    expectedValue: string | null;
    actualValue: string | null;
    status: string;
    resolvedNote: string | null;
    createdAt: string;
  }>;
  manualQueue: {
    fastag: Array<{
      id: number;
      vehicleId: number | null;
      vehicleRegRaw: string;
      tollPlazaName: string;
      txnTimestamp: string;
      amount: string;
      externalTxnId: string;
      matchConfidence: number;
      matchReason: string | null;
    }>;
    bpcl: Array<{
      id: number;
      vehicleId: number | null;
      vehicleRegRaw: string;
      fuelStationName: string;
      txnTimestamp: string;
      quantityLitres: string;
      totalAmount: string;
      externalTxnId: string;
      matchConfidence: number;
      matchReason: string | null;
    }>;
    totalCount: number;
  };
  referenceLrs: Array<{
    id: number;
    lrNumber: string;
    lrDate: string;
    vehicleId: number;
    loadingStation: string;
    destinationStation: string;
  }>;
  referenceVehicles: Array<{ id: number; registrationNumber: string }>;
}

type RecTab = 'trips' | 'vehicles' | 'queue' | 'anomalies';

export function TripReconciliationView() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('operations.write');
  const [tab, setTab] = useState<RecTab>('trips');
  const [data, setData] = useState<ReconciliationOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [queueSelections, setQueueSelections] = useState<
    Record<string, { vehicleId: string; lrId: string }>
  >({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<ReconciliationOverview>('/api/reconciliation/overview');
      setData(res);
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to load reconciliation overview.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRunScan = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ detectedCount: number }>('/api/reconciliation/run', {
        method: 'POST',
        body: {},
      });
      setFeedback({
        type: 'ok',
        msg: `Trip reconciliation & anomaly scan completed (${res.detectedCount} anomaly condition(s) evaluated).`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Reconciliation scan failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleResolveQueue = async (
    source: 'fastag' | 'bpcl',
    id: number,
    action: 'confirm' | 'reject',
    defaultVehicleId: number | null
  ) => {
    const key = `${source}-${id}`;
    const sel = queueSelections[key];
    const vehicleId = sel?.vehicleId ? Number(sel.vehicleId) : defaultVehicleId;
    const lrId = sel?.lrId ? Number(sel.lrId) : null;
    if (action === 'confirm' && !vehicleId) {
      setFeedback({ type: 'err', msg: 'Select a Vehicle before confirming this transaction.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/reconciliation/queue/${source}/${id}/resolve`, {
        method: 'POST',
        body: { action, vehicleId, lrId },
      });
      setFeedback({
        type: 'ok',
        msg:
          action === 'confirm'
            ? `Confirmed ${source.toUpperCase()} transaction #${id} and posted balanced expense/diesel accounting voucher.`
            : `Rejected ${source.toUpperCase()} transaction #${id}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to resolve queued item.' });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateAnomaly = async (id: number, status: 'resolved' | 'false_positive') => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/reconciliation/anomalies/${id}`, {
        method: 'PATCH',
        body: { status },
      });
      setFeedback({ type: 'ok', msg: `Anomaly #${id} marked as ${status.replace('_', ' ')}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to update anomaly.' });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return <div className="p-8 text-center text-xs text-slate-500">Loading Trip Reconciliation Engine...</div>;
  }

  const openAnomalies = (data?.anomalies || []).filter((a) => a.status === 'open');
  const totalNetProfit = (data?.tripProfitability || []).reduce((s, t) => s + t.netTripProfit, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            Unified Trip Reconciliation &amp; Anomaly Engine
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            GPS + HDFC FASTag + BPCL SmartFleet profitability, confidence-scored Manual Verification Queue &amp; leakage alerts
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWrite && (
            <button
              onClick={() => void handleRunScan()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" /> Run Anomaly Scan
            </button>
          )}
          <button
            onClick={() => void loadOverview()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-3.5 py-2.5 rounded-lg text-xs border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">Trips Analyzed</div>
          <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {data?.tripProfitability.length ?? 0}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">Manual Verification Queue</div>
          <div className="text-xl font-bold tabular-nums text-amber-600">
            {data?.manualQueue.totalCount ?? 0}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">Open Anomaly Alerts</div>
          <div className="text-xl font-bold tabular-nums text-rose-600">{openAnomalies.length}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">Reconciled Net Trip Profit</div>
          <div className="text-xl font-bold tabular-nums text-emerald-600">{formatINR(totalNetProfit)}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            ['trips', `Trip Profitability (${data?.tripProfitability.length ?? 0})`],
            ['vehicles', `Vehicle Rollup (${data?.vehicleRollups.length ?? 0})`],
            ['queue', `Manual Verification Queue (${data?.manualQueue.totalCount ?? 0})`],
            ['anomalies', `Anomaly Flags (${openAnomalies.length} open)`],
          ] as Array<[RecTab, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              tab === k
                ? 'bg-slate-900 text-white dark:bg-sky-600'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TRIPS TAB */}
      {tab === 'trips' && data && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">LR / Vehicle</th>
                <th className="text-left px-3 py-2 font-semibold">Route</th>
                <th className="text-right px-3 py-2 font-semibold">Plan / GPS km</th>
                <th className="text-right px-3 py-2 font-semibold">Diesel (L / ₹)</th>
                <th className="text-right px-3 py-2 font-semibold">km/L</th>
                <th className="text-right px-3 py-2 font-semibold">FASTag Toll</th>
                <th className="text-right px-3 py-2 font-semibold">Cost/km</th>
                <th className="text-right px-3 py-2 font-semibold">Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.tripProfitability.map((t) => (
                <tr key={t.lrId}>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{t.lrNumber}</div>
                    <div className="text-[11px] text-slate-500">{t.vehicleNumber} · {t.lrDate}</div>
                  </td>
                  <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{t.route}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {t.plannedKm > 0 ? t.plannedKm.toFixed(0) : '-'} / {t.actualGpsKm > 0 ? t.actualGpsKm.toFixed(0) : '-'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {t.dieselLitres.toFixed(0)}L · {formatINR(t.dieselCost)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {t.mileageKmpl !== null ? t.mileageKmpl.toFixed(2) : '-'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(t.fastagTollCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {t.costPerKm !== null ? `₹${t.costPerKm.toFixed(2)}` : '-'}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-semibold tabular-nums ${
                      t.netTripProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {formatINR(t.netTripProfit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* VEHICLE ROLLUPS TAB */}
      {tab === 'vehicles' && data && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Vehicle</th>
                <th className="text-right px-3 py-2 font-semibold">Trips</th>
                <th className="text-right px-3 py-2 font-semibold">GPS km</th>
                <th className="text-right px-3 py-2 font-semibold">Diesel Cost</th>
                <th className="text-right px-3 py-2 font-semibold">Mileage</th>
                <th className="text-right px-3 py-2 font-semibold">FASTag</th>
                <th className="text-right px-3 py-2 font-semibold">Cost/km</th>
                <th className="text-right px-3 py-2 font-semibold">Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.vehicleRollups.map((v) => (
                <tr key={v.vehicleId}>
                  <td className="px-3 py-2 font-semibold">{v.registrationNumber}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{v.tripCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{v.actualGpsKm.toFixed(0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(v.dieselCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {v.mileageKmpl !== null ? `${v.mileageKmpl.toFixed(2)} km/L` : '-'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(v.fastagTollCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {v.costPerKm !== null ? `₹${v.costPerKm.toFixed(2)}` : '-'}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatINR(v.netProfit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* MANUAL QUEUE TAB */}
      {tab === 'queue' && data && (
        <div className="space-y-3">
          {data.manualQueue.totalCount === 0 ? (
            <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
              <GitCompareArrows className="w-5 h-5 mx-auto mb-2 text-emerald-600" />
              All imported FASTag &amp; BPCL transactions are reconciled — no pending items in the Manual Verification Queue.
            </div>
          ) : (
            [
              ...data.manualQueue.fastag.map((f) => ({
                source: 'fastag' as const,
                id: f.id,
                defaultVehicleId: f.vehicleId,
                title: `FASTag Toll · ${f.tollPlazaName}`,
                vehicleRaw: f.vehicleRegRaw,
                ref: f.externalTxnId,
                amount: Number(f.amount),
                confidence: f.matchConfidence,
                reason: f.matchReason,
                ts: f.txnTimestamp,
              })),
              ...data.manualQueue.bpcl.map((b) => ({
                source: 'bpcl' as const,
                id: b.id,
                defaultVehicleId: b.vehicleId,
                title: `BPCL Fuel · ${b.fuelStationName} (${Number(b.quantityLitres).toFixed(1)} L)`,
                vehicleRaw: b.vehicleRegRaw,
                ref: b.externalTxnId,
                amount: Number(b.totalAmount),
                confidence: b.matchConfidence,
                reason: b.matchReason,
                ts: b.txnTimestamp,
              })),
            ].map((item) => {
              const key = `${item.source}-${item.id}`;
              const sel = queueSelections[key] || {
                vehicleId: item.defaultVehicleId ? String(item.defaultVehicleId) : '',
                lrId: '',
              };
              return (
                <div
                  key={key}
                  className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] uppercase">
                        {item.source} · {item.confidence}% conf
                      </span>
                      <span>{item.title}</span>
                      <span className="font-mono text-emerald-700">{formatINRDecimals(item.amount)}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Vehicle: <strong>{item.vehicleRaw}</strong> · Ref: {item.ref} · {item.ts.slice(0, 16).replace('T', ' ')}
                    </p>
                    {item.reason && <p className="text-[11px] text-amber-700 dark:text-amber-300">{item.reason}</p>}
                  </div>
                  {canWrite && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={sel.vehicleId}
                        onChange={(e) =>
                          setQueueSelections((prev) => ({
                            ...prev,
                            [key]: { ...sel, vehicleId: e.target.value },
                          }))
                        }
                        className="px-2 py-1 rounded text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Select Vehicle...</option>
                        {data.referenceVehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.registrationNumber}
                          </option>
                        ))}
                      </select>
                      <select
                        value={sel.lrId}
                        onChange={(e) =>
                          setQueueSelections((prev) => ({
                            ...prev,
                            [key]: { ...sel, lrId: e.target.value },
                          }))
                        }
                        className="px-2 py-1 rounded text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Link LR (optional)...</option>
                        {data.referenceLrs.map((lr) => (
                          <option key={lr.id} value={lr.id}>
                            {lr.lrNumber} ({lr.lrDate})
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => void handleResolveQueue(item.source, item.id, 'confirm', item.defaultVehicleId)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Confirm &amp; Post
                      </button>
                      <button
                        onClick={() => void handleResolveQueue(item.source, item.id, 'reject', item.defaultVehicleId)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border border-rose-300 text-rose-700 hover:bg-rose-50"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ANOMALIES TAB */}
      {tab === 'anomalies' && data && (
        <div className="space-y-3">
          {data.anomalies.length === 0 ? (
            <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
              No trip anomalies flagged. Click &ldquo;Run Anomaly Scan&rdquo; after importing GPS/FASTag/BPCL data.
            </div>
          ) : (
            data.anomalies.map((a) => (
              <div
                key={a.id}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <AlertTriangle
                      className={`w-4 h-4 ${
                        a.severity === 'critical' || a.severity === 'high'
                          ? 'text-rose-600'
                          : 'text-amber-600'
                      }`}
                    />
                    <span>{a.title}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] uppercase">
                      {a.anomalyType} · {a.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{a.description}</p>
                  <p className="text-[11px] text-slate-500">
                    Expected: <strong>{a.expectedValue || '-'}</strong> · Actual:{' '}
                    <strong>{a.actualValue || '-'}</strong>
                  </p>
                </div>
                {canWrite && a.status === 'open' && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void handleUpdateAnomaly(a.id, 'resolved')}
                      disabled={busy}
                      className="px-2.5 py-1 rounded text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      Mark Resolved
                    </button>
                    <button
                      onClick={() => void handleUpdateAnomaly(a.id, 'false_positive')}
                      disabled={busy}
                      className="px-2.5 py-1 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                    >
                      False Positive
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
