import React, { useEffect, useState } from 'react';
import { Building2, Check, Database, Download, Plus, Upload, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { INDIAN_STATES } from '../shared/erp-types';

export function CompanySettingsView() {
  const { erp, refreshWorkspace, switchCompany, hasPermission } = useAuth();
  const active = erp?.activeCompany;

  const [form, setForm] = useState({
    name: active?.name || '',
    legalName: active?.legalName || '',
    gstin: active?.gstin || '',
    pan: active?.pan || '',
    address: active?.address || '',
    city: active?.city || '',
    state: active?.state || 'Maharashtra',
    pincode: active?.pincode || '',
    phone: active?.phone || '',
    email: active?.email || '',
    lrPrefix: active?.lrPrefix || 'LR',
    lrNextNumber: active?.lrNextNumber || 1001,
    invoicePrefix: active?.invoicePrefix || 'INV',
    invoiceNextNumber: active?.invoiceNextNumber || 1001,
    purchasePrefix: active?.purchasePrefix || 'PUR',
    purchaseNextNumber: active?.purchaseNextNumber || 101,
    defaultGstRate: Number(active?.defaultGstRate ?? 5),
    fastagCorporateId: active?.fastagCorporateId || '',
    fastagWalletThreshold: Number(active?.fastagWalletThreshold ?? 50000),
    financialYear: active?.financialYear || '2026-27',
    operatingModel: active?.operatingModel || 'self_managed',
    subscriptionPlan: active?.subscriptionPlan || 'enterprise',
  });

  useEffect(() => {
    if (!active) return;
    setForm({
      name: active.name || '',
      legalName: active.legalName || '',
      gstin: active.gstin || '',
      pan: active.pan || '',
      address: active.address || '',
      city: active.city || '',
      state: active.state || 'Maharashtra',
      pincode: active.pincode || '',
      phone: active.phone || '',
      email: active.email || '',
      lrPrefix: active.lrPrefix || 'LR',
      lrNextNumber: active.lrNextNumber || 1001,
      invoicePrefix: active.invoicePrefix || 'INV',
      invoiceNextNumber: active.invoiceNextNumber || 1001,
      purchasePrefix: active.purchasePrefix || 'PUR',
      purchaseNextNumber: active.purchaseNextNumber || 101,
      defaultGstRate: Number(active.defaultGstRate ?? 5),
      fastagCorporateId: active.fastagCorporateId || '',
      fastagWalletThreshold: Number(active.fastagWalletThreshold ?? 50000),
      financialYear: active.financialYear || '2026-27',
      operatingModel: active.operatingModel || 'self_managed',
      subscriptionPlan: active.subscriptionPlan || 'enterprise',
    });
  }, [active]);

  const [newCompanyOpen, setNewCompanyOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    code: '',
    name: '',
    legalName: '',
    gstin: '',
    city: '',
    state: 'Maharashtra',
    lrPrefix: 'LR',
    operatingModel: 'self_managed',
  });

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!erp || !active) return null;

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      setNotice(null);
      await apiRequest(`/api/companies/${active.id}`, {
        method: 'PUT',
        body: form,
      });
      await refreshWorkspace(active.id);
      setNotice('Company configuration and numbering series saved to PostgreSQL.');
    } catch (err: any) {
      setError(err?.message || 'Failed to update company settings');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      const created = await apiRequest<{ id: number }>('/api/companies', {
        method: 'POST',
        body: {
          ...newForm,
          legalName: newForm.legalName.trim() || newForm.name.trim(),
        },
      });
      setNewCompanyOpen(false);
      setNewForm({
        code: '',
        name: '',
        legalName: '',
        gstin: '',
        city: '',
        state: 'Maharashtra',
        lrPrefix: 'LR',
        operatingModel: 'self_managed',
      });
      await switchCompany(created.id);
    } catch (err: any) {
      setError(err?.message || 'Could not create company');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleWorkflow = async (
    stepId: number,
    field: 'isEnabled' | 'requiresApproval',
    value: boolean
  ) => {
    try {
      await apiRequest(`/api/workflow/${stepId}`, {
        method: 'PUT',
        body: { [field]: value },
      });
      await refreshWorkspace(active.id);
    } catch (err: any) {
      setError(err?.message || 'Failed to update workflow');
    }
  };

  const handleExportBackup = async () => {
    try {
      setError(null);
      setNotice(null);
      const snapshot = await apiRequest<Record<string, unknown>>('/api/companies/backup/export');
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vahanledger_backup_${active.code}_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded isolated PostgreSQL JSON backup for ${active.name}.`);
    } catch (err: any) {
      setError(err?.message || 'Backup export failed');
    }
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setError(null);
      setNotice(null);
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiRequest<{ restoredAccounts: number; restoredRefs: number }>(
        '/api/companies/backup/restore',
        { method: 'POST', body: parsed }
      );
      await refreshWorkspace(active.id);
      setNotice(
        `Restored snapshot into ${active.name} (${res.restoredAccounts} new ledgers, ${res.restoredRefs} reference masters).`
      );
    } catch (err: any) {
      setError(err?.message || 'Backup restore failed — ensure valid JSON backup file');
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Company &amp; Multi-Tenant Setup</h1>
          <p className="text-xs text-slate-500 mt-1">
            Isolated tenant configuration, LR/Invoice numbering series, service operating model &amp; configurable transport workflow
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewCompanyOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create New Company Tenant</span>
        </button>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {/* Company Profile Form */}
      <form onSubmit={handleSaveCompany} className="bg-white rounded-lg border border-slate-200 p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-slate-600" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Active Tenant Profile ({active.code})
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500">Tenant ID #{active.id}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Company Trade Name *</label>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Registered Legal Name *</label>
            <input required value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
            <input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">PAN</label>
            <input value={form.pan} onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })} className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Financial Year</label>
            <input value={form.financialYear} onChange={(e) => setForm({ ...form, financialYear: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">LR Series Prefix</label>
            <input value={form.lrPrefix} onChange={(e) => setForm({ ...form, lrPrefix: e.target.value.toUpperCase() })} className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Next LR Number</label>
            <input type="number" value={form.lrNextNumber} onChange={(e) => setForm({ ...form, lrNextNumber: Number(e.target.value) })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Prefix / Next No</label>
            <div className="grid grid-cols-2 gap-2">
              <input value={form.invoicePrefix} onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })} className="px-2 py-2 text-xs font-mono rounded-md border border-slate-300" />
              <input type="number" value={form.invoiceNextNumber} onChange={(e) => setForm({ ...form, invoiceNextNumber: Number(e.target.value) })} className="px-2 py-2 text-xs font-mono rounded-md border border-slate-300" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Bill Prefix / Next No</label>
            <div className="grid grid-cols-2 gap-2">
              <input value={form.purchasePrefix} onChange={(e) => setForm({ ...form, purchasePrefix: e.target.value.toUpperCase() })} className="px-2 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
              <input type="number" value={form.purchaseNextNumber} onChange={(e) => setForm({ ...form, purchaseNextNumber: Number(e.target.value) })} className="px-2 py-2 text-xs font-mono rounded-md border border-slate-300" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default GST Rate (%)</label>
            <input type="number" step="0.5" min="0" max="28" value={form.defaultGstRate} onChange={(e) => setForm({ ...form, defaultGstRate: Number(e.target.value) })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">FASTag Corporate ID</label>
            <input value={form.fastagCorporateId} onChange={(e) => setForm({ ...form, fastagCorporateId: e.target.value })} placeholder="HDFC-CORP-ID" className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">FASTag Low-Balance Alert (₹)</label>
            <input type="number" min="0" value={form.fastagWalletThreshold} onChange={(e) => setForm({ ...form, fastagWalletThreshold: Number(e.target.value) })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
          </div>
          <div className="sm:col-span-2 flex items-end">
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 w-full font-mono">
              Next Series: {form.lrPrefix}-{form.lrNextNumber} · {form.invoicePrefix}{form.invoiceNextNumber} · {form.purchasePrefix}/{form.purchaseNextNumber}
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Operating Model (SaaS Service)</label>
            <select value={form.operatingModel} onChange={(e) => setForm({ ...form, operatingModel: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300">
              <option value="self_managed">Self-Managed Transport Office</option>
              <option value="centralized_backoffice">Model A: Centralized Back-Office Ops</option>
              <option value="super_erp_expert">Model B: Dedicated Super ERP Expert</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
            <select value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300">
              {INDIAN_STATES.map((st) => <option key={st} value={st}>{st}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">City / Pincode</label>
            <div className="grid grid-cols-2 gap-2">
              <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="City" className="px-2 py-2 text-xs rounded-md border border-slate-300" />
              <input value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} placeholder="PIN" className="px-2 py-2 text-xs font-mono rounded-md border border-slate-300" />
            </div>
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">Registered Office Address</label>
            <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
          </div>
        </div>

        {hasPermission('company.manage') && (
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Company Settings'}
            </button>
          </div>
        )}
      </form>

      {/* Configurable 13-Step Transport Workflow */}
      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Standard Transport Workflow &amp; Approval Gates
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Customize operational steps and mandatory approval gates for {active.name}.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4 w-14">Step</th>
                <th className="py-2.5 px-3">Workflow Stage</th>
                <th className="py-2.5 px-3">Business Gate Rule</th>
                <th className="py-2.5 px-3 text-center">Enabled</th>
                <th className="py-2.5 px-4 text-center">Approval Required</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {erp.workflow.map((step) => (
                <tr key={step.id} className="hover:bg-slate-50/80">
                  <td className="py-2.5 px-4 font-mono text-slate-500">{String(step.stepOrder).padStart(2, '0')}</td>
                  <td className="py-2.5 px-3 font-medium text-slate-900">{step.stepName}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                    {step.gateRule ? step.gateRule.replace(/_/g, ' ') : 'Standard'}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={step.isEnabled}
                      disabled={!hasPermission('company.manage')}
                      onChange={(e) => handleToggleWorkflow(step.id, 'isEnabled', e.target.checked)}
                      className="h-4 w-4 accent-blue-700 cursor-pointer"
                    />
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    <input
                      type="checkbox"
                      checked={step.requiresApproval}
                      disabled={!hasPermission('company.manage')}
                      onChange={(e) => handleToggleWorkflow(step.id, 'requiresApproval', e.target.checked)}
                      className="h-4 w-4 accent-blue-700 cursor-pointer"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Company Database Backup & Recovery */}
      {hasPermission('company.manage') && (
        <div className="bg-white rounded-lg border border-slate-200 p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <Database className="w-4 h-4 text-blue-700" />
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Company Backup &amp; Recovery ({active.name})
              </h2>
              <p className="text-xs text-slate-500">
                Download an isolated JSON snapshot of all masters, LRs, diesel logs, expenses, purchase bills, and double-entry vouchers for this tenant, or restore configuration and ledgers from a snapshot.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Company JSON Backup</span>
            </button>
            <label className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Restore Company Snapshot</span>
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => void handleRestoreBackup(e)}
              />
            </label>
          </div>
        </div>
      )}

      {/* Create New Tenant Company Modal */}
      {newCompanyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-lg bg-white border border-slate-200 p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="font-display text-base font-bold text-slate-900">Provision Isolated Company Tenant</h3>
              <button type="button" onClick={() => setNewCompanyOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCompany} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Unique Code *</label>
                  <input required value={newForm.code} onChange={(e) => setNewForm({ ...newForm, code: e.target.value.toUpperCase() })} placeholder="APEX-CARGO" className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">LR Prefix *</label>
                  <input required value={newForm.lrPrefix} onChange={(e) => setNewForm({ ...newForm, lrPrefix: e.target.value.toUpperCase() })} placeholder="APC" className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Company Name *</label>
                <input required value={newForm.name} onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} placeholder="Apex Bulk Carriers" className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
                <input value={newForm.gstin} onChange={(e) => setNewForm({ ...newForm, gstin: e.target.value.toUpperCase() })} className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input value={newForm.city} onChange={(e) => setNewForm({ ...newForm, city: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Service Model</label>
                  <select value={newForm.operatingModel} onChange={(e) => setNewForm({ ...newForm, operatingModel: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300">
                    <option value="self_managed">Self-Managed</option>
                    <option value="centralized_backoffice">Centralized Back-Office</option>
                    <option value="super_erp_expert">Super ERP Expert</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setNewCompanyOpen(false)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer">
                  {saving ? 'Provisioning...' : 'Create Tenant'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
