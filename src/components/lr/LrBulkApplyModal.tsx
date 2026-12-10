import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Layers,
  Loader2,
  Lock,
  ShieldAlert,
  X,
} from 'lucide-react';
import { apiRequest, formatINR } from '../../lib/api';
import {
  LrBulkApplyResponse,
  LrBulkApplyUpdates,
  LrRegisterRow,
} from '../../shared/lr-register-types';
import { SearchableSelect } from '../SearchableSelect';

interface SelectOption {
  value: string;
  label: string;
  subLabel?: string;
}

interface LrBulkApplyModalProps {
  selectedLrs: LrRegisterRow[];
  canOverrideBilled: boolean;
  consignorOptions: SelectOption[];
  consigneeOptions: SelectOption[];
  customerOptions: SelectOption[];
  vehicleOptions: SelectOption[];
  stationOptions: SelectOption[];
  productOptions: SelectOption[];
  onClose: () => void;
  onApplied: () => Promise<void> | void;
}

type FieldKey =
  | 'consignorId'
  | 'consigneeId'
  | 'customerId'
  | 'vehicleId'
  | 'loadingStation'
  | 'destinationStation'
  | 'productName'
  | 'lrDate'
  | 'branchName'
  | 'billingStatus'
  | 'podStatus'
  | 'freightRate';

export function LrBulkApplyModal({
  selectedLrs,
  canOverrideBilled,
  consignorOptions,
  consigneeOptions,
  customerOptions,
  vehicleOptions,
  stationOptions,
  productOptions,
  onClose,
  onApplied,
}: LrBulkApplyModalProps) {
  const [enabledFields, setEnabledFields] = useState<Set<FieldKey>>(new Set());
  const [values, setValues] = useState({
    consignorId: '',
    consigneeId: '',
    customerId: '',
    vehicleId: '',
    loadingStation: '',
    destinationStation: '',
    productName: '',
    lrDate: '',
    branchName: '',
    billingStatus: 'unbilled' as 'unbilled' | 'billed' | 'hold',
    podStatus: 'returned' as 'unreturned' | 'returned',
    podReturnedDate: new Date().toISOString().slice(0, 10),
    freightRate: '',
  });
  const [skipBlocked, setSkipBlocked] = useState(true);
  const [allowBilledOverride, setAllowBilledOverride] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LrBulkApplyResponse | null>(null);
  const [result, setResult] = useState<LrBulkApplyResponse | null>(null);

  const toggleField = (key: FieldKey) => {
    setPreview(null);
    setError(null);
    setEnabledFields((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const buildUpdatesPayload = (): { updates: LrBulkApplyUpdates; validationError?: string } => {
    const updates: LrBulkApplyUpdates = {};
    if (enabledFields.has('consignorId')) {
      updates.consignorId = values.consignorId ? Number(values.consignorId) : null;
    }
    if (enabledFields.has('consigneeId')) {
      updates.consigneeId = values.consigneeId ? Number(values.consigneeId) : null;
    }
    if (enabledFields.has('customerId')) {
      if (!values.customerId) return { updates, validationError: 'Select a Billing Customer.' };
      updates.customerId = Number(values.customerId);
    }
    if (enabledFields.has('vehicleId')) {
      if (!values.vehicleId) return { updates, validationError: 'Select a Vehicle.' };
      updates.vehicleId = Number(values.vehicleId);
    }
    if (enabledFields.has('loadingStation')) {
      if (!values.loadingStation.trim()) return { updates, validationError: 'Select or enter Loading Station.' };
      updates.loadingStation = values.loadingStation.trim();
    }
    if (enabledFields.has('destinationStation')) {
      if (!values.destinationStation.trim()) return { updates, validationError: 'Select or enter Destination Station.' };
      updates.destinationStation = values.destinationStation.trim();
    }
    if (enabledFields.has('productName')) {
      if (!values.productName.trim()) return { updates, validationError: 'Select or enter Product / Material.' };
      updates.productName = values.productName.trim();
    }
    if (enabledFields.has('lrDate')) {
      if (!values.lrDate) return { updates, validationError: 'Select a Loading Date.' };
      updates.lrDate = values.lrDate;
    }
    if (enabledFields.has('branchName')) {
      updates.branchName = values.branchName.trim() || null;
    }
    if (enabledFields.has('billingStatus')) {
      updates.billingStatus = values.billingStatus;
    }
    if (enabledFields.has('podStatus')) {
      updates.podStatus = values.podStatus;
      if (values.podStatus === 'returned' && values.podReturnedDate) {
        updates.podReturnedDate = values.podReturnedDate;
      }
    }
    if (enabledFields.has('freightRate')) {
      const rateNum = Number(values.freightRate);
      if (values.freightRate === '' || !Number.isFinite(rateNum) || rateNum < 0) {
        return { updates, validationError: 'Enter a valid non-negative Freight Rate.' };
      }
      updates.freightRate = rateNum;
    }
    if (Object.keys(updates).length === 0) {
      return { updates, validationError: 'Check at least one field to update.' };
    }
    return { updates };
  };

  const lockedSummary = useMemo(() => {
    const pendingApproval = selectedLrs.filter((r) => r.approvalStatus === 'pending').length;
    const billed = selectedLrs.filter((r) => r.billingStatus === 'billed' || r.billingStatus === 'paid').length;
    return { pendingApproval, billed };
  }, [selectedLrs]);

  const plannedFieldChanges = useMemo(() => {
    const findLabel = (opts: SelectOption[], val: string) =>
      opts.find((o) => o.value === val)?.label || val;
    const items: Array<{ label: string; value: string }> = [];
    if (enabledFields.has('consignorId')) {
      items.push({
        label: 'Consignor',
        value: values.consignorId ? findLabel(consignorOptions, values.consignorId) : 'Clear Consignor',
      });
    }
    if (enabledFields.has('consigneeId')) {
      items.push({
        label: 'Consignee',
        value: values.consigneeId ? findLabel(consigneeOptions, values.consigneeId) : 'Clear Consignee',
      });
    }
    if (enabledFields.has('customerId')) {
      items.push({ label: 'Billing Party', value: findLabel(customerOptions, values.customerId) });
    }
    if (enabledFields.has('vehicleId')) {
      items.push({ label: 'Vehicle', value: findLabel(vehicleOptions, values.vehicleId) });
    }
    if (enabledFields.has('loadingStation')) {
      items.push({ label: 'From Station', value: values.loadingStation.trim() });
    }
    if (enabledFields.has('destinationStation')) {
      items.push({ label: 'To Station', value: values.destinationStation.trim() });
    }
    if (enabledFields.has('productName')) {
      items.push({ label: 'Product / Material', value: values.productName.trim() });
    }
    if (enabledFields.has('lrDate')) {
      items.push({ label: 'Loading Date', value: values.lrDate });
    }
    if (enabledFields.has('branchName')) {
      items.push({ label: 'Branch', value: values.branchName.trim() || 'Clear Branch' });
    }
    if (enabledFields.has('billingStatus')) {
      items.push({
        label: 'Billing Status',
        value: values.billingStatus.charAt(0).toUpperCase() + values.billingStatus.slice(1),
      });
    }
    if (enabledFields.has('podStatus')) {
      items.push({
        label: 'POD Return Status',
        value:
          values.podStatus === 'returned'
            ? `Returned${values.podReturnedDate ? ` (${values.podReturnedDate})` : ''}`
            : 'Unreturned',
      });
    }
    if (enabledFields.has('freightRate') && values.freightRate !== '') {
      items.push({
        label: 'Freight Rate',
        value: `${formatINR(Number(values.freightRate))} / MT (recalculates Total Freight & GST)`,
      });
    }
    return items;
  }, [enabledFields, values, consignorOptions, consigneeOptions, customerOptions, vehicleOptions]);

  const handleRunPreview = async () => {
    const { updates, validationError } = buildUpdatesPayload();
    if (validationError) {
      setError(validationError);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const resp = await apiRequest<LrBulkApplyResponse>('/api/operations/lrs/bulk-apply', {
        method: 'POST',
        body: {
          lrIds: selectedLrs.map((r) => r.id),
          previewOnly: true,
          skipBlocked,
          allowBilledOverride,
          updates,
        },
      });
      setPreview(resp);
    } catch (err: any) {
      setError(err?.message || 'Failed to preview bulk update');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmApply = async () => {
    const { updates, validationError } = buildUpdatesPayload();
    if (validationError) {
      setError(validationError);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const resp = await apiRequest<LrBulkApplyResponse>('/api/operations/lrs/bulk-apply', {
        method: 'POST',
        body: {
          lrIds: selectedLrs.map((r) => r.id),
          previewOnly: false,
          skipBlocked,
          allowBilledOverride,
          updates,
        },
      });
      setResult(resp);
      await onApplied();
    } catch (err: any) {
      setError(err?.message || 'Bulk apply failed');
    } finally {
      setLoading(false);
    }
  };

  const fieldRow = (key: FieldKey, label: string, input: React.ReactNode, hint?: string) => {
    const checked = enabledFields.has(key);
    return (
      <div
        className={`p-3 rounded-lg border transition-colors ${
          checked
            ? 'border-blue-300 dark:border-blue-800 bg-blue-50/35 dark:bg-blue-950/30'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
        }`}
      >
        <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100">
          <input
            type="checkbox"
            checked={checked}
            onChange={() => toggleField(key)}
            className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600"
          />
          <span>{label}</span>
        </label>
        {checked && (
          <div className="mt-2 space-y-1">
            {input}
            {hint && <div className="text-[11px] text-slate-500 dark:text-slate-400">{hint}</div>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => !loading && onClose()}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-3xl my-auto overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Bulk Apply All — {selectedLrs.length} Selected LR{selectedLrs.length === 1 ? '' : 's'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Select fields to update across all chosen LRs. Freight, GST, and audit trail recalculate automatically on the server.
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
          {/* Result Summary View */}
          {result ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/35 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-emerald-900 dark:text-emerald-200 text-sm">
                    Bulk update committed — {result.updatedCount} LR{result.updatedCount === 1 ? '' : 's'} updated
                  </div>
                  <div className="text-emerald-800 dark:text-emerald-300 mt-0.5">
                    {result.blockedCount > 0
                      ? `${result.blockedCount} protected LR(s) were safely skipped.`
                      : 'All selected LRs were updated inside a single transaction and recorded in Audit Logs.'}
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-2 px-3">LR No.</th>
                      <th className="py-2 px-3">Outcome</th>
                      <th className="py-2 px-3 text-right">Freight Impact</th>
                      <th className="py-2 px-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {result.results.map((r) => (
                      <tr key={r.lrId}>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900 dark:text-slate-100">{r.lrNumber}</td>
                        <td className="py-2 px-3">
                          {r.status === 'updated' ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Updated</span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">Skipped (Locked)</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {r.beforeFreight !== undefined &&
                          r.afterFreight !== undefined &&
                          r.beforeFreight !== r.afterFreight
                            ? `${formatINR(r.beforeFreight)} → ${formatINR(r.afterFreight)}`
                            : '-'}
                        </td>
                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400">{r.reason || 'Applied cleanly'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <>
              {(lockedSummary.pendingApproval > 0 || lockedSummary.billed > 0) && (
                <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold">
                      Protected LRs detected in selection
                    </div>
                    <div className="text-[11px] text-amber-800 dark:text-amber-300">
                      {lockedSummary.billed > 0 && `${lockedSummary.billed} already Billed/Paid LR(s). `}
                      {lockedSummary.pendingApproval > 0 &&
                        `${lockedSummary.pendingApproval} LR(s) pending approval. `}
                      POD Return &amp; Branch updates are always permitted on billed LRs; financial/route edits require Finance permission or will be skipped.
                    </div>
                  </div>
                </div>
              )}

              {error && (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Fields Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {fieldRow(
                  'podStatus',
                  'POD / LR Return Status',
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={values.podStatus}
                      onChange={(e) => {
                        setPreview(null);
                        setValues((v) => ({ ...v, podStatus: e.target.value as any }));
                      }}
                      className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="returned">Returned (POD Received)</option>
                      <option value="unreturned">Unreturned (Pending)</option>
                    </select>
                    {values.podStatus === 'returned' && (
                      <input
                        type="date"
                        value={values.podReturnedDate}
                        onChange={(e) => {
                          setPreview(null);
                          setValues((v) => ({ ...v, podReturnedDate: e.target.value }));
                        }}
                        className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
                      />
                    )}
                  </div>
                )}

                {fieldRow(
                  'billingStatus',
                  'Billing Status',
                  <select
                    value={values.billingStatus}
                    onChange={(e) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, billingStatus: e.target.value as any }));
                    }}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="unbilled">Unbilled</option>
                    <option value="billed">Billed</option>
                    <option value="hold">Hold</option>
                  </select>
                )}

                {fieldRow(
                  'freightRate',
                  'Freight Rate (₹ / MT)',
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={values.freightRate}
                    onChange={(e) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, freightRate: e.target.value }));
                    }}
                    placeholder="e.g. 1450.00"
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />,
                  'Total Freight & GST will be recalculated automatically from each LR Net Weight.'
                )}

                {fieldRow(
                  'customerId',
                  'Billing / Payable Party (Customer)',
                  <SearchableSelect
                    value={values.customerId}
                    onChange={(val) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, customerId: val }));
                    }}
                    options={customerOptions}
                    placeholder="Search billing customer..."
                  />
                )}

                {fieldRow(
                  'consignorId',
                  'Consignor (Sender)',
                  <SearchableSelect
                    value={values.consignorId}
                    onChange={(val) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, consignorId: val }));
                    }}
                    options={consignorOptions}
                    placeholder="Search consignor..."
                  />
                )}

                {fieldRow(
                  'consigneeId',
                  'Consignee (Receiver)',
                  <SearchableSelect
                    value={values.consigneeId}
                    onChange={(val) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, consigneeId: val }));
                    }}
                    options={consigneeOptions}
                    placeholder="Search consignee..."
                  />
                )}

                {fieldRow(
                  'vehicleId',
                  'Vehicle Number',
                  <SearchableSelect
                    value={values.vehicleId}
                    onChange={(val) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, vehicleId: val }));
                    }}
                    options={vehicleOptions}
                    placeholder="Search vehicle..."
                  />,
                  'Driver auto-syncs if a date-matched assignment exists in Driver Master.'
                )}

                {fieldRow(
                  'productName',
                  'Product / Material',
                  <SearchableSelect
                    value={values.productName}
                    onChange={(val) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, productName: val }));
                    }}
                    options={productOptions}
                    placeholder="Select product..."
                    allowCustom
                  />
                )}

                {fieldRow(
                  'loadingStation',
                  'From Station (Loading)',
                  <SearchableSelect
                    value={values.loadingStation}
                    onChange={(val) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, loadingStation: val }));
                    }}
                    options={stationOptions}
                    placeholder="Select loading station..."
                    allowCustom
                  />
                )}

                {fieldRow(
                  'destinationStation',
                  'To Station (Destination)',
                  <SearchableSelect
                    value={values.destinationStation}
                    onChange={(val) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, destinationStation: val }));
                    }}
                    options={stationOptions}
                    placeholder="Select destination station..."
                    allowCustom
                  />
                )}

                {fieldRow(
                  'lrDate',
                  'Loading Date',
                  <input
                    type="date"
                    value={values.lrDate}
                    onChange={(e) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, lrDate: e.target.value }));
                    }}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  />,
                  'Financial Year updates automatically from the new Loading Date.'
                )}

                {fieldRow(
                  'branchName',
                  'Branch / Location',
                  <input
                    type="text"
                    value={values.branchName}
                    onChange={(e) => {
                      setPreview(null);
                      setValues((v) => ({ ...v, branchName: e.target.value }));
                    }}
                    placeholder="e.g. Gandhidham, Mundra..."
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                )}
              </div>

              {/* Protection Options */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipBlocked}
                    onChange={(e) => {
                      setPreview(null);
                      setSkipBlocked(e.target.checked);
                    }}
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-700"
                  />
                  <span>Skip locked / protected LRs and update eligible rows</span>
                </label>

                {canOverrideBilled && lockedSummary.billed > 0 && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-amber-800 dark:text-amber-300 font-medium">
                    <input
                      type="checkbox"
                      checked={allowBilledOverride}
                      onChange={(e) => {
                        setPreview(null);
                        setAllowBilledOverride(e.target.checked);
                      }}
                      className="rounded border-amber-400 text-amber-700"
                    />
                    <Lock className="w-3.5 h-3.5" />
                    <span>Allow Finance override on Billed LRs</span>
                  </label>
                )}
              </div>

              {/* Dry-run Preview Table */}
              {preview && (
                <div className="p-3.5 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/30 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Confirmation Summary: <span className="text-emerald-700 dark:text-emerald-400">{preview.eligibleCount} LR{preview.eligibleCount === 1 ? '' : 's'} will be updated</span>
                      {preview.blockedCount > 0 && (
                        <>
                          {' · '}
                          <span className="text-amber-700 dark:text-amber-400">{preview.blockedCount} blocked</span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Review changed fields and affected rows before confirming commit
                    </div>
                  </div>
                  {plannedFieldChanges.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-800 rounded-md p-2.5 text-[11px]">
                      {plannedFieldChanges.map((item) => (
                        <div key={item.label} className="flex items-baseline gap-1.5 min-w-0">
                          <span className="text-slate-500 dark:text-slate-400 shrink-0">{item.label}:</span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{item.value}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="max-h-44 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="bg-slate-50 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 sticky top-0">
                        <tr>
                          <th className="py-1.5 px-2.5">LR No.</th>
                          <th className="py-1.5 px-2.5">Status</th>
                          <th className="py-1.5 px-2.5 text-right">Freight Change</th>
                          <th className="py-1.5 px-2.5">Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {preview.results.map((r) => (
                          <tr key={r.lrId}>
                            <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">{r.lrNumber}</td>
                            <td className="py-1.5 px-2.5">
                              {r.status === 'eligible' ? (
                                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Will Update</span>
                              ) : (
                                <span className="text-amber-700 dark:text-amber-400 font-semibold">Blocked</span>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {r.beforeFreight !== undefined &&
                              r.afterFreight !== undefined &&
                              r.beforeFreight !== r.afterFreight
                                ? `${formatINR(r.beforeFreight)} → ${formatINR(r.afterFreight)}`
                                : '-'}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-500 dark:text-slate-400">{r.reason || 'Ready'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
            {enabledFields.size} field{enabledFields.size === 1 ? '' : 's'} selected
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              {result ? 'Close' : 'Cancel'}
            </button>
            {!result && (
              <>
                <button
                  type="button"
                  onClick={() => void handleRunPreview()}
                  disabled={loading || enabledFields.size === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {loading && !preview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Preview Changes</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmApply()}
                  disabled={loading || !preview || preview.eligibleCount === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {loading && preview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    Confirm &amp; Apply ({preview?.eligibleCount ?? 0} LRs)
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
