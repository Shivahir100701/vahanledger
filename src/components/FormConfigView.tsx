import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Columns3,
  Copy,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GripVertical,
  LayoutGrid,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { apiRequest } from '../lib/api';
import { getCompanyBranding } from '../lib/branding';
import {
  EntryLayoutConfig,
  ERP_FORM_MODULES,
  ErpFormModuleKey,
  FieldAlignment,
  FieldInputType,
  FormFieldConfig,
  FormLayoutTemplate,
  ListColumnConfig,
  ListLayoutConfig,
  PrintFieldConfig,
  PrintLayoutConfig,
  SectionSpacing,
} from '../shared/form-config-types';
import {
  buildDefaultListConfig,
  cloneDeep,
  isCalculatedEntryField,
  isCoreProtectedEntryField,
  isCoreProtectedPrintField,
  isCoreRequiredEntryField,
  mergeMissingListColumns,
} from '../shared/form-presets';
import { ConfirmModal } from './ConfirmModal';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { PhysicalLrSheet } from './PhysicalLrSheet';

const SAMPLE_PREVIEW_VALUES: Record<string, Record<string, string>> = {
  loading: {
    lrNumber: '2475',
    lrDate: '2026-12-03',
    consignorId: 'Krishmuh Lifesciences Pvt. Ltd.',
    consignorName: 'Krishmuh Lifesciences Pvt. Ltd.',
    consigneeId: 'Terratech Chemicals (I) Pvt. Ltd.',
    consigneeName: 'Terratech Chemicals (I) Pvt. Ltd.',
    loadingStation: 'Kandla',
    destinationStation: 'Churaghat',
    productName: 'A. Acid',
    vehicleId: 'GJ-12-BW-7751',
    vehicleNumber: 'GJ-12-BW-7751',
    driverDisplayText: 'Rameshbhai Jadeja S/o Haribhai',
    driverName: 'Rameshbhai Jadeja S/o Haribhai',
    tankNumber: 'TK-104',
    vesselDetails: 'MT PACIFIC DAWN',
    billOfEntry: 'BE-884920',
    freightOrderNumber: 'FO-55210',
    poNumber: 'DO-7712',
    grossWeight: '31.560',
    tareWeight: '15.160',
    netWeight: '16.400',
    freightRate: '2450.00',
    totalFreight: 'Rs. 40,180.00',
    customerId: 'Krishmuh Lifesciences Pvt. Ltd.',
    billingCustomerName: 'Krishmuh Lifesciences Pvt. Ltd.',
    gatePassNumber: 'GP-2026-991',
    remarks: 'Seal intact #88921, dry tanker certified.',
  },
  lr_entry: {
    lrNumber: '2475',
    lrDate: '2026-12-03',
    consignorId: 'Krishmuh Lifesciences Pvt. Ltd.',
    consignorName: 'Krishmuh Lifesciences Pvt. Ltd.',
    consigneeId: 'Terratech Chemicals (I) Pvt. Ltd.',
    consigneeName: 'Terratech Chemicals (I) Pvt. Ltd.',
    loadingStation: 'Kandla',
    destinationStation: 'Churaghat',
    productName: 'A. Acid',
    vehicleId: 'GJ-12-BW-7751',
    vehicleNumber: 'GJ-12-BW-7751',
    driverDisplayText: 'Rameshbhai Jadeja S/o Haribhai',
    driverName: 'Rameshbhai Jadeja S/o Haribhai',
    tankNumber: 'TK-104',
    vesselDetails: 'MT PACIFIC DAWN',
    billOfEntry: 'BE-884920',
    freightOrderNumber: 'FO-55210',
    poNumber: 'DO-7712',
    grossWeight: '31.560',
    tareWeight: '15.160',
    netWeight: '16.400',
    freightRate: '2450.00',
    totalFreight: 'Rs. 40,180.00',
    customerId: 'Krishmuh Lifesciences Pvt. Ltd.',
    billingCustomerName: 'Krishmuh Lifesciences Pvt. Ltd.',
    gatePassNumber: 'GP-2026-991',
    remarks: 'Seal intact #88921.',
  },
  unloading: {
    lrNumber: 'SGR-2026007',
    lrDate: '2026-12-01',
    unloadingDate: '2026-12-03',
    vehicleNumber: 'GJ-12-BW-7751',
    driverName: 'Rameshbhai Jadeja S/o Haribhai',
    consignorName: 'Krishmuh Lifesciences Pvt. Ltd.',
    consigneeName: 'Terratech Chemicals (I) Pvt. Ltd.',
    route: 'Kandla -> Churaghat',
    productName: 'A. Acid',
    grossWeight: '31.520',
    tareWeight: '15.160',
    loadedNetWeight: '16.400',
    unloadingNetWeight: '16.360',
    shortageQty: '0.040',
    remarks: 'Weighbridge slip #WB-992 verified with receiver stamp.',
  },
  billing: {
    selectedBillLrId: 'SGR-2026007 · GJ-12-BW-7751 · Kandla -> Churaghat',
    billCustomerId: 'Krishmuh Lifesciences Pvt. Ltd.',
    invoiceNumber: 'INV-1042',
    invoiceDate: '2026-12-04',
    partyName: 'Krishmuh Lifesciences Pvt. Ltd.',
    partyGstin: '24AAACK1234F1Z5',
    billingAddress: 'Plot 14, GIDC Phase II, Gandhidham, Gujarat - 370201',
    lrNumber: 'SGR-2026007',
    hsnSac: '996511',
    taxableAmount: '40,180.00',
    gstAmount: '2,009.00',
    totalAmount: '42,189.00',
  },
  vehicle_master: {
    registrationNumber: 'GJ-12-BW-7751',
    vehicleType: 'SS Chemical Tanker (35T)',
    ownerName: 'Shree Rameshwar Fleet',
    ownershipType: 'owned',
    capacityMt: '25.00',
    fuelType: 'diesel',
    status: 'running',
    chassisNumber: 'MAT466380H2A01928',
    engineNumber: 'B591803251J6349',
    insuranceExpiry: '2027-03-15',
    fitnessExpiry: '2027-06-30',
    permitExpiry: '2028-01-20',
    pucExpiry: '2027-02-10',
    fastagId: '34161FA8203289',
    fastagBank: 'HDFC FASTag',
  },
  driver_master: {
    fullName: 'Rameshbhai Jadeja',
    fatherName: 'Haribhai Jadeja',
    mobile: '9825209751',
    joiningDate: '2024-04-01',
    licenceNumber: 'GJ12 20140028911',
    licenceExpiry: '2030-05-12',
    salaryType: 'per_trip',
    salaryRate: '3500.00',
    openingBalance: '0.00',
    advanceBalance: '4500.00',
    status: 'active',
    address: 'Ward 12/A, Gandhidham, Kutch',
    documentNotes: 'Aadhaar & Hazardous Training Verified',
  },
  customer_master: {
    customerName: 'Krishmuh Lifesciences',
    companyName: 'Krishmuh Lifesciences Pvt. Ltd.',
    gstin: '24AAACK1234F1Z5',
    pan: 'AAACK1234F',
    contactPerson: 'Mr. Paresh Patel',
    mobile: '9825011223',
    email: 'accounts@krishmuh.in',
    paymentTermsDays: '30',
    creditLimit: '1500000.00',
    openingBalance: '125000.00',
    balanceType: 'dr',
    billingAddress: 'GIDC Phase II, Gandhidham, Gujarat',
    status: 'active',
  },
  supplier_master: {
    supplierName: 'Shree Laxmi Highway Petroleum',
    supplierType: 'fuel_pump',
    gstin: '24AAACF8899B1Z2',
    contactPerson: 'Maheshbhai',
    mobile: '9898011223',
    email: 'pump@shreelaxmi.in',
    paymentTermsDays: '15',
    openingBalance: '84200.00',
    balanceType: 'cr',
    address: 'NH-41 Chirai Highway, Kutch',
    status: 'active',
  },
  diesel_entry: {
    entryDate: '2026-12-03',
    vehicleId: 'GJ-12-BW-7751',
    vehicleNumber: 'GJ-12-BW-7751',
    driverId: 'Rameshbhai Jadeja',
    driverName: 'Rameshbhai Jadeja',
    pumpName: 'Shree Laxmi Highway Petroleum',
    quantityLitres: '185.00',
    ratePerLitre: '91.40',
    totalAmount: '16,909.00',
    odometerReading: '148920',
    invoiceNumber: 'DSL-4421',
    paymentMode: 'credit',
    remarks: 'Full tank fill-up at Chirai',
  },
  vehicle_expense: {
    expenseDate: '2026-12-03',
    vehicleId: 'GJ-12-BW-7751',
    vehicleNumber: 'GJ-12-BW-7751',
    category: 'Valve & Gasket Maintenance',
    amount: '2450.00',
    paymentMode: 'cash',
    accountName: 'Petty Cash Imprest',
    referenceNumber: 'EXP-912',
    remarks: 'Replaced discharge gasket before loading',
  },
  purchase_bill: {
    supplierId: 'Shree Apollo Tyres & Spares',
    vendorBillNo: 'INV-SUP-2041',
    expenseAccountId: 'Tyre & Tube Replacement',
    billDate: '2026-12-03',
    dueDate: '2026-12-18',
    vehicleId: 'GJ-12-BW-7751',
    gstMode: 'CGST_SGST',
    tdsRate: '1.0',
    remarks: '2 New Drive Axle Tyres fitted',
    billNumber: 'PUR/108',
    supplierName: 'Shree Apollo Tyres & Spares',
    netPayable: '42,350.00',
  },
  voucher_entry: {
    voucherType: 'Payment',
    voucherDate: '2026-12-03',
    amount: '25000.00',
    paymentSupplierId: 'Shree Laxmi Highway Petroleum',
    drAccountId: '2002 · Vendor Payable',
    crAccountId: '1002 · HDFC Bank Current A/c',
    chequeNo: 'CHQ-001425',
    referenceNo: 'UTR882910421',
    narration: 'Part payment against diesel & spare bills',
    voucherNumber: 'PMT-1018',
  },
  chart_of_accounts: {
    code: '5015',
    accountName: 'Highway Toll & FASTag Expense',
    accountGroup: 'Expense',
    subType: 'DirectExpense',
    openingBalance: '0.00',
    openingSide: 'Dr',
  },
  consignor_consignee: {
    name: 'Krishmuh Lifesciences Pvt. Ltd.',
    partyType: 'both',
    gstin: '24AAACK1234F1Z5',
    linkedCustomerId: 'Krishmuh Lifesciences',
    billingMode: 'billed_to_consignor',
    city: 'Gandhidham',
    mobile: '9825011223',
    contactPerson: 'Mr. Paresh Patel',
    address: 'GIDC Phase II, Plot 14, Gandhidham',
    status: 'active',
  },
  freight_rates: {
    customerId: 'Krishmuh Lifesciences',
    productName: 'Acetic Acid',
    rateBasis: 'per_mt',
    fromStation: 'Kandla',
    toStation: 'Churaghat',
    rateAmount: '2450.00',
    driverSalaryRate: '3500.00',
    effectiveFrom: '2026-04-01',
    customerName: 'Krishmuh Lifesciences',
  },
  reference_masters: {
    name: 'Kandla Liquid Terminal',
    code: 'KLT-01',
  },
};

export function FormConfigView() {
  const { erp, hasPermission } = useAuth();
  const { refreshFormConfigs } = useFormConfig();
  const canManage = hasPermission('company.manage');
  const branding = useMemo(
    () => (erp?.activeCompany.id ? getCompanyBranding(erp.activeCompany.id) : {}),
    [erp?.activeCompany.id]
  );

  const [selectedModule, setSelectedModule] = useState<ErpFormModuleKey>('loading');
  const [templates, setTemplates] = useState<FormLayoutTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number>(0);
  const [draft, setDraft] = useState<FormLayoutTemplate | null>(null);

  const [editorTab, setEditorTab] = useState<'entry' | 'print' | 'list'>('entry');
  const [editTargetMode, setEditTargetMode] = useState<'entry' | 'edit'>('entry');
  const [previewTab, setPreviewTab] = useState<'entry' | 'edit' | 'print' | 'list'>('entry');

  const [loadingList, setLoadingList] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Drag & Drop state
  const [draggedFieldKey, setDraggedFieldKey] = useState<string | null>(null);
  const [draggedPrintKey, setDraggedPrintKey] = useState<string | null>(null);

  // Modals / inline creators
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [newLayoutName, setNewLayoutName] = useState('');
  const [newLayoutActivate, setNewLayoutActivate] = useState(true);

  // Custom field builder
  const [addCustomOpen, setAddCustomOpen] = useState(false);
  const [customFieldForm, setCustomFieldForm] = useState({
    label: '',
    fieldType: 'text' as FieldInputType,
    optionsCsv: '',
    sectionId: '',
    colSpan: 6 as 3 | 4 | 6 | 12,
    required: false,
  });

  // Section creator
  const [newSectionTitle, setNewSectionTitle] = useState('');

  const loadAllTemplates = async (preferModule = selectedModule, preferId?: number) => {
    setLoadingList(true);
    try {
      const list = await apiRequest<FormLayoutTemplate[]>('/api/form-configs');
      setTemplates(list);
      const modRows = list.filter((t) => t.moduleKey === preferModule);
      const chosen =
        (preferId ? modRows.find((t) => t.id === preferId) : undefined) ||
        modRows.find((t) => t.isActive) ||
        modRows[0] ||
        null;
      if (chosen) {
        setSelectedTemplateId(chosen.id);
        setDraft(cloneDeep(chosen));
      } else {
        setDraft(null);
      }
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to load form configurations.' });
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    void loadAllTemplates(selectedModule);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [erp?.activeCompany.id]);

  const moduleTemplates = useMemo(
    () => templates.filter((t) => t.moduleKey === selectedModule),
    [templates, selectedModule]
  );

  const activeTemplateForModule = useMemo(
    () => moduleTemplates.find((t) => t.isActive) || moduleTemplates[0] || null,
    [moduleTemplates]
  );

  const handleSelectModule = (mk: ErpFormModuleKey) => {
    setSelectedModule(mk);
    setBanner(null);
    setAddCustomOpen(false);
    const modRows = templates.filter((t) => t.moduleKey === mk);
    const chosen = modRows.find((t) => t.isActive) || modRows[0] || null;
    if (chosen) {
      setSelectedTemplateId(chosen.id);
      setDraft(cloneDeep(chosen));
      setEditTargetMode('entry');
    } else {
      setDraft(null);
    }
  };

  const handleSelectTemplate = (id: number) => {
    const found = moduleTemplates.find((t) => t.id === id);
    if (found) {
      setSelectedTemplateId(found.id);
      setDraft(cloneDeep(found));
      setEditTargetMode('entry');
      setBanner(null);
    }
  };

  // Helper to get/set current EntryLayoutConfig being edited (entry vs independent edit)
  const activeEntryConfig: EntryLayoutConfig | null = useMemo(() => {
    if (!draft) return null;
    if (!draft.syncEditWithEntry && editTargetMode === 'edit') {
      return draft.editConfig;
    }
    return draft.entryConfig;
  }, [draft, editTargetMode]);

  const updateActiveEntryConfig = (updater: (prev: EntryLayoutConfig) => EntryLayoutConfig) => {
    setDraft((prev) => {
      if (!prev) return prev;
      if (!prev.syncEditWithEntry && editTargetMode === 'edit') {
        return { ...prev, editConfig: updater(prev.editConfig) };
      }
      const nextEntry = updater(prev.entryConfig);
      return {
        ...prev,
        entryConfig: nextEntry,
        editConfig: prev.syncEditWithEntry ? cloneDeep(nextEntry) : prev.editConfig,
      };
    });
  };

  const updatePrintConfig = (updater: (prev: PrintLayoutConfig) => PrintLayoutConfig) => {
    setDraft((prev) => (prev ? { ...prev, printConfig: updater(prev.printConfig) } : prev));
  };

  const draftListConfig: ListLayoutConfig = useMemo(
    () => mergeMissingListColumns(draft?.listConfig, selectedModule, draft?.entryConfig, draft?.editConfig),
    [draft?.listConfig, draft?.entryConfig, draft?.editConfig, selectedModule]
  );

  const updateListConfig = (updater: (prev: ListLayoutConfig) => ListLayoutConfig) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const current = mergeMissingListColumns(
        prev.listConfig,
        prev.moduleKey,
        prev.entryConfig,
        prev.editConfig
      );
      return { ...prev, listConfig: updater(current) };
    });
  };

  const moveListColumn = (key: string, dir: -1 | 1) => {
    updateListConfig((prev) => {
      const sorted = [...prev.columns].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((c) => c.key === key);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= sorted.length) return prev;
      const tmp = sorted[idx];
      sorted[idx] = sorted[nextIdx];
      sorted[nextIdx] = tmp;
      return { columns: sorted.map((c, i) => ({ ...c, order: i + 1 })) };
    });
  };

  // ==================== ACTIONS ====================
  const handleSave = async () => {
    if (!draft || !canManage) return;
    setBusy(true);
    setBanner(null);
    try {
      const saved = await apiRequest<FormLayoutTemplate>(`/api/form-configs/${draft.id}`, {
        method: 'PUT',
        body: {
          name: draft.name,
          description: draft.description,
          syncEditWithEntry: draft.syncEditWithEntry,
          entryConfig: draft.entryConfig,
          editConfig: draft.syncEditWithEntry ? draft.entryConfig : draft.editConfig,
          printConfig: draft.printConfig,
          listConfig: mergeMissingListColumns(
            draft.listConfig,
            draft.moduleKey,
            draft.entryConfig,
            draft.syncEditWithEntry ? draft.entryConfig : draft.editConfig
          ),
        },
      });
      setTemplates((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
      setDraft(cloneDeep(saved));
      if (saved.isActive) {
        await refreshFormConfigs();
      }
      setBanner({
        type: 'ok',
        text: `Saved configuration for "${saved.name}". ${
          saved.isActive ? 'Live ERP forms, list columns & printouts updated immediately.' : 'Click "Apply Layout" to activate.'
        }`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to save configuration.' });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyLayout = async () => {
    if (!draft || !canManage) return;
    setBusy(true);
    setBanner(null);
    try {
      // Save edits first, then apply
      await apiRequest(`/api/form-configs/${draft.id}`, {
        method: 'PUT',
        body: {
          name: draft.name,
          description: draft.description,
          syncEditWithEntry: draft.syncEditWithEntry,
          entryConfig: draft.entryConfig,
          editConfig: draft.syncEditWithEntry ? draft.entryConfig : draft.editConfig,
          printConfig: draft.printConfig,
          listConfig: mergeMissingListColumns(
            draft.listConfig,
            draft.moduleKey,
            draft.entryConfig,
            draft.syncEditWithEntry ? draft.entryConfig : draft.editConfig
          ),
        },
      });
      const applied = await apiRequest<FormLayoutTemplate>(`/api/form-configs/${draft.id}/apply`, {
        method: 'POST',
      });
      await loadAllTemplates(selectedModule, applied.id);
      await refreshFormConfigs();
      setConfirmApplyOpen(false);
      setBanner({
        type: 'ok',
        text: `"${applied.name}" is now ACTIVE for ${
          ERP_FORM_MODULES.find((m) => m.key === selectedModule)?.label
        } across New Add, Edit, View Details, List Table, Print & PDF.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to apply selected layout.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAsNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !canManage || newLayoutName.trim().length < 2) return;
    setBusy(true);
    setBanner(null);
    try {
      const created = await apiRequest<FormLayoutTemplate>('/api/form-configs', {
        method: 'POST',
        body: {
          moduleKey: selectedModule,
          name: newLayoutName.trim(),
          description: `Custom layout cloned from ${draft.name}`,
          syncEditWithEntry: draft.syncEditWithEntry,
          entryConfig: draft.entryConfig,
          editConfig: draft.syncEditWithEntry ? draft.entryConfig : draft.editConfig,
          printConfig: draft.printConfig,
          listConfig: mergeMissingListColumns(
            draft.listConfig,
            draft.moduleKey,
            draft.entryConfig,
            draft.syncEditWithEntry ? draft.entryConfig : draft.editConfig
          ),
          activateImmediately: newLayoutActivate,
        },
      });
      setSaveAsOpen(false);
      setNewLayoutName('');
      await loadAllTemplates(selectedModule, created.id);
      if (newLayoutActivate) {
        await refreshFormConfigs();
      }
      setBanner({
        type: 'ok',
        text: `Created custom layout "${created.name}"${newLayoutActivate ? ' and activated it.' : '.'}`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to save new custom layout.' });
    } finally {
      setBusy(false);
    }
  };

  const handleResetToDefault = async () => {
    if (!draft || !canManage) return;
    setBusy(true);
    setBanner(null);
    try {
      await apiRequest(`/api/form-configs/${selectedModule}/reset`, {
        method: 'POST',
        body: draft.isSystemPreset ? { templateKey: draft.templateKey } : {},
      });
      await loadAllTemplates(selectedModule, draft.isSystemPreset ? draft.id : undefined);
      await refreshFormConfigs();
      setConfirmResetOpen(false);
      setBanner({
        type: 'ok',
        text: `Reset ${draft.isSystemPreset ? `"${draft.name}"` : 'module presets'} to factory default.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to reset to default.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCustom = async () => {
    if (!draft || !canManage || draft.isSystemPreset || draft.isActive) return;
    setBusy(true);
    setBanner(null);
    try {
      await apiRequest(`/api/form-configs/${draft.id}`, { method: 'DELETE' });
      setConfirmDeleteOpen(false);
      await loadAllTemplates(selectedModule);
      setBanner({ type: 'ok', text: `Deleted custom layout "${draft.name}".` });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to delete custom layout.' });
    } finally {
      setBusy(false);
    }
  };

  // ==================== FIELD & SECTION MUTATIONS ====================
  const reorderEntryField = (sourceKey: string, targetKey: string) => {
    if (!sourceKey || sourceKey === targetKey) return;
    updateActiveEntryConfig((prev) => {
      const sorted = [...prev.fields].sort((a, b) => a.order - b.order);
      const fromIdx = sorted.findIndex((f) => f.key === sourceKey);
      const toIdx = sorted.findIndex((f) => f.key === targetKey);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const [moved] = sorted.splice(fromIdx, 1);
      // Inherit target section so dragging into a different section moves it cleanly
      moved.sectionId = sorted[Math.min(toIdx, sorted.length - 1)]?.sectionId || moved.sectionId;
      sorted.splice(toIdx, 0, moved);
      return {
        ...prev,
        fields: sorted.map((f, idx) => ({ ...f, order: idx + 1 })),
      };
    });
  };

  const moveEntryField = (key: string, dir: -1 | 1) => {
    updateActiveEntryConfig((prev) => {
      const sorted = [...prev.fields].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((f) => f.key === key);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= sorted.length) return prev;
      const temp = sorted[idx];
      sorted[idx] = sorted[nextIdx];
      sorted[nextIdx] = temp;
      return { ...prev, fields: sorted.map((f, i) => ({ ...f, order: i + 1 })) };
    });
  };

  const updateEntryField = (key: string, patch: Partial<FormFieldConfig>) => {
    updateActiveEntryConfig((prev) => ({
      ...prev,
      fields: prev.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)),
    }));
  };

  const handleAddCustomField = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEntryConfig || !draft || customFieldForm.label.trim().length < 2) return;
    const slug = customFieldForm.label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const key = `cf_${slug || 'field'}_${Date.now().toString(36).slice(-4)}`;
    const targetSectionId =
      customFieldForm.sectionId || activeEntryConfig.sections[0]?.id || 'sec_main';

    const newEntryField: FormFieldConfig = {
      key,
      label: customFieldForm.label.trim(),
      defaultLabel: customFieldForm.label.trim(),
      fieldType: customFieldForm.fieldType,
      sectionId: targetSectionId,
      order: activeEntryConfig.fields.length + 1,
      colSpan: customFieldForm.colSpan,
      align: 'left',
      visible: true,
      required: customFieldForm.required,
      placeholder: `Enter ${customFieldForm.label.trim()}...`,
      options:
        customFieldForm.fieldType === 'select'
          ? customFieldForm.optionsCsv
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      isCustom: true,
    };

    const targetPrintSection = draft.printConfig.sections[0]?.id || 'p_main';
    const newPrintField: PrintFieldConfig = {
      key,
      label: customFieldForm.label.trim(),
      sectionId: targetPrintSection,
      order: draft.printConfig.fields.length + 1,
      colSpan: 6,
      align: 'left',
      visible: true,
      bold: false,
      isCustom: true,
    };

    updateActiveEntryConfig((prev) => ({
      ...prev,
      fields: [...prev.fields, newEntryField],
    }));
    updatePrintConfig((prev) => ({
      ...prev,
      fields: [...prev.fields, newPrintField],
    }));
    updateListConfig((prev) => ({
      columns: [
        ...prev.columns,
        {
          key,
          label: customFieldForm.label.trim(),
          defaultLabel: customFieldForm.label.trim(),
          visible: true,
          order: prev.columns.length + 1,
          align: 'left',
          isCustom: true,
        },
      ],
    }));

    setCustomFieldForm({
      label: '',
      fieldType: 'text',
      optionsCsv: '',
      sectionId: '',
      colSpan: 6,
      required: false,
    });
    setAddCustomOpen(false);
  };

  const handleRemoveCustomField = (key: string) => {
    updateActiveEntryConfig((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.key !== key).map((f, i) => ({ ...f, order: i + 1 })),
    }));
    updatePrintConfig((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.key !== key).map((f, i) => ({ ...f, order: i + 1 })),
    }));
    updateListConfig((prev) => ({
      columns: prev.columns
        .filter((c) => c.key !== key)
        .map((c, i) => ({ ...c, order: i + 1 })),
    }));
  };

  const handleAddSection = () => {
    if (!newSectionTitle.trim() || !activeEntryConfig) return;
    const secId = `sec_${Date.now().toString(36)}`;
    updateActiveEntryConfig((prev) => ({
      ...prev,
      sections: [
        ...prev.sections,
        {
          id: secId,
          title: newSectionTitle.trim(),
          order: prev.sections.length + 1,
          columns: 2,
          spacing: 'normal',
          visible: true,
        },
      ],
    }));
    setNewSectionTitle('');
  };

  const reorderPrintField = (sourceKey: string, targetKey: string) => {
    if (!sourceKey || sourceKey === targetKey) return;
    updatePrintConfig((prev) => {
      const sorted = [...prev.fields].sort((a, b) => a.order - b.order);
      const fromIdx = sorted.findIndex((f) => f.key === sourceKey);
      const toIdx = sorted.findIndex((f) => f.key === targetKey);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const [moved] = sorted.splice(fromIdx, 1);
      moved.sectionId = sorted[Math.min(toIdx, sorted.length - 1)]?.sectionId || moved.sectionId;
      sorted.splice(toIdx, 0, moved);
      return { ...prev, fields: sorted.map((f, i) => ({ ...f, order: i + 1 })) };
    });
  };

  const movePrintField = (key: string, dir: -1 | 1) => {
    updatePrintConfig((prev) => {
      const sorted = [...prev.fields].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((f) => f.key === key);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= sorted.length) return prev;
      const tmp = sorted[idx];
      sorted[idx] = sorted[nextIdx];
      sorted[nextIdx] = tmp;
      return { ...prev, fields: sorted.map((f, i) => ({ ...f, order: i + 1 })) };
    });
  };

  const sampleVals = SAMPLE_PREVIEW_VALUES[selectedModule] || {};
  const currentModuleMeta = ERP_FORM_MODULES.find((m) => m.key === selectedModule)!;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-blue-700" />
            <h1 className="font-display text-xl font-bold text-slate-900">
              Settings &rarr; Form Configuration
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Customize Entry Forms, Edit Forms, View Details, Print Formats &amp; PDF layouts across ERP modules — with 1-click preset switching.
          </p>
        </div>

        {!canManage && (
          <div className="px-3 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
            Read-Only Preview (Company Admin permission required to apply layout changes)
          </div>
        )}
      </div>

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {banner.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="font-bold cursor-pointer hover:opacity-70"
          >
            &times;
          </button>
        </div>
      )}

      {/* Main Layout: Module List (Left) + Studio (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Sidebar: ERP Modules List */}
        <div className="xl:col-span-3 bg-white rounded-xl border border-slate-200 shadow-xs p-3 space-y-3">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1.5">
            ERP Modules ({ERP_FORM_MODULES.length})
          </div>
          {(['Operations', 'Finance', 'Masters'] as const).map((cat) => (
            <div key={cat} className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 pt-1">
                {cat}
              </div>
              {ERP_FORM_MODULES.filter((m) => m.category === cat).map((mod) => {
                const modActive = templates.find((t) => t.moduleKey === mod.key && t.isActive);
                const selected = selectedModule === mod.key;
                return (
                  <button
                    key={mod.key}
                    type="button"
                    onClick={() => handleSelectModule(mod.key)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                        : 'bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{mod.label}</span>
                      {mod.hasMultiplePresets && (
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase shrink-0 ${
                            selected ? 'bg-blue-600 text-blue-100' : 'bg-blue-50 text-blue-700'
                          }`}
                        >
                          3 Presets
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-[10px] truncate mt-0.5 ${
                        selected ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      Active: {modActive?.name || 'Current Layout'}
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Right Workspace: Toolbar + Designer + Live Preview */}
        <div className="xl:col-span-9 space-y-4">
          {loadingList || !draft || !activeEntryConfig ? (
            <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-xs text-slate-500">
              Loading module form &amp; print presets...
            </div>
          ) : (
            <>
              {/* Top Module & Layout Switcher Toolbar */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-display text-base font-bold text-slate-900">
                        {currentModuleMeta.label}
                      </h2>
                      {draft.isActive ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          Active in Live ERP
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          Inactive Draft / Preset (Live: {activeTemplateForModule?.name})
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{currentModuleMeta.description}</p>
                  </div>

                  {/* Layout Selector Dropdown + Apply Layout */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-[230px]">
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-0.5">
                        Select Layout Preset / Custom
                      </label>
                      <select
                        value={selectedTemplateId}
                        onChange={(e) => handleSelectTemplate(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {moduleTemplates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} {t.isActive ? ' (ACTIVE)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="pt-4 flex flex-wrap items-center gap-2">
                      {canManage && !draft.isActive && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmApplyOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shadow-xs"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Apply Layout</span>
                        </button>
                      )}
                      {canManage && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleSave}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer shadow-xs"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>Save Configuration</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setNewLayoutName(`${draft.name} (Custom)`);
                              setSaveAsOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Save As New</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmResetOpen(true)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reset to Default</span>
                          </button>
                          {!draft.isSystemPreset && !draft.isActive && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteOpen(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Preset Quick Info Bar */}
                {draft.description && (
                  <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span>{draft.description}</span>
                    <span className="font-mono text-[10px] text-slate-400">
                      Key: {draft.templateKey} · {draft.isSystemPreset ? 'System Preset' : 'Custom Layout'}
                    </span>
                  </div>
                )}
              </div>

              {/* Save As Custom Modal Bar */}
              {saveAsOpen && (
                <form
                  onSubmit={handleSaveAsNew}
                  className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-end gap-3"
                >
                  <div className="flex-1">
                    <label className="block text-xs font-bold text-blue-950 mb-1">
                      New Custom Layout Name *
                    </label>
                    <input
                      required
                      value={newLayoutName}
                      onChange={(e) => setNewLayoutName(e.target.value)}
                      placeholder="e.g. Kandla Tanker Dispatch Compact"
                      className="w-full px-3 py-1.5 text-xs rounded-md border border-blue-300 bg-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-blue-950 cursor-pointer pb-1.5">
                    <input
                      type="checkbox"
                      checked={newLayoutActivate}
                      onChange={(e) => setNewLayoutActivate(e.target.checked)}
                      className="rounded border-blue-400"
                    />
                    <span>Apply as Active immediately</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-3.5 py-1.5 rounded-md bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Save Custom Layout
                    </button>
                    <button
                      type="button"
                      onClick={() => setSaveAsOpen(false)}
                      className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Split Designer + Live Preview */}
              <div className="grid grid-cols-1 2xl:grid-cols-12 gap-5 items-start">
                {/* Designer Panel */}
                <div className="2xl:col-span-6 bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                  {/* Designer Tabs: Entry Form Layout vs Print Layout vs List Table Columns */}
                  <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 pt-2 overflow-x-auto">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditorTab('entry');
                          if (previewTab === 'list') setPreviewTab('entry');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 whitespace-nowrap cursor-pointer ${
                          editorTab === 'entry'
                            ? 'border-blue-700 text-blue-700 bg-white'
                            : 'border-transparent text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                        <span>Entry Form Layout</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorTab('list');
                          setPreviewTab('list');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 whitespace-nowrap cursor-pointer ${
                          editorTab === 'list'
                            ? 'border-blue-700 text-blue-700 bg-white'
                            : 'border-transparent text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Columns3 className="w-3.5 h-3.5" />
                        <span>List / Table Columns</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorTab('print');
                          setPreviewTab('print');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 whitespace-nowrap cursor-pointer ${
                          editorTab === 'print'
                            ? 'border-blue-700 text-blue-700 bg-white'
                            : 'border-transparent text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print Layout Configuration</span>
                      </button>
                    </div>
                  </div>

                  {/* TAB A: ENTRY / EDIT FORM DESIGNER */}
                  {editorTab === 'entry' && (
                    <div className="p-4 space-y-4">
                      {/* Style & Edit Sync Controls */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Form Rendering Style
                          </label>
                          <select
                            disabled={!canManage}
                            value={activeEntryConfig.formStyleVariant}
                            onChange={(e) =>
                              updateActiveEntryConfig((prev) => ({
                                ...prev,
                                formStyleVariant: e.target.value as EntryLayoutConfig['formStyleVariant'],
                              }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 bg-white"
                          >
                            {(selectedModule === 'loading' || selectedModule === 'lr_entry') && (
                              <option value="physical_lr">Physical LR Sheet (Current Blue Sheet)</option>
                            )}
                            <option value="sectioned_modal">Previous Layout 1 (Sectioned Classic Form)</option>
                            <option value="legacy_matrix">Previous Layout 2 (Compact 4-Col Matrix)</option>
                            <option value="standard">Clean Modern Grid Form</option>
                          </select>
                        </div>

                        <div className="flex flex-col justify-between">
                          <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canManage}
                              checked={draft.syncEditWithEntry}
                              onChange={(e) =>
                                setDraft((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        syncEditWithEntry: e.target.checked,
                                        editConfig: e.target.checked
                                          ? cloneDeep(prev.entryConfig)
                                          : prev.editConfig,
                                      }
                                    : prev
                                )
                              }
                            />
                            <span>Keep Edit Form synced with Entry Form</span>
                          </label>

                          {!draft.syncEditWithEntry && (
                            <div className="flex gap-1 mt-1.5">
                              <button
                                type="button"
                                onClick={() => setEditTargetMode('entry')}
                                className={`px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                                  editTargetMode === 'entry'
                                    ? 'bg-blue-700 text-white'
                                    : 'bg-white border border-slate-300 text-slate-700'
                                }`}
                              >
                                Configure Entry Form
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditTargetMode('edit')}
                                className={`px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                                  editTargetMode === 'edit'
                                    ? 'bg-blue-700 text-white'
                                    : 'bg-white border border-slate-300 text-slate-700'
                                }`}
                              >
                                Configure Edit Form
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Sections Manager */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                            Sections &amp; Spacing
                          </h3>
                          {canManage && (
                            <div className="flex items-center gap-1.5">
                              <input
                                value={newSectionTitle}
                                onChange={(e) => setNewSectionTitle(e.target.value)}
                                placeholder="New section heading..."
                                className="px-2 py-1 text-[11px] rounded border border-slate-300 bg-white w-40"
                              />
                              <button
                                type="button"
                                onClick={handleAddSection}
                                className="px-2 py-1 text-[11px] font-semibold rounded bg-slate-800 text-white cursor-pointer"
                              >
                                + Section
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          {[...activeEntryConfig.sections]
                            .sort((a, b) => a.order - b.order)
                            .map((sec, sIdx, arr) => (
                              <div
                                key={sec.id}
                                className="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/60 text-xs"
                              >
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    disabled={!canManage || sIdx === 0}
                                    onClick={() =>
                                      updateActiveEntryConfig((prev) => {
                                        const s = [...prev.sections].sort((a, b) => a.order - b.order);
                                        [s[sIdx - 1], s[sIdx]] = [s[sIdx], s[sIdx - 1]];
                                        return { ...prev, sections: s.map((x, i) => ({ ...x, order: i + 1 })) };
                                      })
                                    }
                                    className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!canManage || sIdx === arr.length - 1}
                                    onClick={() =>
                                      updateActiveEntryConfig((prev) => {
                                        const s = [...prev.sections].sort((a, b) => a.order - b.order);
                                        [s[sIdx], s[sIdx + 1]] = [s[sIdx + 1], s[sIdx]];
                                        return { ...prev, sections: s.map((x, i) => ({ ...x, order: i + 1 })) };
                                      })
                                    }
                                    className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>

                                <input
                                  disabled={!canManage}
                                  value={sec.title}
                                  onChange={(e) =>
                                    updateActiveEntryConfig((prev) => ({
                                      ...prev,
                                      sections: prev.sections.map((x) =>
                                        x.id === sec.id ? { ...x, title: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  className="flex-1 min-w-[140px] px-2 py-1 text-xs font-semibold rounded border border-slate-300 bg-white"
                                />

                                <select
                                  disabled={!canManage}
                                  value={sec.columns}
                                  onChange={(e) =>
                                    updateActiveEntryConfig((prev) => ({
                                      ...prev,
                                      sections: prev.sections.map((x) =>
                                        x.id === sec.id
                                          ? { ...x, columns: Number(e.target.value) as 1 | 2 | 3 | 4 }
                                          : x
                                      ),
                                    }))
                                  }
                                  className="px-2 py-1 text-[11px] rounded border border-slate-300 bg-white"
                                >
                                  <option value={1}>1 Col</option>
                                  <option value={2}>2 Cols</option>
                                  <option value={3}>3 Cols</option>
                                  <option value={4}>4 Cols</option>
                                </select>

                                <select
                                  disabled={!canManage}
                                  value={sec.spacing}
                                  onChange={(e) =>
                                    updateActiveEntryConfig((prev) => ({
                                      ...prev,
                                      sections: prev.sections.map((x) =>
                                        x.id === sec.id
                                          ? { ...x, spacing: e.target.value as SectionSpacing }
                                          : x
                                      ),
                                    }))
                                  }
                                  className="px-2 py-1 text-[11px] rounded border border-slate-300 bg-white"
                                >
                                  <option value="compact">Compact</option>
                                  <option value="normal">Normal</option>
                                  <option value="relaxed">Relaxed</option>
                                </select>

                                {(() => {
                                  const sectionHasLockedCore = activeEntryConfig.fields.some(
                                    (f) =>
                                      f.sectionId === sec.id &&
                                      (Boolean(f.lockedVisible) || isCoreProtectedEntryField(selectedModule, f.key))
                                  );
                                  if (sectionHasLockedCore) {
                                    return (
                                      <span
                                        title="Section contains mandatory or calculated core fields and cannot be hidden"
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-100 text-slate-500 text-[10px]"
                                      >
                                        <Lock className="w-3 h-3" />
                                        <span>Core</span>
                                      </span>
                                    );
                                  }
                                  return (
                                    <button
                                      type="button"
                                      disabled={!canManage}
                                      onClick={() =>
                                        updateActiveEntryConfig((prev) => ({
                                          ...prev,
                                          sections: prev.sections.map((x) =>
                                            x.id === sec.id ? { ...x, visible: !x.visible } : x
                                          ),
                                        }))
                                      }
                                      title={sec.visible ? 'Hide section' : 'Show section'}
                                      className={`p-1.5 rounded border cursor-pointer ${
                                        sec.visible
                                          ? 'bg-white border-slate-300 text-slate-700'
                                          : 'bg-slate-200 border-slate-300 text-slate-400'
                                      }`}
                                    >
                                      {sec.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                                    </button>
                                  );
                                })()}
                              </div>
                            ))}
                        </div>
                      </div>

                      {/* Fields Manager (Drag & Drop + Properties) */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                              Fields Order, Labels, Width, Height &amp; Mandatory Rules
                            </h3>
                            <p className="text-[11px] text-slate-500">
                              Drag rows by handle or use arrows to reorder. Hiding a field keeps existing DB data safe.
                            </p>
                          </div>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => setAddCustomOpen((v) => !v)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer shrink-0"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add Custom Field</span>
                            </button>
                          )}
                        </div>

                        {/* Add Custom Field Drawer */}
                        {addCustomOpen && (
                          <form
                            onSubmit={handleAddCustomField}
                            className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                          >
                            <div className="sm:col-span-4">
                              <label className="block text-[10px] font-bold uppercase text-emerald-900 mb-0.5">
                                Custom Field Label *
                              </label>
                              <input
                                required
                                value={customFieldForm.label}
                                onChange={(e) =>
                                  setCustomFieldForm((p) => ({ ...p, label: e.target.value }))
                                }
                                placeholder="e.g. E-Way Bill No. / Seal No."
                                className="w-full px-2.5 py-1.5 text-xs rounded border border-emerald-300 bg-white"
                              />
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[10px] font-bold uppercase text-emerald-900 mb-0.5">
                                Input Type
                              </label>
                              <select
                                value={customFieldForm.fieldType}
                                onChange={(e) =>
                                  setCustomFieldForm((p) => ({
                                    ...p,
                                    fieldType: e.target.value as FieldInputType,
                                  }))
                                }
                                className="w-full px-2 py-1.5 text-xs rounded border border-emerald-300 bg-white"
                              >
                                <option value="text">Text</option>
                                <option value="number">Number</option>
                                <option value="date">Date</option>
                                <option value="select">Dropdown Select</option>
                                <option value="textarea">Multi-line Text</option>
                              </select>
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[10px] font-bold uppercase text-emerald-900 mb-0.5">
                                Section
                              </label>
                              <select
                                value={customFieldForm.sectionId || activeEntryConfig.sections[0]?.id}
                                onChange={(e) =>
                                  setCustomFieldForm((p) => ({ ...p, sectionId: e.target.value }))
                                }
                                className="w-full px-2 py-1.5 text-xs rounded border border-emerald-300 bg-white"
                              >
                                {activeEntryConfig.sections.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.title}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <button
                                type="submit"
                                className="w-full py-1.5 rounded bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                              >
                                Add Field
                              </button>
                            </div>
                            {customFieldForm.fieldType === 'select' && (
                              <div className="sm:col-span-8">
                                <label className="block text-[10px] font-bold uppercase text-emerald-900 mb-0.5">
                                  Dropdown Options (comma separated)
                                </label>
                                <input
                                  value={customFieldForm.optionsCsv}
                                  onChange={(e) =>
                                    setCustomFieldForm((p) => ({ ...p, optionsCsv: e.target.value }))
                                  }
                                  placeholder="Option 1, Option 2, Option 3"
                                  className="w-full px-2.5 py-1 text-xs rounded border border-emerald-300 bg-white"
                                />
                              </div>
                            )}
                            <label className="sm:col-span-4 flex items-center gap-1.5 text-xs text-emerald-950 font-medium cursor-pointer pb-1">
                              <input
                                type="checkbox"
                                checked={customFieldForm.required}
                                onChange={(e) =>
                                  setCustomFieldForm((p) => ({ ...p, required: e.target.checked }))
                                }
                              />
                              <span>Mandatory field</span>
                            </label>
                          </form>
                        )}

                        <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-[540px] overflow-y-auto">
                          {[...activeEntryConfig.fields]
                            .sort((a, b) => a.order - b.order)
                            .map((field, fIdx, arr) => (
                              <div
                                key={field.key}
                                draggable={canManage}
                                onDragStart={() => setDraggedFieldKey(field.key)}
                                onDragOver={(e) => {
                                  if (canManage) e.preventDefault();
                                }}
                                onDrop={() => {
                                  if (draggedFieldKey) reorderEntryField(draggedFieldKey, field.key);
                                  setDraggedFieldKey(null);
                                }}
                                className={`p-2.5 flex flex-col gap-2 text-xs transition-colors ${
                                  field.visible ? 'bg-white' : 'bg-slate-50 opacity-75'
                                } ${draggedFieldKey === field.key ? 'ring-2 ring-blue-500 bg-blue-50/40' : ''}`}
                              >
                                {/* Row 1: Handle, Order, Label, Visibility, Required */}
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className="cursor-grab text-slate-400 hover:text-slate-700"
                                    title="Drag to reorder"
                                  >
                                    <GripVertical className="w-4 h-4" />
                                  </span>
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      disabled={!canManage || fIdx === 0}
                                      onClick={() => moveEntryField(field.key, -1)}
                                      className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25 cursor-pointer"
                                    >
                                      <ArrowUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!canManage || fIdx === arr.length - 1}
                                      onClick={() => moveEntryField(field.key, 1)}
                                      className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25 cursor-pointer"
                                    >
                                      <ArrowDown className="w-3 h-3" />
                                    </button>
                                  </div>

                                  <input
                                    disabled={!canManage}
                                    value={field.label}
                                    onChange={(e) =>
                                      updateEntryField(field.key, { label: e.target.value })
                                    }
                                    className="flex-1 min-w-[140px] px-2 py-1 text-xs font-semibold rounded border border-slate-300 bg-white"
                                  />

                                  {field.isCustom && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                      CUSTOM
                                    </span>
                                  )}

                                  {(() => {
                                    const isCoreVis =
                                      Boolean(field.lockedVisible) ||
                                      isCoreProtectedEntryField(selectedModule, field.key);
                                    const isCoreReq =
                                      Boolean(field.lockedRequired) ||
                                      isCoreRequiredEntryField(selectedModule, field.key);
                                    const isCalc = isCalculatedEntryField(selectedModule, field.key);
                                    return (
                                      <>
                                        <label
                                          title={
                                            isCoreReq
                                              ? 'Mandatory core field — Required cannot be turned off'
                                              : field.readOnly
                                              ? 'Read-only system field'
                                              : 'Toggle whether field is mandatory'
                                          }
                                          className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                                            isCoreReq || field.readOnly
                                              ? 'text-slate-500 cursor-not-allowed'
                                              : 'text-slate-700 cursor-pointer'
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            disabled={!canManage || Boolean(field.readOnly) || isCoreReq}
                                            checked={isCoreReq ? true : field.required}
                                            onChange={(e) => {
                                              if (isCoreReq) return;
                                              updateEntryField(field.key, { required: e.target.checked });
                                            }}
                                          />
                                          <span>Req</span>
                                        </label>

                                        {isCoreVis ? (
                                          <span
                                            title={
                                              isCalc
                                                ? 'System-calculated output — can be renamed, resized, or reordered, cannot be hidden or deleted'
                                                : 'Core database field — can be renamed, resized, or reordered, cannot be hidden or deleted'
                                            }
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-100 text-slate-600 text-[10px] font-medium"
                                          >
                                            <Lock className="w-3 h-3" />
                                            <span>{isCalc ? 'Calc' : 'Core'}</span>
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            disabled={!canManage}
                                            onClick={() =>
                                              updateEntryField(field.key, { visible: !field.visible })
                                            }
                                            className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                                              field.visible
                                                ? 'bg-white border-slate-300 text-slate-700'
                                                : 'bg-slate-200 border-slate-300 text-slate-500'
                                            }`}
                                          >
                                            {field.visible ? (
                                              <Eye className="w-3 h-3" />
                                            ) : (
                                              <EyeOff className="w-3 h-3" />
                                            )}
                                            <span>{field.visible ? 'Shown' : 'Hidden'}</span>
                                          </button>
                                        )}
                                      </>
                                    );
                                  })()}

                                  {field.isCustom && canManage && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveCustomField(field.key)}
                                      title="Remove custom field"
                                      className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>

                                {/* Row 2: Section, Width, Alignment, Height */}
                                <div className="pl-9 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                                  <select
                                    disabled={!canManage}
                                    value={field.sectionId}
                                    onChange={(e) =>
                                      updateEntryField(field.key, { sectionId: e.target.value })
                                    }
                                    className="px-2 py-1 rounded border border-slate-200 bg-slate-50 max-w-[180px]"
                                  >
                                    {activeEntryConfig.sections.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.title}
                                      </option>
                                    ))}
                                  </select>

                                  <select
                                    disabled={!canManage}
                                    value={field.colSpan}
                                    onChange={(e) =>
                                      updateEntryField(field.key, {
                                        colSpan: Number(e.target.value) as FormFieldConfig['colSpan'],
                                      })
                                    }
                                    className="px-2 py-1 rounded border border-slate-200 bg-slate-50"
                                  >
                                    <option value={2}>Width: 1/6 (2 cols)</option>
                                    <option value={3}>Width: 1/4 (3 cols)</option>
                                    <option value={4}>Width: 1/3 (4 cols)</option>
                                    <option value={6}>Width: 1/2 (6 cols)</option>
                                    <option value={8}>Width: 2/3 (8 cols)</option>
                                    <option value={9}>Width: 3/4 (9 cols)</option>
                                    <option value={12}>Width: Full (12 cols)</option>
                                  </select>

                                  <select
                                    disabled={!canManage}
                                    value={field.align}
                                    onChange={(e) =>
                                      updateEntryField(field.key, {
                                        align: e.target.value as FieldAlignment,
                                      })
                                    }
                                    className="px-2 py-1 rounded border border-slate-200 bg-slate-50"
                                  >
                                    <option value="left">Align: Left</option>
                                    <option value="center">Align: Center</option>
                                    <option value="right">Align: Right</option>
                                  </select>

                                  <select
                                    disabled={!canManage}
                                    value={field.minHeightPx || 0}
                                    onChange={(e) =>
                                      updateEntryField(field.key, {
                                        minHeightPx: Number(e.target.value) || undefined,
                                      })
                                    }
                                    className="px-2 py-1 rounded border border-slate-200 bg-slate-50"
                                  >
                                    <option value={0}>Height: Auto</option>
                                    <option value={34}>Height: 34px</option>
                                    <option value={46}>Height: 46px</option>
                                    <option value={68}>Height: 68px</option>
                                    <option value={96}>Height: 96px</option>
                                  </select>
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB B: INDEPENDENT PRINT LAYOUT DESIGNER */}
                  {editorTab === 'print' && (
                    <div className="p-4 space-y-4">
                      {/* Page, Paper Size, Orientation & Typography */}
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                          <div>
                            <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">
                              Print Template Style
                            </label>
                            <select
                              disabled={!canManage}
                              value={draft.printConfig.variant}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  variant: e.target.value as PrintLayoutConfig['variant'],
                                }))
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                            >
                              {(selectedModule === 'loading' || selectedModule === 'lr_entry') && (
                                <option value="physical_lr">Physical Scanned LR</option>
                              )}
                              <option value="sectioned_docket">Sectioned Docket (Prev 1)</option>
                              <option value="legacy_compact">Compact Slip (Prev 2)</option>
                              <option value="custom">Custom Dynamic Grid</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">
                              Paper Size
                            </label>
                            <select
                              disabled={!canManage}
                              value={draft.printConfig.paperSize}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  paperSize: e.target.value as PrintLayoutConfig['paperSize'],
                                }))
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                            >
                              <option value="A4">A4 (210 x 297 mm)</option>
                              <option value="A5">A5 (148 x 210 mm)</option>
                              <option value="custom">Custom Size (mm)</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">
                              Orientation
                            </label>
                            <select
                              disabled={!canManage}
                              value={draft.printConfig.orientation}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  orientation: e.target.value as PrintLayoutConfig['orientation'],
                                }))
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                            >
                              <option value="portrait">Portrait</option>
                              <option value="landscape">Landscape</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">
                              Font Family / Size
                            </label>
                            <div className="flex gap-1">
                              <select
                                disabled={!canManage}
                                value={draft.printConfig.fontFamily}
                                onChange={(e) =>
                                  updatePrintConfig((p) => ({
                                    ...p,
                                    fontFamily: e.target.value as PrintLayoutConfig['fontFamily'],
                                  }))
                                }
                                className="w-2/3 px-1.5 py-1.5 rounded border border-slate-300 bg-white"
                              >
                                <option value="sans">Sans</option>
                                <option value="serif">Serif</option>
                                <option value="mono">Mono</option>
                              </select>
                              <input
                                type="number"
                                min={7}
                                max={15}
                                disabled={!canManage}
                                value={draft.printConfig.fontSizePt}
                                onChange={(e) =>
                                  updatePrintConfig((p) => ({
                                    ...p,
                                    fontSizePt: Number(e.target.value) || 10,
                                  }))
                                }
                                className="w-1/3 px-1.5 py-1.5 rounded border border-slate-300 bg-white text-center font-mono"
                              />
                            </div>
                          </div>
                        </div>

                        {draft.printConfig.paperSize === 'custom' && (
                          <div className="grid grid-cols-2 gap-2.5 text-xs">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                                Custom Width (mm)
                              </label>
                              <input
                                type="number"
                                min={80}
                                max={450}
                                value={draft.printConfig.customWidthMm}
                                onChange={(e) =>
                                  updatePrintConfig((p) => ({
                                    ...p,
                                    customWidthMm: Number(e.target.value) || 210,
                                  }))
                                }
                                className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                                Custom Height (mm)
                              </label>
                              <input
                                type="number"
                                min={80}
                                max={650}
                                value={draft.printConfig.customHeightMm}
                                onChange={(e) =>
                                  updatePrintConfig((p) => ({
                                    ...p,
                                    customHeightMm: Number(e.target.value) || 297,
                                  }))
                                }
                                className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                              />
                            </div>
                          </div>
                        )}

                        {/* Margins & Borders & Colors */}
                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600">Top mm</label>
                            <input
                              type="number"
                              min={0}
                              max={40}
                              value={draft.printConfig.marginsMm.top}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  marginsMm: { ...p.marginsMm, top: Number(e.target.value) || 0 },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600">Right mm</label>
                            <input
                              type="number"
                              min={0}
                              max={40}
                              value={draft.printConfig.marginsMm.right}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  marginsMm: { ...p.marginsMm, right: Number(e.target.value) || 0 },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600">Bottom mm</label>
                            <input
                              type="number"
                              min={0}
                              max={40}
                              value={draft.printConfig.marginsMm.bottom}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  marginsMm: { ...p.marginsMm, bottom: Number(e.target.value) || 0 },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600">Left mm</label>
                            <input
                              type="number"
                              min={0}
                              max={40}
                              value={draft.printConfig.marginsMm.left}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  marginsMm: { ...p.marginsMm, left: Number(e.target.value) || 0 },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600">Border</label>
                            <select
                              value={draft.printConfig.borderStyle}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  borderStyle: e.target.value as PrintLayoutConfig['borderStyle'],
                                }))
                              }
                              className="w-full px-1.5 py-1 rounded border border-slate-300 bg-white"
                            >
                              <option value="solid">Solid</option>
                              <option value="dashed">Dashed</option>
                              <option value="none">None</option>
                            </select>
                          </div>
                          <div className="flex items-end gap-1.5">
                            <div className="flex-1">
                              <label className="block text-[10px] font-bold text-slate-600">Accent</label>
                              <input
                                type="color"
                                value={draft.printConfig.accentColor}
                                onChange={(e) =>
                                  updatePrintConfig((p) => ({ ...p, accentColor: e.target.value }))
                                }
                                className="w-full h-7 rounded border border-slate-300 cursor-pointer"
                              />
                            </div>
                            <div className="flex-1">
                              <label className="block text-[10px] font-bold text-slate-600">Line</label>
                              <input
                                type="color"
                                value={draft.printConfig.borderColor}
                                onChange={(e) =>
                                  updatePrintConfig((p) => ({ ...p, borderColor: e.target.value }))
                                }
                                className="w-full h-7 rounded border border-slate-300 cursor-pointer"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Header / Footer / Branding Toggles */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                              Document Heading Title
                            </label>
                            <input
                              value={draft.printConfig.documentTitle}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({ ...p, documentTitle: e.target.value }))
                              }
                              className="w-full px-2.5 py-1 rounded border border-slate-300 bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                              Header Subtitle
                            </label>
                            <input
                              value={draft.printConfig.headerSubtitle}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({ ...p, headerSubtitle: e.target.value }))
                              }
                              className="w-full px-2.5 py-1 rounded border border-slate-300 bg-white"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                              Footer / Terms Note
                            </label>
                            <textarea
                              rows={2}
                              value={draft.printConfig.footerNote}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({ ...p, footerNote: e.target.value }))
                              }
                              className="w-full px-2.5 py-1 rounded border border-slate-300 bg-white"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-4 text-xs text-slate-700 pt-1">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.printConfig.showLogo}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({ ...p, showLogo: e.target.checked }))
                              }
                            />
                            <span>Show Company Logo</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.printConfig.showJurisdictionHeader}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  showJurisdictionHeader: e.target.checked,
                                }))
                              }
                            />
                            <span>Show Jurisdiction Banner</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.printConfig.showReceiverSign}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  showReceiverSign: e.target.checked,
                                }))
                              }
                            />
                            <span>Show Receiver Sign Box</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.printConfig.showSignature}
                              onChange={(e) =>
                                updatePrintConfig((p) => ({
                                  ...p,
                                  showSignature: e.target.checked,
                                }))
                              }
                            />
                            <span>Show Authorised Signatory</span>
                          </label>
                        </div>
                      </div>

                      {/* Print Fields Reordering & Properties */}
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          Print Fields (Independent Order, Labels &amp; Widths)
                        </h3>
                        <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-[380px] overflow-y-auto">
                          {[...draft.printConfig.fields]
                            .sort((a, b) => a.order - b.order)
                            .map((pf, idx, arr) => (
                              <div
                                key={pf.key}
                                draggable={canManage}
                                onDragStart={() => setDraggedPrintKey(pf.key)}
                                onDragOver={(e) => {
                                  if (canManage) e.preventDefault();
                                }}
                                onDrop={() => {
                                  if (draggedPrintKey) reorderPrintField(draggedPrintKey, pf.key);
                                  setDraggedPrintKey(null);
                                }}
                                className={`p-2 flex flex-wrap items-center gap-2 text-xs ${
                                  pf.visible ? 'bg-white' : 'bg-slate-50 opacity-70'
                                }`}
                              >
                                <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" />
                                <button
                                  type="button"
                                  disabled={!canManage || idx === 0}
                                  onClick={() => movePrintField(pf.key, -1)}
                                  className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25 cursor-pointer"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!canManage || idx === arr.length - 1}
                                  onClick={() => movePrintField(pf.key, 1)}
                                  className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25 cursor-pointer"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>

                                <input
                                  disabled={!canManage}
                                  value={pf.label}
                                  onChange={(e) =>
                                    updatePrintConfig((prev) => ({
                                      ...prev,
                                      fields: prev.fields.map((x) =>
                                        x.key === pf.key ? { ...x, label: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  className="flex-1 min-w-[120px] px-2 py-1 rounded border border-slate-300 bg-white font-medium"
                                />

                                <select
                                  disabled={!canManage}
                                  value={pf.colSpan}
                                  onChange={(e) =>
                                    updatePrintConfig((prev) => ({
                                      ...prev,
                                      fields: prev.fields.map((x) =>
                                        x.key === pf.key
                                          ? { ...x, colSpan: Number(e.target.value) as PrintFieldConfig['colSpan'] }
                                          : x
                                      ),
                                    }))
                                  }
                                  className="px-2 py-1 text-[11px] rounded border border-slate-200 bg-slate-50"
                                >
                                  <option value={3}>1/4</option>
                                  <option value={4}>1/3</option>
                                  <option value={6}>1/2</option>
                                  <option value={8}>2/3</option>
                                  <option value={12}>Full</option>
                                </select>

                                <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    disabled={!canManage}
                                    checked={Boolean(pf.bold)}
                                    onChange={(e) =>
                                      updatePrintConfig((prev) => ({
                                        ...prev,
                                        fields: prev.fields.map((x) =>
                                          x.key === pf.key ? { ...x, bold: e.target.checked } : x
                                        ),
                                      }))
                                    }
                                  />
                                  <span>Bold</span>
                                </label>

                                {Boolean(pf.lockedVisible) || isCoreProtectedPrintField(selectedModule, pf.key) ? (
                                  <span
                                    title="Core / calculated print output — can be renamed or reordered, cannot be hidden"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-100 text-slate-600 text-[10px] font-medium"
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span>Core</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={!canManage}
                                    onClick={() =>
                                      updatePrintConfig((prev) => ({
                                        ...prev,
                                        fields: prev.fields.map((x) =>
                                          x.key === pf.key ? { ...x, visible: !x.visible } : x
                                        ),
                                      }))
                                    }
                                    className={`px-2 py-1 rounded border text-[11px] cursor-pointer ${
                                      pf.visible
                                        ? 'bg-white border-slate-300 text-slate-700'
                                        : 'bg-slate-200 border-slate-300 text-slate-500'
                                    }`}
                                  >
                                    {pf.visible ? 'Print' : 'Skip'}
                                  </button>
                                )}
                              </div>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB B: LIST / TABLE COLUMNS DESIGNER */}
                  {editorTab === 'list' && (
                    <div className="p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div>
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                            Register / Table Column Visibility &amp; Order
                          </h3>
                          <p className="text-[11px] text-slate-500">
                            Control which columns appear on the module list table and CSV exports. Actions remain pinned on the right.
                          </p>
                        </div>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() =>
                              updateListConfig(() =>
                                mergeMissingListColumns(
                                  buildDefaultListConfig(selectedModule),
                                  selectedModule,
                                  draft.entryConfig,
                                  draft.editConfig
                                )
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-[11px] font-semibold cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset Columns</span>
                          </button>
                        )}
                      </div>

                      <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-[540px] overflow-y-auto">
                        {[...draftListConfig.columns]
                          .sort((a, b) => a.order - b.order)
                          .map((col, idx, arr) => (
                            <div
                              key={col.key}
                              className={`p-2.5 flex flex-wrap items-center gap-2 text-xs ${
                                col.visible ? 'bg-white' : 'bg-slate-50 opacity-75'
                              }`}
                            >
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={!canManage || idx === 0}
                                  onClick={() => moveListColumn(col.key, -1)}
                                  className="p-1 rounded border border-slate-200 text-slate-500 hover:text-slate-900 disabled:opacity-25 cursor-pointer"
                                  title="Move column left / up"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!canManage || idx === arr.length - 1}
                                  onClick={() => moveListColumn(col.key, 1)}
                                  className="p-1 rounded border border-slate-200 text-slate-500 hover:text-slate-900 disabled:opacity-25 cursor-pointer"
                                  title="Move column right / down"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                              </div>

                              <input
                                disabled={!canManage}
                                value={col.label}
                                onChange={(e) =>
                                  updateListConfig((prev) => ({
                                    columns: prev.columns.map((x) =>
                                      x.key === col.key ? { ...x, label: e.target.value } : x
                                    ),
                                  }))
                                }
                                className="flex-1 min-w-[140px] px-2.5 py-1 rounded border border-slate-300 bg-white font-medium"
                              />

                              <span className="text-[10px] font-mono text-slate-400">
                                {col.key}
                              </span>

                              <select
                                disabled={!canManage}
                                value={col.align || 'left'}
                                onChange={(e) =>
                                  updateListConfig((prev) => ({
                                    columns: prev.columns.map((x) =>
                                      x.key === col.key
                                        ? { ...x, align: e.target.value as ListColumnConfig['align'] }
                                        : x
                                    ),
                                  }))
                                }
                                className="px-2 py-1 text-[11px] rounded border border-slate-200 bg-slate-50"
                              >
                                <option value="left">Left</option>
                                <option value="center">Center</option>
                                <option value="right">Right</option>
                              </select>

                              <button
                                type="button"
                                disabled={!canManage || Boolean(col.lockedVisible)}
                                onClick={() =>
                                  updateListConfig((prev) => ({
                                    columns: prev.columns.map((x) =>
                                      x.key === col.key && !x.lockedVisible
                                        ? { ...x, visible: !x.visible }
                                        : x
                                    ),
                                  }))
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-60 ${
                                  col.visible
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                    : 'bg-slate-200 border-slate-300 text-slate-600'
                                }`}
                              >
                                {col.lockedVisible ? (
                                  <>
                                    <Lock className="w-3 h-3" />
                                    <span>Locked</span>
                                  </>
                                ) : col.visible ? (
                                  <>
                                    <Eye className="w-3 h-3" />
                                    <span>Shown</span>
                                  </>
                                ) : (
                                  <>
                                    <EyeOff className="w-3 h-3" />
                                    <span>Hidden</span>
                                  </>
                                )}
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Preview Panel */}
                <div className="2xl:col-span-6 bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 bg-slate-900 text-white">
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-blue-300" />
                      <span className="text-xs font-bold uppercase tracking-wider">
                        Live Preview
                      </span>
                    </div>
                    <div className="flex items-center gap-1 bg-slate-800 p-0.5 rounded-md">
                      {(['entry', 'edit', 'list', 'print'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setPreviewTab(tab)}
                          className={`px-2.5 py-1 rounded text-[11px] font-semibold capitalize cursor-pointer ${
                            previewTab === tab
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {tab === 'entry'
                            ? 'Entry Form'
                            : tab === 'edit'
                            ? 'Edit Form'
                            : tab === 'list'
                            ? 'List Table'
                            : 'Print Format'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 bg-slate-100/70 max-h-[820px] overflow-y-auto">
                    {previewTab === 'list' ? (
                      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
                        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900">
                            {currentModuleMeta.label} — Configured Table Preview
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {draftListConfig.columns.filter((c) => c.visible).length} visible columns
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                              <tr>
                                {draftListConfig.columns
                                  .filter((c) => c.visible)
                                  .sort((a, b) => a.order - b.order)
                                  .map((c) => (
                                    <th
                                      key={c.key}
                                      className={`py-2.5 px-3 whitespace-nowrap ${
                                        c.align === 'right'
                                          ? 'text-right'
                                          : c.align === 'center'
                                          ? 'text-center'
                                          : 'text-left'
                                      }`}
                                    >
                                      {c.label}
                                    </th>
                                  ))}
                                <th className="py-2.5 px-3 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr className="border-b border-slate-100">
                                {draftListConfig.columns
                                  .filter((c) => c.visible)
                                  .sort((a, b) => a.order - b.order)
                                  .map((c) => (
                                    <td
                                      key={c.key}
                                      className={`py-2.5 px-3 text-slate-700 ${
                                        c.align === 'right'
                                          ? 'text-right font-mono'
                                          : c.align === 'center'
                                          ? 'text-center'
                                          : 'text-left'
                                      }`}
                                    >
                                      {sampleVals[c.key] || 'Sample Data'}
                                    </td>
                                  ))}
                                <td className="py-2.5 px-3 text-right text-slate-400">
                                  Edit · Print · Del
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : previewTab === 'print' ? (
                      <DynamicPrintDocument
                        printConfig={draft.printConfig}
                        company={erp?.activeCompany}
                        logoUrl={branding.logoUrl}
                        signatureUrl={branding.signatureUrl}
                        values={sampleVals}
                        physicalLrProps={
                          selectedModule === 'loading' || selectedModule === 'lr_entry'
                            ? {
                                company: erp?.activeCompany,
                                logoUrl: branding.logoUrl,
                                signatureUrl: branding.signatureUrl,
                                consignorDisplayName: sampleVals.consignorName,
                                consigneeDisplayName: sampleVals.consigneeName,
                                vehicleDisplayName: sampleVals.vehicleNumber,
                                data: {
                                  lrNumber: sampleVals.lrNumber,
                                  lrDate: sampleVals.lrDate,
                                  consignorId: sampleVals.consignorId,
                                  consigneeId: sampleVals.consigneeId,
                                  loadingStation: sampleVals.loadingStation,
                                  destinationStation: sampleVals.destinationStation,
                                  productName: sampleVals.productName,
                                  tankNumber: sampleVals.tankNumber,
                                  vesselDetails: sampleVals.vesselDetails,
                                  billOfEntry: sampleVals.billOfEntry,
                                  freightOrderNumber: sampleVals.freightOrderNumber,
                                  poNumber: sampleVals.poNumber,
                                  vehicleId: sampleVals.vehicleId,
                                  driverDisplayText: sampleVals.driverDisplayText,
                                  grossWeight: sampleVals.grossWeight,
                                  tareWeight: sampleVals.tareWeight,
                                  netWeight: sampleVals.netWeight,
                                  effectiveNetWeight: 16.4,
                                  totalFreight: 40180,
                                },
                              }
                            : undefined
                        }
                      />
                    ) : (() => {
                        const previewCfg =
                          previewTab === 'edit' && !draft.syncEditWithEntry
                            ? draft.editConfig
                            : draft.entryConfig;

                        if (
                          previewCfg.formStyleVariant === 'physical_lr' &&
                          (selectedModule === 'loading' || selectedModule === 'lr_entry')
                        ) {
                          return (
                            <PhysicalLrSheet
                              mode="edit"
                              company={erp?.activeCompany}
                              logoUrl={branding.logoUrl}
                              signatureUrl={branding.signatureUrl}
                              entryConfig={previewCfg}
                              consignorOptions={[{ value: '1', label: sampleVals.consignorName }]}
                              consigneeOptions={[{ value: '1', label: sampleVals.consigneeName }]}
                              stationOptions={[{ value: sampleVals.loadingStation, label: sampleVals.loadingStation }]}
                              productOptions={[{ value: sampleVals.productName, label: sampleVals.productName }]}
                              vehicleOptions={[{ value: '1', label: sampleVals.vehicleNumber }]}
                              data={{
                                lrNumber: previewTab === 'edit' ? sampleVals.lrNumber : '',
                                lrDate: sampleVals.lrDate,
                                consignorId: previewTab === 'edit' ? '1' : '',
                                consigneeId: previewTab === 'edit' ? '1' : '',
                                loadingStation: previewTab === 'edit' ? sampleVals.loadingStation : '',
                                destinationStation: previewTab === 'edit' ? sampleVals.destinationStation : '',
                                productName: previewTab === 'edit' ? sampleVals.productName : '',
                                tankNumber: previewTab === 'edit' ? sampleVals.tankNumber : '',
                                vesselDetails: previewTab === 'edit' ? sampleVals.vesselDetails : '',
                                billOfEntry: previewTab === 'edit' ? sampleVals.billOfEntry : '',
                                freightOrderNumber: previewTab === 'edit' ? sampleVals.freightOrderNumber : '',
                                poNumber: previewTab === 'edit' ? sampleVals.poNumber : '',
                                vehicleId: previewTab === 'edit' ? '1' : '',
                                driverDisplayText: previewTab === 'edit' ? sampleVals.driverDisplayText : 'Auto-fetched from Driver Master',
                                hasDriverMatch: previewTab === 'edit',
                                grossWeight: previewTab === 'edit' ? sampleVals.grossWeight : '',
                                tareWeight: previewTab === 'edit' ? sampleVals.tareWeight : '',
                                netWeight: previewTab === 'edit' ? sampleVals.netWeight : '',
                                effectiveNetWeight: previewTab === 'edit' ? 16.4 : 0,
                                totalFreight: previewTab === 'edit' ? 40180 : 0,
                              }}
                            />
                          );
                        }

                        return (
                          <DynamicFieldsGrid
                            config={previewCfg}
                            readOnlyPreview
                            renderField={({ field, inputClassName, style }) => (
                              <input
                                readOnly
                                value={previewTab === 'edit' ? sampleVals[field.key] || '' : ''}
                                placeholder={field.placeholder || field.label}
                                style={style}
                                className={inputClassName}
                              />
                            )}
                          />
                        );
                      })()}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Confirmation Modals */}
      <ConfirmModal
        open={confirmApplyOpen}
        title={`Apply "${draft?.name}" to ${currentModuleMeta.label}?`}
        description="This immediately switches New Add, Edit Existing Entry, View Details, Print Format, and PDF Export across this module for your company. Existing database records remain 100% intact."
        confirmLabel="Apply Layout Now"
        busy={busy}
        onConfirm={handleApplyLayout}
        onCancel={() => setConfirmApplyOpen(false)}
      />

      <ConfirmModal
        open={confirmResetOpen}
        title="Reset Form Layout to Default?"
        description="Restores the factory field order, labels, print margins, and visibility for this preset. Custom fields stored in existing records remain untouched."
        confirmLabel="Reset to Default"
        busy={busy}
        onConfirm={handleResetToDefault}
        onCancel={() => setConfirmResetOpen(false)}
      />

      <ConfirmModal
        open={confirmDeleteOpen}
        title={`Delete custom layout "${draft?.name}"?`}
        description="This deletes this saved custom form layout template. Active system layouts and transaction records are unaffected."
        confirmLabel="Delete Custom Layout"
        busy={busy}
        onConfirm={handleDeleteCustom}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
