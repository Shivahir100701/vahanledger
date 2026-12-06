import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  MapPin,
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
  attachmentDocId: number | null;
  ocrExtractedData: Record<string, any> | null;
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
  category: string;
  amount: string;
  paymentMode: string;
  accountName: string;
  referenceNumber: string | null;
  remarks: string | null;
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
  initialTab?: 'lrs' | 'diesel' | 'expenses';
  targetEdit?: ErpNavigateEditDetail | null;
  onTargetHandled?: () => void;
}

export function OperationsView({ initialTab = 'lrs', targetEdit, onTargetHandled }: OperationsViewProps = {}) {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const [tab, setTab] = useState<'lrs' | 'diesel' | 'expenses'>(initialTab);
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
    if (rt > lt && lrEntryFormTemplate.templateKey !== 'current') return lrEntryFormTemplate;
    return loadingFormTemplate;
  }, [loadingFormTemplate, lrEntryFormTemplate]);
  const unloadingFormTemplate = getModuleConfig('unloading');
  const dieselFormTemplate = getModuleConfig('diesel_entry');
  const expenseFormTemplate = getModuleConfig('vehicle_expense');

  // Dedicated Loading Entry Details View Page & Document Preview
  const [viewingLr, setViewingLr] = useState<LrRow | null>(null);
  const [viewFullDetails, setViewFullDetails] = useState(false);
  const [viewingDoc, setViewingDoc] = useState<{
    id: number;
    fileName: string;
    mimeType: string;
    dataUrl: string;
    createdAt?: string;
  } | null>(null);
  const [viewingDocLoading, setViewingDocLoading] = useState(false);

  // Loading Register filters & pagination
  const [lrStatusFilter, setLrStatusFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [lrVesselFilter, setLrVesselFilter] = useState('');
  const [lrPage, setLrPage] = useState(1);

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
    gstRate: '5',
    vesselDetails: '',
    freightOrderNumber: '',
    tankNumber: '',
    billOfEntry: '',
    poNumber: '',
    gatePassNumber: '',
    terminalJetty: '',
    remarks: '',
  };

  const emptyDieselForm = {
    entryDate: today,
    vehicleId: '',
    driverId: '',
    supplierId: '',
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
      const [lrRes, dRes, eRes, cRes, pRes, vRes, drvRes, assignRes, sRes, rRes, refRes] = await Promise.all([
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
    return computedLrNet > 0 ? computedLrNet * rate : rate;
  }, [computedLrNet, lrForm.freightRate]);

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
    if (lrForm.driverId) {
      setLrForm((prev) => ({ ...prev, driverId: '' }));
    }
  }, [drawerOpen, tab, editingId, lrForm.vehicleId, lrForm.lrDate, lrForm.driverId, matchedLrDriverInfo.driver]);

  const handleVehicleSelect = (vehicleIdStr: string) => {
    const vid = Number(vehicleIdStr);
    const { driver } = resolveDriverForVehicleOnDate(vid, lrForm.lrDate);
    setLrForm((prev) => ({
      ...prev,
      vehicleId: vehicleIdStr,
      driverId: driver ? String(driver.id) : '',
    }));
  };

  const handleConsignorSelect = (consignorIdStr: string) => {
    const party = parties.find((p) => String(p.id) === consignorIdStr);
    const { customer, reason } = resolveBillingCustomerFromConsignor(party, customers);
    if (customer) {
      const matchedRate = rates.find((r) => r.customerId === customer.id);
      setCustomerAutoNote(`Auto-selected from Consignor (${reason})`);
      setLrForm((prev) => ({
        ...prev,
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
        consignorId: consignorIdStr,
      }));
    }
  };

  const handleCustomerSelect = (customerIdStr: string) => {
    const cid = Number(customerIdStr);
    const matchedRate = rates.find((r) => r.customerId === cid);
    setCustomerAutoNote(null);
    setLrForm((prev) => ({
      ...prev,
      customerId: customerIdStr,
      productName: matchedRate && !prev.productName ? matchedRate.productName : prev.productName,
      loadingStation: matchedRate && !prev.loadingStation ? matchedRate.fromStation : prev.loadingStation,
      destinationStation: matchedRate && !prev.destinationStation ? matchedRate.toStation : prev.destinationStation,
      freightRate: matchedRate && !prev.freightRate ? matchedRate.rateAmount : prev.freightRate,
    }));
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

  const openViewingLr = async (lr: LrRow) => {
    setTab('lrs');
    setViewingLr(lr);
    setViewFullDetails(false);
    setViewingDoc(null);
    if (lr.attachmentDocId) {
      try {
        setViewingDocLoading(true);
        const doc = await apiRequest<{
          id: number;
          fileName: string;
          mimeType: string;
          dataUrl: string;
          createdAt?: string;
        }>(`/api/operations/documents/${lr.attachmentDocId}`);
        setViewingDoc(doc);
      } catch {
        setViewingDoc(null);
      } finally {
        setViewingDocLoading(false);
      }
    }
  };

  const openCreateDrawer = () => {
    setEditingId(null);
    editingBaseLrRef.current = null;
    setError(null);
    setOcrNotice(null);
    setCustomerAutoNote(null);
    if (tab === 'lrs') {
      setLrAttachmentDocId(null);
      setLrAttachmentName('');
      setPendingOcrSourceFile(null);
      setLrOcrExtractedData(null);
      setLrCustomFields({});
      setLrForm({
        ...emptyLrForm,
        lrNumber: '',
        gstRate: String(erp?.activeCompany.defaultGstRate || '5'),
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
    setLrAttachmentDocId(lr.attachmentDocId || null);
    setLrAttachmentName(lr.attachmentDocId ? `Attached Document #${lr.attachmentDocId}` : '');
    setPendingOcrSourceFile(null);
    setLrOcrExtractedData(lr.ocrExtractedData || null);
    setLrCustomFields(lr.customFields || {});
    setLrForm({
      lrNumber: lr.lrNumber,
      lrDate: lr.lrDate,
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
      gstRate: String(Number(lr.gstRate || erp?.activeCompany.defaultGstRate || 5)),
      vesselDetails: lr.vesselDetails || '',
      freightOrderNumber: lr.freightOrderNumber || '',
      tankNumber: lr.tankNumber || '',
      billOfEntry: lr.billOfEntry || '',
      poNumber: lr.poNumber || '',
      gatePassNumber: lr.gatePassNumber || '',
      terminalJetty: lr.terminalJetty || '',
      remarks: lr.remarks || '',
    });
    setDrawerOpen(true);
  };

  const openEditDiesel = (d: DieselRow) => {
    setTab('diesel');
    setEditingId(d.id);
    setError(null);
    setOcrNotice(null);
    setDieselCustomFields(d.customFields || {});
    setDieselForm({
      entryDate: d.entryDate,
      vehicleId: String(d.vehicleId),
      driverId: d.driverId ? String(d.driverId) : '',
      supplierId: d.supplierId ? String(d.supplierId) : '',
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
    setExpCustomFields(ex.customFields || {});
    setExpForm({
      expenseDate: ex.expenseDate,
      vehicleId: String(ex.vehicleId),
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
        gstRate: prev.gstRate || String(erp?.activeCompany.defaultGstRate || '5'),
        vesselDetails: f.vesselDetails || prev.vesselDetails,
        freightOrderNumber: f.freightOrderNumber || prev.freightOrderNumber,
        tankNumber: f.tankNumber || prev.tankNumber,
        billOfEntry: f.billOfEntry || prev.billOfEntry,
        poNumber: f.poNumber || prev.poNumber,
        gatePassNumber: f.gatePassNumber || prev.gatePassNumber,
        terminalJetty: f.terminalJetty || prev.terminalJetty,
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
        if (!lrForm.driverId) {
          setError(`No driver assigned to the selected vehicle on ${lrForm.lrDate}. Assign a driver in Driver Master first.`);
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
          vehicleId: Number(lrForm.vehicleId),
          driverId: Number(lrForm.driverId),
          customerId: Number(lrForm.customerId),
          consignorId: lrForm.consignorId ? Number(lrForm.consignorId) : null,
          consigneeId: lrForm.consigneeId ? Number(lrForm.consigneeId) : null,
          grossWeight: Number(lrForm.grossWeight || 0),
          tareWeight: Number(lrForm.tareWeight || 0),
          netWeight: computedLrNet,
          freightRate: Number(lrForm.freightRate || 0),
          gstRate: Number(lrForm.gstRate || erp?.activeCompany.defaultGstRate || 5),
          vesselDetails: lrForm.vesselDetails.trim() || null,
          freightOrderNumber: lrForm.freightOrderNumber.trim() || null,
          tankNumber: lrForm.tankNumber.trim() || null,
          billOfEntry: lrForm.billOfEntry.trim() || null,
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
          void openViewingLr(savedLr);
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

  const LR_PAGE_SIZE = 25;

  const filteredLrs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const vq = lrVesselFilter.trim().toLowerCase();
    return lrs.filter((lr) => {
      if (lrStatusFilter !== 'all' && lr.unloadingStatus !== lrStatusFilter) return false;
      if (vq) {
        const portMeta = `${lr.vesselDetails || ''} ${lr.freightOrderNumber || ''} ${lr.tankNumber || ''} ${lr.billOfEntry || ''}`.toLowerCase();
        if (!portMeta.includes(vq)) return false;
      }
      if (!q) return true;
      const haystack = `${lr.lrNumber} ${lr.lrDate} ${vehicleMap.get(lr.vehicleId) || ''} ${driverMap.get(lr.driverId) || ''} ${customerMap.get(lr.customerId) || ''} ${lr.consignorId ? partyMap.get(lr.consignorId) || '' : ''} ${lr.consigneeId ? partyMap.get(lr.consigneeId) || '' : ''} ${lr.productName} ${lr.loadingStation} ${lr.destinationStation} ${lr.vesselDetails || ''} ${lr.freightOrderNumber || ''} ${lr.tankNumber || ''} ${lr.billOfEntry || ''} ${lr.poNumber || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [lrs, search, lrStatusFilter, lrVesselFilter, vehicleMap, driverMap, customerMap, partyMap]);

  const totalLrPages = Math.max(1, Math.ceil(filteredLrs.length / LR_PAGE_SIZE));
  const paginatedLrs = useMemo(() => {
    const safePage = Math.min(lrPage, totalLrPages);
    const start = (safePage - 1) * LR_PAGE_SIZE;
    return filteredLrs.slice(start, start + LR_PAGE_SIZE);
  }, [filteredLrs, lrPage, totalLrPages]);

  useEffect(() => {
    setLrPage(1);
  }, [search, lrStatusFilter, lrVesselFilter]);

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

  const lrListModuleKey = lrStatusFilter === 'pending' ? 'unloading' : effectiveLrTemplate.moduleKey;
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
            pushCol('totalFreight', { label: 'Total Freight (Rs)', value: (r) => r.totalFreight });
            pushCol('gstRate', { label: 'GST Rate (%)', value: (r) => r.gstRate });
            pushCol('gstAmount', { label: 'GST Amount (Rs)', value: (r) => r.gstAmount });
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

      exportStructuredCsv('lr_loading_register', filteredLrs, cols);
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
        selectedPrintLr || selectedPrintUnloadLr || selectedPrintDiesel || selectedPrintExpense
          ? 'no-print'
          : ''
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {tab === 'lrs'
              ? 'LR, Loading & Unloading Register'
              : tab === 'diesel'
              ? 'Diesel & Fuel Issues'
              : 'Vehicle Operating Expenses'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            AI multi-document OCR entry · 2-char auto-filter master dropdowns · Full edit &amp; unloading shortage reconciliation
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setTab('lrs');
                setViewingLr(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'lrs' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              LRs ({lrs.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('diesel');
                setViewingLr(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'diesel' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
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
                tab === 'expenses' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Expenses ({expenses.length})
            </button>
          </div>
          {hasPermission('operations.write') && (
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
          <ListColumnCustomizer
            moduleKey={tab === 'lrs' ? lrListModuleKey : tab === 'diesel' ? 'diesel_entry' : 'vehicle_expense'}
          />
          <button
            type="button"
            onClick={handleExportOpsCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
          {hasPermission('operations.write') && (
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {tab === 'lrs' ? 'New LR Entry' : tab === 'diesel' ? 'Issue Diesel' : 'Log Expense'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Dedicated Loading Entry — Complete Details View Page */}
      {tab === 'lrs' && viewingLr ? (
        <div className="space-y-4">
          {/* Top Action Bar */}
          <div className="bg-white rounded-xl border border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setViewingLr(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Loading Register</span>
              </button>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 font-mono">
                  Entry #{`LDG-${String(viewingLr.id).padStart(4, '0')}`} · {viewingLr.lrDate} ·{' '}
                  {viewingLr.unloadingStatus === 'completed' ? 'Unloading Completed' : 'In Transit / Pending'}
                </div>
                <h2 className="font-display text-base font-bold text-slate-900 truncate">
                  Loading Entry Details — LR {viewingLr.lrNumber}
                </h2>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setViewFullDetails((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                  viewFullDetails
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{viewFullDetails ? 'Hide Full Details' : 'View Full Details'}</span>
              </button>
              {hasPermission('operations.write') && (
                <button
                  type="button"
                  onClick={() => openEditLr(viewingLr)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Entry</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedPrintLr(viewingLr)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print LR</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadLoadingEntryPdf(
                    {
                      entryCode: `LDG-${String(viewingLr.id).padStart(4, '0')}`,
                      companyName: erp?.activeCompany.name || 'Transport Company',
                      companyLegalName: erp?.activeCompany.legalName,
                      companyAddress: [erp?.activeCompany.address, erp?.activeCompany.city, erp?.activeCompany.state]
                        .filter(Boolean)
                        .join(', '),
                      companyGstin: erp?.activeCompany.gstin,
                      companyPhone: erp?.activeCompany.phone,
                      lrNumber: viewingLr.lrNumber,
                      lrDate: viewingLr.lrDate,
                      vehicleNumber: vehicleMap.get(viewingLr.vehicleId) || `#${viewingLr.vehicleId}`,
                      driverName: driverMap.get(viewingLr.driverId) || `#${viewingLr.driverId}`,
                      consignorName: viewingLr.consignorId ? partyMap.get(viewingLr.consignorId) || '-' : '-',
                      consigneeName: viewingLr.consigneeId ? partyMap.get(viewingLr.consigneeId) || '-' : '-',
                      billingCustomerName: customerMap.get(viewingLr.customerId) || `#${viewingLr.customerId}`,
                      productName: viewingLr.productName,
                      loadingStation: viewingLr.loadingStation,
                      destinationStation: viewingLr.destinationStation,
                      grossWeight: viewingLr.grossWeight,
                      tareWeight: viewingLr.tareWeight,
                      netWeight: viewingLr.netWeight,
                      freightRate: viewingLr.freightRate,
                      totalFreight: viewingLr.totalFreight,
                      unloadingStatus: viewingLr.unloadingStatus,
                      unloadingDate: viewingLr.unloadingDate,
                      unloadingNetWeight: viewingLr.unloadingNetWeight,
                      shortageQty: viewingLr.shortageQty,
                      vesselDetails: viewingLr.vesselDetails,
                      freightOrderNumber: viewingLr.freightOrderNumber,
                      tankNumber: viewingLr.tankNumber,
                      billOfEntry: viewingLr.billOfEntry,
                      poNumber: viewingLr.poNumber,
                      gatePassNumber: viewingLr.gatePassNumber,
                      remarks: viewingLr.remarks,
                      createdAt: viewingLr.createdAt || viewingLr.lrDate,
                      updatedAt: viewingLr.updatedAt || viewingLr.lrDate,
                      hasAttachment: Boolean(viewingLr.attachmentDocId),
                      ocrSummary: viewingLr.ocrExtractedData?.summary || null,
                      customFields: viewingLr.customFields || {},
                    },
                    effectiveLrTemplate.printConfig
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Left 2 Columns: Structured Details */}
            <div className="lg:col-span-2 space-y-4">
              {/* Basic Info & Party Info */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-2">
                    Basic Info
                  </div>
                  <dl className="grid grid-cols-2 gap-y-2.5 gap-x-3 text-xs">
                    <div>
                      <dt className="text-slate-500">Loading Entry No.</dt>
                      <dd className="font-mono font-semibold text-slate-900">LDG-{String(viewingLr.id).padStart(4, '0')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Loading Date</dt>
                      <dd className="font-mono font-semibold text-slate-900">{viewingLr.lrDate}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">LR Number</dt>
                      <dd className="font-mono font-bold text-blue-800">{viewingLr.lrNumber}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Vehicle Number</dt>
                      <dd className="font-mono font-semibold text-slate-900">
                        {vehicleMap.get(viewingLr.vehicleId) || `#${viewingLr.vehicleId}`}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-500">Driver Name</dt>
                      <dd className="font-semibold text-slate-900">
                        {driverMap.get(viewingLr.driverId) || `#${viewingLr.driverId}`}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-500">Route</dt>
                      <dd className="font-semibold text-slate-900">
                        {viewingLr.loadingStation} &rarr; {viewingLr.destinationStation}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-2">
                    Party Info
                  </div>
                  <dl className="space-y-2.5 text-xs">
                    <div>
                      <dt className="text-slate-500">Consignor</dt>
                      <dd className="font-semibold text-slate-900">
                        {viewingLr.consignorId ? partyMap.get(viewingLr.consignorId) || `#${viewingLr.consignorId}` : 'Not linked'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Consignee</dt>
                      <dd className="font-semibold text-slate-900">
                        {viewingLr.consigneeId ? partyMap.get(viewingLr.consigneeId) || `#${viewingLr.consigneeId}` : 'Not linked'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Billing Customer</dt>
                      <dd className="font-semibold text-blue-800">
                        {customerMap.get(viewingLr.customerId) || `#${viewingLr.customerId}`}
                      </dd>
                    </div>
                    <div className="pt-1 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                      <span>Billing Status: {viewingLr.billingStatus}</span>
                      <span>Unloading: {viewingLr.unloadingStatus}</span>
                    </div>
                  </dl>
                </div>
              </div>

              {/* Loading Details */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-2">
                  Loading Details
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                  <div className="col-span-2 sm:col-span-2">
                    <div className="text-slate-500">Material / Product</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{viewingLr.productName}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Loading Weight (Net)</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">
                      {Number(viewingLr.netWeight).toFixed(3)} MT
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Loading Rate</div>
                    <div className="font-mono font-semibold text-slate-900 mt-0.5">
                      {formatINR(viewingLr.freightRate)} / MT
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Gross Weight</div>
                    <div className="font-mono text-slate-800 mt-0.5">
                      {Number(viewingLr.grossWeight || 0).toFixed(3)} MT
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Tare Weight</div>
                    <div className="font-mono text-slate-800 mt-0.5">
                      {Number(viewingLr.tareWeight || 0).toFixed(3)} MT
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Unloaded Weight</div>
                    <div className="font-mono text-slate-800 mt-0.5">
                      {viewingLr.unloadingNetWeight ? `${Number(viewingLr.unloadingNetWeight).toFixed(3)} MT` : 'Pending'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Total Amount</div>
                    <div className="font-mono font-bold text-blue-900 text-sm mt-0.5">
                      {formatINR(viewingLr.totalFreight)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Additional Info (Vessel, FO, Tank, BE, PO, Gate Pass, Remarks) */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-2">
                  Additional Info
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <dt className="text-slate-500">Vessel No.</dt>
                    <dd className="font-mono font-semibold text-slate-900 mt-0.5">{viewingLr.vesselDetails || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">FO No.</dt>
                    <dd className="font-mono font-semibold text-slate-900 mt-0.5">{viewingLr.freightOrderNumber || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Tank No.</dt>
                    <dd className="font-mono font-semibold text-slate-900 mt-0.5">{viewingLr.tankNumber || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">BE No.</dt>
                    <dd className="font-mono font-semibold text-slate-900 mt-0.5">{viewingLr.billOfEntry || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">PO / D.O. No.</dt>
                    <dd className="font-mono text-slate-800 mt-0.5">{viewingLr.poNumber || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Gate Pass / Jetty</dt>
                    <dd className="font-mono text-slate-800 mt-0.5">{viewingLr.gatePassNumber || viewingLr.terminalJetty || '-'}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-500">Remarks</dt>
                    <dd className="text-slate-800 mt-0.5">{viewingLr.remarks || '-'}</dd>
                  </div>
                  {viewingLr.customFields &&
                    Object.keys(viewingLr.customFields).length > 0 &&
                    Object.entries(viewingLr.customFields).map(([cfKey, cfVal]) => {
                      const cfMeta = effectiveLrTemplate.entryConfig.fields.find((f) => f.key === cfKey);
                      return (
                        <div key={cfKey}>
                          <dt className="text-slate-500">{cfMeta?.label || cfKey}</dt>
                          <dd className="font-semibold text-slate-900 mt-0.5">
                            {cfVal ? String(cfVal) : '-'}
                          </dd>
                        </div>
                      );
                    })}
                </dl>
              </div>

              {/* Expanded Full Details (OCR Breakdown) */}
              {viewFullDetails && (
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 border-b border-slate-100 pb-2">
                    Full OCR &amp; Master Audit Details
                  </div>
                  {viewingLr.ocrExtractedData ? (
                    <div className="space-y-3 text-xs">
                      <div className="text-slate-600">
                        Source File: <strong className="font-mono text-slate-900">{viewingLr.ocrExtractedData.sourceFileName || '-'}</strong>
                        {viewingLr.ocrExtractedData.scannedAt ? ` · Scanned ${String(viewingLr.ocrExtractedData.scannedAt).slice(0, 16).replace('T', ' ')}` : ''}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {Object.entries(viewingLr.ocrExtractedData.fields || {}).map(([k, v]) => (
                          <div key={k} className="px-2.5 py-1.5 rounded border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                            <span className="text-slate-500 font-mono text-[11px]">{k}</span>
                            <span className="font-medium text-slate-900 truncate">{String(v ?? '-')}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">
                      This entry was created manually without OCR extraction data. Shortage Qty: {Number(viewingLr.shortageQty || 0).toFixed(3)} MT · Unloading Date: {viewingLr.unloadingDate || 'Pending'}.
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column: Document Info & Audit Dates */}
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Document Info
                  </span>
                  {viewingDoc && (
                    <a
                      href={viewingDoc.dataUrl}
                      download={viewingDoc.fileName}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download</span>
                    </a>
                  )}
                </div>

                {viewingDocLoading ? (
                  <div className="py-10 text-center text-xs text-slate-400">Loading original document...</div>
                ) : viewingDoc ? (
                  <div className="space-y-2">
                    <div className="text-xs font-mono text-slate-700 truncate">{viewingDoc.fileName}</div>
                    {viewingDoc.mimeType === 'application/pdf' ? (
                      <iframe
                        src={viewingDoc.dataUrl}
                        title={viewingDoc.fileName}
                        className="w-full h-72 rounded border border-slate-200 bg-slate-50"
                      />
                    ) : (
                      <img
                        src={viewingDoc.dataUrl}
                        alt={viewingDoc.fileName}
                        className="w-full max-h-72 object-contain rounded border border-slate-200 bg-slate-50"
                      />
                    )}
                  </div>
                ) : (
                  <div className="py-6 px-3 rounded-lg border border-dashed border-slate-200 bg-slate-50/70 text-center text-xs text-slate-500">
                    No original scan attached to this loading entry. Edit entry to attach a document.
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 space-y-2 text-xs">
                  <div>
                    <div className="text-slate-500 text-[11px]">OCR-Extracted Summary</div>
                    <div className="text-slate-800 mt-0.5">
                      {viewingLr.ocrExtractedData?.summary || 'Manual Entry (No OCR summary)'}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <div className="text-slate-500 text-[11px]">Entry Creation Date</div>
                      <div className="font-mono text-slate-800">
                        {viewingLr.createdAt ? String(viewingLr.createdAt).slice(0, 10) : viewingLr.lrDate}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 text-[11px]">Last Updated Date</div>
                      <div className="font-mono text-slate-800">
                        {viewingLr.updatedAt ? String(viewingLr.updatedAt).slice(0, 10) : viewingLr.lrDate}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
      <>
      {/* Quick Search & Filter Bar */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                tab === 'lrs'
                  ? 'Search LR No, Vehicle, Consignor, Customer, Vessel, FO, Tank, BE...'
                  : tab === 'diesel'
                  ? 'Filter diesel slips by Vehicle, Pump, or Invoice No...'
                  : 'Filter expenses by Vehicle, Category, or Ref No...'
              }
              className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          {tab === 'lrs' && (
            <>
              <input
                type="text"
                value={lrVesselFilter}
                onChange={(e) => setLrVesselFilter(e.target.value)}
                placeholder="Filter Vessel / FO / Tank / BE..."
                className="px-3 py-2 text-xs rounded-md border border-slate-200 w-48 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <select
                value={lrStatusFilter}
                onChange={(e) => setLrStatusFilter(e.target.value as any)}
                className="px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-700"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending Unloading</option>
                <option value="completed">Unloaded</option>
              </select>
            </>
          )}
        </div>
        <span className="text-xs text-slate-500 font-mono">
          Showing {tab === 'lrs' ? filteredLrs.length : tab === 'diesel' ? filteredDiesel.length : filteredExpenses.length} records
        </span>
      </div>

      {error && !drawerOpen && !unloadModalLr && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {/* Main Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          {tab === 'lrs' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  {visibleLrCols.map((col, idx) => (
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
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr><td colSpan={visibleLrCols.length + 1} className="py-8 text-center text-slate-400">Loading LR register...</td></tr>
                ) : filteredLrs.length === 0 ? (
                  <tr><td colSpan={visibleLrCols.length + 1} className="py-10 text-center text-slate-500">No LR entries match your filter. Create an LR or scan LR slips with AI OCR.</td></tr>
                ) : (
                  paginatedLrs.map((lr) => (
                    <tr key={lr.id} className="hover:bg-blue-50/30 transition-colors">
                      {visibleLrCols.map((col, idx) => {
                        const pad = idx === 0 ? 'px-4' : 'px-3';
                        switch (col.key) {
                          case 'lrDateNo':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad}`}>
                                <button
                                  type="button"
                                  onClick={() => void openViewingLr(lr)}
                                  className="font-mono font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer text-left block"
                                  title={`View complete details for LR ${lr.lrNumber}`}
                                >
                                  {lr.lrNumber}
                                </button>
                                <div className="font-mono text-slate-500">{lr.lrDate}</div>
                              </td>
                            );
                          case 'vehicleDriver':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad}`}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateToEdit({
                                      type: 'vehicle',
                                      id: lr.vehicleId,
                                      identifier: vehicleMap.get(lr.vehicleId),
                                    })
                                  }
                                  className="font-mono font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer text-left block"
                                  title={`Click to edit vehicle ${vehicleMap.get(lr.vehicleId) || lr.vehicleId}`}
                                >
                                  {vehicleMap.get(lr.vehicleId) || `#${lr.vehicleId}`}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateToEdit({
                                      type: 'driver',
                                      id: lr.driverId,
                                      identifier: driverMap.get(lr.driverId),
                                    })
                                  }
                                  className="text-slate-500 hover:text-blue-700 hover:underline cursor-pointer text-left block truncate max-w-[180px]"
                                  title="Click to edit driver"
                                >
                                  {driverMap.get(lr.driverId) || `#${lr.driverId}`}
                                </button>
                              </td>
                            );
                          case 'partiesRoute':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad}`}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateToEdit({
                                      type: 'customer',
                                      id: lr.customerId,
                                      identifier: customerMap.get(lr.customerId),
                                    })
                                  }
                                  className="font-semibold text-slate-900 hover:text-blue-700 hover:underline cursor-pointer text-left block"
                                  title="Click to edit customer"
                                >
                                  {customerMap.get(lr.customerId) || `#${lr.customerId}`}
                                </button>
                                <div className="text-slate-600">{lr.loadingStation} &rarr; {lr.destinationStation} · <span className="font-medium text-indigo-700">{lr.productName}</span></div>
                                {lr.consignorId && (
                                  <div className="text-[11px] text-slate-500">
                                    Consignor: {partyMap.get(lr.consignorId) || `#${lr.consignorId}`}
                                    {lr.consigneeId ? ` → ${partyMap.get(lr.consigneeId) || `#${lr.consigneeId}`}` : ''}
                                  </div>
                                )}
                              </td>
                            );
                          case 'portRefs':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono text-[11px] text-slate-600`}>
                                <div>Vessel: <span className="text-slate-900">{lr.vesselDetails || '-'}</span></div>
                                <div>FO: <span className="text-slate-900">{lr.freightOrderNumber || '-'}</span></div>
                                <div>Tank: <span className="text-slate-900">{lr.tankNumber || '-'}</span> · BE: <span className="text-slate-900">{lr.billOfEntry || '-'}</span></div>
                              </td>
                            );
                          case 'weights':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono tabular-nums`}>
                                <div className="font-medium text-slate-900">{Number(lr.netWeight).toFixed(3)}</div>
                                <div className="text-slate-500">
                                  {lr.unloadingNetWeight ? Number(lr.unloadingNetWeight).toFixed(3) : 'Pending'}
                                </div>
                              </td>
                            );
                          case 'shortage':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono tabular-nums`}>
                                <span className={Number(lr.shortageQty) > 0 ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                                  {Number(lr.shortageQty || 0).toFixed(3)} MT
                                </span>
                              </td>
                            );
                          case 'freight':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono tabular-nums`}>
                                <div className="font-semibold text-slate-900">{formatINR(lr.totalFreight)}</div>
                              </td>
                            );
                          case 'unloadingDate':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono text-slate-600`}>
                                {lr.unloadingDate || '-'}
                              </td>
                            );
                          case 'unloadingStatus':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad}`}>
                                {lr.unloadingStatus === 'completed' ? (
                                  <div className="flex items-center gap-2">
                                    <span className="text-emerald-700 font-semibold">Completed ({lr.unloadingDate})</span>
                                    <button
                                      type="button"
                                      onClick={() => setSelectedPrintUnloadLr(lr)}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-[10px] font-semibold cursor-pointer no-print"
                                      title="Print / PDF Unloading Receipt"
                                    >
                                      <Printer className="w-3 h-3" />
                                      <span>Slip</span>
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setUnloadModalLr(lr);
                                      setUnloadCustomFields(lr.customFields || {});
                                      setUnloadForm({
                                        unloadingDate: today,
                                        grossWeight: '',
                                        tareWeight: '',
                                        unloadingNetWeight: lr.netWeight,
                                        remarks: lr.remarks || '',
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 text-blue-700 font-semibold hover:underline cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Record Unloading</span>
                                  </button>
                                )}
                              </td>
                            );
                          case 'consignee':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-700`}>
                                {lr.consigneeId ? partyMap.get(lr.consigneeId) || '-' : '-'}
                              </td>
                            );
                          case 'productName':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-medium text-indigo-700`}>
                                {lr.productName}
                              </td>
                            );
                          case 'billingStatus':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} uppercase text-[11px] font-semibold text-slate-700`}>
                                {lr.billingStatus}
                              </td>
                            );
                          case 'remarks':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-500 truncate max-w-[200px]`}>
                                {lr.remarks || '-'}
                              </td>
                            );
                          default:
                            return (
                              <td
                                key={col.key}
                                className={`py-2.5 ${pad} text-slate-700 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums'
                                    : col.align === 'center'
                                    ? 'text-center'
                                    : ''
                                }`}
                              >
                                {formatCustomFieldCellValue(lr.customFields?.[col.key])}
                              </td>
                            );
                        }
                      })}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => void openViewingLr(lr)}
                          className="p-1.5 text-indigo-700 hover:text-indigo-900 hover:bg-indigo-50 rounded cursor-pointer mr-1"
                          title="View Complete Loading Details"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedPrintLr(lr)}
                          className="p-1.5 text-blue-700 hover:text-blue-900 hover:bg-blue-50 rounded cursor-pointer mr-1"
                          title="Print LR / Consignment Note (Bilty)"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {hasPermission('operations.write') && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditLr(lr)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer"
                              title="Edit LR"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: 'lrs', id: lr.id, label: lr.lrNumber })}
                              className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer"
                              title="Delete LR"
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
          ) : tab === 'diesel' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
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
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredDiesel.length === 0 ? (
                  <tr><td colSpan={visibleDieselCols.length + 1} className="py-10 text-center text-slate-500">No diesel slips recorded yet.</td></tr>
                ) : (
                  filteredDiesel.map((d) => (
                    <tr key={d.id} className="hover:bg-blue-50/30 transition-colors">
                      {visibleDieselCols.map((col, idx) => {
                        const pad = idx === 0 ? 'px-4' : 'px-3';
                        switch (col.key) {
                          case 'entryDateInvoice':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono`}>
                                <button
                                  type="button"
                                  onClick={() => openEditDiesel(d)}
                                  className="font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer text-left block"
                                  title={`Click to edit diesel slip ${d.invoiceNumber || '#' + d.id}`}
                                >
                                  {d.invoiceNumber || `Diesel Slip #${d.id}`}
                                </button>
                                <div className="text-slate-500">{d.entryDate} · {d.paymentMode}</div>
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
                                  className="text-blue-700 hover:text-blue-900 hover:underline cursor-pointer text-left block"
                                  title={`Click to edit vehicle ${vehicleMap.get(d.vehicleId) || d.vehicleId}`}
                                >
                                  {vehicleMap.get(d.vehicleId) || `#${d.vehicleId}`}
                                </button>
                              </td>
                            );
                          case 'driver':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-600`}>
                                {d.driverId ? driverMap.get(d.driverId) || '-' : '-'}
                              </td>
                            );
                          case 'pumpName':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-700 font-medium`}>
                                {d.pumpName}
                              </td>
                            );
                          case 'qtyRate':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-700`}>
                                {Number(d.quantityLitres).toFixed(1)} L × ₹{Number(d.ratePerLitre).toFixed(2)}
                              </td>
                            );
                          case 'odometer':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-600`}>
                                {d.odometerReading ? `${d.odometerReading.toLocaleString('en-IN')} km` : '-'}
                              </td>
                            );
                          case 'paymentMode':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} uppercase text-[11px] font-semibold text-slate-600`}>
                                {d.paymentMode}
                              </td>
                            );
                          case 'totalAmount':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono font-semibold tabular-nums text-orange-800`}>
                                {formatINR(d.totalAmount)}
                              </td>
                            );
                          case 'remarks':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-500 truncate max-w-[180px]`}>
                                {d.remarks || '-'}
                              </td>
                            );
                          default:
                            return (
                              <td
                                key={col.key}
                                className={`py-2.5 ${pad} text-slate-700 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums'
                                    : col.align === 'center'
                                    ? 'text-center'
                                    : ''
                                }`}
                              >
                                {formatCustomFieldCellValue(d.customFields?.[col.key])}
                              </td>
                            );
                        }
                      })}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => setSelectedPrintDiesel(d)}
                          className="p-1.5 text-blue-700 hover:text-blue-900 hover:bg-blue-50 rounded cursor-pointer mr-1"
                          title="Print Diesel Issue Slip"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {hasPermission('operations.write') && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditDiesel(d)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer"
                              title="Edit diesel entry"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: 'diesel', id: d.id, label: d.invoiceNumber || `Diesel #${d.id}` })}
                              className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer"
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
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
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
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredExpenses.length === 0 ? (
                  <tr><td colSpan={visibleExpenseCols.length + 1} className="py-10 text-center text-slate-500">No vehicle expenses recorded yet.</td></tr>
                ) : (
                  filteredExpenses.map((ex) => (
                    <tr key={ex.id} className="hover:bg-blue-50/30 transition-colors">
                      {visibleExpenseCols.map((col, idx) => {
                        const pad = idx === 0 ? 'px-4' : 'px-3';
                        switch (col.key) {
                          case 'expenseDate':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} font-mono text-slate-700`}>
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
                                  className="text-blue-700 hover:text-blue-900 hover:underline cursor-pointer text-left block"
                                  title={`Click to edit vehicle ${vehicleMap.get(ex.vehicleId) || ex.vehicleId}`}
                                >
                                  {vehicleMap.get(ex.vehicleId) || `#${ex.vehicleId}`}
                                </button>
                              </td>
                            );
                          case 'categoryRef':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad}`}>
                                <button
                                  type="button"
                                  onClick={() => openEditExpense(ex)}
                                  className="font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer text-left block"
                                  title="Click to edit expense"
                                >
                                  {ex.category}
                                </button>
                                <div className="text-slate-500">{ex.referenceNumber || '-'} {ex.remarks ? `· ${ex.remarks}` : ''}</div>
                              </td>
                            );
                          case 'accountMode':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-600`}>
                                {ex.accountName} · <span className="uppercase">{ex.paymentMode}</span>
                              </td>
                            );
                          case 'amount':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-right font-mono font-semibold tabular-nums text-rose-800`}>
                                {formatINR(ex.amount)}
                              </td>
                            );
                          case 'remarks':
                            return (
                              <td key={col.key} className={`py-2.5 ${pad} text-slate-500 truncate max-w-[180px]`}>
                                {ex.remarks || '-'}
                              </td>
                            );
                          default:
                            return (
                              <td
                                key={col.key}
                                className={`py-2.5 ${pad} text-slate-700 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums'
                                    : col.align === 'center'
                                    ? 'text-center'
                                    : ''
                                }`}
                              >
                                {formatCustomFieldCellValue(ex.customFields?.[col.key])}
                              </td>
                            );
                        }
                      })}
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => setSelectedPrintExpense(ex)}
                          className="p-1.5 text-blue-700 hover:text-blue-900 hover:bg-blue-50 rounded cursor-pointer mr-1"
                          title="Print Expense Voucher"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {hasPermission('operations.write') && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditExpense(ex)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer"
                              title="Edit expense"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: 'expenses', id: ex.id, label: `${ex.category} (${formatINR(ex.amount)})` })}
                              className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer"
                              title="Delete expense"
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
          )}
        </div>
        {tab === 'lrs' && totalLrPages > 1 && (
          <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs no-print">
            <span className="text-slate-600 font-mono">
              Page {Math.min(lrPage, totalLrPages)} of {totalLrPages} ({filteredLrs.length} entries)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={lrPage <= 1}
                onClick={() => setLrPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={lrPage >= totalLrPages}
                onClick={() => setLrPage((p) => Math.min(totalLrPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
      </>
      )}

      {/* Create / Edit Modal (Centered Bilty Square Popup for LRs, Drawer for Diesel/Expenses) */}
      {drawerOpen && (
        <div
          className={
            tab === 'lrs'
              ? 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-6'
              : 'fixed inset-0 z-50 flex justify-end bg-slate-900/45'
          }
        >
          <div
            className={
              tab === 'lrs'
                ? 'w-full max-w-4xl max-h-[92vh] bg-[#f4f7fb] rounded-xl border border-slate-300 shadow-2xl overflow-y-auto p-4 sm:p-6 flex flex-col'
                : 'w-full max-w-2xl bg-white h-full overflow-y-auto border-l border-slate-200 p-6 flex flex-col shadow-2xl'
            }
          >
            <div
              className={
                tab === 'lrs'
                  ? 'flex items-center justify-between gap-3 pb-3.5 -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 pt-4 bg-white border-b border-slate-200/90'
                  : 'flex items-center justify-between gap-3 pb-3 border-b border-slate-200'
              }
            >
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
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
                <p className="text-[11px] text-slate-500">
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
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
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {ocrNotice && (
              <div className="mt-4 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span>{ocrNotice}</span>
                </span>
                <button type="button" onClick={() => setOcrNotice(null)} className="text-indigo-500 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {error && <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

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
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 rounded-md bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5 text-blue-700" />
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
                        className="text-[11px] text-slate-500 hover:text-red-700 cursor-pointer"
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
                        onChange={(patch) => setLrForm((prev) => ({ ...prev, ...patch }))}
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

                      <div className="rounded-lg border border-slate-200/90 bg-white p-3.5 space-y-3 shadow-xs">
                        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                          Billing Customer, Freight Rate &amp; Document Attachment
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-medium text-slate-500 mb-1">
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
                              <p className="text-[11px] text-emerald-700 font-medium mt-1">{customerAutoNote}</p>
                            )}
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 mb-1">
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
                              className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-mono font-semibold tabular-nums text-right text-slate-950 placeholder:text-slate-300 placeholder:font-normal rounded-[5px] border border-slate-200/90 hover:border-slate-300 bg-white transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15"
                            />
                          </div>

                          {(activeLrFormCfg.fields.find((f) => f.key === 'gatePassNumber')?.visible ??
                            true) && (
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                                {activeLrFormCfg.fields.find((f) => f.key === 'gatePassNumber')
                                  ?.label || 'Gate Pass / Jetty'}
                              </label>
                              <input
                                value={lrForm.gatePassNumber}
                                onChange={(e) =>
                                  setLrForm({ ...lrForm, gatePassNumber: e.target.value })
                                }
                                placeholder="Gate Pass / Jetty..."
                                className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-mono font-semibold text-slate-950 placeholder:text-slate-300 placeholder:font-normal rounded-[5px] border border-slate-200/90 hover:border-slate-300 bg-white transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15"
                              />
                            </div>
                          )}

                          {(activeLrFormCfg.fields.find((f) => f.key === 'remarks')?.visible ??
                            true) && (
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                                {activeLrFormCfg.fields.find((f) => f.key === 'remarks')?.label ||
                                  'Remarks'}
                              </label>
                              <input
                                value={lrForm.remarks}
                                onChange={(e) => setLrForm({ ...lrForm, remarks: e.target.value })}
                                placeholder="Optional trip / loading notes..."
                                className="w-full px-2.5 py-1.5 min-h-[32px] text-[13px] font-medium text-slate-950 placeholder:text-slate-300 placeholder:font-normal rounded-[5px] border border-slate-200/90 hover:border-slate-300 bg-white transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15"
                              />
                            </div>
                          )}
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
                      customFields={lrCustomFields}
                      onCustomFieldChange={(k, v) =>
                        setLrCustomFields((prev) => ({ ...prev, [k]: v }))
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
                                onChange={(val) => setLrForm((p) => ({ ...p, consigneeId: val }))}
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
                                    ? 'bg-slate-50 text-slate-800 font-medium'
                                    : 'bg-amber-50 text-amber-800'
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

                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-700">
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
                      customFields={dieselCustomFields}
                      onCustomFieldChange={(k, v) =>
                        setDieselCustomFields((prev) => ({ ...prev, [k]: v }))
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
                                onChange={(val) => setDieselForm({ ...dieselForm, vehicleId: val })}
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
                                onChange={(val) => setDieselForm({ ...dieselForm, driverId: val })}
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
                                onChange={(val) => setDieselForm({ ...dieselForm, pumpName: val })}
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
                    <div className="p-3 rounded-lg bg-orange-50/70 border border-orange-200 flex items-center justify-between text-xs">
                      <span className="text-orange-900 font-medium">Total Fuel Amount</span>
                      <span className="font-mono font-bold text-orange-950 text-sm">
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
                  <DynamicFieldsGrid
                    config={activeExpCfg}
                    customFields={expCustomFields}
                    onCustomFieldChange={(k, v) =>
                      setExpCustomFields((prev) => ({ ...prev, [k]: v }))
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
                              onChange={(val) => setExpForm({ ...expForm, vehicleId: val })}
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
                );
              })()}

              <div
                className={
                  tab === 'lrs'
                    ? 'pt-3.5 mt-4 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 pb-4 bg-white border-t border-slate-200/90 flex justify-end gap-2'
                    : 'pt-4 border-t border-slate-200 flex justify-end gap-2'
                }
              >
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setEditingId(null);
                  }}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer shadow-xs">
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unloading Modal (Dynamic from unloadingFormTemplate) */}
      {unloadModalLr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white border border-slate-200 p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Record Unloading — {unloadModalLr.lrNumber}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Loaded Net Weight: <strong className="font-mono text-slate-900">{unloadModalLr.netWeight} MT</strong> · Layout: {unloadingFormTemplate.name}
                </p>
              </div>
              <button type="button" onClick={() => setUnloadModalLr(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordUnloading} className="mt-4 space-y-4">
              <DynamicFieldsGrid
                config={unloadingFormTemplate.entryConfig}
                customFields={unloadCustomFields}
                onCustomFieldChange={(k, v) =>
                  setUnloadCustomFields((prev) => ({ ...prev, [k]: v }))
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
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setUnloadModalLr(null)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer">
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
            className="bg-white border border-slate-300 rounded-xl max-w-4xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none print:max-w-none"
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

            <div className="p-4 sm:p-5 bg-slate-50 print:bg-white print:p-0">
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
            className="bg-white border border-slate-300 rounded-xl max-w-4xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none print:max-w-none"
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
            <div className="p-4 sm:p-5 bg-slate-50 print:bg-white print:p-0">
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
          <div className="bg-white border border-slate-300 rounded-xl max-w-3xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none" onClick={(e) => e.stopPropagation()}>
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
            <div className="p-4 bg-slate-50 print:bg-white print:p-0">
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
          <div className="bg-white border border-slate-300 rounded-xl max-w-3xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none" onClick={(e) => e.stopPropagation()}>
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
            <div className="p-4 bg-slate-50 print:bg-white print:p-0">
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
    </>
  );
}
