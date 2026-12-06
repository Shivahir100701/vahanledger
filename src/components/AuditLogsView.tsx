import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Search, X } from 'lucide-react';
import { apiRequest, exportStructuredCsv } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface AuditRow {
  id: number;
  userEmail: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  changes?: Record<string, unknown>;
  createdAt: string;
}

export function AuditLogsView() {
  const { erp } = useAuth();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [inspectRow, setInspectRow] = useState<AuditRow | null>(null);

  const loadLogs = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiRequest<AuditRow[]>('/api/audit-logs');
      setRows(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadLogs();
  }, [erp?.activeCompany.id, loadLogs]);

  const modules = useMemo(() => {
    const set = new Set(rows.map((r) => r.entityType).filter(Boolean));
    return ['ALL', ...Array.from(set).sort()];
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (actionFilter !== 'ALL' && r.action !== actionFilter) return false;
      if (moduleFilter !== 'ALL' && r.entityType !== moduleFilter) return false;
      if (!q) return true;
      return (
        r.summary.toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q) ||
        r.entityType.toLowerCase().includes(q) ||
        (r.entityId || '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, actionFilter, moduleFilter]);

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Security &amp; Compliance Audit Trail
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Immutable PostgreSQL activity log for {erp?.activeCompany.name} — click any entry to inspect record reference and metadata
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            exportStructuredCsv('erp_audit_logs', filtered as any[], [
              { label: 'Timestamp', value: (r: AuditRow) => new Date(r.createdAt).toLocaleString('en-IN') },
              { label: 'User Email', value: (r: AuditRow) => r.userEmail },
              { label: 'Action', value: (r: AuditRow) => r.action },
              { label: 'Module', value: (r: AuditRow) => r.entityType },
              { label: 'Record Ref', value: (r: AuditRow) => r.entityId || '' },
              { label: 'Summary', value: (r: AuditRow) => r.summary },
            ])
          }
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Audit CSV</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-lg border border-slate-200">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user email, summary, or record..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200"
            />
          </div>
          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="px-2.5 py-2 text-xs rounded-md border border-slate-200 bg-white"
          >
            {modules.map((m) => (
              <option key={m} value={m}>
                {m === 'ALL' ? 'All Modules' : m}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {['ALL', 'CREATE', 'UPDATE', 'DELETE', 'ROLE_CHANGE', 'EXPORT', 'AI_QUERY'].map((act) => (
            <button
              key={act}
              type="button"
              onClick={() => setActionFilter(act)}
              className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                actionFilter === act ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {act}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-4">Timestamp</th>
              <th className="py-2.5 px-3">User</th>
              <th className="py-2.5 px-3">Action / Entity</th>
              <th className="py-2.5 px-4">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {loading ? (
              <tr>
                <td colSpan={4} className="py-8 text-center text-slate-400">
                  Loading audit logs...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-10 text-center text-slate-500">
                  No audit entries match this filter.
                </td>
              </tr>
            ) : (
              filtered.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setInspectRow(r)}
                  className="hover:bg-slate-50/80 cursor-pointer"
                >
                  <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                    {new Date(r.createdAt).toLocaleString('en-IN')}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">{r.userEmail}</td>
                  <td className="py-2.5 px-3 font-mono">
                    <span
                      className={
                        r.action === 'DELETE'
                          ? 'text-red-700 font-semibold'
                          : r.action === 'CREATE'
                          ? 'text-emerald-700 font-semibold'
                          : 'text-slate-800 font-semibold'
                      }
                    >
                      {r.action}
                    </span>
                    <span className="text-slate-400"> · {r.entityType}</span>
                  </td>
                  <td className="py-2.5 px-4 text-slate-800">{r.summary}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Audit Detail Inspector Modal */}
      {inspectRow && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setInspectRow(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-xl w-full max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 flex items-start justify-between border-b border-slate-200">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {inspectRow.entityType} · {inspectRow.action}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  {new Date(inspectRow.createdAt).toLocaleString('en-IN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRow(null)}
                className="p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Actor Email</div>
                  <div className="font-mono font-semibold text-slate-900 break-all">
                    {inspectRow.userEmail}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Record ID</div>
                  <div className="font-mono font-semibold text-slate-900">
                    {inspectRow.entityId || '-'}
                  </div>
                </div>
              </div>
              <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700">
                {inspectRow.summary}
              </div>
              {inspectRow.changes && Object.keys(inspectRow.changes).length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Recorded Change Diff
                  </div>
                  <pre className="text-[11px] font-mono bg-slate-950 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-60">
                    {JSON.stringify(inspectRow.changes, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
