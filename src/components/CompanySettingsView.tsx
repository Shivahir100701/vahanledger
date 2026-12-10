import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Printer,
  ReceiptIndianRupee,
  ShieldCheck,
  Sliders,
  Sparkles,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { INDIAN_STATES } from '../shared/erp-types';
import {
  CompanyBrandingAssets,
  getCompanyBranding,
  saveCompanyBranding,
  saveCompanyBrandingToServer,
} from '../lib/branding';
import { LegacySqlImporterPanel } from './LegacySqlImporterPanel';
import { AppearanceSettingsCard } from './AppearanceSettingsCard';

export function CompanySettingsView({ onNavigate }: { onNavigate?: (tab: string) => void } = {}) {
  const { erp, refreshWorkspace, switchCompany, hasPermission } = useAuth();
  const active = erp?.activeCompany;

  const [activeSubTab, setActiveSubTab] = useState<'detail' | 'edit'>('edit');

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
    defaultGstRate: Number(active?.defaultGstRate ?? 18),
    marketTdsRate: Number(active?.marketTdsRate ?? 2),
    driverBhathaRate: Number(active?.driverBhathaRate ?? 400),
    billingCycleDays: active?.billingCycleDays || '10,20,30',
    remainingSalaryAdjustmentMode: active?.remainingSalaryAdjustmentMode || 'vehicle_monthly_pnl',
    fastagCorporateId: active?.fastagCorporateId || '',
    fastagWalletThreshold: Number(active?.fastagWalletThreshold ?? 50000),
    financialYear: active?.financialYear || '2026-27',
    operatingModel: active?.operatingModel || 'self_managed',
    subscriptionPlan: active?.subscriptionPlan || 'enterprise',
  });

  const [branding, setBranding] = useState<CompanyBrandingAssets>({});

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
      defaultGstRate: Number(active.defaultGstRate ?? 18),
      marketTdsRate: Number(active.marketTdsRate ?? 2),
      driverBhathaRate: Number(active.driverBhathaRate ?? 400),
      billingCycleDays: active.billingCycleDays || '10,20,30',
      remainingSalaryAdjustmentMode: active.remainingSalaryAdjustmentMode || 'vehicle_monthly_pnl',
      fastagCorporateId: active.fastagCorporateId || '',
      fastagWalletThreshold: Number(active.fastagWalletThreshold ?? 50000),
      financialYear: active.financialYear || '2026-27',
      operatingModel: active.operatingModel || 'self_managed',
      subscriptionPlan: active.subscriptionPlan || 'enterprise',
    });
    setBranding(getCompanyBranding(active.id));
  }, [active]);

  const [newCompanyOpen, setNewCompanyOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    code: '',
    name: '',
    legalName: '',
    gstin: '',
    phone: '',
    address: '',
    city: '',
    state: 'Maharashtra',
    lrPrefix: 'LR',
    operatingModel: 'self_managed',
  });

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!erp || !active) return null;

  // Auto derive PAN from GSTIN if 15 chars and PAN is blank or matches previous GSTIN
  const handleGstinChange = (val: string) => {
    const uppercaseGst = val.toUpperCase().trim();
    let updatedPan = form.pan;
    if (uppercaseGst.length === 15 && (/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(uppercaseGst) || uppercaseGst.length >= 12)) {
      const derivedPan = uppercaseGst.substring(2, 12);
      if (!form.pan || form.pan.length === 0 || form.pan === form.gstin.substring(2, 12)) {
        updatedPan = derivedPan;
      }
    }
    setForm({ ...form, gstin: uppercaseGst, pan: updatedPan });
  };

  const handleFileUpload = (
    field: keyof CompanyBrandingAssets,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Unsupported image format. Please upload a PNG, JPEG, WebP, or GIF file.');
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setError(`File size exceeds 2MB limit for ${field}. Please select a smaller image.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      const result = event.target?.result as string;
      const updated = { ...branding, [field]: result };
      setBranding(updated);
      try {
        setError(null);
        await saveCompanyBrandingToServer(active.id, updated);
        setNotice(
          `Saved ${field.replace(/([A-Z])/g, ' $1').toLowerCase()} to cloud database for ${active.name} (synced across all devices).`
        );
      } catch (err: any) {
        setError(err?.message || 'Failed to save branding asset to database');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveBrandingField = async (field: keyof CompanyBrandingAssets) => {
    const updated = { ...branding, [field]: undefined };
    setBranding(updated);
    try {
      setError(null);
      await saveCompanyBrandingToServer(active.id, updated);
      setNotice(`Removed ${field.replace(/([A-Z])/g, ' $1').toLowerCase()} across all devices.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to remove branding asset');
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      setNotice(null);

      // Save core company record + branding assets directly to PostgreSQL database
      await apiRequest(`/api/companies/${active.id}`, {
        method: 'PUT',
        body: { ...form, brandingAssets: branding },
      });

      saveCompanyBranding(active.id, branding);

      // Refresh workspace context in AuthContext so sidebar, dashboard, LRs, invoices & all devices update
      await refreshWorkspace(active.id);

      setNotice(
        `Company Settings & Branding saved to cloud database! All devices, LRs, invoices, and custom prints now reflect "${form.name}".`
      );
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
        phone: '',
        address: '',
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
      a.download = `vahanledger_backup_v2_${active.code}_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(
        `Downloaded complete v2 JSON backup for ${active.name} (built-in ERP data, custom modules & records, form customizations, approval/automation rules, saved reports, and branding).`
      );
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
      const res = await apiRequest<{
        restoredAccounts: number;
        restoredRefs: number;
        restoredFormConfigs?: number;
        restoredBuiltinCustomizations?: number;
        restoredCustomModules?: number;
        restoredCustomRecords?: number;
        restoredApprovalRules?: number;
        restoredAutomationRules?: number;
        restoredReports?: number;
        restoredBranding?: boolean;
      }>('/api/companies/backup/restore', { method: 'POST', body: parsed });
      await refreshWorkspace(active.id);
      const parts = [
        `${res.restoredAccounts} ledgers`,
        `${res.restoredRefs} refs`,
        res.restoredCustomModules ? `${res.restoredCustomModules} custom modules` : null,
        res.restoredCustomRecords ? `${res.restoredCustomRecords} custom records` : null,
        res.restoredFormConfigs ? `${res.restoredFormConfigs} form templates` : null,
        res.restoredApprovalRules ? `${res.restoredApprovalRules} approval rules` : null,
        res.restoredAutomationRules ? `${res.restoredAutomationRules} automations` : null,
        res.restoredReports ? `${res.restoredReports} reports` : null,
        res.restoredBranding ? 'company branding' : null,
      ].filter(Boolean);
      setNotice(`Restored snapshot into ${active.name}: ${parts.join(', ')}.`);
    } catch (err: any) {
      setError(err?.message || 'Backup restore failed — ensure valid JSON backup file');
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Breadcrumb Header matching Indian Transport ERP */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div
            className="text-xs font-semibold tracking-wide"
            style={{ color: 'var(--vl-accent-text)' }}
          >
            Administration / Company Profile &amp; Theme
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight mt-0.5 [text-wrap:balance]">
            Company Profile &amp; Settings
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Customize your workspace theme, primary Company Name, Registered Office Address, Phone &amp; GSTIN.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('developer_tools')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              style={{ backgroundColor: 'var(--vl-accent)' }}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Customization Studio</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setNewCompanyOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 border border-transparent dark:border-slate-700 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create New Company Tenant</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 cursor-pointer font-bold"
          >
            &times;
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-700 dark:text-red-300 hover:text-red-900 cursor-pointer font-bold"
          >
            &times;
          </button>
        </div>
      )}

      {/* Workspace Appearance & Theme Studio */}
      <AppearanceSettingsCard />

      {/* Main Container with "Detail" & "Edit" Tabs */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-4 pt-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('detail')}
            className={`px-6 py-2.5 text-xs font-semibold border-b-2 cursor-pointer transition-colors ${
              activeSubTab === 'detail'
                ? 'border-blue-700 text-blue-700 dark:border-blue-400 dark:text-blue-300 bg-white dark:bg-slate-900'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Detail
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('edit')}
            className={`px-6 py-2.5 text-xs font-semibold border-b-2 cursor-pointer transition-colors ${
              activeSubTab === 'edit'
                ? 'border-blue-700 text-blue-700 dark:border-blue-400 dark:text-blue-300 bg-white dark:bg-slate-900'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Edit
          </button>
        </div>

        {/* ================= TAB 1: DETAIL MODE (Summary & Live Preview) ================= */}
        {activeSubTab === 'detail' && (
          <div className="p-6 space-y-6">
            <div
              className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-5 rounded-xl text-white"
              style={{
                background:
                  'linear-gradient(to right, var(--vl-hero-from), var(--vl-hero-via), var(--vl-hero-to))',
              }}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs">
                  <Building2 className="w-4 h-4 text-blue-300" />
                  <span className="font-mono text-blue-200 tracking-wider">
                    TENANT #{active.id} · {active.code}
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-300">
                    · ACTIVE
                  </span>
                </div>
                <h2 className="text-xl font-bold tracking-tight text-white">{active.name}</h2>
                <p className="text-xs text-slate-300">{active.legalName}</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSubTab('edit')}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-white text-slate-900 hover:bg-blue-50 text-xs font-semibold rounded-lg cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                <Pencil className="w-3.5 h-3.5 text-blue-700" />
                <span>Edit Profile</span>
              </button>
            </div>

            {/* Key Business Identifiers Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                  GSTIN
                </div>
                <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                  {active.gstin || 'Not Configured'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  State: {active.state || 'Maharashtra'} (Code: {(active.gstin || '').slice(0, 2) || '--'})
                </div>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                  Phone / Helpline
                </div>
                <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>{active.phone || 'Not Configured'}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {active.email || 'No email set'}
                </div>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                  Registered Office
                </div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 line-clamp-2">
                  {active.address || 'Address not configured'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {active.city || ''} {active.pincode ? `- ${active.pincode}` : ''}
                </div>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                  Series Numbering
                </div>
                <div className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                  LR: {active.lrPrefix}-{active.lrNextNumber}
                </div>
                <div className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                  INV: {active.invoicePrefix}{active.invoiceNextNumber}
                </div>
              </div>
            </div>

            {/* Live Letterhead Header Preview */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                <div className="flex items-center gap-2">
                  <Eye className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <h3 className="font-display text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                    Live Letterhead &amp; LR / Invoice Print Header Preview
                  </h3>
                </div>
                <span className="text-[11px] text-slate-400">
                  Automatically generated on all LR Consignment Notes &amp; GST Tax Invoices
                </span>
              </div>

              {/* Rendered Letterhead Box (intentionally light paper for print accuracy) */}
              <div className="border border-slate-300 dark:border-slate-700 rounded-lg p-5 bg-white text-slate-900">
                {branding.letterheadHeaderUrl ? (
                  <div className="mb-4">
                    <img
                      src={branding.letterheadHeaderUrl}
                      alt="Letterhead Header"
                      className="max-h-24 w-full object-contain mx-auto"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-300 pb-4">
                    <div className="flex items-center gap-3">
                      {branding.logoUrl ? (
                        <img
                          src={branding.logoUrl}
                          alt="Logo"
                          className="w-14 h-14 object-contain rounded border border-slate-200 bg-white p-1"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-blue-700 text-white flex items-center justify-center font-black text-xl tracking-wider shrink-0 shadow-xs">
                          {active.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <h2 className="font-display text-lg font-black text-slate-900 tracking-tight uppercase">
                          {active.name}
                        </h2>
                        <div className="text-xs text-slate-600 font-medium">
                          {active.legalName}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {active.address || 'Company Address'}, {active.city || ''}{' '}
                            {active.state || ''} {active.pincode ? `- ${active.pincode}` : ''}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right sm:border-l sm:border-slate-200 sm:pl-4 space-y-0.5">
                      <div className="font-mono text-xs font-bold text-blue-900">
                        GSTIN: {active.gstin || '27AABCS4821K1Z5'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600">
                        PAN: {active.pan || 'AABCS4821K'}
                      </div>
                      <div className="text-[11px] text-slate-700 font-medium">
                        Ph: {active.phone || '+91 98204 51200'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {active.email || 'billing@transporter.in'}
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-3 text-center text-[10px] text-slate-400 italic">
                  Sample Consignment Note / Tax Invoice Letterhead Format · Fleet ERP Verified
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 2: EDIT MODE (Matching ERP Attachment) ================= */}
        {activeSubTab === 'edit' && (
          <form onSubmit={handleSaveCompany} className="p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wide">
                  Edit Company Profile &amp; Document Headers
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Update primary credentials. Fields marked with * directly sync to Sidebar, Dashboard, LRs, and Invoices.
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                Tenant #{active.id} ({active.code})
              </span>
            </div>

            {/* Form Table Layout */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {/* Row: COMPANY NAME */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>COMPANY NAME * :</span>
                </div>
                <div className="md:col-span-9 p-2.5 space-y-2">
                  <input
                    required
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. STYLINK LOGISTICS PVT LTD"
                    className="w-full px-3 py-2 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Trade name shown in the sidebar header, dashboard banner, LR bilty title, and invoice header.
                  </div>
                </div>
              </div>

              {/* Row: REGISTERED LEGAL NAME */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>LEGAL REGISTERED NAME * :</span>
                </div>
                <div className="md:col-span-9 p-2.5">
                  <input
                    required
                    type="text"
                    value={form.legalName}
                    onChange={(e) => setForm({ ...form, legalName: e.target.value })}
                    placeholder="e.g. Stylink Logistics Private Limited"
                    className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Row: COMPANY LOGO */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>COMPANY LOGO :</span>
                </div>
                <div className="md:col-span-9 p-2.5 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-slate-400 text-[11px] italic mb-1">
                      select only if changing (recommended size : 200x200 PNG/JPG)
                    </div>
                    {branding.logoUrl && (
                      <div className="flex items-center gap-2 mt-1">
                        <img
                          src={branding.logoUrl}
                          alt="Logo Preview"
                          className="w-8 h-8 object-contain rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                        />
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                          Active logo loaded
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRemoveBrandingField('logoUrl')}
                          className="text-[11px] text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                  <label
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-white font-medium rounded-md cursor-pointer transition-colors"
                    style={{ backgroundColor: 'var(--vl-accent)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Browse</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileUpload('logoUrl', e)}
                    />
                  </label>
                </div>
              </div>

              {/* Row: LETTERHEAD HEADER */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>LETTERHEAD HEADER :</span>
                </div>
                <div className="md:col-span-9 p-2.5 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-slate-400 text-[11px] italic mb-1">
                      select only if changing (recommended size : 800x125)
                    </div>
                    {branding.letterheadHeaderUrl && (
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                          Custom letterhead loaded
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRemoveBrandingField('letterheadHeaderUrl')}
                          className="text-[11px] text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                  <label
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-white font-medium rounded-md cursor-pointer transition-colors"
                    style={{ backgroundColor: 'var(--vl-accent)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Browse</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileUpload('letterheadHeaderUrl', e)}
                    />
                  </label>
                </div>
              </div>

              {/* Row: LETTERHEAD HEADER FOR LR */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>LETTERHEAD HEADER FOR LR :</span>
                </div>
                <div className="md:col-span-9 p-2.5 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-slate-400 text-[11px] italic mb-1">
                      select only if changing (recommended size : 800x125)
                    </div>
                    {branding.letterheadLrUrl && (
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                          Custom LR header loaded
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRemoveBrandingField('letterheadLrUrl')}
                          className="text-[11px] text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                  <label
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-white font-medium rounded-md cursor-pointer transition-colors"
                    style={{ backgroundColor: 'var(--vl-accent)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Browse</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileUpload('letterheadLrUrl', e)}
                    />
                  </label>
                </div>
              </div>

              {/* Row: LETTERHEAD FOOTER */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>LETTERHEAD FOOTER :</span>
                </div>
                <div className="md:col-span-9 p-2.5 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-slate-400 text-[11px] italic">
                      select only if changing (recommended size : 800x60)
                    </div>
                  </div>
                  <label
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-white font-medium rounded-md cursor-pointer transition-colors"
                    style={{ backgroundColor: 'var(--vl-accent)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Browse</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileUpload('letterheadFooterUrl', e)}
                    />
                  </label>
                </div>
              </div>

              {/* Row: SIGNATURES FOR LR / INVOICE */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>SIGNATURES &amp; STAMP :</span>
                </div>
                <div className="md:col-span-9 p-2.5 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-slate-400 text-[11px] italic">
                      select only if changing (recommended size : 300x217)
                    </div>
                    {branding.signatureUrl && (
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                        Authorized stamp image active
                      </span>
                    )}
                  </div>
                  <label
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-white font-medium rounded-md cursor-pointer transition-colors"
                    style={{ backgroundColor: 'var(--vl-accent)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Browse</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileUpload('signatureUrl', e)}
                    />
                  </label>
                </div>
              </div>

              {/* Row: COMPANY ADDRESS */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-start pt-3">
                  <span>COMPANY ADDRESS * :</span>
                </div>
                <div className="md:col-span-9 p-2.5 space-y-2">
                  <textarea
                    rows={2}
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="e.g. OFFICE NO.17, PLOT NO. 19, WARD NO.12/A, BELOW HOTEL RADHIKA, GANDHIDHAM - 370201"
                    className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        City
                      </label>
                      <input
                        type="text"
                        value={form.city}
                        onChange={(e) => setForm({ ...form, city: e.target.value })}
                        placeholder="Gandhidham / Mumbai"
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        State
                      </label>
                      <select
                        value={form.state}
                        onChange={(e) => setForm({ ...form, state: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        {INDIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        Pincode
                      </label>
                      <input
                        type="text"
                        value={form.pincode}
                        onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                        placeholder="370201"
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Row: PHONE / CONTACT NO */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>PHONE / CONTACT NO * :</span>
                </div>
                <div className="md:col-span-9 p-2.5">
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      placeholder="e.g. +91 98204 51200 / 02836-224411"
                      className="w-full pl-9 pr-3 py-2 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Printed at the top of LRs and Invoices for driver, consignor, and customer dispatch contact.
                  </div>
                </div>
              </div>

              {/* Row: GSTIN */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>GSTIN * :</span>
                </div>
                <div className="md:col-span-9 p-2.5 space-y-1">
                  <input
                    type="text"
                    maxLength={15}
                    value={form.gstin}
                    onChange={(e) => handleGstinChange(e.target.value)}
                    placeholder="e.g. 24AABCS4821K1Z5"
                    className="w-full max-w-sm px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-bold tracking-wider"
                  />
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Standard 15-digit Indian GST Identification Number. First 2 digits indicate state code (e.g. 24 = Gujarat, 27 = Maharashtra).
                  </div>
                </div>
              </div>

              {/* Row: PAN & EMAIL */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>PAN &amp; EMAIL :</span>
                </div>
                <div className="md:col-span-9 p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                      Income Tax PAN
                    </label>
                    <input
                      type="text"
                      maxLength={10}
                      value={form.pan}
                      onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })}
                      placeholder="e.g. AABCS4821K"
                      className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                      Dispatch &amp; Billing Email
                    </label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="billing@stylinklogistics.com"
                        className="w-full pl-9 pr-3 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Row: NUMBERING SERIES & PREFIXES */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>DOCUMENT SERIES FORMAT :</span>
                </div>
                <div className="md:col-span-9 p-2.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="border border-slate-200 dark:border-slate-800 rounded-md p-2.5 bg-slate-50/50 dark:bg-slate-950/50">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        LR Series Prefix / Next
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          value={form.lrPrefix}
                          onChange={(e) => setForm({ ...form, lrPrefix: e.target.value.toUpperCase() })}
                          placeholder="LR"
                          className="px-2 py-1.5 text-xs font-mono uppercase rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-bold"
                        />
                        <input
                          type="number"
                          value={form.lrNextNumber}
                          onChange={(e) => setForm({ ...form, lrNextNumber: Number(e.target.value) })}
                          className="px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-1">
                        Next: {form.lrPrefix}-{form.lrNextNumber}
                      </div>
                    </div>

                    <div className="border border-slate-200 dark:border-slate-800 rounded-md p-2.5 bg-slate-50/50 dark:bg-slate-950/50">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Freight Invoice Prefix / Next
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          value={form.invoicePrefix}
                          onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
                          placeholder="INV"
                          className="px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-bold"
                        />
                        <input
                          type="number"
                          value={form.invoiceNextNumber}
                          onChange={(e) => setForm({ ...form, invoiceNextNumber: Number(e.target.value) })}
                          className="px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-1">
                        Next: {form.invoicePrefix}{form.invoiceNextNumber}
                      </div>
                    </div>

                    <div className="border border-slate-200 dark:border-slate-800 rounded-md p-2.5 bg-slate-50/50 dark:bg-slate-950/50">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Purchase Bill Prefix / Next
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          value={form.purchasePrefix}
                          onChange={(e) => setForm({ ...form, purchasePrefix: e.target.value.toUpperCase() })}
                          placeholder="PUR"
                          className="px-2 py-1.5 text-xs font-mono uppercase rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-bold"
                        />
                        <input
                          type="number"
                          value={form.purchaseNextNumber}
                          onChange={(e) => setForm({ ...form, purchaseNextNumber: Number(e.target.value) })}
                          className="px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-1">
                        Next: {form.purchasePrefix}/{form.purchaseNextNumber}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row: FINANCIAL DEFAULTS & COMPANY BUSINESS RULES */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-start pt-3">
                  <span>COMPANY BUSINESS RULES :</span>
                </div>
                <div className="md:col-span-9 p-2.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        Default Freight GST Rate (%)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max="28"
                        value={form.defaultGstRate}
                        onChange={(e) => setForm({ ...form, defaultGstRate: Number(e.target.value) })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        Market Bhada Challan TDS (%)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="20"
                        value={form.marketTdsRate}
                        onChange={(e) => setForm({ ...form, marketTdsRate: Number(e.target.value) })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        Driver Daily Bhatha (₹ / Day)
                      </label>
                      <input
                        type="number"
                        step="10"
                        min="0"
                        value={form.driverBhathaRate}
                        onChange={(e) => setForm({ ...form, driverBhathaRate: Number(e.target.value) })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        Billing Cycle Dates (Days of Month)
                      </label>
                      <input
                        type="text"
                        value={
                          Array.isArray(form.billingCycleDays)
                            ? form.billingCycleDays.join(',')
                            : String(form.billingCycleDays ?? '')
                        }
                        onChange={(e) => setForm({ ...form, billingCycleDays: e.target.value })}
                        placeholder="10,20,30"
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        Remaining Monthly Vehicle Salary Adjustment Mode
                      </label>
                      <select
                        value={form.remainingSalaryAdjustmentMode}
                        onChange={(e) =>
                          setForm({ ...form, remainingSalaryAdjustmentMode: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option value="vehicle_monthly_pnl">
                          Keep Unallocated Days in Vehicle Monthly P&amp;L
                        </option>
                        <option value="adjust_by_average">
                          Adjust Across Trips by Monthly Average
                        </option>
                        <option value="adjust_by_lr_receive_date">
                          Adjust by LR Receive / Unloading Date
                        </option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        Financial Year
                      </label>
                      <input
                        type="text"
                        value={form.financialYear}
                        onChange={(e) => setForm({ ...form, financialYear: e.target.value })}
                        placeholder="2026-27"
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                        FASTag Corporate ID
                      </label>
                      <input
                        type="text"
                        value={form.fastagCorporateId}
                        onChange={(e) => setForm({ ...form, fastagCorporateId: e.target.value })}
                        placeholder="HDFC-CORP-ID"
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="flex items-end">
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => onNavigate('accounting')}
                          className="w-full px-3 py-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 cursor-pointer text-center"
                        >
                          Configure Direct vs Indirect Ledgers &rarr;
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Row: BANK DETAILS FOR INVOICES */}
              <div className="grid grid-cols-1 md:grid-cols-12 bg-white dark:bg-slate-900 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="md:col-span-3 px-4 py-3 font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60 flex items-center">
                  <span>BANK DETAILS (FOR INVOICES) :</span>
                </div>
                <div className="md:col-span-9 p-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                      Bank Name
                    </label>
                    <input
                      type="text"
                      value={branding.bankName || ''}
                      onChange={(e) => {
                        const updated = { ...branding, bankName: e.target.value };
                        setBranding(updated);
                        saveCompanyBranding(active.id, updated);
                      }}
                      placeholder="HDFC Bank / ICICI Bank"
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                      Account Number
                    </label>
                    <input
                      type="text"
                      value={branding.bankAccountNo || ''}
                      onChange={(e) => {
                        const updated = { ...branding, bankAccountNo: e.target.value };
                        setBranding(updated);
                        saveCompanyBranding(active.id, updated);
                      }}
                      placeholder="50200012345678"
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-0.5">
                      IFSC Code
                    </label>
                    <input
                      type="text"
                      value={branding.bankIfsc || ''}
                      onChange={(e) => {
                        const updated = { ...branding, bankIfsc: e.target.value.toUpperCase() };
                        setBranding(updated);
                        saveCompanyBranding(active.id, updated);
                      }}
                      placeholder="HDFC0000123"
                      className="w-full px-2.5 py-1.5 text-xs font-mono uppercase rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            {hasPermission('company.manage') && (
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveSubTab('detail')}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-6 py-2.5 text-xs font-semibold rounded-lg text-white cursor-pointer disabled:opacity-60 transition-colors"
                  style={{ backgroundColor: 'var(--vl-accent)' }}
                >
                  <Check className="w-4 h-4" />
                  <span>{saving ? 'Updating Company Settings...' : 'Save Company Settings'}</span>
                </button>
              </div>
            )}
          </form>
        )}
      </div>

      {/* Configurable Transport Workflow & Approval Gates */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Standard Transport Workflow &amp; Approval Gates
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Customize operational steps and mandatory approval gates for {active.name}.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            {erp.workflow.filter((s) => s.isEnabled).length} / {erp.workflow.length} Active
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-4 w-14">Step</th>
                <th className="py-2.5 px-3">Workflow Stage</th>
                <th className="py-2.5 px-3">Business Gate Rule</th>
                <th className="py-2.5 px-3 text-center">Enabled</th>
                <th className="py-2.5 px-4 text-center">Approval Required</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {erp.workflow.map((step) => (
                <tr key={step.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {String(step.stepOrder).padStart(2, '0')}
                  </td>
                  <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">{step.stepName}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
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
                      onChange={(e) =>
                        handleToggleWorkflow(step.id, 'requiresApproval', e.target.checked)
                      }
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
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <Database className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Complete Company Backup &amp; Recovery v2 ({active.name})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Download or restore a tenant-isolated JSON snapshot including built-in ERP records, custom modules &amp; child tables, form customizations &amp; version history, approval/automation rules, saved reports, and cloud branding assets.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              className="inline-flex items-center gap-2 px-4 py-2 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors whitespace-nowrap"
              style={{ backgroundColor: 'var(--vl-accent)' }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Complete v2 Backup</span>
            </button>
            <label className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg cursor-pointer transition-colors">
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

      {/* Legacy ERP SQL Backup Importer (Shree Rameshwar Transline MySQL .sql Migration) */}
      {hasPermission('company.manage') && (
        <LegacySqlImporterPanel
          companyId={active.id}
          companyName={active.name}
          onImported={() => refreshWorkspace(active.id)}
          onNavigate={onNavigate}
        />
      )}

      {/* Create New Tenant Company Modal */}
      {newCompanyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-blue-700 dark:text-blue-400" />
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Provision Isolated Company Tenant
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNewCompanyOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCompany} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Unique Code *</label>
                  <input
                    required
                    value={newForm.code}
                    onChange={(e) =>
                      setNewForm({ ...newForm, code: e.target.value.toUpperCase() })
                    }
                    placeholder="APEX-CARGO"
                    className="w-full px-3 py-2 font-mono uppercase rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">LR Prefix *</label>
                  <input
                    required
                    value={newForm.lrPrefix}
                    onChange={(e) =>
                      setNewForm({ ...newForm, lrPrefix: e.target.value.toUpperCase() })
                    }
                    placeholder="APC"
                    className="w-full px-3 py-2 font-mono uppercase rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Company Name *</label>
                <input
                  required
                  value={newForm.name}
                  onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
                  placeholder="e.g. Apex Bulk Carriers"
                  className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">GSTIN</label>
                  <input
                    value={newForm.gstin}
                    onChange={(e) =>
                      setNewForm({ ...newForm, gstin: e.target.value.toUpperCase() })
                    }
                    placeholder="27AABCS1234D1Z5"
                    className="w-full px-3 py-2 font-mono uppercase rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Phone</label>
                  <input
                    value={newForm.phone}
                    onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })}
                    placeholder="+91 98204 51200"
                    className="w-full px-3 py-2 font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Registered Address</label>
                <input
                  value={newForm.address}
                  onChange={(e) => setNewForm({ ...newForm, address: e.target.value })}
                  placeholder="Plot 10, Industrial Estate"
                  className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">City</label>
                  <input
                    value={newForm.city}
                    onChange={(e) => setNewForm({ ...newForm, city: e.target.value })}
                    className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Service Model</label>
                  <select
                    value={newForm.operatingModel}
                    onChange={(e) => setNewForm({ ...newForm, operatingModel: e.target.value })}
                    className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="self_managed">Self-Managed</option>
                    <option value="centralized_backoffice">Centralized Back-Office</option>
                    <option value="super_erp_expert">Super ERP Expert</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setNewCompanyOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold rounded-lg text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--vl-accent)' }}
                >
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
