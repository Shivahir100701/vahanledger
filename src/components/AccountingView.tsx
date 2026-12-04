import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  FileText,
  Landmark,
  Pencil,
  Plus,
  Printer,
  ReceiptIndianRupee,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatINRDecimals } from '../lib/api';
import { SearchableSelect } from './SearchableSelect';
import {
  AiOcrButton,
  AiOcrScannerModal,
  OcrExtractedRecord,
  OcrSourceFilePayload,
} from './AiOcrScannerModal';

type AcctTab =
  | 'purchase'
  | 'vouchers'
  | 'daybook'
  | 'ledger'
  | 'trial'
  | 'pnl'
  | 'balance'
  | 'taxation'
  | 'brs';

interface AccountRow {
  id: number;
  code: string;
  accountName: string;
  accountGroup: string;
  subType: string;
  openingBalance: number;
  openingSide: string;
  isSystem: boolean;
}

interface VoucherRow {
  id: number;
  voucherNumber: string;
  voucherType: string;
  voucherDate: string;
  supplierId: number | null;
  customerId: number | null;
  referenceNo: string | null;
  chequeNo: string | null;
  narration: string;
  totalDebit: number;
  totalCredit: number;
  bankReconciled: boolean;
  bankClearDate: string | null;
}

interface VoucherLineRow {
  id: number;
  voucherId: number;
  accountId: number;
  debit: number;
  credit: number;
  lineNote: string | null;
}

interface PurchaseBillRow {
  id: number;
  billNumber: string;
  vendorBillNo: string;
  billDate: string;
  dueDate: string;
  supplierId: number;
  vehicleId: number | null;
  expenseAccountId: number;
  voucherId: number | null;
  gstMode: string;
  subtotal: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  otherCharges: number;
  totalAmount: number;
  tdsRate: number;
  tdsAmount: number;
  netPayable: number;
  paidAmount: number;
  paymentStatus: string;
  attachmentDocId: number | null;
  remarks: string | null;
}

interface PurchaseBillItemRow {
  id: number;
  purchaseBillId: number;
  itemDescription: string;
  hsnCode: string | null;
  quantity: number;
  unit: string;
  rate: number;
  taxableAmount: number;
  gstRate: number;
  gstAmount: number;
  lineTotal: number;
}

interface PurchaseBillPaymentRow {
  id: number;
  purchaseBillId: number;
  voucherId: number;
  allocatedAmount: number;
  paymentDate: string;
}

interface SupplierMini {
  id: number;
  supplierName: string;
  supplierType: string;
  gstin: string | null;
  mobile: string;
}

interface VehicleMini {
  id: number;
  registrationNumber: string;
  vehicleType: string;
  ownershipType: string;
}

interface AccountingWorkspace {
  accounts: AccountRow[];
  vouchers: VoucherRow[];
  voucherLines: VoucherLineRow[];
  purchaseBills: PurchaseBillRow[];
  purchaseBillItems: PurchaseBillItemRow[];
  purchaseBillPayments: PurchaseBillPaymentRow[];
  suppliers: SupplierMini[];
  vehicles: VehicleMini[];
  taxSummary: {
    outputCgst: number;
    outputSgst: number;
    outputIgst: number;
    outputTotal: number;
    inputCgst: number;
    inputSgst: number;
    inputIgst: number;
    tdsPayable: number;
  };
  statements: {
    trialBalance: Array<{
      id: number;
      code: string;
      accountName: string;
      accountGroup: string;
      subType: string;
      closingDebit: number;
      closingCredit: number;
      netSigned: number;
    }>;
    trialBalanceTotals: { debit: number; credit: number };
    profitAndLoss: {
      incomes: Array<{ id: number; code: string; accountName: string; amount: number }>;
      expenses: Array<{ id: number; code: string; accountName: string; amount: number }>;
      totalIncome: number;
      totalExpense: number;
      netProfit: number;
    };
    balanceSheet: {
      assets: Array<{ id: number; code: string; accountName: string; amount: number }>;
      liabilities: Array<{ id: number; code: string; accountName: string; amount: number }>;
      equity: Array<{ id: number; code: string; accountName: string; amount: number }>;
      currentPeriodProfit: number;
      totalAssets: number;
      totalLiabilitiesAndEquity: number;
    };
  };
}

interface DraftPurchaseItem {
  itemDescription: string;
  hsnCode: string;
  quantity: string;
  unit: string;
  rate: string;
  gstRate: string;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function formatDateIN(dateStr: string | null | undefined) {
  if (!dateStr) return '-';
  const parts = dateStr.slice(0, 10).split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function AccountingView() {
  const { erp, hasPermission } = useAuth();
  const canWrite = hasPermission('finance.write');

  const [ws, setWs] = useState<AccountingWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<AcctTab>('purchase');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Double-entry voucher entry (supports Create & Edit)
  const [editingVoucherId, setEditingVoucherId] = useState<number | null>(null);
  const [vType, setVType] = useState<'Payment' | 'Receipt' | 'Journal' | 'Contra'>('Payment');
  const [vDate, setVDate] = useState(todayIso());
  const [vRef, setVRef] = useState('');
  const [vChequeNo, setVChequeNo] = useState('');
  const [vNarration, setVNarration] = useState('');
  const [drAccountId, setDrAccountId] = useState('');
  const [crAccountId, setCrAccountId] = useState('');
  const [vAmount, setVAmount] = useState('');
  const [paymentSupplierId, setPaymentSupplierId] = useState('');
  const [billAllocMap, setBillAllocMap] = useState<
    Record<number, { selected: boolean; amount: string }>
  >({});

  // Purchase Bill entry (supports Create, Edit, and Multi-File AI OCR)
  const [showPurchaseForm, setShowPurchaseForm] = useState(true);
  const [editingPbId, setEditingPbId] = useState<number | null>(null);
  const [pbOcrOpen, setPbOcrOpen] = useState(false);
  const [pbSupplierId, setPbSupplierId] = useState('');
  const [pbVendorBillNo, setPbVendorBillNo] = useState('');
  const [pbBillDate, setPbBillDate] = useState(todayIso());
  const [pbDueDate, setPbDueDate] = useState(todayIso());
  const [pbVehicleId, setPbVehicleId] = useState('');
  const [pbExpenseAcctId, setPbExpenseAcctId] = useState('');
  const [pbGstMode, setPbGstMode] = useState<'CGST_SGST' | 'IGST' | 'Exempt'>('CGST_SGST');
  const [pbTdsRate, setPbTdsRate] = useState('0');
  const [pbOtherCharges, setPbOtherCharges] = useState('0');
  const [pbAttachDocId, setPbAttachDocId] = useState<number | null>(null);
  const [pbAttachFileName, setPbAttachFileName] = useState('');
  const [pbRemarks, setPbRemarks] = useState('');
  const [pbItems, setPbItems] = useState<DraftPurchaseItem[]>([
    {
      itemDescription: 'Radial Tubeless Tyres / Spares',
      hsnCode: '4011',
      quantity: '1',
      unit: 'Nos',
      rate: '12500',
      gstRate: '18',
    },
  ]);
  const [pbSearch, setPbSearch] = useState('');
  const [pbStatusFilter, setPbStatusFilter] = useState<'All' | 'Pending' | 'Partial' | 'Paid'>('All');

  // Add / Edit Ledger Account Modal
  const [showNewAccountModal, setShowNewAccountModal] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [editingAccountIsSystem, setEditingAccountIsSystem] = useState(false);
  const [newAcct, setNewAcct] = useState({
    code: '',
    accountName: '',
    accountGroup: 'Expense',
    subType: 'DirectExpense',
    openingBalance: '0',
    openingSide: 'Dr',
  });

  // Ledger, Daybook & BRS filters
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [daybookSearch, setDaybookSearch] = useState('');
  const [daybookTypeFilter, setDaybookTypeFilter] = useState('All');
  const [brsAccountId, setBrsAccountId] = useState('');
  const [brsStatusFilter, setBrsStatusFilter] = useState<'All' | 'Unreconciled' | 'Reconciled'>('All');

  // Clickable Modals & Secure Document Preview
  const [selectedPurchaseBill, setSelectedPurchaseBill] = useState<PurchaseBillRow | null>(null);
  const [selectedVoucher, setSelectedVoucher] = useState<VoucherRow | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ fileName: string; mimeType: string; dataUrl: string } | null>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      setLoading(true);
      const data = await apiRequest<AccountingWorkspace>('/api/accounting/workspace');
      setWs(data);
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Unable to load accounting workspace.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) {
      void loadWorkspace();
    }
  }, [erp?.activeCompany.id, loadWorkspace]);

  const accounts = ws?.accounts || [];
  const vouchers = ws?.vouchers || [];
  const voucherLines = ws?.voucherLines || [];
  const purchaseBills = ws?.purchaseBills || [];
  const purchaseBillItems = ws?.purchaseBillItems || [];
  const purchaseBillPayments = ws?.purchaseBillPayments || [];
  const suppliers = ws?.suppliers || [];
  const vehicles = ws?.vehicles || [];

  const vendorPayableAccount = useMemo(
    () => accounts.find((a) => a.code === '2002') || accounts.find((a) => a.code === '2001'),
    [accounts]
  );
  const defaultBankAccount = useMemo(
    () => accounts.find((a) => a.subType === 'Bank') || accounts.find((a) => a.subType === 'Cash'),
    [accounts]
  );
  const defaultPurchaseExpAccount = useMemo(
    () =>
      accounts.find((a) => a.code === '5007') ||
      accounts.find((a) => a.code === '5003') ||
      accounts.find((a) => a.accountGroup === 'Expense'),
    [accounts]
  );

  const accountOptions = useMemo(
    () =>
      accounts.map((a) => ({
        value: String(a.id),
        label: `${a.code} — ${a.accountName}`,
        subLabel: `${a.accountGroup} · ${a.subType}`,
      })),
    [accounts]
  );

  const expenseAccountOptions = useMemo(
    () =>
      accounts
        .filter((a) => a.accountGroup === 'Expense' || a.accountGroup === 'Asset')
        .map((a) => ({
          value: String(a.id),
          label: `${a.code} — ${a.accountName}`,
          subLabel: `${a.accountGroup} · ${a.subType}`,
        })),
    [accounts]
  );

  const supplierOptions = useMemo(
    () =>
      suppliers.map((s) => ({
        value: String(s.id),
        label: s.supplierName,
        subLabel: `${s.supplierType.replace(/_/g, ' ')} · ${s.gstin || s.mobile}`,
      })),
    [suppliers]
  );

  const vehicleOptions = useMemo(
    () =>
      vehicles.map((v) => ({
        value: String(v.id),
        label: v.registrationNumber,
        subLabel: `${v.ownershipType} · ${v.vehicleType}`,
      })),
    [vehicles]
  );

  const pendingPurchaseBillsForVoucher = useMemo(() => {
    return purchaseBills
      .filter((pb) => {
        const due = Math.round((pb.netPayable - pb.paidAmount) * 100) / 100;
        if (due <= 0.5) return false;
        if (paymentSupplierId && String(pb.supplierId) !== paymentSupplierId) return false;
        return true;
      })
      .sort((a, b) => (a.billDate > b.billDate ? 1 : -1));
  }, [purchaseBills, paymentSupplierId]);

  const accountLedgerRows = useMemo(() => {
    const accId = Number(selectedAccountId) || accounts[0]?.id;
    const acc = accounts.find((a) => a.id === accId);
    if (!acc) return { acc: null, rows: [] };

    let running = acc.openingSide === 'Dr' ? acc.openingBalance : -acc.openingBalance;
    const voucherById = new Map(vouchers.map((v) => [v.id, v]));
    const matchedLines = voucherLines
      .filter((vl) => vl.accountId === accId)
      .map((vl) => ({ vl, v: voucherById.get(vl.voucherId) }))
      .filter((x): x is { vl: VoucherLineRow; v: VoucherRow } => Boolean(x.v))
      .sort((a, b) => (a.v.voucherDate > b.v.voucherDate ? 1 : a.v.voucherDate < b.v.voucherDate ? -1 : a.v.id - b.v.id));

    const rows = matchedLines.map(({ vl, v }) => {
      running = Math.round((running + vl.debit - vl.credit) * 100) / 100;
      return {
        id: vl.id,
        voucher: v,
        date: v.voucherDate,
        voucherNumber: v.voucherNumber,
        narration: vl.lineNote || v.narration,
        debit: vl.debit,
        credit: vl.credit,
        running,
      };
    });
    return { acc, rows };
  }, [selectedAccountId, accounts, voucherLines, vouchers]);

  const pbCalc = useMemo(() => {
    let subtotal = 0;
    let totalGst = 0;
    const lines = pbItems.map((it) => {
      const qty = Math.max(0.001, Number(it.quantity) || 0);
      const rate = Math.max(0, Number(it.rate) || 0);
      const taxable = Math.round(qty * rate * 100) / 100;
      const gstRate = pbGstMode === 'Exempt' ? 0 : Number(it.gstRate) || 0;
      const gstAmt = Math.round(((taxable * gstRate) / 100) * 100) / 100;
      subtotal += taxable;
      totalGst += gstAmt;
      return { taxable, gstAmt, total: taxable + gstAmt };
    });
    const other = Number(pbOtherCharges) || 0;
    const cgst = pbGstMode === 'CGST_SGST' ? Math.round((totalGst / 2) * 100) / 100 : 0;
    const sgst = pbGstMode === 'CGST_SGST' ? Math.round((totalGst - cgst) * 100) / 100 : 0;
    const igst = pbGstMode === 'IGST' ? totalGst : 0;
    const totalAmount = Math.round((subtotal + cgst + sgst + igst + other) * 100) / 100;
    const tdsRate = Number(pbTdsRate) || 0;
    const tdsAmount = Math.round((((subtotal + other) * tdsRate) / 100) * 100) / 100;
    const netPayable = Math.round((totalAmount - tdsAmount) * 100) / 100;
    return { lines, subtotal, cgst, sgst, igst, totalGst, totalAmount, tdsAmount, netPayable };
  }, [pbItems, pbGstMode, pbOtherCharges, pbTdsRate]);

  const syncAllocationSummary = (
    nextMap: Record<number, { selected: boolean; amount: string }>,
    supplierIdOverride?: string
  ) => {
    setBillAllocMap(nextMap);
    const chosen = Object.entries(nextMap)
      .filter(([, cfg]) => cfg.selected && Number(cfg.amount) > 0)
      .map(([billId, cfg]) => ({
        bill: purchaseBills.find((b) => b.id === Number(billId)),
        amt: Number(cfg.amount) || 0,
      }))
      .filter((x): x is { bill: PurchaseBillRow; amt: number } => Boolean(x.bill));

    if (chosen.length > 0) {
      const total = Math.round(chosen.reduce((s, x) => s + x.amt, 0) * 100) / 100;
      setVAmount(String(total));
      if (!drAccountId && vendorPayableAccount) setDrAccountId(String(vendorPayableAccount.id));
      if (!crAccountId && defaultBankAccount) setCrAccountId(String(defaultBankAccount.id));
      const billNums = chosen.map((x) => x.bill.billNumber).join(', ');
      setVRef(billNums);
      const supId = Number(supplierIdOverride || paymentSupplierId || chosen[0].bill.supplierId);
      const supName = suppliers.find((s) => s.id === supId)?.supplierName || 'Supplier';
      setVNarration(`Payment to ${supName} against Purchase Bill(s): ${billNums}`);
    }
  };

  const jumpToPayPurchaseBill = (pb: PurchaseBillRow) => {
    const due = Math.max(0, Math.round((pb.netPayable - pb.paidAmount) * 100) / 100);
    setSelectedPurchaseBill(null);
    setTab('vouchers');
    setVType('Payment');
    setPaymentSupplierId(String(pb.supplierId));
    if (vendorPayableAccount) setDrAccountId(String(vendorPayableAccount.id));
    if (defaultBankAccount) setCrAccountId(String(defaultBankAccount.id));
    syncAllocationSummary({ [pb.id]: { selected: true, amount: String(due) } }, String(pb.supplierId));
  };

  const handleSelectPurchaseVendor = (supplierId: string) => {
    setPbSupplierId(supplierId);
    const sup = suppliers.find((s) => String(s.id) === supplierId);
    const compState = (erp?.activeCompany.gstin || '').slice(0, 2);
    const supState = (sup?.gstin || '').slice(0, 2);
    if (compState && supState) {
      setPbGstMode(compState === supState ? 'CGST_SGST' : 'IGST');
    }
  };

  const handleUploadBillScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected file'));
        reader.readAsDataURL(file);
      });
      const uploaded = await apiRequest<{ id: number; fileName: string }>('/api/accounting/documents', {
        method: 'POST',
        body: {
          entityType: 'PurchaseBill',
          entityId: 'draft',
          docCategory: 'VendorInvoice',
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          dataBase64,
        },
      });
      setPbAttachDocId(uploaded.id);
      setPbAttachFileName(uploaded.fileName);
      setFeedback({ type: 'ok', msg: `Attached bill scan "${uploaded.fileName}".` });
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Bill scan upload failed.' });
    }
    e.target.value = '';
  };

  const handleViewDocument = async (docId: number) => {
    try {
      const doc = await apiRequest<{ fileName: string; mimeType: string; dataUrl: string }>(
        `/api/accounting/documents/${docId}`
      );
      setPreviewDoc(doc);
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Unable to load attachment.' });
    }
  };

  const startEditPurchaseBill = (pb: PurchaseBillRow) => {
    setSelectedPurchaseBill(null);
    setTab('purchase');
    setShowPurchaseForm(true);
    setEditingPbId(pb.id);
    setPbSupplierId(String(pb.supplierId));
    setPbVendorBillNo(pb.vendorBillNo);
    setPbBillDate(pb.billDate);
    setPbDueDate(pb.dueDate);
    setPbVehicleId(pb.vehicleId ? String(pb.vehicleId) : '');
    setPbExpenseAcctId(String(pb.expenseAccountId));
    setPbGstMode(pb.gstMode as 'CGST_SGST' | 'IGST' | 'Exempt');
    setPbTdsRate(String(pb.tdsRate));
    setPbOtherCharges(String(pb.otherCharges));
    setPbAttachDocId(pb.attachmentDocId);
    setPbAttachFileName(pb.attachmentDocId ? `Attached Doc #${pb.attachmentDocId}` : '');
    setPbRemarks(pb.remarks || '');
    const items = purchaseBillItems
      .filter((it) => it.purchaseBillId === pb.id)
      .map((it) => ({
        itemDescription: it.itemDescription,
        hsnCode: it.hsnCode || '',
        quantity: String(it.quantity),
        unit: it.unit,
        rate: String(it.rate),
        gstRate: String(it.gstRate),
      }));
    setPbItems(
      items.length > 0
        ? items
        : [{ itemDescription: 'Item', hsnCode: '', quantity: '1', unit: 'Nos', rate: '0', gstRate: '18' }]
    );
    setFeedback({ type: 'ok', msg: `Editing Purchase Bill ${pb.billNumber}. Save to update ledger & GST ITC.` });
  };

  const resetPurchaseBillForm = () => {
    setEditingPbId(null);
    setPbVendorBillNo('');
    setPbRemarks('');
    setPbAttachDocId(null);
    setPbAttachFileName('');
    setPbOtherCharges('0');
    setPbTdsRate('0');
  };

  const handleApplyPurchaseBillOcr = async (
    record: OcrExtractedRecord,
    sourceFile?: OcrSourceFilePayload
  ) => {
    const f = record.fields || {};
    const m = record.matchedMasters || {};
    setShowPurchaseForm(true);
    if (m.supplier?.id) handleSelectPurchaseVendor(String(m.supplier.id));
    if (m.vehicle?.id) setPbVehicleId(String(m.vehicle.id));
    if (m.expenseAccount?.id) setPbExpenseAcctId(String(m.expenseAccount.id));
    if (f.vendorBillNo) setPbVendorBillNo(String(f.vendorBillNo).toUpperCase());
    if (f.billDate) setPbBillDate(String(f.billDate));
    if (f.dueDate) setPbDueDate(String(f.dueDate));
    if (f.gstMode && ['CGST_SGST', 'IGST', 'Exempt'].includes(String(f.gstMode))) {
      setPbGstMode(f.gstMode as 'CGST_SGST' | 'IGST' | 'Exempt');
    }
    if (f.tdsRate !== undefined && f.tdsRate !== '') setPbTdsRate(String(f.tdsRate));
    if (f.otherCharges !== undefined && f.otherCharges !== '') setPbOtherCharges(String(f.otherCharges));
    if (f.remarks) setPbRemarks(String(f.remarks));

    if (Array.isArray(f.items) && f.items.length > 0) {
      setPbItems(
        f.items.map((it: any) => ({
          itemDescription: String(it.itemDescription || 'Vendor Item'),
          hsnCode: String(it.hsnCode || ''),
          quantity: String(it.quantity ?? 1),
          unit: String(it.unit || 'Nos'),
          rate: String(it.rate ?? 0),
          gstRate: String(it.gstRate ?? 18),
        }))
      );
    }

    // Auto-attach scanned document if within 2 MB upload limit
    if (sourceFile) {
      try {
        const clean = sourceFile.dataBase64.includes(',') ? sourceFile.dataBase64.split(',')[1] : sourceFile.dataBase64;
        const sizeBytes = Math.floor((clean.length * 3) / 4);
        if (sizeBytes <= 2 * 1024 * 1024) {
          const uploaded = await apiRequest<{ id: number; fileName: string }>('/api/accounting/documents', {
            method: 'POST',
            body: {
              entityType: 'PurchaseBill',
              entityId: 'draft',
              docCategory: 'VendorInvoice',
              fileName: sourceFile.fileName,
              mimeType: sourceFile.mimeType || 'image/jpeg',
              dataBase64: sourceFile.dataBase64,
            },
          });
          setPbAttachDocId(uploaded.id);
          setPbAttachFileName(uploaded.fileName);
        }
      } catch {
        // Non-blocking attachment upload
      }
    }

    const matchedLabels = Object.entries(m).map(([k, val]) => `${k}: ${val.label}`);
    setFeedback({
      type: 'ok',
      msg:
        matchedLabels.length > 0
          ? `AI OCR applied "${record.sourceFileName}" · Matched ${matchedLabels.join(' | ')}. Review & save bill.`
          : `AI OCR extracted "${record.sourceFileName}". Select supplier if needed and save bill.`,
    });
  };

  const handleSavePurchaseBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!pbSupplierId || pbItems.length === 0) {
      setFeedback({ type: 'err', msg: 'Select a supplier and enter at least one purchase line item.' });
      return;
    }
    const expId = Number(pbExpenseAcctId || defaultPurchaseExpAccount?.id);
    if (!expId) {
      setFeedback({ type: 'err', msg: 'Select an expense ledger account.' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        vendorBillNo: pbVendorBillNo,
        billDate: pbBillDate,
        dueDate: pbDueDate,
        supplierId: Number(pbSupplierId),
        vehicleId: pbVehicleId ? Number(pbVehicleId) : null,
        expenseAccountId: expId,
        gstMode: pbGstMode,
        tdsRate: Number(pbTdsRate) || 0,
        otherCharges: Number(pbOtherCharges) || 0,
        attachmentDocId: pbAttachDocId,
        remarks: pbRemarks,
        items: pbItems.map((it) => ({
          itemDescription: it.itemDescription,
          hsnCode: it.hsnCode,
          quantity: Number(it.quantity) || 1,
          unit: it.unit,
          rate: Number(it.rate) || 0,
          gstRate: Number(it.gstRate) || 0,
        })),
      };
      const res = await apiRequest<{ id: number; billNumber: string; netPayable: number }>(
        editingPbId ? `/api/accounting/purchase-bills/${editingPbId}` : '/api/accounting/purchase-bills',
        {
          method: editingPbId ? 'PUT' : 'POST',
          body: payload,
        }
      );
      const wasEdit = Boolean(editingPbId);
      resetPurchaseBillForm();
      setFeedback({
        type: 'ok',
        msg: wasEdit
          ? `Purchase Bill ${res.billNumber} updated (${formatINRDecimals(res.netPayable)}) and double-entry voucher recalculated.`
          : `Purchase Bill ${res.billNumber} posted (${formatINRDecimals(res.netPayable)}) with Input GST ITC & Vendor Payable ledger entries.`,
      });
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Unable to save purchase bill.' });
    } finally {
      setSaving(false);
    }
  };

  const startEditVoucher = (v: VoucherRow) => {
    if (v.voucherType === 'Purchase') {
      const pb = purchaseBills.find((b) => b.voucherId === v.id);
      if (pb) {
        startEditPurchaseBill(pb);
        return;
      }
      setFeedback({ type: 'err', msg: 'Edit the linked Purchase Bill to update a Purchase voucher.' });
      return;
    }
    if (v.bankReconciled) {
      setFeedback({ type: 'err', msg: 'Unreconcile this voucher in Bank Reconciliation before editing.' });
      return;
    }
    const lines = voucherLines.filter((l) => l.voucherId === v.id);
    const drLine = lines.find((l) => l.debit > 0);
    const crLine = lines.find((l) => l.credit > 0);
    setSelectedVoucher(null);
    setTab('vouchers');
    setEditingVoucherId(v.id);
    setVType(
      (['Payment', 'Receipt', 'Journal', 'Contra'].includes(v.voucherType)
        ? v.voucherType
        : 'Journal') as 'Payment' | 'Receipt' | 'Journal' | 'Contra'
    );
    setVDate(v.voucherDate);
    setVRef(v.referenceNo || '');
    setVChequeNo(v.chequeNo || '');
    setVNarration(v.narration);
    setDrAccountId(drLine ? String(drLine.accountId) : '');
    setCrAccountId(crLine ? String(crLine.accountId) : '');
    setVAmount(String(v.totalDebit));
    setPaymentSupplierId(v.supplierId ? String(v.supplierId) : '');
    setBillAllocMap({});
    setFeedback({ type: 'ok', msg: `Editing Voucher ${v.voucherNumber}. Update Debit/Credit details and save.` });
  };

  const handlePostVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const amt = Number(vAmount) || 0;
    if (!drAccountId || !crAccountId || drAccountId === crAccountId || amt <= 0) {
      setFeedback({ type: 'err', msg: 'Select distinct Debit & Credit accounts and enter a positive amount.' });
      return;
    }

    const allocations =
      vType === 'Payment' && !editingVoucherId
        ? Object.entries(billAllocMap)
            .filter(([, cfg]) => cfg.selected && Number(cfg.amount) > 0)
            .map(([purchaseBillId, cfg]) => ({
              purchaseBillId: Number(purchaseBillId),
              amount: Number(cfg.amount) || 0,
            }))
        : [];

    if (allocations.length > 0) {
      const allocSum = Math.round(allocations.reduce((s, a) => s + a.amount, 0) * 100) / 100;
      if (allocSum > amt + 0.5) {
        setFeedback({
          type: 'err',
          msg: `Allocated bill sum (${formatINRDecimals(allocSum)}) cannot exceed voucher amount (${formatINRDecimals(amt)}).`,
        });
        return;
      }
    }

    setSaving(true);
    try {
      await apiRequest(
        editingVoucherId ? `/api/accounting/vouchers/${editingVoucherId}` : '/api/accounting/vouchers',
        {
          method: editingVoucherId ? 'PUT' : 'POST',
          body: {
            voucherType: vType,
            voucherDate: vDate,
            supplierId: paymentSupplierId ? Number(paymentSupplierId) : null,
            referenceNo: vRef,
            chequeNo: vChequeNo,
            narration: vNarration,
            lines: [
              { accountId: Number(drAccountId), debit: amt, credit: 0, lineNote: vNarration },
              { accountId: Number(crAccountId), debit: 0, credit: amt, lineNote: vNarration },
            ],
            purchaseBillAllocations: allocations,
          },
        }
      );
      const wasEdit = Boolean(editingVoucherId);
      setEditingVoucherId(null);
      setVAmount('');
      setVRef('');
      setVChequeNo('');
      setVNarration('');
      setBillAllocMap({});
      setFeedback({
        type: 'ok',
        msg: wasEdit
          ? `${vType} voucher updated with balanced Debit = Credit.`
          : allocations.length > 0
          ? `${vType} voucher posted & settled against ${allocations.length} purchase bill(s).`
          : `${vType} voucher posted with balanced Debit = Credit.`,
      });
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Voucher posting failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleReconcile = async (v: VoucherRow) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/accounting/vouchers/${v.id}/reconcile`, {
        method: 'PATCH',
        body: {
          reconciled: !v.bankReconciled,
          bankClearDate: todayIso(),
          chequeNo: v.chequeNo || '',
        },
      });
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Unable to update reconciliation status.' });
    }
  };

  const openEditAccountModal = (acc: AccountRow) => {
    setEditingAccountId(acc.id);
    setEditingAccountIsSystem(acc.isSystem);
    setNewAcct({
      code: acc.code,
      accountName: acc.accountName,
      accountGroup: acc.accountGroup,
      subType: acc.subType,
      openingBalance: String(acc.openingBalance),
      openingSide: acc.openingSide,
    });
    setShowNewAccountModal(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      setSaving(true);
      await apiRequest(
        editingAccountId ? `/api/accounting/accounts/${editingAccountId}` : '/api/accounting/accounts',
        {
          method: editingAccountId ? 'PUT' : 'POST',
          body: {
            ...newAcct,
            openingBalance: Number(newAcct.openingBalance) || 0,
          },
        }
      );
      setShowNewAccountModal(false);
      setEditingAccountId(null);
      setEditingAccountIsSystem(false);
      setNewAcct({
        code: '',
        accountName: '',
        accountGroup: 'Expense',
        subType: 'DirectExpense',
        openingBalance: '0',
        openingSide: 'Dr',
      });
      setFeedback({
        type: 'ok',
        msg: editingAccountId ? 'Ledger account updated.' : 'New ledger account added to Chart of Accounts.',
      });
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Unable to save ledger account.' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTallyXml = () => {
    if (!ws || !erp) return;
    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const acctById = new Map(accounts.map((a) => [a.id, a]));
    const voucherXml = vouchers
      .slice(0, 200)
      .map((v) => {
        const lines = voucherLines.filter((vl) => vl.voucherId === v.id);
        const entriesXml = lines
          .map((l) => {
            const acc = acctById.get(l.accountId);
            const isDeemedPos = l.debit > 0 ? 'Yes' : 'No';
            const amt = l.debit > 0 ? -l.debit : l.credit;
            return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(acc?.accountName || 'Suspense')}</LEDGERNAME><ISDEEMEDPOSITIVE>${isDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${amt.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
          })
          .join('');
        return `<TALLYMESSAGE><VOUCHER VCHTYPE="${esc(v.voucherType)}" ACTION="Create"><DATE>${v.voucherDate.replace(/-/g, '')}</DATE><VOUCHERNUMBER>${esc(v.voucherNumber)}</VOUCHERNUMBER><NARRATION>${esc(v.narration)}</NARRATION>${entriesXml}</VOUCHER></TALLYMESSAGE>`;
      })
      .join('\n');

    const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${voucherXml}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tally_vouchers_${erp.activeCompany.code}_${todayIso()}.xml`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'ok', msg: `Exported ${Math.min(200, vouchers.length)} vouchers to TallyPrime XML.` });
  };

  const filteredPurchaseBills = purchaseBills.filter((pb) => {
    if (pbStatusFilter !== 'All' && pb.paymentStatus !== pbStatusFilter) return false;
    if (!pbSearch.trim()) return true;
    const supName = suppliers.find((s) => s.id === pb.supplierId)?.supplierName || '';
    return `${pb.billNumber} ${pb.vendorBillNo} ${supName} ${pb.remarks || ''}`
      .toLowerCase()
      .includes(pbSearch.trim().toLowerCase());
  });

  const filteredDaybook = vouchers.filter((v) => {
    if (daybookTypeFilter !== 'All' && v.voucherType !== daybookTypeFilter) return false;
    if (!daybookSearch.trim()) return true;
    return `${v.voucherNumber} ${v.narration} ${v.referenceNo || ''} ${v.chequeNo || ''}`
      .toLowerCase()
      .includes(daybookSearch.trim().toLowerCase());
  });

  const bankAndCashIds = new Set(
    accounts.filter((a) => a.subType === 'Bank' || a.subType === 'Cash').map((a) => a.id)
  );
  const activeBrsAcctId = Number(brsAccountId) || defaultBankAccount?.id || 0;
  const brsVouchers = vouchers
    .filter((v) => {
      const lines = voucherLines.filter((vl) => vl.voucherId === v.id);
      const touchesAcct = activeBrsAcctId
        ? lines.some((vl) => vl.accountId === activeBrsAcctId)
        : lines.some((vl) => bankAndCashIds.has(vl.accountId));
      if (!touchesAcct) return false;
      if (brsStatusFilter === 'Reconciled' && !v.bankReconciled) return false;
      if (brsStatusFilter === 'Unreconciled' && v.bankReconciled) return false;
      return true;
    })
    .slice(0, 200);

  if (loading && !ws) {
    return (
      <div className="py-12 text-center text-xs text-slate-500">
        Loading double-entry accounting workspace...
      </div>
    );
  }

  if (!ws) return null;

  const { statements, taxSummary } = ws;

  return (
    <div className="space-y-5">
      {/* Header & Global Accounting Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Accounting, Purchases &amp; Financial Statements
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Double-entry general ledger, vendor purchase bills with GST Input ITC &amp; TDS, bill settlement vouchers, BRS, and TallyPrime XML export
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setEditingAccountId(null);
                setEditingAccountIsSystem(false);
                setNewAcct({
                  code: '',
                  accountName: '',
                  accountGroup: 'Expense',
                  subType: 'DirectExpense',
                  openingBalance: '0',
                  openingSide: 'Dr',
                });
                setShowNewAccountModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-blue-700" />
              <span>Add Ledger</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportTallyXml}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-blue-700" />
            <span>Export to Tally XML</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {[
          { id: 'purchase', label: `Purchase Bills (${purchaseBills.length})` },
          { id: 'vouchers', label: 'Payment / Receipt / JV / Contra' },
          { id: 'daybook', label: 'Day Book' },
          { id: 'ledger', label: 'Ledgers' },
          { id: 'trial', label: 'Trial Balance' },
          { id: 'pnl', label: 'Profit & Loss' },
          { id: 'balance', label: 'Balance Sheet' },
          { id: 'taxation', label: 'Taxation (GST & TDS)' },
          { id: 'brs', label: 'Bank Reconciliation' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as AcctTab)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ================= TAB 1: PURCHASE BILLS ENTRY & REGISTER ================= */}
      {tab === 'purchase' && (
        <div className="space-y-5">
          {canWrite && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                <div className="flex items-center gap-2">
                  <ReceiptIndianRupee className="w-4 h-4 text-blue-700" />
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    {editingPbId
                      ? 'Edit Vendor Purchase Bill (Recalculates GST ITC & Voucher)'
                      : 'Vendor Purchase Bill Entry (Input GST ITC & AI OCR Scan)'}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <AiOcrButton
                    compact
                    label="AI OCR Scan Vendor Bill(s)"
                    onClick={() => setPbOcrOpen(true)}
                  />
                  {editingPbId && (
                    <button
                      type="button"
                      onClick={resetPurchaseBillForm}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPurchaseForm((v) => !v)}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    {showPurchaseForm ? 'Collapse' : '+ New Purchase Bill'}
                  </button>
                </div>
              </div>

              {showPurchaseForm && (
                <form onSubmit={handleSavePurchaseBill} className="p-5 space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">Supplier / Vendor Party *</label>
                      <SearchableSelect
                        compact
                        required
                        options={supplierOptions}
                        value={pbSupplierId}
                        onChange={handleSelectPurchaseVendor}
                        placeholder="Select Supplier / Spare Vendor / Fuel Pump..."
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Vendor Invoice No *</label>
                      <input
                        type="text"
                        required
                        value={pbVendorBillNo}
                        onChange={(e) => setPbVendorBillNo(e.target.value)}
                        placeholder="INV-SUP-2041"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono uppercase"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Expense Ledger</label>
                      <SearchableSelect
                        compact
                        options={expenseAccountOptions}
                        value={pbExpenseAcctId || (defaultPurchaseExpAccount ? String(defaultPurchaseExpAccount.id) : '')}
                        onChange={setPbExpenseAcctId}
                        placeholder="Select Expense Account"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Bill Date</label>
                      <input
                        type="date"
                        value={pbBillDate}
                        onChange={(e) => setPbBillDate(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Due Date</label>
                      <input
                        type="date"
                        value={pbDueDate}
                        onChange={(e) => setPbDueDate(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Vehicle (Optional)</label>
                      <SearchableSelect
                        compact
                        options={vehicleOptions}
                        value={pbVehicleId}
                        onChange={setPbVehicleId}
                        placeholder="Common / Specific Vehicle"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">GST Mode</label>
                        <select
                          value={pbGstMode}
                          onChange={(e) =>
                            setPbGstMode(e.target.value as 'CGST_SGST' | 'IGST' | 'Exempt')
                          }
                          className="w-full px-2 py-1.5 border border-slate-300 rounded-md bg-white"
                        >
                          <option value="CGST_SGST">CGST+SGST</option>
                          <option value="IGST">IGST</option>
                          <option value="Exempt">Exempt</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">TDS %</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={pbTdsRate}
                          onChange={(e) => setPbTdsRate(e.target.value)}
                          className="w-full px-2 py-1.5 border border-slate-300 rounded-md font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Line Items */}
                  <div className="border border-slate-200 rounded-lg overflow-x-auto">
                    <table className="w-full text-xs text-left tabular-nums">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-2.5 font-semibold">Item / Spare / Service Description</th>
                          <th className="py-2 px-2.5 font-semibold w-24">HSN</th>
                          <th className="py-2 px-2.5 font-semibold w-20 text-right">Qty</th>
                          <th className="py-2 px-2.5 font-semibold w-20">Unit</th>
                          <th className="py-2 px-2.5 font-semibold w-28 text-right">Rate (₹)</th>
                          <th className="py-2 px-2.5 font-semibold w-20 text-right">GST %</th>
                          <th className="py-2 px-2.5 font-semibold w-28 text-right">Line Total</th>
                          <th className="py-2 px-2 w-8"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pbItems.map((it, idx) => (
                          <tr key={idx}>
                            <td className="p-1.5">
                              <input
                                type="text"
                                required
                                value={it.itemDescription}
                                onChange={(e) =>
                                  setPbItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, itemDescription: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={it.hsnCode}
                                onChange={(e) =>
                                  setPbItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, hsnCode: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded font-mono"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                value={it.quantity}
                                onChange={(e) =>
                                  setPbItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, quantity: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={it.unit}
                                onChange={(e) =>
                                  setPbItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, unit: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                value={it.rate}
                                onChange={(e) =>
                                  setPbItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, rate: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.5"
                                value={it.gstRate}
                                onChange={(e) =>
                                  setPbItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, gstRate: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                              />
                            </td>
                            <td className="p-1.5 text-right font-mono font-semibold">
                              {formatINRDecimals(pbCalc.lines[idx]?.total || 0)}
                            </td>
                            <td className="p-1.5 text-center">
                              {pbItems.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setPbItems((prev) => prev.filter((_, i) => i !== idx))}
                                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="p-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPbItems((prev) => [
                            ...prev,
                            {
                              itemDescription: '',
                              hsnCode: '8708',
                              quantity: '1',
                              unit: 'Nos',
                              rate: '0',
                              gstRate: '18',
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 bg-white rounded font-semibold hover:bg-slate-100 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Item Line</span>
                      </button>
                      <div className="font-mono text-xs flex flex-wrap gap-4 tabular-nums">
                        <span>
                          Subtotal: <strong>{formatINRDecimals(pbCalc.subtotal)}</strong>
                        </span>
                        <span>
                          Input GST: <strong>{formatINRDecimals(pbCalc.totalGst)}</strong>
                        </span>
                        <span>
                          TDS: <strong>-{formatINRDecimals(pbCalc.tdsAmount)}</strong>
                        </span>
                        <span className="text-blue-700">
                          Net Payable: <strong>{formatINRDecimals(pbCalc.netPayable)}</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 font-semibold whitespace-nowrap">
                        <Camera className="w-3.5 h-3.5 text-blue-700" />
                        <span>{pbAttachDocId ? `Attached: ${pbAttachFileName}` : 'Upload Bill Photo/PDF'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,application/pdf"
                          className="hidden"
                          onChange={(e) => void handleUploadBillScan(e)}
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      value={pbRemarks}
                      onChange={(e) => setPbRemarks(e.target.value)}
                      placeholder="Purchase remarks / challan reference"
                      className="px-3 py-2 border border-slate-300 rounded-lg"
                    />
                    <div className="flex justify-end gap-2">
                      {editingPbId && (
                        <button
                          type="button"
                          onClick={resetPurchaseBillForm}
                          className="px-4 py-2 border border-slate-300 bg-white text-slate-700 font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-5 py-2 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-lg disabled:opacity-60 whitespace-nowrap cursor-pointer"
                      >
                        {saving
                          ? 'Saving...'
                          : editingPbId
                          ? 'Update Purchase Bill & Voucher'
                          : 'Save Purchase Bill & Post Voucher'}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Purchase Bills Register */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">Purchase Bills Register</h3>
                <div className="text-[11px] text-slate-500">
                  Click any Purchase Bill row to inspect line items, attached scan, or make payment
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={pbSearch}
                    onChange={(e) => setPbSearch(e.target.value)}
                    placeholder="Search bill / supplier..."
                    className="pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg w-48"
                  />
                </div>
                {(['All', 'Pending', 'Partial', 'Paid'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPbStatusFilter(st)}
                    className={`px-2.5 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                      pbStatusFilter === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Bill No</th>
                    <th className="py-2.5 px-3 font-semibold">Date</th>
                    <th className="py-2.5 px-3 font-semibold">Supplier / Vendor</th>
                    <th className="py-2.5 px-3 font-semibold">Vendor Inv / Vehicle</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Net Payable</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Paid</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Balance Due</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPurchaseBills.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        No purchase bills recorded yet. Use the form above or AI OCR Scan to book a supplier bill.
                      </td>
                    </tr>
                  ) : (
                    filteredPurchaseBills.map((pb) => {
                      const sup = suppliers.find((s) => s.id === pb.supplierId);
                      const veh = vehicles.find((v) => v.id === pb.vehicleId);
                      const due = Math.max(0, Math.round((pb.netPayable - pb.paidAmount) * 100) / 100);
                      return (
                        <tr
                          key={pb.id}
                          onClick={() => setSelectedPurchaseBill(pb)}
                          className="hover:bg-blue-50/30 cursor-pointer"
                        >
                          <td className="py-2.5 px-3 font-mono font-semibold text-blue-700">
                            {pb.billNumber}
                          </td>
                          <td className="py-2.5 px-3 font-mono">{formatDateIN(pb.billDate)}</td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {sup?.supplierName || `Supplier #${pb.supplierId}`}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600">
                            {pb.vendorBillNo} {veh ? `· ${veh.registrationNumber}` : ''}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            {formatINRDecimals(pb.netPayable)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-emerald-700">
                            {formatINRDecimals(pb.paidAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-red-700">
                            {formatINRDecimals(due)}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800">
                            {pb.paymentStatus}
                          </td>
                          <td
                            className="py-2.5 px-3 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => startEditPurchaseBill(pb)}
                                className="p-1 text-slate-500 hover:text-blue-700 cursor-pointer"
                                title="Edit purchase bill"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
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
        </div>
      )}

      {/* ================= TAB 2: PAYMENT / RECEIPT / JV / CONTRA WITH PURCHASE BILL ALLOCATION ================= */}
      {tab === 'vouchers' && (
        <div className="space-y-6">
          {canWrite && (
            <form
              onSubmit={handlePostVoucher}
              className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {editingVoucherId
                    ? 'Edit Double-Entry Voucher'
                    : `Double-Entry Voucher Entry ${vType === 'Payment' ? '& Purchase Bill Reference' : ''}`}
                </h2>
                {editingVoucherId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingVoucherId(null);
                      setVAmount('');
                      setVRef('');
                      setVChequeNo('');
                      setVNarration('');
                    }}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Voucher Type</label>
                  <select
                    value={vType}
                    onChange={(e) => {
                      const next = e.target.value as 'Payment' | 'Receipt' | 'Journal' | 'Contra';
                      setVType(next);
                      if (next !== 'Payment') setBillAllocMap({});
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Payment">Payment Voucher</option>
                    <option value="Receipt">Receipt Voucher</option>
                    <option value="Journal">Journal Voucher</option>
                    <option value="Contra">Contra (Cash / Bank Transfer)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Voucher Date</label>
                  <input
                    type="date"
                    value={vDate}
                    onChange={(e) => setVDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={vAmount}
                    onChange={(e) => setVAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>

                {vType === 'Payment' && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Supplier Filter (Pending Purchase Bills)
                    </label>
                    <SearchableSelect
                      options={supplierOptions}
                      value={paymentSupplierId}
                      onChange={(val) => {
                        setPaymentSupplierId(val);
                        setBillAllocMap({});
                      }}
                      placeholder="Optional: Filter supplier bills"
                    />
                  </div>
                )}

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Debit Account (Dr) *</label>
                  <SearchableSelect
                    required
                    options={accountOptions}
                    value={drAccountId}
                    onChange={setDrAccountId}
                    placeholder="Select Debit Account"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Credit Account (Cr) *</label>
                  <SearchableSelect
                    required
                    options={accountOptions}
                    value={crAccountId}
                    onChange={setCrAccountId}
                    placeholder="Select Credit Account"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Cheque No</label>
                  <input
                    type="text"
                    value={vChequeNo}
                    onChange={(e) => setVChequeNo(e.target.value)}
                    placeholder="CHQ-001425"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Reference / UTR</label>
                  <input
                    type="text"
                    value={vRef}
                    onChange={(e) => setVRef(e.target.value)}
                    placeholder="UTR / NEFT / Bill Ref"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {vType === 'Payment' && (
                <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50/50">
                  <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">
                      Refer Pending Purchase Bills ({pendingPurchaseBillsForVoucher.length} unpaid)
                    </span>
                    <span className="text-slate-500">
                      Check bills to allocate payment &amp; auto-fill Dr Vendor Payable
                    </span>
                  </div>
                  {pendingPurchaseBillsForVoucher.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 text-center">
                      No pending purchase bills for selected filter.
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto">
                      <table className="w-full text-xs text-left tabular-nums bg-white">
                        <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                          <tr>
                            <th className="py-2 px-3 w-8">Pay</th>
                            <th className="py-2 px-3 font-semibold">Bill No</th>
                            <th className="py-2 px-3 font-semibold">Date</th>
                            <th className="py-2 px-3 font-semibold">Supplier</th>
                            <th className="py-2 px-3 font-semibold text-right">Net Payable</th>
                            <th className="py-2 px-3 font-semibold text-right">Due Bal</th>
                            <th className="py-2 px-3 font-semibold text-right w-32">Pay Amount (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {pendingPurchaseBillsForVoucher.slice(0, 60).map((pb) => {
                            const due = Math.max(0, Math.round((pb.netPayable - pb.paidAmount) * 100) / 100);
                            const cfg = billAllocMap[pb.id] || { selected: false, amount: String(due) };
                            const supName =
                              suppliers.find((s) => s.id === pb.supplierId)?.supplierName ||
                              `Supplier #${pb.supplierId}`;
                            return (
                              <tr key={pb.id} className={cfg.selected ? 'bg-blue-50/60' : 'hover:bg-slate-50'}>
                                <td className="py-2 px-3">
                                  <input
                                    type="checkbox"
                                    checked={cfg.selected}
                                    onChange={(e) => {
                                      const next = {
                                        ...billAllocMap,
                                        [pb.id]: {
                                          selected: e.target.checked,
                                          amount: cfg.amount || String(due),
                                        },
                                      };
                                      syncAllocationSummary(next);
                                    }}
                                    className="accent-blue-700 cursor-pointer"
                                  />
                                </td>
                                <td className="py-2 px-3 font-mono font-semibold text-blue-700">
                                  {pb.billNumber}
                                </td>
                                <td className="py-2 px-3 font-mono">{formatDateIN(pb.billDate)}</td>
                                <td className="py-2 px-3 truncate max-w-[180px]">{supName}</td>
                                <td className="py-2 px-3 text-right font-mono">
                                  {formatINRDecimals(pb.netPayable)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-semibold text-red-700">
                                  {formatINRDecimals(due)}
                                </td>
                                <td className="py-2 px-3 text-right">
                                  <input
                                    type="number"
                                    step="0.01"
                                    max={due}
                                    disabled={!cfg.selected}
                                    value={cfg.amount}
                                    onChange={(e) => {
                                      const next = {
                                        ...billAllocMap,
                                        [pb.id]: { selected: true, amount: e.target.value },
                                      };
                                      syncAllocationSummary(next);
                                    }}
                                    className="w-28 px-2 py-1 text-right font-mono border border-slate-300 rounded disabled:bg-slate-100"
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <input
                type="text"
                required
                value={vNarration}
                onChange={(e) => setVNarration(e.target.value)}
                placeholder="Narration / particulars"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {saving
                    ? 'Saving...'
                    : editingVoucherId
                    ? 'Update Balanced Voucher'
                    : 'Post Balanced Voucher'}
                </button>
                {editingVoucherId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingVoucherId(null);
                      setVAmount('');
                      setVRef('');
                      setVChequeNo('');
                      setVNarration('');
                    }}
                    className="px-4 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
            </form>
          )}

          {/* Cash & Bank Live Balances */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {statements.trialBalance
              .filter((a) => a.subType === 'Cash' || a.subType === 'Bank')
              .map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(String(a.id));
                    setTab('ledger');
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-blue-600 rounded-lg p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500">
                    {a.code} · {a.subType}
                  </div>
                  <div className="font-display font-semibold text-slate-900 mt-0.5">{a.accountName}</div>
                  <div className="font-mono font-bold text-lg text-blue-700 mt-2 tabular-nums">
                    {formatINRDecimals(a.netSigned)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">Click to inspect ledger &rarr;</div>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* ================= TAB 3: DAY BOOK ================= */}
      {tab === 'daybook' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Accounting Day Book ({filteredDaybook.length} vouchers)
              </h2>
              <div className="text-[11px] text-slate-500">
                Click any voucher row to inspect Debit/Credit lines, Cheque No &amp; Purchase Bill links
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={daybookSearch}
                  onChange={(e) => setDaybookSearch(e.target.value)}
                  placeholder="Search voucher / narration..."
                  className="pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg w-52"
                />
              </div>
              <select
                value={daybookTypeFilter}
                onChange={(e) => setDaybookTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="All">All Types</option>
                <option value="Payment">Payment</option>
                <option value="Receipt">Receipt</option>
                <option value="Purchase">Purchase</option>
                <option value="Sales">Sales</option>
                <option value="Journal">Journal</option>
                <option value="Contra">Contra</option>
                <option value="Settlement">Settlement</option>
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Voucher No</th>
                  <th className="py-2.5 px-3 font-semibold">Type</th>
                  <th className="py-2.5 px-3 font-semibold">Cheque / Ref</th>
                  <th className="py-2.5 px-3 font-semibold">Narration</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Debit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Credit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDaybook.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No vouchers posted yet. Create a Purchase Bill or Double-Entry Voucher to see entries here.
                    </td>
                  </tr>
                ) : (
                  filteredDaybook.slice(0, 250).map((v) => (
                    <tr
                      key={v.id}
                      onClick={() => setSelectedVoucher(v)}
                      className="hover:bg-blue-50/30 cursor-pointer"
                    >
                      <td className="py-2 px-3 font-mono">{formatDateIN(v.voucherDate)}</td>
                      <td className="py-2 px-3 font-mono font-semibold text-blue-700">
                        {v.voucherNumber}
                      </td>
                      <td className="py-2 px-3">{v.voucherType}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">
                        {v.chequeNo || v.referenceNo || '-'}
                      </td>
                      <td className="py-2 px-3 text-slate-700 max-w-md truncate">{v.narration}</td>
                      <td className="py-2 px-3 text-right font-mono">{formatINRDecimals(v.totalDebit)}</td>
                      <td className="py-2 px-3 text-right font-mono">{formatINRDecimals(v.totalCredit)}</td>
                      <td
                        className="py-2 px-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canWrite && !v.bankReconciled && (
                          <button
                            type="button"
                            onClick={() => startEditVoucher(v)}
                            className="p-1 text-slate-500 hover:text-blue-700 cursor-pointer"
                            title="Edit voucher"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 4: LEDGERS ================= */}
      {tab === 'ledger' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                General &amp; Party Control Ledger
              </h2>
              <div className="text-[11px] text-slate-500">
                Click any transaction row to inspect full balanced voucher
              </div>
            </div>
            <div className="w-80">
              <SearchableSelect
                compact
                allowEmpty={false}
                options={accountOptions}
                value={selectedAccountId || (accounts[0] ? String(accounts[0].id) : '')}
                onChange={setSelectedAccountId}
                placeholder="Search ledger account..."
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Voucher</th>
                  <th className="py-2.5 px-3 font-semibold">Particulars</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Debit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Credit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Running Bal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accountLedgerRows.acc && (
                  <tr className="bg-slate-50/60 font-medium">
                    <td className="py-2 px-3">-</td>
                    <td className="py-2 px-3 font-mono">OPENING</td>
                    <td className="py-2 px-3">
                      Opening Balance ({accountLedgerRows.acc.openingSide})
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {accountLedgerRows.acc.openingSide === 'Dr'
                        ? formatINRDecimals(accountLedgerRows.acc.openingBalance)
                        : '-'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {accountLedgerRows.acc.openingSide === 'Cr'
                        ? formatINRDecimals(accountLedgerRows.acc.openingBalance)
                        : '-'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {formatINRDecimals(
                        accountLedgerRows.acc.openingSide === 'Dr'
                          ? accountLedgerRows.acc.openingBalance
                          : -accountLedgerRows.acc.openingBalance
                      )}
                    </td>
                  </tr>
                )}
                {accountLedgerRows.rows.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedVoucher(r.voucher)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2 px-3 font-mono">{formatDateIN(r.date)}</td>
                    <td className="py-2 px-3 font-mono font-semibold text-blue-700">
                      {r.voucherNumber}
                    </td>
                    <td className="py-2 px-3">{r.narration}</td>
                    <td className="py-2 px-3 text-right font-mono">
                      {r.debit ? formatINRDecimals(r.debit) : '-'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {r.credit ? formatINRDecimals(r.credit) : '-'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-semibold">
                      {formatINRDecimals(r.running)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 5: TRIAL BALANCE ================= */}
      {tab === 'trial' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Code</th>
                <th className="py-2.5 px-3 font-semibold">Account Name (Click to Open Ledger)</th>
                <th className="py-2.5 px-3 font-semibold">Group</th>
                <th className="py-2.5 px-3 font-semibold text-right">Closing Debit</th>
                <th className="py-2.5 px-3 font-semibold text-right">Closing Credit</th>
                <th className="py-2.5 px-3 font-semibold text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {statements.trialBalance.map((row) => {
                const fullAcc = accounts.find((a) => a.id === row.id);
                return (
                  <tr
                    key={row.id}
                    onClick={() => {
                      setSelectedAccountId(String(row.id));
                      setTab('ledger');
                    }}
                    className="hover:bg-blue-50/30 cursor-pointer"
                  >
                    <td className="py-2 px-3 font-mono">{row.code}</td>
                    <td className="py-2 px-3 font-medium text-blue-700">{row.accountName}</td>
                    <td className="py-2 px-3 text-slate-500">{row.accountGroup}</td>
                    <td className="py-2 px-3 text-right font-mono">
                      {row.closingDebit ? formatINRDecimals(row.closingDebit) : '-'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {row.closingCredit ? formatINRDecimals(row.closingCredit) : '-'}
                    </td>
                    <td
                      className="py-2 px-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {canWrite && fullAcc && (
                        <button
                          type="button"
                          onClick={() => openEditAccountModal(fullAcc)}
                          className="p-1 text-slate-500 hover:text-blue-700 cursor-pointer"
                          title="Edit ledger account"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50 border-t-2 border-slate-300 font-bold">
              <tr>
                <td colSpan={3} className="py-2.5 px-3">
                  Total Trial Balance
                </td>
                <td className="py-2.5 px-3 text-right font-mono">
                  {formatINRDecimals(statements.trialBalanceTotals.debit)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono">
                  {formatINRDecimals(statements.trialBalanceTotals.credit)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* ================= TAB 6: PROFIT & LOSS ================= */}
      {tab === 'pnl' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 tabular-nums">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">
              Expenses
            </h3>
            <div className="space-y-1 text-xs">
              {statements.profitAndLoss.expenses.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(String(e.id));
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left cursor-pointer"
                >
                  <span className="text-blue-700 font-medium">{e.accountName}</span>
                  <span className="font-mono font-semibold">{formatINRDecimals(e.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Expenses</span>
                <span className="font-mono">{formatINRDecimals(statements.profitAndLoss.totalExpense)}</span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">
              Income &amp; Net Profit
            </h3>
            <div className="space-y-1 text-xs">
              {statements.profitAndLoss.incomes.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(String(i.id));
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left cursor-pointer"
                >
                  <span className="text-blue-700 font-medium">{i.accountName}</span>
                  <span className="font-mono font-semibold">{formatINRDecimals(i.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Income</span>
                <span className="font-mono">{formatINRDecimals(statements.profitAndLoss.totalIncome)}</span>
              </div>
              <div className="flex justify-between pt-3 border-t border-slate-300 font-bold text-base text-blue-700">
                <span>Net Profit / (Loss)</span>
                <span className="font-mono">{formatINRDecimals(statements.profitAndLoss.netProfit)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 7: BALANCE SHEET ================= */}
      {tab === 'balance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 tabular-nums">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">
              Liabilities &amp; Equity
            </h3>
            <div className="space-y-1 text-xs">
              {statements.balanceSheet.equity.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(String(e.id));
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left cursor-pointer"
                >
                  <span>{e.accountName}</span>
                  <span className="font-mono font-semibold">{formatINRDecimals(e.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between py-1.5 px-1 border-b border-slate-100 font-semibold text-blue-700">
                <span>Current Period Net Profit</span>
                <span className="font-mono">
                  {formatINRDecimals(statements.balanceSheet.currentPeriodProfit)}
                </span>
              </div>
              {statements.balanceSheet.liabilities.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(String(l.id));
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left cursor-pointer"
                >
                  <span className="text-blue-700 font-medium">{l.accountName}</span>
                  <span className="font-mono font-semibold">{formatINRDecimals(l.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Liabilities &amp; Equity</span>
                <span className="font-mono">
                  {formatINRDecimals(statements.balanceSheet.totalLiabilitiesAndEquity)}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">
              Assets
            </h3>
            <div className="space-y-1 text-xs">
              {statements.balanceSheet.assets.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(String(a.id));
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left cursor-pointer"
                >
                  <span className="text-blue-700 font-medium">{a.accountName}</span>
                  <span className="font-mono font-semibold">{formatINRDecimals(a.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Assets</span>
                <span className="font-mono">{formatINRDecimals(statements.balanceSheet.totalAssets)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 8: TAXATION (GST & TDS) ================= */}
      {tab === 'taxation' && (
        <div className="space-y-5 tabular-nums">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-slate-500">Output GST (Freight LRs)</div>
              <div className="font-mono font-bold text-lg text-slate-900 mt-1">
                {formatINRDecimals(taxSummary.outputTotal)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                CGST {formatINRDecimals(taxSummary.outputCgst)} · SGST {formatINRDecimals(taxSummary.outputSgst)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-slate-500">Input GST Credit (Purchase ITC)</div>
              <div className="font-mono font-bold text-lg text-emerald-700 mt-1">
                {formatINRDecimals(taxSummary.inputCgst + taxSummary.inputSgst + taxSummary.inputIgst)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                CGST {formatINRDecimals(taxSummary.inputCgst)} · SGST {formatINRDecimals(taxSummary.inputSgst)} · IGST {formatINRDecimals(taxSummary.inputIgst)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-slate-500">Net GST Liability (Output - ITC)</div>
              <div className="font-mono font-bold text-lg text-blue-700 mt-1">
                {formatINRDecimals(
                  taxSummary.outputTotal -
                    (taxSummary.inputCgst + taxSummary.inputSgst + taxSummary.inputIgst)
                )}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">GSTR-3B Net Offset Summary</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-slate-500">TDS 194C Deducted Payable</div>
              <div className="font-mono font-bold text-lg text-red-700 mt-1">
                {formatINRDecimals(taxSummary.tdsPayable)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Purchase Vendor TDS Liability</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
              Purchase Input Tax Credit (GSTR-2B Match Register)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Bill No</th>
                    <th className="py-2.5 px-3 font-semibold">Supplier</th>
                    <th className="py-2.5 px-3 font-semibold">Supplier GSTIN</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Taxable</th>
                    <th className="py-2.5 px-3 font-semibold text-right">CGST</th>
                    <th className="py-2.5 px-3 font-semibold text-right">SGST</th>
                    <th className="py-2.5 px-3 font-semibold text-right">IGST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchaseBills.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No purchase bills with Input Tax Credit recorded yet.
                      </td>
                    </tr>
                  ) : (
                    purchaseBills.slice(0, 80).map((pb) => {
                      const sup = suppliers.find((s) => s.id === pb.supplierId);
                      return (
                        <tr
                          key={pb.id}
                          onClick={() => setSelectedPurchaseBill(pb)}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-2 px-3 font-mono font-semibold text-blue-700">
                            {pb.billNumber}
                          </td>
                          <td className="py-2 px-3">{sup?.supplierName || '-'}</td>
                          <td className="py-2 px-3 font-mono">{sup?.gstin || 'Unregistered'}</td>
                          <td className="py-2 px-3 text-right font-mono">
                            {formatINRDecimals(pb.subtotal)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {formatINRDecimals(pb.cgstAmount)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {formatINRDecimals(pb.sgstAmount)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {formatINRDecimals(pb.igstAmount)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 9: BANK RECONCILIATION (BRS & CHEQUES) ================= */}
      {tab === 'brs' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Landmark className="w-5 h-5 text-blue-700" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Bank Reconciliation Statement (BRS) &amp; Cheque Tracker
                </h2>
                <div className="text-xs text-slate-500">
                  Mark cheque or NEFT bank statement clearing dates across company accounts
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={String(activeBrsAcctId)}
                onChange={(e) => setBrsAccountId(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                {accounts
                  .filter((a) => a.subType === 'Bank' || a.subType === 'Cash')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.accountName}
                    </option>
                  ))}
              </select>
              {(['All', 'Unreconciled', 'Reconciled'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setBrsStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                    brsStatusFilter === st
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Voucher No</th>
                  <th className="py-2.5 px-3 font-semibold">Cheque / UTR</th>
                  <th className="py-2.5 px-3 font-semibold">Narration</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                  <th className="py-2.5 px-3 font-semibold">Clear Date</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {brsVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No bank or cash vouchers match this filter.
                    </td>
                  </tr>
                ) : (
                  brsVouchers.map((v) => (
                    <tr
                      key={v.id}
                      onClick={() => setSelectedVoucher(v)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-2 px-3 font-mono">{formatDateIN(v.voucherDate)}</td>
                      <td className="py-2 px-3 font-mono font-semibold text-blue-700">
                        {v.voucherNumber}
                      </td>
                      <td className="py-2 px-3 font-mono">{v.chequeNo || v.referenceNo || '-'}</td>
                      <td className="py-2 px-3 max-w-sm truncate">{v.narration}</td>
                      <td className="py-2 px-3 text-right font-mono font-semibold">
                        {formatINRDecimals(v.totalDebit)}
                      </td>
                      <td className="py-2 px-3 font-mono">
                        {v.bankReconciled && v.bankClearDate ? formatDateIN(v.bankClearDate) : 'Pending'}
                      </td>
                      <td className="py-2 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => void handleToggleReconcile(v)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                              v.bankReconciled
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{v.bankReconciled ? 'Cleared' : 'Mark Cleared'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= PURCHASE BILL INSPECTOR MODAL ================= */}
      {selectedPurchaseBill && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setSelectedPurchaseBill(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="font-mono font-bold text-base text-blue-700">
                  {selectedPurchaseBill.billNumber}
                </div>
                <div className="text-slate-600">
                  Supplier:{' '}
                  <strong>
                    {suppliers.find((s) => s.id === selectedPurchaseBill.supplierId)?.supplierName || '-'}
                  </strong>{' '}
                  · Vendor Inv: <span className="font-mono">{selectedPurchaseBill.vendorBillNo}</span> · Date{' '}
                  {formatDateIN(selectedPurchaseBill.billDate)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => startEditPurchaseBill(selectedPurchaseBill)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 font-semibold rounded-lg cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-blue-700" />
                    <span>Edit Bill</span>
                  </button>
                )}
                {canWrite && selectedPurchaseBill.netPayable - selectedPurchaseBill.paidAmount > 0.5 && (
                  <button
                    type="button"
                    onClick={() => jumpToPayPurchaseBill(selectedPurchaseBill)}
                    className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-lg cursor-pointer"
                  >
                    Pay Against Bill
                  </button>
                )}
                {selectedPurchaseBill.attachmentDocId && (
                  <button
                    type="button"
                    onClick={() => void handleViewDocument(selectedPurchaseBill.attachmentDocId!)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 font-semibold rounded-lg cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-700" />
                    <span>View Bill Scan</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedPurchaseBill(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {(() => {
              const items = purchaseBillItems.filter(
                (it) => it.purchaseBillId === selectedPurchaseBill.id
              );
              const payments = purchaseBillPayments.filter(
                (p) => p.purchaseBillId === selectedPurchaseBill.id
              );
              const due = Math.max(
                0,
                Math.round((selectedPurchaseBill.netPayable - selectedPurchaseBill.paidAmount) * 100) / 100
              );
              return (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-slate-500">Taxable Subtotal</div>
                      <div className="font-mono font-bold text-sm">
                        {formatINRDecimals(selectedPurchaseBill.subtotal)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-slate-500">Input GST ({selectedPurchaseBill.gstMode})</div>
                      <div className="font-mono font-bold text-sm">
                        {formatINRDecimals(
                          selectedPurchaseBill.cgstAmount +
                            selectedPurchaseBill.sgstAmount +
                            selectedPurchaseBill.igstAmount
                        )}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-slate-500">Net Payable (after TDS)</div>
                      <div className="font-mono font-bold text-sm">
                        {formatINRDecimals(selectedPurchaseBill.netPayable)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg">
                      <div className="text-red-700">Balance Due</div>
                      <div className="font-mono font-bold text-sm text-red-800">
                        {formatINRDecimals(due)}
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs text-left tabular-nums">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">Item Description</th>
                          <th className="py-2 px-3">HSN</th>
                          <th className="py-2 px-3 text-right">Qty</th>
                          <th className="py-2 px-3 text-right">Rate</th>
                          <th className="py-2 px-3 text-right">GST</th>
                          <th className="py-2 px-3 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {items.map((it) => (
                          <tr key={it.id}>
                            <td className="py-2 px-3 font-medium">{it.itemDescription}</td>
                            <td className="py-2 px-3 font-mono">{it.hsnCode || '-'}</td>
                            <td className="py-2 px-3 text-right font-mono">
                              {it.quantity} {it.unit}
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {formatINRDecimals(it.rate)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {it.gstRate}% ({formatINRDecimals(it.gstAmount)})
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold">
                              {formatINRDecimals(it.lineTotal)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {payments.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                        Payment Allocations ({payments.length})
                      </div>
                      <div className="divide-y divide-slate-100">
                        {payments.map((p) => {
                          const v = vouchers.find((x) => x.id === p.voucherId);
                          return (
                            <div
                              key={p.id}
                              className="px-3 py-2 flex items-center justify-between font-mono"
                            >
                              <span>
                                {v?.voucherNumber || `Voucher #${p.voucherId}`} · {formatDateIN(p.paymentDate)}
                              </span>
                              <span className="font-semibold text-emerald-700">
                                {formatINRDecimals(p.allocatedAmount)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ================= BALANCED VOUCHER INSPECTOR MODAL ================= */}
      {selectedVoucher && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setSelectedVoucher(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="font-mono font-bold text-base text-blue-700">
                  {selectedVoucher.voucherNumber} · {selectedVoucher.voucherType} Voucher
                </div>
                <div className="text-slate-500 font-mono">
                  Date: {formatDateIN(selectedVoucher.voucherDate)}
                  {selectedVoucher.chequeNo ? ` · Chq: ${selectedVoucher.chequeNo}` : ''}
                  {selectedVoucher.referenceNo ? ` · Ref: ${selectedVoucher.referenceNo}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canWrite && !selectedVoucher.bankReconciled && (
                  <button
                    type="button"
                    onClick={() => startEditVoucher(selectedVoucher)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-lg font-semibold hover:bg-slate-50 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-blue-700" />
                    <span>Edit</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-lg font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedVoucher(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700">
              {selectedVoucher.narration}
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Ledger Account</th>
                    <th className="py-2 px-3 text-right">Debit (₹)</th>
                    <th className="py-2 px-3 text-right">Credit (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {voucherLines
                    .filter((l) => l.voucherId === selectedVoucher.id)
                    .map((l) => {
                      const acc = accounts.find((a) => a.id === l.accountId);
                      return (
                        <tr key={l.id}>
                          <td className="py-2 px-3">
                            <span className="font-mono text-slate-500 mr-1.5">{acc?.code}</span>
                            <span className="font-medium text-slate-900">
                              {acc?.accountName || `Account #${l.accountId}`}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {l.debit > 0 ? formatINRDecimals(l.debit) : '-'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {l.credit > 0 ? formatINRDecimals(l.credit) : '-'}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-300 font-bold">
                  <tr>
                    <td className="py-2 px-3">Balanced Total</td>
                    <td className="py-2 px-3 text-right font-mono">
                      {formatINRDecimals(selectedVoucher.totalDebit)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {formatINRDecimals(selectedVoucher.totalCredit)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= ADD LEDGER ACCOUNT MODAL ================= */}
      {showNewAccountModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setShowNewAccountModal(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                {editingAccountId ? 'Edit Chart of Accounts Ledger' : 'Add Chart of Accounts Ledger'}
              </h3>
              <button
                type="button"
                onClick={() => setShowNewAccountModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAccount} className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Code *</label>
                  <input
                    required
                    disabled={editingAccountIsSystem}
                    value={newAcct.code}
                    onChange={(e) => setNewAcct({ ...newAcct, code: e.target.value.toUpperCase() })}
                    placeholder="5010"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Ledger Name *</label>
                  <input
                    required
                    value={newAcct.accountName}
                    onChange={(e) => setNewAcct({ ...newAcct, accountName: e.target.value })}
                    placeholder="ICICI Bank Current A/c"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Account Group</label>
                  <select
                    value={newAcct.accountGroup}
                    onChange={(e) => setNewAcct({ ...newAcct, accountGroup: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Asset">Asset</option>
                    <option value="Liability">Liability</option>
                    <option value="Equity">Equity</option>
                    <option value="Income">Income</option>
                    <option value="Expense">Expense</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Sub-Type</label>
                  <select
                    value={newAcct.subType}
                    onChange={(e) => setNewAcct({ ...newAcct, subType: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Bank">Bank</option>
                    <option value="Cash">Cash</option>
                    <option value="Receivable">Receivable</option>
                    <option value="Payable">Payable</option>
                    <option value="Tax">Tax</option>
                    <option value="DirectIncome">Direct Income</option>
                    <option value="DirectExpense">Direct Expense</option>
                    <option value="IndirectExpense">Indirect Expense</option>
                    <option value="Capital">Capital</option>
                    <option value="General">General</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Opening Balance (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={newAcct.openingBalance}
                    onChange={(e) => setNewAcct({ ...newAcct, openingBalance: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Opening Side</label>
                  <select
                    value={newAcct.openingSide}
                    onChange={(e) => setNewAcct({ ...newAcct, openingSide: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Dr">Debit (Dr)</option>
                    <option value="Cr">Credit (Cr)</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowNewAccountModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-700 text-white font-semibold hover:bg-blue-800 cursor-pointer"
                >
                  {editingAccountId ? 'Save Changes' : 'Create Ledger'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AiOcrScannerModal
        open={pbOcrOpen}
        module="purchase_bill"
        title="AI OCR — Scan Vendor Purchase Bills & GST Tax Invoices"
        subtitle="Upload one or multiple vendor bills/PDFs · Auto-matches Supplier & Vehicle masters · Extracts multi-line HSN, Qty, Rate & GST"
        onClose={() => setPbOcrOpen(false)}
        onApplyRecord={(rec, srcFile) => void handleApplyPurchaseBillOcr(rec, srcFile)}
      />

      {/* ================= BILL SCAN DOCUMENT PREVIEW MODAL ================= */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between text-xs">
              <span className="font-mono font-semibold text-slate-900">{previewDoc.fileName}</span>
              <div className="flex items-center gap-2">
                <a
                  href={previewDoc.dataUrl}
                  download={previewDoc.fileName}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded font-semibold hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex-1 bg-slate-100 flex items-center justify-center">
              {previewDoc.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewDoc.dataUrl}
                  title={previewDoc.fileName}
                  className="w-full h-[70vh] rounded border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={previewDoc.dataUrl}
                  alt={previewDoc.fileName}
                  className="max-h-[72vh] object-contain rounded border border-slate-200 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
