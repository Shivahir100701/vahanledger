import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Download,
  FileText,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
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
import { CustomerRow, PartyRow } from './CustomersMasterView';
import { VehicleRow } from './VehiclesMasterView';
import { DriverRow, DriverVehicleAssignmentRow } from './DriversMasterView';
import { SupplierRow } from './SuppliersMasterView';
import { ConfirmModal } from './ConfirmModal';
import { SearchableSelect } from './SearchableSelect';
import {
  AiOcrButton,
  AiOcrScannerModal,
  OcrExtractedRecord,
  OcrSourceFilePayload,
} from './AiOcrScannerModal';
import { CompanyBrandingAssets, getCompanyBranding } from '../lib/branding';
import { navigateToEdit, ErpNavigateEditDetail } from '../lib/navigation';
import { resolveBillingCustomerFromConsignor } from '../lib/master-matcher';
import { downloadDynamicModulePdf, downloadLoadingEntryPdf } from '../lib/loading-pdf';
import { PhysicalLrSheet } from './PhysicalLrSheet';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { ListColumnCustomizer } from './ListColumnCustomizer';
import { QuickAddMasterKind, QuickAddMasterModal } from './QuickAddMasterModal';
import { applyBuiltinAutoFillRules } from '../shared/builtin-autofill';
import { LoadingRegisterPanel } from './lr/LoadingRegisterPanel';
import { LrBatchPrintAndQrModal } from './lr/LrBatchPrintAndQrModal';
import { TripSettlementPanel } from './operations/TripSettlementPanel';
import { Lr360View } from './Lr360View';
import { LrRegisterRow } from '../shared/lr-register-types';
import {
  LR_LOADING_STATUSES,
  OrderToLrPrefillDetail,
  PartyOrderItem,
} from '../shared/orders-types';
import {
  evaluateShortageAgainstRule,
  FREIGHT_RATE_BASES,
  matchShortageToleranceRule,
  ShortageToleranceRuleRow,
} from '../shared/erp-new-modules';

type OpsQuickAddTarget =
  | {
      kind: 'party';
      field: 'consignorId' | 'consigneeId';
      partyType: 'consignor' | 'consignee';
      searchText?: string;
    }
  | {
      kind: 'reference';
      masterType: 'station' | 'product' | 'expense_category';
      field: 'loadingStation' | 'destinationStation' | 'productName' | 'expenseCategory';
      searchText?: string;
    }
  | {
      kind: 'vehicle';
      formTarget: 'lr' | 'diesel' | 'expense';
      searchText?: string;
    }
  | { kind: 'customer'; searchText?: string }
  | { kind: 'driver'; searchText?: string }
  | { kind: 'supplier'; searchText?: string };

interface LrRow {
  id: number;
  lrNumber: string;
  lrDate: string;
  vehicleId: number;
  driverId: number;
  customerId: number;
  consignorId: number | null;
  consigneeId: number | null;
  productName: string;
  loadingStation: string;
  destinationStation: string;
  grossWeight: string;
  tareWeight: string;
  netWeight: string;
  freightRate: string;
  totalFreight: string;
  gstRate: string;
  gstAmount: string;
  vesselDetails: string | null;
  freightOrderNumber: string | null;
  tankNumber: string | null;
  billOfEntry: string | null;
  poNumber: string | null;
  gatePassNumber: string | null;
  terminalJetty: string | null;
  remarks: string | null;
  unloadingDate: string | null;
  unloadingNetWeight: string | null;
  shortageQty: string | null;
  unloadingStatus: string;
  billingStatus: string;
  podStatus?: string;
  podReturnedDate?: string | null;
  ewayBillNumber?: string | null;
  ewayBillDate?: string | null;
  ewayBillValidUntil?: string | null;
  branchName?: string | null;
  financialYear?: string | null;
  orderId?: number | null;
  orderPlanId?: number | null;
  ownershipType?: string | null;
  marketVendorId?: number | null;
  loadingStatus?: string | null;
  rateBasis?: string | null;
  additionalDocDetails?: string | null;
  attachmentDocId: number | null;
  ocrExtractedData: Record<string, any> | null;
  approvalStatus?: string;
  customFields?: Record<string, unknown>;
  createdAt?: string | null;
  updatedAt?: string | null;
}

interface DieselRow {
  id: number;
  entryDate: string;
  vehicleId: number;
  driverId: number | null;
  supplierId: number | null;
  lrId?: number | null;
  lrNumber?: string | null;
  pumpName: string;
  quantityLitres: string;
  ratePerLitre: string;
  totalAmount: string;
  odometerReading: number | null;
  paymentMode: string;
  invoiceNumber: string | null;
  remarks: string | null;
  customFields?: Record<string, unknown>;
}

interface ExpenseRow {
  id: number;
  expenseDate: string;
  vehicleId: number;
  lrId?: number | null;
  lrNumber?: string | null;
  category: string;
  amount: string;
  paymentMode: string;
  accountName: string;
  referenceNumber: string | null;
  remarks: string | null;
  approvalStatus?: string;
  customFields?: Record<string, unknown>;
}

interface FreightRateRef {
  id: number;
  customerId: number;
  productName: string;
  fromStation: string;
  toStation: string;
  rateAmount: string;
}

interface ReferenceMini {
  id: number;
  masterType: string;
  name: string;
  code: string | null;
}

export interface OperationsViewProps {
  initialTab?: 'lrs' | 'diesel' | 'expenses' | 'trip_settlement';
  targetEdit?: ErpNavigateEditDetail | null;
  onTargetHandled?: () => void;
  orderLrPrefill?: OrderToLrPrefillDetail | null;
  onOrderLrPrefillHandled?: () => void;
  targetLr360Id?: number | null;
  onTargetLr360Handled?: () => void;
}

export function OperationsView({
  initialTab = 'lrs',
  targetEdit,
  onTargetHandled,
  orderLrPrefill,
  onOrderLrPrefillHandled,
  targetLr360Id,
  onTargetLr360Handled,
}: OperationsViewProps = {}) {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const [tab, setTab] = useState<'lrs' | 'diesel' | 'expenses' | 'trip_settlement'>(initialTab);
  const [lrs, setLrs] = useState<LrRow[]>([]);
  const [diesel, setDiesel] = useState<DieselRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [parties, setParties] = useState<PartyRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [drivers, setDrivers] = useState<DriverRow[]>([]);
  const [driverAssignments, setDriverAssignments] = useState<DriverVehicleAssignmentRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [rates, setRates] = useState<FreightRateRef[]>([]);
  const [refs, setRefs] = useState<ReferenceMini[]>([]);
  const [shortageRules, setShortageRules] = useState<ShortageToleranceRuleRow[]>([]);
  const [partyOrders, setPartyOrders] = useState<PartyOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ocrNotice, setOcrNotice] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [unloadModalLr, setUnloadModalLr] = useState<LrRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'lrs' | 'diesel' | 'expenses'; id: number; label: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedPrintLr, setSelectedPrintLr] = useState<LrRow | null>(null);
  const [selectedPrintUnloadLr, setSelectedPrintUnloadLr] = useState<LrRow | null>(null);
  const [selectedPrintDiesel, setSelectedPrintDiesel] = useState<DieselRow | null>(null);
  const [selectedPrintExpense, setSelectedPrintExpense] = useState<ExpenseRow | null>(null);
  const [lrCopyType, setLrCopyType] = useState<'consignor' | 'consignee' | 'driver' | 'transporter'>('consignor');
  const [branding, setBranding] = useState<CompanyBrandingAssets>({});

  const loadingFormTemplate = getModuleConfig('loading');
  const lrEntryFormTemplate = getModuleConfig('lr_entry');
  const effectiveLrTemplate = useMemo(() => {
    const lt = loadingFormTemplate.updatedAt ? Date.parse(loadingFormTemplate.updatedAt) : 0;
    const rt = lrEntryFormTemplate.updatedAt ? Date.parse(lrEntryFormTemplate.updatedAt) : 0;
    const lrHasCustom =
      lrEntryFormTemplate.templateKey !== 'current' ||
      lrEntryFormTemplate.entryConfig.fields.some((f) => f.isCustom || f.key.startsWith('cf_'));
    const loadingHasCustom =
      loadingFormTemplate.templateKey !== 'current' ||
      loadingFormTemplate.entryConfig.fields.some((f) => f.isCustom || f.key.startsWith('cf_'));
    if (lrHasCustom && (!loadingHasCustom || rt > lt)) return lrEntryFormTemplate;
    return loadingFormTemplate;
  }, [loadingFormTemplate, lrEntryFormTemplate]);
  const unloadingFormTemplate = getModuleConfig('unloading');
  const dieselFormTemplate = getModuleConfig('diesel_entry');
  const expenseFormTemplate = getModuleConfig('vehicle_expense');

  // Unified LR 360 Detail View
  const [viewingLr, setViewingLr] = useState<LrRow | null>(null);

  // Upgraded Loading Register refresh counter & batch print/QR modal
  const [registerRefreshToken, setRegisterRefreshToken] = useState(0);
  const [registerTotalCount, setRegisterTotalCount] = useState<number | null>(null);
  const [batchPrintModal, setBatchPrintModal] = useState<{
    mode: 'batch_lr' | 'barcode_qr';
    rows: LrRegisterRow[];
  } | null>(null);

  // Pending / Uploaded OCR document & metadata for LR form (only persisted on Save)
  const [lrAttachmentDocId, setLrAttachmentDocId] = useState<number | null>(null);
  const [lrAttachmentName, setLrAttachmentName] = useState('');
  const [pendingOcrSourceFile, setPendingOcrSourceFile] = useState<OcrSourceFilePayload | null>(null);
  const [lrOcrExtractedData, setLrOcrExtractedData] = useState<Record<string, any> | null>(null);
  const [customerAutoNote, setCustomerAutoNote] = useState<string | null>(null);
  const [quickAddTarget, setQuickAddTarget] = useState<OpsQuickAddTarget | null>(null);
  const canQuickAddMaster = hasPermission('masters.write');

  useEffect(() => {
    if (erp?.activeCompany.id) {
      setBranding(getCompanyBranding(erp.activeCompany.id));
    }
    const onBrandingChange = () => {
      if (erp?.activeCompany.id) {
        setBranding(getCompanyBranding(erp.activeCompany.id));
      }
    };
    window.addEventListener('company_branding_updated', onBrandingChange);
    return () => window.removeEventListener('company_branding_updated', onBrandingChange);
  }, [erp?.activeCompany.id]);

  const today = new Date().toISOString().slice(0, 10);

  const emptyLrForm = {
    lrNumber: '',
    lrDate: today,
    orderId: '',
    orderPlanId: '',
    ownershipType: 'own' as 'own' | 'market',
    marketVendorId: '',
    loadingStatus: 'loaded',
    rateBasis: 'per_mt',
    vehicleId: '',
    driverId: '',
    customerId: '',
    consignorId: '',
    consigneeId: '',
    productName: '',
    loadingStation: '',
    destinationStation: '',
    grossWeight: '',
    tareWeight: '',
    netWeight: '',
    freightRate: '',
    gstRate: '0',
    vesselDetails: '',
    freightOrderNumber: '',
    tankNumber: '',
    billOfEntry: '',
    poNumber: '',
    gatePassNumber: '',
    terminalJetty: '',
    ewayBillNumber: '',
    ewayBillDate: '',
    ewayBillValidUntil: '',
    additionalDocDetails: '',
    remarks: '',
  };

  const emptyDieselForm = {
    entryDate: today,
    vehicleId: '',
    driverId: '',
    supplierId: '',
    lrId: '',
    pumpName: '',
    quantityLitres: '',
    ratePerLitre: '91.40',
    odometerReading: '',
    paymentMode: 'credit' as 'credit' | 'cash' | 'card' | 'bank',
    invoiceNumber: '',
    remarks: '',
  };

  const emptyExpForm = {
    expenseDate: today,
    vehicleId: '',
    lrId: '',
    category: 'Repairs & Maintenance',
    amount: '',
    paymentMode: 'bank' as 'bank' | 'cash' | 'fastag' | 'credit',
    accountName: 'HDFC Bank Current A/c',
    referenceNumber: '',
    remarks: '',
  };

  const [lrForm, setLrForm] = useState(emptyLrForm);
  const [dieselForm, setDieselForm] = useState(emptyDieselForm);
  const [expForm, setExpForm] = useState(emptyExpForm);
  const [lrCustomFields, setLrCustomFields] = useState<Record<string, unknown>>({});
  const [unloadCustomFields, setUnloadCustomFields] = useState<Record<string, unknown>>({});
  const [dieselCustomFields, setDieselCustomFields] = useState<Record<string, unknown>>({});
  const [expCustomFields, setExpCustomFields] = useState<Record<string, unknown>>({});
  const [condBlockErrors, setCondBlockErrors] = useState<string[]>([]);
  const [unloadCondBlockErrors, setUnloadCondBlockErrors] = useState<string[]>([]);

  const [unloadForm, setUnloadForm] = useState({
    unloadingDate: today,
    grossWeight: '',
    tareWeight: '',
    unloadingNetWeight: '',
    remarks: '',
  });

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [lrRes, dRes, eRes, cRes, pRes, vRes, drvRes, assignRes, sRes, rRes, refRes, srRes, ordRes] = await Promise.all([
        apiRequest<LrRow[]>('/api/operations/lrs'),
        apiRequest<DieselRow[]>('/api/operations/diesel'),
        apiRequest<ExpenseRow[]>('/api/operations/expenses'),
        apiRequest<CustomerRow[]>('/api/masters/customers'),
        apiRequest<PartyRow[]>('/api/masters/parties'),
        apiRequest<VehicleRow[]>('/api/masters/vehicles'),
        apiRequest<DriverRow[]>('/api/masters/drivers'),
        apiRequest<DriverVehicleAssignmentRow[]>('/api/masters/driver-assignments'),
        apiRequest<SupplierRow[]>('/api/masters/suppliers'),
        apiRequest<FreightRateRef[]>('/api/masters/freight-rates'),
        apiRequest<ReferenceMini[]>('/api/masters/references'),
        apiRequest<ShortageToleranceRuleRow[]>('/api/operations/shortage-rules').catch(
          () => [] as ShortageToleranceRuleRow[]
        ),
        apiRequest<{ orders: PartyOrderItem[] }>('/api/orders').catch(() => ({ orders: [] as PartyOrderItem[] })),
      ]);
      setLrs(lrRes);
      setDiesel(dRes);
      setExpenses(eRes);
      setCustomers(cRes);
      setParties(pRes);
      setVehicles(vRes);
      setDrivers(drvRes);
      setDriverAssignments(assignRes);
      setSuppliers(sRes);
      setRates(rRes);
      setRefs(refRes);
      setShortageRules(srRes);
      setPartyOrders(Array.isArray(ordRes?.orders) ? ordRes.orders : []);
      setRegisterRefreshToken((t) => t + 1);
    } catch (err: any) {
      setError(err?.message || 'Failed to load operations data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadAll();
  }, [erp?.activeCompany.id, loadAll]);

  const vehicleMap = useMemo(() => new Map(vehicles.map((v) => [v.id, v.registrationNumber])), [vehicles]);
  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c.customerName])), [customers]);
  const partyMap = useMemo(() => new Map(parties.map((p) => [p.id, p.name])), [parties]);
  const driverMap = useMemo(() => new Map(drivers.map((d) => [d.id, `${d.fullName} S/o ${d.fatherName}`])), [drivers]);

  // 2-char auto-filter SearchableSelect option arrays
  const vehicleOptions = useMemo(
    () =>
      vehicles.map((v) => ({
        value: String(v.id),
        label: v.registrationNumber,
        subLabel: `${v.vehicleType} · ${v.status}`,
      })),
    [vehicles]
  );

  const driverOptions = useMemo(
    () =>
      drivers.map((d) => ({
        value: String(d.id),
        label: `${d.fullName} S/o ${d.fatherName}`,
        subLabel: `${d.mobile} · DL ${d.licenceNumber}`,
      })),
    [drivers]
  );

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: `${c.gstin || c.mobile}`,
      })),
    [customers]
  );

  const consignorOptions = useMemo(
    () =>
      parties
        .filter((p) => p.partyType === 'consignor' || p.partyType === 'both')
        .map((p) => ({
          value: String(p.id),
          label: p.name,
          subLabel: `${p.city || 'Consignor'} · ${p.gstin || p.mobile || ''}`,
        })),
    [parties]
  );

  const consigneeOptions = useMemo(
    () =>
      parties
        .filter((p) => p.partyType === 'consignee' || p.partyType === 'both')
        .map((p) => ({
          value: String(p.id),
          label: p.name,
          subLabel: `${p.city || 'Consignee'} · ${p.gstin || p.mobile || ''}`,
        })),
    [parties]
  );

  const productOptions = useMemo(
    () =>
      refs
        .filter((r) => r.masterType === 'product')
        .map((r) => ({ value: r.name, label: r.name, subLabel: r.code || 'Product Master' })),
    [refs]
  );

  const stationOptions = useMemo(
    () =>
      refs
        .filter((r) => r.masterType === 'station')
        .map((r) => ({ value: r.name, label: r.name, subLabel: r.code || 'Station Master' })),
    [refs]
  );

  const pumpOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; subLabel?: string }>();
    suppliers
      .filter((s) => s.supplierType === 'fuel_pump')
      .forEach((p) =>
        map.set(p.supplierName.toLowerCase(), {
          value: p.supplierName,
          label: p.supplierName,
          subLabel: `Fuel Supplier · ${p.mobile}`,
        })
      );
    refs
      .filter((r) => r.masterType === 'fuel_pump')
      .forEach((p) => {
        if (!map.has(p.name.toLowerCase())) {
          map.set(p.name.toLowerCase(), { value: p.name, label: p.name, subLabel: p.code || 'Pump Master' });
        }
      });
    return Array.from(map.values());
  }, [suppliers, refs]);

  const expenseCategoryOptions = useMemo(() => {
    const list = refs.filter((r) => r.masterType === 'expense_category').map((r) => r.name);
    const defaults = [
      'Repairs & Maintenance',
      'Tyres & Tubes',
      'Toll & HDFC FASTag',
      'Insurance, Permit & Fitness',
      'Challan & RTO Expenses',
      'Driver Trip Bata & Expenses',
    ];
    const uniq = Array.from(new Set([...list, ...defaults]));
    return uniq.map((cat) => ({ value: cat, label: cat }));
  }, [refs]);

  const computedLrNet = useMemo(() => {
    const manual = Number(lrForm.netWeight);
    if (manual > 0) return manual;
    return Math.max(0, Number(lrForm.grossWeight || 0) - Number(lrForm.tareWeight || 0));
  }, [lrForm.grossWeight, lrForm.tareWeight, lrForm.netWeight]);

  const computedLrFreight = useMemo(() => {
    const rate = Number(lrForm.freightRate || 0);
    if (lrForm.rateBasis === 'fixed_trip') return rate;
    return computedLrNet > 0 ? computedLrNet * rate : rate;
  }, [computedLrNet, lrForm.freightRate, lrForm.rateBasis]);

  const resolveDriverForVehicleOnDate = useCallback(
    (vehicleIdNum: number, dateStr: string): { driver: DriverRow | null; assignment: DriverVehicleAssignmentRow | null } => {
      if (!vehicleIdNum || !dateStr) return { driver: null, assignment: null };
      const matchingAssign = driverAssignments.find(
        (a) =>
          a.vehicleId === vehicleIdNum &&
          a.assignedDate <= dateStr &&
          (!a.unassignedDate || dateStr <= a.unassignedDate)
      );
      if (matchingAssign) {
        const drv = drivers.find((d) => d.id === matchingAssign.driverId) || null;
        return { driver: drv, assignment: matchingAssign };
      }
      const fallbackDrv =
        drivers.find(
          (d) =>
            d.assignedVehicleId === vehicleIdNum &&
            (!d.vehicleAssignedFrom || d.vehicleAssignedFrom <= dateStr) &&
            (!d.vehicleAssignedTo || dateStr <= d.vehicleAssignedTo)
        ) || null;
      return { driver: fallbackDrv, assignment: null };
    },
    [driverAssignments, drivers]
  );

  const editingBaseLrRef = useRef<{ vehicleId: string; lrDate: string; driverId: string } | null>(null);

  const matchedLrDriverInfo = useMemo(() => {
    if (!lrForm.vehicleId || !lrForm.lrDate) return { driver: null, assignment: null };
    return resolveDriverForVehicleOnDate(Number(lrForm.vehicleId), lrForm.lrDate);
  }, [lrForm.vehicleId, lrForm.lrDate, resolveDriverForVehicleOnDate]);

  const effectiveEditDriver = useMemo(() => {
    if (matchedLrDriverInfo.driver) return matchedLrDriverInfo.driver;
    const base = editingBaseLrRef.current;
    if (editingId && base && base.vehicleId === lrForm.vehicleId && base.lrDate === lrForm.lrDate && base.driverId) {
      return drivers.find((d) => String(d.id) === base.driverId) || null;
    }
    return null;
  }, [matchedLrDriverInfo.driver, editingId, lrForm.vehicleId, lrForm.lrDate, drivers]);

  useEffect(() => {
    if (!drawerOpen || tab !== 'lrs') return;
    if (lrForm.ownershipType === 'market') return;
    if (!lrForm.vehicleId || !lrForm.lrDate) {
      if (lrForm.driverId) {
        setLrForm((prev) => ({ ...prev, driverId: '' }));
      }
      return;
    }
    if (matchedLrDriverInfo.driver) {
      const nextDriverId = String(matchedLrDriverInfo.driver.id);
      if (lrForm.driverId !== nextDriverId) {
        setLrForm((prev) => ({ ...prev, driverId: nextDriverId }));
      }
      return;
    }
    const base = editingBaseLrRef.current;
    if (editingId && base && base.vehicleId === lrForm.vehicleId && base.lrDate === lrForm.lrDate && base.driverId) {
      if (lrForm.driverId !== base.driverId) {
        setLrForm((prev) => ({ ...prev, driverId: base.driverId }));
      }
      return;
    }
    if (lrForm.orderPlanId && lrForm.driverId) {
      return;
    }
    if (lrForm.driverId) {
      setLrForm((prev) => ({ ...prev, driverId: '' }));
    }
  }, [
    drawerOpen,
    tab,
    editingId,
    lrForm.ownershipType,
    lrForm.orderPlanId,
    lrForm.vehicleId,
    lrForm.lrDate,
    lrForm.driverId,
    matchedLrDriverInfo.driver,
  ]);

  const applyLrAutoFill = (
    triggerField: string,
    sourceRecord: Record<string, unknown> | null | undefined,
    extraFormState: Record<string, unknown> = {}
  ) => {
    const activeCfg =
      editingId && !effectiveLrTemplate.syncEditWithEntry
        ? effectiveLrTemplate.editConfig
        : effectiveLrTemplate.entryConfig;
    const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
      rules: activeCfg.autoFillRules,
      triggerField,
      sourceRecord,
      currentFormValues: { ...lrForm, ...extraFormState },
      currentCustomFields: lrCustomFields,
    });
    if (Object.keys(customFieldsPatch).length > 0) {
      setLrCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
    }
    return formPatch;
  };

  const handleVehicleSelect = (vehicleIdStr: string) => {
    const vid = Number(vehicleIdStr);
    const { driver } = resolveDriverForVehicleOnDate(vid, lrForm.lrDate);
    const veh = vehicles.find((v) => String(v.id) === vehicleIdStr);
    const driverIdStr = driver ? String(driver.id) : '';
    const extraPatch = applyLrAutoFill(
      'vehicleId',
      veh
        ? ({ ...veh, assignedDriverName: driver?.fullName || '' } as Record<string, unknown>)
        : null,
      { vehicleId: vehicleIdStr, driverId: driverIdStr }
    );
    setLrForm((prev) => ({
      ...prev,
      ...extraPatch,
      vehicleId: vehicleIdStr,
      driverId: driverIdStr,
    }));
  };

  const handleConsignorSelect = (consignorIdStr: string) => {
    const party = parties.find((p) => String(p.id) === consignorIdStr);
    const { customer, reason } = resolveBillingCustomerFromConsignor(party, customers);
    const extraPatch = applyLrAutoFill(
      'consignorId',
      party ? (party as unknown as Record<string, unknown>) : null,
      { consignorId: consignorIdStr }
    );
    if (customer) {
      const matchedRate = rates.find((r) => r.customerId === customer.id);
      setCustomerAutoNote(`Auto-selected from Consignor (${reason})`);
      setLrForm((prev) => ({
        ...prev,
        ...extraPatch,
        consignorId: consignorIdStr,
        customerId: String(customer.id),
        productName: matchedRate && !prev.productName ? matchedRate.productName : prev.productName,
        loadingStation: matchedRate && !prev.loadingStation ? matchedRate.fromStation : prev.loadingStation,
        destinationStation: matchedRate && !prev.destinationStation ? matchedRate.toStation : prev.destinationStation,
        freightRate: matchedRate && !prev.freightRate ? matchedRate.rateAmount : prev.freightRate,
      }));
    } else {
      setCustomerAutoNote(null);
      setLrForm((prev) => ({
        ...prev,
        ...extraPatch,
        consignorId: consignorIdStr,
      }));
    }
  };

  const handleConsigneeSelect = (consigneeIdStr: string) => {
    const party = parties.find((p) => String(p.id) === consigneeIdStr);
    const extraPatch = applyLrAutoFill(
      'consigneeId',
      party ? (party as unknown as Record<string, unknown>) : null,
      { consigneeId: consigneeIdStr }
    );
    setLrForm((prev) => ({
      ...prev,
      ...extraPatch,
      consigneeId: consigneeIdStr,
    }));
  };

  const handleCustomerSelect = (customerIdStr: string) => {
    const cid = Number(customerIdStr);
    const matchedRate = rates.find((r) => r.customerId === cid);
    const cust = customers.find((c) => c.id === cid);
    const extraPatch = applyLrAutoFill(
      'customerId',
      cust ? (cust as unknown as Record<string, unknown>) : null,
      { customerId: customerIdStr }
    );
    setCustomerAutoNote(null);
    setLrForm((prev) => ({
      ...prev,
      ...extraPatch,
      customerId: customerIdStr,
      productName: matchedRate && !prev.productName ? matchedRate.productName : prev.productName,
      loadingStation: matchedRate && !prev.loadingStation ? matchedRate.fromStation : prev.loadingStation,
      destinationStation: matchedRate && !prev.destinationStation ? matchedRate.toStation : prev.destinationStation,
      freightRate: matchedRate && !prev.freightRate ? matchedRate.rateAmount : prev.freightRate,
    }));
  };

  const handleDieselVehicleSelect = (vehicleIdStr: string) => {
    const veh = vehicles.find((v) => String(v.id) === vehicleIdStr);
    const activeCfg =
      editingId && !dieselFormTemplate.syncEditWithEntry
        ? dieselFormTemplate.editConfig
        : dieselFormTemplate.entryConfig;
    const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
      rules: activeCfg.autoFillRules,
      triggerField: 'vehicleId',
      sourceRecord: veh ? (veh as unknown as Record<string, unknown>) : null,
      currentFormValues: dieselForm as unknown as Record<string, unknown>,
      currentCustomFields: dieselCustomFields,
    });
    if (Object.keys(customFieldsPatch).length > 0) {
      setDieselCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
    }
    setDieselForm((prev) => ({ ...prev, ...formPatch, vehicleId: vehicleIdStr }));
  };

  const handleDieselDriverSelect = (driverIdStr: string) => {
    const drv = drivers.find((d) => String(d.id) === driverIdStr);
    const activeCfg =
      editingId && !dieselFormTemplate.syncEditWithEntry
        ? dieselFormTemplate.editConfig
        : dieselFormTemplate.entryConfig;
    const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
      rules: activeCfg.autoFillRules,
      triggerField: 'driverId',
      sourceRecord: drv ? (drv as unknown as Record<string, unknown>) : null,
      currentFormValues: dieselForm as unknown as Record<string, unknown>,
      currentCustomFields: dieselCustomFields,
    });
    if (Object.keys(customFieldsPatch).length > 0) {
      setDieselCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
    }
    setDieselForm((prev) => ({ ...prev, ...formPatch, driverId: driverIdStr }));
  };

  const handleDieselPumpSelect = (pumpVal: string) => {
    const sup = suppliers.find(
      (s) => s.supplierName.toLowerCase() === pumpVal.trim().toLowerCase()
    );
    const activeCfg =
      editingId && !dieselFormTemplate.syncEditWithEntry
        ? dieselFormTemplate.editConfig
        : dieselFormTemplate.entryConfig;
    const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
      rules: activeCfg.autoFillRules,
      triggerField: 'supplierId',
      sourceRecord: sup ? (sup as unknown as Record<string, unknown>) : null,
      currentFormValues: dieselForm as unknown as Record<string, unknown>,
      currentCustomFields: dieselCustomFields,
    });
    if (Object.keys(customFieldsPatch).length > 0) {
      setDieselCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
    }
    setDieselForm((prev) => ({
      ...prev,
      ...formPatch,
      pumpName: pumpVal,
      ...(sup ? { supplierId: String(sup.id) } : {}),
    }));
  };

  const handleExpVehicleSelect = (vehicleIdStr: string) => {
    const veh = vehicles.find((v) => String(v.id) === vehicleIdStr);
    const activeCfg =
      editingId && !expenseFormTemplate.syncEditWithEntry
        ? expenseFormTemplate.editConfig
        : expenseFormTemplate.entryConfig;
    const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
      rules: activeCfg.autoFillRules,
      triggerField: 'vehicleId',
      sourceRecord: veh ? (veh as unknown as Record<string, unknown>) : null,
      currentFormValues: expForm as unknown as Record<string, unknown>,
      currentCustomFields: expCustomFields,
    });
    if (Object.keys(customFieldsPatch).length > 0) {
      setExpCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
    }
    setExpForm((prev) => ({ ...prev, ...formPatch, vehicleId: vehicleIdStr }));
  };

  const vehicleTypeNames = useMemo(
    () => refs.filter((r) => r.masterType === 'vehicle_type').map((r) => r.name),
    [refs]
  );

  const handleQuickAddCreated = (created: any) => {
    if (!quickAddTarget || !created) return;
    if (quickAddTarget.kind === 'party') {
      const partyCreated = created as PartyRow;
      setParties((prev) => [partyCreated, ...prev.filter((p) => p.id !== partyCreated.id)]);
      const nextId = String(partyCreated.id);
      if (quickAddTarget.field === 'consignorId') {
        const { customer, reason } = resolveBillingCustomerFromConsignor(partyCreated, customers);
        if (customer) {
          const matchedRate = rates.find((r) => r.customerId === customer.id);
          setCustomerAutoNote(`Auto-selected from Consignor (${reason})`);
          setLrForm((prev) => ({
            ...prev,
            consignorId: nextId,
            customerId: String(customer.id),
            productName: matchedRate && !prev.productName ? matchedRate.productName : prev.productName,
            loadingStation: matchedRate && !prev.loadingStation ? matchedRate.fromStation : prev.loadingStation,
            destinationStation: matchedRate && !prev.destinationStation ? matchedRate.toStation : prev.destinationStation,
            freightRate: matchedRate && !prev.freightRate ? matchedRate.rateAmount : prev.freightRate,
          }));
        } else {
          setCustomerAutoNote(null);
          setLrForm((prev) => ({ ...prev, consignorId: nextId }));
        }
      } else {
        setLrForm((prev) => ({ ...prev, consigneeId: nextId }));
      }
    } else if (quickAddTarget.kind === 'customer') {
      const custCreated = created as CustomerRow;
      setCustomers((prev) => [custCreated, ...prev.filter((c) => c.id !== custCreated.id)]);
      handleCustomerSelect(String(custCreated.id));
    } else if (quickAddTarget.kind === 'vehicle') {
      const vehCreated = created as VehicleRow;
      setVehicles((prev) => [vehCreated, ...prev.filter((v) => v.id !== vehCreated.id)]);
      const nextVehId = String(vehCreated.id);
      if (quickAddTarget.formTarget === 'lr') {
        handleVehicleSelect(nextVehId);
      } else if (quickAddTarget.formTarget === 'diesel') {
        setDieselForm((prev) => ({ ...prev, vehicleId: nextVehId }));
      } else {
        setExpForm((prev) => ({ ...prev, vehicleId: nextVehId }));
      }
    } else if (quickAddTarget.kind === 'driver') {
      const drvCreated = created as DriverRow;
      setDrivers((prev) => [drvCreated, ...prev.filter((d) => d.id !== drvCreated.id)]);
      setDieselForm((prev) => ({ ...prev, driverId: String(drvCreated.id) }));
    } else if (quickAddTarget.kind === 'supplier') {
      const supCreated = created as SupplierRow;
      setSuppliers((prev) => [supCreated, ...prev.filter((s) => s.id !== supCreated.id)]);
      setDieselForm((prev) => ({
        ...prev,
        supplierId: String(supCreated.id),
        pumpName: supCreated.supplierName,
      }));
    } else if (quickAddTarget.kind === 'reference') {
      const refCreated = created as ReferenceMini;
      setRefs((prev) => [refCreated, ...prev.filter((r) => r.id !== refCreated.id)]);
      if (quickAddTarget.field === 'loadingStation') {
        setLrForm((prev) => ({ ...prev, loadingStation: refCreated.name }));
      } else if (quickAddTarget.field === 'destinationStation') {
        setLrForm((prev) => ({ ...prev, destinationStation: refCreated.name }));
      } else if (quickAddTarget.field === 'productName') {
        setLrForm((prev) => ({ ...prev, productName: refCreated.name }));
      } else if (quickAddTarget.field === 'expenseCategory') {
        setExpForm((prev) => ({ ...prev, category: refCreated.name }));
      }
    }
  };

  const openViewingLr = (lr: LrRow) => {
    setTab('lrs');
    setViewingLr(lr);
  };

  const openUnloadModalForLr = (lr: LrRow) => {
    setUnloadCondBlockErrors([]);
    setUnloadModalLr(lr);
    setUnloadCustomFields(lr.customFields || {});
    setUnloadForm({
      unloadingDate: lr.unloadingDate || today,
      grossWeight: '',
      tareWeight: '',
      unloadingNetWeight: lr.unloadingNetWeight || lr.netWeight,
      remarks: lr.remarks || '',
    });
  };

  const openCreateDrawer = () => {
    setEditingId(null);
    editingBaseLrRef.current = null;
    setError(null);
    setOcrNotice(null);
    setCustomerAutoNote(null);
    setCondBlockErrors([]);
    if (tab === 'lrs') {
      setLrAttachmentDocId(null);
      setLrAttachmentName('');
      setPendingOcrSourceFile(null);
      setLrOcrExtractedData(null);
      setLrCustomFields({});
      setLrForm({
        ...emptyLrForm,
        lrNumber: '',
        gstRate: '0',
      });
    } else if (tab === 'diesel') {
      setDieselCustomFields({});
      setDieselForm(emptyDieselForm);
    } else {
      setExpCustomFields({});
      setExpForm(emptyExpForm);
    }
    setDrawerOpen(true);
  };

  const openEditLr = (lr: LrRow) => {
    setTab('lrs');
    setEditingId(lr.id);
    editingBaseLrRef.current = {
      vehicleId: String(lr.vehicleId),
      lrDate: lr.lrDate,
      driverId: String(lr.driverId),
    };
    setError(null);
    setOcrNotice(null);
    setCustomerAutoNote(null);
    setCondBlockErrors([]);
    setLrAttachmentDocId(lr.attachmentDocId || null);
    setLrAttachmentName(lr.attachmentDocId ? `Attached Document #${lr.attachmentDocId}` : '');
    setPendingOcrSourceFile(null);
    setLrOcrExtractedData(lr.ocrExtractedData || null);
    setLrCustomFields(lr.customFields || {});
    setLrForm({
      lrNumber: lr.lrNumber,
      lrDate: lr.lrDate,
      orderId: lr.orderId ? String(lr.orderId) : '',
      orderPlanId: lr.orderPlanId ? String(lr.orderPlanId) : '',
      ownershipType: lr.ownershipType === 'market' ? 'market' : 'own',
      marketVendorId: lr.marketVendorId ? String(lr.marketVendorId) : '',
      loadingStatus: lr.loadingStatus || (lr.unloadingStatus === 'completed' ? 'unloaded' : 'loaded'),
      rateBasis: lr.rateBasis || 'per_mt',
      vehicleId: String(lr.vehicleId),
      driverId: String(lr.driverId),
      customerId: String(lr.customerId),
      consignorId: lr.consignorId ? String(lr.consignorId) : '',
      consigneeId: lr.consigneeId ? String(lr.consigneeId) : '',
      productName: lr.productName,
      loadingStation: lr.loadingStation,
      destinationStation: lr.destinationStation,
      grossWeight: lr.grossWeight,
      tareWeight: lr.tareWeight,
      netWeight: lr.netWeight,
      freightRate: lr.freightRate,
      gstRate: '0',
      vesselDetails: lr.vesselDetails || '',
      freightOrderNumber: lr.freightOrderNumber || '',
      tankNumber: lr.tankNumber || '',
      billOfEntry: lr.billOfEntry || '',
      poNumber: lr.poNumber || '',
      gatePassNumber: lr.gatePassNumber || '',
      terminalJetty: lr.terminalJetty || '',
      ewayBillNumber: lr.ewayBillNumber || '',
      ewayBillDate: lr.ewayBillDate || '',
      ewayBillValidUntil: lr.ewayBillValidUntil || '',
      additionalDocDetails: lr.additionalDocDetails || '',
      remarks: lr.remarks || '',
    });
    setDrawerOpen(true);
  };

  const openEditDiesel = (d: DieselRow) => {
    setTab('diesel');
    setEditingId(d.id);
    setError(null);
    setOcrNotice(null);
    setCondBlockErrors([]);
    setDieselCustomFields(d.customFields || {});
    setDieselForm({
      entryDate: d.entryDate,
      vehicleId: String(d.vehicleId),
      driverId: d.driverId ? String(d.driverId) : '',
      supplierId: d.supplierId ? String(d.supplierId) : '',
      lrId: d.lrId ? String(d.lrId) : '',
      pumpName: d.pumpName,
      quantityLitres: d.quantityLitres,
      ratePerLitre: d.ratePerLitre,
      odometerReading: d.odometerReading ? String(d.odometerReading) : '',
      paymentMode: (d.paymentMode as any) || 'credit',
      invoiceNumber: d.invoiceNumber || '',
      remarks: d.remarks || '',
    });
    setDrawerOpen(true);
  };

  const openEditExpense = (ex: ExpenseRow) => {
    setTab('expenses');
    setEditingId(ex.id);
    setError(null);
    setOcrNotice(null);
    setCondBlockErrors([]);
    setExpCustomFields(ex.customFields || {});
    setExpForm({
      expenseDate: ex.expenseDate,
      vehicleId: String(ex.vehicleId),
      lrId: ex.lrId ? String(ex.lrId) : '',
      category: ex.category,
      amount: ex.amount,
      paymentMode: (ex.paymentMode as any) || 'bank',
      accountName: ex.accountName || 'HDFC Bank Current A/c',
      referenceNumber: ex.referenceNumber || '',
      remarks: ex.remarks || '',
    });
    setDrawerOpen(true);
  };

  useEffect(() => {
    if (!targetEdit) return;
    if (targetEdit.type === 'lr' && lrs.length > 0) {
      const match = lrs.find(
        (l) =>
          (targetEdit.id && l.id === targetEdit.id) ||
          (targetEdit.identifier && l.lrNumber.toLowerCase() === targetEdit.identifier.toLowerCase())
      );
      if (match) {
        openEditLr(match);
        onTargetHandled?.();
      }
    } else if (targetEdit.type === 'diesel' && diesel.length > 0) {
      const match = diesel.find(
        (d) =>
          (targetEdit.id && d.id === targetEdit.id) ||
          (targetEdit.identifier && d.invoiceNumber && d.invoiceNumber.toLowerCase() === targetEdit.identifier.toLowerCase())
      );
      if (match) {
        openEditDiesel(match);
        onTargetHandled?.();
      }
    } else if (targetEdit.type === 'expense' && expenses.length > 0) {
      const match = expenses.find(
        (e) =>
          (targetEdit.id && e.id === targetEdit.id) ||
          (targetEdit.identifier &&
            (e.referenceNumber?.toLowerCase() === targetEdit.identifier.toLowerCase() ||
             e.category.toLowerCase() === targetEdit.identifier.toLowerCase()))
      );
      if (match) {
        openEditExpense(match);
        onTargetHandled?.();
      }
    }
  }, [targetEdit, lrs, diesel, expenses, onTargetHandled]);

  // Module 2 -> Module 3 one-click "Create LR" handoff from Orders & Planning Board
  useEffect(() => {
    if (!orderLrPrefill) return;
    setTab('lrs');
    setViewingLr(null);
    setEditingId(null);
    editingBaseLrRef.current = null;
    setError(null);
    setCondBlockErrors([]);
    setLrAttachmentDocId(null);
    setLrAttachmentName('');
    setPendingOcrSourceFile(null);
    setLrOcrExtractedData(null);
    setLrCustomFields({});
    setCustomerAutoNote(
      `Pre-filled from Party Order ${orderLrPrefill.orderNumber} (${orderLrPrefill.ownershipType === 'market' ? 'Market Vehicle' : 'Own Fleet'})`
    );
    setLrForm({
      ...emptyLrForm,
      lrDate: orderLrPrefill.lrDate || today,
      orderId: String(orderLrPrefill.orderId),
      orderPlanId: orderLrPrefill.orderPlanId ? String(orderLrPrefill.orderPlanId) : '',
      ownershipType: orderLrPrefill.ownershipType,
      marketVendorId: orderLrPrefill.marketVendorId ? String(orderLrPrefill.marketVendorId) : '',
      loadingStatus: 'loaded',
      rateBasis: orderLrPrefill.rateBasis || 'per_mt',
      vehicleId: orderLrPrefill.vehicleId ? String(orderLrPrefill.vehicleId) : '',
      driverId: orderLrPrefill.driverId ? String(orderLrPrefill.driverId) : '',
      customerId: String(orderLrPrefill.customerId),
      productName: orderLrPrefill.productName || '',
      loadingStation: orderLrPrefill.loadingStation || '',
      destinationStation: orderLrPrefill.destinationStation || '',
      netWeight: orderLrPrefill.plannedQtyMt ? String(orderLrPrefill.plannedQtyMt) : '',
      freightRate: orderLrPrefill.freightRate ? String(orderLrPrefill.freightRate) : '',
      gstRate: '0',
    });
    setDrawerOpen(true);
    onOrderLrPrefillHandled?.();
  }, [orderLrPrefill, onOrderLrPrefillHandled]);

  // Direct deep-link into Unified LR 360° Detail View
  useEffect(() => {
    if (!targetLr360Id || lrs.length === 0) return;
    const match = lrs.find((l) => l.id === targetLr360Id);
    if (match) {
      setTab('lrs');
      setViewingLr(match);
      onTargetLr360Handled?.();
    }
  }, [targetLr360Id, lrs, onTargetLr360Handled]);

  const handleLrDocumentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError('Document file must be 4 MB or smaller.');
      e.target.value = '';
      return;
    }
    try {
      setError(null);
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected file'));
        reader.readAsDataURL(file);
      });
      const uploaded = await apiRequest<{ id: number; fileName: string }>('/api/operations/documents', {
        method: 'POST',
        body: {
          entityType: 'LR',
          entityId: editingId ? String(editingId) : 'draft',
          docCategory: 'LoadingDocument',
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          dataBase64,
        },
      });
      setLrAttachmentDocId(uploaded.id);
      setLrAttachmentName(uploaded.fileName);
      setPendingOcrSourceFile(null);
    } catch (err: any) {
      setError(err?.message || 'Document upload failed');
    }
    e.target.value = '';
  };

  const handleApplyOcr = (record: OcrExtractedRecord, sourceFile?: OcrSourceFilePayload) => {
    const f = record.fields || {};
    const m = record.matchedMasters || {};
    const matchedLabels = Object.entries(m)
      .filter(([, val]) => Boolean(val?.label))
      .map(([k, val]) => `${k}: ${val.label}`);

    if (tab === 'lrs') {
      const matchedVehId = m.vehicle?.id ? String(m.vehicle.id) : f.vehicleId ? String(f.vehicleId) : '';
      const targetDate = f.lrDate || lrForm.lrDate;
      const { driver: assignedDrv } = matchedVehId
        ? resolveDriverForVehicleOnDate(Number(matchedVehId), targetDate)
        : { driver: null };
      const matchedDrvId = assignedDrv ? String(assignedDrv.id) : '';
      const matchedConsignorId = m.consignor?.id ? String(m.consignor.id) : f.consignorId ? String(f.consignorId) : '';

      let resolvedCustomerId = m.customer?.id ? String(m.customer.id) : f.customerId ? String(f.customerId) : '';
      let autoNote: string | null = null;
      if (!resolvedCustomerId && matchedConsignorId) {
        const consParty = parties.find((p) => String(p.id) === matchedConsignorId);
        const res = resolveBillingCustomerFromConsignor(consParty, customers);
        if (res.customer) {
          resolvedCustomerId = String(res.customer.id);
          autoNote = `Auto-selected from Consignor (${res.reason})`;
        }
      } else if (resolvedCustomerId && matchedConsignorId) {
        autoNote = 'Billing Customer matched from Consignor';
      }

      const matchedRate = resolvedCustomerId
        ? rates.find((r) => r.customerId === Number(resolvedCustomerId))
        : undefined;

      setCustomerAutoNote(autoNote);
      setPendingOcrSourceFile(sourceFile || null);
      if (sourceFile) {
        setLrAttachmentDocId(null);
        setLrAttachmentName(sourceFile.fileName);
      }
      setLrOcrExtractedData({
        summary: record.summary,
        fields: record.fields,
        matchedMasters: record.matchedMasters,
        sourceFileName: record.sourceFileName,
        scannedAt: new Date().toISOString(),
      });

      setLrForm((prev) => ({
        ...prev,
        lrNumber: f.lrNumber ? String(f.lrNumber).toUpperCase() : prev.lrNumber,
        lrDate: f.lrDate || prev.lrDate,
        vehicleId: matchedVehId || prev.vehicleId,
        driverId: matchedDrvId,
        customerId: resolvedCustomerId || prev.customerId,
        consignorId: matchedConsignorId || prev.consignorId,
        consigneeId: m.consignee?.id ? String(m.consignee.id) : f.consigneeId ? String(f.consigneeId) : prev.consigneeId,
        productName: m.product?.label || f.productName || matchedRate?.productName || prev.productName,
        loadingStation: m.loadingStation?.label || f.loadingStation || matchedRate?.fromStation || prev.loadingStation,
        destinationStation: m.destinationStation?.label || f.destinationStation || matchedRate?.toStation || prev.destinationStation,
        grossWeight: f.grossWeight ? String(f.grossWeight) : prev.grossWeight,
        tareWeight: f.tareWeight ? String(f.tareWeight) : prev.tareWeight,
        netWeight: f.netWeight ? String(f.netWeight) : prev.netWeight,
        freightRate: f.freightRate ? String(f.freightRate) : matchedRate && !prev.freightRate ? matchedRate.rateAmount : prev.freightRate,
        gstRate: '0',
        vesselDetails: f.vesselDetails || prev.vesselDetails,
        freightOrderNumber: f.freightOrderNumber || prev.freightOrderNumber,
        tankNumber: f.tankNumber || prev.tankNumber,
        billOfEntry: f.billOfEntry || prev.billOfEntry,
        poNumber: f.poNumber || prev.poNumber,
        gatePassNumber: f.gatePassNumber || prev.gatePassNumber,
        terminalJetty: f.terminalJetty || prev.terminalJetty,
        additionalDocDetails: f.additionalDocDetails || prev.additionalDocDetails,
        remarks: f.remarks || prev.remarks,
      }));
    } else if (tab === 'diesel') {
      const matchedSup = m.supplier?.id ? suppliers.find((s) => s.id === m.supplier.id) : undefined;
      setDieselForm((prev) => ({
        ...prev,
        entryDate: f.entryDate || prev.entryDate,
        vehicleId: m.vehicle?.id ? String(m.vehicle.id) : prev.vehicleId,
        driverId: m.driver?.id ? String(m.driver.id) : prev.driverId,
        supplierId: matchedSup ? String(matchedSup.id) : prev.supplierId,
        pumpName: m.pump?.label || matchedSup?.supplierName || f.pumpName || prev.pumpName,
        quantityLitres: f.quantityLitres ? String(f.quantityLitres) : prev.quantityLitres,
        ratePerLitre: f.ratePerLitre ? String(f.ratePerLitre) : prev.ratePerLitre,
        odometerReading: f.odometerReading ? String(f.odometerReading) : prev.odometerReading,
        paymentMode: ['credit', 'cash', 'card', 'bank'].includes(String(f.paymentMode))
          ? (f.paymentMode as any)
          : prev.paymentMode,
        invoiceNumber: f.invoiceNumber ? String(f.invoiceNumber).toUpperCase() : prev.invoiceNumber,
        remarks: f.remarks || prev.remarks,
      }));
    } else {
      setExpForm((prev) => ({
        ...prev,
        expenseDate: f.expenseDate || prev.expenseDate,
        vehicleId: m.vehicle?.id ? String(m.vehicle.id) : prev.vehicleId,
        category: m.expenseCategory?.label || f.category || prev.category,
        amount: f.amount ? String(f.amount) : prev.amount,
        paymentMode: ['bank', 'cash', 'fastag', 'credit'].includes(String(f.paymentMode))
          ? (f.paymentMode as any)
          : prev.paymentMode,
        referenceNumber: f.referenceNumber || prev.referenceNumber,
        remarks: f.remarks || prev.remarks,
      }));
    }

    setOcrNotice(
      matchedLabels.length > 0
        ? `AI OCR populated from "${record.sourceFileName}" · Masters: ${matchedLabels.join(' | ')}`
        : `AI OCR populated from "${record.sourceFileName}". Verify fields & click Save Entry.`
    );
    if (!drawerOpen) setDrawerOpen(true);
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (condBlockErrors.length > 0) {
      setError(condBlockErrors[0]);
      return;
    }
    try {
      setSaving(true);
      setError(null);
      if (tab === 'lrs') {
        const trimmedLrNumber = lrForm.lrNumber.trim().toUpperCase();
        if (!trimmedLrNumber) {
          setError('LR Number is required.');
          setSaving(false);
          return;
        }
        if (lrForm.ownershipType === 'market' && !lrForm.marketVendorId) {
          setError('Market Transport Vendor is required when Ownership Type is Market.');
          setSaving(false);
          return;
        }
        if (!lrForm.driverId) {
          setError(
            lrForm.ownershipType === 'market'
              ? 'Select a driver for this market vehicle LR.'
              : `No driver assigned to the selected vehicle on ${lrForm.lrDate}. Assign a driver in Driver Master first.`
          );
          setSaving(false);
          return;
        }
        if (!lrForm.customerId) {
          setError('Billing Customer is required.');
          setSaving(false);
          return;
        }

        let finalAttachmentDocId = lrAttachmentDocId;
        if (!finalAttachmentDocId && pendingOcrSourceFile?.dataBase64) {
          try {
            const uploaded = await apiRequest<{ id: number; fileName: string }>('/api/operations/documents', {
              method: 'POST',
              body: {
                entityType: 'LR',
                entityId: editingId ? String(editingId) : trimmedLrNumber,
                docCategory: 'LoadingDocument',
                fileName: pendingOcrSourceFile.fileName,
                mimeType: pendingOcrSourceFile.mimeType,
                dataBase64: pendingOcrSourceFile.dataBase64,
              },
            });
            finalAttachmentDocId = uploaded.id;
          } catch {
            // Keep LR save proceeding even if optional scan storage fails
          }
        }

        const body = {
          ...lrForm,
          lrNumber: trimmedLrNumber,
          orderId: lrForm.orderId ? Number(lrForm.orderId) : null,
          orderPlanId: lrForm.orderPlanId ? Number(lrForm.orderPlanId) : null,
          ownershipType: lrForm.ownershipType,
          marketVendorId: lrForm.ownershipType === 'market' && lrForm.marketVendorId ? Number(lrForm.marketVendorId) : null,
          loadingStatus: lrForm.loadingStatus || 'loaded',
          rateBasis: lrForm.rateBasis || 'per_mt',
          vehicleId: Number(lrForm.vehicleId),
          driverId: Number(lrForm.driverId),
          customerId: Number(lrForm.customerId),
          consignorId: lrForm.consignorId ? Number(lrForm.consignorId) : null,
          consigneeId: lrForm.consigneeId ? Number(lrForm.consigneeId) : null,
          grossWeight: Number(lrForm.grossWeight || 0),
          tareWeight: Number(lrForm.tareWeight || 0),
          netWeight: computedLrNet,
          freightRate: Number(lrForm.freightRate || 0),
          gstRate: 0,
          vesselDetails: lrForm.vesselDetails.trim() || null,
          freightOrderNumber: lrForm.freightOrderNumber.trim() || null,
          tankNumber: lrForm.tankNumber.trim() || null,
          billOfEntry: lrForm.billOfEntry.trim() || null,
          ewayBillNumber: lrForm.ewayBillNumber.trim() || null,
          ewayBillDate: lrForm.ewayBillDate.trim() || null,
          ewayBillValidUntil: lrForm.ewayBillValidUntil.trim() || null,
          additionalDocDetails: lrForm.additionalDocDetails.trim() || null,
          attachmentDocId: finalAttachmentDocId || null,
          ocrExtractedData: lrOcrExtractedData || null,
          customFields: lrCustomFields,
        };
        let savedLr: LrRow | null = null;
        if (editingId) {
          savedLr = await apiRequest<LrRow>(`/api/operations/lrs/${editingId}`, { method: 'PUT', body });
        } else {
          savedLr = await apiRequest<LrRow>('/api/operations/lrs', { method: 'POST', body });
        }
        setPendingOcrSourceFile(null);
        setLrOcrExtractedData(null);
        if (viewingLr && savedLr && viewingLr.id === savedLr.id) {
          openViewingLr(savedLr);
        } else if (!editingId) {
          setViewingLr(null);
        }
      } else if (tab === 'diesel') {
        const matchedPumpSup = suppliers.find(
          (s) => s.supplierName.toLowerCase() === dieselForm.pumpName.trim().toLowerCase()
        );
        const body = {
          ...dieselForm,
          vehicleId: Number(dieselForm.vehicleId),
          driverId: dieselForm.driverId ? Number(dieselForm.driverId) : null,
          supplierId: dieselForm.supplierId
            ? Number(dieselForm.supplierId)
            : matchedPumpSup
            ? matchedPumpSup.id
            : null,
          lrId: dieselForm.lrId ? Number(dieselForm.lrId) : null,
          quantityLitres: Number(dieselForm.quantityLitres),
          ratePerLitre: Number(dieselForm.ratePerLitre),
          odometerReading: dieselForm.odometerReading ? Number(dieselForm.odometerReading) : null,
          customFields: dieselCustomFields,
        };
        if (editingId) {
          await apiRequest(`/api/operations/diesel/${editingId}`, { method: 'PUT', body });
        } else {
          await apiRequest('/api/operations/diesel', { method: 'POST', body });
        }
      } else {
        const body = {
          ...expForm,
          vehicleId: Number(expForm.vehicleId),
          lrId: expForm.lrId ? Number(expForm.lrId) : null,
          amount: Number(expForm.amount),
          customFields: expCustomFields,
        };
        if (editingId) {
          await apiRequest(`/api/operations/expenses/${editingId}`, { method: 'PUT', body });
        } else {
          await apiRequest('/api/operations/expenses', { method: 'POST', body });
        }
      }
      setDrawerOpen(false);
      setEditingId(null);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordUnloading = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unloadModalLr) return;
    if (unloadCondBlockErrors.length > 0) {
      setError(unloadCondBlockErrors[0]);
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const net =
        Number(unloadForm.unloadingNetWeight) > 0
          ? Number(unloadForm.unloadingNetWeight)
          : Math.max(0, Number(unloadForm.grossWeight || 0) - Number(unloadForm.tareWeight || 0));
      await apiRequest(`/api/operations/lrs/${unloadModalLr.id}/unload`, {
        method: 'PATCH',
        body: {
          unloadingDate: unloadForm.unloadingDate,
          grossWeight: Number(unloadForm.grossWeight || 0),
          tareWeight: Number(unloadForm.tareWeight || 0),
          unloadingNetWeight: net,
          remarks: unloadForm.remarks,
          customFields: unloadCustomFields,
        },
      });
      setUnloadModalLr(null);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to record unloading');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setSaving(true);
      await apiRequest(`/api/operations/${deleteTarget.kind}/${deleteTarget.id}`, { method: 'DELETE' });
      if (viewingLr && deleteTarget.kind === 'lrs' && viewingLr.id === deleteTarget.id) {
        setViewingLr(null);
      }
      setDeleteTarget(null);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const filteredDiesel = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return diesel;
    return diesel.filter((d) =>
      `${d.invoiceNumber || ''} ${vehicleMap.get(d.vehicleId) || ''} ${d.pumpName} ${d.entryDate}`
        .toLowerCase()
        .includes(q)
    );
  }, [diesel, search, vehicleMap]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return expenses;
    return expenses.filter((ex) =>
      `${ex.category} ${vehicleMap.get(ex.vehicleId) || ''} ${ex.referenceNumber || ''} ${ex.remarks || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [expenses, search, vehicleMap]);

  const lrListModuleKey = effectiveLrTemplate.moduleKey;
  const visibleLrCols = useMemo(
    () => getListColumns(lrListModuleKey).filter((c) => c.visible),
    [getListColumns, lrListModuleKey]
  );
  const visibleDieselCols = useMemo(
    () => getListColumns('diesel_entry').filter((c) => c.visible),
    [getListColumns]
  );
  const visibleExpenseCols = useMemo(
    () => getListColumns('vehicle_expense').filter((c) => c.visible),
    [getListColumns]
  );

  const handleExportOpsCsv = () => {
    if (tab === 'lrs') {
      const cols: CsvColumnDef<LrRow>[] = [];
      const added = new Set<string>();
      const pushCol = (id: string, col: CsvColumnDef<LrRow>) => {
        if (added.has(id)) return;
        added.add(id);
        cols.push(col);
      };

      for (const c of visibleLrCols) {
        switch (c.key) {
          case 'lrDateNo':
            pushCol('lrNumber', { label: 'LR No.', value: (r) => r.lrNumber });
            pushCol('lrDate', { label: 'LR Date', value: (r) => r.lrDate });
            break;
          case 'vehicleDriver':
            pushCol('vehicleNo', { label: 'Vehicle No.', value: (r) => vehicleMap.get(r.vehicleId) || '' });
            pushCol('driverName', { label: 'Driver Name', value: (r) => driverMap.get(r.driverId) || '' });
            break;
          case 'partiesRoute':
            pushCol('customerName', { label: 'Billing Customer', value: (r) => customerMap.get(r.customerId) || '' });
            pushCol('consignorName', {
              label: 'Consignor',
              value: (r) => (r.consignorId ? partyMap.get(r.consignorId) || '' : ''),
            });
            pushCol('consigneeName', {
              label: 'Consignee',
              value: (r) => (r.consigneeId ? partyMap.get(r.consigneeId) || '' : ''),
            });
            pushCol('loadingStation', { label: 'Loading Station', value: (r) => r.loadingStation });
            pushCol('destinationStation', { label: 'Destination Station', value: (r) => r.destinationStation });
            pushCol('productName', { label: 'Product / Material', value: (r) => r.productName });
            break;
          case 'consignee':
            pushCol('consigneeName', {
              label: c.label || 'Consignee',
              value: (r) => (r.consigneeId ? partyMap.get(r.consigneeId) || '' : ''),
            });
            break;
          case 'productName':
            pushCol('productName', { label: c.label || 'Product / Material', value: (r) => r.productName });
            break;
          case 'portRefs':
            pushCol('vesselDetails', { label: 'Vessel No.', value: (r) => r.vesselDetails || '' });
            pushCol('freightOrderNumber', { label: 'FO No.', value: (r) => r.freightOrderNumber || '' });
            pushCol('tankNumber', { label: 'Tank No.', value: (r) => r.tankNumber || '' });
            pushCol('billOfEntry', { label: 'BE No.', value: (r) => r.billOfEntry || '' });
            break;
          case 'weights':
            pushCol('grossWeight', { label: 'Loaded Gross Wt (MT)', value: (r) => r.grossWeight });
            pushCol('tareWeight', { label: 'Loaded Tare Wt (MT)', value: (r) => r.tareWeight });
            pushCol('netWeight', { label: 'Loaded Net Wt (MT)', value: (r) => r.netWeight });
            pushCol('unloadingNetWeight', {
              label: 'Unloaded Net Wt (MT)',
              value: (r) => r.unloadingNetWeight || '',
            });
            break;
          case 'shortage':
            pushCol('shortageQty', { label: c.label || 'Shortage (MT)', value: (r) => r.shortageQty || '0' });
            break;
          case 'freight':
            pushCol('freightRate', { label: 'Freight Rate (Rs)', value: (r) => r.freightRate });
            pushCol('rateBasis', { label: 'Rate Basis', value: (r) => r.rateBasis || 'per_mt' });
            pushCol('totalFreight', { label: 'Total Freight (Rs, Ex-GST)', value: (r) => r.totalFreight });
            pushCol('loadingStatus', { label: 'Loading Status', value: (r) => r.loadingStatus || 'loaded' });
            break;
          case 'unloadingDate':
            pushCol('unloadingDate', { label: c.label || 'Unloading Date', value: (r) => r.unloadingDate || '' });
            break;
          case 'unloadingStatus':
            pushCol('unloadingStatus', { label: c.label || 'Unloading Status', value: (r) => r.unloadingStatus });
            break;
          case 'billingStatus':
            pushCol('billingStatus', { label: c.label || 'Billing Status', value: (r) => r.billingStatus });
            break;
          case 'remarks':
            pushCol('remarks', { label: c.label || 'Remarks', value: (r) => r.remarks || '' });
            break;
          default:
            if (c.isCustom || c.key.startsWith('cf_')) {
              pushCol(c.key, {
                key: c.key,
                label: c.label,
                value: (r) => getCustomFieldCsvValue(r.customFields, c.key),
              });
            }
            break;
        }
      }

      exportStructuredCsv('lr_loading_register', lrs, cols);
      return;
    }

    if (tab === 'diesel') {
      const cols: CsvColumnDef<DieselRow>[] = [];
      for (const c of visibleDieselCols) {
        switch (c.key) {
          case 'entryDateInvoice':
            cols.push({ label: 'Fuel Date', value: (d) => d.entryDate });
            cols.push({ label: 'Slip / Invoice No.', value: (d) => d.invoiceNumber || '' });
            break;
          case 'vehicle':
            cols.push({ label: 'Vehicle No.', value: (d) => vehicleMap.get(d.vehicleId) || '' });
            break;
          case 'driver':
            cols.push({ label: 'Driver Name', value: (d) => (d.driverId ? driverMap.get(d.driverId) || '' : '') });
            break;
          case 'pumpName':
            cols.push({ label: c.label || 'Fuel Pump', value: (d) => d.pumpName });
            break;
          case 'qtyRate':
            cols.push({ label: 'Quantity (Litres)', value: (d) => d.quantityLitres });
            cols.push({ label: 'Rate / Litre (Rs)', value: (d) => d.ratePerLitre });
            break;
          case 'odometer':
            cols.push({ label: 'Odometer (KM)', value: (d) => d.odometerReading ?? '' });
            break;
          case 'paymentMode':
            cols.push({ label: 'Payment Mode', value: (d) => d.paymentMode });
            break;
          case 'totalAmount':
            cols.push({ label: 'Total Amount (Rs)', value: (d) => d.totalAmount });
            break;
          case 'remarks':
            cols.push({ label: c.label || 'Remarks', value: (d) => d.remarks || '' });
            break;
          default:
            if (c.isCustom || c.key.startsWith('cf_')) {
              cols.push({
                key: c.key,
                label: c.label,
                value: (d) => getCustomFieldCsvValue(d.customFields, c.key),
              });
            }
            break;
        }
      }

      exportStructuredCsv('diesel_register', filteredDiesel, cols);
      return;
    }

    const cols: CsvColumnDef<ExpenseRow>[] = [];
    for (const c of visibleExpenseCols) {
      switch (c.key) {
        case 'expenseDate':
          cols.push({ label: c.label || 'Expense Date', value: (ex) => ex.expenseDate });
          break;
        case 'vehicle':
          cols.push({ label: c.label || 'Vehicle No.', value: (ex) => vehicleMap.get(ex.vehicleId) || '' });
          break;
        case 'categoryRef':
          cols.push({ label: 'Expense Category', value: (ex) => ex.category });
          cols.push({ label: 'Reference / Bill No.', value: (ex) => ex.referenceNumber || '' });
          break;
        case 'accountMode':
          cols.push({ label: 'Paid From Account', value: (ex) => ex.accountName });
          cols.push({ label: 'Payment Mode', value: (ex) => ex.paymentMode });
          break;
        case 'amount':
          cols.push({ label: 'Amount (Rs)', value: (ex) => ex.amount });
          break;
        case 'remarks':
          cols.push({ label: c.label || 'Remarks', value: (ex) => ex.remarks || '' });
          break;
        default:
          if (c.isCustom || c.key.startsWith('cf_')) {
            cols.push({
              key: c.key,
              label: c.label,
              value: (ex) => getCustomFieldCsvValue(ex.customFields, c.key),
            });
          }
          break;
      }
    }

    exportStructuredCsv('vehicle_expenses', filteredExpenses, cols);
  };

  const ocrModule = tab === 'lrs' ? 'lr' : tab === 'diesel' ? 'diesel' : 'expense';

  return (
    <>
    <div
      className={`space-y-5 ${
        selectedPrintLr ||
        selectedPrintUnloadLr ||
        selectedPrintDiesel ||
        selectedPrintExpense ||
        batchPrintModal
          ? 'no-print'
          : ''
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            {tab === 'lrs'
              ? 'LR, Loading & Unloading Register'
              : tab === 'diesel'
              ? 'Diesel & Fuel Issues'
              : tab === 'trip_settlement'
              ? 'Trip-Wise Settlement & Profitability'
              : 'Vehicle Operating Expenses'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tab === 'trip_settlement'
              ? 'Link diesel & trip expenses to LRs · Track driver bhatta, shortage & net trip profit margin'
              : 'AI multi-document OCR entry · e-Way Bill validity tracking · Full edit & unloading shortage reconciliation'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                setTab('lrs');
                setViewingLr(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'lrs'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              LRs ({registerTotalCount ?? lrs.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('diesel');
                setViewingLr(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'diesel'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Diesel ({diesel.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('expenses');
                setViewingLr(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'expenses'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Expenses ({expenses.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('trip_settlement');
                setViewingLr(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'trip_settlement'
                  ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Trip Settlement
            </button>
          </div>
          {tab !== 'trip_settlement' && hasPermission('operations.write') && (
            <AiOcrButton
              label={
                tab === 'lrs'
                  ? 'AI OCR Scan LR(s)'
                  : tab === 'diesel'
                  ? 'AI OCR Scan Diesel Slip(s)'
                  : 'AI OCR Scan Receipt(s)'
              }
              onClick={() => {
                openCreateDrawer();
                setOcrOpen(true);
              }}
            />
          )}
          {tab !== 'trip_settlement' && (
            <ListColumnCustomizer
              moduleKey={tab === 'lrs' ? lrListModuleKey : tab === 'diesel' ? 'diesel_entry' : 'vehicle_expense'}
            />
          )}
          {tab !== 'lrs' && tab !== 'trip_settlement' && (
            <button
              type="button"
              onClick={handleExportOpsCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          )}
          {tab !== 'trip_settlement' && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
          )}
          {tab !== 'trip_settlement' && hasPermission('operations.write') && (
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {tab === 'lrs' ? 'New LR Entry' : tab === 'diesel' ? 'Issue Diesel' : 'Log Expense'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Unified LR 360° Detail Workspace (Module 3) */}
      {tab === 'lrs' && viewingLr ? (
        <Lr360View
          lrId={viewingLr.id}
          onBack={() => setViewingLr(null)}
          onEdit={(id) => {
            const found = lrs.find((r) => r.id === id) || viewingLr;
            if (found) openEditLr(found);
          }}
          onPrint={(id) => {
            const found = lrs.find((r) => r.id === id) || viewingLr;
            if (found) setSelectedPrintLr(found);
          }}
          onRecordUnloading={(id) => {
            const found = lrs.find((r) => r.id === id) || viewingLr;
            if (found) openUnloadModalForLr(found);
          }}
        />
      ) : tab === 'lrs' ? (
        <>
          {error && !drawerOpen && !unloadModalLr && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">{error}</div>
          )}
          <LoadingRegisterPanel
            refreshToken={registerRefreshToken}
            visibleColumns={visibleLrCols}
            canWrite={hasPermission('operations.write')}
            canOverrideBilled={hasPermission('finance.write')}
            company={erp?.activeCompany}
            logoUrl={branding.logoUrl}
            signatureUrl={branding.signatureUrl}
            printConfig={effectiveLrTemplate.printConfig}
            printTemplateName={effectiveLrTemplate.printConfig.documentTitle || effectiveLrTemplate.templateKey}
            customers={customers}
            parties={parties}
            vehicles={vehicles}
            drivers={drivers}
            consignorOptions={consignorOptions}
            consigneeOptions={consigneeOptions}
            customerOptions={customerOptions}
            vehicleOptions={vehicleOptions}
            stationOptions={stationOptions}
            productOptions={productOptions}
            onViewLr={(lr) => openViewingLr(lr)}
            onEditLr={(lr) => openEditLr(lr)}
            onPrintLr={(lr) => setSelectedPrintLr(lr)}
            onPrintUnloadLr={(lr) => setSelectedPrintUnloadLr(lr)}
            onOpenUnloadModal={(lr) => openUnloadModalForLr(lr)}
            onDeleteLr={(lr) => setDeleteTarget({ kind: 'lrs', id: lr.id, label: lr.lrNumber })}
            onDataMutated={() => loadAll()}
            onRegisterCountChange={(count) => setRegisterTotalCount(count)}
            onOpenBatchPrint={(mode, rows) => setBatchPrintModal({ mode, rows })}
          />
        </>
      ) : tab === 'trip_settlement' ? (
        <TripSettlementPanel
          canWrite={hasPermission('operations.write')}
          onSettled={() => void loadAll()}
        />
      ) : (
      <>
      {/* Quick Search & Filter Bar (Diesel & Expenses) */}
      <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                tab === 'diesel'
                  ? 'Filter diesel slips by Vehicle, Pump, or Invoice No...'
                  : 'Filter expenses by Vehicle, Category, or Ref No...'
              }
              className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
          Showing {tab === 'diesel' ? filteredDiesel.length : filteredExpenses.length} records
        </span>
      </div>

      {error && !drawerOpen && !unloadModalLr && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">{error}</div>
      )}

      {/* Main Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          {tab === 'diesel' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {visibleDieselCols.map((col, idx) => (
                    <th
                      key={col.key}
                      className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2.5 px-4 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredDiesel.length === 0 ? (
                  <tr><td colSpan={visibleDieselCols.length + 1} className="py-10 text-center text-slate-500 dark:text-slate-400">No diesel slips recorded yet.</td></tr>
                ) : (
                  filteredDiesel.map((d) => (
                    <tr key={d.id} className="hover:bg-blue-50/30 dark:hover:bg-slate-800/60 transition-colors">
                      {visibleDieselCols.map((col, idx) => {
                        const pad = idx === 0 ? 'px-4' : 'px-3';
                        switch (col.key) {
                          case 'entryDateInvoice':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono`}>
                                <button
                                  type="button"
                                  onClick={() => openEditDiesel(d)}
                                  className="font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 hover:underline cursor-pointer text-left block"
                                  title={`Click to edit diesel slip ${d.invoiceNumber || '#' + d.id}`}
                                >
                                  {d.invoiceNumber || `Diesel Slip #${d.id}`}
                                </button>
                                <div className="text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                                  <span>{d.entryDate} · {d.paymentMode}</span>
                                  {d.lrNumber && (
                                    <span className="px-1.5 py-0.2 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10px] font-semibold">
                                      LR #{d.lrNumber}
                                    </span>
                                  )}
                                </div>
                              </td>
                            );
                          case 'vehicle':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono font-semibold`}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateToEdit({
                                      type: 'vehicle',
                                      id: d.vehicleId,
                                      identifier: vehicleMap.get(d.vehicleId),
                                    })
                                  }
                                  className="text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 hover:underline cursor-pointer text-left block"
                                  title={`Click to edit vehicle ${vehicleMap.get(d.vehicleId) || d.vehicleId}`}
                                >
                                  {vehicleMap.get(d.vehicleId) || `#${d.vehicleId}`}
                                </button>
                              </td>
                            );
                          case 'driver':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-600 dark:text-slate-300`}>
                                {d.driverId ? driverMap.get(d.driverId) || '-' : '-'}
                              </td>
                            );
                          case 'pumpName':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-700 dark:text-slate-200 font-medium`}>
                                {d.pumpName}
                              </td>
                            );
                          case 'qtyRate':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-700 dark:text-slate-300`}>
                                {Number(d.quantityLitres).toFixed(1)} L × ₹{Number(d.ratePerLitre).toFixed(2)}
                              </td>
                            );
                          case 'odometer':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-600 dark:text-slate-400`}>
                                {d.odometerReading ? `${d.odometerReading.toLocaleString('en-IN')} km` : '-'}
                              </td>
                            );
                          case 'paymentMode':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} uppercase text-[11px] font-semibold text-slate-600 dark:text-slate-300`}>
                                {d.paymentMode}
                              </td>
                            );
                          case 'totalAmount':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono font-semibold tabular-nums text-orange-800 dark:text-orange-400`}>
                                {formatINR(d.totalAmount)}
                              </td>
                            );
                          case 'remarks':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-500 dark:text-slate-400 truncate max-w-[180px]`}>
                                {d.remarks || '-'}
                              </td>
                            );
                          default:
                            return (
                              <td
                                key={col.key}
                                className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums'
                                    : col.align === 'center'
                                    ? 'text-center'
                                    : ''
                                }`}
                              >
                                {formatCustomFieldCellValue(
                                  d.customFields?.[col.key],
                                  undefined,
                                  d.customFields?.[`${col.key}__label`]
                                )}
                              </td>
                            );
                        }
                      })}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => setSelectedPrintDiesel(d)}
                          className="p-1.5 text-blue-700 dark:text-blue-400 hover:text-blue-900 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded cursor-pointer mr-1"
                          title="Print Diesel Issue Slip"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {hasPermission('operations.write') && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditDiesel(d)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit diesel entry"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: 'diesel', id: d.id, label: d.invoiceNumber || `Diesel #${d.id}` })}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                              title="Delete diesel entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {visibleExpenseCols.map((col, idx) => (
                    <th
                      key={col.key}
                      className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2.5 px-4 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredExpenses.length === 0 ? (
                  <tr><td colSpan={visibleExpenseCols.length + 1} className="py-10 text-center text-slate-500 dark:text-slate-400">No vehicle expenses recorded yet.</td></tr>
                ) : (
                  filteredExpenses.map((ex) => (
                    <tr key={ex.id} className="hover:bg-blue-50/30 dark:hover:bg-slate-800/60 transition-colors">
                      {visibleExpenseCols.map((col, idx) => {
                        const pad = idx === 0 ? 'px-4' : 'px-3';
                        switch (col.key) {
                          case 'expenseDate':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono text-slate-700 dark:text-slate-300`}>
                                {ex.expenseDate}
                              </td>
                            );
                          case 'vehicle':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono font-semibold`}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateToEdit({
                                      type: 'vehicle',
                                      id: ex.vehicleId,
                                      identifier: vehicleMap.get(ex.vehicleId),
                                    })
                                  }
                                  className="text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 hover:underline cursor-pointer text-left block"
                                  title={`Click to edit vehicle ${vehicleMap.get(ex.vehicleId) || ex.vehicleId}`}
                                >
                                  {vehicleMap.get(ex.vehicleId) || `#${ex.vehicleId}`}
                                </button>
                              </td>
                            );
                          case 'categoryRef':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad}`}>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={ex.approvalStatus === 'pending'}
                                    onClick={() => openEditExpense(ex)}
                                    className="font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 hover:underline cursor-pointer text-left disabled:text-slate-600 dark:disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
                                    title={
                                      ex.approvalStatus === 'pending'
                                        ? 'Locked while awaiting decision in Approver Inbox'
                                        : 'Click to edit expense'
                                    }
                                  >
                                    {ex.category}
                                  </button>
                                  {ex.approvalStatus === 'pending' && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/60 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                      Pending Approval
                                    </span>
                                  )}
                                  {ex.approvalStatus === 'approved' && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900/60 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                      Approved
                                    </span>
                                  )}
                                  {ex.approvalStatus === 'rejected' && (
                                    <span className="px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-[10px] font-semibold text-red-700 dark:text-red-300">
                                      Rejected
                                    </span>
                                  )}
                                </div>
                                <div className="text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                                  <span>{ex.referenceNumber || '-'} {ex.remarks ? `· ${ex.remarks}` : ''}</span>
                                  {ex.lrNumber && (
                                    <span className="px-1.5 py-0.2 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10px] font-semibold font-mono">
                                      LR #{ex.lrNumber}
                                    </span>
                                  )}
                                </div>
                              </td>
                            );
                          case 'accountMode':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-600 dark:text-slate-300`}>
                                {ex.accountName} · <span className="uppercase">{ex.paymentMode}</span>
                              </td>
                            );
                          case 'amount':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono font-semibold tabular-nums text-rose-800 dark:text-rose-400`}>
                                {formatINR(ex.amount)}
                              </td>
                            );
                          case 'remarks':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-500 dark:text-slate-400 truncate max-w-[180px]`}>
                                {ex.remarks || '-'}
                              </td>
                            );
                          default:
                            return (
                              <td
                                key={col.key}
                                className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums'
                                    : col.align === 'center'
                                    ? 'text-center'
                                    : ''
                                }`}
                              >
                                {formatCustomFieldCellValue(
                                  ex.customFields?.[col.key],
                                  undefined,
                                  ex.customFields?.[`${col.key}__label`]
                                )}
                              </td>
                            );
                        }
                      })}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => setSelectedPrintExpense(ex)}
                          className="p-1.5 text-blue-700 dark:text-blue-400 hover:text-blue-900 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded cursor-pointer mr-1"
                          title="Print Expense Voucher"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {hasPermission('operations.write') &&
                          (ex.approvalStatus === 'pending' ? (
                            <span
                              title="Locked while Pending Approval in Approver Inbox"
                              className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[10px] font-semibold"
                            >
                              Locked
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditExpense(ex)}
                                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                                title="Edit expense"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget({ kind: 'expenses', id: ex.id, label: `${ex.category} (${formatINR(ex.amount)})` })}
                                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                                title="Delete expense"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ))}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
      </>
      )}

      {/* Create / Edit Modal (Centered Bilty Square Popup for LRs, Drawer for Diesel/Expenses) */}
      {drawerOpen && (
        <div
          className={
            tab === 'lrs'
              ? 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 dark:bg-slate-950/80 p-3 sm:p-6'
              : 'fixed inset-0 z-50 flex justify-end bg-slate-900/45 dark:bg-slate-950/75'
          }
        >
          <div
            className={
              tab === 'lrs'
                ? 'w-full max-w-4xl max-h-[92vh] bg-[#f4f7fb] dark:bg-slate-950 rounded-xl border border-slate-300 dark:border-slate-800 shadow-2xl overflow-y-auto p-4 sm:p-6 flex flex-col'
                : 'w-full max-w-2xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 p-6 flex flex-col shadow-2xl'
            }
          >
            <div
              className={
                tab === 'lrs'
                  ? 'flex items-center justify-between gap-3 pb-3.5 -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 pt-4 bg-white dark:bg-slate-900 border-b border-slate-200/90 dark:border-slate-800'
                  : 'flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800'
              }
            >
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  {editingId
                    ? tab === 'lrs'
                      ? 'Edit Lorry Receipt (LR Entry)'
                      : tab === 'diesel'
                      ? 'Edit Diesel Issue'
                      : 'Edit Vehicle Expense'
                    : tab === 'lrs'
                    ? 'New Lorry Receipt (LR Entry)'
                    : tab === 'diesel'
                    ? 'Record Diesel Issue'
                    : 'Log Vehicle Expense'}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Dropdowns auto-filter after 2 characters · Or scan slips with AI OCR
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {tab === 'lrs' && editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      const saved = lrs.find((l) => l.id === editingId);
                      if (saved) setSelectedPrintLr(saved);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print LR</span>
                  </button>
                )}
                <AiOcrButton
                  compact
                  label="AI OCR Auto-Fill"
                  onClick={() => setOcrOpen(true)}
                />
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setEditingId(null);
                  }}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {ocrNotice && (
              <div className="mt-4 p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 text-xs text-indigo-900 dark:text-indigo-200 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>{ocrNotice}</span>
                </span>
                <button type="button" onClick={() => setOcrNotice(null)} className="text-indigo-500 dark:text-indigo-400 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {error && <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">{error}</div>}

            <form onSubmit={handleSaveSubmit} className="mt-4 space-y-4 flex-1">
              {tab === 'lrs' ? (() => {
                const activeLrFormCfg =
                  editingId && !effectiveLrTemplate.syncEditWithEntry
                    ? effectiveLrTemplate.editConfig
                    : effectiveLrTemplate.entryConfig;

                const driverDisplayStr = effectiveEditDriver
                  ? `${effectiveEditDriver.fullName} S/o ${effectiveEditDriver.fatherName} (DL: ${effectiveEditDriver.licenceNumber})`
                  : lrForm.vehicleId
                  ? `No driver assigned on ${lrForm.lrDate}`
                  : 'Select Vehicle & Date first';

                const attachmentBar = (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                      <span>
                        {lrAttachmentName
                          ? `Attached: ${lrAttachmentName}`
                          : 'Attach Loading Document / LR Scan (PNG, JPG, PDF)'}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,application/pdf"
                        className="hidden"
                        onChange={(e) => void handleLrDocumentUpload(e)}
                      />
                    </label>
                    {(lrAttachmentDocId || pendingOcrSourceFile) && (
                      <button
                        type="button"
                        onClick={() => {
                          setLrAttachmentDocId(null);
                          setLrAttachmentName('');
                          setPendingOcrSourceFile(null);
                        }}
                        className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                      >
                        Remove attachment
                      </button>
                    )}
                  </div>
                );

                if (activeLrFormCfg.formStyleVariant === 'physical_lr') {
                  return (
                    <div className="space-y-4">
                      <PhysicalLrSheet
                        mode="edit"
                        company={erp?.activeCompany}
                        logoUrl={branding.logoUrl}
                        signatureUrl={branding.signatureUrl}
                        entryConfig={activeLrFormCfg}
                        customFields={lrCustomFields}
                        onCustomFieldChange={(k, v) =>
                          setLrCustomFields((prev) => ({ ...prev, [k]: v }))
                        }
                        onBatchValuesChange={({ standardPatch, customPatch }) => {
                          if (standardPatch && Object.keys(standardPatch).length > 0) {
                            setLrForm((prev) => ({ ...prev, ...standardPatch }));
                          }
                          if (customPatch && Object.keys(customPatch).length > 0) {
                            setLrCustomFields((prev) => ({ ...prev, ...customPatch }));
                          }
                        }}
                        onValidationStateChange={({ blockErrors }) =>
                          setCondBlockErrors(blockErrors)
                        }
                        consignorOptions={consignorOptions}
                        consigneeOptions={consigneeOptions}
                        stationOptions={stationOptions}
                        productOptions={productOptions}
                        vehicleOptions={vehicleOptions}
                        data={{
                          lrNumber: lrForm.lrNumber,
                          lrDate: lrForm.lrDate,
                          consignorId: lrForm.consignorId,
                          consigneeId: lrForm.consigneeId,
                          loadingStation: lrForm.loadingStation,
                          destinationStation: lrForm.destinationStation,
                          productName: lrForm.productName,
                          tankNumber: lrForm.tankNumber,
                          vesselDetails: lrForm.vesselDetails,
                          billOfEntry: lrForm.billOfEntry,
                          freightOrderNumber: lrForm.freightOrderNumber,
                          poNumber: lrForm.poNumber,
                          vehicleId: lrForm.vehicleId,
                          driverDisplayText: driverDisplayStr,
                          hasDriverMatch: Boolean(effectiveEditDriver),
                          driverAssignedNote: matchedLrDriverInfo.assignment
                            ? `Assigned ${matchedLrDriverInfo.assignment.assignedDate}${
                                matchedLrDriverInfo.assignment.unassignedDate
                                  ? ` to ${matchedLrDriverInfo.assignment.unassignedDate}`
                                  : ' → Active'
                              }`
                            : effectiveEditDriver
                            ? 'Fetched from Driver Master'
                            : undefined,
                          driverWarningNote:
                            !effectiveEditDriver && lrForm.vehicleId
                              ? `Assign a driver for ${lrForm.lrDate} in Driver Master.`
                              : undefined,
                          grossWeight: lrForm.grossWeight,
                          tareWeight: lrForm.tareWeight,
                          netWeight: lrForm.netWeight,
                          effectiveNetWeight: computedLrNet,
                          totalFreight: computedLrFreight,
                        }}
                        onChange={(patch) => {
                          if (patch.consigneeId !== undefined) {
                            handleConsigneeSelect(patch.consigneeId);
                          } else {
                            setLrForm((prev) => ({ ...prev, ...patch }));
                          }
                        }}
                        onConsignorChange={handleConsignorSelect}
                        onVehicleChange={handleVehicleSelect}
                        canQuickAdd={canQuickAddMaster}
                        onQuickAddConsignor={(q) =>
                          setQuickAddTarget({
                            kind: 'party',
                            field: 'consignorId',
                            partyType: 'consignor',
                            searchText: q,
                          })
                        }
                        onQuickAddConsignee={(q) =>
                          setQuickAddTarget({
                            kind: 'party',
                            field: 'consigneeId',
                            partyType: 'consignee',
                            searchText: q,
                          })
                        }
                        onQuickAddStation={(targetField, q) =>
                          setQuickAddTarget({
                            kind: 'reference',
                            masterType: 'station',
                            field: targetField,
                            searchText: q,
                          })
                        }
                        onQuickAddProduct={(q) =>
                          setQuickAddTarget({
                            kind: 'reference',
                            masterType: 'product',
                            field: 'productName',
                            searchText: q,
                          })
                        }
                        onQuickAddVehicle={(q) =>
                          setQuickAddTarget({
                            kind: 'vehicle',
                            formTarget: 'lr',
                            searchText: q,
                          })
                        }
                      />

                      {/* Module 2/3: Order Link, Fleet Ownership (Own vs Market), Status & Rate Basis */}
                      <div className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Order Dispatch Link, Fleet Ownership &amp; Loading Status
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            GST is applied strictly at Freight Billing stage
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Party Order (Optional)
                            </label>
                            <select
                              value={lrForm.orderId}
                              onChange={(e) => {
                                const ordId = e.target.value;
                                const ord = partyOrders.find((o) => String(o.id) === ordId);
                                setLrForm((prev) => ({
                                  ...prev,
                                  orderId: ordId,
                                  ...(ord
                                    ? {
                                        customerId: prev.customerId || String(ord.customerId),
                                        productName: prev.productName || ord.productName,
                                        loadingStation: prev.loadingStation || ord.loadingLocation,
                                        destinationStation: prev.destinationStation || ord.destinationStation,
                                        freightRate: prev.freightRate || (ord.freightRate ? String(ord.freightRate) : ''),
                                        rateBasis: ord.rateBasis || prev.rateBasis,
                                      }
                                    : {}),
                                }));
                              }}
                              className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-medium text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600"
                            >
                              <option value="">Direct / Unlinked LR</option>
                              {partyOrders
                                .filter((o) => o.status !== 'cancelled')
                                .map((o) => (
                                  <option key={o.id} value={String(o.id)}>
                                    {o.orderNumber} — {o.customerName} ({o.productName}, {o.pendingToLoadMt.toFixed(1)} MT left)
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Fleet Ownership
                            </label>
                            <select
                              value={lrForm.ownershipType}
                              onChange={(e) =>
                                setLrForm((prev) => ({
                                  ...prev,
                                  ownershipType: e.target.value === 'market' ? 'market' : 'own',
                                  marketVendorId: e.target.value === 'market' ? prev.marketVendorId : '',
                                }))
                              }
                              className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-medium text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600"
                            >
                              <option value="own">Own Fleet Vehicle</option>
                              <option value="market">Hired Market Vehicle</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Loading Status
                            </label>
                            <select
                              value={lrForm.loadingStatus}
                              onChange={(e) => setLrForm((prev) => ({ ...prev, loadingStatus: e.target.value }))}
                              className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-medium text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600"
                            >
                              {LR_LOADING_STATUSES.map((s) => (
                                <option key={s.key} value={s.key}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Rate Basis
                            </label>
                            <select
                              value={lrForm.rateBasis}
                              onChange={(e) => setLrForm((prev) => ({ ...prev, rateBasis: e.target.value }))}
                              className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-medium text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600"
                            >
                              {FREIGHT_RATE_BASES.map((rb) => (
                                <option key={rb.key} value={rb.key}>
                                  {rb.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          {lrForm.ownershipType === 'market' && (
                            <>
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  Market Transport Vendor *
                                </label>
                                <select
                                  required
                                  value={lrForm.marketVendorId}
                                  onChange={(e) =>
                                    setLrForm((prev) => ({ ...prev, marketVendorId: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-medium text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600"
                                >
                                  <option value="">Select Market Transport Vendor...</option>
                                  {suppliers.map((s) => (
                                    <option key={s.id} value={String(s.id)}>
                                      {s.supplierName} {s.supplierType ? `(${s.supplierType})` : ''}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  Market Vehicle Driver *
                                </label>
                                <SearchableSelect
                                  required
                                  variant="bilty"
                                  options={driverOptions}
                                  value={lrForm.driverId}
                                  onChange={(val) => setLrForm((prev) => ({ ...prev, driverId: val }))}
                                  placeholder="Select driver for market vehicle..."
                                />
                              </div>
                            </>
                          )}

                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Additional Document Details (Seal No., Weighbridge Slip, Port Ref)
                            </label>
                            <input
                              value={lrForm.additionalDocDetails}
                              onChange={(e) =>
                                setLrForm((prev) => ({ ...prev, additionalDocDetails: e.target.value }))
                              }
                              placeholder="Optional seal numbers, weighbridge slip refs, customs / jetty docs..."
                              className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] text-slate-950 dark:text-slate-100 placeholder:text-slate-300 dark:placeholder:text-slate-600 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-xs">
                        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Billing Customer, Freight Rate (Ex-GST) &amp; Document Attachment
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              {activeLrFormCfg.fields.find((f) => f.key === 'customerId')?.label ||
                                'Billing Customer'}{' '}
                              (auto-selected from Consignor · manual override allowed) *
                            </label>
                            <SearchableSelect
                              required
                              variant="bilty"
                              options={customerOptions}
                              value={lrForm.customerId}
                              onChange={handleCustomerSelect}
                              placeholder="Type 2+ chars to filter customer..."
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) => setQuickAddTarget({ kind: 'customer', searchText: q })}
                              quickAddTitle="Quick Add Billing Customer"
                            />
                            {customerAutoNote && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium mt-1">{customerAutoNote}</p>
                            )}
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              {activeLrFormCfg.fields.find((f) => f.key === 'freightRate')?.label ||
                                'Freight Rate (₹/MT)'}{' '}
                              *
                            </label>
                            <input
                              required
                              type="number"
                              step="0.01"
                              value={lrForm.freightRate}
                              onChange={(e) => setLrForm({ ...lrForm, freightRate: e.target.value })}
                              placeholder="0.00"
                              className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-mono font-semibold tabular-nums text-right text-slate-950 dark:text-slate-100 placeholder:text-slate-300 dark:placeholder:text-slate-600 placeholder:font-normal rounded-[5px] border border-slate-200/90 dark:border-slate-700 hover:border-slate-300 bg-white dark:bg-slate-950 transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15"
                            />
                          </div>

                          {(activeLrFormCfg.fields.find((f) => f.key === 'gatePassNumber')?.visible ??
                            true) && (
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                {activeLrFormCfg.fields.find((f) => f.key === 'gatePassNumber')
                                  ?.label || 'Gate Pass / Jetty'}
                              </label>
                              <input
                                value={lrForm.gatePassNumber}
                                onChange={(e) =>
                                  setLrForm({ ...lrForm, gatePassNumber: e.target.value })
                                }
                                placeholder="Gate Pass / Jetty..."
                                className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-mono font-semibold text-slate-950 dark:text-slate-100 placeholder:text-slate-300 dark:placeholder:text-slate-600 placeholder:font-normal rounded-[5px] border border-slate-200/90 dark:border-slate-700 hover:border-slate-300 bg-white dark:bg-slate-950 transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15"
                              />
                            </div>
                          )}

                          {(activeLrFormCfg.fields.find((f) => f.key === 'remarks')?.visible ??
                            true) && (
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                {activeLrFormCfg.fields.find((f) => f.key === 'remarks')?.label ||
                                  'Remarks'}
                              </label>
                              <input
                                value={lrForm.remarks}
                                onChange={(e) => setLrForm({ ...lrForm, remarks: e.target.value })}
                                placeholder="Optional trip / loading notes..."
                                className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-medium text-slate-950 dark:text-slate-100 placeholder:text-slate-300 dark:placeholder:text-slate-600 placeholder:font-normal rounded-[5px] border border-slate-200/90 dark:border-slate-700 hover:border-slate-300 bg-white dark:bg-slate-950 transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15"
                              />
                            </div>
                          )}

                          {/* Optional e-Way Bill Validity Tracking */}
                          <div className="sm:col-span-3 pt-2 mt-1 border-t border-slate-200/80 dark:border-slate-800">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                              e-Way Bill Validity Tracking (Optional)
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  e-Way Bill Number
                                </label>
                                <input
                                  value={lrForm.ewayBillNumber}
                                  onChange={(e) =>
                                    setLrForm({ ...lrForm, ewayBillNumber: e.target.value })
                                  }
                                  placeholder="e.g. 341289451203"
                                  className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-mono text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  e-Way Bill Date
                                </label>
                                <input
                                  type="date"
                                  value={lrForm.ewayBillDate}
                                  onChange={(e) =>
                                    setLrForm({ ...lrForm, ewayBillDate: e.target.value })
                                  }
                                  className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-mono text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  Valid Until (Date &amp; Time)
                                </label>
                                <input
                                  type="datetime-local"
                                  value={lrForm.ewayBillValidUntil}
                                  onChange={(e) =>
                                    setLrForm({ ...lrForm, ewayBillValidUntil: e.target.value })
                                  }
                                  className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-mono text-slate-950 dark:text-slate-100 rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                        {attachmentBar}
                      </div>
                    </div>
                  );
                }

                // Dynamic Previous Layout 1 (sectioned_modal), Previous Layout 2 (legacy_matrix), or Custom Grid
                return (
                  <div className="space-y-4">
                    <DynamicFieldsGrid
                      config={activeLrFormCfg}
                      moduleKey="loading"
                      customFields={lrCustomFields}
                      standardValues={lrForm as unknown as Record<string, unknown>}
                      onCustomFieldChange={(k, v) =>
                        setLrCustomFields((prev) => ({ ...prev, [k]: v }))
                      }
                      onStandardFieldChange={(k, v) =>
                        setLrForm((prev) => ({ ...prev, [k]: v }))
                      }
                      onBatchValuesChange={({ standardPatch, customPatch }) => {
                        if (standardPatch && Object.keys(standardPatch).length > 0) {
                          setLrForm((prev) => ({ ...prev, ...standardPatch }));
                        }
                        if (customPatch && Object.keys(customPatch).length > 0) {
                          setLrCustomFields((prev) => ({ ...prev, ...customPatch }));
                        }
                      }}
                      onValidationStateChange={({ blockErrors }) =>
                        setCondBlockErrors(blockErrors)
                      }
                      renderField={({ field, inputClassName, compact, style }) => {
                        switch (field.key) {
                          case 'lrNumber':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.lrNumber}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, lrNumber: e.target.value.toUpperCase() }))
                                }
                                placeholder={field.placeholder || 'LR No.'}
                                style={style}
                                className={`${inputClassName} font-mono font-bold uppercase text-red-700`}
                              />
                            );
                          case 'lrDate':
                            return (
                              <input
                                type="date"
                                required={field.required}
                                value={lrForm.lrDate}
                                onChange={(e) => setLrForm((p) => ({ ...p, lrDate: e.target.value }))}
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'consignorId':
                            return (
                              <SearchableSelect
                                compact={compact}
                                options={consignorOptions}
                                value={lrForm.consignorId}
                                onChange={handleConsignorSelect}
                                placeholder={field.placeholder || 'Select Consignor...'}
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) =>
                                  setQuickAddTarget({
                                    kind: 'party',
                                    field: 'consignorId',
                                    partyType: 'consignor',
                                    searchText: q,
                                  })
                                }
                                quickAddTitle="Quick Add Consignor"
                              />
                            );
                          case 'consigneeId':
                            return (
                              <SearchableSelect
                                compact={compact}
                                options={consigneeOptions}
                                value={lrForm.consigneeId}
                                onChange={handleConsigneeSelect}
                                placeholder={field.placeholder || 'Select Consignee...'}
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) =>
                                  setQuickAddTarget({
                                    kind: 'party',
                                    field: 'consigneeId',
                                    partyType: 'consignee',
                                    searchText: q,
                                  })
                                }
                                quickAddTitle="Quick Add Consignee"
                              />
                            );
                          case 'loadingStation':
                            return (
                              <SearchableSelect
                                required={field.required}
                                compact={compact}
                                allowCustom
                                options={stationOptions}
                                value={lrForm.loadingStation}
                                onChange={(val) =>
                                  setLrForm((p) => ({ ...p, loadingStation: val }))
                                }
                                placeholder={field.placeholder || 'From Station...'}
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) =>
                                  setQuickAddTarget({
                                    kind: 'reference',
                                    masterType: 'station',
                                    field: 'loadingStation',
                                    searchText: q,
                                  })
                                }
                                quickAddTitle="Quick Add Station"
                              />
                            );
                          case 'destinationStation':
                            return (
                              <SearchableSelect
                                required={field.required}
                                compact={compact}
                                allowCustom
                                options={stationOptions}
                                value={lrForm.destinationStation}
                                onChange={(val) =>
                                  setLrForm((p) => ({ ...p, destinationStation: val }))
                                }
                                placeholder={field.placeholder || 'To Station...'}
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) =>
                                  setQuickAddTarget({
                                    kind: 'reference',
                                    masterType: 'station',
                                    field: 'destinationStation',
                                    searchText: q,
                                  })
                                }
                                quickAddTitle="Quick Add Station"
                              />
                            );
                          case 'productName':
                            return (
                              <SearchableSelect
                                required={field.required}
                                compact={compact}
                                allowCustom
                                options={productOptions}
                                value={lrForm.productName}
                                onChange={(val) => setLrForm((p) => ({ ...p, productName: val }))}
                                placeholder={field.placeholder || 'Product...'}
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) =>
                                  setQuickAddTarget({
                                    kind: 'reference',
                                    masterType: 'product',
                                    field: 'productName',
                                    searchText: q,
                                  })
                                }
                                quickAddTitle="Quick Add Product"
                              />
                            );
                          case 'vehicleId':
                            return (
                              <SearchableSelect
                                required={field.required}
                                compact={compact}
                                options={vehicleOptions}
                                value={lrForm.vehicleId}
                                onChange={handleVehicleSelect}
                                placeholder={field.placeholder || 'Vehicle No...'}
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) =>
                                  setQuickAddTarget({
                                    kind: 'vehicle',
                                    formTarget: 'lr',
                                    searchText: q,
                                  })
                                }
                                quickAddTitle="Quick Add Vehicle"
                              />
                            );
                          case 'driverDisplayText':
                            return (
                              <input
                                readOnly
                                value={driverDisplayStr}
                                style={style}
                                className={`${inputClassName} cursor-not-allowed ${
                                  effectiveEditDriver
                                    ? 'bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-medium'
                                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                                }`}
                              />
                            );
                          case 'grossWeight':
                            return (
                              <input
                                type="number"
                                step="0.001"
                                required={field.required}
                                value={lrForm.grossWeight}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, grossWeight: e.target.value }))
                                }
                                placeholder="0.000"
                                style={style}
                                className={`${inputClassName} font-mono tabular-nums`}
                              />
                            );
                          case 'tareWeight':
                            return (
                              <input
                                type="number"
                                step="0.001"
                                required={field.required}
                                value={lrForm.tareWeight}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, tareWeight: e.target.value }))
                                }
                                placeholder="0.000"
                                style={style}
                                className={`${inputClassName} font-mono tabular-nums`}
                              />
                            );
                          case 'netWeight':
                            return (
                              <input
                                type="number"
                                step="0.001"
                                required={field.required}
                                value={lrForm.netWeight}
                                placeholder={computedLrNet.toFixed(3)}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, netWeight: e.target.value }))
                                }
                                style={style}
                                className={`${inputClassName} font-mono font-bold tabular-nums`}
                              />
                            );
                          case 'tankNumber':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.tankNumber}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, tankNumber: e.target.value }))
                                }
                                placeholder={field.placeholder || 'Tank No.'}
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'vesselDetails':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.vesselDetails}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, vesselDetails: e.target.value }))
                                }
                                placeholder={field.placeholder || 'Vessel No.'}
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'billOfEntry':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.billOfEntry}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, billOfEntry: e.target.value }))
                                }
                                placeholder={field.placeholder || 'B/E No.'}
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'freightOrderNumber':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.freightOrderNumber}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, freightOrderNumber: e.target.value }))
                                }
                                placeholder={field.placeholder || 'F.O. No.'}
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'poNumber':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.poNumber}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, poNumber: e.target.value }))
                                }
                                placeholder={field.placeholder || 'D.O. / P.O. No.'}
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'customerId':
                            return (
                              <div>
                                <SearchableSelect
                                  required={field.required}
                                  compact={compact}
                                  options={customerOptions}
                                  value={lrForm.customerId}
                                  onChange={handleCustomerSelect}
                                  placeholder="Type 2+ chars to filter customer..."
                                  canQuickAdd={canQuickAddMaster}
                                  onQuickAdd={(q) => setQuickAddTarget({ kind: 'customer', searchText: q })}
                                  quickAddTitle="Quick Add Billing Customer"
                                />
                                {customerAutoNote && (
                                  <p className="text-[10px] text-emerald-700 mt-0.5">
                                    {customerAutoNote}
                                  </p>
                                )}
                              </div>
                            );
                          case 'freightRate':
                            return (
                              <input
                                required={field.required}
                                type="number"
                                step="0.01"
                                value={lrForm.freightRate}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, freightRate: e.target.value }))
                                }
                                style={style}
                                className={`${inputClassName} font-mono tabular-nums`}
                              />
                            );
                          case 'gatePassNumber':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.gatePassNumber}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, gatePassNumber: e.target.value }))
                                }
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'remarks':
                            return (
                              <input
                                required={field.required}
                                value={lrForm.remarks}
                                onChange={(e) =>
                                  setLrForm((p) => ({ ...p, remarks: e.target.value }))
                                }
                                style={style}
                                className={inputClassName}
                              />
                            );
                          default:
                            return null;
                        }
                      }}
                    />

                    {/* Optional e-Way Bill Validity Tracking for Dynamic Grid layouts */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        e-Way Bill Validity Tracking (Optional)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            e-Way Bill Number
                          </label>
                          <input
                            value={lrForm.ewayBillNumber}
                            onChange={(e) =>
                              setLrForm({ ...lrForm, ewayBillNumber: e.target.value })
                            }
                            placeholder="e.g. 341289451203"
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            e-Way Bill Date
                          </label>
                          <input
                            type="date"
                            value={lrForm.ewayBillDate}
                            onChange={(e) =>
                              setLrForm({ ...lrForm, ewayBillDate: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            Valid Until (Date &amp; Time)
                          </label>
                          <input
                            type="datetime-local"
                            value={lrForm.ewayBillValidUntil}
                            onChange={(e) =>
                              setLrForm({ ...lrForm, ewayBillValidUntil: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                        Effective Net: {computedLrNet.toFixed(3)} MT · Freight: {formatINR(computedLrFreight)}
                      </span>
                      {attachmentBar}
                    </div>
                  </div>
                );
              })() : tab === 'diesel' ? (() => {
                const activeDieselCfg =
                  editingId && !dieselFormTemplate.syncEditWithEntry
                    ? dieselFormTemplate.editConfig
                    : dieselFormTemplate.entryConfig;
                return (
                  <div className="space-y-4">
                    <DynamicFieldsGrid
                      config={activeDieselCfg}
                      moduleKey="diesel_entry"
                      customFields={dieselCustomFields}
                      standardValues={dieselForm as unknown as Record<string, unknown>}
                      onCustomFieldChange={(k, v) =>
                        setDieselCustomFields((prev) => ({ ...prev, [k]: v }))
                      }
                      onStandardFieldChange={(k, v) =>
                        setDieselForm((prev) => ({ ...prev, [k]: v }))
                      }
                      onBatchValuesChange={({ standardPatch, customPatch }) => {
                        if (standardPatch && Object.keys(standardPatch).length > 0) {
                          setDieselForm((prev) => ({ ...prev, ...standardPatch }));
                        }
                        if (customPatch && Object.keys(customPatch).length > 0) {
                          setDieselCustomFields((prev) => ({ ...prev, ...customPatch }));
                        }
                      }}
                      onValidationStateChange={({ blockErrors }) =>
                        setCondBlockErrors(blockErrors)
                      }
                      renderField={({ field, inputClassName, compact, style }) => {
                        switch (field.key) {
                          case 'entryDate':
                            return (
                              <input
                                type="date"
                                required={field.required}
                                value={dieselForm.entryDate}
                                onChange={(e) =>
                                  setDieselForm({ ...dieselForm, entryDate: e.target.value })
                                }
                                style={style}
                                className={`${inputClassName} font-mono`}
                              />
                            );
                          case 'vehicleId':
                            return (
                              <SearchableSelect
                                required={field.required}
                                compact={compact}
                                options={vehicleOptions}
                                value={dieselForm.vehicleId}
                                onChange={handleDieselVehicleSelect}
                                placeholder="Type 2+ chars to filter vehicle..."
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) =>
                                  setQuickAddTarget({
                                    kind: 'vehicle',
                                    formTarget: 'diesel',
                                    searchText: q,
                                  })
                                }
                                quickAddTitle="Quick Add Vehicle"
                              />
                            );
                          case 'driverId':
                            return (
                              <SearchableSelect
                                compact={compact}
                                options={driverOptions}
                                value={dieselForm.driverId}
                                onChange={handleDieselDriverSelect}
                                placeholder="Type 2+ chars to filter driver..."
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) => setQuickAddTarget({ kind: 'driver', searchText: q })}
                                quickAddTitle="Quick Add Driver"
                              />
                            );
                          case 'pumpName':
                            return (
                              <SearchableSelect
                                required={field.required}
                                compact={compact}
                                allowCustom
                                options={pumpOptions}
                                value={dieselForm.pumpName}
                                onChange={handleDieselPumpSelect}
                                placeholder="Type 2+ chars to filter pump..."
                                canQuickAdd={canQuickAddMaster}
                                onQuickAdd={(q) => setQuickAddTarget({ kind: 'supplier', searchText: q })}
                                quickAddTitle="Quick Add Fuel Pump Supplier"
                              />
                            );
                          case 'quantityLitres':
                            return (
                              <input
                                required={field.required}
                                type="number"
                                step="0.01"
                                value={dieselForm.quantityLitres}
                                onChange={(e) =>
                                  setDieselForm({ ...dieselForm, quantityLitres: e.target.value })
                                }
                                style={style}
                                className={`${inputClassName} font-mono tabular-nums`}
                              />
                            );
                          case 'ratePerLitre':
                            return (
                              <input
                                required={field.required}
                                type="number"
                                step="0.01"
                                value={dieselForm.ratePerLitre}
                                onChange={(e) =>
                                  setDieselForm({ ...dieselForm, ratePerLitre: e.target.value })
                                }
                                style={style}
                                className={`${inputClassName} font-mono tabular-nums`}
                              />
                            );
                          case 'odometerReading':
                            return (
                              <input
                                type="number"
                                value={dieselForm.odometerReading}
                                onChange={(e) =>
                                  setDieselForm({ ...dieselForm, odometerReading: e.target.value })
                                }
                                style={style}
                                className={`${inputClassName} font-mono tabular-nums`}
                              />
                            );
                          case 'invoiceNumber':
                            return (
                              <input
                                value={dieselForm.invoiceNumber}
                                onChange={(e) =>
                                  setDieselForm({
                                    ...dieselForm,
                                    invoiceNumber: e.target.value.toUpperCase(),
                                  })
                                }
                                style={style}
                                className={`${inputClassName} font-mono uppercase`}
                              />
                            );
                          case 'paymentMode':
                            return (
                              <select
                                value={dieselForm.paymentMode}
                                onChange={(e) =>
                                  setDieselForm({
                                    ...dieselForm,
                                    paymentMode: e.target.value as any,
                                  })
                                }
                                style={style}
                                className={inputClassName}
                              >
                                <option value="credit">Pump Credit Account</option>
                                <option value="card">Fleet Petro Card</option>
                                <option value="cash">Cash</option>
                                <option value="bank">Bank / UPI</option>
                              </select>
                            );
                          case 'remarks':
                            return (
                              <input
                                value={dieselForm.remarks}
                                onChange={(e) =>
                                  setDieselForm({ ...dieselForm, remarks: e.target.value })
                                }
                                style={style}
                                className={inputClassName}
                              />
                            );
                          default:
                            return null;
                        }
                      }}
                    />
                    {/* Optional Link to LR / Trip */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Link to LR / Trip (Optional — for Trip Settlement &amp; Profitability)
                      </label>
                      <select
                        value={dieselForm.lrId}
                        onChange={(e) => setDieselForm({ ...dieselForm, lrId: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option value="">— Not linked to a specific LR —</option>
                        {lrs
                          .filter(
                            (l) =>
                              !dieselForm.vehicleId ||
                              String(l.vehicleId) === dieselForm.vehicleId ||
                              String(l.id) === dieselForm.lrId
                          )
                          .slice(0, 100)
                          .map((l) => (
                            <option key={l.id} value={String(l.id)}>
                              LR #{l.lrNumber} · {l.lrDate} · {l.loadingStation} → {l.destinationStation} ({vehicleMap.get(l.vehicleId) || ''})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="p-3 rounded-lg bg-orange-50/70 dark:bg-orange-950/35 border border-orange-200 dark:border-orange-900/60 flex items-center justify-between text-xs">
                      <span className="text-orange-900 dark:text-orange-200 font-medium">Total Fuel Amount</span>
                      <span className="font-mono font-bold text-orange-950 dark:text-orange-300 text-sm">
                        {formatINR(
                          Number(dieselForm.quantityLitres || 0) *
                            Number(dieselForm.ratePerLitre || 0)
                        )}
                      </span>
                    </div>
                  </div>
                );
              })() : (() => {
                const activeExpCfg =
                  editingId && !expenseFormTemplate.syncEditWithEntry
                    ? expenseFormTemplate.editConfig
                    : expenseFormTemplate.entryConfig;
                return (
                  <>
                  <DynamicFieldsGrid
                    config={activeExpCfg}
                    moduleKey="vehicle_expense"
                    customFields={expCustomFields}
                    standardValues={expForm as unknown as Record<string, unknown>}
                    onCustomFieldChange={(k, v) =>
                      setExpCustomFields((prev) => ({ ...prev, [k]: v }))
                    }
                    onStandardFieldChange={(k, v) =>
                      setExpForm((prev) => ({ ...prev, [k]: v }))
                    }
                    onBatchValuesChange={({ standardPatch, customPatch }) => {
                      if (standardPatch && Object.keys(standardPatch).length > 0) {
                        setExpForm((prev) => ({ ...prev, ...standardPatch }));
                      }
                      if (customPatch && Object.keys(customPatch).length > 0) {
                        setExpCustomFields((prev) => ({ ...prev, ...customPatch }));
                      }
                    }}
                    onValidationStateChange={({ blockErrors }) =>
                      setCondBlockErrors(blockErrors)
                    }
                    renderField={({ field, inputClassName, compact, style }) => {
                      switch (field.key) {
                        case 'expenseDate':
                          return (
                            <input
                              type="date"
                              required={field.required}
                              value={expForm.expenseDate}
                              onChange={(e) =>
                                setExpForm({ ...expForm, expenseDate: e.target.value })
                              }
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        case 'vehicleId':
                          return (
                            <SearchableSelect
                              required={field.required}
                              compact={compact}
                              options={vehicleOptions}
                              value={expForm.vehicleId}
                              onChange={handleExpVehicleSelect}
                              placeholder="Type 2+ chars to filter vehicle..."
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'vehicle',
                                  formTarget: 'expense',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Vehicle"
                            />
                          );
                        case 'category':
                          return (
                            <SearchableSelect
                              required={field.required}
                              compact={compact}
                              allowCustom
                              options={expenseCategoryOptions}
                              value={expForm.category}
                              onChange={(val) => setExpForm({ ...expForm, category: val })}
                              placeholder="Type 2+ chars to filter category..."
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'reference',
                                  masterType: 'expense_category',
                                  field: 'expenseCategory',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Expense Category"
                            />
                          );
                        case 'amount':
                          return (
                            <input
                              required={field.required}
                              type="number"
                              step="0.01"
                              value={expForm.amount}
                              onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                              style={style}
                              className={`${inputClassName} font-mono tabular-nums`}
                            />
                          );
                        case 'paymentMode':
                          return (
                            <select
                              value={expForm.paymentMode}
                              onChange={(e) =>
                                setExpForm({ ...expForm, paymentMode: e.target.value as any })
                              }
                              style={style}
                              className={inputClassName}
                            >
                              <option value="bank">Bank Transfer / UPI</option>
                              <option value="cash">Cash</option>
                              <option value="fastag">HDFC FASTag Wallet</option>
                              <option value="credit">Vendor Credit</option>
                            </select>
                          );
                        case 'accountName':
                          return (
                            <input
                              required={field.required}
                              value={expForm.accountName}
                              onChange={(e) =>
                                setExpForm({ ...expForm, accountName: e.target.value })
                              }
                              style={style}
                              className={inputClassName}
                            />
                          );
                        case 'referenceNumber':
                          return (
                            <input
                              value={expForm.referenceNumber}
                              onChange={(e) =>
                                setExpForm({ ...expForm, referenceNumber: e.target.value })
                              }
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        case 'remarks':
                          return (
                            <input
                              value={expForm.remarks}
                              onChange={(e) =>
                                setExpForm({ ...expForm, remarks: e.target.value })
                              }
                              style={style}
                              className={inputClassName}
                            />
                          );
                        default:
                          return null;
                      }
                    }}
                  />
                    {/* Optional Link to LR / Trip */}
                    <div className="mt-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Link to LR / Trip (Optional — for Trip Settlement &amp; Profitability)
                      </label>
                      <select
                        value={expForm.lrId}
                        onChange={(e) => setExpForm({ ...expForm, lrId: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option value="">— Not linked to a specific LR —</option>
                        {lrs
                          .filter(
                            (l) =>
                              !expForm.vehicleId ||
                              String(l.vehicleId) === expForm.vehicleId ||
                              String(l.id) === expForm.lrId
                          )
                          .slice(0, 100)
                          .map((l) => (
                            <option key={l.id} value={String(l.id)}>
                              LR #{l.lrNumber} · {l.lrDate} · {l.loadingStation} → {l.destinationStation} ({vehicleMap.get(l.vehicleId) || ''})
                            </option>
                          ))}
                      </select>
                    </div>
                  </>
                );
              })()}

              <div
                className={
                  tab === 'lrs'
                    ? 'pt-3.5 mt-4 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 pb-4 bg-white dark:bg-slate-900 border-t border-slate-200/90 dark:border-slate-800 flex justify-end gap-2'
                    : 'pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2'
                }
              >
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setEditingId(null);
                  }}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer shadow-xs">
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unloading Modal (Dynamic from unloadingFormTemplate) */}
      {unloadModalLr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-slate-950/80 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Record Unloading — {unloadModalLr.lrNumber}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Loaded Net Weight: <strong className="font-mono text-slate-900 dark:text-slate-100">{unloadModalLr.netWeight} MT</strong> · Layout: {unloadingFormTemplate.name}
                </p>
              </div>
              <button type="button" onClick={() => setUnloadModalLr(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordUnloading} className="mt-4 space-y-4">
              <DynamicFieldsGrid
                config={unloadingFormTemplate.entryConfig}
                moduleKey="unloading"
                customFields={unloadCustomFields}
                standardValues={unloadForm as unknown as Record<string, unknown>}
                onCustomFieldChange={(k, v) =>
                  setUnloadCustomFields((prev) => ({ ...prev, [k]: v }))
                }
                onStandardFieldChange={(k, v) =>
                  setUnloadForm((prev) => ({ ...prev, [k]: v }))
                }
                onBatchValuesChange={({ standardPatch, customPatch }) => {
                  if (standardPatch && Object.keys(standardPatch).length > 0) {
                    setUnloadForm((prev) => ({ ...prev, ...standardPatch }));
                  }
                  if (customPatch && Object.keys(customPatch).length > 0) {
                    setUnloadCustomFields((prev) => ({ ...prev, ...customPatch }));
                  }
                }}
                onValidationStateChange={({ blockErrors }) =>
                  setUnloadCondBlockErrors(blockErrors)
                }
                renderField={({ field, inputClassName, style }) => {
                  switch (field.key) {
                    case 'unloadingDate':
                      return (
                        <input
                          type="date"
                          required={field.required}
                          value={unloadForm.unloadingDate}
                          onChange={(e) =>
                            setUnloadForm({ ...unloadForm, unloadingDate: e.target.value })
                          }
                          style={style}
                          className={`${inputClassName} font-mono`}
                        />
                      );
                    case 'grossWeight':
                      return (
                        <input
                          type="number"
                          step="0.001"
                          required={field.required}
                          value={unloadForm.grossWeight}
                          onChange={(e) =>
                            setUnloadForm({
                              ...unloadForm,
                              grossWeight: e.target.value,
                              unloadingNetWeight: '',
                            })
                          }
                          placeholder="0.000"
                          style={style}
                          className={`${inputClassName} font-mono tabular-nums`}
                        />
                      );
                    case 'tareWeight':
                      return (
                        <input
                          type="number"
                          step="0.001"
                          required={field.required}
                          value={unloadForm.tareWeight}
                          onChange={(e) =>
                            setUnloadForm({
                              ...unloadForm,
                              tareWeight: e.target.value,
                              unloadingNetWeight: '',
                            })
                          }
                          placeholder="0.000"
                          style={style}
                          className={`${inputClassName} font-mono tabular-nums`}
                        />
                      );
                    case 'unloadingNetWeight': {
                      const computedUnloadNet =
                        Number(unloadForm.unloadingNetWeight) > 0
                          ? unloadForm.unloadingNetWeight
                          : Math.max(
                              0,
                              Number(unloadForm.grossWeight || 0) -
                                Number(unloadForm.tareWeight || 0)
                            ).toFixed(3);
                      return (
                        <input
                          type="number"
                          step="0.001"
                          required={field.required}
                          value={unloadForm.unloadingNetWeight}
                          placeholder={computedUnloadNet}
                          onChange={(e) =>
                            setUnloadForm({ ...unloadForm, unloadingNetWeight: e.target.value })
                          }
                          style={style}
                          className={`${inputClassName} font-mono font-bold tabular-nums`}
                        />
                      );
                    }
                    case 'remarks':
                      return (
                        <textarea
                          value={unloadForm.remarks}
                          onChange={(e) =>
                            setUnloadForm({ ...unloadForm, remarks: e.target.value })
                          }
                          placeholder={field.placeholder || 'Unloading & shortage notes...'}
                          style={style}
                          className={inputClassName}
                        />
                      );
                    default:
                      return null;
                  }
                }}
              />
              {(() => {
                const loadedNet = Number(unloadModalLr.netWeight || 0);
                const explicitNet = Number(unloadForm.unloadingNetWeight || 0);
                const computedNet =
                  explicitNet > 0
                    ? explicitNet
                    : Math.max(
                        0,
                        Number(unloadForm.grossWeight || 0) - Number(unloadForm.tareWeight || 0)
                      );
                const shortageQty = computedNet > 0 ? Math.max(0, loadedNet - computedNet) : 0;
                const matchedRule = matchShortageToleranceRule(shortageRules, {
                  customerId: unloadModalLr.customerId,
                  fromStation: unloadModalLr.loadingStation,
                  toStation: unloadModalLr.destinationStation,
                  productName: unloadModalLr.productName,
                  asOfDate: unloadForm.unloadingDate || unloadModalLr.lrDate,
                });
                const evalRes = matchedRule
                  ? evaluateShortageAgainstRule(matchedRule, loadedNet, shortageQty)
                  : null;
                return (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        Shortage Tolerance &amp; Excess Recovery Preview
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        Loaded: <strong>{loadedNet.toFixed(3)} MT</strong> · Unloaded:{' '}
                        <strong>{computedNet.toFixed(3)} MT</strong> · Shortage:{' '}
                        <strong className={shortageQty > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}>
                          {shortageQty.toFixed(3)} MT
                        </strong>
                      </div>
                    </div>
                    {evalRes ? (
                      <>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400">
                          Matched Rule:{' '}
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {evalRes.rule.partyName || 'All Parties'} · {evalRes.rule.fromStation} &rarr;{' '}
                            {evalRes.rule.toStation} ({evalRes.rule.productName})
                          </span>{' '}
                          · WEF <span className="font-mono">{evalRes.rule.effectiveFrom}</span> · Basis:{' '}
                          <span className="font-medium">
                            {evalRes.rule.toleranceType === 'percentage' ? 'Percentage (%)' : 'Quantity (MT)'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {(
                            [
                              { label: 'Party', data: evalRes.party, tone: 'text-blue-800 dark:text-blue-400' },
                              { label: 'Transporter', data: evalRes.transporter, tone: 'text-amber-800 dark:text-amber-400' },
                              { label: 'Driver', data: evalRes.driver, tone: 'text-emerald-800 dark:text-emerald-400' },
                            ] as const
                          ).map((side) => (
                            <div
                              key={side.label}
                              className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 text-[11px] space-y-1"
                            >
                              <div className={`font-bold uppercase tracking-wider ${side.tone}`}>
                                {side.label}
                              </div>
                              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                <span>Allowed:</span>
                                <span className="font-mono">{side.data.allowedQtyMt.toFixed(3)} MT</span>
                              </div>
                              <div className="flex justify-between text-slate-700 dark:text-slate-300">
                                <span>Excess:</span>
                                <span
                                  className={`font-mono font-semibold ${
                                    side.data.excessQtyMt > 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  {side.data.excessQtyMt.toFixed(3)} MT
                                </span>
                              </div>
                              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                <span>Rate / Amt:</span>
                                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                  {formatINR(side.data.amount)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        No active Shortage Tolerance rule configured for{' '}
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {unloadModalLr.loadingStation} &rarr; {unloadModalLr.destinationStation} (
                          {unloadModalLr.productName})
                        </span>
                        . You can configure one under Other Masters &rarr; Shortage Tolerance Master.
                      </div>
                    )}
                  </div>
                );
              })()}
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button type="button" onClick={() => setUnloadModalLr(null)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer">
                  {saving ? 'Saving...' : 'Complete Unloading'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AiOcrScannerModal
        open={ocrOpen}
        module={ocrModule}
        title={
          tab === 'lrs'
            ? 'AI OCR — Scan LR / Weighbridge / Loading Slips'
            : tab === 'diesel'
            ? 'AI OCR — Scan Diesel Pump Slips & Fuel Bills'
            : 'AI OCR — Scan Vehicle Expense & Repair Receipts'
        }
        masterCatalog={
          tab === 'lrs'
            ? {
                vehicles: vehicleOptions,
                consignors: consignorOptions,
                consignees: consigneeOptions,
                customers: customerOptions,
                products: productOptions,
                stations: stationOptions,
                rawCustomers: customers,
                rawParties: parties,
              }
            : undefined
        }
        onClose={() => setOcrOpen(false)}
        onApplyRecord={handleApplyOcr}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.label}?`}
        description="This permanently deletes the transaction from PostgreSQL and updates dashboard financial totals."
        busy={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {quickAddTarget && (
        <QuickAddMasterModal
          open={Boolean(quickAddTarget)}
          masterKind={quickAddTarget.kind as QuickAddMasterKind}
          initialSearchText={quickAddTarget.searchText}
          defaultPartyType={quickAddTarget.kind === 'party' ? quickAddTarget.partyType : 'both'}
          defaultSupplierType="fuel_pump"
          defaultReferenceType={
            quickAddTarget.kind === 'reference' ? quickAddTarget.masterType : 'product'
          }
          customers={customers}
          vehicleTypes={vehicleTypeNames}
          onClose={() => setQuickAddTarget(null)}
          onCreated={handleQuickAddCreated}
        />
      )}
    </div>

      {/* LR Bilty / Physical Loading Sheet Print Modal (Dynamic Print Config) */}
      {selectedPrintLr && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:inset-auto print:bg-white print:p-0 print:block"
          onClick={() => setSelectedPrintLr(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl max-w-4xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none print:max-w-none"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Toolbar (No-Print) */}
            <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-400" />
                <span className="font-semibold text-sm">
                  LR Print — {selectedPrintLr.lrNumber}
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  ({effectiveLrTemplate.name})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-lg bg-slate-800 p-0.5 border border-slate-700 text-[11px]">
                  {(['consignor', 'consignee', 'driver', 'transporter'] as const).map((cp) => (
                    <button
                      key={cp}
                      type="button"
                      onClick={() => setLrCopyType(cp)}
                      className={`px-2 py-1 rounded capitalize cursor-pointer transition-colors ${
                        lrCopyType === cp ? 'bg-blue-600 text-white font-semibold' : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {cp}
                    </button>
                  ))}
                </div>
                {hasPermission('operations.write') && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedPrintLr;
                      setSelectedPrintLr(null);
                      openEditLr(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white font-semibold rounded-lg border border-slate-600 cursor-pointer transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit LR</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    downloadLoadingEntryPdf(
                      {
                        entryCode: `LDG-${String(selectedPrintLr.id).padStart(4, '0')}`,
                        companyName: erp?.activeCompany.name || 'Transport Company',
                        companyLegalName: erp?.activeCompany.legalName,
                        companyAddress: [erp?.activeCompany.address, erp?.activeCompany.city, erp?.activeCompany.state]
                          .filter(Boolean)
                          .join(', '),
                        companyGstin: erp?.activeCompany.gstin,
                        companyPhone: erp?.activeCompany.phone,
                        lrNumber: selectedPrintLr.lrNumber,
                        lrDate: selectedPrintLr.lrDate,
                        vehicleNumber: vehicleMap.get(selectedPrintLr.vehicleId) || `#${selectedPrintLr.vehicleId}`,
                        driverName: driverMap.get(selectedPrintLr.driverId) || `#${selectedPrintLr.driverId}`,
                        consignorName: selectedPrintLr.consignorId ? partyMap.get(selectedPrintLr.consignorId) || '-' : '-',
                        consigneeName: selectedPrintLr.consigneeId ? partyMap.get(selectedPrintLr.consigneeId) || '-' : '-',
                        billingCustomerName: customerMap.get(selectedPrintLr.customerId) || `#${selectedPrintLr.customerId}`,
                        productName: selectedPrintLr.productName,
                        loadingStation: selectedPrintLr.loadingStation,
                        destinationStation: selectedPrintLr.destinationStation,
                        grossWeight: selectedPrintLr.grossWeight,
                        tareWeight: selectedPrintLr.tareWeight,
                        netWeight: selectedPrintLr.netWeight,
                        freightRate: selectedPrintLr.freightRate,
                        totalFreight: selectedPrintLr.totalFreight,
                        unloadingStatus: selectedPrintLr.unloadingStatus,
                        unloadingDate: selectedPrintLr.unloadingDate,
                        unloadingNetWeight: selectedPrintLr.unloadingNetWeight,
                        shortageQty: selectedPrintLr.shortageQty,
                        vesselDetails: selectedPrintLr.vesselDetails,
                        freightOrderNumber: selectedPrintLr.freightOrderNumber,
                        tankNumber: selectedPrintLr.tankNumber,
                        billOfEntry: selectedPrintLr.billOfEntry,
                        poNumber: selectedPrintLr.poNumber,
                        gatePassNumber: selectedPrintLr.gatePassNumber,
                        remarks: selectedPrintLr.remarks,
                        customFields: selectedPrintLr.customFields || {},
                      },
                      effectiveLrTemplate.printConfig
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-semibold rounded-lg cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg cursor-pointer transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print LR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPrintLr(null)}
                  className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5 bg-slate-100 dark:bg-slate-950 print:bg-white print:p-0">
              <DynamicPrintDocument
                printConfig={effectiveLrTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                copyTypeLabel={lrCopyType}
                customFields={selectedPrintLr.customFields || {}}
                values={{
                  lrNumber: selectedPrintLr.lrNumber,
                  lrDate: selectedPrintLr.lrDate,
                  consignorName:
                    partyMap.get(selectedPrintLr.consignorId || 0) ||
                    customerMap.get(selectedPrintLr.customerId) ||
                    '-',
                  consigneeName:
                    partyMap.get(selectedPrintLr.consigneeId || 0) ||
                    customerMap.get(selectedPrintLr.customerId) ||
                    '-',
                  loadingStation: selectedPrintLr.loadingStation,
                  destinationStation: selectedPrintLr.destinationStation,
                  productName: selectedPrintLr.productName,
                  vehicleNumber:
                    vehicleMap.get(selectedPrintLr.vehicleId) || `#${selectedPrintLr.vehicleId}`,
                  driverName:
                    driverMap.get(selectedPrintLr.driverId) || `#${selectedPrintLr.driverId}`,
                  tankNumber: selectedPrintLr.tankNumber || '-',
                  vesselDetails: selectedPrintLr.vesselDetails || '-',
                  billOfEntry: selectedPrintLr.billOfEntry || '-',
                  freightOrderNumber: selectedPrintLr.freightOrderNumber || '-',
                  poNumber: selectedPrintLr.poNumber || '-',
                  grossWeight: Number(selectedPrintLr.grossWeight || 0).toFixed(3),
                  tareWeight: Number(selectedPrintLr.tareWeight || 0).toFixed(3),
                  netWeight: Number(selectedPrintLr.netWeight || 0).toFixed(3),
                  totalFreight: formatINR(selectedPrintLr.totalFreight),
                  billingCustomerName:
                    customerMap.get(selectedPrintLr.customerId) || `#${selectedPrintLr.customerId}`,
                  gatePassNumber: selectedPrintLr.gatePassNumber || '-',
                  remarks: selectedPrintLr.remarks || '-',
                }}
                physicalLrProps={{
                  company: erp?.activeCompany,
                  logoUrl: branding.logoUrl,
                  signatureUrl: branding.signatureUrl,
                  copyTypeLabel: lrCopyType,
                  consignorDisplayName:
                    partyMap.get(selectedPrintLr.consignorId || 0) ||
                    customerMap.get(selectedPrintLr.customerId) ||
                    '-',
                  consigneeDisplayName:
                    partyMap.get(selectedPrintLr.consigneeId || 0) ||
                    customerMap.get(selectedPrintLr.customerId) ||
                    '-',
                  vehicleDisplayName:
                    vehicleMap.get(selectedPrintLr.vehicleId) || `#${selectedPrintLr.vehicleId}`,
                  data: {
                    lrNumber: selectedPrintLr.lrNumber,
                    lrDate: selectedPrintLr.lrDate,
                    consignorId: selectedPrintLr.consignorId ? String(selectedPrintLr.consignorId) : '',
                    consigneeId: selectedPrintLr.consigneeId ? String(selectedPrintLr.consigneeId) : '',
                    loadingStation: selectedPrintLr.loadingStation,
                    destinationStation: selectedPrintLr.destinationStation,
                    productName: selectedPrintLr.productName,
                    tankNumber: selectedPrintLr.tankNumber || '',
                    vesselDetails: selectedPrintLr.vesselDetails || '',
                    billOfEntry: selectedPrintLr.billOfEntry || '',
                    freightOrderNumber: selectedPrintLr.freightOrderNumber || '',
                    poNumber: selectedPrintLr.poNumber || '',
                    vehicleId: String(selectedPrintLr.vehicleId),
                    driverDisplayText:
                      driverMap.get(selectedPrintLr.driverId) || `#${selectedPrintLr.driverId}`,
                    grossWeight: selectedPrintLr.grossWeight || '',
                    tareWeight: selectedPrintLr.tareWeight || '',
                    netWeight: selectedPrintLr.netWeight || '',
                    effectiveNetWeight: Number(selectedPrintLr.netWeight || 0),
                    totalFreight: Number(selectedPrintLr.totalFreight || 0),
                    unloadingStatus: selectedPrintLr.unloadingStatus,
                    unloadingNetWeight: selectedPrintLr.unloadingNetWeight,
                  },
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Unloading Receipt Print / PDF Modal (Dynamic from unloadingFormTemplate) */}
      {selectedPrintUnloadLr && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0 print:block"
          onClick={() => setSelectedPrintUnloadLr(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl max-w-4xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none print:max-w-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-400" />
                <span className="font-semibold text-sm">
                  Unloading Receipt Print — {selectedPrintUnloadLr.lrNumber}
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  ({unloadingFormTemplate.name})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadDynamicModulePdf({
                      companyName: erp?.activeCompany.name || 'Transport Company',
                      companyAddress: [erp?.activeCompany.address, erp?.activeCompany.city, erp?.activeCompany.state].filter(Boolean).join(', '),
                      companyGstin: erp?.activeCompany.gstin,
                      companyPhone: erp?.activeCompany.phone,
                      refBadge: `LR ${selectedPrintUnloadLr.lrNumber}  |  Unloaded ${selectedPrintUnloadLr.unloadingDate || '-'}`,
                      printConfig: unloadingFormTemplate.printConfig,
                      customFields: selectedPrintUnloadLr.customFields || {},
                      fileName: `Unloading_Slip_${selectedPrintUnloadLr.lrNumber}.pdf`,
                      values: {
                        lrNumber: selectedPrintUnloadLr.lrNumber,
                        lrDate: selectedPrintUnloadLr.lrDate,
                        unloadingDate: selectedPrintUnloadLr.unloadingDate || '-',
                        vehicleNumber: vehicleMap.get(selectedPrintUnloadLr.vehicleId) || `#${selectedPrintUnloadLr.vehicleId}`,
                        driverName: driverMap.get(selectedPrintUnloadLr.driverId) || `#${selectedPrintUnloadLr.driverId}`,
                        consignorName: selectedPrintUnloadLr.consignorId ? partyMap.get(selectedPrintUnloadLr.consignorId) || '-' : '-',
                        consigneeName: selectedPrintUnloadLr.consigneeId ? partyMap.get(selectedPrintUnloadLr.consigneeId) || '-' : '-',
                        route: `${selectedPrintUnloadLr.loadingStation} -> ${selectedPrintUnloadLr.destinationStation}`,
                        productName: selectedPrintUnloadLr.productName,
                        loadedNetWeight: `${Number(selectedPrintUnloadLr.netWeight || 0).toFixed(3)} MT`,
                        unloadingNetWeight: `${Number(selectedPrintUnloadLr.unloadingNetWeight || 0).toFixed(3)} MT`,
                        shortageQty: `${Number(selectedPrintUnloadLr.shortageQty || 0).toFixed(3)} MT`,
                        remarks: selectedPrintUnloadLr.remarks || '-',
                      },
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-semibold rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button type="button" onClick={() => setSelectedPrintUnloadLr(null)} className="p-1.5 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-5 bg-slate-100 dark:bg-slate-950 print:bg-white print:p-0">
              <DynamicPrintDocument
                printConfig={unloadingFormTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                customFields={selectedPrintUnloadLr.customFields || {}}
                values={{
                  lrNumber: selectedPrintUnloadLr.lrNumber,
                  lrDate: selectedPrintUnloadLr.lrDate,
                  unloadingDate: selectedPrintUnloadLr.unloadingDate || '-',
                  vehicleNumber: vehicleMap.get(selectedPrintUnloadLr.vehicleId) || `#${selectedPrintUnloadLr.vehicleId}`,
                  driverName: driverMap.get(selectedPrintUnloadLr.driverId) || `#${selectedPrintUnloadLr.driverId}`,
                  consignorName: selectedPrintUnloadLr.consignorId ? partyMap.get(selectedPrintUnloadLr.consignorId) || '-' : '-',
                  consigneeName: selectedPrintUnloadLr.consigneeId ? partyMap.get(selectedPrintUnloadLr.consigneeId) || '-' : '-',
                  route: `${selectedPrintUnloadLr.loadingStation} -> ${selectedPrintUnloadLr.destinationStation}`,
                  productName: selectedPrintUnloadLr.productName,
                  loadedNetWeight: `${Number(selectedPrintUnloadLr.netWeight || 0).toFixed(3)} MT`,
                  unloadingNetWeight: `${Number(selectedPrintUnloadLr.unloadingNetWeight || 0).toFixed(3)} MT`,
                  shortageQty: `${Number(selectedPrintUnloadLr.shortageQty || 0).toFixed(3)} MT`,
                  remarks: selectedPrintUnloadLr.remarks || '-',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Diesel Slip Print Modal */}
      {selectedPrintDiesel && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0 print:block"
          onClick={() => setSelectedPrintDiesel(null)}
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl max-w-3xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none" onClick={(e) => e.stopPropagation()}>
            <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-3 no-print">
              <span className="font-semibold text-sm">Diesel Slip Print — {selectedPrintDiesel.invoiceNumber || `#${selectedPrintDiesel.id}`}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadDynamicModulePdf({
                      companyName: erp?.activeCompany.name || 'Transport Company',
                      companyAddress: [erp?.activeCompany.address, erp?.activeCompany.city].filter(Boolean).join(', '),
                      companyGstin: erp?.activeCompany.gstin,
                      companyPhone: erp?.activeCompany.phone,
                      refBadge: `${selectedPrintDiesel.entryDate} | ${selectedPrintDiesel.invoiceNumber || `#${selectedPrintDiesel.id}`}`,
                      printConfig: dieselFormTemplate.printConfig,
                      customFields: selectedPrintDiesel.customFields || {},
                      fileName: `Diesel_Slip_${selectedPrintDiesel.id}.pdf`,
                      values: {
                        entryDate: selectedPrintDiesel.entryDate,
                        vehicleNumber: vehicleMap.get(selectedPrintDiesel.vehicleId) || `#${selectedPrintDiesel.vehicleId}`,
                        invoiceNumber: selectedPrintDiesel.invoiceNumber || '-',
                        pumpName: selectedPrintDiesel.pumpName,
                        driverName: selectedPrintDiesel.driverId ? driverMap.get(selectedPrintDiesel.driverId) || '-' : '-',
                        quantityLitres: `${selectedPrintDiesel.quantityLitres} L`,
                        ratePerLitre: formatINR(selectedPrintDiesel.ratePerLitre),
                        totalAmount: formatINR(selectedPrintDiesel.totalAmount),
                        remarks: selectedPrintDiesel.remarks || '-',
                      },
                    })
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-semibold rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg cursor-pointer">
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button type="button" onClick={() => setSelectedPrintDiesel(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 dark:bg-slate-950 print:bg-white print:p-0">
              <DynamicPrintDocument
                printConfig={dieselFormTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                customFields={selectedPrintDiesel.customFields || {}}
                values={{
                  entryDate: selectedPrintDiesel.entryDate,
                  vehicleNumber: vehicleMap.get(selectedPrintDiesel.vehicleId) || `#${selectedPrintDiesel.vehicleId}`,
                  invoiceNumber: selectedPrintDiesel.invoiceNumber || '-',
                  pumpName: selectedPrintDiesel.pumpName,
                  driverName: selectedPrintDiesel.driverId ? driverMap.get(selectedPrintDiesel.driverId) || '-' : '-',
                  quantityLitres: `${selectedPrintDiesel.quantityLitres} L`,
                  ratePerLitre: formatINR(selectedPrintDiesel.ratePerLitre),
                  totalAmount: formatINR(selectedPrintDiesel.totalAmount),
                  remarks: selectedPrintDiesel.remarks || '-',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Vehicle Expense Voucher Print Modal */}
      {selectedPrintExpense && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0 print:block"
          onClick={() => setSelectedPrintExpense(null)}
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl max-w-3xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none" onClick={(e) => e.stopPropagation()}>
            <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-3 no-print">
              <span className="font-semibold text-sm">Expense Voucher Print — {selectedPrintExpense.category}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadDynamicModulePdf({
                      companyName: erp?.activeCompany.name || 'Transport Company',
                      companyAddress: [erp?.activeCompany.address, erp?.activeCompany.city].filter(Boolean).join(', '),
                      companyGstin: erp?.activeCompany.gstin,
                      companyPhone: erp?.activeCompany.phone,
                      refBadge: `${selectedPrintExpense.expenseDate} | ${selectedPrintExpense.referenceNumber || `#${selectedPrintExpense.id}`}`,
                      printConfig: expenseFormTemplate.printConfig,
                      customFields: selectedPrintExpense.customFields || {},
                      fileName: `Expense_Voucher_${selectedPrintExpense.id}.pdf`,
                      values: {
                        expenseDate: selectedPrintExpense.expenseDate,
                        vehicleNumber: vehicleMap.get(selectedPrintExpense.vehicleId) || `#${selectedPrintExpense.vehicleId}`,
                        category: selectedPrintExpense.category,
                        amount: formatINR(selectedPrintExpense.amount),
                        paymentMode: selectedPrintExpense.paymentMode.toUpperCase(),
                        accountName: selectedPrintExpense.accountName,
                        referenceNumber: selectedPrintExpense.referenceNumber || '-',
                        remarks: selectedPrintExpense.remarks || '-',
                      },
                    })
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-semibold rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg cursor-pointer">
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button type="button" onClick={() => setSelectedPrintExpense(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 dark:bg-slate-950 print:bg-white print:p-0">
              <DynamicPrintDocument
                printConfig={expenseFormTemplate.printConfig}
                company={erp?.activeCompany}
                logoUrl={branding.logoUrl}
                signatureUrl={branding.signatureUrl}
                customFields={selectedPrintExpense.customFields || {}}
                values={{
                  expenseDate: selectedPrintExpense.expenseDate,
                  vehicleNumber: vehicleMap.get(selectedPrintExpense.vehicleId) || `#${selectedPrintExpense.vehicleId}`,
                  category: selectedPrintExpense.category,
                  amount: formatINR(selectedPrintExpense.amount),
                  paymentMode: selectedPrintExpense.paymentMode.toUpperCase(),
                  accountName: selectedPrintExpense.accountName,
                  referenceNumber: selectedPrintExpense.referenceNumber || '-',
                  remarks: selectedPrintExpense.remarks || '-',
                }}
              />
            </div>
          </div>
        </div>
      )}
      {/* Step 4B: Batch Multi-Page LR Print / PDF & Printable Barcode/QR Sheet Modal */}
      {batchPrintModal && (
        <LrBatchPrintAndQrModal
          mode={batchPrintModal.mode}
          selectedLrs={batchPrintModal.rows}
          company={erp?.activeCompany}
          logoUrl={branding.logoUrl}
          signatureUrl={branding.signatureUrl}
          printConfig={effectiveLrTemplate.printConfig}
          templateName={effectiveLrTemplate.printConfig.documentTitle || effectiveLrTemplate.templateKey}
          onClose={() => setBatchPrintModal(null)}
        />
      )}
    </>
  );
}
