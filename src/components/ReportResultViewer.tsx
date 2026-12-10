import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Route,
  Search,
  Share2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiDownloadBlob } from '../lib/api';
import { useTheme } from '../context/ThemeContext';
import {
  ReportConfigSpec,
  ReportExecutionResult,
  ReportHighlightTone,
  ReportModuleSourceKey,
  ReportRowDrilldownLinks,
} from '../shared/phase3-types';
import {
  buildWhatsAppReportSummary,
  downloadReportPdf,
  formatReportValue,
} from '../shared/report-templates';
import {
  ReportDrilldownTarget,
  ReportRecordDrilldownModal,
} from './ReportRecordDrilldownModal';

const CHART_PALETTE = [
  '#1d4ed8',
  '#0ea5e9',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#dc2626',
  '#0f766e',
  '#475569',
];

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function getToneCellClass(tone?: ReportHighlightTone): string {
  switch (tone) {
    case 'red':
      return 'bg-red-50 dark:bg-red-950/45 text-red-800 dark:text-red-300 font-semibold';
    case 'green':
      return 'bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-300 font-semibold';
    case 'amber':
      return 'bg-amber-50 dark:bg-amber-950/45 text-amber-800 dark:text-amber-300 font-semibold';
    case 'blue':
      return 'bg-blue-50 dark:bg-blue-950/45 text-blue-800 dark:text-blue-300 font-semibold';
    default:
      return '';
  }
}

function getToneRowClass(tone?: ReportHighlightTone): string {
  switch (tone) {
    case 'red':
      return 'bg-red-50/45 dark:bg-red-950/25 hover:bg-red-50/80 dark:hover:bg-red-950/40';
    case 'green':
      return 'bg-emerald-50/35 dark:bg-emerald-950/20 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/35';
    case 'amber':
      return 'bg-amber-50/45 dark:bg-amber-950/25 hover:bg-amber-50/75 dark:hover:bg-amber-950/40';
    case 'blue':
      return 'bg-blue-50/35 dark:bg-blue-950/20 hover:bg-blue-50/70 dark:hover:bg-blue-950/35';
    default:
      return 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50';
  }
}

function getKpiCardClass(tone?: string): string {
  switch (tone) {
    case 'rose':
      return 'border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/30';
    case 'emerald':
      return 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30';
    case 'amber':
      return 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/30';
    case 'blue':
      return 'border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/30';
    default:
      return 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900';
  }
}

function getKpiValueClass(tone?: string): string {
  switch (tone) {
    case 'rose':
      return 'text-red-800 dark:text-red-300';
    case 'emerald':
      return 'text-emerald-800 dark:text-emerald-300';
    case 'amber':
      return 'text-amber-800 dark:text-amber-300';
    case 'blue':
      return 'text-blue-800 dark:text-blue-300';
    default:
      return 'text-slate-900 dark:text-slate-100';
  }
}

function resolveCellDrilldown(
  col: ReportExecutionResult['columns'][number],
  links?: ReportRowDrilldownLinks
): ReportDrilldownTarget | null {
  if (!links) return null;
  if (col.drilldownType === 'prev_lr' && links.prevLrId) {
    return { entityType: 'lr', id: links.prevLrId, label: links.prevLrNumber };
  }
  if (col.drilldownType === 'lr' && links.lrId) {
    return { entityType: 'lr', id: links.lrId, label: links.lrNumber };
  }
  if (col.drilldownType === 'vehicle' && links.vehicleId) {
    return { entityType: 'vehicle', id: links.vehicleId, label: links.vehicleNumber };
  }
  const idLower = col.id.toLowerCase();
  const lblLower = col.label.toLowerCase();
  if ((idLower.includes('prev_lr') || lblLower.includes('prev lr')) && links.prevLrId) {
    return { entityType: 'lr', id: links.prevLrId, label: links.prevLrNumber };
  }
  if ((idLower.includes('lrnumber') || lblLower.includes('lr no')) && links.lrId) {
    return { entityType: 'lr', id: links.lrId, label: links.lrNumber };
  }
  if ((idLower.includes('vehicle') || lblLower.includes('vehicle no')) && links.vehicleId) {
    return { entityType: 'vehicle', id: links.vehicleId, label: links.vehicleNumber };
  }
  return null;
}

export function ReportResultViewer({
  reportName,
  companyName,
  primaryModule,
  config,
  result,
  compact = false,
  maxRows,
  defaultAlertsOnly = false,
  onOpenBenchmarkMaster,
  onAlertsOnlyChange,
}: {
  reportName: string;
  companyName?: string;
  primaryModule: ReportModuleSourceKey;
  config: ReportConfigSpec;
  result: ReportExecutionResult;
  compact?: boolean;
  maxRows?: number;
  defaultAlertsOnly?: boolean;
  onOpenBenchmarkMaster?: (fromStation?: string, toStation?: string) => void;
  onAlertsOnlyChange?: (val: boolean) => void;
}) {
  const { resolvedDark } = useTheme();
  const [alertsOnly, setAlertsOnly] = useState(defaultAlertsOnly);
  const [searchQuery, setSearchQuery] = useState('');
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [copiedWa, setCopiedWa] = useState(false);
  const [waFallbackText, setWaFallbackText] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [drilldownTarget, setDrilldownTarget] = useState<ReportDrilldownTarget | null>(null);
  const chartGridColor = resolvedDark ? '#334155' : '#e2e8f0';
  const chartTickColor = resolvedDark ? '#94a3b8' : '#64748b';
  const chartTooltipStyle: React.CSSProperties = {
    backgroundColor: resolvedDark ? '#0f172a' : '#ffffff',
    borderColor: resolvedDark ? '#334155' : '#e2e8f0',
    color: resolvedDark ? '#f1f5f9' : '#0f172a',
    borderRadius: '8px',
    fontSize: '12px',
  };

  const toggleAlertsOnly = () => {
    setAlertsOnly((prev) => {
      const next = !prev;
      onAlertsOnlyChange?.(next);
      return next;
    });
  };

  const indexedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return result.rows
      .map((row, idx) => ({ row, meta: result.rowMeta?.[idx], origIdx: idx }))
      .filter(({ row, meta }) => {
        if (alertsOnly && !meta?.isAlert) return false;
        if (!q) return true;
        return result.columns.some((col) =>
          String(row[col.id] ?? '').toLowerCase().includes(q)
        );
      });
  }, [result.rows, result.rowMeta, result.columns, alertsOnly, searchQuery]);

  const visibleEntries = useMemo(() => {
    if (maxRows && maxRows > 0) return indexedRows.slice(0, maxRows);
    return indexedRows;
  }, [indexedRows, maxRows]);

  const alertCount = result.alertRowCount ?? (result.rowMeta?.filter((m) => m.isAlert).length || 0);

  const chartData = useMemo(() => {
    if (compact || !config.chartType || config.chartType === 'none') return [];
    if (result.chartData && result.chartData.length > 0 && !alertsOnly && !searchQuery.trim()) {
      return result.chartData.slice(0, 20).map((d) => ({
        name: String(d.label || 'N/A').slice(0, 24),
        value: Number(d.value || 0),
      }));
    }
    const labelKey =
      config.chartLabelColumnId ||
      result.columns.find((c) => c.dataType !== 'number' && c.dataType !== 'currency' && c.kind !== 'serial')?.id ||
      result.columns[0]?.id;
    const valKey =
      config.chartValueColumnId ||
      result.columns.find((c) => c.dataType === 'number' || c.dataType === 'currency')?.id ||
      result.columns[1]?.id;
    if (!labelKey || !valKey) return [];
    return indexedRows.slice(0, 20).map(({ row }) => ({
      name: String(row[labelKey] ?? 'N/A').slice(0, 24),
      value: Number(row[valKey] ?? 0) || 0,
    }));
  }, [compact, result, config.chartType, config.chartLabelColumnId, config.chartValueColumnId, indexedRows, alertsOnly, searchQuery]);

  const handleCopyWhatsApp = async () => {
    const summaryText = buildWhatsAppReportSummary({
      reportName,
      companyName,
      result,
      alertsOnly,
    });
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(summaryText);
        setCopiedWa(true);
        setTimeout(() => setCopiedWa(false), 2500);
      } else {
        setWaFallbackText(summaryText);
      }
    } catch {
      setWaFallbackText(summaryText);
    }
  };

  const handleExportExcel = async () => {
    try {
      setExportingXlsx(true);
      setExportError(null);
      const safeName = (reportName || 'custom_report').replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
      await apiDownloadBlob('/api/reports/export-xlsx', {
        method: 'POST',
        body: {
          reportName,
          primaryModule,
          config,
          alertsOnly,
        },
        fallbackFilename: `${safeName}_${new Date().toISOString().slice(0, 10)}.xlsx`,
      });
    } catch (err: any) {
      setExportError(err?.message || 'Excel export failed.');
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleExportPdf = () => {
    downloadReportPdf({
      reportName,
      companyName,
      result,
      orientation: config.printOrientation,
      alertsOnly,
    });
  };

  const handleExportCsv = () => {
    const printableCols = result.columns.filter((c) => c.printable !== false);
    const headers = printableCols.map((c) => escapeCsvCell(c.label)).join(',');
    const body = indexedRows
      .map(({ row }) => printableCols.map((c) => escapeCsvCell(row[c.id])).join(','))
      .join('\n');
    const blob = new Blob(['\uFEFF' + headers + '\n' + body], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (reportName || 'custom_report').replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
    a.download = `${safeName}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3">
      {/* KPI Summary Strip */}
      {result.kpiCards && result.kpiCards.length > 0 && (
        <div
          className={`grid gap-2.5 ${
            compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 lg:grid-cols-4'
          }`}
        >
          {result.kpiCards.map((card) => (
            <div
              key={card.id}
              className={`rounded-lg border px-3.5 py-2.5 ${getKpiCardClass(card.tone)}`}
            >
              <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400 truncate">
                {card.label}
              </div>
              <div className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${getKpiValueClass(card.tone)}`}>
                {card.value}
              </div>
              {card.subLabel && (
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {card.subLabel}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Missing Route Benchmarks Notice */}
      {result.missingBenchmarks && result.missingBenchmarks.length > 0 && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">
                {result.missingBenchmarks.length} route{result.missingBenchmarks.length > 1 ? 's' : ''} missing Ideal Fuel / Fastag benchmarks:
              </span>{' '}
              <span className="text-amber-800 dark:text-amber-300">
                {result.missingBenchmarks
                  .slice(0, 4)
                  .map((b) => `${b.fromStation} → ${b.toStation}`)
                  .join(', ')}
                {result.missingBenchmarks.length > 4
                  ? ` +${result.missingBenchmarks.length - 4} more`
                  : ''}
              </span>
              <span className="text-amber-700 dark:text-amber-400"> (shown as &ldquo;Not Set&rdquo; below).</span>
            </div>
          </div>
          {onOpenBenchmarkMaster && (
            <button
              type="button"
              onClick={() => {
                const first = result.missingBenchmarks![0];
                onOpenBenchmarkMaster(first.fromStation, first.toStation);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-amber-600 text-white hover:bg-amber-700 cursor-pointer shrink-0"
            >
              <Route className="w-3 h-3" />
              <span>Add Route Benchmarks</span>
            </button>
          )}
        </div>
      )}

      {exportError && (
        <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
          {exportError}
        </div>
      )}

      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleAlertsOnly}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              alertsOnly
                ? 'bg-red-600 text-white border-red-600'
                : alertCount > 0
                ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/60 hover:bg-red-100 dark:hover:bg-red-950/70'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>
              {alertsOnly ? 'Showing Alerts Only' : 'Show Only Alerts'} ({alertCount})
            </span>
          </button>

          {!compact && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter rows..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 w-44 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          )}

          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {indexedRows.length} of {result.totalRows} row{result.totalRows === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopyWhatsApp}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
              copiedWa
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70 hover:bg-emerald-100 dark:hover:bg-emerald-950/70'
            }`}
            title="Copy short WhatsApp summary for management"
          >
            {copiedWa ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copiedWa ? 'Copied!' : 'WhatsApp Summary'}</span>
          </button>

          <button
            type="button"
            disabled={exportingXlsx || indexedRows.length === 0}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
            title="Download formatted Excel (.xlsx)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>{exportingXlsx ? 'Exporting...' : 'Excel'}</span>
          </button>

          <button
            type="button"
            disabled={indexedRows.length === 0}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
            title="Download print-ready PDF"
          >
            <FileText className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
            <span>PDF</span>
          </button>

          {!compact && (
            <>
              <button
                type="button"
                disabled={indexedRows.length === 0}
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
                title="Download print-ready PDF"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                <span>Print</span>
              </button>

              <button
                type="button"
                disabled={indexedRows.length === 0}
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
                title="Export CSV"
              >
                <Download className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                <span>CSV</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Optional Chart (non-compact view) */}
      {!compact && chartData.length > 0 && config.chartType && config.chartType !== 'none' && (
        <div className="bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 h-60">
          <ResponsiveContainer width="100%" height="100%">
            {config.chartType === 'bar' ? (
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: chartTickColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTickColor }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="value" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
              </BarChart>
            ) : config.chartType === 'line' ? (
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: chartTickColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTickColor }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Line type="monotone" dataKey="value" stroke="#1d4ed8" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            ) : (
              <PieChart>
                <Tooltip contentStyle={chartTooltipStyle} />
                <Pie data={chartData} dataKey="value" nameKey="name" outerRadius={80} label>
                  {chartData.map((_, idx) => (
                    <Cell key={idx} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                  ))}
                </Pie>
              </PieChart>
            )}
          </ResponsiveContainer>
        </div>
      )}

      {/* Results Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                {result.columns.map((col, idx) => (
                  <th
                    key={col.id}
                    className={`py-2 ${idx === 0 ? 'px-3.5' : 'px-2.5'} whitespace-nowrap ${
                      col.align === 'right' || col.dataType === 'number' || col.dataType === 'currency'
                        ? 'text-right'
                        : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                    }`}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs text-slate-800 dark:text-slate-200">
              {visibleEntries.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, result.columns.length)} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    {alertsOnly
                      ? 'No alert rows found! Everything is within expected thresholds.'
                      : 'No records match this report criteria.'}
                  </td>
                </tr>
              ) : (
                visibleEntries.map(({ row, meta, origIdx }) => {
                  return (
                    <tr key={origIdx} className={`transition-colors ${getToneRowClass(meta?.rowTone)}`}>
                      {result.columns.map((col, cIdx) => {
                        const rawVal = row[col.id];
                        const cellHl = meta?.cellHighlights?.[col.id];
                        const isNotSet = rawVal === 'Not Set';
                        const isNumeric =
                          col.dataType === 'number' || col.dataType === 'currency';
                        const drilldown = resolveCellDrilldown(col, meta?.links);
                        const formatted = formatReportValue(rawVal, col.dataType);

                        return (
                          <td
                            key={col.id}
                            className={`py-2 ${cIdx === 0 ? 'px-3.5' : 'px-2.5'} ${
                              col.align === 'right' || isNumeric
                                ? 'text-right font-mono tabular-nums'
                                : col.align === 'center'
                                ? 'text-center'
                                : 'text-left'
                            } ${getToneCellClass(cellHl?.tone)}`}
                          >
                            {isNotSet ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                                Not Set
                              </span>
                            ) : drilldown ? (
                              <button
                                type="button"
                                onClick={() => setDrilldownTarget(drilldown)}
                                className="text-blue-700 dark:text-blue-400 font-semibold hover:underline cursor-pointer text-left"
                                title={`Click to inspect ${drilldown.entityType.toUpperCase()} details`}
                              >
                                {formatted}
                              </button>
                            ) : (
                              <span>{formatted}</span>
                            )}
                            {cellHl?.badgeText && (
                              <span
                                className={`ml-1.5 inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  cellHl.tone === 'red'
                                    ? 'bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-300'
                                    : cellHl.tone === 'green'
                                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                    : cellHl.tone === 'amber'
                                    ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                                    : 'bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300'
                                }`}
                              >
                                {cellHl.badgeText}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
            {result.summaryTotals && Object.keys(result.summaryTotals).length > 0 && visibleEntries.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 font-semibold text-xs text-slate-900 dark:text-slate-100">
                  {result.columns.map((col, idx) => {
                    const totalObj = result.summaryTotals[col.id];
                    const isNumeric = col.dataType === 'number' || col.dataType === 'currency';
                    return (
                      <td
                        key={col.id}
                        className={`py-2 ${idx === 0 ? 'px-3.5' : 'px-2.5'} ${
                          col.align === 'right' || isNumeric
                            ? 'text-right font-mono tabular-nums'
                            : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                        }`}
                      >
                        {idx === 0
                          ? 'Total'
                          : col.kind !== 'serial' && totalObj?.sum !== undefined
                          ? formatReportValue(totalObj.sum, col.dataType)
                          : ''}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {maxRows && indexedRows.length > maxRows && (
          <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400">
            Showing first {maxRows} of {indexedRows.length} rows. Open full report to inspect all rows.
          </div>
        )}
      </div>

      {/* WhatsApp Fallback Copy Modal */}
      {waFallbackText && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setWaFallbackText(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-lg p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                WhatsApp Summary Ready to Copy
              </div>
              <button
                type="button"
                onClick={() => setWaFallbackText(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              readOnly
              rows={10}
              value={waFallbackText}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full p-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  try {
                    navigator.clipboard?.writeText(waFallbackText);
                    setCopiedWa(true);
                    setTimeout(() => setCopiedWa(false), 2000);
                  } catch {
                    // user can press Ctrl+C
                  }
                  setWaFallbackText(null);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy &amp; Close</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Click-to-Open Drilldown Modal */}
      <ReportRecordDrilldownModal
        target={drilldownTarget}
        onClose={() => setDrilldownTarget(null)}
        onOpenBenchmarkMaster={onOpenBenchmarkMaster}
      />
    </div>
  );
}
