import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Printer, Search, Trash2, X } from 'lucide-react';
import {
  apiRequest,
  CsvColumnDef,
  exportStructuredCsv,
  formatCustomFieldCellValue,
  formatINR,
  getCustomFieldCsvValue,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { ConfirmModal } from './ConfirmModal';
import { AiOcrButton, AiOcrScannerModal, OcrExtractedRecord } from './AiOcrScannerModal';
import { SearchableSelect } from './SearchableSelect';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import { getCompanyBranding } from '../lib/branding';
import { QuickAddMasterModal } from './QuickAddMasterModal';
import { ListColumnCustomizer } from './ListColumnCustomizer';

export interface CustomerRow {
  id: number;
  customerName: string;
  companyName: string;
  gstin: string | null;
  pan: string | null;
  address: string | null;
  billingAddress: string | null;
  contactPerson: string | null;
  mobile: string;
  email: string | null;
  paymentTermsDays: number;
  creditLimit: string;
  openingBalance: string;
  balanceType: 'dr' | 'cr';
  status: 'active' | 'inactive';
  customFields?: Record<string, unknown> | null;
}

export interface PartyRow {
  id: number;
  partyType: 'consignor' | 'consignee' | 'both';
  name: string;
  gstin: string | null;
  address: string | null;
  city: string | null;
  contactPerson: string | null;
  mobile: string | null;
  linkedCustomerId: number | null;
  billingMode: 'billed_to_customer' | 'billed_to_consignor' | 'billed_to_consignee' | 'to_pay';
  status: 'active' | 'inactive';
  customFields?: Record<string, unknown> | null;
}

const emptyCustomer = {
  customerName: '',
  companyName: '',
  gstin: '',
  pan: '',
  address: '',
  billingAddress: '',
  contactPerson: '',
  mobile: '',
  email: '',
  paymentTermsDays: 30,
  creditLimit: '500000',
  openingBalance: '0',
  balanceType: 'dr' as 'dr' | 'cr',
  status: 'active' as 'active' | 'inactive',
};

const emptyParty = {
  partyType: 'both' as 'consignor' | 'consignee' | 'both',
  name: '',
  gstin: '',
  address: '',
  city: '',
  contactPerson: '',
  mobile: '',
  linkedCustomerId: '' as string | number,
  billingMode: 'billed_to_customer' as PartyRow['billingMode'],
  status: 'active' as 'active' | 'inactive',
};

export function CustomersMasterView({ initialMode = 'customers' }: { initialMode?: 'customers' | 'parties' }) {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const customerTemplate = getModuleConfig('customer_master');
  const partyTemplate = getModuleConfig('consignor_consignee');
  const visibleCustomerCols = useMemo(
    () => getListColumns('customer_master').filter((c) => c.visible),
    [getListColumns]
  );
  const visiblePartyCols = useMemo(
    () => getListColumns('consignor_consignee').filter((c) => c.visible),
    [getListColumns]
  );
  const branding = useMemo(
    () => (erp?.activeCompany.id ? getCompanyBranding(erp.activeCompany.id) : {}),
    [erp?.activeCompany.id]
  );

  const [mode, setMode] = useState<'customers' | 'parties'>(initialMode);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [parties, setParties] = useState<PartyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [customerForm, setCustomerForm] = useState(emptyCustomer);
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({});
  const [partyForm, setPartyForm] = useState(emptyParty);
  const [partyCustomFields, setPartyCustomFields] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; name: string; kind: 'customers' | 'parties' } | null>(null);
  const [printCustomer, setPrintCustomer] = useState<CustomerRow | null>(null);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrBanner, setOcrBanner] = useState<string | null>(null);
  const [quickAddCustomerSearch, setQuickAddCustomerSearch] = useState<string | undefined>(undefined);
  const [quickAddCustomerOpen, setQuickAddCustomerOpen] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [cRes, pRes] = await Promise.all([
        apiRequest<CustomerRow[]>('/api/masters/customers'),
        apiRequest<PartyRow[]>('/api/masters/parties'),
      ]);
      setCustomers(cRes);
      setParties(pRes);
    } catch (err: any) {
      setFormError(err?.message || 'Failed to load masters');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  // Keyboard shortcut Alt+N for fast ERP entry
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'n' && hasPermission('masters.write')) {
        e.preventDefault();
        openCreate();
      } else if (e.key === 'Escape' && drawerOpen) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c.customerName])), [customers]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.customerName.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        (c.gstin || '').toLowerCase().includes(q) ||
        c.mobile.includes(q)
      );
    });
  }, [customers, search, statusFilter]);

  const filteredParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.gstin || '').toLowerCase().includes(q) ||
        (p.city || '').toLowerCase().includes(q)
      );
    });
  }, [parties, search, statusFilter]);

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: c.gstin || c.companyName || undefined,
      })),
    [customers]
  );

  const openCreate = () => {
    setEditingId(null);
    setFormError(null);
    setOcrBanner(null);
    setCustomFields({});
    setPartyCustomFields({});
    setCustomerForm(emptyCustomer);
    setPartyForm(emptyParty);
    setDrawerOpen(true);
  };

  const openEditCustomer = (row: CustomerRow) => {
    setMode('customers');
    setEditingId(row.id);
    setFormError(null);
    setOcrBanner(null);
    setCustomFields(row.customFields && typeof row.customFields === 'object' ? row.customFields : {});
    setCustomerForm({
      customerName: row.customerName,
      companyName: row.companyName,
      gstin: row.gstin || '',
      pan: row.pan || '',
      address: row.address || '',
      billingAddress: row.billingAddress || '',
      contactPerson: row.contactPerson || '',
      mobile: row.mobile,
      email: row.email || '',
      paymentTermsDays: row.paymentTermsDays,
      creditLimit: row.creditLimit,
      openingBalance: row.openingBalance,
      balanceType: row.balanceType,
      status: row.status,
    });
    setDrawerOpen(true);
  };

  const openEditParty = (row: PartyRow) => {
    setMode('parties');
    setEditingId(row.id);
    setFormError(null);
    setOcrBanner(null);
    setPartyCustomFields(row.customFields && typeof row.customFields === 'object' ? row.customFields : {});
    setPartyForm({
      partyType: row.partyType,
      name: row.name,
      gstin: row.gstin || '',
      address: row.address || '',
      city: row.city || '',
      contactPerson: row.contactPerson || '',
      mobile: row.mobile || '',
      linkedCustomerId: row.linkedCustomerId || '',
      billingMode: row.billingMode,
      status: row.status,
    });
    setDrawerOpen(true);
  };

  const applyOcrCustomer = (rec: OcrExtractedRecord) => {
    const f = rec.fields || {};
    const m = rec.matchedMasters || {};
    const gstin = f.gstin ? String(f.gstin).toUpperCase() : '';
    const derivedPan = f.pan ? String(f.pan).toUpperCase() : gstin.length >= 12 ? gstin.slice(2, 12) : '';

    if (mode === 'customers') {
      setCustomerForm((prev) => ({
        ...prev,
        customerName: f.customerName ? String(f.customerName) : f.companyName ? String(f.companyName) : prev.customerName,
        companyName: f.companyName ? String(f.companyName) : f.customerName ? String(f.customerName) : prev.companyName,
        gstin: gstin || prev.gstin,
        pan: derivedPan || prev.pan,
        address: f.address ? String(f.address) : prev.address,
        billingAddress: f.billingAddress ? String(f.billingAddress) : f.address ? String(f.address) : prev.billingAddress,
        contactPerson: f.contactPerson ? String(f.contactPerson) : prev.contactPerson,
        mobile: f.mobile ? String(f.mobile) : prev.mobile,
        email: f.email ? String(f.email) : prev.email,
        paymentTermsDays: f.paymentTermsDays ? Number(f.paymentTermsDays) || prev.paymentTermsDays : prev.paymentTermsDays,
      }));
    } else {
      setPartyForm((prev) => ({
        ...prev,
        name: f.customerName ? String(f.customerName) : f.companyName ? String(f.companyName) : prev.name,
        gstin: gstin || prev.gstin,
        address: f.address ? String(f.address) : prev.address,
        contactPerson: f.contactPerson ? String(f.contactPerson) : prev.contactPerson,
        mobile: f.mobile ? String(f.mobile) : prev.mobile,
        linkedCustomerId: m.customer?.id ? String(m.customer.id) : prev.linkedCustomerId,
      }));
    }

    setOcrBanner(
      m.customer?.label
        ? `AI OCR applied from ${rec.sourceFileName} · Matched existing customer: ${m.customer.label}`
        : `AI OCR applied from ${rec.sourceFileName}. Review extracted GSTIN and address before saving.`
    );
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setFormError(null);
      if (mode === 'customers') {
        const payload = {
          ...customerForm,
          companyName: customerForm.companyName.trim() || customerForm.customerName.trim(),
          billingAddress: customerForm.billingAddress.trim() || customerForm.address.trim(),
          customFields,
        };
        if (editingId) {
          await apiRequest(`/api/masters/customers/${editingId}`, { method: 'PUT', body: payload });
        } else {
          await apiRequest('/api/masters/customers', { method: 'POST', body: payload });
        }
      } else {
        const payload = {
          ...partyForm,
          linkedCustomerId: partyForm.linkedCustomerId ? Number(partyForm.linkedCustomerId) : null,
          customFields: partyCustomFields,
        };
        if (editingId) {
          await apiRequest(`/api/masters/parties/${editingId}`, { method: 'PUT', body: payload });
        } else {
          await apiRequest('/api/masters/parties', { method: 'POST', body: payload });
        }
      }
      setDrawerOpen(false);
      await loadData();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save record');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setSaving(true);
      await apiRequest(`/api/masters/${deleteTarget.kind}/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData();
    } catch (err: any) {
      setFormError(err?.message || 'Delete failed');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleExportMasterCsv = () => {
    if (mode === 'customers') {
      const csvCols: CsvColumnDef<CustomerRow>[] = [];
      for (const col of visibleCustomerCols) {
        switch (col.key) {
          case 'customerCompany':
            csvCols.push(
              { label: 'Customer Name', value: (c) => c.customerName },
              { label: 'Legal Company Name', value: (c) => c.companyName }
            );
            break;
          case 'gstinPan':
            csvCols.push(
              { label: 'GSTIN', value: (c) => c.gstin || '' },
              { label: 'PAN', value: (c) => c.pan || '' }
            );
            break;
          case 'contact':
            csvCols.push(
              { label: 'Contact Person', value: (c) => c.contactPerson || '' },
              { label: 'Mobile', value: (c) => c.mobile },
              { label: 'Email', value: (c) => c.email || '' }
            );
            break;
          case 'termsLimit':
            csvCols.push(
              { label: 'Credit Limit (₹)', value: (c) => c.creditLimit },
              { label: 'Payment Terms (Days)', value: (c) => c.paymentTermsDays }
            );
            break;
          case 'openingBalance':
            csvCols.push(
              { label: 'Opening Balance (₹)', value: (c) => c.openingBalance },
              { label: 'Dr / Cr', value: (c) => c.balanceType.toUpperCase() }
            );
            break;
          case 'billingAddress':
            csvCols.push({ label: col.label, value: (c) => c.billingAddress || c.address || '' });
            break;
          case 'status':
            csvCols.push({ label: col.label, value: (c) => c.status });
            break;
          default:
            if (col.isCustom || col.key.startsWith('cf_')) {
              csvCols.push({
                key: col.key,
                label: col.label,
                value: (c) => getCustomFieldCsvValue(c.customFields, col.key),
              });
            }
            break;
        }
      }
      exportStructuredCsv('customer_master', filteredCustomers as any[], csvCols as any[]);
    } else {
      const csvCols: CsvColumnDef<PartyRow>[] = [];
      for (const col of visiblePartyCols) {
        switch (col.key) {
          case 'name':
            csvCols.push(
              { label: 'Party Name', value: (p) => p.name },
              { label: 'Address', value: (p) => p.address || '' }
            );
            break;
          case 'roleCity':
            csvCols.push(
              { label: 'Party Type', value: (p) => p.partyType },
              { label: 'City', value: (p) => p.city || '' }
            );
            break;
          case 'gstin':
            csvCols.push({ label: col.label, value: (p) => p.gstin || '' });
            break;
          case 'linkedCustomer':
            csvCols.push({
              label: col.label,
              value: (p) => (p.linkedCustomerId ? customerMap.get(p.linkedCustomerId) || '' : 'Unlinked'),
            });
            break;
          case 'billingMode':
            csvCols.push({ label: col.label, value: (p) => p.billingMode.replace(/_/g, ' ') });
            break;
          case 'contact':
            csvCols.push(
              { label: 'Contact Person', value: (p) => p.contactPerson || '' },
              { label: 'Mobile', value: (p) => p.mobile || '' }
            );
            break;
          case 'status':
            csvCols.push({ label: col.label, value: (p) => p.status });
            break;
          default:
            if (col.isCustom || col.key.startsWith('cf_')) {
              csvCols.push({
                key: col.key,
                label: col.label,
                value: (p) => getCustomFieldCsvValue(p.customFields, col.key),
              });
            }
            break;
        }
      }
      exportStructuredCsv('consignors_consignees', filteredParties as any[], csvCols as any[]);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {mode === 'customers' ? 'Customer Master' : 'Consignor & Consignee Master'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Duplicate detection active on Name, GSTIN, and Mobile · Press Alt+N for quick entry
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setMode('customers')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'customers' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Customers ({customers.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('parties')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'parties' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Consignors & Consignees ({parties.length})
            </button>
          </div>
          <ListColumnCustomizer moduleKey={mode === 'customers' ? 'customer_master' : 'consignor_consignee'} />
          <button
            type="button"
            onClick={handleExportMasterCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {hasPermission('masters.write') && (
            <>
              <AiOcrButton
                label="AI OCR GST / Bill"
                onClick={() => {
                  if (!drawerOpen) {
                    setEditingId(null);
                    setCustomerForm(emptyCustomer);
                    setPartyForm(emptyParty);
                  }
                  setOcrOpen(true);
                }}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{mode === 'customers' ? 'New Customer' : 'New Party'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {formError && !drawerOpen && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
          <span>{formError}</span>
          <button type="button" onClick={() => setFormError(null)} className="text-red-500 hover:text-red-700 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-lg border border-slate-200">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              mode === 'customers'
                ? 'Search by customer, company, GSTIN, or mobile...'
                : 'Search by party name, city, or GSTIN...'
            }
            className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(['all', 'active', 'inactive'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 text-xs font-medium rounded capitalize cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-lg bg-white border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          {mode === 'customers' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  {visibleCustomerCols.map((col, idx) => (
                    <th
                      key={col.key}
                      className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={visibleCustomerCols.length + 1} className="py-8 text-center text-slate-400">
                      Loading customers...
                    </td>
                  </tr>
                ) : filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={visibleCustomerCols.length + 1} className="py-10 text-center text-slate-500">
                      No customers found. Click &ldquo;New Customer&rdquo; to register your first client account.
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((c) => {
                    const renderCustomerCell = (col: (typeof visibleCustomerCols)[number], idx: number) => {
                      const colKey = col.key;
                      const pad = idx === 0 ? 'px-4' : 'px-3';
                      switch (colKey) {
                        case 'customerCompany':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad}`}>
                              <div className="font-semibold text-slate-900">{c.customerName}</div>
                              <div className="text-slate-500">{c.companyName}</div>
                            </td>
                          );
                        case 'gstinPan':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700`}>
                              <div>{c.gstin || 'Unregistered'}</div>
                              {c.pan && <div className="text-slate-400">PAN {c.pan}</div>}
                            </td>
                          );
                        case 'contact':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad}`}>
                              <div className="text-slate-800">{c.contactPerson || '-'}</div>
                              <div className="font-mono text-slate-500">{c.mobile}</div>
                            </td>
                          );
                        case 'termsLimit':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums`}>
                              <div className="text-slate-900">{formatINR(c.creditLimit)}</div>
                              <div className="text-slate-500">{c.paymentTermsDays} days</div>
                            </td>
                          );
                        case 'openingBalance':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-900`}>
                              {formatINR(c.openingBalance)} {c.balanceType.toUpperCase()}
                            </td>
                          );
                        case 'billingAddress':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-slate-600 max-w-xs truncate`}>
                              {c.billingAddress || c.address || '-'}
                            </td>
                          );
                        case 'status':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad}`}>
                              <span className={c.status === 'active' ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                                {c.status === 'active' ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                          );
                        default:
                          return (
                            <td
                              key={colKey}
                              className={`py-2.5 ${pad} text-slate-700 ${
                                col.align === 'right'
                                  ? 'text-right font-mono tabular-nums'
                                  : col.align === 'center'
                                  ? 'text-center'
                                  : ''
                              }`}
                            >
                              {formatCustomFieldCellValue(c.customFields?.[colKey])}
                            </td>
                          );
                      }
                    };
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/80">
                        {visibleCustomerCols.map((col, idx) => renderCustomerCell(col, idx))}
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPrintCustomer(c)}
                            className="p-1.5 text-slate-500 hover:text-indigo-700 cursor-pointer"
                            title="Print customer profile"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {hasPermission('masters.write') && (
                            <button
                              type="button"
                              onClick={() => openEditCustomer(c)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer"
                              title="Edit customer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {hasPermission('masters.delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ id: c.id, name: c.customerName, kind: 'customers' })}
                              className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer"
                              title="Delete customer"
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
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  {visiblePartyCols.map((col, idx) => (
                    <th
                      key={col.key}
                      className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={visiblePartyCols.length + 1} className="py-8 text-center text-slate-400">
                      Loading parties...
                    </td>
                  </tr>
                ) : filteredParties.length === 0 ? (
                  <tr>
                    <td colSpan={visiblePartyCols.length + 1} className="py-10 text-center text-slate-500">
                      No consignors or consignees registered yet.
                    </td>
                  </tr>
                ) : (
                  filteredParties.map((p) => {
                    const renderPartyCell = (col: (typeof visiblePartyCols)[number], idx: number) => {
                      const colKey = col.key;
                      const pad = idx === 0 ? 'px-4' : 'px-3';
                      switch (colKey) {
                        case 'name':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad}`}>
                              <div className="font-semibold text-slate-900">{p.name}</div>
                              <div className="text-slate-500">
                                {p.contactPerson || '-'} · {p.mobile || '-'}
                              </div>
                            </td>
                          );
                        case 'roleCity':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} capitalize text-slate-700`}>
                              {p.partyType} · {p.city || '-'}
                            </td>
                          );
                        case 'gstin':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700`}>
                              {p.gstin || '-'}
                            </td>
                          );
                        case 'linkedCustomer':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-slate-700`}>
                              {p.linkedCustomerId ? customerMap.get(p.linkedCustomerId) || `#${p.linkedCustomerId}` : 'Unlinked'}
                            </td>
                          );
                        case 'billingMode':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-slate-600`}>
                              {p.billingMode.replace(/_/g, ' ')}
                            </td>
                          );
                        case 'contact':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700`}>
                              {p.mobile || p.contactPerson || '-'}
                            </td>
                          );
                        case 'status':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} capitalize font-medium text-slate-700`}>
                              {p.status}
                            </td>
                          );
                        default:
                          return (
                            <td
                              key={colKey}
                              className={`py-2.5 ${pad} text-slate-700 ${
                                col.align === 'right'
                                  ? 'text-right font-mono tabular-nums'
                                  : col.align === 'center'
                                  ? 'text-center'
                                  : ''
                              }`}
                            >
                              {formatCustomFieldCellValue(p.customFields?.[colKey])}
                            </td>
                          );
                      }
                    };
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/80">
                        {visiblePartyCols.map((col, idx) => renderPartyCell(col, idx))}
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {hasPermission('masters.write') && (
                            <button
                              type="button"
                              onClick={() => openEditParty(p)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {hasPermission('masters.delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ id: p.id, name: p.name, kind: 'parties' })}
                              className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer"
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
          )}
        </div>
      </div>

      {/* Slide-Over Entry Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto border-l border-slate-200 p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editingId
                  ? mode === 'customers'
                    ? 'Edit Customer'
                    : 'Edit Consignor / Consignee'
                  : mode === 'customers'
                  ? 'Register New Customer'
                  : 'Register Consignor / Consignee'}
              </h2>
              <div className="flex items-center gap-2">
                <AiOcrButton compact label="AI OCR GST" onClick={() => setOcrOpen(true)} />
                <button type="button" onClick={() => setDrawerOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {ocrBanner && (
              <div className="mt-4 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-800 flex items-center justify-between gap-2">
                <span>{ocrBanner}</span>
                <button type="button" onClick={() => setOcrBanner(null)} className="text-indigo-500 hover:text-indigo-800 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {formError && (
              <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {formError}
              </div>
            )}

            <form onSubmit={handleSave} className="mt-5 space-y-4 flex-1">
              {mode === 'customers' ? (
                <DynamicFieldsGrid
                  config={editingId ? customerTemplate.editConfig : customerTemplate.entryConfig}
                  customFields={customFields}
                  onCustomFieldChange={(key, val) => setCustomFields((prev) => ({ ...prev, [key]: val }))}
                  renderField={({ field, inputClassName, style }) => {
                    switch (field.key) {
                      case 'customerName':
                        return (
                          <input
                            required={field.required}
                            value={customerForm.customerName}
                            onChange={(e) => setCustomerForm({ ...customerForm, customerName: e.target.value })}
                            style={style}
                            className={inputClassName}
                            placeholder={field.placeholder || 'e.g. Bharat Petrochem Logistics'}
                          />
                        );
                      case 'companyName':
                        return (
                          <input
                            required={field.required}
                            value={customerForm.companyName}
                            onChange={(e) => setCustomerForm({ ...customerForm, companyName: e.target.value })}
                            style={style}
                            className={inputClassName}
                            placeholder={field.placeholder || 'e.g. Bharat Petrochem Industries Ltd.'}
                          />
                        );
                      case 'gstin':
                        return (
                          <input
                            value={customerForm.gstin}
                            onChange={(e) => {
                              const val = e.target.value.toUpperCase();
                              setCustomerForm({
                                ...customerForm,
                                gstin: val,
                                pan: val.length >= 12 && !customerForm.pan ? val.slice(2, 12) : customerForm.pan,
                              });
                            }}
                            style={style}
                            className={`${inputClassName} font-mono uppercase`}
                            placeholder={field.placeholder || '27AAACB4192D1Z4'}
                          />
                        );
                      case 'pan':
                        return (
                          <input
                            value={customerForm.pan}
                            onChange={(e) => setCustomerForm({ ...customerForm, pan: e.target.value.toUpperCase() })}
                            style={style}
                            className={`${inputClassName} font-mono uppercase`}
                            placeholder="AAACB4192D"
                          />
                        );
                      case 'contactPerson':
                        return (
                          <input
                            value={customerForm.contactPerson}
                            onChange={(e) => setCustomerForm({ ...customerForm, contactPerson: e.target.value })}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'mobile':
                        return (
                          <input
                            required={field.required}
                            value={customerForm.mobile}
                            onChange={(e) => setCustomerForm({ ...customerForm, mobile: e.target.value })}
                            style={style}
                            className={`${inputClassName} font-mono`}
                            placeholder="9820145120"
                          />
                        );
                      case 'email':
                        return (
                          <input
                            type="email"
                            value={customerForm.email}
                            onChange={(e) => setCustomerForm({ ...customerForm, email: e.target.value })}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'address':
                        return (
                          <textarea
                            rows={2}
                            value={customerForm.address}
                            onChange={(e) => setCustomerForm({ ...customerForm, address: e.target.value })}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'billingAddress':
                        return (
                          <textarea
                            rows={2}
                            value={customerForm.billingAddress}
                            onChange={(e) => setCustomerForm({ ...customerForm, billingAddress: e.target.value })}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'paymentTermsDays':
                        return (
                          <input
                            type="number"
                            min={0}
                            value={customerForm.paymentTermsDays}
                            onChange={(e) => setCustomerForm({ ...customerForm, paymentTermsDays: Number(e.target.value) })}
                            style={style}
                            className={`${inputClassName} font-mono`}
                          />
                        );
                      case 'creditLimit':
                        return (
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={customerForm.creditLimit}
                            onChange={(e) => setCustomerForm({ ...customerForm, creditLimit: e.target.value })}
                            style={style}
                            className={`${inputClassName} font-mono`}
                          />
                        );
                      case 'openingBalance':
                        return (
                          <input
                            type="number"
                            step="0.01"
                            value={customerForm.openingBalance}
                            onChange={(e) => setCustomerForm({ ...customerForm, openingBalance: e.target.value })}
                            style={style}
                            className={`${inputClassName} font-mono`}
                          />
                        );
                      case 'balanceType':
                        return (
                          <select
                            value={customerForm.balanceType}
                            onChange={(e) => setCustomerForm({ ...customerForm, balanceType: e.target.value as 'dr' | 'cr' })}
                            style={style}
                            className={inputClassName}
                          >
                            <option value="dr">Dr (Receivable)</option>
                            <option value="cr">Cr (Advance)</option>
                          </select>
                        );
                      case 'status':
                        return (
                          <select
                            value={customerForm.status}
                            onChange={(e) => setCustomerForm({ ...customerForm, status: e.target.value as 'active' | 'inactive' })}
                            style={style}
                            className={inputClassName}
                          >
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                          </select>
                        );
                      default:
                        return null;
                    }
                  }}
                />
              ) : (
                <DynamicFieldsGrid
                  config={editingId ? partyTemplate.editConfig : partyTemplate.entryConfig}
                  customFields={partyCustomFields}
                  onCustomFieldChange={(key, val) => setPartyCustomFields((prev) => ({ ...prev, [key]: val }))}
                  renderField={({ field, inputClassName, style }) => {
                    switch (field.key) {
                      case 'name':
                        return (
                          <input
                            required={field.required}
                            value={partyForm.name}
                            onChange={(e) => setPartyForm({ ...partyForm, name: e.target.value })}
                            placeholder={field.placeholder || 'Party / Factory Name'}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'partyType':
                        return (
                          <select
                            value={partyForm.partyType}
                            onChange={(e) => setPartyForm({ ...partyForm, partyType: e.target.value as any })}
                            style={style}
                            className={inputClassName}
                          >
                            <option value="both">Both Consignor &amp; Consignee</option>
                            <option value="consignor">Consignor Only</option>
                            <option value="consignee">Consignee Only</option>
                          </select>
                        );
                      case 'gstin':
                        return (
                          <input
                            value={partyForm.gstin}
                            onChange={(e) => setPartyForm({ ...partyForm, gstin: e.target.value.toUpperCase() })}
                            style={style}
                            className={`${inputClassName} font-mono uppercase`}
                          />
                        );
                      case 'linkedCustomerId':
                        return (
                          <SearchableSelect
                            options={customerOptions}
                            value={String(partyForm.linkedCustomerId || '')}
                            onChange={(val) => setPartyForm({ ...partyForm, linkedCustomerId: val })}
                            placeholder={field.placeholder || 'Select customer (type 2+ chars)...'}
                            canQuickAdd={hasPermission('masters.write')}
                            onQuickAdd={(q) => {
                              setQuickAddCustomerSearch(q);
                              setQuickAddCustomerOpen(true);
                            }}
                            quickAddTitle="Quick Add Customer"
                          />
                        );
                      case 'billingMode':
                        return (
                          <select
                            value={partyForm.billingMode}
                            onChange={(e) => setPartyForm({ ...partyForm, billingMode: e.target.value as any })}
                            style={style}
                            className={inputClassName}
                          >
                            <option value="billed_to_customer">Billed to Linked Customer</option>
                            <option value="billed_to_consignor">Billed to Consignor</option>
                            <option value="billed_to_consignee">Billed to Consignee</option>
                            <option value="to_pay">To-Pay at Unloading</option>
                          </select>
                        );
                      case 'city':
                        return (
                          <input
                            value={partyForm.city}
                            onChange={(e) => setPartyForm({ ...partyForm, city: e.target.value })}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'mobile':
                        return (
                          <input
                            value={partyForm.mobile}
                            onChange={(e) => setPartyForm({ ...partyForm, mobile: e.target.value })}
                            style={style}
                            className={`${inputClassName} font-mono`}
                          />
                        );
                      case 'contactPerson':
                        return (
                          <input
                            value={partyForm.contactPerson}
                            onChange={(e) => setPartyForm({ ...partyForm, contactPerson: e.target.value })}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'address':
                        return (
                          <textarea
                            rows={2}
                            value={partyForm.address}
                            onChange={(e) => setPartyForm({ ...partyForm, address: e.target.value })}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'status':
                        return (
                          <select
                            value={partyForm.status}
                            onChange={(e) => setPartyForm({ ...partyForm, status: e.target.value as 'active' | 'inactive' })}
                            style={style}
                            className={inputClassName}
                          >
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                          </select>
                        );
                      default:
                        return null;
                    }
                  }}
                />
              )}

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printCustomer && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setPrintCustomer(null)}
        >
          <div
            className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full my-auto shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between no-print">
              <span className="font-semibold text-xs">
                Customer Profile Print — {printCustomer.customerName}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadDynamicModulePdf({
                      companyName: erp?.activeCompany.name || 'Transport Company',
                      companyAddress: [erp?.activeCompany.address, erp?.activeCompany.city, erp?.activeCompany.state]
                        .filter(Boolean)
                        .join(', '),
                      companyGstin: erp?.activeCompany.gstin,
                      companyPhone: erp?.activeCompany.phone,
                      refBadge: printCustomer.gstin || printCustomer.mobile,
                      values: {
                        customerName: printCustomer.customerName,
                        companyName: printCustomer.companyName,
                        gstin: printCustomer.gstin || 'Unregistered',
                        pan: printCustomer.pan || '-',
                        mobile: printCustomer.mobile,
                        creditLimit: printCustomer.creditLimit,
                        billingAddress: printCustomer.billingAddress || printCustomer.address || '-',
                      },
                      customFields: printCustomer.customFields || {},
                      printConfig: customerTemplate.printConfig,
                      fileName: `Customer_${printCustomer.customerName.replace(/\s+/g, '_')}.pdf`,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintCustomer(null)}
                  className="p-1 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-5 bg-slate-100 print:p-0 print:bg-white">
              <DynamicPrintDocument
                printConfig={customerTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                values={{
                  customerName: printCustomer.customerName,
                  companyName: printCustomer.companyName,
                  gstin: printCustomer.gstin || 'Unregistered',
                  pan: printCustomer.pan || '-',
                  mobile: printCustomer.mobile,
                  creditLimit: printCustomer.creditLimit,
                  billingAddress: printCustomer.billingAddress || printCustomer.address || '-',
                }}
                customFields={printCustomer.customFields || {}}
              />
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.name || 'record'}?`}
        description="This permanently removes the master record from PostgreSQL. Records referenced by LRs or transactions are protected and cannot be deleted."
        busy={saving}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <AiOcrScannerModal
        open={ocrOpen}
        module="customer"
        title="AI OCR — Customer & Consignor/Consignee GST Certificate Scanner"
        subtitle="Upload GST registration certificate, visiting card, or invoice header to auto-fill Name, GSTIN, PAN, Address & Contact."
        onClose={() => setOcrOpen(false)}
        onApplyRecord={applyOcrCustomer}
      />

      <QuickAddMasterModal
        open={quickAddCustomerOpen}
        masterKind="customer"
        initialSearchText={quickAddCustomerSearch}
        onClose={() => setQuickAddCustomerOpen(false)}
        onCreated={(created: CustomerRow) => {
          setCustomers((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
          setPartyForm((prev) => ({ ...prev, linkedCustomerId: String(created.id) }));
        }}
      />
    </div>
  );
}
