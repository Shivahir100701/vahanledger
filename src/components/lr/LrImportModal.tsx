import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { apiDownloadBlob, apiRequest, formatINR } from '../../lib/api';
import {
  LrImportCommitResponse,
  LrImportPreviewResponse,
} from '../../shared/lr-register-types';

interface LrImportModalProps {
  onClose: () => void;
  onImported: () => Promise<void> | void;
}

export function LrImportModal({ onClose, onImported }: LrImportModalProps) {
  const [step, setStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [filterMode, setFilterMode] = useState<'all' | 'importable' | 'errors'>('all');
  const [loading, setLoading] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LrImportPreviewResponse | null>(null);
  const [commitResult, setCommitResult] = useState<LrImportCommitResponse | null>(null);

  const handleDownloadTemplate = async (format: 'xlsx' | 'csv') => {
    try {
      setDownloadingTpl(true);
      setError(null);
      await apiDownloadBlob(`/api/operations/lrs/import/template?format=${format}`, {
        method: 'GET',
        fallbackFilename: `VahanLedger_LR_Import_Template.${format}`,
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to download template');
    } finally {
      setDownloadingTpl(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
      setError('Please select a .xlsx (Excel) or .csv file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('File exceeds the 5 MB upload limit.');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });

      const resp = await apiRequest<LrImportPreviewResponse>('/api/operations/lrs/import/preview', {
        method: 'POST',
        body: { fileName: file.name, dataBase64 },
      });
      setPreview(resp);
      setStep('preview');
    } catch (err: any) {
      setError(err?.message || 'Could not parse spreadsheet');
    } finally {
      setLoading(false);
    }
  };

  const importableRows = useMemo(
    () =>
      (preview?.rows || []).filter(
        (r) => r.status !== 'error' && r.resolved.vehicleId && r.resolved.driverId && r.resolved.customerId
      ),
    [preview]
  );

  const visibleRows = useMemo(() => {
    const list = preview?.rows || [];
    if (filterMode === 'importable') return list.filter((r) => r.status !== 'error');
    if (filterMode === 'errors') return list.filter((r) => r.status === 'error');
    return list;
  }, [preview, filterMode]);

  const handleCommitImport = async () => {
    if (!preview || importableRows.length === 0) return;
    try {
      setLoading(true);
      setError(null);
      const rowsPayload = importableRows.map((r) => ({
        rowNumber: r.rowNumber,
        lrNumber: r.resolved.lrNumber,
        lrDate: r.resolved.lrDate,
        branchName: r.resolved.branchName,
        vehicleId: r.resolved.vehicleId!,
        driverId: r.resolved.driverId!,
        customerId: r.resolved.customerId!,
        consignorId: r.resolved.consignorId,
        consigneeId: r.resolved.consigneeId,
        productName: r.resolved.productName,
        loadingStation: r.resolved.loadingStation,
        destinationStation: r.resolved.destinationStation,
        grossWeight: r.resolved.grossWeight,
        tareWeight: r.resolved.tareWeight,
        netWeight: r.resolved.netWeight,
        freightRate: r.resolved.freightRate,
        gstRate: r.resolved.gstRate,
        billingStatus: r.resolved.billingStatus,
        podStatus: r.resolved.podStatus,
        vesselDetails: r.resolved.vesselDetails,
        freightOrderNumber: r.resolved.freightOrderNumber,
        tankNumber: r.resolved.tankNumber,
        billOfEntry: r.resolved.billOfEntry,
        poNumber: r.resolved.poNumber,
        remarks: r.resolved.remarks,
      }));

      const resp = await apiRequest<LrImportCommitResponse>('/api/operations/lrs/import/commit', {
        method: 'POST',
        body: {
          fileName: preview.fileName,
          rows: rowsPayload,
        },
      });
      setCommitResult(resp);
      setStep('done');
      await onImported();
    } catch (err: any) {
      setError(err?.message || 'Import commit failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => !loading && onClose()}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-5xl my-auto overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Import LRs from Excel (.xlsx) or CSV
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                1. Download Template &amp; Upload · 2. Review Master Matches &amp; Validation · 3. Transactional Commit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 max-h-[75vh] overflow-y-auto space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {step === 'upload' && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Step 1 — Download Sample Template
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Pre-filled with your company&apos;s sample Vehicle, Customer, and Party names so column matching succeeds cleanly.
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingTpl}
                    onClick={() => void handleDownloadTemplate('xlsx')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Sample .xlsx</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingTpl}
                    onClick={() => void handleDownloadTemplate('csv')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Sample .csv</span>
                  </button>
                </div>
              </div>

              <label className="block border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 rounded-xl p-8 text-center cursor-pointer transition-colors bg-white dark:bg-slate-950/40">
                <input
                  type="file"
                  accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(e) => void handleFileSelected(e)}
                  disabled={loading}
                  className="hidden"
                />
                {loading ? (
                  <div className="flex flex-col items-center gap-2 text-blue-700 dark:text-blue-400">
                    <Loader2 className="w-7 h-7 animate-spin" />
                    <span className="font-semibold">Parsing spreadsheet &amp; matching company masters...</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <Upload className="w-7 h-7 text-slate-400" />
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      Click to choose an Excel (.xlsx) or CSV (.csv) file
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Up to 500 LR rows · Max 5 MB · Automatic column mapping &amp; duplicate LR detection
                    </div>
                  </div>
                )}
              </label>
            </div>
          )}

          {step === 'preview' && preview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50">
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    File: <span className="font-mono">{preview.fileName}</span> · {preview.totalRows} rows detected
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      {preview.validCount} Valid
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      {preview.warningCount} With Warnings (Importable)
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-red-700 dark:text-red-400 font-semibold">
                      {preview.errorCount} Errors (Blocked)
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      filterMode === 'all' ? 'bg-slate-900 dark:bg-slate-700 text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    All ({preview.totalRows})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('importable')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      filterMode === 'importable' ? 'bg-emerald-700 text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Ready ({importableRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('errors')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      filterMode === 'errors' ? 'bg-red-700 text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Errors ({preview.errorCount})
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto max-h-[46vh]">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-50 dark:bg-slate-950/90 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 sticky top-0">
                    <tr>
                      <th className="py-2 px-2.5">Row</th>
                      <th className="py-2 px-2.5">Status</th>
                      <th className="py-2 px-2.5">LR No. &amp; Date</th>
                      <th className="py-2 px-2.5">Vehicle / Driver</th>
                      <th className="py-2 px-2.5">Billing Party &amp; Route</th>
                      <th className="py-2 px-2.5 text-right">Net Wt / Freight</th>
                      <th className="py-2 px-2.5">Validation Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {visibleRows.map((row) => (
                      <tr
                        key={row.rowNumber}
                        className={
                          row.status === 'error'
                            ? 'bg-red-50/50 dark:bg-red-950/25'
                            : row.status === 'warning'
                            ? 'bg-amber-50/45 dark:bg-amber-950/25'
                            : 'bg-emerald-50/40 dark:bg-emerald-950/20'
                        }
                      >
                        <td className="py-2 px-2.5 font-mono text-slate-500 dark:text-slate-400">#{row.rowNumber}</td>
                        <td className="py-2 px-2.5 font-semibold whitespace-nowrap">
                          {row.status === 'error' ? (
                            <span className="text-red-700 dark:text-red-400">Error</span>
                          ) : row.status === 'warning' ? (
                            <span className="text-amber-700 dark:text-amber-400">Warning</span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400">Valid</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 font-mono">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{row.resolved.lrNumber || '-'}</div>
                          <div className="text-slate-500 dark:text-slate-400">{row.resolved.lrDate || '-'}</div>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {row.resolved.vehicleNumber || '-'}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                            {row.resolved.driverName || '-'}
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[180px]">
                            {row.resolved.customerName || '-'}
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">
                            {row.resolved.loadingStation || '?'} → {row.resolved.destinationStation || '?'} · {row.resolved.productName || '?'}
                          </div>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          <div>{row.resolved.netWeight.toFixed(3)} MT</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {formatINR(row.resolved.totalFreight)}
                          </div>
                        </td>
                        <td className="py-2 px-2.5 max-w-[240px]">
                          {row.errors.map((e, i) => (
                            <div key={`e-${i}`} className="text-red-700 dark:text-red-400 font-medium">
                              • {e}
                            </div>
                          ))}
                          {row.warnings.map((w, i) => (
                            <div key={`w-${i}`} className="text-amber-700 dark:text-amber-400">
                              • {w}
                            </div>
                          ))}
                          {row.errors.length === 0 && row.warnings.length === 0 && (
                            <span className="text-emerald-700 dark:text-emerald-400">All masters matched</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {step === 'done' && commitResult && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/35 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-emerald-900 dark:text-emerald-200 text-sm">
                    Imported {commitResult.importedCount} LR{commitResult.importedCount === 1 ? '' : 's'} successfully
                  </div>
                  <div className="text-emerald-800 dark:text-emerald-300 mt-0.5">
                    {commitResult.skippedCount > 0
                      ? `${commitResult.skippedCount} duplicate or invalid row(s) were skipped.`
                      : 'All valid rows were committed in a single database transaction and logged in Audit Logs.'}
                  </div>
                  {commitResult.importedLrNumbers.length > 0 && (
                    <div className="mt-2 font-mono text-[11px] text-emerald-900 dark:text-emerald-200">
                      Imported LRs: {commitResult.importedLrNumbers.slice(0, 15).join(', ')}
                      {commitResult.importedLrNumbers.length > 15
                        ? ` +${commitResult.importedLrNumbers.length - 15} more`
                        : ''}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2">
          <div>
            {step === 'preview' && (
              <button
                type="button"
                onClick={() => {
                  setStep('upload');
                  setPreview(null);
                  setError(null);
                }}
                disabled={loading}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Upload Different File
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              {step === 'done' ? 'Done' : 'Cancel'}
            </button>
            {step === 'preview' && (
              <button
                type="button"
                onClick={() => void handleCommitImport()}
                disabled={loading || importableRows.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  Import {importableRows.length} Valid LR{importableRows.length === 1 ? '' : 's'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
