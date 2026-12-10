import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Scale, Trash2, X } from 'lucide-react';
import { apiRequest, CsvColumnDef, exportStructuredCsv, formatINR, formatINRDecimals } from '../lib/api';
import { evaluateShortageAgainstRule, ShortageToleranceRuleRow } from '../shared/erp-new-modules';
import { CustomerRow } from './CustomersMasterView';
import { SearchableSelect } from './SearchableSelect';
import { SuggestFilterInput } from './SuggestFilterInput';
import { FormulaBreakdownCard } from './FormulaBreakdownCard';

interface ShortageTolerancePanelProps {
  companyId: number | undefined;
  customers: CustomerRow[];
  stationOptions: { value: string; label: string; subLabel?: string }[];
  productOptions: { value: string; label: string; subLabel?: string }[];
  canWrite: boolean;
  canDelete: boolean;
  onCountChange?: (count: number) => void;
}

const DEDUCTION_CONDITION_LABELS: Record<string, string> = {
  excess_over_allowed: 'Deduct Excess Above Allowed',
  full_if_exceeded: 'Deduct Full Shortage If Limit Exceeded',
  no_deduction: 'No Deduction (Track Only)',
};

const RATE_UNIT_LABELS: Record<string, string> = {
  per_mt: '₹ / MT',
  per_kg: '₹ / KG',
  material_value: 'Material Value (₹ / MT)',
};

const emptyRuleForm = () => ({
  partyCustomerId: '',
  fromStation: '',
  toStation: '',
  productName: '',
  effectiveFrom: new Date().toISOString().slice(0, 10),
  effectiveTo: '',
  toleranceType: 'quantity' as 'quantity' | 'percentage',
  deductionCondition: 'excess_over_allowed' as 'excess_over_allowed' | 'full_if_exceeded' | 'no_deduction',
  rateUnit: 'per_mt' as 'per_mt' | 'per_kg' | 'material_value',
  calculationMethod: '',
  requiresApproval: false,
  agreementRemarks: '',
  partyMaxAllowed: '0',
  partyShortageRate: '0',
  partyRemarks: '',
  transporterMaxAllowed: '0',
  transporterShortageRate: '0',
  transporterRemarks: '',
  driverMaxAllowed: '0',
  driverShortageRate: '0',
  driverRemarks: '',
  status: 'active' as 'active' | 'inactive',
});

export function ShortageTolerancePanel({
  companyId,
  customers,
  stationOptions,
  productOptions,
  canWrite,
  canDelete,
  onCountChange,
}: ShortageTolerancePanelProps) {
  const [rules, setRules] = useState<ShortageToleranceRuleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyRuleForm);
  const [sampleLoadedMt, setSampleLoadedMt] = useState('25.000');
  const [sampleShortageMt, setSampleShortageMt] = useState('0.150');

  const loadRules = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiRequest<ShortageToleranceRuleRow[]>('/api/masters/shortage-rules');
      setRules(data);
      onCountChange?.(data.length);
    } catch (err: any) {
      setError(err?.message || 'Failed to load shortage tolerance rules');
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    if (companyId) loadRules();
  }, [companyId, loadRules]);

  const customerOptions = useMemo(
    () => [
      { value: '', label: 'All Parties (Default Rule)', subLabel: 'Applies when no party-specific rule matches' },
      ...customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: c.gstin || c.companyName || undefined,
      })),
    ],
    [customers]
  );

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter((r) =>
      `${r.partyName || 'All Parties'} ${r.fromStation} ${r.toStation} ${r.productName} ${r.toleranceType} ${r.partyRemarks || ''} ${r.transporterRemarks || ''} ${r.driverRemarks || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [rules, search]);

  const ruleSuggestions = useMemo(
    () =>
      rules.map((r) => ({
        value: r.partyName || r.productName,
        label: `${r.partyName || 'All Parties'} · ${r.productName}`,
        subLabel: `${r.fromStation} → ${r.toStation}`,
      })),
    [rules]
  );

  const liveEval = useMemo(() => {
    const draftRule: ShortageToleranceRuleRow = {
      id: 0,
      companyId: companyId || 0,
      partyCustomerId: form.partyCustomerId ? Number(form.partyCustomerId) : null,
      partyName: null,
      fromStation: form.fromStation,
      toStation: form.toStation,
      productName: form.productName,
      effectiveFrom: form.effectiveFrom,
      effectiveTo: form.effectiveTo || null,
      toleranceType: form.toleranceType,
      deductionCondition: form.deductionCondition,
      rateUnit: form.rateUnit,
      calculationMethod: form.calculationMethod || null,
      requiresApproval: form.requiresApproval,
      agreementRemarks: form.agreementRemarks || null,
      partyMaxAllowed: form.partyMaxAllowed || '0',
      partyShortageRate: form.partyShortageRate || '0',
      partyRemarks: form.partyRemarks || null,
      transporterMaxAllowed: form.transporterMaxAllowed || '0',
      transporterShortageRate: form.transporterShortageRate || '0',
      transporterRemarks: form.transporterRemarks || null,
      driverMaxAllowed: form.driverMaxAllowed || '0',
      driverShortageRate: form.driverShortageRate || '0',
      driverRemarks: form.driverRemarks || null,
      status: form.status,
    };
    return evaluateShortageAgainstRule(
      draftRule,
      Number(sampleLoadedMt) || 0,
      Number(sampleShortageMt) || 0
    );
  }, [companyId, form, sampleLoadedMt, sampleShortageMt]);

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyRuleForm());
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fromStation.trim() || !form.toStation.trim() || !form.productName.trim()) {
      setError('From Station, To Station, and Product are required.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const payload = {
        partyCustomerId: form.partyCustomerId ? Number(form.partyCustomerId) : null,
        fromStation: form.fromStation.trim(),
        toStation: form.toStation.trim(),
        productName: form.productName.trim(),
        effectiveFrom: form.effectiveFrom,
        effectiveTo: form.effectiveTo || null,
        toleranceType: form.toleranceType,
        deductionCondition: form.deductionCondition,
        rateUnit: form.rateUnit,
        calculationMethod: form.calculationMethod.trim() || null,
        requiresApproval: form.requiresApproval,
        agreementRemarks: form.agreementRemarks.trim() || null,
        partyMaxAllowed: Number(form.partyMaxAllowed || 0),
        partyShortageRate: Number(form.partyShortageRate || 0),
        partyRemarks: form.partyRemarks.trim() || null,
        transporterMaxAllowed: Number(form.transporterMaxAllowed || 0),
        transporterShortageRate: Number(form.transporterShortageRate || 0),
        transporterRemarks: form.transporterRemarks.trim() || null,
        driverMaxAllowed: Number(form.driverMaxAllowed || 0),
        driverShortageRate: Number(form.driverShortageRate || 0),
        driverRemarks: form.driverRemarks.trim() || null,
        status: form.status,
      };
      if (editingId) {
        await apiRequest(`/api/masters/shortage-rules/${editingId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest('/api/masters/shortage-rules', {
          method: 'POST',
          body: payload,
        });
      }
      resetForm();
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to save shortage tolerance rule');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (row: ShortageToleranceRuleRow) => {
    setEditingId(row.id);
    setForm({
      partyCustomerId: row.partyCustomerId ? String(row.partyCustomerId) : '',
      fromStation: row.fromStation,
      toStation: row.toStation,
      productName: row.productName,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo || '',
      toleranceType: row.toleranceType,
      deductionCondition:
        row.deductionCondition === 'full_if_exceeded' || row.deductionCondition === 'no_deduction'
          ? row.deductionCondition
          : 'excess_over_allowed',
      rateUnit:
        row.rateUnit === 'per_kg' || row.rateUnit === 'material_value'
          ? row.rateUnit
          : 'per_mt',
      calculationMethod: row.calculationMethod || '',
      requiresApproval: Boolean(row.requiresApproval),
      agreementRemarks: row.agreementRemarks || '',
      partyMaxAllowed: String(row.partyMaxAllowed ?? '0'),
      partyShortageRate: String(row.partyShortageRate ?? '0'),
      partyRemarks: row.partyRemarks || '',
      transporterMaxAllowed: String(row.transporterMaxAllowed ?? '0'),
      transporterShortageRate: String(row.transporterShortageRate ?? '0'),
      transporterRemarks: row.transporterRemarks || '',
      driverMaxAllowed: String(row.driverMaxAllowed ?? '0'),
      driverShortageRate: String(row.driverShortageRate ?? '0'),
      driverRemarks: row.driverRemarks || '',
      status: row.status === 'inactive' ? 'inactive' : 'active',
    });
    setError(null);
  };

  const handleDelete = async (id: number) => {
    try {
      setError(null);
      await apiRequest(`/api/masters/shortage-rules/${id}`, { method: 'DELETE' });
      if (editingId === id) resetForm();
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete shortage rule');
    }
  };

  const handleExportCsv = () => {
    const cols: CsvColumnDef<ShortageToleranceRuleRow>[] = [
      { label: 'Party / Customer', value: (r) => r.partyName || 'All Parties' },
      { label: 'From Station', value: (r) => r.fromStation },
      { label: 'To Station', value: (r) => r.toStation },
      { label: 'Product', value: (r) => r.productName },
      { label: 'Effective From (WEF)', value: (r) => r.effectiveFrom },
      { label: 'Effective To', value: (r) => r.effectiveTo || '' },
      { label: 'Tolerance Type', value: (r) => (r.toleranceType === 'percentage' ? 'Percentage (%)' : 'Quantity (MT)') },
      { label: 'Deduction Condition', value: (r) => DEDUCTION_CONDITION_LABELS[r.deductionCondition || 'excess_over_allowed'] || r.deductionCondition || '' },
      { label: 'Rate Unit', value: (r) => RATE_UNIT_LABELS[r.rateUnit || 'per_mt'] || r.rateUnit || '' },
      { label: 'Requires Approval', value: (r) => (r.requiresApproval ? 'Yes' : 'No') },
      { label: 'Party Max Allowed', value: (r) => r.partyMaxAllowed },
      { label: 'Party Rate', value: (r) => r.partyShortageRate },
      { label: 'Transporter Max Allowed', value: (r) => r.transporterMaxAllowed },
      { label: 'Transporter Rate', value: (r) => r.transporterShortageRate },
      { label: 'Driver Max Allowed', value: (r) => r.driverMaxAllowed },
      { label: 'Driver Rate', value: (r) => r.driverShortageRate },
      { label: 'Agreement Remarks', value: (r) => r.agreementRemarks || '' },
      { label: 'Status', value: (r) => r.status },
    ];
    exportStructuredCsv('shortage_tolerance_master', filteredRules, cols);
  };

  const unitLabel = form.toleranceType === 'percentage' ? '%' : 'MT';
  const rateUnitLabel = RATE_UNIT_LABELS[form.rateUnit] || '₹ / MT';

  return (
    <div className="space-y-4">
      <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 rounded-lg px-4 py-3 flex items-start gap-3">
        <Scale className="w-4 h-4 text-amber-700 dark:text-amber-400 mt-0.5 shrink-0" />
        <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <span className="font-semibold text-slate-900 dark:text-slate-100">Shortage Tolerance &amp; Rate Master:</span>{' '}
          Define allowable transit shortage thresholds (Quantity in MT or Percentage of Loaded Net Weight) and excess recovery rates
          separately for <strong>Party</strong>, <strong>Transporter</strong>, and <strong>Driver</strong>. Matching active rules are
          applied automatically during Unloading / Shortage entry.
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">{error}</div>
      )}

      {canWrite && (
        <form
          onSubmit={handleSubmit}
          className={`bg-white dark:bg-slate-900 p-4 rounded-lg border space-y-4 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 ${
            editingId ? 'border-blue-300 dark:border-blue-700 ring-2 ring-blue-100 dark:ring-blue-900/40' : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {editingId ? `Edit Shortage Tolerance Rule #${editingId}` : 'Add Shortage Tolerance Rule'}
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

          {/* Rule Scope */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 [&_label]:dark:text-slate-300">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Party / Customer <span className="text-slate-400 dark:text-slate-500 font-normal">(Optional)</span>
              </label>
              <SearchableSelect
                options={customerOptions}
                value={form.partyCustomerId}
                onChange={(val) => setForm((prev) => ({ ...prev, partyCustomerId: val }))}
                placeholder="All Parties (Default Rule)"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                From Station <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                required
                allowCustom
                options={stationOptions}
                value={form.fromStation}
                onChange={(val) => setForm((prev) => ({ ...prev, fromStation: val }))}
                placeholder="Select or type origin..."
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
                onChange={(val) => setForm((prev) => ({ ...prev, toStation: val }))}
                placeholder="Select or type destination..."
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Product <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                required
                allowCustom
                options={productOptions}
                value={form.productName}
                onChange={(val) => setForm((prev) => ({ ...prev, productName: val }))}
                placeholder="Select or type product..."
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Effective From <span className="text-red-500">*</span>
                </label>
                <input
                  required
                  type="date"
                  value={form.effectiveFrom}
                  onChange={(e) => setForm((prev) => ({ ...prev, effectiveFrom: e.target.value }))}
                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Effective To <span className="text-slate-400 font-normal">(Opt.)</span>
                </label>
                <input
                  type="date"
                  value={form.effectiveTo}
                  onChange={(e) => setForm((prev) => ({ ...prev, effectiveTo: e.target.value }))}
                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Tolerance Type <span className="text-red-500">*</span>
                </label>
                <select
                  value={form.toleranceType}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      toleranceType: e.target.value as 'quantity' | 'percentage',
                    }))
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="quantity">Quantity (MT)</option>
                  <option value="percentage">Percentage (%)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      status: e.target.value as 'active' | 'inactive',
                    }))
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Deduction Condition <span className="text-red-500">*</span>
              </label>
              <select
                value={form.deductionCondition}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    deductionCondition: e.target.value as any,
                  }))
                }
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="excess_over_allowed">Deduct Only Excess Above Allowed Limit</option>
                <option value="full_if_exceeded">Deduct Full Shortage If Limit Exceeded</option>
                <option value="no_deduction">No Deduction (Record Variance Only)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Shortage Rate Unit
              </label>
              <select
                value={form.rateUnit}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    rateUnit: e.target.value as any,
                  }))
                }
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="per_mt">Per MT (₹ / MT)</option>
                <option value="per_kg">Per KG (₹ / KG — ×1000 per MT)</option>
                <option value="material_value">Material Value (₹ / MT)</option>
              </select>
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.requiresApproval}
                  onChange={(e) => setForm((prev) => ({ ...prev, requiresApproval: e.target.checked }))}
                  className="h-4 w-4 accent-blue-700 cursor-pointer"
                />
                <span>Require Approval Before Deduction Posting</span>
              </label>
            </div>
          </div>

          {/* 3-Tier Tolerance Cards: Party / Transporter / Driver */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 [&_label]:dark:text-slate-300">
            {/* Party */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3 space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-800 dark:text-blue-400">
                Party / Customer Terms
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Max Allowed ({unitLabel})
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    value={form.partyMaxAllowed}
                    onChange={(e) => setForm((prev) => ({ ...prev, partyMaxAllowed: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Rate (₹ / MT)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.partyShortageRate}
                    onChange={(e) => setForm((prev) => ({ ...prev, partyShortageRate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Party Remarks</label>
                <input
                  value={form.partyRemarks}
                  onChange={(e) => setForm((prev) => ({ ...prev, partyRemarks: e.target.value }))}
                  placeholder="Contract clause or billing note..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            {/* Transporter */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3 space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                Transporter / Owner Terms
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Max Allowed ({unitLabel})
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    value={form.transporterMaxAllowed}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, transporterMaxAllowed: e.target.value }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Rate (₹ / MT)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.transporterShortageRate}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, transporterShortageRate: e.target.value }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Transporter Remarks</label>
                <input
                  value={form.transporterRemarks}
                  onChange={(e) => setForm((prev) => ({ ...prev, transporterRemarks: e.target.value }))}
                  placeholder="Owner settlement deduction note..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            {/* Driver */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3 space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-400">
                Driver Terms ({rateUnitLabel})
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Max Allowed ({unitLabel})
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    value={form.driverMaxAllowed}
                    onChange={(e) => setForm((prev) => ({ ...prev, driverMaxAllowed: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Rate ({rateUnitLabel})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.driverShortageRate}
                    onChange={(e) => setForm((prev) => ({ ...prev, driverShortageRate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Driver Remarks</label>
                <input
                  value={form.driverRemarks}
                  onChange={(e) => setForm((prev) => ({ ...prev, driverRemarks: e.target.value }))}
                  placeholder="Driver recovery policy note..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 [&_label]:dark:text-slate-300">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Agreement / Contract Remarks
              </label>
              <input
                value={form.agreementRemarks}
                onChange={(e) => setForm((prev) => ({ ...prev, agreementRemarks: e.target.value }))}
                placeholder="e.g. Clause 4.2 — 0.25% evaporation allowed, full deduction if above"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Test Loaded Wt (MT)
                </label>
                <input
                  type="number"
                  step="0.001"
                  value={sampleLoadedMt}
                  onChange={(e) => setSampleLoadedMt(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Test Shortage (MT)
                </label>
                <input
                  type="number"
                  step="0.001"
                  value={sampleShortageMt}
                  onChange={(e) => setSampleShortageMt(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>
          </div>

          <FormulaBreakdownCard
            title="Live Shortage Policy Simulation"
            formulaSummary={DEDUCTION_CONDITION_LABELS[form.deductionCondition]}
            steps={[
              {
                label: 'Party Allowed vs Chargeable',
                expression: `Allowed ${liveEval.party.allowedQtyMt.toFixed(3)} MT · Chargeable ${liveEval.party.chargeableQtyMt.toFixed(3)} MT @ ${formatINR(form.partyShortageRate)} (${rateUnitLabel})`,
                value: formatINRDecimals(liveEval.party.amount),
              },
              {
                label: 'Transporter Allowed vs Chargeable',
                expression: `Allowed ${liveEval.transporter.allowedQtyMt.toFixed(3)} MT · Chargeable ${liveEval.transporter.chargeableQtyMt.toFixed(3)} MT @ ${formatINR(form.transporterShortageRate)} (${rateUnitLabel})`,
                value: formatINRDecimals(liveEval.transporter.amount),
              },
              {
                label: 'Driver Allowed vs Chargeable',
                expression: `Allowed ${liveEval.driver.allowedQtyMt.toFixed(3)} MT · Chargeable ${liveEval.driver.chargeableQtyMt.toFixed(3)} MT @ ${formatINR(form.driverShortageRate)} (${rateUnitLabel})`,
                value: formatINRDecimals(liveEval.driver.amount),
                highlight: true,
              },
            ]}
            finalLabel="Simulated Party Deduction"
            finalValue={formatINRDecimals(liveEval.party.amount)}
          />

          <div className="flex justify-end gap-2">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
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
              <span>{saving ? 'Saving...' : editingId ? 'Update Rule' : 'Save Shortage Rule'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Rules Register Table */}
      <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Shortage Tolerance Rules ({filteredRules.length})
          </div>
          <div className="flex items-center gap-2">
            <SuggestFilterInput
              value={search}
              onChange={setSearch}
              suggestions={ruleSuggestions}
              placeholder="Type 2+ chars to search party, route, product..."
              className="w-60"
            />
            <button
              type="button"
              disabled={filteredRules.length === 0}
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
                <th className="py-2.5 px-4">Party / Route / Product</th>
                <th className="py-2.5 px-3">WEF &amp; Basis</th>
                <th className="py-2.5 px-3">Party Limit &amp; Rate</th>
                <th className="py-2.5 px-3">Transporter Limit &amp; Rate</th>
                <th className="py-2.5 px-3">Driver Limit &amp; Rate</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400 dark:text-slate-500">
                    Loading shortage tolerance rules...
                  </td>
                </tr>
              ) : filteredRules.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No shortage tolerance rules configured yet. Add your first rule above to track excess transit shortage automatically.
                  </td>
                </tr>
              ) : (
                filteredRules.map((r) => {
                  const unit = r.toleranceType === 'percentage' ? '%' : 'MT';
                  return (
                    <tr
                      key={r.id}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 align-top ${
                        editingId === r.id ? 'bg-blue-50/60 dark:bg-blue-950/30' : ''
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {r.partyName || <span className="text-slate-500 dark:text-slate-400">All Parties (Default)</span>}
                        </div>
                        <div className="text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                          {r.fromStation} <span className="text-slate-400 dark:text-slate-500">&rarr;</span> {r.toStation}
                        </div>
                        <div className="text-[11px] font-medium text-blue-700 dark:text-blue-400 mt-0.5">{r.productName}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono text-slate-800 dark:text-slate-200">
                          {r.effectiveFrom} {r.effectiveTo ? `→ ${r.effectiveTo}` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {r.toleranceType === 'percentage' ? 'Percentage (%)' : 'Quantity (MT)'} ·{' '}
                          {RATE_UNIT_LABELS[r.rateUnit || 'per_mt'] || '₹/MT'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {DEDUCTION_CONDITION_LABELS[r.deductionCondition || 'excess_over_allowed']}
                          {r.requiresApproval ? ' · Approval Req.' : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          Max: {Number(r.partyMaxAllowed || 0).toFixed(3)} {unit}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          Rate: {formatINR(r.partyShortageRate)} / MT
                        </div>
                        {r.partyRemarks && (
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 max-w-[160px] truncate" title={r.partyRemarks}>
                            {r.partyRemarks}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          Max: {Number(r.transporterMaxAllowed || 0).toFixed(3)} {unit}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          Rate: {formatINR(r.transporterShortageRate)} / MT
                        </div>
                        {r.transporterRemarks && (
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 max-w-[160px] truncate" title={r.transporterRemarks}>
                            {r.transporterRemarks}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          Max: {Number(r.driverMaxAllowed || 0).toFixed(3)} {unit}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          Rate: {formatINR(r.driverShortageRate)} / MT
                        </div>
                        {r.driverRemarks && (
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 max-w-[160px] truncate" title={r.driverRemarks}>
                            {r.driverRemarks}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${
                            r.status === 'active'
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                          }`}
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
                            title="Edit shortage rule"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDelete(r.id)}
                            className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                            title="Delete shortage rule"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
