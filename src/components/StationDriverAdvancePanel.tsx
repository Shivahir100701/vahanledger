import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Trash2, Wallet, X } from 'lucide-react';
import { apiRequest, CsvColumnDef, exportStructuredCsv, formatINR, formatINRDecimals } from '../lib/api';
import { StationDriverAdvanceRow } from '../shared/erp-new-modules';
import { SearchableSelect } from './SearchableSelect';
import { SuggestFilterInput } from './SuggestFilterInput';
import { FormulaBreakdownCard } from './FormulaBreakdownCard';

interface StationDriverAdvancePanelProps {
  companyId: number | undefined;
  stationOptions: { value: string; label: string; subLabel?: string }[];
  vehicleTypeOptions: { value: string; label: string; subLabel?: string }[];
  canWrite: boolean;
  canDelete: boolean;
  onCountChange?: (count: number) => void;
}

const emptyForm = () => ({
  fromStation: '',
  toStation: '',
  routeName: '',
  vehicleType: '',
  expectedJourneyDays: '',
  advanceAmount: '',
  perDayRate: '',
  specialAdjustment: '0',
  effectiveFrom: new Date().toISOString().slice(0, 10),
  effectiveTo: '',
  remarks: '',
  status: 'active' as 'active' | 'inactive',
});

export function StationDriverAdvancePanel({
  companyId,
  stationOptions,
  vehicleTypeOptions,
  canWrite,
  canDelete,
  onCountChange,
}: StationDriverAdvancePanelProps) {
  const [rows, setRows] = useState<StationDriverAdvanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);

  const loadRows = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiRequest<StationDriverAdvanceRow[]>('/api/masters/station-advances');
      setRows(data);
      onCountChange?.(data.length);
    } catch (err: any) {
      setError(err?.message || 'Failed to load station-wise driver advance rules');
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    if (companyId) loadRows();
  }, [companyId, loadRows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      `${r.fromStation} ${r.toStation} ${r.routeName || ''} ${r.vehicleType || ''} ${r.remarks || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [rows, search]);

  const suggestions = useMemo(
    () =>
      rows.map((r) => ({
        value: r.toStation,
        label: `${r.fromStation} → ${r.toStation}`,
        subLabel: [
          r.vehicleType || 'All Vehicles',
          r.advanceAmount !== null && r.advanceAmount !== undefined
            ? formatINR(r.advanceAmount)
            : 'Rate blank',
        ].join(' · '),
      })),
    [rows]
  );

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm());
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fromStation.trim() || !form.toStation.trim()) {
      setError('From Station and To Station are required.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const payload = {
        fromStation: form.fromStation.trim(),
        toStation: form.toStation.trim(),
        routeName: form.routeName.trim() || null,
        vehicleType: form.vehicleType.trim() || null,
        expectedJourneyDays: form.expectedJourneyDays.trim()
          ? Number(form.expectedJourneyDays)
          : null,
        advanceAmount: form.advanceAmount.trim() !== '' ? Number(form.advanceAmount) : null,
        perDayRate: form.perDayRate.trim() !== '' ? Number(form.perDayRate) : null,
        specialAdjustment: Number(form.specialAdjustment || 0),
        effectiveFrom: form.effectiveFrom || null,
        effectiveTo: form.effectiveTo || null,
        remarks: form.remarks.trim() || null,
        status: form.status,
      };
      if (editingId) {
        await apiRequest(`/api/masters/station-advances/${editingId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest('/api/masters/station-advances', {
          method: 'POST',
          body: payload,
        });
      }
      resetForm();
      await loadRows();
    } catch (err: any) {
      setError(err?.message || 'Could not save station driver advance rule');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (r: StationDriverAdvanceRow) => {
    setEditingId(r.id);
    setForm({
      fromStation: r.fromStation,
      toStation: r.toStation,
      routeName: r.routeName || '',
      vehicleType: r.vehicleType || '',
      expectedJourneyDays: r.expectedJourneyDays ? String(r.expectedJourneyDays) : '',
      advanceAmount:
        r.advanceAmount !== null && r.advanceAmount !== undefined ? String(r.advanceAmount) : '',
      perDayRate: r.perDayRate !== null && r.perDayRate !== undefined ? String(r.perDayRate) : '',
      specialAdjustment: String(r.specialAdjustment ?? '0'),
      effectiveFrom: r.effectiveFrom || '',
      effectiveTo: r.effectiveTo || '',
      remarks: r.remarks || '',
      status: r.status === 'inactive' ? 'inactive' : 'active',
    });
    setError(null);
  };

  const handleDelete = async (id: number) => {
    try {
      setError(null);
      await apiRequest(`/api/masters/station-advances/${id}`, { method: 'DELETE' });
      if (editingId === id) resetForm();
      await loadRows();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
    }
  };

  const handleExportCsv = () => {
    const cols: CsvColumnDef<StationDriverAdvanceRow>[] = [
      { label: 'From Station', value: (r) => r.fromStation },
      { label: 'To Station', value: (r) => r.toStation },
      { label: 'Route Name', value: (r) => r.routeName || `${r.fromStation} → ${r.toStation}` },
      { label: 'Vehicle Type', value: (r) => r.vehicleType || 'All Vehicles' },
      { label: 'Expected Journey Days', value: (r) => r.expectedJourneyDays || '' },
      { label: 'Fixed Advance (₹)', value: (r) => r.advanceAmount ?? '' },
      { label: 'Per-Day Rate (₹)', value: (r) => r.perDayRate ?? '' },
      { label: 'Special Adjustment (₹)', value: (r) => r.specialAdjustment || '0' },
      { label: 'Effective From', value: (r) => r.effectiveFrom || '' },
      { label: 'Effective To', value: (r) => r.effectiveTo || '' },
      { label: 'Status', value: (r) => r.status },
      { label: 'Remarks', value: (r) => r.remarks || '' },
    ];
    exportStructuredCsv('station_driver_advance_master', filtered, cols);
  };

  const previewCalc = useMemo(() => {
    const fixedAdv = form.advanceAmount.trim() !== '' ? Number(form.advanceAmount) : null;
    const perDay = form.perDayRate.trim() !== '' ? Number(form.perDayRate) : null;
    const days = form.expectedJourneyDays.trim() !== '' ? Number(form.expectedJourneyDays) : null;
    const adj = Number(form.specialAdjustment || 0);
    const hasFixed = fixedAdv !== null && Number.isFinite(fixedAdv);
    const hasDayCalc = !hasFixed && perDay !== null && days !== null && Number.isFinite(perDay) && Number.isFinite(days);
    const base = hasFixed ? fixedAdv! : hasDayCalc ? perDay! * days! : null;
    const total = base !== null ? base + (Number.isFinite(adj) ? adj : 0) : null;
    return { fixedAdv, perDay, days, adj, hasFixed, hasDayCalc, base, total };
  }, [form.advanceAmount, form.perDayRate, form.expectedJourneyDays, form.specialAdjustment]);

  return (
    <div className="space-y-4">
      <div className="bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 rounded-lg px-4 py-3 flex items-start gap-3">
        <Wallet className="w-4 h-4 text-blue-700 dark:text-blue-400 mt-0.5 shrink-0" />
        <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            Station-Wise Driver Advance Master:
          </span>{' '}
          Configure approved cash/trip advance amounts per route &amp; vehicle type. Advance Amount stays{' '}
          <strong>blank by default</strong> until your company confirms the exact station rate—VahanLedger never
          invents default driver advance amounts.
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {canWrite && (
        <form
          onSubmit={handleSubmit}
          className={`bg-white dark:bg-slate-900 p-4 rounded-lg border space-y-4 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_label]:dark:text-slate-300 ${
            editingId
              ? 'border-blue-300 dark:border-blue-700 ring-2 ring-blue-100 dark:ring-blue-900/40'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {editingId ? `Edit Station Advance Rule #${editingId}` : 'Add Station-Wise Driver Advance Rule'}
            </div>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel Edit</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                From Station <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                required
                allowCustom
                options={stationOptions}
                value={form.fromStation}
                onChange={(val) => setForm((p) => ({ ...p, fromStation: val }))}
                placeholder="Type 2+ chars (e.g. Kandla)..."
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                To Station <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                required
                allowCustom
                options={stationOptions}
                value={form.toStation}
                onChange={(val) => setForm((p) => ({ ...p, toStation: val }))}
                placeholder="Type 2+ chars (e.g. Panipat)..."
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Vehicle Type <span className="text-slate-400 font-normal">(Optional — blank = all)</span>
              </label>
              <SearchableSelect
                allowCustom
                options={vehicleTypeOptions}
                value={form.vehicleType}
                onChange={(val) => setForm((p) => ({ ...p, vehicleType: val }))}
                placeholder="All vehicle types"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Route Display Name <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <input
                value={form.routeName}
                onChange={(e) => setForm((p) => ({ ...p, routeName: e.target.value }))}
                placeholder={
                  form.fromStation && form.toStation
                    ? `${form.fromStation} → ${form.toStation}`
                    : 'e.g. Kandla – Panipat Corridor'
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Expected Journey Days
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={form.expectedJourneyDays}
                onChange={(e) => setForm((p) => ({ ...p, expectedJourneyDays: e.target.value }))}
                placeholder="e.g. 6"
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Fixed Advance Amount (₹) <span className="text-slate-400 font-normal">(Blank until confirmed)</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.advanceAmount}
                onChange={(e) => setForm((p) => ({ ...p, advanceAmount: e.target.value }))}
                placeholder="Leave blank if rate pending"
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Per-Day Rate (₹/day) <span className="text-slate-400 font-normal">(Optional fallback)</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.perDayRate}
                onChange={(e) => setForm((p) => ({ ...p, perDayRate: e.target.value }))}
                placeholder="Used if fixed advance is blank"
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Special Adjustment (+/- ₹)
              </label>
              <input
                type="number"
                step="0.01"
                value={form.specialAdjustment}
                onChange={(e) => setForm((p) => ({ ...p, specialAdjustment: e.target.value }))}
                placeholder="0"
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Effective From</label>
                <input
                  type="date"
                  value={form.effectiveFrom}
                  onChange={(e) => setForm((p) => ({ ...p, effectiveFrom: e.target.value }))}
                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Effective To</label>
                <input
                  type="date"
                  value={form.effectiveTo}
                  onChange={(e) => setForm((p) => ({ ...p, effectiveTo: e.target.value }))}
                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>
          </div>

          <FormulaBreakdownCard
            title="Driver Trip Advance Formula Preview"
            formulaSummary={
              previewCalc.hasFixed
                ? 'Fixed Advance + Special Adjustment'
                : previewCalc.hasDayCalc
                ? '(Per-Day Rate × Journey Days) + Adjustment'
                : 'Rate Pending Confirmation'
            }
            steps={[
              {
                label: 'Base Advance',
                expression: previewCalc.hasFixed
                  ? 'Fixed route advance'
                  : previewCalc.hasDayCalc
                  ? `${formatINRDecimals(previewCalc.perDay!)} × ${previewCalc.days} days`
                  : 'Not yet entered',
                value: previewCalc.base !== null ? formatINRDecimals(previewCalc.base) : 'Pending',
              },
              {
                label: 'Special Route Adjustment',
                value: formatINRDecimals(previewCalc.adj),
              },
            ]}
            finalLabel="Suggested Trip Advance on LR Dispatch"
            finalValue={
              previewCalc.total !== null ? formatINRDecimals(previewCalc.total) : 'Blank (manual entry on LR)'
            }
          />

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Remarks</label>
                <input
                  value={form.remarks}
                  onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
                  placeholder="Optional route note (e.g. Border expenses / toll cash included)"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as 'active' | 'inactive' }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : editingId ? 'Update Rule' : 'Save Advance Rule'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Station-Wise Driver Advance Rules ({filtered.length})
          </div>
          <div className="flex items-center gap-2">
            <SuggestFilterInput
              value={search}
              onChange={setSearch}
              suggestions={suggestions}
              placeholder="Type 2+ chars to filter station or vehicle..."
              className="w-60"
            />
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-4">Route (From &rarr; To)</th>
                <th className="py-2.5 px-3">Vehicle Type</th>
                <th className="py-2.5 px-3 text-right">Journey Days</th>
                <th className="py-2.5 px-3 text-right">Advance (₹)</th>
                <th className="py-2.5 px-3 text-right">Per-Day / Adj.</th>
                <th className="py-2.5 px-3">Effective Dates</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    Loading station advance rules...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No station-wise driver advance rules added yet. Add routes above and leave Advance Amount blank until finalized.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr
                    key={r.id}
                    className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${
                      editingId === r.id ? 'bg-blue-50/60 dark:bg-blue-950/30' : ''
                    }`}
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {r.fromStation} <span className="text-slate-400 font-normal">&rarr;</span> {r.toStation}
                      </div>
                      {r.routeName && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{r.routeName}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                      {r.vehicleType || 'All Vehicles'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.expectedJourneyDays ? `${Number(r.expectedJourneyDays)} d` : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {r.advanceAmount !== null && r.advanceAmount !== undefined ? (
                        formatINR(r.advanceAmount)
                      ) : (
                        <span className="font-sans font-normal text-amber-700 dark:text-amber-400">Pending</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      <div>{r.perDayRate ? `${formatINR(r.perDayRate)}/d` : '-'}</div>
                      {Number(r.specialAdjustment || 0) !== 0 && (
                        <div className="text-[11px]">Adj: {formatINR(r.specialAdjustment)}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {r.effectiveFrom || '-'} {r.effectiveTo ? `→ ${r.effectiveTo}` : ''}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={
                          r.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-slate-400 dark:text-slate-500'
                        }
                      >
                        {r.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => startEdit(r)}
                          className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                          title="Edit station advance rule"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDelete(r.id)}
                          className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                          title="Delete station advance rule"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
