import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Fuel,
  Navigation,
  RefreshCw,
  Route,
  Satellite,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDownloadBlob, apiRequest, formatINRDecimals } from '../lib/api';

interface IntegrationOverview {
  configs: Array<{
    id: number;
    providerType: string;
    providerLabel: string;
    mode: string;
    enabled: boolean;
    pollingIntervalSec: number;
    lastSyncedAt: string | null;
  }>;
  envReadiness: Record<
    string,
    {
      providerType: string;
      liveReady: boolean;
      configuredEnvVars: string[];
      missingEnvVars: string[];
      securityNotes: string;
    }
  >;
  syncLogs: Array<{
    id: number;
    providerType: string;
    mode: string;
    triggerType: string;
    status: string;
    fetchedCount: number;
    importedCount: number;
    duplicateCount: number;
    autoMatchedCount: number;
    queuedCount: number;
    errorMessage: string | null;
    startedAt: string;
  }>;
  gpsSnapshot: Array<{
    vehicleId: number;
    registrationNumber: string;
    vehicleType: string;
    status: string;
    lastPosition: {
      latitude: number;
      longitude: number;
      speedKmph: number;
      ignitionOn: boolean;
      eventType: string;
      geofenceName: string | null;
      waitingMinutes: number;
      odometerKm: number | null;
      recordedAt: string;
      sourceMode: string;
    } | null;
  }>;
  dailyRollups: Array<{
    id: number;
    vehicleId: number;
    rollupDate: string;
    totalKm: string;
    drivingMinutes: number;
    waitingMinutes: number;
    stopCount: number;
    maxSpeedKmph: string;
    sourceMode: string;
  }>;
  fastagTransactions: Array<{
    id: number;
    vehicleRegRaw: string;
    tollPlazaName: string;
    txnTimestamp: string;
    amount: string;
    externalTxnId: string;
    sourceMode: string;
    matchStatus: string;
    matchConfidence: number;
    matchReason: string | null;
  }>;
  bpclTransactions: Array<{
    id: number;
    vehicleRegRaw: string;
    driverNameRaw: string | null;
    fuelStationName: string;
    stationCity: string | null;
    txnTimestamp: string;
    quantityLitres: string;
    ratePerLitre: string;
    totalAmount: string;
    externalTxnId: string;
    sourceMode: string;
    matchStatus: string;
    matchConfidence: number;
    matchReason: string | null;
  }>;
}

interface OsmStatus {
  osrmConfigured: boolean;
  osrmHost: string | null;
  nominatimConfigured: boolean;
  cachedLocationsCount: number;
}

interface LrLite {
  id: number;
  lrNumber: string;
  lrDate: string;
  loadingStation: string;
  destinationStation: string;
  plannedKm: string | null;
  actualGpsKm: string | null;
}

type HubTab = 'gps' | 'fastag' | 'bpcl' | 'osrm' | 'logs';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export function IntegrationsHubView() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('operations.write');
  const [tab, setTab] = useState<HubTab>('gps');
  const [overview, setOverview] = useState<IntegrationOverview | null>(null);
  const [osmStatus, setOsmStatus] = useState<OsmStatus | null>(null);
  const [lrsList, setLrsList] = useState<LrLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // GPS simulation controls
  const [simLrId, setSimLrId] = useState<string>('');
  const [simDeviationKm, setSimDeviationKm] = useState<string>('0');

  // OSM / OSRM Route Planner controls
  const [routeStopsText, setRouteStopsText] = useState('JNPT / Navi Mumbai\nChakan / Pune');
  const [routeTargetLrId, setRouteTargetLrId] = useState<string>('');
  const [routeResult, setRouteResult] = useState<{
    provider: string;
    osrmConfigured: boolean;
    osrmFallbackReason?: string;
    totalKm: number;
    durationMin: number;
    legs: Array<{ from: string; to: string; distanceKm: number; durationMin: number }>;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, osm, lrsRes] = await Promise.all([
        apiRequest<IntegrationOverview>('/api/integrations/overview'),
        apiRequest<OsmStatus>('/api/osm-routing/status'),
        apiRequest<LrLite[]>('/api/operations/lrs'),
      ]);
      setOverview(ov);
      setOsmStatus(osm);
      setLrsList(Array.isArray(lrsRes) ? lrsRes.slice(0, 50) : []);
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to load integrations hub.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRunMockGps = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        mode: string;
        fetchedCount: number;
        importedCount: number;
        duplicateCount: number;
      }>('/api/integrations/gps/sync', {
        method: 'POST',
        body: {
          mode: 'MOCK',
          lrId: simLrId ? Number(simLrId) : undefined,
          injectDeviationKm: Number(simDeviationKm) || 0,
        },
      });
      setFeedback({
        type: 'ok',
        msg: `GPS MOCK sync completed: ${res.importedCount} new position/geofence events recorded (${res.duplicateCount} already existed).`,
      });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'GPS sync failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleStatementUpload = async (
    kind: 'fastag' | 'bpcl',
    file: File | null,
    runMockSample = false
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const endpoint = kind === 'fastag' ? '/api/integrations/fastag/import' : '/api/integrations/bpcl/import';
      const body = runMockSample
        ? { fileName: `mock-${kind}.csv`, runMockSample: true }
        : { fileName: file!.name, fileBase64: await fileToBase64(file!) };

      const res = await apiRequest<{
        importedCount: number;
        duplicateCount: number;
        autoMatchedCount: number;
        queuedCount: number;
        skippedRows?: Array<{ rowNumber: number; reason: string }>;
      }>(endpoint, { method: 'POST', body });

      setFeedback({
        type: 'ok',
        msg: `${kind === 'fastag' ? 'HDFC FASTag' : 'BPCL SmartFleet'} import done: ${res.importedCount} imported (${res.autoMatchedCount} auto-matched to Trip/Accounting, ${res.queuedCount} sent to Manual Queue), ${res.duplicateCount} duplicates skipped${
          res.skippedRows?.length ? `, ${res.skippedRows.length} invalid rows skipped` : ''
        }.`,
      });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Statement import failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCalculateRoute = async () => {
    const stops = routeStopsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (stops.length < 2) {
      setFeedback({ type: 'err', msg: 'Enter at least 2 stops (one per line).' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<NonNullable<typeof routeResult>>('/api/osm-routing/route', {
        method: 'POST',
        body: { stops },
      });
      setRouteResult(res);
      setFeedback({
        type: 'ok',
        msg: `Calculated ${res.totalKm} km (${res.durationMin} min) via ${res.provider}.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Route calculation failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRouteToLr = async () => {
    if (!routeTargetLrId) {
      setFeedback({ type: 'err', msg: 'Select an LR to save the planned route onto.' });
      return;
    }
    const stops = routeStopsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ route: { totalKm: number; provider: string } }>(
        `/api/osm-routing/lrs/${routeTargetLrId}/planned-route`,
        { method: 'PATCH', body: { stops: stops.length >= 2 ? stops : undefined } }
      );
      setFeedback({
        type: 'ok',
        msg: `Saved ${res.route.totalKm} km planned route (${res.route.provider}) to LR #${routeTargetLrId}.`,
      });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Failed to save planned route onto LR.' });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="p-8 text-center text-xs text-slate-500">
        Loading Integrations &amp; Routing Hub...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            Integrations, Statement Importers &amp; OSRM Routing
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Backend-only credentials · Pluggable GPS, HDFC Bank FASTag &amp; BPCL SmartFleet adapters · Cached India OSM/OSRM routing
          </p>
        </div>
        <button
          onClick={() => void loadAll()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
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

      {/* Connector Readiness Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        {[
          {
            key: 'gps',
            title: 'GPS Telematics',
            icon: Satellite,
            ready: overview?.envReadiness?.gps?.liveReady,
            mode: overview?.configs.find((c) => c.providerType === 'gps')?.mode || 'MOCK',
            note: 'Adapter ready · Explicit MOCK mode active',
          },
          {
            key: 'hdfc_fastag',
            title: 'HDFC Corporate FASTag',
            icon: ShieldCheck,
            ready: overview?.envReadiness?.hdfc_fastag?.liveReady,
            mode: overview?.configs.find((c) => c.providerType === 'hdfc_fastag')?.mode || 'CSV_ONLY',
            note: 'mTLS API ready · Excel/CSV Importer active',
          },
          {
            key: 'bpcl_smartfleet',
            title: 'BPCL SmartFleet MIS',
            icon: Fuel,
            ready: overview?.envReadiness?.bpcl_smartfleet?.liveReady,
            mode: overview?.configs.find((c) => c.providerType === 'bpcl_smartfleet')?.mode || 'CSV_ONLY',
            note: 'API/SFTP ready · Excel/CSV Importer active',
          },
          {
            key: 'osrm',
            title: 'OSM + OSRM Routing',
            icon: Route,
            ready: osmStatus?.osrmConfigured,
            mode: osmStatus?.osrmConfigured ? 'LIVE OSRM' : 'ENV FALLBACK',
            note: `${osmStatus?.cachedLocationsCount ?? 0} Indian locations cached in PostgreSQL`,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.key}
              className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Icon className="w-4 h-4 text-sky-600" />
                  {card.title}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                    card.ready
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                  }`}
                >
                  {card.mode}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{card.note}</p>
            </div>
          );
        })}
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            ['gps', 'GPS Telematics'],
            ['fastag', 'HDFC FASTag Importer'],
            ['bpcl', 'BPCL SmartFleet Importer'],
            ['osrm', 'OSM / OSRM Route Planner'],
            ['logs', 'Sync Logs'],
          ] as Array<[HubTab, string]>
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

      {/* GPS TAB */}
      {tab === 'gps' && overview && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  GPS Simulator (Explicit MOCK Mode)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Generates start/stop, loading/unloading geofence waiting minutes, route pings, and daily km rollups for testing until live GPS provider credentials are added in backend <code>.env</code>.
                </p>
              </div>
              {canWrite && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={simLrId}
                    onChange={(e) => setSimLrId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="">Latest active LRs</option>
                    {lrsList.map((lr) => (
                      <option key={lr.id} value={lr.id}>
                        {lr.lrNumber} ({lr.loadingStation} → {lr.destinationStation})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={150}
                    value={simDeviationKm}
                    onChange={(e) => setSimDeviationKm(e.target.value)}
                    placeholder="Deviation km"
                    className="w-28 px-2.5 py-1.5 rounded-lg text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    title="Optional km off-route deviation to test anomaly alerts"
                  />
                  <button
                    onClick={() => void handleRunMockGps()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50"
                  >
                    <Navigation className="w-3.5 h-3.5" /> Run MOCK GPS Sync
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Vehicle</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-left px-3 py-2 font-semibold">Last Event / Geofence</th>
                  <th className="text-right px-3 py-2 font-semibold">Coordinates</th>
                  <th className="text-right px-3 py-2 font-semibold">Speed / Wait</th>
                  <th className="text-left px-3 py-2 font-semibold">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.gpsSnapshot.map((v) => (
                  <tr key={v.vehicleId}>
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                      {v.registrationNumber}
                    </td>
                    <td className="px-3 py-2 uppercase text-[11px] text-slate-600 dark:text-slate-300">
                      {v.status}
                    </td>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                      {v.lastPosition
                        ? `${v.lastPosition.eventType}${v.lastPosition.geofenceName ? ` · ${v.lastPosition.geofenceName}` : ''}`
                        : 'No GPS telemetry yet'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {v.lastPosition
                        ? `${v.lastPosition.latitude.toFixed(4)}, ${v.lastPosition.longitude.toFixed(4)}`
                        : '-'}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {v.lastPosition
                        ? `${v.lastPosition.speedKmph.toFixed(0)} km/h · ${v.lastPosition.waitingMinutes}m wait`
                        : '-'}
                    </td>
                    <td className="px-3 py-2">
                      {v.lastPosition ? (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200 text-[10px] font-semibold">
                          {v.lastPosition.sourceMode}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* HDFC FASTAG TAB */}
      {tab === 'fastag' && overview && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  HDFC Bank Corporate FASTag Excel / CSV Statement Importer
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {overview.envReadiness?.hdfc_fastag?.securityNotes}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() =>
                    void apiDownloadBlob('/api/integrations/fastag/template', {
                      fallbackFilename: 'hdfc-fastag-statement-template.csv',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" /> CSV Template
                </button>
                {canWrite && (
                  <>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" /> Upload CSV / XLSX
                      <input
                        type="file"
                        accept=".csv,.xlsx"
                        className="hidden"
                        disabled={busy}
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          if (f) void handleStatementUpload('fastag', f, false);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      onClick={() => void handleStatementUpload('fastag', null, true)}
                      disabled={busy}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    >
                      Run MOCK Sample
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Txn ID</th>
                  <th className="text-left px-3 py-2 font-semibold">Vehicle</th>
                  <th className="text-left px-3 py-2 font-semibold">Toll Plaza</th>
                  <th className="text-left px-3 py-2 font-semibold">Timestamp</th>
                  <th className="text-right px-3 py-2 font-semibold">Amount</th>
                  <th className="text-left px-3 py-2 font-semibold">Match Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.fastagTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                      No FASTag transactions imported yet. Upload an HDFC Corporate FASTag CSV/XLSX statement above.
                    </td>
                  </tr>
                ) : (
                  overview.fastagTransactions.map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-2 font-mono text-[11px]">{t.externalTxnId}</td>
                      <td className="px-3 py-2 font-medium">{t.vehicleRegRaw}</td>
                      <td className="px-3 py-2">{t.tollPlazaName}</td>
                      <td className="px-3 py-2 text-slate-500">{t.txnTimestamp.slice(0, 16).replace('T', ' ')}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatINRDecimals(t.amount)}</td>
                      <td className="px-3 py-2">
                        <span className="font-semibold uppercase text-[10px] mr-1.5">{t.matchStatus}</span>
                        <span className="text-slate-500">({t.matchConfidence}%)</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* BPCL SMARTFLEET TAB */}
      {tab === 'bpcl' && overview && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  BPCL SmartFleet MIS Excel / CSV Importer
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {overview.envReadiness?.bpcl_smartfleet?.securityNotes}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() =>
                    void apiDownloadBlob('/api/integrations/bpcl/template', {
                      fallbackFilename: 'bpcl-smartfleet-mis-template.csv',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" /> CSV Template
                </button>
                {canWrite && (
                  <>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" /> Upload CSV / XLSX
                      <input
                        type="file"
                        accept=".csv,.xlsx"
                        className="hidden"
                        disabled={busy}
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          if (f) void handleStatementUpload('bpcl', f, false);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      onClick={() => void handleStatementUpload('bpcl', null, true)}
                      disabled={busy}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    >
                      Run MOCK Sample
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Invoice / Txn ID</th>
                  <th className="text-left px-3 py-2 font-semibold">Vehicle</th>
                  <th className="text-left px-3 py-2 font-semibold">Fuel Station</th>
                  <th className="text-right px-3 py-2 font-semibold">Litres</th>
                  <th className="text-right px-3 py-2 font-semibold">Total</th>
                  <th className="text-left px-3 py-2 font-semibold">Match Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.bpclTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                      No BPCL SmartFleet fuel transactions imported yet. Upload a BPCL MIS CSV/XLSX file above.
                    </td>
                  </tr>
                ) : (
                  overview.bpclTransactions.map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-2 font-mono text-[11px]">{t.externalTxnId}</td>
                      <td className="px-3 py-2 font-medium">{t.vehicleRegRaw}</td>
                      <td className="px-3 py-2">{t.fuelStationName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{Number(t.quantityLitres).toFixed(2)} L</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatINRDecimals(t.totalAmount)}</td>
                      <td className="px-3 py-2">
                        <span className="font-semibold uppercase text-[10px] mr-1.5">{t.matchStatus}</span>
                        <span className="text-slate-500">({t.matchConfidence}%)</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OSM / OSRM ROUTE PLANNER TAB */}
      {tab === 'osrm' && (
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              OpenStreetMap + OSRM Multi-Stop Route Calculator
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Indian city/station searches are cached in PostgreSQL. OSRM host is configured via backend <code>OSRM_BASE_URL</code> (never hardcoded to public demo server).
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Multi-Stop Route Waypoints (one Indian city/hub per line)
              </label>
              <textarea
                rows={4}
                value={routeStopsText}
                onChange={(e) => setRouteStopsText(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void handleCalculateRoute()}
                  disabled={busy}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50"
                >
                  Calculate Road Distance &amp; Polyline
                </button>
                {canWrite && (
                  <>
                    <select
                      value={routeTargetLrId}
                      onChange={(e) => setRouteTargetLrId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Attach planned route to LR...</option>
                      {lrsList.map((lr) => (
                        <option key={lr.id} value={lr.id}>
                          {lr.lrNumber} ({lr.loadingStation} → {lr.destinationStation})
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => void handleSaveRouteToLr()}
                      disabled={busy || !routeTargetLrId}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Save Planned Route to LR
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              {routeResult ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Total Distance: {routeResult.totalKm} km
                    </span>
                    <span className="text-slate-500">Est. Drive: {routeResult.durationMin} min</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Provider: <strong>{routeResult.provider}</strong>
                    {routeResult.osrmFallbackReason ? ` — ${routeResult.osrmFallbackReason}` : ''}
                  </p>
                  <div className="space-y-1 pt-1">
                    {routeResult.legs.map((l, idx) => (
                      <div key={idx} className="flex justify-between text-[11px] text-slate-700 dark:text-slate-300">
                        <span>{l.from} → {l.to}</span>
                        <span className="font-mono">{l.distanceKm} km ({l.durationMin}m)</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-slate-400">Enter 2 or more Indian stops and click Calculate to preview legs and road distance.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SYNC LOGS TAB */}
      {tab === 'logs' && overview && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Timestamp</th>
                <th className="text-left px-3 py-2 font-semibold">Connector</th>
                <th className="text-left px-3 py-2 font-semibold">Mode / Trigger</th>
                <th className="text-right px-3 py-2 font-semibold">Fetched / Imported</th>
                <th className="text-right px-3 py-2 font-semibold">Duplicates</th>
                <th className="text-right px-3 py-2 font-semibold">Auto / Queued</th>
                <th className="text-left px-3 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {overview.syncLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                    No connector sync or import runs logged yet.
                  </td>
                </tr>
              ) : (
                overview.syncLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2 text-slate-500">{log.startedAt.slice(0, 19).replace('T', ' ')}</td>
                    <td className="px-3 py-2 font-medium uppercase">{log.providerType}</td>
                    <td className="px-3 py-2">{log.mode} · {log.triggerType}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{log.fetchedCount} / {log.importedCount}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{log.duplicateCount}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{log.autoMatchedCount} / {log.queuedCount}</td>
                    <td className="px-3 py-2 font-semibold uppercase text-[10px]">
                      {log.status}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
