import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Loader2, MapPin, Pencil, Plus, Printer, ShieldCheck, Trash2, X } from 'lucide-react';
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
import { SuggestFilterInput } from './SuggestFilterInput';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import { getCompanyBranding } from '../lib/branding';
import { QuickAddMasterModal } from './QuickAddMasterModal';
import { ListColumnCustomizer } from './ListColumnCustomizer';
import { applyBuiltinAutoFillRules } from '../shared/builtin-autofill';
import { INDIAN_GST_STATE_CODES_MAP } from '../shared/erp-types';

export interface CustomerRow {
  id: number;
  customerName: string;
  companyName: string;
  partyCategory?: 'regular_freight' | 'other_transport' | string;
  tradeName?: string | null;
  gstin: string | null;
  pan: string | null;
  gstApplicability?: 'taxable_gst' | 'non_gst' | 'custom' | string;
  customGstRate?: string | null;
  state?: string | null;
  gstStateCode?: string | null;
  gstStatus?: string | null;
  gstVerifiedAt?: string | null;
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

interface GstinLookupResult {
  validFormat: boolean;
  checksumValid: boolean;
  source: 'live_api' | 'structured_verify';
  gstin: string;
  pan: string | null;
  stateCode: string | null;
  stateName: string | null;
  entityType: string | null;
  legalName: string | null;
  tradeName: string | null;
  address: string | null;
  gstStatus: string | null;
  duplicateCustomer: { id: number; customerName: string } | null;
  message: string;
}

export interface PartyRow {
  id: number;
  partyType: 'consignor' | 'consignee' | 'both';
  name: string;
  gstin: string | null;
  address: string | null;
  city: string | null;
  mapAddress?: string | null;
  landmark?: string | null;
  latitude?: string | null;
  longitude?: string | null;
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
  partyCategory: 'regular_freight' as 'regular_freight' | 'other_transport',
  tradeName: '',
  gstin: '',
  pan: '',
  gstApplicability: 'taxable_gst' as 'taxable_gst' | 'non_gst' | 'custom',
  customGstRate: '',
  state: '',
  gstStateCode: '',
  gstStatus: '',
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
  mapAddress: '',
  landmark: '',
  latitude: '',
  longitude: '',
  contactPerson: '',
  mobile: '',
  linkedCustomerId: '' as string | number,
  billingMode: 'billed_to_customer' as PartyRow['billingMode'],
  status: 'active' as 'active' | 'inactive',
};

export function CustomersMasterView({
  initialMode = 'customers',
  targetId,
  targetIdentifier,
  onTargetHandled,
}: {
  initialMode?: 'customers' | 'parties';
  targetId?: number;
  targetIdentifier?: string;
  onTargetHandled?: () => void;
}) {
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
  const [partyCategoryFilter, setPartyCategoryFilter] = useState<'all' | 'regular_freight' | 'other_transport'>('all');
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
  const [resolvingPartyLoc, setResolvingPartyLoc] = useState(false);
  const [gstLookupLoading, setGstLookupLoading] = useState(false);
  const [gstLookupResult, setGstLookupResult] = useState<GstinLookupResult | null>(null);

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
      if (partyCategoryFilter !== 'all' && (c.partyCategory || 'regular_freight') !== partyCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.customerName.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        (c.tradeName || '').toLowerCase().includes(q) ||
        (c.gstin || '').toLowerCase().includes(q) ||
        (c.state || '').toLowerCase().includes(q) ||
        c.mobile.includes(q)
      );
    });
  }, [customers, search, statusFilter, partyCategoryFilter]);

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

  const filterSuggestions = useMemo(() => {
    if (mode === 'customers') {
      return customers.map((c) => ({
        value: c.customerName,
        label: c.customerName,
        subLabel: [c.gstin, c.state, c.mobile].filter(Boolean).join(' · '),
      }));
    }
    return parties.map((p) => ({
      value: p.name,
      label: p.name,
      subLabel: [p.city, p.gstin].filter(Boolean).join(' · '),
    }));
  }, [mode, customers, parties]);

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: c.gstin || c.companyName || undefined,
      })),
    [customers]
  );

  const [condBlockErrors, setCondBlockErrors] = useState<string[]>([]);

  const openCreate = () => {
    setEditingId(null);
    setFormError(null);
    setOcrBanner(null);
    setGstLookupResult(null);
    setCondBlockErrors([]);
    setCustomFields({});
    setPartyCustomFields({});
    setCustomerForm(emptyCustomer);
    setPartyForm(emptyParty);
    setDrawerOpen(true);
  };

  const openEditCustomer = useCallback((row: CustomerRow) => {
    setMode('customers');
    setEditingId(row.id);
    setFormError(null);
    setOcrBanner(null);
    setGstLookupResult(null);
    setCondBlockErrors([]);
    setCustomFields(row.customFields && typeof row.customFields === 'object' ? row.customFields : {});
    setCustomerForm({
      customerName: row.customerName,
      companyName: row.companyName,
      partyCategory:
        row.partyCategory === 'other_transport' ? 'other_transport' : 'regular_freight',
      tradeName: row.tradeName || '',
      gstin: row.gstin || '',
      pan: row.pan || '',
      gstApplicability:
        row.gstApplicability === 'non_gst'
          ? 'non_gst'
          : row.gstApplicability === 'custom'
          ? 'custom'
          : 'taxable_gst',
      customGstRate: row.customGstRate || '',
      state: row.state || '',
      gstStateCode: row.gstStateCode || '',
      gstStatus: row.gstStatus || '',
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
  }, []);

  // Auto-open target customer when navigated from Global Search
  useEffect(() => {
    if ((targetId || targetIdentifier) && customers.length > 0) {
      const match = customers.find(
        (c) =>
          (targetId && c.id === targetId) ||
          (targetIdentifier &&
            (c.customerName.toLowerCase() === targetIdentifier.toLowerCase() ||
              (c.gstin && c.gstin.toUpperCase() === targetIdentifier.toUpperCase())))
      );
      if (match) {
        openEditCustomer(match);
        onTargetHandled?.();
      }
    }
  }, [targetId, targetIdentifier, customers, openEditCustomer, onTargetHandled]);

  const handleGstinLookup = async () => {
    const clean = customerForm.gstin.trim().toUpperCase();
    if (!clean) {
      setFormError('Enter a 15-character GSTIN first to verify.');
      return;
    }
    try {
      setGstLookupLoading(true);
      setFormError(null);
      const res = await apiRequest<GstinLookupResult>('/api/masters/gstin-lookup', {
        method: 'POST',
        body: { gstin: clean, excludeCustomerId: editingId ?? undefined },
      });
      setGstLookupResult(res);
      if (res.validFormat) {
        setCustomerForm((prev) => ({
          ...prev,
          gstin: res.gstin,
          pan: res.pan || prev.pan,
          state: res.stateName || prev.state,
          gstStateCode: res.stateCode || prev.gstStateCode,
          gstStatus: res.gstStatus || prev.gstStatus,
          companyName: prev.companyName || res.legalName || prev.companyName,
          customerName: prev.customerName || res.tradeName || res.legalName || prev.customerName,
          tradeName: prev.tradeName || res.tradeName || prev.tradeName,
          address: prev.address || res.address || prev.address,
          billingAddress: prev.billingAddress || res.address || prev.billingAddress,
        }));
      }
    } catch (err: any) {
      setFormError(err?.message || 'GSTIN verification failed');
    } finally {
      setGstLookupLoading(false);
    }
  };

  const openEditParty = (row: PartyRow) => {
    setMode('parties');
    setEditingId(row.id);
    setFormError(null);
    setOcrBanner(null);
    setCondBlockErrors([]);
    setPartyCustomFields(row.customFields && typeof row.customFields === 'object' ? row.customFields : {});
    setPartyForm({
      partyType: row.partyType,
      name: row.name,
      gstin: row.gstin || '',
      address: row.address || '',
      city: row.city || '',
      mapAddress: row.mapAddress || '',
      landmark: row.landmark || '',
      latitude: row.latitude || '',
      longitude: row.longitude || '',
      contactPerson: row.contactPerson || '',
      mobile: row.mobile || '',
      linkedCustomerId: row.linkedCustomerId || '',
      billingMode: row.billingMode,
      status: row.status,
    });
    setDrawerOpen(true);
  };

  const handleResolvePartyLocation = async () => {
    const query = [partyForm.name, partyForm.address, partyForm.city].filter(Boolean).join(', ').trim();
    if (!query) {
      setFormError('Enter Party Name or City first to auto-resolve the map address.');
      return;
    }
    try {
      setResolvingPartyLoc(true);
      setFormError(null);
      const res = await apiRequest<{
        mapAddress: string;
        landmark?: string;
        latitude?: number | null;
        longitude?: number | null;
      }>('/api/route-intel/resolve-location', {
        method: 'POST',
        body: { query, cityHint: partyForm.city },
      });
      setPartyForm((prev) => ({
        ...prev,
        mapAddress: res.mapAddress || prev.mapAddress,
        landmark: res.landmark || prev.landmark,
        latitude: res.latitude !== null && res.latitude !== undefined ? String(res.latitude) : prev.latitude,
        longitude: res.longitude !== null && res.longitude !== undefined ? String(res.longitude) : prev.longitude,
      }));
    } catch (err: any) {
      setFormError(err?.message || 'Could not auto-resolve plant location.');
    } finally {
      setResolvingPartyLoc(false);
    }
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
    if (condBlockErrors.length > 0) {
      setFormError(condBlockErrors[0]);
      return;
    }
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
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            {mode === 'customers' ? 'Customer Master' : 'Consignor & Consignee Master'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Duplicate detection active on Name, GSTIN, and Mobile · Press Alt+N for quick entry
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setMode('customers')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'customers'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Customers ({customers.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('parties')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'parties'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Consignors & Consignees ({parties.length})
            </button>
          </div>
          <ListColumnCustomizer moduleKey={mode === 'customers' ? 'customer_master' : 'consignor_consignee'} />
          <button
            type="button"
            onClick={handleExportMasterCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{mode === 'customers' ? 'New Customer' : 'New Party'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {formError && !drawerOpen && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{formError}</span>
          <button type="button" onClick={() => setFormError(null)} className="text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-200 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
        <SuggestFilterInput
          value={search}
          onChange={setSearch}
          suggestions={filterSuggestions}
          placeholder={
            mode === 'customers'
              ? 'Type 2+ chars to search customer, company, GSTIN, state, or mobile...'
              : 'Type 2+ chars to search party name, city, or GSTIN...'
          }
          className="flex-1 max-w-md"
        />
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'customers' && (
            <select
              value={partyCategoryFilter}
              onChange={(e) => setPartyCategoryFilter(e.target.value as any)}
              className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            >
              <option value="all">All Party Types</option>
              <option value="regular_freight">Regular Freight Party</option>
              <option value="other_transport">Other Transport Company</option>
            </select>
          )}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            {(['all', 'active', 'inactive'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded capitalize cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          {mode === 'customers' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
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
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={visibleCustomerCols.length + 1} className="py-8 text-center text-slate-400 dark:text-slate-500">
                      Loading customers...
                    </td>
                  </tr>
                ) : filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={visibleCustomerCols.length + 1} className="py-10 text-center text-slate-500 dark:text-slate-400">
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
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{c.customerName}</div>
                              <div className="text-slate-500 dark:text-slate-400">
                                {c.companyName}
                                {c.partyCategory === 'other_transport' && (
                                  <span className="ml-1.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-400">
                                    · Other Transport Co.
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        case 'gstinPan':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700 dark:text-slate-300`}>
                              <div>{c.gstin || 'Unregistered'}</div>
                              <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
                                {c.gstApplicability === 'non_gst'
                                  ? 'Non-GST'
                                  : c.gstApplicability === 'custom' && c.customGstRate
                                  ? `GST ${c.customGstRate}%`
                                  : 'Taxable GST'}
                                {c.state ? ` · ${c.state}` : ''}
                                {c.pan ? ` · ${c.pan}` : ''}
                              </div>
                            </td>
                          );
                        case 'contact':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad}`}>
                              <div className="text-slate-800 dark:text-slate-200">{c.contactPerson || '-'}</div>
                              <div className="font-mono text-slate-500 dark:text-slate-400">{c.mobile}</div>
                            </td>
                          );
                        case 'termsLimit':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums`}>
                              <div className="text-slate-900 dark:text-slate-100">{formatINR(c.creditLimit)}</div>
                              <div className="text-slate-500 dark:text-slate-400">{c.paymentTermsDays} days</div>
                            </td>
                          );
                        case 'openingBalance':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-900 dark:text-slate-100`}>
                              {formatINR(c.openingBalance)} {c.balanceType.toUpperCase()}
                            </td>
                          );
                        case 'billingAddress':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-slate-600 dark:text-slate-400 max-w-xs truncate`}>
                              {c.billingAddress || c.address || '-'}
                            </td>
                          );
                        case 'status':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad}`}>
                              <span className={c.status === 'active' ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-slate-500 dark:text-slate-400'}>
                                {c.status === 'active' ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                          );
                        default:
                          return (
                            <td
                              key={colKey}
                              className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300 ${
                                col.align === 'right'
                                  ? 'text-right font-mono tabular-nums'
                                  : col.align === 'center'
                                  ? 'text-center'
                                  : ''
                              }`}
                            >
                              {formatCustomFieldCellValue(
                                c.customFields?.[colKey],
                                undefined,
                                c.customFields?.[`${colKey}__label`]
                              )}
                            </td>
                          );
                      }
                    };
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                        {visibleCustomerCols.map((col, idx) => renderCustomerCell(col, idx))}
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPrintCustomer(c)}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-indigo-700 dark:hover:text-indigo-400 cursor-pointer"
                            title="Print customer profile"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {hasPermission('masters.write') && (
                            <button
                              type="button"
                              onClick={() => openEditCustomer(c)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit customer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {hasPermission('masters.delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ id: c.id, name: c.customerName, kind: 'customers' })}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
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
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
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
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={visiblePartyCols.length + 1} className="py-8 text-center text-slate-400 dark:text-slate-500">
                      Loading parties...
                    </td>
                  </tr>
                ) : filteredParties.length === 0 ? (
                  <tr>
                    <td colSpan={visiblePartyCols.length + 1} className="py-10 text-center text-slate-500 dark:text-slate-400">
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
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</div>
                              <div className="text-slate-500 dark:text-slate-400">
                                {p.contactPerson || '-'} · {p.mobile || '-'}
                              </div>
                            </td>
                          );
                        case 'roleCity':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} capitalize text-slate-700 dark:text-slate-300`}>
                              {p.partyType} · {p.city || '-'}
                            </td>
                          );
                        case 'gstin':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700 dark:text-slate-300`}>
                              {p.gstin || '-'}
                            </td>
                          );
                        case 'linkedCustomer':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300`}>
                              {p.linkedCustomerId ? customerMap.get(p.linkedCustomerId) || `#${p.linkedCustomerId}` : 'Unlinked'}
                            </td>
                          );
                        case 'billingMode':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} text-slate-600 dark:text-slate-400`}>
                              {p.billingMode.replace(/_/g, ' ')}
                            </td>
                          );
                        case 'contact':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-700 dark:text-slate-300`}>
                              {p.mobile || p.contactPerson || '-'}
                            </td>
                          );
                        case 'status':
                          return (
                            <td key={colKey} className={`py-2.5 ${pad} capitalize font-medium text-slate-700 dark:text-slate-300`}>
                              {p.status}
                            </td>
                          );
                        default:
                          return (
                            <td
                              key={colKey}
                              className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300 ${
                                col.align === 'right'
                                  ? 'text-right font-mono tabular-nums'
                                  : col.align === 'center'
                                  ? 'text-center'
                                  : ''
                              }`}
                            >
                              {formatCustomFieldCellValue(
                                p.customFields?.[colKey],
                                undefined,
                                p.customFields?.[`${colKey}__label`]
                              )}
                            </td>
                          );
                      }
                    };
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                        {visiblePartyCols.map((col, idx) => renderPartyCell(col, idx))}
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {hasPermission('masters.write') && (
                            <button
                              type="button"
                              onClick={() => openEditParty(p)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {hasPermission('masters.delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ id: p.id, name: p.name, kind: 'parties' })}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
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
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 dark:bg-slate-950/75">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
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
                <button type="button" onClick={() => setDrawerOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {ocrBanner && (
              <div className="mt-4 p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/70 text-xs text-indigo-800 dark:text-indigo-200 flex items-center justify-between gap-2">
                <span>{ocrBanner}</span>
                <button type="button" onClick={() => setOcrBanner(null)} className="text-indigo-500 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-200 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {formError && (
              <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            <form onSubmit={handleSave} className="mt-5 space-y-4 flex-1 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_textarea]:dark:bg-slate-950 [&_textarea]:dark:border-slate-700 [&_textarea]:dark:text-slate-100">
              {mode === 'customers' ? (
                <>
                {/* Party Category, GST Applicability & State Profile */}
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                      Party Type, GST Applicability &amp; State
                    </span>
                    <button
                      type="button"
                      disabled={gstLookupLoading || !customerForm.gstin.trim()}
                      onClick={handleGstinLookup}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950 disabled:opacity-45 cursor-pointer"
                    >
                      {gstLookupLoading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      )}
                      <span>Verify GSTIN</span>
                    </button>
                  </div>

                  {gstLookupResult && (
                    <div
                      className={`p-2.5 rounded-md border text-[11px] space-y-1 ${
                        gstLookupResult.validFormat && gstLookupResult.checksumValid && !gstLookupResult.duplicateCustomer
                          ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                          : 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          {gstLookupResult.source === 'live_api'
                            ? 'Live GSTIN Verification'
                            : 'CBIC Mod-36 GSTIN Verification'}
                        </span>
                        <span className="font-mono">{gstLookupResult.gstin}</span>
                      </div>
                      <p>{gstLookupResult.message}</p>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] opacity-90">
                        {gstLookupResult.stateName && (
                          <span>
                            State: {gstLookupResult.stateCode} — {gstLookupResult.stateName}
                          </span>
                        )}
                        {gstLookupResult.pan && <span>PAN: {gstLookupResult.pan}</span>}
                        {gstLookupResult.entityType && <span>Entity: {gstLookupResult.entityType}</span>}
                      </div>
                      {gstLookupResult.duplicateCustomer && (
                        <p className="font-semibold text-red-700 dark:text-red-300">
                          Duplicate warning: already assigned to {gstLookupResult.duplicateCustomer.customerName} (#
                          {gstLookupResult.duplicateCustomer.id})
                        </p>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Party Category
                      </label>
                      <select
                        value={customerForm.partyCategory}
                        onChange={(e) =>
                          setCustomerForm({
                            ...customerForm,
                            partyCategory: e.target.value as 'regular_freight' | 'other_transport',
                          })
                        }
                        className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option value="regular_freight">Regular Freight Party</option>
                        <option value="other_transport">Other Transport Company</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Trade Name (Optional)
                      </label>
                      <input
                        value={customerForm.tradeName}
                        onChange={(e) => setCustomerForm({ ...customerForm, tradeName: e.target.value })}
                        placeholder="Trade / short name"
                        className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        GST Applicability
                      </label>
                      <select
                        value={customerForm.gstApplicability}
                        onChange={(e) =>
                          setCustomerForm({
                            ...customerForm,
                            gstApplicability: e.target.value as 'taxable_gst' | 'non_gst' | 'custom',
                          })
                        }
                        className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option value="taxable_gst">
                          Taxable GST (Default {erp?.activeCompany.defaultGstRate || '18'}%)
                        </option>
                        <option value="non_gst">Non-GST / Exempt (0%)</option>
                        <option value="custom">Custom GST Rate (%)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        State (for CGST+SGST vs IGST)
                      </label>
                      <select
                        value={customerForm.gstStateCode}
                        onChange={(e) => {
                          const code = e.target.value;
                          const stateName = code ? INDIAN_GST_STATE_CODES_MAP[code] || '' : '';
                          setCustomerForm({
                            ...customerForm,
                            gstStateCode: code,
                            state: stateName,
                          });
                        }}
                        className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option value="">Auto from GSTIN / Select State</option>
                        {Object.entries(INDIAN_GST_STATE_CODES_MAP).map(([code, name]) => (
                          <option key={code} value={code}>
                            {code} — {name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {customerForm.gstApplicability === 'custom' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Custom GST Rate (%)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="28"
                          value={customerForm.customGstRate}
                          onChange={(e) => setCustomerForm({ ...customerForm, customGstRate: e.target.value })}
                          placeholder="e.g. 5 or 12"
                          className="w-full px-2.5 py-2 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <DynamicFieldsGrid
                  config={editingId ? customerTemplate.editConfig : customerTemplate.entryConfig}
                  moduleKey="customer_master"
                  customFields={customFields}
                  standardValues={customerForm as unknown as Record<string, unknown>}
                  onCustomFieldChange={(key, val) => setCustomFields((prev) => ({ ...prev, [key]: val }))}
                  onStandardFieldChange={(key, val) =>
                    setCustomerForm((prev) => ({ ...prev, [key]: val }))
                  }
                  onBatchValuesChange={({ standardPatch, customPatch }) => {
                    if (standardPatch && Object.keys(standardPatch).length > 0) {
                      setCustomerForm((prev) => ({ ...prev, ...standardPatch }));
                    }
                    if (customPatch && Object.keys(customPatch).length > 0) {
                      setCustomFields((prev) => ({ ...prev, ...customPatch }));
                    }
                  }}
                  onValidationStateChange={({ blockErrors }) => setCondBlockErrors(blockErrors)}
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
                          <div className="flex gap-1.5">
                            <input
                              value={customerForm.gstin}
                              onChange={(e) => {
                                const val = e.target.value.toUpperCase();
                                const stateCode = val.length >= 2 && INDIAN_GST_STATE_CODES_MAP[val.slice(0, 2)] ? val.slice(0, 2) : customerForm.gstStateCode;
                                const stateName = stateCode ? INDIAN_GST_STATE_CODES_MAP[stateCode] || customerForm.state : customerForm.state;
                                setCustomerForm({
                                  ...customerForm,
                                  gstin: val,
                                  pan: val.length >= 12 && !customerForm.pan ? val.slice(2, 12) : customerForm.pan,
                                  gstStateCode: stateCode,
                                  state: stateName,
                                });
                              }}
                              style={style}
                              className={`${inputClassName} flex-1 font-mono uppercase`}
                              placeholder={field.placeholder || '24AAACB4192D1Z4'}
                            />
                            <button
                              type="button"
                              disabled={gstLookupLoading || customerForm.gstin.trim().length < 15}
                              onClick={handleGstinLookup}
                              title="Verify 15-character GSTIN & extract state/PAN"
                              className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 disabled:opacity-45 whitespace-nowrap cursor-pointer"
                            >
                              {gstLookupLoading ? '...' : 'Verify'}
                            </button>
                          </div>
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
                </>
              ) : (
                <DynamicFieldsGrid
                  config={editingId ? partyTemplate.editConfig : partyTemplate.entryConfig}
                  moduleKey="consignor_consignee"
                  customFields={partyCustomFields}
                  standardValues={partyForm as unknown as Record<string, unknown>}
                  onCustomFieldChange={(key, val) => setPartyCustomFields((prev) => ({ ...prev, [key]: val }))}
                  onStandardFieldChange={(key, val) =>
                    setPartyForm((prev) => ({ ...prev, [key]: val }))
                  }
                  onBatchValuesChange={({ standardPatch, customPatch }) => {
                    if (standardPatch && Object.keys(standardPatch).length > 0) {
                      setPartyForm((prev) => ({ ...prev, ...standardPatch }));
                    }
                    if (customPatch && Object.keys(customPatch).length > 0) {
                      setPartyCustomFields((prev) => ({ ...prev, ...customPatch }));
                    }
                  }}
                  onValidationStateChange={({ blockErrors }) => setCondBlockErrors(blockErrors)}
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
                            onChange={(val) => {
                              const cust = customers.find((c) => String(c.id) === val);
                              const activeCfg =
                                editingId && !partyTemplate.syncEditWithEntry
                                  ? partyTemplate.editConfig
                                  : partyTemplate.entryConfig;
                              const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
                                rules: activeCfg.autoFillRules,
                                triggerField: 'linkedCustomerId',
                                sourceRecord: cust ? (cust as unknown as Record<string, unknown>) : null,
                                currentFormValues: partyForm as unknown as Record<string, unknown>,
                                currentCustomFields: partyCustomFields,
                              });
                              if (Object.keys(customFieldsPatch).length > 0) {
                                setPartyCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
                              }
                              setPartyForm((prev) => ({
                                ...prev,
                                ...formPatch,
                                linkedCustomerId: val,
                              }));
                            }}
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
                      case 'mapAddress':
                        return (
                          <div className="flex gap-1.5">
                            <input
                              value={partyForm.mapAddress}
                              onChange={(e) => setPartyForm({ ...partyForm, mapAddress: e.target.value })}
                              placeholder={field.placeholder || 'Exact Google Maps / Plant Address'}
                              style={style}
                              className={`${inputClassName} flex-1`}
                            />
                            <button
                              type="button"
                              disabled={resolvingPartyLoc || !partyForm.name.trim()}
                              onClick={handleResolvePartyLocation}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                              title="Resolve exact plant address and coordinates via AI"
                            >
                              {resolvingPartyLoc ? <Loader2 className="w-3 h-3 animate-spin" /> : <MapPin className="w-3 h-3" />}
                              <span>AI Lookup</span>
                            </button>
                          </div>
                        );
                      case 'landmark':
                        return (
                          <input
                            value={partyForm.landmark}
                            onChange={(e) => setPartyForm({ ...partyForm, landmark: e.target.value })}
                            placeholder={field.placeholder || 'e.g. GIDC Phase III, Near Gate 2'}
                            style={style}
                            className={inputClassName}
                          />
                        );
                      case 'latitude':
                        return (
                          <input
                            type="number"
                            step="0.000001"
                            value={partyForm.latitude}
                            onChange={(e) => setPartyForm({ ...partyForm, latitude: e.target.value })}
                            placeholder={field.placeholder || 'e.g. 22.968500'}
                            style={style}
                            className={`${inputClassName} font-mono`}
                          />
                        );
                      case 'longitude':
                        return (
                          <input
                            type="number"
                            step="0.000001"
                            value={partyForm.longitude}
                            onChange={(e) => setPartyForm({ ...partyForm, longitude: e.target.value })}
                            placeholder={field.placeholder || 'e.g. 72.642300'}
                            style={style}
                            className={`${inputClassName} font-mono`}
                          />
                        );
                      default:
                        return null;
                    }
                  }}
                />
              )}

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white disabled:opacity-50 cursor-pointer"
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
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setPrintCustomer(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-3xl w-full my-auto shadow-2xl overflow-hidden"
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
            <div className="p-5 bg-slate-100 dark:bg-slate-950 print:p-0 print:bg-white">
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
