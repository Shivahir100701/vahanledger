import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Download, FileCog, ShieldCheck, Upload, UserPlus, X } from 'lucide-react';
import { apiRequest } from '@/src/api/client';
import { useERP } from '@/src/context/ERPContext';
import type { AuditLogRecord, CompanyRole } from '@/src/types/erp';
import { formatDateIN } from '@/src/utils/formatters';

interface CompanyUserRow {
  id: string;
  username: string;
  full_name: string;
  email: string;
  totp_enabled: number;
  is_agency_staff: number;
  company_role: CompanyRole;
}

export function SecurityAdminView() {
  const { user, workspace, activeCompanyId, switchCompany, refreshWorkspace, refreshAuthMe, navHint, clearNavHint } = useERP();
  const [tab, setTab] = useState<'profile' | 'companies' | 'users' | '2fa' | 'audit' | 'backup'>('profile');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // New Company Form
  const [cName, setCName] = useState('');
  const [cLegalName, setCLegalName] = useState('');
  const [cGstin, setCGstin] = useState('');
  const [cStateCode, setCStateCode] = useState('24');
  const [cLrPrefix, setCLrPrefix] = useState('LR/26');
  const [cInvPrefix, setCInvPrefix] = useState('INV/26');

  // RBAC User Form
  const [companyUsers, setCompanyUsers] = useState<CompanyUserRow[]>([]);
  const [uUsername, setUUsername] = useState('');
  const [uFullName, setUFullName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState<CompanyRole>('Operator');
  const [uAgency, setUAgency] = useState(false);

  // 2FA state
  const [totpEnroll, setTotpEnroll] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [disablePwd, setDisablePwd] = useState('');

  // Company Profile & Document Series Form (Screenshot 28)
  const [pName, setPName] = useState('');
  const [pLegalName, setPLegalName] = useState('');
  const [pGstin, setPGstin] = useState('');
  const [pPan, setPPan] = useState('');
  const [pStateCode, setPStateCode] = useState('24');
  const [pAddress, setPAddress] = useState('');
  const [pCityStatePin, setPCityStatePin] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pLrPrefix, setPLrPrefix] = useState('SRT/26');
  const [pNextLr, setPNextLr] = useState('1001');
  const [pInvPrefix, setPInvPrefix] = useState('SRT/INV/26');
  const [pNextInv, setPNextInv] = useState('101');
  const [pPurPrefix, setPPurPrefix] = useState('PUR/26');
  const [pNextPur, setPNextPur] = useState('101');
  const [pGstRate, setPGstRate] = useState('12');
  const [pFastagId, setPFastagId] = useState('');
  const [pFastagThresh, setPFastagThresh] = useState('50000');

  // Audit filter & inspector
  const [auditSearch, setAuditSearch] = useState('');
  const [auditModuleFilter, setAuditModuleFilter] = useState('All');
  const [inspectAudit, setInspectAudit] = useState<AuditLogRecord | null>(null);

  useEffect(() => {
    if (!workspace?.company) return;
    const c = workspace.company;
    setPName(c.name || '');
    setPLegalName(c.legal_name || '');
    setPGstin(c.gstin || '');
    setPPan(c.pan || '');
    setPStateCode(c.state_code || '24');
    setPAddress(c.address || '');
    setPCityStatePin(c.city_state_pin || '');
    setPPhone(c.phone || '');
    setPEmail(c.email || '');
    setPLrPrefix(c.lr_prefix || 'SRT/26');
    setPNextLr(String(c.next_lr_number || 1001));
    setPInvPrefix(c.invoice_prefix || 'SRT/INV/26');
    setPNextInv(String(c.next_invoice_number || 101));
    setPPurPrefix(c.purchase_prefix || 'PUR/26');
    setPNextPur(String(c.next_purchase_number || 101));
    setPGstRate(String(c.default_gst_rate ?? 12));
    setPFastagId(c.fastag_corporate_id || '');
    setPFastagThresh(String(c.fastag_wallet_threshold ?? 50000));
  }, [workspace?.company]);

  useEffect(() => {
    if (!navHint) return;
    if (navHint.tab && ['profile', 'companies', 'users', '2fa', 'audit', 'backup'].includes(navHint.tab)) {
      setTab(navHint.tab as 'profile' | 'companies' | 'users' | '2fa' | 'audit' | 'backup');
    }
    clearNavHint();
  }, [navHint, clearNavHint]);

  useEffect(() => {
    if (tab === 'users' && activeCompanyId) {
      apiRequest<CompanyUserRow[]>('/api/company/users')
        .then(setCompanyUsers)
        .catch(() => setCompanyUsers([]));
    }
  }, [tab, activeCompanyId]);

  const auditModules = useMemo(() => {
    const mods = new Set((workspace?.auditLogs || []).map((a) => a.module).filter(Boolean));
    return ['All', ...Array.from(mods)];
  }, [workspace?.auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const logs = workspace?.auditLogs || [];
    const q = auditSearch.trim().toLowerCase();
    return logs.filter((a) => {
      if (auditModuleFilter !== 'All' && a.module !== auditModuleFilter) return false;
      if (!q) return true;
      return `${a.username} ${a.module} ${a.action} ${a.summary} ${a.record_id}`.toLowerCase().includes(q);
    });
  }, [workspace?.auditLogs, auditSearch, auditModuleFilter]);

  if (!workspace || !user) return null;

  async function handleSaveCompanyProfile(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/erp/company-profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: pName,
          legalName: pLegalName,
          gstin: pGstin,
          pan: pPan,
          stateCode: pStateCode,
          address: pAddress,
          cityStatePin: pCityStatePin,
          phone: pPhone,
          email: pEmail,
          lrPrefix: pLrPrefix,
          nextLrNumber: Number(pNextLr) || 1001,
          invoicePrefix: pInvPrefix,
          nextInvoiceNumber: Number(pNextInv) || 101,
          purchasePrefix: pPurPrefix,
          nextPurchaseNumber: Number(pNextPur) || 101,
          defaultGstRate: Number(pGstRate) || 12,
          fastagCorporateId: pFastagId,
          fastagWalletThreshold: Number(pFastagThresh) || 50000,
        }),
      });
      await refreshAuthMe();
      await refreshWorkspace();
      setFeedback({ type: 'ok', msg: 'Company profile and document numbering series updated.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to save company profile.' });
    }
  }

  async function handleCreateCompany(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiRequest<{ companyId: string }>('/api/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: cName,
          legalName: cLegalName,
          gstin: cGstin,
          stateCode: cStateCode,
          lrPrefix: cLrPrefix,
          invoicePrefix: cInvPrefix,
        }),
      });
      setCName('');
      setCLegalName('');
      setCGstin('');
      await refreshAuthMe();
      await switchCompany(res.companyId);
      setFeedback({ type: 'ok', msg: `Created isolated company '${cLegalName}' and switched active workspace.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to create company.' });
    }
  }

  async function handleAddCompanyUser(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace) return;
    setFeedback(null);
    try {
      await apiRequest('/api/company/users', {
        method: 'POST',
        body: JSON.stringify({
          username: uUsername,
          fullName: uFullName,
          email: uEmail,
          password: uPassword,
          role: uRole,
          isAgencyStaff: uAgency,
        }),
      });
      setUUsername('');
      setUFullName('');
      setUEmail('');
      setUPassword('');
      const updated = await apiRequest<CompanyUserRow[]>('/api/company/users');
      setCompanyUsers(updated);
      setFeedback({ type: 'ok', msg: `User assigned to ${workspace.company.name} with role ${uRole}.` });
      await refreshWorkspace();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to assign user.' });
    }
  }

  async function handleStart2fa() {
    setFeedback(null);
    try {
      const res = await apiRequest<{ secret: string; qrDataUrl: string }>('/api/auth/2fa/enroll', { method: 'POST' });
      setTotpEnroll(res);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Unable to generate 2FA QR.' });
    }
  }

  async function handleEnable2fa(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/auth/2fa/verify-enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpVerifyCode }),
      });
      setTotpEnroll(null);
      setTotpVerifyCode('');
      await refreshAuthMe();
      setFeedback({ type: 'ok', msg: 'Two-factor authentication enabled on your account.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Invalid 2FA verification code.' });
    }
  }

  async function handleDisable2fa(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ password: disablePwd }),
      });
      setDisablePwd('');
      await refreshAuthMe();
      setFeedback({ type: 'ok', msg: 'Two-factor authentication disabled.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to disable 2FA.' });
    }
  }

  async function handleExportBackup() {
    if (!workspace) return;
    setFeedback(null);
    try {
      const snapshot = await apiRequest<Record<string, unknown>>('/api/erp/backup/export');
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `erp_backup_${workspace.company.id}_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback({ type: 'ok', msg: 'Company database JSON backup downloaded.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Backup export failed.' });
    }
  }

  async function handleRestoreBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !workspace) return;
    setFeedback(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      await apiRequest('/api/erp/backup/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      setFeedback({ type: 'ok', msg: `Restored backup snapshot into ${workspace.company.name}.` });
      await refreshWorkspace();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Backup restore failed.' });
    }
    e.target.value = '';
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { id: 'profile', label: 'Profile & Document Series' },
          { id: 'companies', label: 'Multi-Company Setup' },
          { id: 'users', label: 'Users & Permissions' },
          { id: '2fa', label: 'Two-Factor Auth (2FA)' },
          { id: 'audit', label: `Audit Logs (${workspace.auditLogs.length})` },
          { id: 'backup', label: 'Backup & Recovery' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as 'profile' | 'companies' | 'users' | '2fa' | 'audit' | 'backup')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
              tab === t.id ? 'bg-white text-slate-900' : 'text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium ${
            feedback.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {tab === 'profile' && (
        <form onSubmit={handleSaveCompanyProfile} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              <FileCog className="w-4 h-4 text-[#6b1422]" />
              <span>Company Profile, Statutory Details &amp; Document Series Format</span>
            </h2>
            <p className="text-xs text-slate-500">
              Configure billing letterhead, GST/PAN, automatic LR/Invoice/Purchase Bill series numbering, and FASTag pool thresholds.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Display Name *</label>
              <input type="text" required value={pName} onChange={(e) => setPName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Registered Legal Name *</label>
              <input type="text" required value={pLegalName} onChange={(e) => setPLegalName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
              <input type="text" value={pGstin} onChange={(e) => setPGstin(e.target.value.toUpperCase())} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg uppercase" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">PAN</label>
              <input type="text" value={pPan} onChange={(e) => setPPan(e.target.value.toUpperCase())} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg uppercase" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">State Code</label>
              <input type="text" value={pStateCode} onChange={(e) => setPStateCode(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Registered Address</label>
              <input type="text" value={pAddress} onChange={(e) => setPAddress(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City, State &amp; PIN</label>
              <input type="text" value={pCityStatePin} onChange={(e) => setPCityStatePin(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input type="text" value={pPhone} onChange={(e) => setPPhone(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input type="email" value={pEmail} onChange={(e) => setPEmail(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default GST Rate (%)</label>
              <input type="number" step="0.5" value={pGstRate} onChange={(e) => setPGstRate(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-3">Document Series Format &amp; Next Auto Numbers</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">LR Prefix</label>
                <input type="text" value={pLrPrefix} onChange={(e) => setPLrPrefix(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Next LR No.</label>
                <input type="number" min="1" value={pNextLr} onChange={(e) => setPNextLr(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Prefix</label>
                <input type="text" value={pInvPrefix} onChange={(e) => setPInvPrefix(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Next Invoice No.</label>
                <input type="number" min="1" value={pNextInv} onChange={(e) => setPNextInv(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Prefix</label>
                <input type="text" value={pPurPrefix} onChange={(e) => setPPurPrefix(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Next Purchase No.</label>
                <input type="number" min="1" value={pNextPur} onChange={(e) => setPNextPur(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">FASTag Corporate ID</label>
                <input type="text" value={pFastagId} onChange={(e) => setPFastagId(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">FASTag Low-Balance Alert (₹)</label>
                <input type="number" value={pFastagThresh} onChange={(e) => setPFastagThresh(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div className="flex items-end">
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 w-full font-mono">
                  Next: {pLrPrefix}/{pNextLr} · {pInvPrefix}/{pNextInv} · {pPurPrefix}/{pNextPur}
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button type="submit" className="px-5 py-2 bg-[#6b1422] hover:bg-[#4f0d18] text-white text-xs font-semibold rounded-lg">
              Save Profile &amp; Series Settings
            </button>
          </div>
        </form>
      )}

      {tab === 'companies' && (
        <form onSubmit={handleCreateCompany} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#6b1422]" />
            <span>Onboard New Transport Company Tenant</span>
          </h2>
          <p className="text-xs text-slate-500">
            Each company gets its own isolated fleet, LRs, parties, Chart of Accounts, FASTag wallet, documents, and audit trail.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <input type="text" required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Short Name (e.g. Kutch Chem Movers)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input type="text" required value={cLegalName} onChange={(e) => setCLegalName(e.target.value)} placeholder="Registered Legal Name" className="px-3 py-2 text-sm border border-slate-300 rounded-lg sm:col-span-2" />
            <input type="text" value={cGstin} onChange={(e) => setCGstin(e.target.value)} placeholder="Company GSTIN" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg uppercase" />
            <input type="text" value={cStateCode} onChange={(e) => setCStateCode(e.target.value)} placeholder="State Code (24)" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            <div className="flex gap-2">
              <input type="text" value={cLrPrefix} onChange={(e) => setCLrPrefix(e.target.value)} placeholder="LR Prefix" className="w-1/2 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              <input type="text" value={cInvPrefix} onChange={(e) => setCInvPrefix(e.target.value)} placeholder="Inv Prefix" className="w-1/2 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
          </div>
          <button type="submit" className="px-5 py-2 bg-[#6b1422] hover:bg-[#4f0d18] text-white text-xs font-semibold rounded-lg">
            Create Isolated Transport Company
          </button>
        </form>
      )}

      {tab === 'users' && (
        <div className="space-y-6">
          <form onSubmit={handleAddCompanyUser} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#6b1422]" />
              <span>Add / Assign User to {workspace.company.name}</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <input type="text" required value={uUsername} onChange={(e) => setUUsername(e.target.value)} placeholder="Username (lowercase)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input type="text" value={uFullName} onChange={(e) => setUFullName(e.target.value)} placeholder="Full Name" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input type="email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} placeholder="Email" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input type="password" value={uPassword} onChange={(e) => setUPassword(e.target.value)} placeholder="Strong Password (new users)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <select value={uRole} onChange={(e) => setURole(e.target.value as CompanyRole)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg">
                <option value="CompanyOwner">Company Owner</option>
                <option value="Manager">Operations Manager</option>
                <option value="Accountant">Accountant</option>
                <option value="Operator">LR / Dispatch Operator</option>
                <option value="BackOfficeAgent">Back-Office Service Agent</option>
                <option value="Viewer">Read-Only Viewer</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={uAgency} onChange={(e) => setUAgency(e.target.checked)} />
                <span>Centralized Back-Office Staff</span>
              </label>
            </div>
            <button type="submit" className="px-5 py-2 bg-[#6b1422] hover:bg-[#4f0d18] text-white text-xs font-semibold rounded-lg">
              Save Company Role &amp; Access
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Username</th>
                  <th className="py-2.5 px-3 font-semibold">Full Name</th>
                  <th className="py-2.5 px-3 font-semibold">Company Role</th>
                  <th className="py-2.5 px-3 font-semibold">2FA</th>
                  <th className="py-2.5 px-3 font-semibold">Staff Type</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companyUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 px-3 font-mono font-semibold">{u.username}</td>
                    <td className="py-2.5 px-3">{u.full_name}</td>
                    <td className="py-2.5 px-3 font-medium">{u.company_role}</td>
                    <td className="py-2.5 px-3">{u.totp_enabled ? 'Enabled' : 'Off'}</td>
                    <td className="py-2.5 px-3">{u.is_agency_staff ? 'Managed Back-Office' : 'Company Staff'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === '2fa' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 max-w-xl space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#6b1422]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Two-Factor Authentication (TOTP Authenticator)
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            Status for <span className="font-mono font-semibold">{user.username}</span>:{' '}
            <span className={user.totpEnabled ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
              {user.totpEnabled ? 'Enabled' : 'Not Enabled'}
            </span>
          </p>

          {!user.totpEnabled ? (
            <div className="space-y-4">
              {!totpEnroll ? (
                <button type="button" onClick={() => void handleStart2fa()} className="px-4 py-2 bg-[#6b1422] text-white text-xs font-semibold rounded-lg">
                  Generate Authenticator QR Code
                </button>
              ) : (
                <form onSubmit={handleEnable2fa} className="space-y-4 border-t border-slate-100 pt-4">
                  <div className="flex flex-wrap items-center gap-4">
                    <img src={totpEnroll.qrDataUrl} alt="2FA QR Code" className="w-40 h-40 border border-slate-200 rounded-lg" />
                    <div className="space-y-2 text-xs">
                      <div className="font-semibold text-slate-900">Scan with Google Authenticator or Authy</div>
                      <div className="text-slate-600">Manual Key: <span className="font-mono font-semibold select-all">{totpEnroll.secret}</span></div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={totpVerifyCode}
                      onChange={(e) => setTotpVerifyCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter 6-digit code"
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <button type="submit" className="px-4 py-2 bg-[#6b1422] text-white text-xs font-semibold rounded-lg">
                      Verify &amp; Activate 2FA
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleDisable2fa} className="space-y-3 border-t border-slate-100 pt-4">
              <label className="block text-xs font-medium text-slate-700">Confirm Current Password to Disable 2FA</label>
              <div className="flex gap-2">
                <input type="password" required value={disablePwd} onChange={(e) => setDisablePwd(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg flex-1" />
                <button type="submit" className="px-4 py-2 border border-red-300 text-red-700 text-xs font-semibold rounded-lg hover:bg-red-50">
                  Disable 2FA
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="font-display text-sm font-semibold text-slate-900">Activity &amp; Security Log List ({filteredAuditLogs.length})</div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={auditModuleFilter}
                onChange={(e) => setAuditModuleFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              >
                {auditModules.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search user, action, summary..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-60"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                  <th className="py-2.5 px-3 font-semibold">User &amp; Role</th>
                  <th className="py-2.5 px-3 font-semibold">Module / Action</th>
                  <th className="py-2.5 px-3 font-semibold">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAuditLogs.map((a) => (
                  <tr key={a.id} onClick={() => setInspectAudit(a)} className="cursor-pointer hover:bg-slate-50 transition-colors">
                    <td className="py-2 px-3 font-mono whitespace-nowrap">{formatDateIN(a.created_at)} {a.created_at.slice(11, 19)}</td>
                    <td className="py-2 px-3">{a.username} · {a.role}</td>
                    <td className="py-2 px-3 font-mono">{a.module} / {a.action}</td>
                    <td className="py-2 px-3 text-slate-700">{a.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'backup' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Database Backup &amp; Recovery ({workspace.company.name})
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Download an isolated snapshot of all masters, LRs, unloadings, billing, double-entry vouchers, FASTag transactions, and service tasks for this company, or restore from a previous snapshot.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#6b1422] hover:bg-[#4f0d18] text-white text-xs font-semibold rounded-lg"
            >
              <Download className="w-4 h-4" />
              <span>Download Company JSON Backup</span>
            </button>
            <label className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Restore Company Snapshot</span>
              <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => void handleRestoreBackup(e)} />
            </label>
          </div>
        </div>
      )}

      {inspectAudit && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" onClick={() => setInspectAudit(null)}>
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">{inspectAudit.module} · {inspectAudit.action}</h3>
                <p className="text-xs text-slate-500 font-mono">{formatDateIN(inspectAudit.created_at)} {inspectAudit.created_at.slice(11, 19)}</p>
              </div>
              <button type="button" onClick={() => setInspectAudit(null)} className="p-1 text-slate-500 hover:bg-slate-100 rounded"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><div className="text-slate-500">User</div><div className="font-mono font-semibold">{inspectAudit.username}</div></div>
              <div><div className="text-slate-500">Role</div><div className="font-semibold">{inspectAudit.role}</div></div>
              <div className="col-span-2"><div className="text-slate-500">Record Reference</div><div className="font-mono">{inspectAudit.record_id || '-'}</div></div>
            </div>
            <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700">{inspectAudit.summary}</div>
          </div>
        </div>
      )}
    </div>
  );
}
