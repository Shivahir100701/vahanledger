import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, exportToCsv, formatINR } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { CustomerRow, PartyRow } from './CustomersMasterView';
import { VehicleRow } from './VehiclesMasterView';
import { DriverRow } from './DriversMasterView';
import { SupplierRow } from './SuppliersMasterView';
import { ConfirmModal } from './ConfirmModal';
import { SearchableSelect } from './SearchableSelect';
import { AiOcrButton, AiOcrScannerModal, OcrExtractedRecord } from './AiOcrScannerModal';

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
  poNumber: string | null;
  gatePassNumber: string | null;
  terminalJetty: string | null;
  remarks: string | null;
  unloadingDate: string | null;
  unloadingNetWeight: string | null;
  shortageQty: string | null;
  unloadingStatus: string;
  billingStatus: string;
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

export function OperationsView({ initialTab = 'lrs' }: { initialTab?: 'lrs' | 'diesel' | 'expenses' }) {
  const { erp, hasPermission } = useAuth();
  const [tab, setTab] = useState<'lrs' | 'diesel' | 'expenses'>(initialTab);
  const [lrs, setLrs] = useState<LrRow[]>([]);
  const [diesel, setDiesel] = useState<DieselRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [parties, setParties] = useState<PartyRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [drivers, setDrivers] = useState<DriverRow[]>([]);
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
      const [lrRes, dRes, eRes, cRes, pRes, vRes, drvRes, sRes, rRes, refRes] = await Promise.all([
        apiRequest<LrRow[]>('/api/operations/lrs'),
        apiRequest<DieselRow[]>('/api/operations/diesel'),
        apiRequest<ExpenseRow[]>('/api/operations/expenses'),
        apiRequest<CustomerRow[]>('/api/masters/customers'),
        apiRequest<PartyRow[]>('/api/masters/parties'),
        apiRequest<VehicleRow[]>('/api/masters/vehicles'),
        apiRequest<DriverRow[]>('/api/masters/drivers'),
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

  const handleVehicleSelect = (vehicleIdStr: string) => {
    const vid = Number(vehicleIdStr);
    const assigned = drivers.find((d) => d.assignedVehicleId === vid);
    setLrForm((prev) => ({
      ...prev,
      vehicleId: vehicleIdStr,
      driverId: assigned ? String(assigned.id) : prev.driverId,
    }));
  };

  const handleCustomerSelect = (customerIdStr: string) => {
    const cid = Number(customerIdStr);
    const matchedRate = rates.find((r) => r.customerId === cid);
    setLrForm((prev) => ({
      ...prev,
      customerId: customerIdStr,
      productName: matchedRate && !prev.productName ? matchedRate.productName : prev.productName,
      loadingStation: matchedRate && !prev.loadingStation ? matchedRate.fromStation : prev.loadingStation,
      destinationStation: matchedRate && !prev.destinationStation ? matchedRate.toStation : prev.destinationStation,
      freightRate: matchedRate && !prev.freightRate ? matchedRate.rateAmount : prev.freightRate,
    }));
  };

  const openCreateDrawer = () => {
    setEditingId(null);
    setError(null);
    setOcrNotice(null);
    if (tab === 'lrs') setLrForm(emptyLrForm);
    else if (tab === 'diesel') setDieselForm(emptyDieselForm);
    else setExpForm(emptyExpForm);
    setDrawerOpen(true);
  };

  const openEditLr = (lr: LrRow) => {
    setTab('lrs');
    setEditingId(lr.id);
    setError(null);
    setOcrNotice(null);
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
      gstRate: String(Number(lr.gstRate)),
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

  const handleApplyOcr = (record: OcrExtractedRecord) => {
    const f = record.fields || {};
    const m = record.matchedMasters || {};
    const matchedLabels = Object.entries(m).map(([k, val]) => `${k}: ${val.label}`);

    if (tab === 'lrs') {
      const matchedVehId = m.vehicle?.id ? String(m.vehicle.id) : f.vehicleId ? String(f.vehicleId) : '';
      const assignedDrv = matchedVehId
        ? drivers.find((d) => d.assignedVehicleId === Number(matchedVehId))
        : undefined;
      const matchedDrvId = m.driver?.id
        ? String(m.driver.id)
        : f.driverId
        ? String(f.driverId)
        : assignedDrv
        ? String(assignedDrv.id)
        : '';

      setLrForm((prev) => ({
        ...prev,
        lrNumber: f.lrNumber ? String(f.lrNumber).toUpperCase() : prev.lrNumber,
        lrDate: f.lrDate || prev.lrDate,
        vehicleId: matchedVehId || prev.vehicleId,
        driverId: matchedDrvId || prev.driverId,
        customerId: m.customer?.id ? String(m.customer.id) : f.customerId ? String(f.customerId) : prev.customerId,
        consignorId: m.consignor?.id ? String(m.consignor.id) : f.consignorId ? String(f.consignorId) : prev.consignorId,
        consigneeId: m.consignee?.id ? String(m.consignee.id) : f.consigneeId ? String(f.consigneeId) : prev.consigneeId,
        productName: m.product?.label || f.productName || prev.productName,
        loadingStation: m.loadingStation?.label || f.loadingStation || prev.loadingStation,
        destinationStation: m.destinationStation?.label || f.destinationStation || prev.destinationStation,
        grossWeight: f.grossWeight ? String(f.grossWeight) : prev.grossWeight,
        tareWeight: f.tareWeight ? String(f.tareWeight) : prev.tareWeight,
        netWeight: f.netWeight ? String(f.netWeight) : prev.netWeight,
        freightRate: f.freightRate ? String(f.freightRate) : prev.freightRate,
        gstRate: f.gstRate !== undefined && f.gstRate !== '' ? String(f.gstRate) : prev.gstRate,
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
        ? `AI OCR applied from "${record.sourceFileName}" · Auto-matched: ${matchedLabels.join(' | ')}`
        : `AI OCR applied from "${record.sourceFileName}". Verify dropdowns & save.`
    );
    if (!drawerOpen) setDrawerOpen(true);
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      if (tab === 'lrs') {
        const body = {
          ...lrForm,
          lrNumber: lrForm.lrNumber.trim() || undefined,
          vehicleId: Number(lrForm.vehicleId),
          driverId: Number(lrForm.driverId),
          customerId: Number(lrForm.customerId),
          consignorId: lrForm.consignorId ? Number(lrForm.consignorId) : null,
          consigneeId: lrForm.consigneeId ? Number(lrForm.consigneeId) : null,
          grossWeight: Number(lrForm.grossWeight || 0),
          tareWeight: Number(lrForm.tareWeight || 0),
          netWeight: computedLrNet,
          freightRate: Number(lrForm.freightRate || 0),
          gstRate: Number(lrForm.gstRate || 5),
        };
        if (editingId) {
          await apiRequest(`/api/operations/lrs/${editingId}`, { method: 'PUT', body });
        } else {
          await apiRequest('/api/operations/lrs', { method: 'POST', body });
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
          unloadingNetWeight: net,
          remarks: unloadForm.remarks,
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
      setDeleteTarget(null);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const filteredLrs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return lrs;
    return lrs.filter((lr) =>
      `${lr.lrNumber} ${vehicleMap.get(lr.vehicleId) || ''} ${customerMap.get(lr.customerId) || ''} ${lr.productName} ${lr.loadingStation} ${lr.destinationStation}`
        .toLowerCase()
        .includes(q)
    );
  }, [lrs, search, vehicleMap, customerMap]);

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

  const ocrModule = tab === 'lrs' ? 'lr' : tab === 'diesel' ? 'diesel' : 'expense';

  return (
    <div className="space-y-5">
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
              onClick={() => setTab('lrs')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'lrs' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              LRs ({lrs.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('diesel')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'diesel' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Diesel ({diesel.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('expenses')}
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
          <button
            type="button"
            onClick={() =>
              exportToCsv(
                `erp_${tab}`,
                (tab === 'lrs' ? lrs : tab === 'diesel' ? diesel : expenses) as any[]
              )
            }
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

      {/* Quick Search Bar */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3 no-print">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === 'lrs'
                ? 'Filter LRs by LR No, Vehicle, Customer, Product, or Route...'
                : tab === 'diesel'
                ? 'Filter diesel slips by Vehicle, Pump, or Invoice No...'
                : 'Filter expenses by Vehicle, Category, or Ref No...'
            }
            className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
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
                  <th className="py-2.5 px-4">LR No / Date</th>
                  <th className="py-2.5 px-3">Vehicle &amp; Driver</th>
                  <th className="py-2.5 px-3">Customer / Consignor &amp; Route</th>
                  <th className="py-2.5 px-3 text-right">Loaded / Unloaded (MT)</th>
                  <th className="py-2.5 px-3 text-right">Shortage</th>
                  <th className="py-2.5 px-3 text-right">Freight (₹)</th>
                  <th className="py-2.5 px-3">Unloading</th>
                  <th className="py-2.5 px-4 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr><td colSpan={8} className="py-8 text-center text-slate-400">Loading LR register...</td></tr>
                ) : filteredLrs.length === 0 ? (
                  <tr><td colSpan={8} className="py-10 text-center text-slate-500">No LR entries match your filter. Create an LR or scan LR slips with AI OCR.</td></tr>
                ) : (
                  filteredLrs.map((lr) => (
                    <tr key={lr.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-blue-800">{lr.lrNumber}</div>
                        <div className="font-mono text-slate-500">{lr.lrDate}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-900">{vehicleMap.get(lr.vehicleId) || `#${lr.vehicleId}`}</div>
                        <div className="text-slate-500">{driverMap.get(lr.driverId) || `#${lr.driverId}`}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{customerMap.get(lr.customerId) || `#${lr.customerId}`}</div>
                        <div className="text-slate-600">{lr.loadingStation} &rarr; {lr.destinationStation} · <span className="font-medium text-indigo-700">{lr.productName}</span></div>
                        {lr.consignorId && (
                          <div className="text-[11px] text-slate-500">
                            Consignor: {partyMap.get(lr.consignorId) || `#${lr.consignorId}`}
                            {lr.consigneeId ? ` → ${partyMap.get(lr.consigneeId) || `#${lr.consigneeId}`}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-900">{Number(lr.netWeight).toFixed(3)}</div>
                        <div className="text-slate-500">
                          {lr.unloadingNetWeight ? Number(lr.unloadingNetWeight).toFixed(3) : 'Pending'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span className={Number(lr.shortageQty) > 0 ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                          {Number(lr.shortageQty || 0).toFixed(3)} MT
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">{formatINR(lr.totalFreight)}</div>
                        <div className="text-slate-500">+GST {formatINR(lr.gstAmount)}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        {lr.unloadingStatus === 'completed' ? (
                          <span className="text-emerald-700 font-semibold">Completed ({lr.unloadingDate})</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setUnloadModalLr(lr);
                              setUnloadForm({
                                unloadingDate: today,
                                grossWeight: '',
                                tareWeight: '',
                                unloadingNetWeight: lr.netWeight,
                                remarks: '',
                              });
                            }}
                            className="inline-flex items-center gap-1 text-blue-700 font-semibold hover:underline cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Record Unloading</span>
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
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
                  <th className="py-2.5 px-4">Date / Invoice</th>
                  <th className="py-2.5 px-3">Vehicle</th>
                  <th className="py-2.5 px-3">Fuel Pump</th>
                  <th className="py-2.5 px-3 text-right">Litres × Rate</th>
                  <th className="py-2.5 px-3 text-right">Odometer</th>
                  <th className="py-2.5 px-3 text-right">Total (₹)</th>
                  <th className="py-2.5 px-4 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredDiesel.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-slate-500">No diesel slips recorded yet.</td></tr>
                ) : (
                  filteredDiesel.map((d) => (
                    <tr key={d.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="py-2.5 px-4 font-mono">
                        <div className="text-slate-900 font-medium">{d.entryDate}</div>
                        <div className="text-slate-500">{d.invoiceNumber || '-'} · {d.paymentMode}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                        {vehicleMap.get(d.vehicleId) || `#${d.vehicleId}`}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 font-medium">{d.pumpName}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {Number(d.quantityLitres).toFixed(1)} L × ₹{Number(d.ratePerLitre).toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {d.odometerReading ? `${d.odometerReading.toLocaleString('en-IN')} km` : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-orange-800">
                        {formatINR(d.totalAmount)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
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
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Vehicle</th>
                  <th className="py-2.5 px-3">Category / Ref</th>
                  <th className="py-2.5 px-3">Account / Mode</th>
                  <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                  <th className="py-2.5 px-4 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredExpenses.length === 0 ? (
                  <tr><td colSpan={6} className="py-10 text-center text-slate-500">No vehicle expenses recorded yet.</td></tr>
                ) : (
                  filteredExpenses.map((ex) => (
                    <tr key={ex.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="py-2.5 px-4 font-mono text-slate-700">{ex.expenseDate}</td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                        {vehicleMap.get(ex.vehicleId) || `#${ex.vehicleId}`}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{ex.category}</div>
                        <div className="text-slate-500">{ex.referenceNumber || '-'} {ex.remarks ? `· ${ex.remarks}` : ''}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {ex.accountName} · <span className="uppercase">{ex.paymentMode}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-rose-800">
                        {formatINR(ex.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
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
      </div>

      {/* Create / Edit Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45">
          <div className="w-full max-w-2xl bg-white h-full overflow-y-auto border-l border-slate-200 p-6 flex flex-col shadow-2xl">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {editingId
                    ? tab === 'lrs'
                      ? 'Edit Loading / LR Entry'
                      : tab === 'diesel'
                      ? 'Edit Diesel Issue'
                      : 'Edit Vehicle Expense'
                    : tab === 'lrs'
                    ? 'Create Loading / LR Entry'
                    : tab === 'diesel'
                    ? 'Record Diesel Issue'
                    : 'Log Vehicle Expense'}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Dropdowns auto-filter after 2 characters · Or scan multiple slips with AI OCR
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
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

            <form onSubmit={handleSaveSubmit} className="mt-5 space-y-4 flex-1">
              {tab === 'lrs' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">LR Date *</label>
                    <input type="date" required value={lrForm.lrDate} onChange={(e) => setLrForm({ ...lrForm, lrDate: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      LR Number (blank = auto {erp?.activeCompany.lrPrefix}-{erp?.activeCompany.lrNextNumber})
                    </label>
                    <input
                      value={lrForm.lrNumber}
                      onChange={(e) => setLrForm({ ...lrForm, lrNumber: e.target.value.toUpperCase() })}
                      placeholder={`${erp?.activeCompany.lrPrefix}-${erp?.activeCompany.lrNextNumber}`}
                      className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle *</label>
                    <SearchableSelect
                      required
                      options={vehicleOptions}
                      value={lrForm.vehicleId}
                      onChange={handleVehicleSelect}
                      placeholder="Type 2+ chars to filter vehicle..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Driver (with Father&apos;s Name) *</label>
                    <SearchableSelect
                      required
                      options={driverOptions}
                      value={lrForm.driverId}
                      onChange={(val) => setLrForm({ ...lrForm, driverId: val })}
                      placeholder="Type 2+ chars to filter driver..."
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Billing Customer (auto-fetches contract rate) *</label>
                    <SearchableSelect
                      required
                      options={customerOptions}
                      value={lrForm.customerId}
                      onChange={handleCustomerSelect}
                      placeholder="Type 2+ chars to filter customer..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Consignor (Sender)</label>
                    <SearchableSelect
                      options={consignorOptions}
                      value={lrForm.consignorId}
                      onChange={(val) => setLrForm({ ...lrForm, consignorId: val })}
                      placeholder="Type 2+ chars to filter consignor..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Consignee (Receiver)</label>
                    <SearchableSelect
                      options={consigneeOptions}
                      value={lrForm.consigneeId}
                      onChange={(val) => setLrForm({ ...lrForm, consigneeId: val })}
                      placeholder="Type 2+ chars to filter consignee..."
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Product / Commodity *</label>
                    <SearchableSelect
                      required
                      allowCustom
                      options={productOptions}
                      value={lrForm.productName}
                      onChange={(val) => setLrForm({ ...lrForm, productName: val })}
                      placeholder="Type 2+ chars to filter product master..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Loading Station *</label>
                    <SearchableSelect
                      required
                      allowCustom
                      options={stationOptions}
                      value={lrForm.loadingStation}
                      onChange={(val) => setLrForm({ ...lrForm, loadingStation: val })}
                      placeholder="Type 2+ chars to filter station..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Destination Station *</label>
                    <SearchableSelect
                      required
                      allowCustom
                      options={stationOptions}
                      value={lrForm.destinationStation}
                      onChange={(val) => setLrForm({ ...lrForm, destinationStation: val })}
                      placeholder="Type 2+ chars to filter station..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Gross Weight (MT)</label>
                    <input type="number" step="0.001" value={lrForm.grossWeight} onChange={(e) => setLrForm({ ...lrForm, grossWeight: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Tare Weight (MT)</label>
                    <input type="number" step="0.001" value={lrForm.tareWeight} onChange={(e) => setLrForm({ ...lrForm, tareWeight: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Net Weight (MT, auto or direct)</label>
                    <input type="number" step="0.001" value={lrForm.netWeight} placeholder={computedLrNet.toFixed(3)} onChange={(e) => setLrForm({ ...lrForm, netWeight: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Freight Rate (₹/MT) *</label>
                    <input required type="number" step="0.01" value={lrForm.freightRate} onChange={(e) => setLrForm({ ...lrForm, freightRate: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div className="sm:col-span-2 p-3 rounded-lg bg-blue-50/70 border border-blue-200 flex items-center justify-between text-xs">
                    <span className="text-blue-900 font-medium">Calculated Total Freight ({computedLrNet.toFixed(3)} MT)</span>
                    <span className="font-mono font-bold text-blue-950 text-sm">{formatINR(computedLrFreight)}</span>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">PO / Freight Order No</label>
                    <input value={lrForm.poNumber} onChange={(e) => setLrForm({ ...lrForm, poNumber: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">GST Rate (%)</label>
                    <select value={lrForm.gstRate} onChange={(e) => setLrForm({ ...lrForm, gstRate: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 bg-white">
                      <option value="5">5% (GTA RCM)</option>
                      <option value="12">12% (Forward Charge)</option>
                      <option value="0">0% (Exempt)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Gate Pass / Jetty</label>
                    <input value={lrForm.gatePassNumber} onChange={(e) => setLrForm({ ...lrForm, gatePassNumber: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                    <input value={lrForm.remarks} onChange={(e) => setLrForm({ ...lrForm, remarks: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                  </div>
                </div>
              ) : tab === 'diesel' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                    <input type="date" required value={dieselForm.entryDate} onChange={(e) => setDieselForm({ ...dieselForm, entryDate: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle *</label>
                    <SearchableSelect
                      required
                      options={vehicleOptions}
                      value={dieselForm.vehicleId}
                      onChange={(val) => setDieselForm({ ...dieselForm, vehicleId: val })}
                      placeholder="Type 2+ chars to filter vehicle..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Driver (Optional)</label>
                    <SearchableSelect
                      options={driverOptions}
                      value={dieselForm.driverId}
                      onChange={(val) => setDieselForm({ ...dieselForm, driverId: val })}
                      placeholder="Type 2+ chars to filter driver..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Fuel Pump *</label>
                    <SearchableSelect
                      required
                      allowCustom
                      options={pumpOptions}
                      value={dieselForm.pumpName}
                      onChange={(val) => setDieselForm({ ...dieselForm, pumpName: val })}
                      placeholder="Type 2+ chars to filter pump..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Litres *</label>
                    <input required type="number" step="0.01" value={dieselForm.quantityLitres} onChange={(e) => setDieselForm({ ...dieselForm, quantityLitres: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Rate / Litre (₹) *</label>
                    <input required type="number" step="0.01" value={dieselForm.ratePerLitre} onChange={(e) => setDieselForm({ ...dieselForm, ratePerLitre: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Odometer Reading (KM)</label>
                    <input type="number" value={dieselForm.odometerReading} onChange={(e) => setDieselForm({ ...dieselForm, odometerReading: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Slip / Invoice No (Duplicate Checked)</label>
                    <input value={dieselForm.invoiceNumber} onChange={(e) => setDieselForm({ ...dieselForm, invoiceNumber: e.target.value.toUpperCase() })} className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode</label>
                    <select value={dieselForm.paymentMode} onChange={(e) => setDieselForm({ ...dieselForm, paymentMode: e.target.value as any })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 bg-white">
                      <option value="credit">Pump Credit Account</option>
                      <option value="card">Fleet Petro Card</option>
                      <option value="cash">Cash</option>
                      <option value="bank">Bank / UPI</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                    <input value={dieselForm.remarks} onChange={(e) => setDieselForm({ ...dieselForm, remarks: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                  </div>
                  <div className="sm:col-span-2 p-3 rounded-lg bg-orange-50/70 border border-orange-200 flex items-center justify-between text-xs">
                    <span className="text-orange-900 font-medium">Total Fuel Amount</span>
                    <span className="font-mono font-bold text-orange-950 text-sm">
                      {formatINR(Number(dieselForm.quantityLitres || 0) * Number(dieselForm.ratePerLitre || 0))}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Expense Date *</label>
                    <input type="date" required value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle *</label>
                    <SearchableSelect
                      required
                      options={vehicleOptions}
                      value={expForm.vehicleId}
                      onChange={(val) => setExpForm({ ...expForm, vehicleId: val })}
                      placeholder="Type 2+ chars to filter vehicle..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                    <SearchableSelect
                      required
                      allowCustom
                      options={expenseCategoryOptions}
                      value={expForm.category}
                      onChange={(val) => setExpForm({ ...expForm, category: val })}
                      placeholder="Type 2+ chars to filter category..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Amount (₹) *</label>
                    <input required type="number" step="0.01" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode</label>
                    <select value={expForm.paymentMode} onChange={(e) => setExpForm({ ...expForm, paymentMode: e.target.value as any })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 bg-white">
                      <option value="bank">Bank Transfer / UPI</option>
                      <option value="cash">Cash</option>
                      <option value="fastag">HDFC FASTag Wallet</option>
                      <option value="credit">Vendor Credit</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Reference / Bill No</label>
                    <input value={expForm.referenceNumber} onChange={(e) => setExpForm({ ...expForm, referenceNumber: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                    <input value={expForm.remarks} onChange={(e) => setExpForm({ ...expForm, remarks: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setEditingId(null);
                  }}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer">
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unloading Modal */}
      {unloadModalLr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="font-display text-base font-bold text-slate-900">
                Record Unloading — {unloadModalLr.lrNumber}
              </h3>
              <button type="button" onClick={() => setUnloadModalLr(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Loaded Net Weight: <strong className="font-mono text-slate-900">{unloadModalLr.netWeight} MT</strong>. Enter Gross &amp; Tare or direct Net Unloading Weight. Completing unloading unlocks driver trip salary eligibility.
            </p>
            <form onSubmit={handleRecordUnloading} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Unloading Date *</label>
                <input type="date" required value={unloadForm.unloadingDate} onChange={(e) => setUnloadForm({ ...unloadForm, unloadingDate: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Gross Wt (Optional)</label>
                  <input type="number" step="0.001" value={unloadForm.grossWeight} onChange={(e) => setUnloadForm({ ...unloadForm, grossWeight: e.target.value, unloadingNetWeight: '' })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tare Wt (Optional)</label>
                  <input type="number" step="0.001" value={unloadForm.tareWeight} onChange={(e) => setUnloadForm({ ...unloadForm, tareWeight: e.target.value, unloadingNetWeight: '' })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Direct Net Unloading Weight (MT)</label>
                <input type="number" step="0.001" value={unloadForm.unloadingNetWeight} onChange={(e) => setUnloadForm({ ...unloadForm, unloadingNetWeight: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
              </div>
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
    </div>
  );
}
