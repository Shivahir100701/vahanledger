import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Maximize2,
  Pin,
  PinOff,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { isCompanyOwnerRole } from '../shared/erp-types';
import { ReportExecutionResult, SavedReportDef } from '../shared/phase3-types';
import { ReportResultViewer } from './ReportResultViewer';

interface PinnedReportPayloadItem {
  report: SavedReportDef;
  result: ReportExecutionResult | null;
  error: string | null;
}

export function PinnedDashboardReports({
  onNavigate,
}: {
  onNavigate: (tab: string) => void;
}) {
  const { erp } = useAuth();
  const isOwner = isCompanyOwnerRole(erp?.activeRole, erp?.user.isSuperAdmin);

  const [items, setItems] = useState<PinnedReportPayloadItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [expandedItem, setExpandedItem] = useState<PinnedReportPayloadItem | null>(null);

  const openBenchmarkMaster = useCallback(
    (fromStation?: string, toStation?: string) => {
      try {
        window.sessionStorage.setItem('vl_other_masters_tab', 'route_benchmarks');
      } catch {
        // ignore
      }
      window.dispatchEvent(
        new CustomEvent('vahanledger:other-masters-tab', {
          detail: { tab: 'route_benchmarks', fromStation, toStation },
        })
      );
      onNavigate('other_masters');
    },
    [onNavigate]
  );

  const openEditWithAi = useCallback(
    (reportId: number) => {
      try {
        window.sessionStorage.setItem('vl_reports_edit_ai_id', String(reportId));
      } catch {
        // ignore
      }
      window.dispatchEvent(
        new CustomEvent('vahanledger:reports-edit-ai', {
          detail: { reportId },
        })
      );
      setExpandedItem(null);
      onNavigate('reports');
    },
    [onNavigate]
  );

  const loadPinned = useCallback(async (isSilent = false) => {
    try {
      if (isSilent) setRefreshing(true);
      else setLoading(true);
      const res = await apiRequest<PinnedReportPayloadItem[]>('/api/reports/dashboard-pinned');
      setItems(Array.isArray(res) ? res : []);
      setLastUpdated(
        new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    } catch {
      // Fail gracefully without disrupting main dashboard
      setItems([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!erp?.activeCompany.id) return;
    loadPinned(false);
    const timer = window.setInterval(() => {
      loadPinned(true);
    }, 180_000);
    return () => window.clearInterval(timer);
  }, [erp?.activeCompany.id, loadPinned]);

  const handleUnpin = async (reportId: number) => {
    try {
      await apiRequest(`/api/reports/saved/${reportId}/dashboard-pin`, {
        method: 'PATCH',
        body: { showOnDashboard: false },
      });
      setItems((prev) => prev.filter((it) => it.report.id !== reportId));
      if (expandedItem?.report.id === reportId) setExpandedItem(null);
    } catch {
      // ignore
    }
  };

  if (loading) {
    return null;
  }

  if (items.length === 0) {
    if (!isOwner) return null;
    return (
      <div className="rounded-xl border border-dashed border-blue-200 dark:border-blue-800/70 bg-blue-50/40 dark:bg-blue-950/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Pin className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Pin Live Audit &amp; Custom Reports to Your Dashboard
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400">
              Create a Daily Fuel &amp; Fastag Audit or ask the AI Report Generator to build any report and pin it here with Red/Green alerts and Click-to-Open drill-downs.
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Open Report Studio</span>
        </button>
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center">
            <BarChart3 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Pinned Live Reports &amp; Audit Widgets ({items.length})
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any LR No. or Vehicle No. to inspect linked Fuel, Fastag &amp; Route Benchmarks{lastUpdated ? ` · Updated ${lastUpdated}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 no-print">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadPinned(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh Widgets</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 border border-transparent dark:border-slate-700 cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Manage Reports</span>
          </button>
        </div>
      </div>

      <div className="space-y-4">
        {items.map((item) => (
          <div
            key={item.report.id}
            className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 text-[10px] font-semibold">
                    <Pin className="w-2.5 h-2.5" />
                    <span>Live</span>
                  </span>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {item.report.name}
                  </h3>
                </div>
                {item.report.description && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {item.report.description}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1.5 no-print shrink-0">
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => openEditWithAi(item.report.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 cursor-pointer whitespace-nowrap shrink-0"
                    title="Edit this report with AI Report Generator"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Edit with AI</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpandedItem(item)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                  title="Expand full report view"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Expand</span>
                </button>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => handleUnpin(item.report.id)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    title="Unpin from Dashboard"
                  >
                    <PinOff className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="p-4">
              {item.error ? (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
                  {item.error}
                </div>
              ) : item.result ? (
                <ReportResultViewer
                  reportName={item.report.name}
                  companyName={erp?.activeCompany.name}
                  primaryModule={item.report.primaryModule}
                  config={item.report.config}
                  result={item.result}
                  compact
                  maxRows={item.report.dashboardConfig?.maxRows || 10}
                  defaultAlertsOnly={Boolean(item.report.dashboardConfig?.defaultAlertsOnly)}
                  onOpenBenchmarkMaster={openBenchmarkMaster}
                />
              ) : (
                <div className="py-6 text-center text-xs text-slate-400 dark:text-slate-500">
                  No data returned.
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Full-Screen Expanded Report Modal */}
      {expandedItem && expandedItem.result && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 dark:bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setExpandedItem(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {expandedItem.report.name}
                </div>
                {expandedItem.report.description && (
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {expandedItem.report.description}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => openEditWithAi(expandedItem.report.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Edit with AI</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpandedItem(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <ReportResultViewer
                reportName={expandedItem.report.name}
                companyName={erp?.activeCompany.name}
                primaryModule={expandedItem.report.primaryModule}
                config={expandedItem.report.config}
                result={expandedItem.result}
                defaultAlertsOnly={Boolean(expandedItem.report.dashboardConfig?.defaultAlertsOnly)}
                onOpenBenchmarkMaster={(fromSt, toSt) => {
                  setExpandedItem(null);
                  openBenchmarkMaster(fromSt, toSt);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
