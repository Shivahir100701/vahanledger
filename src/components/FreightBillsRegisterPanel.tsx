import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Eye,
  FileText,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, CsvColumnDef, exportStructuredCsv, formatINR } from '../lib/api';
import { computeFinancialYearFromDate } from '../shared/lr-register-types';
import {
  FREIGHT_BILL_PRINT_FORMAT_LABELS,
  FREIGHT_BILL_TYPE_LABELS,
  FreightBillGstMode,
  FreightBillPrintFormat,
  FreightBillRow,
  FreightBillType,
  numberToIndianRupeesWords,
  round2,
} from '../shared/erp-new-modules';
import { SearchableSelect } from './SearchableSelect';

interface FreightBillsRegisterPanelProps {
  companyId: number | undefined;
  company: {
    name?: string;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    pincode?: string | null;
    gstin?: string | null;
    pan?: string | null;
    phone?: string | null;
    bankName?: string | null;
    bankAccountNo?: string | null;
    bankIfsc?: string | null;
  } | null;
  customers: Array<{
    id: number;
    customerName: string;
    companyName?: string | null;
    gstin: string | null;
    address: string | null;
    billingAddress: string | null;
    mobile: string | null;
    state: string | null;
  }>;
  vehicles: Array<{
    id: number;
    registrationNumber: string;
    vehicleType: string;
    ownershipType: string;
  }>;
  lrs: Array<{
    id: number;
    lrNumber: string;
    lrDate: string;
    customerId: number;
    vehicleId: number;
    loadingStation: string;
    destinationStation: string;
    productName: string;
    netWeight: string | number;
    freightRate: string | number;
    totalFreight: string | number;
    gstRate: string | number;
    gstAmount: string | number;
    billingStatus: string;
  }>;
  canWrite: boolean;
  onBillsChanged?: () => void;
}

interface EditableBillItem {
  itemType: 'trip_lr' | 'detention' | 'fix_hire';
  lrId: string;
  vehicleId: string;
  fromDate: string;
  uptoDate: string;
  days: string;
  rate: string;
  amount: string;
  shortageDeduction: string;
  description: string;
}

export function FreightBillsRegisterPanel({
  companyId,
  company,
  customers,
  vehicles,
  lrs,
  canWrite,
  onBillsChanged,
}: FreightBillsRegisterPanelProps) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [bills, setBills] = useState<FreightBillRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [fyFilter, setFyFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | FreightBillType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Unpaid' | 'Partial' | 'Paid'>('ALL');

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [previewBill, setPreviewBill] = useState<FreightBillRow | null>(null);

  const [form, setForm] = useState({
    billNumber: '',
    financialYear: computeFinancialYearFromDate(today),
    billDate: today,
    customerId: '',
    fromDate: monthStart,
    uptoDate: today,
    billType: 'trip_tax_invoice' as FreightBillType,
    printFormat: 'regular' as FreightBillPrintFormat,
    gstMode: 'CGST_SGST' as FreightBillGstMode,
    gstPercent: '5',
    autoRoundOff: true,
    roundOff: '0',
    paymentStatus: 'Unpaid' as 'Unpaid' | 'Partial' | 'Paid',
    remarks: '',
  });
  const [items, setItems] = useState<EditableBillItem[]>([]);
  const [pickLrId, setPickLrId] = useState('');

  const loadBills = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiRequest<FreightBillRow[]>('/api/accounting/freight-bills');
      setBills(data);
    } catch (err: any) {
      setError(err?.message || 'Failed to load saved freight bills');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (companyId) loadBills();
  }, [companyId, loadBills]);

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: c.gstin || c.state || undefined,
      })),
    [customers]
  );

  const vehicleOptions = useMemo(
    () =>
      vehicles.map((v) => ({
        value: String(v.id),
        label: v.registrationNumber,
        subLabel: v.vehicleType,
      })),
    [vehicles]
  );

  const vehicleMap = useMemo(() => new Map(vehicles.map((v) => [v.id, v.registrationNumber])), [vehicles]);
  const lrMap = useMemo(() => new Map(lrs.map((l) => [l.id, l])), [lrs]);

  const fyOptions = useMemo(() => {
    const set = new Set<string>(bills.map((b) => b.financialYear));
    return Array.from(set).sort().reverse();
  }, [bills]);

  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bills.filter((b) => {
      if (fyFilter !== 'ALL' && b.financialYear !== fyFilter) return false;
      if (typeFilter !== 'ALL' && b.billType !== typeFilter) return false;
      if (statusFilter !== 'ALL' && b.paymentStatus !== statusFilter) return false;
      if (!q) return true;
      return `${b.billNumber} ${b.financialYear} ${b.customerName || ''} ${b.billType} ${b.printFormat} ${b.remarks || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [bills, search, fyFilter, typeFilter, statusFilter]);

  const kpis = useMemo(() => {
    const taxable = round2(filteredBills.reduce((s, b) => s + Number(b.taxableValue || 0), 0));
    const gst = round2(
      filteredBills.reduce(
        (s, b) => s + Number(b.cgstAmount || 0) + Number(b.sgstAmount || 0) + Number(b.igstAmount || 0),
        0
      )
    );
    const grand = round2(filteredBills.reduce((s, b) => s + Number(b.finalBillAmount || 0), 0));
    return { count: filteredBills.length, taxable, gst, grand };
  }, [filteredBills]);

  const defaultItemForBillType = (bt: FreightBillType, fDate: string, uDate: string): EditableBillItem => {
    if (bt === 'detention_bill') {
      return {
        itemType: 'detention',
        lrId: '',
        vehicleId: '',
        fromDate: fDate,
        uptoDate: uDate,
        days: '1',
        rate: '1500',
        amount: '1500',
        shortageDeduction: '0',
        description: '',
      };
    }
    if (bt === 'fix_monthly_hire') {
      return {
        itemType: 'fix_hire',
        lrId: '',
        vehicleId: '',
        fromDate: fDate,
        uptoDate: uDate,
        days: '0',
        rate: '0',
        amount: '0',
        shortageDeduction: '0',
        description: 'Monthly Fixed Vehicle Hire',
      };
    }
    return {
      itemType: 'trip_lr',
      lrId: '',
      vehicleId: '',
      fromDate: '',
      uptoDate: '',
      days: '0',
      rate: '0',
      amount: '0',
      shortageDeduction: '0',
      description: '',
    };
  };

  const openCreateModal = (initialType: FreightBillType = 'trip_tax_invoice') => {
    setEditingId(null);
    setError(null);
    setPickLrId('');
    const printFmt: FreightBillPrintFormat =
      initialType === 'detention_bill'
        ? 'detention'
        : initialType === 'fix_monthly_hire'
        ? 'fix'
        : 'regular';
    setForm({
      billNumber: '',
      financialYear: computeFinancialYearFromDate(today),
      billDate: today,
      customerId: '',
      fromDate: monthStart,
      uptoDate: today,
      billType: initialType,
      printFormat: printFmt,
      gstMode: initialType === 'trip_bill_of_supply' ? 'Exempt' : 'CGST_SGST',
      gstPercent: initialType === 'trip_bill_of_supply' ? '0' : '5',
      autoRoundOff: true,
      roundOff: '0',
      paymentStatus: 'Unpaid',
      remarks: '',
    });
    setItems(
      initialType === 'detention_bill' || initialType === 'fix_monthly_hire'
        ? [defaultItemForBillType(initialType, monthStart, today)]
        : []
    );
    setModalOpen(true);
  };

  const openEditModal = (bill: FreightBillRow) => {
    setEditingId(bill.id);
    setError(null);
    setPickLrId('');
    setForm({
      billNumber: bill.billNumber,
      financialYear: bill.financialYear,
      billDate: bill.billDate,
      customerId: String(bill.customerId),
      fromDate: bill.fromDate || '',
      uptoDate: bill.uptoDate || '',
      billType: bill.billType,
      printFormat: bill.printFormat,
      gstMode: bill.gstMode,
      gstPercent: String(bill.gstPercent),
      autoRoundOff: false,
      roundOff: String(bill.roundOff),
      paymentStatus: bill.paymentStatus,
      remarks: bill.remarks || '',
    });
    setItems(
      (bill.items || []).map((it) => ({
        itemType: it.itemType,
        lrId: it.lrId ? String(it.lrId) : '',
        vehicleId: it.vehicleId ? String(it.vehicleId) : '',
        fromDate: it.fromDate || '',
        uptoDate: it.uptoDate || '',
        days: String(it.days ?? 0),
        rate: String(it.rate ?? 0),
        amount: String(it.amount ?? 0),
        shortageDeduction: String(it.shortageDeduction ?? 0),
        description: it.description || '',
      }))
    );
    setModalOpen(true);
  };

  const handleBillTypeChange = (nextType: FreightBillType) => {
    const nextPrint: FreightBillPrintFormat =
      nextType === 'detention_bill'
        ? 'detention'
        : nextType === 'fix_monthly_hire'
        ? 'fix'
        : form.printFormat === 'detention' || form.printFormat === 'fix'
        ? 'regular'
        : form.printFormat;
    setForm((prev) => ({
      ...prev,
      billType: nextType,
      printFormat: nextPrint,
      gstMode: nextType === 'trip_bill_of_supply' ? 'Exempt' : prev.gstMode === 'Exempt' ? 'CGST_SGST' : prev.gstMode,
      gstPercent: nextType === 'trip_bill_of_supply' ? '0' : prev.gstPercent === '0' ? '5' : prev.gstPercent,
    }));
    if (nextType === 'detention_bill' || nextType === 'fix_monthly_hire') {
      setItems([defaultItemForBillType(nextType, form.fromDate || monthStart, form.uptoDate || today)]);
    } else if (items.some((i) => i.itemType !== 'trip_lr')) {
      setItems([]);
    }
  };

  const handleCustomerChange = (cidStr: string) => {
    const cust = customers.find((c) => String(c.id) === cidStr);
    const compState = (company?.gstin || '').slice(0, 2);
    const custState = (cust?.gstin || '').slice(0, 2);
    let nextGstMode = form.gstMode;
    if (form.billType !== 'trip_bill_of_supply' && compState && custState) {
      nextGstMode = compState === custState ? 'CGST_SGST' : 'IGST';
    }
    setForm((prev) => ({ ...prev, customerId: cidStr, gstMode: nextGstMode }));
  };

  // Eligible LRs for selected customer (unbilled or already attached to this editing bill)
  const linkedLrIdsInForm = useMemo(
    () => new Set(items.map((i) => Number(i.lrId)).filter(Boolean)),
    [items]
  );

  const customerLrOptions = useMemo(() => {
    const cid = Number(form.customerId);
    if (!cid) return [];
    return lrs
      .filter((l) => l.customerId === cid && !linkedLrIdsInForm.has(l.id))
      .map((l) => ({
        value: String(l.id),
        label: `${l.lrNumber} · ${l.lrDate} · ${vehicleMap.get(l.vehicleId) || ''}`,
        subLabel: `${l.loadingStation} -> ${l.destinationStation} · ${l.productName} · ₹${Number(
          l.totalFreight || 0
        ).toLocaleString('en-IN')} (${l.billingStatus})`,
      }));
  }, [lrs, form.customerId, linkedLrIdsInForm, vehicleMap]);

  const addSelectedLr = (lrIdStr: string) => {
    const lr = lrs.find((l) => String(l.id) === lrIdStr);
    if (!lr || linkedLrIdsInForm.has(lr.id)) return;
    setItems((prev) => [
      ...prev,
      {
        itemType: 'trip_lr',
        lrId: String(lr.id),
        vehicleId: String(lr.vehicleId),
        fromDate: lr.lrDate,
        uptoDate: lr.lrDate,
        days: '0',
        rate: String(lr.freightRate || 0),
        amount: String(lr.totalFreight || 0),
        shortageDeduction: '0',
        description: `${lr.lrNumber} · ${lr.loadingStation} -> ${lr.destinationStation} (${lr.productName})`,
      },
    ]);
    setPickLrId('');
  };

  const addAllUnbilledCustomerLrs = () => {
    const cid = Number(form.customerId);
    if (!cid) {
      setError('Select a Customer first.');
      return;
    }
    const matching = lrs.filter((l) => {
      if (l.customerId !== cid) return false;
      if (l.billingStatus === 'billed') return false;
      if (linkedLrIdsInForm.has(l.id)) return false;
      if (form.fromDate && l.lrDate < form.fromDate) return false;
      if (form.uptoDate && l.lrDate > form.uptoDate) return false;
      return true;
    });
    if (matching.length === 0) {
      setError('No unbilled LRs found for this customer in the selected date range.');
      return;
    }
    setError(null);
    setItems((prev) => [
      ...prev,
      ...matching.map((lr) => ({
        itemType: 'trip_lr' as const,
        lrId: String(lr.id),
        vehicleId: String(lr.vehicleId),
        fromDate: lr.lrDate,
        uptoDate: lr.lrDate,
        days: '0',
        rate: String(lr.freightRate || 0),
        amount: String(lr.totalFreight || 0),
        shortageDeduction: '0',
        description: `${lr.lrNumber} · ${lr.loadingStation} -> ${lr.destinationStation} (${lr.productName})`,
      })),
    ]);
  };

  const updateItem = (idx: number, patch: Partial<EditableBillItem>) => {
    setItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (
          next.itemType === 'detention' &&
          patch.amount === undefined &&
          (patch.days !== undefined || patch.rate !== undefined)
        ) {
          next.amount = String(round2(Number(next.days || 0) * Number(next.rate || 0)));
        }
        return next;
      })
    );
  };

  // Live Financial Calculation
  const calc = useMemo(() => {
    const isExempt = form.billType === 'trip_bill_of_supply' || form.gstMode === 'Exempt';
    const totalTrips = items.filter((i) => i.itemType === 'trip_lr').length;
    const totalFreight = round2(items.reduce((s, i) => s + Number(i.amount || 0), 0));
    const totalShortage = round2(items.reduce((s, i) => s + Number(i.shortageDeduction || 0), 0));
    const taxableValue = round2(Math.max(0, totalFreight - totalShortage));
    const gstPct = isExempt ? 0 : round2(Number(form.gstPercent || 0));
    const totalGst = round2((taxableValue * gstPct) / 100);
    const cgst = !isExempt && form.gstMode === 'CGST_SGST' ? round2(totalGst / 2) : 0;
    const sgst = !isExempt && form.gstMode === 'CGST_SGST' ? round2(totalGst - cgst) : 0;
    const igst = !isExempt && form.gstMode === 'IGST' ? totalGst : 0;
    const exactTotal = round2(taxableValue + cgst + sgst + igst);
    const roundOff = form.autoRoundOff
      ? round2(Math.round(exactTotal) - exactTotal)
      : round2(Number(form.roundOff || 0));
    const finalBillAmount = round2(exactTotal + roundOff);
    const amountInWords = numberToIndianRupeesWords(finalBillAmount);
    return {
      totalTrips,
      totalFreight,
      totalShortage,
      taxableValue,
      gstPct,
      cgst,
      sgst,
      igst,
      roundOff,
      finalBillAmount,
      amountInWords,
    };
  }, [items, form.billType, form.gstMode, form.gstPercent, form.autoRoundOff, form.roundOff]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.customerId) {
      setError('Please select a Customer.');
      return;
    }
    if (items.length === 0) {
      setError('Add at least one trip or billing line item before saving.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      const payload = {
        billNumber: form.billNumber.trim() || null,
        financialYear: form.financialYear.trim() || computeFinancialYearFromDate(form.billDate),
        billDate: form.billDate,
        customerId: Number(form.customerId),
        fromDate: form.fromDate || null,
        uptoDate: form.uptoDate || null,
        billType: form.billType,
        printFormat: form.printFormat,
        gstMode: form.billType === 'trip_bill_of_supply' ? 'Exempt' : form.gstMode,
        gstPercent: form.billType === 'trip_bill_of_supply' ? 0 : Number(form.gstPercent || 0),
        autoRoundOff: form.autoRoundOff,
        roundOff: form.autoRoundOff ? undefined : Number(form.roundOff || 0),
        paymentStatus: form.paymentStatus,
        remarks: form.remarks.trim() || null,
        items: items.map((it) => ({
          itemType: it.itemType,
          lrId: it.lrId ? Number(it.lrId) : null,
          vehicleId: it.vehicleId ? Number(it.vehicleId) : null,
          fromDate: it.fromDate || null,
          uptoDate: it.uptoDate || null,
          days: Number(it.days || 0),
          rate: Number(it.rate || 0),
          amount: Number(it.amount || 0),
          shortageDeduction: Number(it.shortageDeduction || 0),
          description: it.description.trim() || null,
        })),
      };
      if (editingId) {
        await apiRequest(`/api/accounting/freight-bills/${editingId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest('/api/accounting/freight-bills', {
          method: 'POST',
          body: payload,
        });
      }
      setModalOpen(false);
      await loadBills();
      onBillsChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to save freight bill');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      setError(null);
      await apiRequest(`/api/accounting/freight-bills/${id}`, { method: 'DELETE' });
      await loadBills();
      onBillsChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete freight bill');
    }
  };

  const exportCsv = () => {
    const cols: CsvColumnDef<FreightBillRow>[] = [
      { label: 'Bill No', value: (b) => b.billNumber },
      { label: 'Financial Year', value: (b) => b.financialYear },
      { label: 'Bill Date', value: (b) => b.billDate },
      { label: 'Customer', value: (b) => b.customerName || '' },
      { label: 'Customer GSTIN', value: (b) => b.customerGstin || '' },
      { label: 'From Date', value: (b) => b.fromDate || '' },
      { label: 'Upto Date', value: (b) => b.uptoDate || '' },
      { label: 'Bill Type', value: (b) => FREIGHT_BILL_TYPE_LABELS[b.billType] || b.billType },
      { label: 'Print Format', value: (b) => FREIGHT_BILL_PRINT_FORMAT_LABELS[b.printFormat] || b.printFormat },
      { label: 'Total Trips', value: (b) => b.totalTrips },
      { label: 'Total Freight (₹)', value: (b) => b.totalFreight.toFixed(2) },
      { label: 'Taxable Value (₹)', value: (b) => b.taxableValue.toFixed(2) },
      { label: 'GST %', value: (b) => b.gstPercent.toFixed(2) },
      { label: 'CGST (₹)', value: (b) => b.cgstAmount.toFixed(2) },
      { label: 'SGST (₹)', value: (b) => b.sgstAmount.toFixed(2) },
      { label: 'IGST (₹)', value: (b) => b.igstAmount.toFixed(2) },
      { label: 'Round Off (₹)', value: (b) => b.roundOff.toFixed(2) },
      { label: 'Final Bill Amount (₹)', value: (b) => b.finalBillAmount.toFixed(2) },
      { label: 'Amount in Words', value: (b) => b.amountInWords },
      { label: 'Payment Status', value: (b) => b.paymentStatus },
    ];
    exportStructuredCsv('saved_freight_bills_register', filteredBills, cols);
  };

  const isTripBill = form.billType === 'trip_tax_invoice' || form.billType === 'trip_bill_of_supply';

  return (
    <div className="space-y-4">
      {error && !modalOpen && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">{error}</div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Saved Freight Bills</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">{kpis.count}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Taxable Value</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">{formatINR(kpis.taxable)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total GST (CGST+SGST+IGST)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">{formatINR(kpis.gst)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Grand Billed Value</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400 mt-1">{formatINR(kpis.grand)}</div>
        </div>
      </div>

      {/* Filters & Quick Create Buttons */}
      <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bill no, customer, FY..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>
          <select
            value={fyFilter}
            onChange={(e) => setFyFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All FYs</option>
            {fyOptions.map((fy) => (
              <option key={fy} value={fy}>
                FY {fy}
              </option>
            ))}
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Bill Types</option>
            <option value="trip_tax_invoice">Trip Bill (Tax Invoice)</option>
            <option value="trip_bill_of_supply">Trip Bill (Bill of Supply)</option>
            <option value="detention_bill">Detention Bill</option>
            <option value="fix_monthly_hire">Fix / Monthly Hire</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Status</option>
            <option value="Unpaid">Unpaid</option>
            <option value="Partial">Partial</option>
            <option value="Paid">Paid</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredBills.length === 0}
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {canWrite && (
            <>
              <button
                type="button"
                onClick={() => openCreateModal('trip_tax_invoice')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Trip Bill</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('detention_bill')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Detention Bill</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('fix_monthly_hire')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Fix / Monthly Bill</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Saved Freight Bills Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-4">Bill No / FY / Date</th>
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Bill Type &amp; Format</th>
                <th className="py-2.5 px-3 text-right">Trips / Lines</th>
                <th className="py-2.5 px-3 text-right">Taxable</th>
                <th className="py-2.5 px-3 text-right">GST</th>
                <th className="py-2.5 px-3 text-right">Final Amount</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400 dark:text-slate-500">
                    Loading saved freight bills register...
                  </td>
                </tr>
              ) : filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No saved freight bills found. Create a Trip Bill, Detention Bill, or Fix / Monthly Hire Bill above.
                  </td>
                </tr>
              ) : (
                filteredBills.map((b) => {
                  const totalGst = round2(b.cgstAmount + b.sgstAmount + b.igstAmount);
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 align-top">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{b.billNumber}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {b.billDate} · FY {b.financialYear}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{b.customerName}</div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {b.customerGstin || 'Unregistered'}
                          {b.fromDate && b.uptoDate ? ` · ${b.fromDate} to ${b.uptoDate}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {FREIGHT_BILL_TYPE_LABELS[b.billType] || b.billType}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Format: {FREIGHT_BILL_PRINT_FORMAT_LABELS[b.printFormat] || b.printFormat}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {b.totalTrips > 0 ? `${b.totalTrips} trips` : `${b.items?.length || 0} rows`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatINR(b.taxableValue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <div>{formatINR(totalGst)}</div>
                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                          {b.gstPercent > 0 ? `${b.gstPercent}% ${b.gstMode}` : 'Exempt'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                        {formatINR(b.finalBillAmount)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                            b.paymentStatus === 'Paid'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : b.paymentStatus === 'Partial'
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {b.paymentStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setPreviewBill(b)}
                          className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          title="View / Print Bill"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(b)}
                              className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit Bill"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(b.id)}
                              className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                              title="Delete Bill"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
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

      {/* Create / Edit Freight Bill Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-6xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[94vh] overflow-y-auto [&_label]:dark:text-slate-400 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_textarea]:dark:bg-slate-950 [&_textarea]:dark:border-slate-700 [&_textarea]:dark:text-slate-100">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  {editingId ? `Edit Saved Freight Bill (${form.billNumber})` : 'Create & Save Freight Bill'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Supports Trip Tax Invoices, Bills of Supply, Detention Bills &amp; Fix / Monthly Hire Bills
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-5">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">{error}</div>
              )}

              {/* Bill Header */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Bill Type <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={form.billType}
                    onChange={(e) => handleBillTypeChange(e.target.value as FreightBillType)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white font-medium"
                  >
                    <option value="trip_tax_invoice">Trip Bill (Tax Invoice)</option>
                    <option value="trip_bill_of_supply">Trip Bill (Bill of Supply)</option>
                    <option value="detention_bill">Detention Bill (Supplementary)</option>
                    <option value="fix_monthly_hire">Fix / Monthly Hire Bill</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Print Format <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={form.printFormat}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, printFormat: e.target.value as FreightBillPrintFormat }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="regular">Regular</option>
                    <option value="shortage">Shortage</option>
                    <option value="detention">Detention</option>
                    <option value="fix">Fix</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Bill No <span className="text-slate-400 font-normal">(Auto if blank)</span>
                  </label>
                  <input
                    value={form.billNumber}
                    onChange={(e) => setForm((prev) => ({ ...prev, billNumber: e.target.value }))}
                    placeholder="Auto series or legacy Bill No"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Financial Year <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    value={form.financialYear}
                    onChange={(e) => setForm((prev) => ({ ...prev, financialYear: e.target.value }))}
                    placeholder="2025-26"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Customer / Party <span className="text-red-500">*</span>
                  </label>
                  <SearchableSelect
                    required
                    options={customerOptions}
                    value={form.customerId}
                    onChange={handleCustomerChange}
                    placeholder="Select billing customer..."
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Bill Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="date"
                    value={form.billDate}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        billDate: e.target.value,
                        financialYear: computeFinancialYearFromDate(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment Status</label>
                  <select
                    value={form.paymentStatus}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, paymentStatus: e.target.value as any }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="Unpaid">Unpaid</option>
                    <option value="Partial">Partial</option>
                    <option value="Paid">Paid</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">From Date</label>
                  <input
                    type="date"
                    value={form.fromDate}
                    onChange={(e) => setForm((prev) => ({ ...prev, fromDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Upto Date</label>
                  <input
                    type="date"
                    value={form.uptoDate}
                    onChange={(e) => setForm((prev) => ({ ...prev, uptoDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">GST Mode</label>
                  <select
                    disabled={form.billType === 'trip_bill_of_supply'}
                    value={form.billType === 'trip_bill_of_supply' ? 'Exempt' : form.gstMode}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, gstMode: e.target.value as FreightBillGstMode }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white disabled:bg-slate-100"
                  >
                    <option value="CGST_SGST">Intra-State (CGST + SGST)</option>
                    <option value="IGST">Inter-State (IGST)</option>
                    <option value="Exempt">Exempt / RCM (0%)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">GST %</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="28"
                    disabled={form.billType === 'trip_bill_of_supply' || form.gstMode === 'Exempt'}
                    value={form.billType === 'trip_bill_of_supply' || form.gstMode === 'Exempt' ? '0' : form.gstPercent}
                    onChange={(e) => setForm((prev) => ({ ...prev, gstPercent: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 disabled:bg-slate-100"
                  />
                </div>
              </div>

              {/* Line Items Section */}
              <div className="space-y-2.5">
                {isTripBill ? (
                  <div className="flex flex-wrap items-end justify-between gap-2 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                    <div className="flex-1 min-w-[260px]">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Link LR / Loading Entry to this Bill
                      </label>
                      <SearchableSelect
                        options={customerLrOptions}
                        value={pickLrId}
                        onChange={addSelectedLr}
                        placeholder={
                          form.customerId
                            ? 'Search & select LR to add...'
                            : 'Select a Customer above first...'
                        }
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={addAllUnbilledCustomerLrs}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Add Unbilled LRs in Date Range</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) => [
                            ...prev,
                            defaultItemForBillType(form.billType, form.fromDate || monthStart, form.uptoDate || today),
                          ])
                        }
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Manual Row</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {form.billType === 'detention_bill'
                        ? 'Vehicle-Wise Detention Breakdown'
                        : 'Vehicle-Wise Fix / Monthly Hire Breakdown'}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setItems((prev) => [
                          ...prev,
                          defaultItemForBillType(form.billType, form.fromDate || monthStart, form.uptoDate || today),
                        ])
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Vehicle Row</span>
                    </button>
                  </div>
                )}

                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-2.5 w-8">#</th>
                        {isTripBill ? (
                          <>
                            <th className="py-2 px-2.5">LR / Trip Particulars</th>
                            <th className="py-2 px-2.5 min-w-[160px]">Vehicle</th>
                            <th className="py-2 px-2.5 w-32 text-right">Freight (₹)</th>
                            <th className="py-2 px-2.5 w-32 text-right">Shortage Ded. (₹)</th>
                            <th className="py-2 px-2.5 w-32 text-right">Net Taxable (₹)</th>
                          </>
                        ) : form.billType === 'detention_bill' ? (
                          <>
                            <th className="py-2 px-2.5 min-w-[180px]">Vehicle *</th>
                            <th className="py-2 px-2.5 w-24 text-right">Det. Days</th>
                            <th className="py-2 px-2.5 w-28 text-right">Rate (₹/Day)</th>
                            <th className="py-2 px-2.5 w-32 text-right">Amount (₹)</th>
                            <th className="py-2 px-2.5 min-w-[180px]">Remarks / Particulars</th>
                          </>
                        ) : (
                          <>
                            <th className="py-2 px-2.5 min-w-[180px]">Vehicle *</th>
                            <th className="py-2 px-2.5">From Date</th>
                            <th className="py-2 px-2.5">Upto Date</th>
                            <th className="py-2 px-2.5 w-36 text-right">Fixed Amount (₹)</th>
                            <th className="py-2 px-2.5 min-w-[180px]">Particulars / Remarks</th>
                          </>
                        )}
                        <th className="py-2 px-2 w-9"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {items.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-slate-400 dark:text-slate-500">
                            No line items added yet. Link LRs or add a row above.
                          </td>
                        </tr>
                      ) : (
                        items.map((row, idx) => {
                          const linkedLr = row.lrId ? lrMap.get(Number(row.lrId)) : null;
                          return (
                            <tr key={idx} className="align-top">
                              <td className="p-2 font-mono text-slate-500 dark:text-slate-400">{idx + 1}</td>
                              {isTripBill ? (
                                <>
                                  <td className="p-2">
                                    {linkedLr && (
                                      <div className="text-[11px] font-mono font-semibold text-blue-700 dark:text-blue-400 mb-1">
                                        LR {linkedLr.lrNumber} · {linkedLr.lrDate} · {linkedLr.netWeight} MT
                                      </div>
                                    )}
                                    <input
                                      value={row.description}
                                      onChange={(e) => updateItem(idx, { description: e.target.value })}
                                      placeholder="Trip / route description..."
                                      className="w-full px-2 py-1.5 text-xs rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <SearchableSelect
                                      options={vehicleOptions}
                                      value={row.vehicleId}
                                      onChange={(val) => updateItem(idx, { vehicleId: val })}
                                      placeholder="Vehicle..."
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={row.amount}
                                      onChange={(e) => updateItem(idx, { amount: e.target.value })}
                                      className="w-full px-2 py-1.5 text-xs font-mono text-right rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={row.shortageDeduction}
                                      onChange={(e) =>
                                        updateItem(idx, { shortageDeduction: e.target.value })
                                      }
                                      className="w-full px-2 py-1.5 text-xs font-mono text-right rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                    {formatINR(
                                      Math.max(
                                        0,
                                        Number(row.amount || 0) - Number(row.shortageDeduction || 0)
                                      )
                                    )}
                                  </td>
                                </>
                              ) : form.billType === 'detention_bill' ? (
                                <>
                                  <td className="p-2">
                                    <SearchableSelect
                                      options={vehicleOptions}
                                      value={row.vehicleId}
                                      onChange={(val) => updateItem(idx, { vehicleId: val })}
                                      placeholder="Select vehicle..."
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="number"
                                      step="0.5"
                                      min="0"
                                      value={row.days}
                                      onChange={(e) => updateItem(idx, { days: e.target.value })}
                                      className="w-full px-2 py-1.5 text-xs font-mono text-right rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={row.rate}
                                      onChange={(e) => updateItem(idx, { rate: e.target.value })}
                                      className="w-full px-2 py-1.5 text-xs font-mono text-right rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={row.amount}
                                      onChange={(e) => updateItem(idx, { amount: e.target.value })}
                                      className="w-full px-2 py-1.5 text-xs font-mono font-semibold text-right rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      value={row.description}
                                      onChange={(e) => updateItem(idx, { description: e.target.value })}
                                      placeholder="Detention reason / station"
                                      className="w-full px-2 py-1.5 text-xs rounded border border-slate-200"
                                    />
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td className="p-2">
                                    <SearchableSelect
                                      options={vehicleOptions}
                                      value={row.vehicleId}
                                      onChange={(val) => updateItem(idx, { vehicleId: val })}
                                      placeholder="Select vehicle..."
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="date"
                                      value={row.fromDate}
                                      onChange={(e) => updateItem(idx, { fromDate: e.target.value })}
                                      className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="date"
                                      value={row.uptoDate}
                                      onChange={(e) => updateItem(idx, { uptoDate: e.target.value })}
                                      className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={row.amount}
                                      onChange={(e) => updateItem(idx, { amount: e.target.value })}
                                      className="w-full px-2 py-1.5 text-xs font-mono font-semibold text-right rounded border border-slate-200"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      value={row.description}
                                      onChange={(e) => updateItem(idx, { description: e.target.value })}
                                      placeholder="Monthly contract description"
                                      className="w-full px-2 py-1.5 text-xs rounded border border-slate-200"
                                    />
                                  </td>
                                </>
                              )}
                              <td className="p-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                                  className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Financial Summary Footer */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                <div className="md:col-span-6 space-y-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Bill Remarks / Terms</label>
                    <textarea
                      rows={3}
                      value={form.remarks}
                      onChange={(e) => setForm((prev) => ({ ...prev, remarks: e.target.value }))}
                      placeholder="SAC 9965 GTA note, PO ref, or payment terms..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                    />
                  </div>
                  <div className="rounded-lg bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/70 p-3 text-xs">
                    <div className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">Amount in Words:</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{calc.amountInWords}</div>
                  </div>
                </div>

                <div className="md:col-span-6 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Total Trips / Freight:</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {calc.totalTrips} trips · {formatINR(calc.totalFreight)}
                    </span>
                  </div>
                  {calc.totalShortage > 0 && (
                    <div className="flex justify-between text-amber-700 dark:text-amber-400">
                      <span>Less: Shortage Deduction:</span>
                      <span className="font-mono">- {formatINR(calc.totalShortage)}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1.5">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Taxable Value:</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {formatINR(calc.taxableValue)}
                    </span>
                  </div>
                  {calc.cgst > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>CGST ({(calc.gstPct / 2).toFixed(2)}%):</span>
                      <span className="font-mono">{formatINR(calc.cgst)}</span>
                    </div>
                  )}
                  {calc.sgst > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>SGST ({(calc.gstPct / 2).toFixed(2)}%):</span>
                      <span className="font-mono">{formatINR(calc.sgst)}</span>
                    </div>
                  )}
                  {calc.igst > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>IGST ({calc.gstPct.toFixed(2)}%):</span>
                      <span className="font-mono">{formatINR(calc.igst)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-400">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.autoRoundOff}
                        onChange={(e) => setForm((prev) => ({ ...prev, autoRoundOff: e.target.checked }))}
                      />
                      <span>Auto Round-off:</span>
                    </label>
                    {form.autoRoundOff ? (
                      <span className="font-mono">{calc.roundOff.toFixed(2)}</span>
                    ) : (
                      <input
                        type="number"
                        step="0.01"
                        value={form.roundOff}
                        onChange={(e) => setForm((prev) => ({ ...prev, roundOff: e.target.value }))}
                        className="w-24 px-2 py-1 text-xs font-mono text-right rounded border border-slate-200 bg-white"
                      />
                    )}
                  </div>
                  <div className="flex justify-between text-sm font-bold border-t border-slate-300 dark:border-slate-700 pt-2">
                    <span className="text-slate-900 dark:text-slate-100">Final Bill Amount:</span>
                    <span className="font-mono text-blue-700 dark:text-blue-400">{formatINR(calc.finalBillAmount)}</span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white disabled:opacity-50 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : editingId ? 'Update Freight Bill' : 'Save Freight Bill'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Saved Freight Bill Modal (Supports Regular / Shortage / Detention / Fix Formats) */}
      {previewBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-4xl rounded-xl bg-white text-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl max-h-[94vh] overflow-y-auto">
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between print:hidden">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Bill Preview — {previewBill.billNumber} ({FREIGHT_BILL_PRINT_FORMAT_LABELS[previewBill.printFormat]} Format)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Save PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewBill(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4 text-xs bg-white text-slate-900">
              <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
                <div>
                  <div className="font-display text-lg font-bold uppercase text-slate-900">
                    {company?.name || 'Transport Company'}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    {[company?.address, company?.city, company?.state, company?.pincode].filter(Boolean).join(', ')}
                  </div>
                  <div className="font-mono text-[11px] text-slate-700 mt-1">
                    GSTIN: <strong>{company?.gstin || 'N/A'}</strong> · PAN: <strong>{company?.pan || 'N/A'}</strong>
                    {company?.phone ? ` · Ph: ${company.phone}` : ''}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold uppercase tracking-wide text-blue-800">
                    {previewBill.billType === 'trip_bill_of_supply'
                      ? 'BILL OF SUPPLY'
                      : previewBill.billType === 'detention_bill'
                      ? 'DETENTION BILL (SUPPLEMENTARY)'
                      : previewBill.billType === 'fix_monthly_hire'
                      ? 'FIX / MONTHLY HIRE BILL'
                      : 'TAX INVOICE'}
                  </div>
                  <div className="font-mono font-bold text-slate-900 mt-1">{previewBill.billNumber}</div>
                  <div className="font-mono text-[11px] text-slate-600">
                    Date: {previewBill.billDate} · FY {previewBill.financialYear}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-500">Billed To</div>
                  <div className="font-bold text-slate-900 text-sm">{previewBill.customerName}</div>
                  <div className="text-slate-600">{previewBill.customerAddress || ''}</div>
                  <div className="font-mono text-[11px] text-slate-700 mt-0.5">
                    GSTIN: {previewBill.customerGstin || 'Unregistered'}
                  </div>
                </div>
                <div className="text-right space-y-0.5">
                  <div>
                    <span className="text-slate-500">Billing Period:</span>{' '}
                    <span className="font-mono font-semibold">
                      {previewBill.fromDate || '-'} to {previewBill.uptoDate || '-'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Print Format:</span>{' '}
                    <span className="font-semibold">
                      {FREIGHT_BILL_PRINT_FORMAT_LABELS[previewBill.printFormat]}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">SAC Code:</span> <span className="font-mono">996511 (GTA)</span>
                  </div>
                </div>
              </div>

              <table className="w-full text-left border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 text-[11px] font-semibold text-slate-700">
                    <th className="py-2 px-2.5 border border-slate-300">#</th>
                    {previewBill.printFormat === 'detention' || previewBill.billType === 'detention_bill' ? (
                      <>
                        <th className="py-2 px-2.5 border border-slate-300">Vehicle No.</th>
                        <th className="py-2 px-2.5 border border-slate-300">Particulars</th>
                        <th className="py-2 px-2.5 border border-slate-300 text-right">Detention Days</th>
                        <th className="py-2 px-2.5 border border-slate-300 text-right">Rate (₹/Day)</th>
                        <th className="py-2 px-2.5 border border-slate-300 text-right">Amount (₹)</th>
                      </>
                    ) : previewBill.printFormat === 'fix' || previewBill.billType === 'fix_monthly_hire' ? (
                      <>
                        <th className="py-2 px-2.5 border border-slate-300">Vehicle No.</th>
                        <th className="py-2 px-2.5 border border-slate-300">From Date</th>
                        <th className="py-2 px-2.5 border border-slate-300">Upto Date</th>
                        <th className="py-2 px-2.5 border border-slate-300">Particulars</th>
                        <th className="py-2 px-2.5 border border-slate-300 text-right">Fixed Amount (₹)</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2 px-2.5 border border-slate-300">LR No &amp; Date</th>
                        <th className="py-2 px-2.5 border border-slate-300">Vehicle</th>
                        <th className="py-2 px-2.5 border border-slate-300">Route / Particulars</th>
                        <th className="py-2 px-2.5 border border-slate-300 text-right">Weight (MT)</th>
                        {previewBill.printFormat === 'shortage' && (
                          <th className="py-2 px-2.5 border border-slate-300 text-right">Shortage Ded.</th>
                        )}
                        <th className="py-2 px-2.5 border border-slate-300 text-right">Freight (₹)</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(previewBill.items || []).map((it, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 px-2.5 border border-slate-300 font-mono">{idx + 1}</td>
                      {previewBill.printFormat === 'detention' || previewBill.billType === 'detention_bill' ? (
                        <>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono font-semibold">
                            {it.vehicleNumber || '-'}
                          </td>
                          <td className="py-1.5 px-2.5 border border-slate-300">{it.description || 'Vehicle Detention'}</td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono text-right">{it.days || 0}</td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono text-right">
                            {formatINR(it.rate || 0)}
                          </td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono font-semibold text-right">
                            {formatINR(it.amount)}
                          </td>
                        </>
                      ) : previewBill.printFormat === 'fix' || previewBill.billType === 'fix_monthly_hire' ? (
                        <>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono font-semibold">
                            {it.vehicleNumber || '-'}
                          </td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono">{it.fromDate || '-'}</td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono">{it.uptoDate || '-'}</td>
                          <td className="py-1.5 px-2.5 border border-slate-300">
                            {it.description || 'Fixed Monthly Hire'}
                          </td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono font-semibold text-right">
                            {formatINR(it.amount)}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono">
                            {it.lrNumber || '-'} {it.lrDate ? `(${it.lrDate})` : ''}
                          </td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono font-semibold">
                            {it.vehicleNumber || '-'}
                          </td>
                          <td className="py-1.5 px-2.5 border border-slate-300">
                            {it.routeSummary || it.description || '-'}
                          </td>
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono text-right">
                            {it.netWeight != null ? it.netWeight.toFixed(3) : '-'}
                          </td>
                          {previewBill.printFormat === 'shortage' && (
                            <td className="py-1.5 px-2.5 border border-slate-300 font-mono text-right text-red-700">
                              {formatINR(it.shortageDeduction || 0)}
                            </td>
                          )}
                          <td className="py-1.5 px-2.5 border border-slate-300 font-mono font-semibold text-right">
                            {formatINR(it.amount)}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="grid grid-cols-12 gap-4 items-start">
                <div className="col-span-7 space-y-2">
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Amount in Words</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{previewBill.amountInWords}</div>
                  </div>
                  {company?.bankName && (
                    <div className="text-[11px] text-slate-600">
                      <strong>Bank Details:</strong> {company.bankName} · A/c {company.bankAccountNo} · IFSC{' '}
                      {company.bankIfsc}
                    </div>
                  )}
                  {previewBill.remarks && (
                    <div className="text-[11px] text-slate-600">
                      <strong>Remarks:</strong> {previewBill.remarks}
                    </div>
                  )}
                </div>
                <div className="col-span-5 border border-slate-300 rounded p-3 space-y-1">
                  <div className="flex justify-between">
                    <span>Taxable Value:</span>
                    <span className="font-mono font-semibold">{formatINR(previewBill.taxableValue)}</span>
                  </div>
                  {previewBill.cgstAmount > 0 && (
                    <div className="flex justify-between">
                      <span>CGST ({(previewBill.gstPercent / 2).toFixed(2)}%):</span>
                      <span className="font-mono">{formatINR(previewBill.cgstAmount)}</span>
                    </div>
                  )}
                  {previewBill.sgstAmount > 0 && (
                    <div className="flex justify-between">
                      <span>SGST ({(previewBill.gstPercent / 2).toFixed(2)}%):</span>
                      <span className="font-mono">{formatINR(previewBill.sgstAmount)}</span>
                    </div>
                  )}
                  {previewBill.igstAmount > 0 && (
                    <div className="flex justify-between">
                      <span>IGST ({previewBill.gstPercent.toFixed(2)}%):</span>
                      <span className="font-mono">{formatINR(previewBill.igstAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Round-off:</span>
                    <span className="font-mono">{previewBill.roundOff.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-sm border-t border-slate-300 pt-1.5">
                    <span>Final Bill Amount:</span>
                    <span className="font-mono">{formatINR(previewBill.finalBillAmount)}</span>
                  </div>
                </div>
              </div>

              <div className="pt-8 text-right text-[11px] font-semibold text-slate-700">
                For {company?.name || 'Company'}
                <div className="mt-8 border-t border-slate-400 inline-block px-6 pt-1">Authorized Signatory</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
