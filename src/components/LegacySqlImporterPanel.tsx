import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileCode2,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { apiRequest, getApiCompanyId } from '../lib/api';
import { auth } from '../lib/firebase';

export type DuplicateMode = 'skip' | 'update';
export type ImportMode = 'merge' | 'clear_and_fresh';

interface DetectedTableInfo {
  tableName: string;
  mappedTo: string;
  rowCount: number;
  columns: string[];
}

interface ExistingCompanyCounts {
  totalRecords: number;
  lrs: number;
  dieselEntries: number;
  vehicleExpenses: number;
  freightBills: number;
  vouchers: number;
  purchaseBills: number;
  ownerStatements: number;
  driverSalarySettlements: number;
  vehicles: number;
  drivers: number;
  customers: number;
  suppliers: number;
  vehicleOwners: number;
  otherMasters: number;
}

interface ClearedSummary {
  totalCleared: number;
  lrs: number;
  dieselEntries: number;
  vehicleExpenses: number;
  freightBills: number;
  freightBillItems: number;
  vouchers: number;
  voucherLines: number;
  purchaseBills: number;
  ownerStatements: number;
  ownerStatementTrips: number;
  driverSalarySettlements: number;
  driverSalarySettlementLines: number;
  vehicleSalaryRates: number;
  freightRates: number;
  shortageToleranceRules: number;
  vehicles: number;
  vehicleOwners: number;
  drivers: number;
  driverVehicleAssignments: number;
  vehicleDocuments: number;
  customers: number;
  consignorsConsignees: number;
  suppliers: number;
  referenceMasters: number;
  customAccounts: number;
  systemAccountsReset: number;
  operationalDocuments: number;
}

interface LegacySqlPreviewResult {
  companyId: number;
  companyName: string;
  totalTables: number;
  totalRows: number;
  categories: Record<string, number>;
  detectedTables: DetectedTableInfo[];
  emptyTables: string[];
  unmappedTables: string[];
  warnings: string[];
  potentialDuplicates: Record<string, number>;
  existingCompanyCounts?: ExistingCompanyCounts;
  readyToImport: boolean;
}

interface CategoryCounts {
  found: number;
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
}

interface ImportFailureDetail {
  category: string;
  table: string;
  rowIndex: number;
  reference: string;
  reason: string;
}

interface LegacySqlImportReport {
  companyId: number;
  companyName: string;
  importMode?: ImportMode;
  duplicateMode: DuplicateMode;
  durationMs: number;
  rolledBack: boolean;
  clearedSummary?: ClearedSummary;
  categories: Record<string, CategoryCounts>;
  totals: {
    found: number;
    imported: number;
    updated: number;
    skipped: number;
    failed: number;
  };
  warnings: string[];
  failures: ImportFailureDetail[];
}

const CATEGORY_GROUPS: Array<{
  title: string;
  items: Array<{ key: string; label: string }>;
}> = [
  {
    title: 'Step 1 · Masters',
    items: [
      { key: 'stations', label: 'Stations' },
      { key: 'products', label: 'Products' },
      { key: 'terminals', label: 'Terminals' },
      { key: 'tanks', label: 'Tanks' },
      { key: 'vehicles', label: 'Vehicles' },
      { key: 'customers', label: 'Customers / Parties' },
      { key: 'parties', label: 'Consignors / Consignees' },
      { key: 'drivers', label: 'Drivers' },
      { key: 'vehicleOwners', label: 'Vehicle Owners' },
      { key: 'pumps', label: 'Pumps & Cards' },
      { key: 'banks', label: 'Banks' },
      { key: 'expenseAccounts', label: 'Expense & Cash Accounts' },
    ],
  },
  {
    title: 'Step 2 · Rates & Rules',
    items: [
      { key: 'freightRates', label: 'Billing Freight Rates' },
      { key: 'shortageRules', label: 'Shortage Tolerance Rules' },
      { key: 'vehicleSalaryRates', label: 'Vehicle Salary Rates' },
    ],
  },
  {
    title: 'Step 3 · Core Operations',
    items: [{ key: 'lrs', label: 'Loading / LR / Unloading' }],
  },
  {
    title: 'Step 4 · Trips, Fuel & Finance',
    items: [
      { key: 'dieselSlips', label: 'Diesel Issue Slips' },
      { key: 'paymentExpenses', label: 'Trip Advances / Bhatha / Repairs' },
      { key: 'accountingVouchers', label: 'Office / Workshop Vouchers' },
      { key: 'freightBills', label: 'Saved Freight Bills' },
      { key: 'freightBillItems', label: 'Bill / Detention / Fix Items' },
      { key: 'driverSalarySettlements', label: 'Driver Salary Settlements' },
      { key: 'ownerStatements', label: 'Vehicle Owner Statements' },
    ],
  },
];

const CATEGORY_LABEL_MAP = new Map<string, string>(
  CATEGORY_GROUPS.flatMap((g) => g.items.map((i) => [i.key, i.label]))
);

export function LegacySqlImporterPanel({
  companyId,
  companyName,
  onImported,
  onNavigate,
}: {
  companyId: number;
  companyName: string;
  onImported: () => Promise<void> | void;
  onNavigate?: (tab: string) => void;
}) {
  const [fileName, setFileName] = useState<string>('');
  const [fileSize, setFileSize] = useState<number>(0);
  const [sqlContent, setSqlContent] = useState<string>('');
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<LegacySqlPreviewResult | null>(null);
  const [showTableMap, setShowTableMap] = useState(false);

  const [importMode, setImportMode] = useState<ImportMode>('merge');
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>('skip');
  const [abortOnRowFailure, setAbortOnRowFailure] = useState(false);
  const [confirmClearAck, setConfirmClearAck] = useState(false);
  const [confirmClearText, setConfirmClearText] = useState('');

  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{
    step: number;
    totalSteps: number;
    stage: string;
    detail: string;
    percent: number;
  } | null>(null);
  const [report, setReport] = useState<LegacySqlImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const totalDupCandidates = useMemo(() => {
    if (!preview) return 0;
    return Object.values(preview.potentialDuplicates || {}).reduce((s, n) => s + Number(n || 0), 0);
  }, [preview]);

  const clearConfirmationValid =
    importMode !== 'clear_and_fresh' ||
    (confirmClearAck && confirmClearText.trim() === 'CLEAR');

  const handleSelectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setReport(null);
    setPreview(null);
    setConfirmClearAck(false);
    setConfirmClearText('');
    setFileName(file.name);
    setFileSize(file.size);

    if (file.size > 58 * 1024 * 1024) {
      setError('Selected .sql file exceeds 58 MB limit.');
      return;
    }

    try {
      setPreviewing(true);
      const text = await file.text();
      setSqlContent(text);
      const res = await apiRequest<LegacySqlPreviewResult>('/api/companies/legacy-sql-import/preview', {
        method: 'POST',
        body: { sqlContent: text, fileName: file.name },
        companyIdOverride: companyId,
      });
      setPreview(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to parse the selected .sql backup file.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleReset = () => {
    setFileName('');
    setFileSize(0);
    setSqlContent('');
    setPreview(null);
    setReport(null);
    setProgress(null);
    setError(null);
    setImportMode('merge');
    setDuplicateMode('skip');
    setConfirmClearAck(false);
    setConfirmClearText('');
  };

  const handleModeChange = (mode: ImportMode) => {
    setImportMode(mode);
    setError(null);
    if (mode !== 'clear_and_fresh') {
      setConfirmClearAck(false);
      setConfirmClearText('');
    }
  };

  const handleStartImport = async () => {
    if (!sqlContent || !preview?.readyToImport) return;
    if (importMode === 'clear_and_fresh' && !clearConfirmationValid) {
      setError('Please check the confirmation box and type CLEAR to proceed with Clear & Fresh Import.');
      return;
    }

    setError(null);
    setReport(null);
    setImporting(true);
    const totalSteps = importMode === 'clear_and_fresh' ? 5 : 4;
    setProgress({
      step: 1,
      totalSteps,
      stage: 'Validating SQL...',
      detail: `Validating backup structure and locking tenant scope for ${companyName}...`,
      percent: 5,
    });

    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Please sign in again before running import.');
      const token = await user.getIdToken();
      const targetCid = getApiCompanyId() ?? companyId;

      const response = await fetch('/api/companies/legacy-sql-import/execute', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson',
          'X-Company-Id': String(targetCid),
        },
        body: JSON.stringify({
          sqlContent,
          importMode,
          duplicateMode,
          abortOnRowFailure,
          streamProgress: true,
          confirmClearAck: importMode === 'clear_and_fresh' ? confirmClearAck : false,
          confirmClearText: importMode === 'clear_and_fresh' ? confirmClearText.trim() : '',
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        let msg = `Import failed (${response.status})`;
        try {
          const parsed = JSON.parse(errText);
          if (parsed?.error) msg = parsed.error;
        } catch {
          if (errText) msg = errText;
        }
        throw new Error(msg);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Streaming response unavailable.');
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let finalReport: LegacySqlImportReport | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const ev = JSON.parse(trimmed);
          if (ev.type === 'progress') {
            setProgress(ev);
          } else if (ev.type === 'complete') {
            finalReport = ev.report;
          } else if (ev.type === 'error') {
            throw new Error(ev.error || 'Import rolled back due to an error.');
          }
        }
      }

      if (buffer.trim()) {
        const ev = JSON.parse(buffer.trim());
        if (ev.type === 'complete') finalReport = ev.report;
        else if (ev.type === 'error') throw new Error(ev.error || 'Import failed.');
      }

      if (!finalReport) {
        throw new Error('Did not receive final import summary.');
      }

      setProgress({
        step: totalSteps,
        totalSteps,
        stage: 'Import Complete',
        detail: `Committed safely into ${companyName}. Refreshing Dashboard & registers...`,
        percent: 100,
      });
      setReport(finalReport);
      setConfirmClearAck(false);
      setConfirmClearText('');
      await onImported();
      window.dispatchEvent(new CustomEvent('vahanledger_approvals_changed'));
      window.dispatchEvent(
        new CustomEvent('vahanledger_workspace_imported', { detail: { companyId: targetCid } })
      );
    } catch (err: any) {
      setError(err?.message || 'Legacy SQL import failed and was safely rolled back.');
    } finally {
      setImporting(false);
    }
  };

  const clearedRowsBreakdown = useMemo(() => {
    const cs = report?.clearedSummary;
    if (!cs) return [];
    return [
      { label: 'LRs / Loading / Unloading', count: cs.lrs },
      { label: 'Diesel Entries', count: cs.dieselEntries },
      { label: 'Vehicle Expenses', count: cs.vehicleExpenses },
      { label: 'Saved Freight Bills', count: cs.freightBills },
      { label: 'Freight Bill Items', count: cs.freightBillItems },
      { label: 'Accounting Vouchers', count: cs.vouchers },
      { label: 'Purchase Bills', count: cs.purchaseBills },
      { label: 'Owner Statements', count: cs.ownerStatements },
      { label: 'Driver Salary Settlements', count: cs.driverSalarySettlements },
      { label: 'Freight & Salary Rates', count: cs.freightRates + cs.vehicleSalaryRates },
      { label: 'Shortage Tolerance Rules', count: cs.shortageToleranceRules },
      { label: 'Vehicles', count: cs.vehicles },
      { label: 'Vehicle Owners', count: cs.vehicleOwners },
      { label: 'Drivers & Assignments', count: cs.drivers + cs.driverVehicleAssignments },
      { label: 'Customers & Parties', count: cs.customers + cs.consignorsConsignees },
      { label: 'Suppliers & Pumps', count: cs.suppliers },
      { label: 'Stations / Products / Terminals / Tanks', count: cs.referenceMasters },
      { label: 'Custom Ledger Accounts', count: cs.customAccounts },
      { label: 'Operational Attachments', count: cs.operationalDocuments },
    ].filter((item) => item.count > 0);
  }, [report?.clearedSummary]);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-2.5">
          <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5">
            <FileCode2 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Legacy ERP SQL Backup Importer ({companyName})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Upload your legacy MySQL dump (<code className="font-mono">.sql</code>) to preview all tables, choose either incremental merge or a clean wipe-and-fresh import, and migrate 100% of Masters, Rates, LRs, Diesel Slips, Payments, Bills, Driver Salaries &amp; Owner Statements inside a single safe transaction.
            </p>
          </div>
        </div>
        {fileName && (
          <button
            type="button"
            onClick={handleReset}
            disabled={importing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer shrink-0 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reset / New File</span>
          </button>
        )}
      </div>

      {/* Tenant Safety Banner */}
      <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
        <Database className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
        <span>
          Strict Tenant Isolation Active: All actions apply exclusively to{' '}
          <strong className="text-slate-900 dark:text-slate-100">{companyName}</strong> (Company #{companyId}). Other companies, user logins, RBAC roles, Developer Tools &amp; Custom Reports are never affected.
        </span>
      </div>

      {/* Upload Drop/Select Row */}
      <div className="flex flex-wrap items-center gap-3">
        <label
          className="inline-flex items-center gap-2 px-4 py-2 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors whitespace-nowrap"
          style={{ backgroundColor: 'var(--vl-accent)' }}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>{fileName ? 'Choose Another .sql File' : 'Upload Legacy MySQL (.sql) Backup'}</span>
          <input
            type="file"
            accept=".sql,text/plain,application/sql"
            className="hidden"
            disabled={importing || previewing}
            onChange={(e) => void handleSelectFile(e)}
          />
        </label>
        {fileName && (
          <span className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            {fileName} ({(fileSize / 1024).toFixed(1)} KB)
          </span>
        )}
        {previewing && (
          <span className="inline-flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-400 font-medium">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Parsing SQL statements &amp; scanning links (Dry Run)...
          </span>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Import Notice</div>
            <div className="mt-0.5">{error}</div>
          </div>
        </div>
      )}

      {/* Dry-Run Preview Summary */}
      {preview && !report && (
        <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Dry-Run Preview Summary (No Data Written Yet)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Detected{' '}
                <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                  {preview.totalTables}
                </span>{' '}
                table(s) containing{' '}
                <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                  {preview.totalRows.toLocaleString()}
                </span>{' '}
                total rows.
                {totalDupCandidates > 0 && (
                  <span className="ml-1.5 text-amber-700 dark:text-amber-400 font-medium">
                    ({totalDupCandidates} matching existing records detected)
                  </span>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTableMap((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              <span>{showTableMap ? 'Hide' : 'Inspect'} Table Mapping ({preview.detectedTables.length})</span>
              {showTableMap ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Warnings */}
          {preview.warnings.length > 0 && (
            <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Pre-Import Review Warnings ({preview.warnings.length})</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                {preview.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Category Counts Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {CATEGORY_GROUPS.map((group) => (
              <div key={group.title} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  {group.title}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  {group.items.map((item) => {
                    const count = Number(preview.categories[item.key] || 0);
                    return (
                      <div key={item.key} className="flex items-center justify-between gap-2">
                        <span className={count > 0 ? 'text-slate-800 dark:text-slate-200 font-medium' : 'text-slate-400 dark:text-slate-600'}>
                          {item.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums text-xs ${
                            count > 0
                              ? 'text-blue-700 dark:text-blue-400 font-semibold'
                              : 'text-slate-400 dark:text-slate-600'
                          }`}
                        >
                          {count}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Detected Tables Breakdown */}
          {showTableMap && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                    <th className="py-2 px-3">SQL Table</th>
                    <th className="py-2 px-3">Mapped VahanLedger Module</th>
                    <th className="py-2 px-3 text-right">Rows</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {preview.detectedTables.map((t) => (
                    <tr key={t.tableName} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-3 font-mono font-medium text-slate-900 dark:text-slate-100">{t.tableName}</td>
                      <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{t.mappedTo}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                        {t.rowCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Import Mode Selection (Mode A vs Mode B) */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-4">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Select Import Mode for {companyName}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label
                className={`flex items-start gap-2.5 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                  importMode === 'merge'
                    ? 'bg-white dark:bg-slate-900 border-blue-600 dark:border-blue-500'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:bg-white dark:hover:bg-slate-900'
                }`}
              >
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'merge'}
                  onChange={() => handleModeChange('merge')}
                  className="mt-0.5 accent-blue-700"
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Mode A: Merge / Skip Duplicates
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    Keep existing records in {companyName} and merge new records from this backup without deleting any existing data.
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                  importMode === 'clear_and_fresh'
                    ? 'bg-white dark:bg-slate-900 border-red-600 dark:border-red-500'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:bg-white dark:hover:bg-slate-900'
                }`}
              >
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'clear_and_fresh'}
                  onChange={() => handleModeChange('clear_and_fresh')}
                  className="mt-0.5 accent-red-600"
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                    <span>Mode B: Clear All Existing Company Data &amp; Fresh Import</span>
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      · Recommended for clean migration
                    </span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    Wipe all test/dummy operational &amp; master data for {companyName} first, then import 100% of this SQL backup cleanly from scratch.
                  </div>
                </div>
              </label>
            </div>

            {/* Mode A Sub-Options */}
            {importMode === 'merge' && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Duplicate Handling (Matched by LR No, Bill No + FY, Vehicle No, Party Name, DL No, Voucher No)
                </div>
                <div className="flex flex-col sm:flex-row gap-3 text-xs">
                  <label
                    className={`flex-1 flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                      duplicateMode === 'skip'
                        ? 'bg-white dark:bg-slate-900 border-blue-600 dark:border-blue-500'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:bg-white dark:hover:bg-slate-900'
                    }`}
                  >
                    <input
                      type="radio"
                      name="dupMode"
                      checked={duplicateMode === 'skip'}
                      onChange={() => setDuplicateMode('skip')}
                      className="mt-0.5 accent-blue-700"
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">Skip Duplicates (Default)</div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                        Keep existing records untouched and only import missing historical records.
                      </div>
                    </div>
                  </label>

                  <label
                    className={`flex-1 flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                      duplicateMode === 'update'
                        ? 'bg-white dark:bg-slate-900 border-blue-600 dark:border-blue-500'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:bg-white dark:hover:bg-slate-900'
                    }`}
                  >
                    <input
                      type="radio"
                      name="dupMode"
                      checked={duplicateMode === 'update'}
                      onChange={() => setDuplicateMode('update')}
                      className="mt-0.5 accent-blue-700"
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">Update Existing</div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                        Refresh matching records in {companyName} with details from this SQL backup while preserving IDs &amp; links.
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {/* Mode B Safety Warning & Double Confirmation */}
            {importMode === 'clear_and_fresh' && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 p-4 space-y-3 text-xs">
                <div className="flex items-start gap-2.5 text-red-900 dark:text-red-200">
                  <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-1.5">
                    <div className="font-semibold text-red-900 dark:text-red-200">
                      Clean Migration Safety Check — Strictly Isolated to {companyName}
                    </div>
                    {preview.existingCompanyCounts && (
                      <p className="text-red-800 dark:text-red-300">
                        Currently stored in {companyName}:{' '}
                        <strong className="font-mono tabular-nums">
                          {preview.existingCompanyCounts.totalRecords.toLocaleString()}
                        </strong>{' '}
                        operational &amp; master records ({preview.existingCompanyCounts.lrs} LRs,{' '}
                        {preview.existingCompanyCounts.dieselEntries} Diesel entries,{' '}
                        {preview.existingCompanyCounts.vehicleExpenses} Expenses,{' '}
                        {preview.existingCompanyCounts.freightBills} Freight Bills,{' '}
                        {preview.existingCompanyCounts.vouchers} Vouchers,{' '}
                        {preview.existingCompanyCounts.vehicles} Vehicles,{' '}
                        {preview.existingCompanyCounts.drivers} Drivers,{' '}
                        {preview.existingCompanyCounts.customers} Customers).
                      </p>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="text-red-900 dark:text-red-200 space-y-1">
                        <div className="font-semibold">Will be wiped for {companyName} first:</div>
                        <ul className="list-disc pl-4 space-y-0.5 text-red-800 dark:text-red-300">
                          <li>All Loading, LR/Bilty &amp; Unloading entries</li>
                          <li>All Diesel entries, Vehicle Expenses &amp; attachments</li>
                          <li>All Freight Bills, Detention/Fix Bills, Vouchers &amp; Purchase Bills</li>
                          <li>All Owner Statements, Driver Salary Settlements &amp; Salary Rates</li>
                          <li>All Freight Billing Rates &amp; Shortage Tolerance Rules</li>
                          <li>Vehicles, Owners, Drivers, Customers, Suppliers/Pumps, Stations, Products, Terminals, Tanks &amp; custom ledgers (system accounts reset to ₹0)</li>
                        </ul>
                      </div>
                      <div className="text-emerald-900 dark:text-emerald-200 space-y-1">
                        <div className="font-semibold flex items-center gap-1">
                          <Lock className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                          <span>Strictly preserved (NEVER deleted):</span>
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-emerald-800 dark:text-emerald-300">
                          <li>All User login accounts &amp; RBAC role assignments</li>
                          <li>Company Profile, GSTIN, Branding &amp; Settings</li>
                          <li>Saved Developer Tools &amp; Form Configurations</li>
                          <li>Saved Custom Reports &amp; Route Benchmarks</li>
                          <li>All data belonging to any other company</li>
                          <li>SQL file is validated before clearing; errors roll back everything</li>
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border-t border-red-200 dark:border-red-900/70 pt-3 space-y-2.5">
                  <label className="flex items-start gap-2 text-red-900 dark:text-red-200 cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={confirmClearAck}
                      onChange={(e) => setConfirmClearAck(e.target.checked)}
                      className="h-4 w-4 mt-0.5 accent-red-600 shrink-0"
                    />
                    <span>
                      I confirm I want to permanently clear all existing operational and master data for{' '}
                      <strong>{companyName}</strong> and perform a fresh import from{' '}
                      <span className="font-mono">{fileName}</span>.
                    </span>
                  </label>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label htmlFor="confirm-clear-input" className="text-red-900 dark:text-red-200 font-semibold whitespace-nowrap">
                      Type <code className="font-mono bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded border border-red-300 dark:border-red-800">CLEAR</code> to enable:
                    </label>
                    <input
                      id="confirm-clear-input"
                      type="text"
                      value={confirmClearText}
                      onChange={(e) => setConfirmClearText(e.target.value)}
                      placeholder="Type CLEAR"
                      autoComplete="off"
                      className="w-full sm:w-44 px-3 py-1.5 text-xs font-mono uppercase bg-white dark:bg-slate-950 border border-red-300 dark:border-red-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={abortOnRowFailure}
                  onChange={(e) => setAbortOnRowFailure(e.target.checked)}
                  className="h-4 w-4 accent-blue-700"
                />
                <span>All-or-Nothing Strict Mode (roll back entire transaction if any single row fails)</span>
              </label>

              <button
                type="button"
                disabled={
                  !preview.readyToImport ||
                  importing ||
                  (importMode === 'clear_and_fresh' && !clearConfirmationValid)
                }
                onClick={() => void handleStartImport()}
                className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors whitespace-nowrap disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:cursor-not-allowed ${
                  importMode === 'clear_and_fresh'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {importing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : importMode === 'clear_and_fresh' ? (
                  <Trash2 className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>
                  {importMode === 'clear_and_fresh'
                    ? 'Clear Company Data & Fresh Import'
                    : 'Start Safe Merge Import'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Progress Bar */}
      {importing && progress && (
        <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-blue-900 dark:text-blue-200">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-blue-700 dark:text-blue-400" />
              <span>
                Step {progress.step}/{progress.totalSteps}: {progress.stage}
              </span>
            </span>
            <span className="font-mono tabular-nums">{progress.percent}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-blue-100 dark:bg-blue-950 overflow-hidden">
            <div
              className="h-full bg-blue-700 dark:bg-blue-500 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(5, progress.percent))}%` }}
            />
          </div>
          <div className="text-xs text-blue-800 dark:text-blue-300">{progress.detail}</div>
        </div>
      )}

      {/* Final Import Results Report */}
      {report && (
        <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                  {report.importMode === 'clear_and_fresh'
                    ? `Fresh SQL Migration Completed into ${report.companyName}`
                    : `Legacy SQL Import Completed into ${report.companyName}`}
                </div>
                <div className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                  {report.clearedSummary && (
                    <span>
                      Cleared <strong className="font-mono tabular-nums">{report.clearedSummary.totalCleared}</strong> old records ·{' '}
                    </span>
                  )}
                  Processed <span className="font-mono tabular-nums">{report.totals.found}</span> backup rows in{' '}
                  <span className="font-mono tabular-nums">{(report.durationMs / 1000).toFixed(2)}s</span> using{' '}
                  <strong>
                    {report.importMode === 'clear_and_fresh'
                      ? 'Clear All Existing Data & Fresh Import'
                      : report.duplicateMode === 'skip'
                      ? 'Merge · Skip Duplicates'
                      : 'Merge · Update Existing'}
                  </strong>
                  . Dashboard &amp; registers refreshed automatically.
                </div>
              </div>
            </div>
            {onNavigate && (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => onNavigate('lrs')}
                  className="px-2.5 py-1 text-xs font-semibold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer whitespace-nowrap"
                >
                  Open LR Register
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('diesel')}
                  className="px-2.5 py-1 text-xs font-semibold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer whitespace-nowrap"
                >
                  Open Diesel Register
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('accounting')}
                  className="px-2.5 py-1 text-xs font-semibold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer whitespace-nowrap"
                >
                  Open Bills &amp; Finance
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="px-2.5 py-1 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                >
                  View Dashboard
                </button>
              </div>
            )}
          </div>

          {/* Cleared Old Records Verification Block (Mode B) */}
          {report.clearedSummary && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Step 1 Verification · Old Records Cleared from {report.companyName}
                </div>
                <div className="text-xs font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                  Total Cleared: {report.clearedSummary.totalCleared.toLocaleString()} · System Accounts Reset to ₹0: {report.clearedSummary.systemAccountsReset}
                </div>
              </div>
              {clearedRowsBreakdown.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-1.5 text-xs pt-1 border-t border-slate-200 dark:border-slate-800">
                  {clearedRowsBreakdown.map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-400 truncate">{item.label}</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {item.count}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Workspace had 0 pre-existing operational or master records to clear.
                </div>
              )}
            </div>
          )}

          {/* Totals Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/30">
              <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Newly Imported</div>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-900 dark:text-emerald-200 mt-0.5">
                {report.totals.imported}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-800/70 bg-blue-50/50 dark:bg-blue-950/30">
              <div className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                {report.importMode === 'clear_and_fresh' ? 'System Updated' : 'Updated'}
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-blue-900 dark:text-blue-200 mt-0.5">
                {report.totals.updated}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">Skipped</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                {report.totals.skipped}
              </div>
            </div>
            <div
              className={`p-3 rounded-lg border ${
                report.totals.failed > 0
                  ? 'border-red-200 dark:border-red-800 bg-red-50/70 dark:bg-red-950/40'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60'
              }`}
            >
              <div
                className={`text-xs font-semibold ${
                  report.totals.failed > 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Failed
              </div>
              <div
                className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${
                  report.totals.failed > 0 ? 'text-red-900 dark:text-red-200' : 'text-slate-800 dark:text-slate-200'
                }`}
              >
                {report.totals.failed}
              </div>
            </div>
          </div>

          {/* Category Breakdown Table */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                  <th className="py-2 px-3">Module / Category</th>
                  <th className="py-2 px-3 text-right">Found</th>
                  <th className="py-2 px-3 text-right text-emerald-700 dark:text-emerald-400">Imported</th>
                  <th className="py-2 px-3 text-right text-blue-700 dark:text-blue-400">Updated</th>
                  <th className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">Skipped</th>
                  <th className="py-2 px-3 text-right text-red-700 dark:text-red-400">Failed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {Object.entries(report.categories)
                  .filter(([, c]) => c.found > 0)
                  .map(([key, c]) => (
                    <tr key={key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                        {CATEGORY_LABEL_MAP.get(key) || key}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{c.found}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {c.imported}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-400">
                        {c.updated}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">{c.skipped}</td>
                      <td
                        className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                          c.failed > 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-400 dark:text-slate-600'
                        }`}
                      >
                        {c.failed}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          {/* Row Failure Details */}
          {report.failures.length > 0 && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 overflow-hidden">
              <div className="px-3.5 py-2.5 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 flex items-center gap-2 text-xs font-semibold text-red-800 dark:text-red-200">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Row-Level Import Failure Reasons ({report.failures.length})</span>
              </div>
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                      <th className="py-2 px-3">Table</th>
                      <th className="py-2 px-3">Row #</th>
                      <th className="py-2 px-3">Reference</th>
                      <th className="py-2 px-3">Plain-English Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {report.failures.map((f, idx) => (
                      <tr key={idx} className="hover:bg-red-50/30 dark:hover:bg-red-950/20">
                        <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">{f.table}</td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">{f.rowIndex}</td>
                        <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">{f.reference}</td>
                        <td className="py-2 px-3 text-red-700 dark:text-red-400">{f.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
