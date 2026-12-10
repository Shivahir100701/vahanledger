import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Camera,
  CheckCircle2,
  Download,
  FileText,
  Landmark,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Printer,
  ReceiptIndianRupee,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import {
  apiDownloadBlob,
  apiRequest,
  CsvColumnDef,
  exportStructuredCsv,
  formatCustomFieldCellValue,
  formatINR,
  formatINRDecimals,
  getCustomFieldCsvValue,
} from '../lib/api';
import { SearchableSelect } from './SearchableSelect';
import {
  AiOcrButton,
  AiOcrScannerModal,
  OcrExtractedRecord,
  OcrSourceFilePayload,
} from './AiOcrScannerModal';
import { CompanyBrandingAssets, getCompanyBranding } from '../lib/branding';
import { resolveBillingCustomerFromConsignor } from '../lib/master-matcher';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { DynamicPrintDocument } from './DynamicPrintDocument';
import { ListColumnCustomizer } from './ListColumnCustomizer';
import { downloadDynamicModulePdf } from '../lib/loading-pdf';
import { QuickAddMasterKind, QuickAddMasterModal } from './QuickAddMasterModal';
import { applyBuiltinAutoFillRules } from '../shared/builtin-autofill';
import { FreightBillsRegisterPanel } from './FreightBillsRegisterPanel';
import { OwnerStatementsPanel } from './OwnerStatementsPanel';

type AcctQuickAddTarget =
  | { kind: 'customer'; field: 'billCustomerId'; searchText?: string }
  | { kind: 'supplier'; field: 'pbSupplierId' | 'paymentSupplierId'; searchText?: string }
  | { kind: 'vehicle'; field: 'pbVehicleId'; searchText?: string }
  | {
      kind: 'account';
      field: 'pbExpenseAcctId' | 'drAccountId' | 'crAccountId' | 'selectedAccountId';
      defaultGroup?: 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense';
      searchText?: string;
    };

type AcctTab =
  | 'saved_bills'
  | 'owner_statements'
  | 'invoices'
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
  expenseClassification?: 'direct_operating' | 'indirect_overhead' | null;
  openingBalance: number;
  openingSide: string;
  isSystem: boolean;
  customFields?: Record<string, unknown> | null;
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
  customFields?: Record<string, unknown> | null;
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
  customFields?: Record<string, unknown> | null;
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
  customers?: Array<{
    id: number;
    customerName: string;
    companyName?: string | null;
    gstin: string | null;
    address: string | null;
    billingAddress: string | null;
    mobile: string | null;
    state: string | null;
    customFields?: Record<string, unknown> | null;
  }>;
  parties?: Array<{
    id: number;
    name: string;
    partyType: string;
    gstin: string | null;
    linkedCustomerId: number | null;
    city: string | null;
    mobile: string | null;
  }>;
  lrs?: Array<{
    id: number;
    lrNumber: string;
    lrDate: string;
    customerId: number;
    consignorId?: number | null;
    consigneeId?: number | null;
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
      expenseClassification?: 'direct_operating' | 'indirect_overhead' | null;
      closingDebit: number;
      closingCredit: number;
      netSigned: number;
    }>;
    trialBalanceTotals: { debit: number; credit: number };
    profitAndLoss: {
      incomes: Array<{ id: number; code: string; accountName: string; amount: number }>;
      expenses: Array<{
        id: number;
        code: string;
        accountName: string;
        amount: number;
        expenseClassification?: 'direct_operating' | 'indirect_overhead' | null;
      }>;
      totalIncome: number;
      directOperatingExpense?: number;
      indirectOverheadExpense?: number;
      grossOperatingProfit?: number;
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

export function AccountingView({
  targetVoucherId,
  targetVoucherNumber,
  onTargetHandled,
}: {
  targetVoucherId?: number;
  targetVoucherNumber?: string;
  onTargetHandled?: () => void;
} = {}) {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const billingTemplate = getModuleConfig('billing');
  const purchaseTemplate = getModuleConfig('purchase_bill');
  const voucherTemplate = getModuleConfig('voucher_entry');
  const coaTemplate = getModuleConfig('chart_of_accounts');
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
  const [voucherCustomFields, setVoucherCustomFields] = useState<Record<string, unknown>>({});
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
  const [pbCustomFields, setPbCustomFields] = useState<Record<string, unknown>>({});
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
  const [acctCustomFields, setAcctCustomFields] = useState<Record<string, unknown>>({});
  const [pbCondBlockErrors, setPbCondBlockErrors] = useState<string[]>([]);
  const [voucherCondBlockErrors, setVoucherCondBlockErrors] = useState<string[]>([]);
  const [acctCondBlockErrors, setAcctCondBlockErrors] = useState<string[]>([]);
  const [newAcct, setNewAcct] = useState({
    code: '',
    accountName: '',
    accountGroup: 'Expense',
    subType: 'DirectExpense',
    expenseClassification: 'direct_operating' as 'direct_operating' | 'indirect_overhead',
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
  const [selectedInvoice, setSelectedInvoice] = useState<{
    invoiceNo: string;
    invoiceDate: string;
    customer: {
      id: number;
      customerName: string;
      gstin: string | null;
      billingAddress: string | null;
      state: string | null;
    };
    lrs: Array<{
      id: number;
      lrNumber: string;
      lrDate: string;
      vehicleId: number;
      loadingStation: string;
      destinationStation: string;
      productName: string;
      netWeight: string | number;
      freightRate: string | number;
      totalFreight: string | number;
      gstRate: string | number;
      gstAmount: string | number;
    }>;
  } | null>(null);
  const [invoiceCustomerFilter, setInvoiceCustomerFilter] = useState('');
  const [selectedBillLrId, setSelectedBillLrId] = useState('');
  const [billCustomerId, setBillCustomerId] = useState('');
  const [billCustomFields, setBillCustomFields] = useState<Record<string, unknown>>({});
  const [billAutoNote, setBillAutoNote] = useState<string | null>(null);
  const [invoicePrintLayoutMode, setInvoicePrintLayoutMode] = useState<'gst_invoice' | 'configured_sheet'>('gst_invoice');
  const [branding, setBranding] = useState<CompanyBrandingAssets>({});
  const [quickAddTarget, setQuickAddTarget] = useState<AcctQuickAddTarget | null>(null);
  const canQuickAddMaster = hasPermission('masters.write');
  const canQuickAddAccount = hasPermission('finance.write');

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

  useEffect(() => {
    if ((!targetVoucherId && !targetVoucherNumber) || !ws?.vouchers) return;
    const matched = ws.vouchers.find(
      (v) =>
        (targetVoucherId && v.id === targetVoucherId) ||
        (targetVoucherNumber && v.voucherNumber.toUpperCase() === targetVoucherNumber.toUpperCase())
    );
    setTab('daybook');
    if (targetVoucherNumber) {
      setDaybookSearch(targetVoucherNumber);
    }
    if (matched) {
      setSelectedVoucher(matched);
    }
    onTargetHandled?.();
  }, [targetVoucherId, targetVoucherNumber, ws?.vouchers, onTargetHandled]);

  const openInvoiceForCustomer = (cust: any, custLrs: any[]) => {
    if (!erp) return;
    const invNo = `${erp.activeCompany.invoicePrefix}${erp.activeCompany.invoiceNextNumber}`;
    setSelectedInvoice({
      invoiceNo: invNo,
      invoiceDate: todayIso(),
      customer: {
        id: cust.id,
        customerName: cust.customerName,
        gstin: cust.gstin || null,
        billingAddress: cust.billingAddress || cust.address || null,
        state: cust.state || null,
      },
      lrs: custLrs,
    });
  };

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
  const customers = ws?.customers || [];
  const parties = ws?.parties || [];
  const lrs = ws?.lrs || [];

  const partyNameById = useMemo(() => new Map(parties.map((p) => [p.id, p.name])), [parties]);

  const invoiceCustomerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: `${c.gstin || c.mobile || 'Customer Master'}`,
      })),
    [customers]
  );

  const invoiceLrOptions = useMemo(
    () =>
      lrs.map((lr) => {
        const consName = lr.consignorId ? partyNameById.get(lr.consignorId) : null;
        return {
          value: String(lr.id),
          label: `${lr.lrNumber} · ${consName || 'Consignor N/A'}`,
          subLabel: `${lr.lrDate} · ${lr.loadingStation} → ${lr.destinationStation} · ₹${Number(lr.totalFreight || 0).toLocaleString('en-IN')}`,
        };
      }),
    [lrs, partyNameById]
  );

  const handleSelectBillLr = (lrIdStr: string) => {
    setSelectedBillLrId(lrIdStr);
    const chosenLr = lrs.find((l) => String(l.id) === lrIdStr);
    if (!chosenLr) {
      setBillAutoNote(null);
      return;
    }
    const consignorParty = chosenLr.consignorId
      ? parties.find((p) => p.id === chosenLr.consignorId)
      : undefined;
    const { customer: matchedCust, reason } = resolveBillingCustomerFromConsignor(consignorParty, customers);

    if (matchedCust) {
      setBillCustomerId(String(matchedCust.id));
      setBillAutoNote(`Auto-selected Billing Customer from Consignor "${consignorParty?.name}": ${reason}`);
    } else if (chosenLr.customerId) {
      setBillCustomerId(String(chosenLr.customerId));
      setBillAutoNote(
        consignorParty
          ? `Consignor "${consignorParty.name}" not directly matched in Customer Master; defaulted to LR Customer (override allowed).`
          : 'Defaulted to Customer on LR (no Consignor linked on LR).'
      );
    } else {
      setBillCustomerId('');
      setBillAutoNote('Select a Billing Customer manually from Customer Master.');
    }
  };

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
    const activeCfg =
      editingPbId && !purchaseTemplate.syncEditWithEntry
        ? purchaseTemplate.editConfig
        : purchaseTemplate.entryConfig;
    const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
      rules: activeCfg.autoFillRules,
      triggerField: 'supplierId',
      sourceRecord: sup ? (sup as unknown as Record<string, unknown>) : null,
      currentFormValues: { remarks: pbRemarks, vendorBillNo: pbVendorBillNo },
      currentCustomFields: pbCustomFields,
    });
    if (formPatch.remarks) setPbRemarks(formPatch.remarks);
    if (Object.keys(customFieldsPatch).length > 0) {
      setPbCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
    }
  };

  const handleSelectPurchaseVehicle = (vehicleIdStr: string) => {
    setPbVehicleId(vehicleIdStr);
    const veh = vehicles.find((v) => String(v.id) === vehicleIdStr);
    const activeCfg =
      editingPbId && !purchaseTemplate.syncEditWithEntry
        ? purchaseTemplate.editConfig
        : purchaseTemplate.entryConfig;
    const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
      rules: activeCfg.autoFillRules,
      triggerField: 'vehicleId',
      sourceRecord: veh ? (veh as unknown as Record<string, unknown>) : null,
      currentFormValues: { remarks: pbRemarks },
      currentCustomFields: pbCustomFields,
    });
    if (formPatch.remarks) setPbRemarks(formPatch.remarks);
    if (Object.keys(customFieldsPatch).length > 0) {
      setPbCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
    }
  };

  const handleQuickAddCreated = (created: any) => {
    if (!quickAddTarget || !created) return;
    if (quickAddTarget.kind === 'customer') {
      const nextCust = {
        id: created.id,
        customerName: created.customerName,
        companyName: created.companyName || null,
        gstin: created.gstin || null,
        address: created.address || null,
        billingAddress: created.billingAddress || null,
        mobile: created.mobile || null,
        state: created.state || null,
      };
      setWs((prev) =>
        prev
          ? {
              ...prev,
              customers: [
                nextCust,
                ...(prev.customers || []).filter((c) => c.id !== nextCust.id),
              ],
            }
          : prev
      );
      setBillCustomerId(String(created.id));
      setBillAutoNote(`Selected newly added Billing Customer "${created.customerName}".`);
    } else if (quickAddTarget.kind === 'supplier') {
      const nextSup: SupplierMini = {
        id: created.id,
        supplierName: created.supplierName,
        supplierType: created.supplierType,
        gstin: created.gstin || null,
        mobile: created.mobile,
      };
      setWs((prev) =>
        prev
          ? {
              ...prev,
              suppliers: [nextSup, ...prev.suppliers.filter((s) => s.id !== nextSup.id)],
            }
          : prev
      );
      const nextId = String(created.id);
      if (quickAddTarget.field === 'pbSupplierId') {
        setPbSupplierId(nextId);
        const compState = (erp?.activeCompany.gstin || '').slice(0, 2);
        const supState = (nextSup.gstin || '').slice(0, 2);
        if (compState && supState) {
          setPbGstMode(compState === supState ? 'CGST_SGST' : 'IGST');
        }
      } else {
        setPaymentSupplierId(nextId);
        setBillAllocMap({});
      }
    } else if (quickAddTarget.kind === 'vehicle') {
      const nextVeh: VehicleMini = {
        id: created.id,
        registrationNumber: created.registrationNumber,
        vehicleType: created.vehicleType,
        ownershipType: created.ownershipType,
      };
      setWs((prev) =>
        prev
          ? {
              ...prev,
              vehicles: [nextVeh, ...prev.vehicles.filter((v) => v.id !== nextVeh.id)],
            }
          : prev
      );
      setPbVehicleId(String(created.id));
    } else if (quickAddTarget.kind === 'account') {
      const nextAcct: AccountRow = {
        id: created.id,
        code: created.code,
        accountName: created.accountName,
        accountGroup: created.accountGroup,
        subType: created.subType,
        openingBalance: Number(created.openingBalance) || 0,
        openingSide: created.openingSide || 'Dr',
        isSystem: Boolean(created.isSystem),
      };
      setWs((prev) =>
        prev
          ? {
              ...prev,
              accounts: [...prev.accounts.filter((a) => a.id !== nextAcct.id), nextAcct],
            }
          : prev
      );
      const nextId = String(created.id);
      if (quickAddTarget.field === 'pbExpenseAcctId') setPbExpenseAcctId(nextId);
      else if (quickAddTarget.field === 'drAccountId') setDrAccountId(nextId);
      else if (quickAddTarget.field === 'crAccountId') setCrAccountId(nextId);
      else if (quickAddTarget.field === 'selectedAccountId') setSelectedAccountId(nextId);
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
    setPbCustomFields(pb.customFields || {});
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
    setPbCustomFields({});
    setPbCondBlockErrors([]);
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
    if (pbCondBlockErrors.length > 0) {
      setFeedback({ type: 'err', msg: pbCondBlockErrors[0] });
      return;
    }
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
        customFields: pbCustomFields,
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
    setVoucherCustomFields(v.customFields || {});
    setBillAllocMap({});
    setFeedback({ type: 'ok', msg: `Editing Voucher ${v.voucherNumber}. Update Debit/Credit details and save.` });
  };

  const handlePostVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (voucherCondBlockErrors.length > 0) {
      setFeedback({ type: 'err', msg: voucherCondBlockErrors[0] });
      return;
    }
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
            customFields: voucherCustomFields,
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
      setVoucherCustomFields({});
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
    setAcctCondBlockErrors([]);
    setAcctCustomFields(acc.customFields || {});
    setNewAcct({
      code: acc.code,
      accountName: acc.accountName,
      accountGroup: acc.accountGroup,
      subType: acc.subType,
      expenseClassification:
        acc.expenseClassification === 'indirect_overhead' ||
        (acc.expenseClassification == null && acc.subType === 'IndirectExpense')
          ? 'indirect_overhead'
          : 'direct_operating',
      openingBalance: String(acc.openingBalance),
      openingSide: acc.openingSide,
    });
    setShowNewAccountModal(true);
  };

  const handleChangeExpenseClassification = async (
    accountId: number,
    expenseClassification: 'direct_operating' | 'indirect_overhead'
  ) => {
    try {
      setFeedback(null);
      await apiRequest(`/api/accounting/accounts/${accountId}/classification`, {
        method: 'PATCH',
        body: { expenseClassification },
      });
      setFeedback({
        type: 'ok',
        msg: `Expense head updated to ${
          expenseClassification === 'direct_operating' ? 'Direct Operating' : 'Indirect Overhead'
        }.`,
      });
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err?.message || 'Unable to update expense classification.' });
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (acctCondBlockErrors.length > 0) {
      setFeedback({ type: 'err', msg: acctCondBlockErrors[0] });
      return;
    }
    try {
      setSaving(true);
      await apiRequest(
        editingAccountId ? `/api/accounting/accounts/${editingAccountId}` : '/api/accounting/accounts',
        {
          method: editingAccountId ? 'PUT' : 'POST',
          body: {
            ...newAcct,
            expenseClassification:
              newAcct.accountGroup === 'Expense' ? newAcct.expenseClassification : null,
            openingBalance: Number(newAcct.openingBalance) || 0,
            customFields: acctCustomFields,
          },
        }
      );
      setShowNewAccountModal(false);
      setEditingAccountId(null);
      setEditingAccountIsSystem(false);
      setAcctCustomFields({});
      setNewAcct({
        code: '',
        accountName: '',
        accountGroup: 'Expense',
        subType: 'DirectExpense',
        expenseClassification: 'direct_operating',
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

  const handleExportTallyXml = async () => {
    if (!erp) return;
    try {
      const filename = await apiDownloadBlob('/api/accounting/tally-export', {
        fallbackFilename: `tally_vouchers_${erp.activeCompany.code}_${todayIso()}.xml`,
      });
      setFeedback({
        type: 'ok',
        msg: `Exported complete TallyPrime XML (${filename}) with all posted vouchers (no 200-voucher cap).`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'err',
        msg: err?.message || 'Failed to export TallyPrime XML.',
      });
    }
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

  const visibleBillingCols = useMemo(
    () => getListColumns('billing').filter((c) => c.visible),
    [getListColumns]
  );
  const visiblePurchaseCols = useMemo(
    () => getListColumns('purchase_bill').filter((c) => c.visible),
    [getListColumns]
  );
  const visibleDaybookCols = useMemo(
    () => getListColumns('voucher_entry').filter((c) => c.visible),
    [getListColumns]
  );
  const visibleCoaCols = useMemo(
    () => getListColumns('chart_of_accounts').filter((c) => c.visible),
    [getListColumns]
  );

  const filteredBillingCustomers = useMemo(() => {
    const q = invoiceCustomerFilter.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.customerName.toLowerCase().includes(q) ||
        (c.gstin && c.gstin.toLowerCase().includes(q))
    );
  }, [customers, invoiceCustomerFilter]);

  const handleExportBillingCsv = () => {
    type BillingSummaryRow = {
      customerName: string;
      billingAddress: string;
      gstin: string;
      tripCount: number;
      taxableFreight: number;
      gstAmount: number;
      totalValue: number;
      mobile: string;
      customFields?: Record<string, unknown> | null;
    };
    const summaryRows: BillingSummaryRow[] = filteredBillingCustomers.map((c) => {
      const custLrs = lrs.filter((l) => l.customerId === c.id);
      const freightSum = custLrs.reduce((s, l) => s + Number(l.totalFreight || 0), 0);
      const gstSum = custLrs.reduce((s, l) => s + Number(l.gstAmount || 0), 0);
      return {
        customerName: c.customerName,
        billingAddress: c.billingAddress || c.address || '',
        gstin: c.gstin || 'Unregistered',
        tripCount: custLrs.length,
        taxableFreight: Math.round(freightSum * 100) / 100,
        gstAmount: Math.round(gstSum * 100) / 100,
        totalValue: Math.round((freightSum + gstSum) * 100) / 100,
        mobile: c.mobile || '',
        customFields: c.customFields || null,
      };
    });
    const cols: CsvColumnDef<BillingSummaryRow>[] = [];
    for (const c of visibleBillingCols) {
      switch (c.key) {
        case 'customerName':
          cols.push({ label: c.label || 'Customer / Consignor', value: (r) => r.customerName });
          cols.push({ label: 'Billing Address', value: (r) => r.billingAddress });
          break;
        case 'gstin':
          cols.push({ label: c.label || 'Customer GSTIN', value: (r) => r.gstin });
          break;
        case 'tripCount':
          cols.push({ label: c.label || 'Trip / LR Count', value: (r) => r.tripCount });
          break;
        case 'taxableFreight':
          cols.push({ label: 'Taxable Freight (Rs)', value: (r) => r.taxableFreight.toFixed(2) });
          break;
        case 'gstAmount':
          cols.push({ label: 'GST Amount (Rs)', value: (r) => r.gstAmount.toFixed(2) });
          break;
        case 'totalValue':
          cols.push({ label: 'Total Invoice Value (Rs)', value: (r) => r.totalValue.toFixed(2) });
          break;
        case 'contact':
          cols.push({ label: c.label || 'Mobile / Contact', value: (r) => r.mobile });
          break;
        default:
          if (c.isCustom || c.key.startsWith('cf_')) {
            cols.push({
              key: c.key,
              label: c.label,
              value: (r) => getCustomFieldCsvValue(r.customFields, c.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('freight_billing_summary', summaryRows, cols);
  };

  const handleExportPurchaseCsv = () => {
    const supById = new Map(suppliers.map((s) => [s.id, s.supplierName]));
    const vehById = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
    const acctById = new Map(accounts.map((a) => [a.id, `${a.code} - ${a.accountName}`]));
    const cols: CsvColumnDef<PurchaseBillRow>[] = [];
    for (const c of visiblePurchaseCols) {
      switch (c.key) {
        case 'billNumber':
          cols.push({ label: c.label || 'Bill No.', value: (pb) => pb.billNumber });
          break;
        case 'billDate':
          cols.push({ label: c.label || 'Bill Date', value: (pb) => pb.billDate });
          break;
        case 'supplier':
          cols.push({ label: c.label || 'Supplier / Vendor', value: (pb) => supById.get(pb.supplierId) || '' });
          break;
        case 'vendorInvVehicle':
          cols.push({ label: 'Vendor Invoice No.', value: (pb) => pb.vendorBillNo });
          cols.push({ label: 'Vehicle No.', value: (pb) => (pb.vehicleId ? vehById.get(pb.vehicleId) || '' : '') });
          break;
        case 'expenseAccount':
          cols.push({ label: c.label || 'Expense Ledger', value: (pb) => acctById.get(pb.expenseAccountId) || '' });
          break;
        case 'netPayable':
          cols.push({ label: 'Net Payable (Rs)', value: (pb) => pb.netPayable.toFixed(2) });
          break;
        case 'paidAmount':
          cols.push({ label: 'Paid Amount (Rs)', value: (pb) => pb.paidAmount.toFixed(2) });
          break;
        case 'balanceDue':
          cols.push({
            label: 'Balance Due (Rs)',
            value: (pb) => Math.max(0, pb.netPayable - pb.paidAmount).toFixed(2),
          });
          break;
        case 'paymentStatus':
          cols.push({ label: c.label || 'Status', value: (pb) => pb.paymentStatus });
          break;
        default:
          if (c.isCustom || c.key.startsWith('cf_')) {
            cols.push({
              key: c.key,
              label: c.label,
              value: (pb) => getCustomFieldCsvValue(pb.customFields, c.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('purchase_bills_register', filteredPurchaseBills, cols);
  };

  const handleExportDaybookCsv = () => {
    const supById = new Map(suppliers.map((s) => [s.id, s.supplierName]));
    const custById = new Map(customers.map((c) => [c.id, c.customerName]));
    const cols: CsvColumnDef<VoucherRow>[] = [];
    for (const c of visibleDaybookCols) {
      switch (c.key) {
        case 'voucherDate':
          cols.push({ label: c.label || 'Voucher Date', value: (v) => v.voucherDate });
          break;
        case 'voucherNumber':
          cols.push({ label: c.label || 'Voucher No.', value: (v) => v.voucherNumber });
          break;
        case 'voucherType':
          cols.push({ label: c.label || 'Voucher Type', value: (v) => v.voucherType });
          break;
        case 'chequeRef':
          cols.push({ label: 'Cheque No.', value: (v) => v.chequeNo || '' });
          cols.push({ label: 'Reference / UTR', value: (v) => v.referenceNo || '' });
          break;
        case 'party':
          cols.push({
            label: c.label || 'Linked Party',
            value: (v) =>
              (v.supplierId ? supById.get(v.supplierId) : '') ||
              (v.customerId ? custById.get(v.customerId) : '') ||
              '',
          });
          break;
        case 'narration':
          cols.push({ label: c.label || 'Narration', value: (v) => v.narration });
          break;
        case 'totalDebit':
          cols.push({ label: 'Debit (Rs)', value: (v) => v.totalDebit.toFixed(2) });
          break;
        case 'totalCredit':
          cols.push({ label: 'Credit (Rs)', value: (v) => v.totalCredit.toFixed(2) });
          break;
        default:
          if (c.isCustom || c.key.startsWith('cf_')) {
            cols.push({
              key: c.key,
              label: c.label,
              value: (v) => getCustomFieldCsvValue(v.customFields, c.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('accounting_day_book', filteredDaybook, cols);
  };

  const handleExportLedgerCsv = () => {
    const accName = accountLedgerRows.acc
      ? `${accountLedgerRows.acc.code}_${accountLedgerRows.acc.accountName}`.replace(/[^a-zA-Z0-9_-]/g, '_')
      : 'ledger';
    const cols: CsvColumnDef<(typeof accountLedgerRows.rows)[number]>[] = [
      { label: 'Date', value: (r) => r.date },
      { label: 'Voucher No.', value: (r) => r.voucherNumber },
      { label: 'Particulars / Narration', value: (r) => r.narration },
      { label: 'Debit (Rs)', value: (r) => r.debit.toFixed(2) },
      { label: 'Credit (Rs)', value: (r) => r.credit.toFixed(2) },
      { label: 'Running Balance (Rs)', value: (r) => r.running.toFixed(2) },
    ];
    exportStructuredCsv(`ledger_${accName}`, accountLedgerRows.rows, cols);
  };

  const handleExportTrialBalanceCsv = () => {
    const accById = new Map(accounts.map((a) => [a.id, a]));
    type TrialRow = AccountingWorkspace['statements']['trialBalance'][number] & {
      customFields?: Record<string, unknown> | null;
    };
    const rows: TrialRow[] = (ws?.statements.trialBalance || []).map((r) => ({
      ...r,
      customFields: accById.get(r.id)?.customFields || null,
    }));
    const cols: CsvColumnDef<TrialRow>[] = [];
    for (const c of visibleCoaCols) {
      switch (c.key) {
        case 'code':
          cols.push({ label: c.label || 'Code', value: (r) => r.code });
          break;
        case 'accountName':
          cols.push({ label: c.label || 'Account Name', value: (r) => r.accountName });
          break;
        case 'accountGroup':
          cols.push({ label: c.label || 'Account Group', value: (r) => r.accountGroup });
          break;
        case 'subType':
          cols.push({ label: c.label || 'Sub-Type', value: (r) => r.subType });
          break;
        case 'closingDebit':
          cols.push({ label: 'Closing Debit (Rs)', value: (r) => r.closingDebit.toFixed(2) });
          break;
        case 'closingCredit':
          cols.push({ label: 'Closing Credit (Rs)', value: (r) => r.closingCredit.toFixed(2) });
          break;
        default:
          if (c.isCustom || c.key.startsWith('cf_')) {
            cols.push({
              key: c.key,
              label: c.label,
              value: (r) => getCustomFieldCsvValue(r.customFields, c.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('trial_balance', rows, cols);
  };

  const handleExportBrsCsv = () => {
    const cols: CsvColumnDef<VoucherRow>[] = [
      { label: 'Voucher Date', value: (v) => v.voucherDate },
      { label: 'Voucher No.', value: (v) => v.voucherNumber },
      { label: 'Cheque / UTR', value: (v) => v.chequeNo || v.referenceNo || '' },
      { label: 'Narration', value: (v) => v.narration },
      { label: 'Amount (Rs)', value: (v) => v.totalDebit.toFixed(2) },
      { label: 'Reconciliation Status', value: (v) => (v.bankReconciled ? 'Cleared' : 'Pending') },
      { label: 'Bank Clear Date', value: (v) => v.bankClearDate || '' },
    ];
    exportStructuredCsv('bank_reconciliation', brsVouchers, cols);
  };

  if (loading && !ws) {
    return (
      <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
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
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Accounting, Purchases &amp; Financial Statements
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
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
                setAcctCustomFields({});
                setNewAcct({
                  code: '',
                  accountName: '',
                  accountGroup: 'Expense',
                  subType: 'DirectExpense',
                  expenseClassification: 'direct_operating',
                  openingBalance: '0',
                  openingSide: 'Dr',
                });
                setShowNewAccountModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
              <span>Add Ledger</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportTallyXml}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
            <span>Export to Tally XML</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-800 rounded-lg">
        {[
          { id: 'saved_bills', label: 'Bills & Freight Invoices Register' },
          { id: 'owner_statements', label: 'Owner Statements Register' },
          { id: 'invoices', label: 'Freight Tax Invoices' },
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
              tab === t.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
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
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ================= SAVED FREIGHT BILLS REGISTER ================= */}
      {tab === 'saved_bills' && (
        <FreightBillsRegisterPanel
          companyId={erp?.activeCompany.id}
          company={erp?.activeCompany || null}
          customers={customers}
          vehicles={vehicles}
          lrs={lrs}
          canWrite={canWrite}
          onBillsChanged={loadWorkspace}
        />
      )}

      {/* ================= OWNER STATEMENTS REGISTER ================= */}
      {tab === 'owner_statements' && (
        <OwnerStatementsPanel
          companyId={erp?.activeCompany.id}
          company={erp?.activeCompany || null}
          vehicles={vehicles}
          canWrite={canWrite}
        />
      )}

      {/* ================= TAB 0: FREIGHT TAX INVOICES & BILLING ================= */}
      {tab === 'invoices' && (
        <div className="space-y-5">
          {/* Company Billing Profile Banner */}
          <div className="p-4 rounded-xl bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ReceiptIndianRupee className="w-4 h-4 text-blue-300" />
                <span className="text-[11px] font-mono text-blue-200 uppercase tracking-wider">
                  Transport Freight Billing · SAC 9965 (GTA)
                </span>
              </div>
              <h2 className="text-lg font-bold tracking-tight text-white uppercase">
                {erp?.activeCompany.name}
              </h2>
              <div className="text-xs text-slate-300 leading-snug">
                {erp?.activeCompany.address ? `${erp.activeCompany.address}, ` : ''}{erp?.activeCompany.city} {erp?.activeCompany.state} - {erp?.activeCompany.pincode}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 pt-1 font-mono">
                <span>GSTIN: <strong className="text-white">{erp?.activeCompany.gstin || 'UNREGISTERED'}</strong></span>
                <span>PAN: <strong className="text-white">{erp?.activeCompany.pan || 'N/A'}</strong></span>
                <span>Ph: <strong className="text-white">{erp?.activeCompany.phone || 'N/A'}</strong></span>
              </div>
            </div>

            <div className="bg-white/10 rounded-lg p-3 border border-white/15 text-xs space-y-1 sm:min-w-[240px]">
              <div className="text-[11px] font-semibold text-blue-200 uppercase">Active Invoice Series</div>
              <div className="font-mono text-base font-bold text-white">
                {erp?.activeCompany.invoicePrefix}{erp?.activeCompany.invoiceNextNumber}
              </div>
              <div className="text-[11px] text-slate-300">
                Default GST Rate: <strong className="text-white">{erp?.activeCompany.defaultGstRate || '5.00'}%</strong>
              </div>
            </div>
          </div>

          {/* Generate Bill from Single LR (Auto-selects Consignor as Billing Customer) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Generate Tax Invoice from LR
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Selecting an LR automatically fetches its Consignor and selects the matching Billing Customer (manual override allowed).
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <DynamicFieldsGrid
                config={billingTemplate.entryConfig}
                moduleKey="billing"
                customFields={billCustomFields}
                standardValues={{ selectedBillLrId, billCustomerId }}
                onCustomFieldChange={(key, val) => setBillCustomFields((prev) => ({ ...prev, [key]: val }))}
                onStandardFieldChange={(key, val) => {
                  if (key === 'selectedBillLrId') setSelectedBillLrId(String(val ?? ''));
                  if (key === 'billCustomerId') setBillCustomerId(String(val ?? ''));
                }}
                onBatchValuesChange={({ standardPatch, customPatch }) => {
                  if (standardPatch) {
                    if (standardPatch.selectedBillLrId !== undefined) setSelectedBillLrId(standardPatch.selectedBillLrId);
                    if (standardPatch.billCustomerId !== undefined) setBillCustomerId(standardPatch.billCustomerId);
                  }
                  if (customPatch && Object.keys(customPatch).length > 0) {
                    setBillCustomFields((prev) => ({ ...prev, ...customPatch }));
                  }
                }}
                renderField={({ field }) => {
                  switch (field.key) {
                    case 'selectedBillLrId':
                      return (
                        <SearchableSelect
                          compact
                          options={invoiceLrOptions}
                          value={selectedBillLrId}
                          onChange={handleSelectBillLr}
                          placeholder={field.placeholder || 'Type LR No or Consignor name (2+ chars)...'}
                        />
                      );
                    case 'billCustomerId':
                      return (
                        <SearchableSelect
                          compact
                          options={invoiceCustomerOptions}
                          value={billCustomerId}
                          onChange={(val) => {
                            setBillCustomerId(val);
                            setBillAutoNote('Manually selected Billing Customer from Customer Master.');
                          }}
                          placeholder={field.placeholder || 'Select Billing Customer...'}
                          canQuickAdd={canQuickAddMaster}
                          onQuickAdd={(q) =>
                            setQuickAddTarget({
                              kind: 'customer',
                              field: 'billCustomerId',
                              searchText: q,
                            })
                          }
                          quickAddTitle="Quick Add Billing Customer"
                        />
                      );
                    default:
                      return null;
                  }
                }}
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!selectedBillLrId || !billCustomerId}
                  onClick={() => {
                    const chosenLr = lrs.find((l) => String(l.id) === selectedBillLrId);
                    const chosenCust = customers.find((c) => String(c.id) === billCustomerId);
                    if (chosenLr && chosenCust) {
                      setInvoicePrintLayoutMode('gst_invoice');
                      openInvoiceForCustomer(chosenCust, [chosenLr]);
                    }
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] disabled:opacity-45 text-white text-xs font-semibold rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Generate Bill</span>
                </button>
              </div>
            </div>

            {billAutoNote && (
              <div className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md px-3 py-2">
                {billAutoNote}
              </div>
            )}
          </div>

          {/* Customer Freight Invoicing Register */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/60">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Customer Billing &amp; Freight Invoices
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Generate official GST Tax Invoices from LR records. Automatically reads Transporter Name, Address, Phone, and GSTIN.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Filter customer or GSTIN..."
                  value={invoiceCustomerFilter}
                  onChange={(e) => setInvoiceCustomerFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
                <ListColumnCustomizer moduleKey="billing" />
                <button
                  type="button"
                  onClick={handleExportBillingCsv}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                  <tr>
                    {visibleBillingCols.map((col, idx) => (
                      <th
                        key={col.key}
                        className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                          col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {customers.length === 0 ? (
                    <tr>
                      <td colSpan={visibleBillingCols.length + 1} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        No customer accounts found. Add customers under Master Management.
                      </td>
                    </tr>
                  ) : (
                    filteredBillingCustomers.map((c) => {
                      const custLrs = lrs.filter((l) => l.customerId === c.id);
                      const freightSum = custLrs.reduce((s, l) => s + Number(l.totalFreight || 0), 0);
                      const gstSum = custLrs.reduce((s, l) => s + Number(l.gstAmount || 0), 0);
                      const totalVal = freightSum + gstSum;

                      return (
                        <tr key={c.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                          {visibleBillingCols.map((col, idx) => {
                            const pad = idx === 0 ? 'px-4' : 'px-3';
                            switch (col.key) {
                              case 'customerName':
                                return (
                                  <td key={col.key} className={`py-3 ${pad}`}>
                                    <div className="font-semibold text-slate-900 dark:text-slate-100">{c.customerName}</div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                                      {c.billingAddress || c.address || 'Address on file'}
                                    </div>
                                  </td>
                                );
                              case 'gstin':
                                return (
                                  <td key={col.key} className={`py-3 ${pad} font-mono text-slate-700 dark:text-slate-300`}>
                                    {c.gstin || 'Unregistered'}
                                  </td>
                                );
                              case 'tripCount':
                                return (
                                  <td key={col.key} className={`py-3 ${pad} text-right font-mono font-medium text-slate-800 dark:text-slate-200`}>
                                    {custLrs.length} LRs
                                  </td>
                                );
                              case 'taxableFreight':
                                return (
                                  <td key={col.key} className={`py-3 ${pad} text-right font-mono text-slate-800 dark:text-slate-200`}>
                                    {formatINRDecimals(freightSum)}
                                  </td>
                                );
                              case 'gstAmount':
                                return (
                                  <td key={col.key} className={`py-3 ${pad} text-right font-mono text-slate-600 dark:text-slate-400`}>
                                    {formatINRDecimals(gstSum)}
                                  </td>
                                );
                              case 'totalValue':
                                return (
                                  <td key={col.key} className={`py-3 ${pad} text-right font-mono font-bold text-blue-900 dark:text-blue-400`}>
                                    {formatINRDecimals(totalVal)}
                                  </td>
                                );
                              case 'contact':
                                return (
                                  <td key={col.key} className={`py-3 ${pad} font-mono text-slate-600 dark:text-slate-400`}>
                                    {c.mobile || '-'}
                                  </td>
                                );
                              default:
                                return (
                                  <td
                                    key={col.key}
                                    className={`py-3 ${pad} text-slate-700 dark:text-slate-300 ${
                                      col.align === 'right'
                                        ? 'text-right font-mono tabular-nums'
                                        : col.align === 'center'
                                        ? 'text-center'
                                        : ''
                                    }`}
                                  >
                                    {formatCustomFieldCellValue(
                                      c.customFields?.[col.key],
                                      undefined,
                                      c.customFields?.[`${col.key}__label`]
                                    )}
                                  </td>
                                );
                            }
                          })}
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                openInvoiceForCustomer(
                                  c,
                                  custLrs.length > 0
                                    ? custLrs
                                    : [
                                        {
                                          id: 9999,
                                          lrNumber: `${erp?.activeCompany.lrPrefix || 'LR'}-SAMPLE`,
                                          lrDate: todayIso(),
                                          vehicleId: vehicles[0]?.id || 1,
                                          loadingStation: 'Loading Depot',
                                          destinationStation: 'Destination Hub',
                                          productName: 'General Goods & Freight Cargo',
                                          netWeight: '25.500',
                                          freightRate: '1200',
                                          totalFreight: '30600.00',
                                          gstRate: '5',
                                          gstAmount: '1530.00',
                                        },
                                      ]
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white font-semibold rounded-md cursor-pointer transition-colors shadow-xs whitespace-nowrap shrink-0"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>Print Tax Invoice</span>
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
        </div>
      )}

      {/* ================= TAB 1: PURCHASE BILLS ENTRY & REGISTER ================= */}
      {tab === 'purchase' && (
        <div className="space-y-5">
          {canWrite && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex items-center gap-2">
                  <ReceiptIndianRupee className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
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
                      className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPurchaseForm((v) => !v)}
                    className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {showPurchaseForm ? 'Collapse' : '+ New Purchase Bill'}
                  </button>
                </div>
              </div>

              {showPurchaseForm && (
                <form onSubmit={handleSavePurchaseBill} className="p-5 space-y-4 text-xs [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100">
                  <DynamicFieldsGrid
                    config={editingPbId ? purchaseTemplate.editConfig : purchaseTemplate.entryConfig}
                    moduleKey="purchase_bill"
                    customFields={pbCustomFields}
                    standardValues={{
                      supplierId: pbSupplierId,
                      vendorBillNo: pbVendorBillNo,
                      expenseAccountId: pbExpenseAcctId,
                      billDate: pbBillDate,
                      dueDate: pbDueDate,
                      vehicleId: pbVehicleId,
                      gstMode: pbGstMode,
                      tdsRate: pbTdsRate,
                      otherCharges: pbOtherCharges,
                      remarks: pbRemarks,
                    }}
                    onCustomFieldChange={(key, val) =>
                      setPbCustomFields((prev) => ({ ...prev, [key]: val }))
                    }
                    onStandardFieldChange={(key, val) => {
                      const s = String(val ?? '');
                      if (key === 'vendorBillNo') setPbVendorBillNo(s);
                      else if (key === 'billDate') setPbBillDate(s);
                      else if (key === 'dueDate') setPbDueDate(s);
                      else if (key === 'tdsRate') setPbTdsRate(s);
                      else if (key === 'otherCharges') setPbOtherCharges(s);
                      else if (key === 'remarks') setPbRemarks(s);
                    }}
                    onBatchValuesChange={({ standardPatch, customPatch }) => {
                      if (standardPatch) {
                        if (standardPatch.vendorBillNo !== undefined) setPbVendorBillNo(standardPatch.vendorBillNo);
                        if (standardPatch.billDate !== undefined) setPbBillDate(standardPatch.billDate);
                        if (standardPatch.dueDate !== undefined) setPbDueDate(standardPatch.dueDate);
                        if (standardPatch.tdsRate !== undefined) setPbTdsRate(standardPatch.tdsRate);
                        if (standardPatch.otherCharges !== undefined) setPbOtherCharges(standardPatch.otherCharges);
                        if (standardPatch.remarks !== undefined) setPbRemarks(standardPatch.remarks);
                      }
                      if (customPatch && Object.keys(customPatch).length > 0) {
                        setPbCustomFields((prev) => ({ ...prev, ...customPatch }));
                      }
                    }}
                    onValidationStateChange={({ blockErrors }) => setPbCondBlockErrors(blockErrors)}
                    renderField={({ field }) => {
                      switch (field.key) {
                        case 'supplierId':
                          return (
                            <SearchableSelect
                              compact
                              required={field.required}
                              options={supplierOptions}
                              value={pbSupplierId}
                              onChange={handleSelectPurchaseVendor}
                              placeholder={field.placeholder || 'Select Supplier / Spare Vendor / Fuel Pump...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'supplier',
                                  field: 'pbSupplierId',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Supplier / Vendor"
                            />
                          );
                        case 'vendorBillNo':
                          return (
                            <input
                              type="text"
                              required={field.required}
                              value={pbVendorBillNo}
                              onChange={(e) => setPbVendorBillNo(e.target.value)}
                              placeholder={field.placeholder || 'INV-SUP-2041'}
                              className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono uppercase"
                            />
                          );
                        case 'expenseAccountId':
                          return (
                            <SearchableSelect
                              compact
                              options={expenseAccountOptions}
                              value={pbExpenseAcctId || (defaultPurchaseExpAccount ? String(defaultPurchaseExpAccount.id) : '')}
                              onChange={setPbExpenseAcctId}
                              placeholder={field.placeholder || 'Select Expense Account'}
                              canQuickAdd={canQuickAddAccount}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'account',
                                  field: 'pbExpenseAcctId',
                                  defaultGroup: 'Expense',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Expense Ledger"
                            />
                          );
                        case 'billDate':
                          return (
                            <input
                              type="date"
                              required={field.required}
                              value={pbBillDate}
                              onChange={(e) => setPbBillDate(e.target.value)}
                              className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                            />
                          );
                        case 'dueDate':
                          return (
                            <input
                              type="date"
                              required={field.required}
                              value={pbDueDate}
                              onChange={(e) => setPbDueDate(e.target.value)}
                              className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                            />
                          );
                        case 'vehicleId':
                          return (
                            <SearchableSelect
                              compact
                              options={vehicleOptions}
                              value={pbVehicleId}
                              onChange={handleSelectPurchaseVehicle}
                              placeholder={field.placeholder || 'Common / Specific Vehicle'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'vehicle',
                                  field: 'pbVehicleId',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Vehicle"
                            />
                          );
                        case 'gstMode':
                          return (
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
                          );
                        case 'tdsRate':
                          return (
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              value={pbTdsRate}
                              onChange={(e) => setPbTdsRate(e.target.value)}
                              className="w-full px-2 py-1.5 border border-slate-300 rounded-md font-mono text-right"
                            />
                          );
                        case 'remarks':
                          return (
                            <input
                              type="text"
                              value={pbRemarks}
                              onChange={(e) => setPbRemarks(e.target.value)}
                              placeholder={field.placeholder || 'Purchase remarks / challan reference'}
                              className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                            />
                          );
                        default:
                          return null;
                      }
                    }}
                  />

                  {/* Line Items */}
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                    <table className="w-full text-xs text-left tabular-nums">
                      <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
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
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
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
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 rounded font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Item Line</span>
                      </button>
                      <div className="font-mono text-xs flex flex-wrap gap-4 tabular-nums text-slate-700 dark:text-slate-300">
                        <span>
                          Subtotal: <strong>{formatINRDecimals(pbCalc.subtotal)}</strong>
                        </span>
                        <span>
                          Input GST: <strong>{formatINRDecimals(pbCalc.totalGst)}</strong>
                        </span>
                        <span>
                          TDS: <strong>-{formatINRDecimals(pbCalc.tdsAmount)}</strong>
                        </span>
                        <span className="text-blue-700 dark:text-blue-400">
                          Net Payable: <strong>{formatINRDecimals(pbCalc.netPayable)}</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold whitespace-nowrap">
                        <Camera className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                        <span>{pbAttachDocId ? `Attached: ${pbAttachFileName}` : 'Upload Bill Photo/PDF'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,application/pdf"
                          className="hidden"
                          onChange={(e) => void handleUploadBillScan(e)}
                        />
                      </label>
                    </div>
                    <div className="flex justify-end gap-2">
                      {editingPbId && (
                        <button
                          type="button"
                          onClick={resetPurchaseBillForm}
                          className="px-4 py-2 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-5 py-2 bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white font-semibold rounded-lg disabled:opacity-60 whitespace-nowrap cursor-pointer"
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
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">Purchase Bills Register</h3>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any Purchase Bill row to inspect line items, attached scan, or make payment
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={pbSearch}
                    onChange={(e) => setPbSearch(e.target.value)}
                    placeholder="Search bill / supplier..."
                    className="pl-8 pr-3 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg w-48"
                  />
                </div>
                {(['All', 'Pending', 'Partial', 'Paid'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPbStatusFilter(st)}
                    className={`px-2.5 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                      pbStatusFilter === st
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {st}
                  </button>
                ))}
                <ListColumnCustomizer moduleKey="purchase_bill" />
                <button
                  type="button"
                  onClick={handleExportPurchaseCsv}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    {visiblePurchaseCols.map((col) => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-3 font-semibold ${
                          col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                    <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredPurchaseBills.length === 0 ? (
                    <tr>
                      <td colSpan={visiblePurchaseCols.length + 1} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        No purchase bills recorded yet. Use the form above or AI OCR Scan to book a supplier bill.
                      </td>
                    </tr>
                  ) : (
                    filteredPurchaseBills.map((pb) => {
                      const sup = suppliers.find((s) => s.id === pb.supplierId);
                      const veh = vehicles.find((v) => v.id === pb.vehicleId);
                      const expAcct = accounts.find((a) => a.id === pb.expenseAccountId);
                      const due = Math.max(0, Math.round((pb.netPayable - pb.paidAmount) * 100) / 100);
                      return (
                        <tr
                          key={pb.id}
                          onClick={() => setSelectedPurchaseBill(pb)}
                          className="hover:bg-blue-50/30 dark:hover:bg-slate-800/50 cursor-pointer"
                        >
                          {visiblePurchaseCols.map((col) => {
                            switch (col.key) {
                              case 'billNumber':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400">
                                    {pb.billNumber}
                                  </td>
                                );
                              case 'billDate':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">
                                    {formatDateIN(pb.billDate)}
                                  </td>
                                );
                              case 'supplier':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                                    {sup?.supplierName || `Supplier #${pb.supplierId}`}
                                  </td>
                                );
                              case 'vendorInvVehicle':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                                    {pb.vendorBillNo} {veh ? `· ${veh.registrationNumber}` : ''}
                                  </td>
                                );
                              case 'expenseAccount':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                                    {expAcct ? `${expAcct.code} — ${expAcct.accountName}` : '-'}
                                  </td>
                                );
                              case 'netPayable':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                                    {formatINRDecimals(pb.netPayable)}
                                  </td>
                                );
                              case 'paidAmount':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                                    {formatINRDecimals(pb.paidAmount)}
                                  </td>
                                );
                              case 'balanceDue':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 text-right font-mono font-semibold text-red-700 dark:text-red-400">
                                    {formatINRDecimals(due)}
                                  </td>
                                );
                              case 'paymentStatus':
                                return (
                                  <td key={col.key} className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200">
                                    {pb.paymentStatus}
                                  </td>
                                );
                              default:
                                return (
                                  <td
                                    key={col.key}
                                    className={`py-2.5 px-3 text-slate-700 dark:text-slate-300 ${
                                      col.align === 'right'
                                        ? 'text-right font-mono tabular-nums'
                                        : col.align === 'center'
                                        ? 'text-center'
                                        : ''
                                    }`}
                                  >
                                    {formatCustomFieldCellValue(
                                      pb.customFields?.[col.key],
                                      undefined,
                                      pb.customFields?.[`${col.key}__label`]
                                    )}
                                  </td>
                                );
                            }
                          })}
                          <td
                            className="py-2.5 px-3 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => startEditPurchaseBill(pb)}
                                className="p-1 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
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
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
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
                      setVoucherCustomFields({});
                    }}
                    className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <DynamicFieldsGrid
                config={editingVoucherId ? voucherTemplate.editConfig : voucherTemplate.entryConfig}
                moduleKey="voucher_entry"
                customFields={voucherCustomFields}
                standardValues={{
                  voucherType: vType,
                  voucherDate: vDate,
                  amount: vAmount,
                  paymentSupplierId,
                  drAccountId,
                  crAccountId,
                  referenceNo: vRef,
                  chequeNo: vChequeNo,
                  narration: vNarration,
                }}
                onCustomFieldChange={(key, val) =>
                  setVoucherCustomFields((prev) => ({ ...prev, [key]: val }))
                }
                onStandardFieldChange={(key, val) => {
                  const s = String(val ?? '');
                  if (key === 'voucherDate') setVDate(s);
                  else if (key === 'amount') setVAmount(s);
                  else if (key === 'referenceNo') setVRef(s);
                  else if (key === 'chequeNo') setVChequeNo(s);
                  else if (key === 'narration') setVNarration(s);
                }}
                onBatchValuesChange={({ standardPatch, customPatch }) => {
                  if (standardPatch) {
                    if (standardPatch.voucherDate !== undefined) setVDate(standardPatch.voucherDate);
                    if (standardPatch.amount !== undefined) setVAmount(standardPatch.amount);
                    if (standardPatch.referenceNo !== undefined) setVRef(standardPatch.referenceNo);
                    if (standardPatch.chequeNo !== undefined) setVChequeNo(standardPatch.chequeNo);
                    if (standardPatch.narration !== undefined) setVNarration(standardPatch.narration);
                  }
                  if (customPatch && Object.keys(customPatch).length > 0) {
                    setVoucherCustomFields((prev) => ({ ...prev, ...customPatch }));
                  }
                }}
                onValidationStateChange={({ blockErrors }) => setVoucherCondBlockErrors(blockErrors)}
                renderField={({ field }) => {
                  switch (field.key) {
                    case 'voucherType':
                      return (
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
                      );
                    case 'voucherDate':
                      return (
                        <input
                          type="date"
                          required={field.required}
                          value={vDate}
                          onChange={(e) => setVDate(e.target.value)}
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                        />
                      );
                    case 'amount':
                      return (
                        <input
                          type="number"
                          step="0.01"
                          required={field.required}
                          value={vAmount}
                          onChange={(e) => setVAmount(e.target.value)}
                          placeholder={field.placeholder || '0.00'}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md text-right"
                        />
                      );
                    case 'paymentSupplierId':
                      if (vType !== 'Payment') return null;
                      return (
                        <SearchableSelect
                          options={supplierOptions}
                          value={paymentSupplierId}
                          onChange={(val) => {
                            setPaymentSupplierId(val);
                            setBillAllocMap({});
                            const sup = suppliers.find((s) => String(s.id) === val);
                            const activeVchCfg =
                              editingVoucherId && !voucherTemplate.syncEditWithEntry
                                ? voucherTemplate.editConfig
                                : voucherTemplate.entryConfig;
                            const { formPatch, customFieldsPatch } = applyBuiltinAutoFillRules({
                              rules: activeVchCfg.autoFillRules,
                              triggerField: 'supplierId',
                              sourceRecord: sup ? (sup as unknown as Record<string, unknown>) : null,
                              currentFormValues: { narration: vNarration, referenceNo: vRef },
                              currentCustomFields: voucherCustomFields,
                            });
                            if (formPatch.narration) setVNarration(formPatch.narration);
                            if (formPatch.referenceNo) setVRef(formPatch.referenceNo);
                            if (Object.keys(customFieldsPatch).length > 0) {
                              setVoucherCustomFields((prev) => ({ ...prev, ...customFieldsPatch }));
                            }
                          }}
                          placeholder={field.placeholder || 'Optional: Filter supplier bills'}
                          canQuickAdd={canQuickAddMaster}
                          onQuickAdd={(q) =>
                            setQuickAddTarget({
                              kind: 'supplier',
                              field: 'paymentSupplierId',
                              searchText: q,
                            })
                          }
                          quickAddTitle="Quick Add Supplier"
                        />
                      );
                    case 'drAccountId':
                      return (
                        <SearchableSelect
                          required={field.required}
                          options={accountOptions}
                          value={drAccountId}
                          onChange={setDrAccountId}
                          placeholder={field.placeholder || 'Select Debit Account'}
                          canQuickAdd={canQuickAddAccount}
                          onQuickAdd={(q) =>
                            setQuickAddTarget({
                              kind: 'account',
                              field: 'drAccountId',
                              defaultGroup: 'Expense',
                              searchText: q,
                            })
                          }
                          quickAddTitle="Quick Add Ledger Account"
                        />
                      );
                    case 'crAccountId':
                      return (
                        <SearchableSelect
                          required={field.required}
                          options={accountOptions}
                          value={crAccountId}
                          onChange={setCrAccountId}
                          placeholder={field.placeholder || 'Select Credit Account'}
                          canQuickAdd={canQuickAddAccount}
                          onQuickAdd={(q) =>
                            setQuickAddTarget({
                              kind: 'account',
                              field: 'crAccountId',
                              defaultGroup: 'Asset',
                              searchText: q,
                            })
                          }
                          quickAddTitle="Quick Add Ledger Account"
                        />
                      );
                    case 'chequeNo':
                      return (
                        <input
                          type="text"
                          value={vChequeNo}
                          onChange={(e) => setVChequeNo(e.target.value)}
                          placeholder={field.placeholder || 'CHQ-001425'}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      );
                    case 'referenceNo':
                      return (
                        <input
                          type="text"
                          value={vRef}
                          onChange={(e) => setVRef(e.target.value)}
                          placeholder={field.placeholder || 'UTR / NEFT / Bill Ref'}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      );
                    case 'narration':
                      return (
                        <input
                          type="text"
                          required={field.required}
                          value={vNarration}
                          onChange={(e) => setVNarration(e.target.value)}
                          placeholder={field.placeholder || 'Narration / particulars'}
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                        />
                      );
                    default:
                      return null;
                  }
                }}
              />

              {vType === 'Payment' && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50/50 dark:bg-slate-950/60">
                  <div className="px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Refer Pending Purchase Bills ({pendingPurchaseBillsForVoucher.length} unpaid)
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Check bills to allocate payment &amp; auto-fill Dr Vendor Payable
                    </span>
                  </div>
                  {pendingPurchaseBillsForVoucher.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                      No pending purchase bills for selected filter.
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto">
                      <table className="w-full text-xs text-left tabular-nums bg-white dark:bg-slate-900">
                        <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 sticky top-0">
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
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {pendingPurchaseBillsForVoucher.slice(0, 60).map((pb) => {
                            const due = Math.max(0, Math.round((pb.netPayable - pb.paidAmount) * 100) / 100);
                            const cfg = billAllocMap[pb.id] || { selected: false, amount: String(due) };
                            const supName =
                              suppliers.find((s) => s.id === pb.supplierId)?.supplierName ||
                              `Supplier #${pb.supplierId}`;
                            return (
                              <tr key={pb.id} className={cfg.selected ? 'bg-blue-50/60 dark:bg-blue-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}>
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
                                <td className="py-2 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400">
                                  {pb.billNumber}
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">{formatDateIN(pb.billDate)}</td>
                                <td className="py-2 px-3 truncate max-w-[180px] text-slate-800 dark:text-slate-200">{supName}</td>
                                <td className="py-2 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                                  {formatINRDecimals(pb.netPayable)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-semibold text-red-700 dark:text-red-400">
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
                                    className="w-28 px-2 py-1 text-right font-mono border border-slate-300 dark:border-slate-700 rounded disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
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

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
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
                      setVoucherCustomFields({});
                    }}
                    className="px-4 py-2 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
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
                  className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-600 dark:hover:border-blue-500 rounded-lg p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {a.code} · {a.subType}
                  </div>
                  <div className="font-display font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{a.accountName}</div>
                  <div className="font-mono font-bold text-lg text-blue-700 dark:text-blue-400 mt-2 tabular-nums">
                    {formatINRDecimals(a.netSigned)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Click to inspect ledger &rarr;</div>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* ================= TAB 3: DAY BOOK ================= */}
      {tab === 'daybook' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Accounting Day Book ({filteredDaybook.length} vouchers)
              </h2>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any voucher row to inspect Debit/Credit lines, Cheque No &amp; Purchase Bill links
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={daybookSearch}
                  onChange={(e) => setDaybookSearch(e.target.value)}
                  placeholder="Search voucher / narration..."
                  className="pl-8 pr-3 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg w-52"
                />
              </div>
              <select
                value={daybookTypeFilter}
                onChange={(e) => setDaybookTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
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
              <ListColumnCustomizer moduleKey="voucher_entry" />
              <button
                type="button"
                onClick={handleExportDaybookCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  {visibleDaybookCols.map((col) => (
                    <th
                      key={col.key}
                      className={`py-2.5 px-3 font-semibold ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2.5 px-3 font-semibold text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredDaybook.length === 0 ? (
                  <tr>
                    <td colSpan={visibleDaybookCols.length + 1} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      No vouchers posted yet. Create a Purchase Bill or Double-Entry Voucher to see entries here.
                    </td>
                  </tr>
                ) : (
                  filteredDaybook.slice(0, 250).map((v) => {
                    const sup = v.supplierId ? suppliers.find((s) => s.id === v.supplierId) : null;
                    const cust = v.customerId ? customers.find((c) => c.id === v.customerId) : null;
                    return (
                      <tr
                        key={v.id}
                        onClick={() => setSelectedVoucher(v)}
                        className="hover:bg-blue-50/30 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        {visibleDaybookCols.map((col) => {
                          switch (col.key) {
                            case 'voucherDate':
                              return (
                                <td key={col.key} className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">
                                  {formatDateIN(v.voucherDate)}
                                </td>
                              );
                            case 'voucherNumber':
                              return (
                                <td key={col.key} className="py-2 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400">
                                  {v.voucherNumber}
                                </td>
                              );
                            case 'voucherType':
                              return (
                                <td key={col.key} className="py-2 px-3 text-slate-800 dark:text-slate-200">
                                  {v.voucherType}
                                </td>
                              );
                            case 'chequeRef':
                              return (
                                <td key={col.key} className="py-2 px-3 font-mono text-slate-600 dark:text-slate-400">
                                  {v.chequeNo || v.referenceNo || '-'}
                                </td>
                              );
                            case 'party':
                              return (
                                <td key={col.key} className="py-2 px-3 text-slate-700 dark:text-slate-300">
                                  {sup?.supplierName || cust?.customerName || '-'}
                                </td>
                              );
                            case 'narration':
                              return (
                                <td key={col.key} className="py-2 px-3 text-slate-700 dark:text-slate-300 max-w-md truncate">
                                  {v.narration}
                                </td>
                              );
                            case 'totalDebit':
                              return (
                                <td key={col.key} className="py-2 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                                  {formatINRDecimals(v.totalDebit)}
                                </td>
                              );
                            case 'totalCredit':
                              return (
                                <td key={col.key} className="py-2 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                                  {formatINRDecimals(v.totalCredit)}
                                </td>
                              );
                            default:
                              return (
                                <td
                                  key={col.key}
                                  className={`py-2 px-3 text-slate-700 dark:text-slate-300 ${
                                    col.align === 'right'
                                      ? 'text-right font-mono tabular-nums'
                                      : col.align === 'center'
                                      ? 'text-center'
                                      : ''
                                  }`}
                                >
                                  {formatCustomFieldCellValue(
                                    v.customFields?.[col.key],
                                    undefined,
                                    v.customFields?.[`${col.key}__label`]
                                  )}
                                </td>
                              );
                          }
                        })}
                        <td
                          className="py-2 px-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canWrite && !v.bankReconciled && (
                            <button
                              type="button"
                              onClick={() => startEditVoucher(v)}
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit voucher"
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
      )}

      {/* ================= TAB 4: LEDGERS ================= */}
      {tab === 'ledger' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                General &amp; Party Control Ledger
              </h2>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any transaction row to inspect full balanced voucher
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-80">
                <SearchableSelect
                  compact
                  allowEmpty={false}
                  options={accountOptions}
                  value={selectedAccountId || (accounts[0] ? String(accounts[0].id) : '')}
                  onChange={setSelectedAccountId}
                  placeholder="Search ledger account..."
                  canQuickAdd={canQuickAddAccount}
                  onQuickAdd={(q) =>
                    setQuickAddTarget({
                      kind: 'account',
                      field: 'selectedAccountId',
                      defaultGroup: 'Expense',
                      searchText: q,
                    })
                  }
                  quickAddTitle="Quick Add Ledger Account"
                />
              </div>
              <button
                type="button"
                onClick={handleExportLedgerCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Voucher</th>
                  <th className="py-2.5 px-3 font-semibold">Particulars</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Debit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Credit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Running Bal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {accountLedgerRows.acc && (
                  <tr className="bg-slate-50/60 dark:bg-slate-950/60 font-medium text-slate-800 dark:text-slate-200">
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
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-slate-700 dark:text-slate-300"
                  >
                    <td className="py-2 px-3 font-mono">{formatDateIN(r.date)}</td>
                    <td className="py-2 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400">
                      {r.voucherNumber}
                    </td>
                    <td className="py-2 px-3">{r.narration}</td>
                    <td className="py-2 px-3 text-right font-mono">
                      {r.debit ? formatINRDecimals(r.debit) : '-'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {r.credit ? formatINRDecimals(r.credit) : '-'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/60">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Trial Balance &amp; Chart of Accounts ({statements.trialBalance.length} ledgers)
              </h2>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any account row to drill down into its Ledger Statement
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ListColumnCustomizer moduleKey="chart_of_accounts" />
              <button
                type="button"
                onClick={handleExportTrialBalanceCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  {visibleCoaCols.map((col) => (
                    <th
                      key={col.key}
                      className={`py-2.5 px-3 font-semibold ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2.5 px-3 font-semibold">Expense Class</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {statements.trialBalance.map((row) => {
                  const fullAcc = accounts.find((a) => a.id === row.id);
                  return (
                    <tr
                      key={row.id}
                      onClick={() => {
                        setSelectedAccountId(String(row.id));
                        setTab('ledger');
                      }}
                      className="hover:bg-blue-50/30 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      {visibleCoaCols.map((col) => {
                        switch (col.key) {
                          case 'code':
                            return (
                              <td key={col.key} className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">
                                {row.code}
                              </td>
                            );
                          case 'accountName':
                            return (
                              <td key={col.key} className="py-2 px-3 font-medium text-blue-700 dark:text-blue-400">
                                {row.accountName}
                              </td>
                            );
                          case 'accountGroup':
                            return (
                              <td key={col.key} className="py-2 px-3 text-slate-500 dark:text-slate-400">
                                {row.accountGroup}
                              </td>
                            );
                          case 'subType':
                            return (
                              <td key={col.key} className="py-2 px-3 text-slate-500 dark:text-slate-400">
                                {row.subType}
                              </td>
                            );
                          case 'closingDebit':
                            return (
                              <td key={col.key} className="py-2 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                                {row.closingDebit ? formatINRDecimals(row.closingDebit) : '-'}
                              </td>
                            );
                          case 'closingCredit':
                            return (
                              <td key={col.key} className="py-2 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                                {row.closingCredit ? formatINRDecimals(row.closingCredit) : '-'}
                              </td>
                            );
                          default:
                            return (
                              <td
                                key={col.key}
                                className={`py-2 px-3 text-slate-700 dark:text-slate-300 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums'
                                    : col.align === 'center'
                                    ? 'text-center'
                                    : ''
                                }`}
                              >
                                {formatCustomFieldCellValue(
                                  fullAcc?.customFields?.[col.key],
                                  undefined,
                                  fullAcc?.customFields?.[`${col.key}__label`]
                                )}
                              </td>
                            );
                        }
                      })}
                      <td
                        className="py-2 px-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {row.accountGroup === 'Expense' ? (
                          (() => {
                            const effectiveClass: 'direct_operating' | 'indirect_overhead' =
                              (row.expenseClassification ?? fullAcc?.expenseClassification) ===
                                'indirect_overhead' ||
                              ((row.expenseClassification ?? fullAcc?.expenseClassification) == null &&
                                row.subType === 'IndirectExpense')
                                ? 'indirect_overhead'
                                : 'direct_operating';
                            return canWrite ? (
                              <select
                                value={effectiveClass}
                                onChange={(e) =>
                                  handleChangeExpenseClassification(
                                    row.id,
                                    e.target.value as 'direct_operating' | 'indirect_overhead'
                                  )
                                }
                                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 cursor-pointer"
                                title="Classify as Direct Operating (Trip/Fleet) or Indirect Overhead (Office/Admin)"
                              >
                                <option value="direct_operating">Direct Operating</option>
                                <option value="indirect_overhead">Indirect Overhead</option>
                              </select>
                            ) : (
                              <span
                                className={`text-[11px] font-medium ${
                                  effectiveClass === 'direct_operating'
                                    ? 'text-blue-700 dark:text-blue-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {effectiveClass === 'direct_operating'
                                  ? 'Direct Operating'
                                  : 'Indirect Overhead'}
                              </span>
                            );
                          })()
                        ) : (
                          <span className="text-slate-400 dark:text-slate-600">—</span>
                        )}
                      </td>
                      <td
                        className="py-2 px-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canWrite && fullAcc && (
                          <button
                            type="button"
                            onClick={() => openEditAccountModal(fullAcc)}
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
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
              <tfoot className="bg-slate-50 dark:bg-slate-950 border-t-2 border-slate-300 dark:border-slate-700 font-bold text-slate-900 dark:text-slate-100">
                <tr>
                  {visibleCoaCols.map((col, idx) => {
                    if (col.key === 'closingDebit') {
                      return (
                        <td key={col.key} className="py-2.5 px-3 text-right font-mono">
                          {formatINRDecimals(statements.trialBalanceTotals.debit)}
                        </td>
                      );
                    }
                    if (col.key === 'closingCredit') {
                      return (
                        <td key={col.key} className="py-2.5 px-3 text-right font-mono">
                          {formatINRDecimals(statements.trialBalanceTotals.credit)}
                        </td>
                      );
                    }
                    return (
                      <td key={col.key} className="py-2.5 px-3">
                        {idx === 0 ? 'Total Trial Balance' : ''}
                      </td>
                    );
                  })}
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 6: PROFIT & LOSS ================= */}
      {tab === 'pnl' && (() => {
        const directExpenses = statements.profitAndLoss.expenses.filter((e) => {
          const acc = accounts.find((a) => a.id === e.id);
          const cls = e.expenseClassification ?? acc?.expenseClassification;
          if (cls) return cls !== 'indirect_overhead';
          return acc?.subType !== 'IndirectExpense';
        });
        const indirectExpenses = statements.profitAndLoss.expenses.filter((e) => {
          const acc = accounts.find((a) => a.id === e.id);
          const cls = e.expenseClassification ?? acc?.expenseClassification;
          if (cls) return cls === 'indirect_overhead';
          return acc?.subType === 'IndirectExpense';
        });
        const directTotal =
          statements.profitAndLoss.directOperatingExpense ??
          directExpenses.reduce((s, r) => s + r.amount, 0);
        const indirectTotal =
          statements.profitAndLoss.indirectOverheadExpense ??
          indirectExpenses.reduce((s, r) => s + r.amount, 0);
        const grossOperatingProfit =
          statements.profitAndLoss.grossOperatingProfit ??
          statements.profitAndLoss.totalIncome - directTotal;

        return (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 tabular-nums">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2">
                Expenses (Direct Operating vs. Indirect Overheads)
              </h3>
              <div className="space-y-1 text-xs">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400 pb-1">
                  Direct Operating Expenses (Trip &amp; Fleet)
                </div>
                {directExpenses.length === 0 ? (
                  <div className="py-1.5 text-slate-400 dark:text-slate-500">No direct operating expenses recorded.</div>
                ) : (
                  directExpenses.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => {
                        setSelectedAccountId(String(e.id));
                        setTab('ledger');
                      }}
                      className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer"
                    >
                      <span className="text-blue-700 dark:text-blue-400 font-medium">{e.accountName}</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatINRDecimals(e.amount)}</span>
                    </button>
                  ))
                )}
                <div className="flex justify-between pt-2 pb-3 font-semibold text-slate-800 dark:text-slate-200">
                  <span>Subtotal — Direct Operating</span>
                  <span className="font-mono">{formatINRDecimals(directTotal)}</span>
                </div>

                <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400 pt-2 pb-1 border-t border-slate-200 dark:border-slate-800">
                  Indirect / Office Overheads
                </div>
                {indirectExpenses.length === 0 ? (
                  <div className="py-1.5 text-slate-400 dark:text-slate-500">No indirect office overheads recorded.</div>
                ) : (
                  indirectExpenses.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => {
                        setSelectedAccountId(String(e.id));
                        setTab('ledger');
                      }}
                      className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer"
                    >
                      <span className="text-blue-700 dark:text-blue-400 font-medium">{e.accountName}</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatINRDecimals(e.amount)}</span>
                    </button>
                  ))
                )}
                <div className="flex justify-between pt-2 pb-2 font-semibold text-slate-800 dark:text-slate-200">
                  <span>Subtotal — Indirect Overheads</span>
                  <span className="font-mono">{formatINRDecimals(indirectTotal)}</span>
                </div>

                <div className="flex justify-between pt-3 border-t border-slate-300 dark:border-slate-700 font-bold text-sm text-slate-900 dark:text-slate-100">
                  <span>Total Expenses</span>
                  <span className="font-mono">{formatINRDecimals(statements.profitAndLoss.totalExpense)}</span>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2 mb-3">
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
                    className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer"
                  >
                    <span className="text-blue-700 dark:text-blue-400 font-medium">{i.accountName}</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatINRDecimals(i.amount)}</span>
                  </button>
                ))}
                <div className="flex justify-between pt-3 font-bold text-sm text-slate-900 dark:text-slate-100">
                  <span>Total Income</span>
                  <span className="font-mono">{formatINRDecimals(statements.profitAndLoss.totalIncome)}</span>
                </div>
                <div className="flex justify-between pt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <span>Gross Operating Profit (Income − Direct Operating)</span>
                  <span className="font-mono">{formatINRDecimals(grossOperatingProfit)}</span>
                </div>
                <div className="flex justify-between pt-3 border-t border-slate-300 dark:border-slate-700 font-bold text-base text-blue-700 dark:text-blue-400">
                  <span>Net Profit / (Loss)</span>
                  <span className="font-mono">{formatINRDecimals(statements.profitAndLoss.netProfit)}</span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================= TAB 7: BALANCE SHEET ================= */}
      {tab === 'balance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 tabular-nums">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2 mb-3">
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
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer text-slate-800 dark:text-slate-200"
                >
                  <span>{e.accountName}</span>
                  <span className="font-mono font-semibold">{formatINRDecimals(e.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between py-1.5 px-1 border-b border-slate-100 dark:border-slate-800/80 font-semibold text-blue-700 dark:text-blue-400">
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
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer"
                >
                  <span className="text-blue-700 dark:text-blue-400 font-medium">{l.accountName}</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatINRDecimals(l.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm text-slate-900 dark:text-slate-100">
                <span>Total Liabilities &amp; Equity</span>
                <span className="font-mono">
                  {formatINRDecimals(statements.balanceSheet.totalLiabilitiesAndEquity)}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2 mb-3">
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
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer"
                >
                  <span className="text-blue-700 dark:text-blue-400 font-medium">{a.accountName}</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatINRDecimals(a.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm text-slate-900 dark:text-slate-100">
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
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="text-slate-500 dark:text-slate-400">Output GST (Freight LRs)</div>
              <div className="font-mono font-bold text-lg text-slate-900 dark:text-slate-100 mt-1">
                {formatINRDecimals(taxSummary.outputTotal)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                CGST {formatINRDecimals(taxSummary.outputCgst)} · SGST {formatINRDecimals(taxSummary.outputSgst)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="text-slate-500 dark:text-slate-400">Input GST Credit (Purchase ITC)</div>
              <div className="font-mono font-bold text-lg text-emerald-700 dark:text-emerald-400 mt-1">
                {formatINRDecimals(taxSummary.inputCgst + taxSummary.inputSgst + taxSummary.inputIgst)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                CGST {formatINRDecimals(taxSummary.inputCgst)} · SGST {formatINRDecimals(taxSummary.inputSgst)} · IGST {formatINRDecimals(taxSummary.inputIgst)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="text-slate-500 dark:text-slate-400">Net GST Liability (Output - ITC)</div>
              <div className="font-mono font-bold text-lg text-blue-700 dark:text-blue-400 mt-1">
                {formatINRDecimals(
                  taxSummary.outputTotal -
                    (taxSummary.inputCgst + taxSummary.inputSgst + taxSummary.inputIgst)
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">GSTR-3B Net Offset Summary</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="text-slate-500 dark:text-slate-400">TDS 194C Deducted Payable</div>
              <div className="font-mono font-bold text-lg text-red-700 dark:text-red-400 mt-1">
                {formatINRDecimals(taxSummary.tdsPayable)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Purchase Vendor TDS Liability</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Purchase Input Tax Credit (GSTR-2B Match Register)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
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
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {purchaseBills.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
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
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-slate-700 dark:text-slate-300"
                        >
                          <td className="py-2 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400">
                            {pb.billNumber}
                          </td>
                          <td className="py-2 px-3 text-slate-900 dark:text-slate-100">{sup?.supplierName || '-'}</td>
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
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Landmark className="w-5 h-5 text-blue-700 dark:text-blue-400" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Bank Reconciliation Statement (BRS) &amp; Cheque Tracker
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Mark cheque or NEFT bank statement clearing dates across company accounts
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={String(activeBrsAcctId)}
                onChange={(e) => setBrsAccountId(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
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
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {st}
                </button>
              ))}
              <button
                type="button"
                onClick={handleExportBrsCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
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
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {brsVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      No bank or cash vouchers match this filter.
                    </td>
                  </tr>
                ) : (
                  brsVouchers.map((v) => (
                    <tr
                      key={v.id}
                      onClick={() => setSelectedVoucher(v)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-slate-700 dark:text-slate-300"
                    >
                      <td className="py-2 px-3 font-mono">{formatDateIN(v.voucherDate)}</td>
                      <td className="py-2 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400">
                        {v.voucherNumber}
                      </td>
                      <td className="py-2 px-3 font-mono">{v.chequeNo || v.referenceNo || '-'}</td>
                      <td className="py-2 px-3 max-w-sm truncate">{v.narration}</td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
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
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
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
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setSelectedPurchaseBill(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs text-slate-800 dark:text-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Transporter Header from Company Settings */}
            <div className="border-b border-slate-200 dark:border-slate-800 pb-3 flex justify-between items-start">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 uppercase">
                  {erp?.activeCompany.name}
                </h3>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {erp?.activeCompany.address ? `${erp.activeCompany.address}, ` : ''}{erp?.activeCompany.city} {erp?.activeCompany.state} - {erp?.activeCompany.pincode}
                </div>
              </div>
              <div className="text-right text-[11px] font-mono text-slate-600 dark:text-slate-400">
                <div>GSTIN: <strong className="text-slate-900 dark:text-slate-100">{erp?.activeCompany.gstin || 'N/A'}</strong></div>
                <div>Ph: {erp?.activeCompany.phone || 'N/A'}</div>
              </div>
            </div>

            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="font-mono font-bold text-base text-blue-700 dark:text-blue-400">
                  {selectedPurchaseBill.billNumber}
                </div>
                <div className="text-slate-600 dark:text-slate-400">
                  Supplier:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {suppliers.find((s) => s.id === selectedPurchaseBill.supplierId)?.supplierName || '-'}
                  </strong>{' '}
                  · Vendor Inv: <span className="font-mono">{selectedPurchaseBill.vendorBillNo}</span> · Date{' '}
                  {formatDateIN(selectedPurchaseBill.billDate)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                  <span>Print Bill</span>
                </button>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => startEditPurchaseBill(selectedPurchaseBill)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold rounded-lg cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                    <span>Edit Bill</span>
                  </button>
                )}
                {canWrite && selectedPurchaseBill.netPayable - selectedPurchaseBill.paidAmount > 0.5 && (
                  <button
                    type="button"
                    onClick={() => jumpToPayPurchaseBill(selectedPurchaseBill)}
                    className="px-3 py-1.5 bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white font-semibold rounded-lg cursor-pointer"
                  >
                    Pay Against Bill
                  </button>
                )}
                {selectedPurchaseBill.attachmentDocId && (
                  <button
                    type="button"
                    onClick={() => void handleViewDocument(selectedPurchaseBill.attachmentDocId!)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold rounded-lg cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                    <span>View Bill Scan</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedPurchaseBill(null)}
                  className="p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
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
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-slate-500 dark:text-slate-400">Taxable Subtotal</div>
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                        {formatINRDecimals(selectedPurchaseBill.subtotal)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-slate-500 dark:text-slate-400">Input GST ({selectedPurchaseBill.gstMode})</div>
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                        {formatINRDecimals(
                          selectedPurchaseBill.cgstAmount +
                            selectedPurchaseBill.sgstAmount +
                            selectedPurchaseBill.igstAmount
                        )}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-slate-500 dark:text-slate-400">Net Payable (after TDS)</div>
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                        {formatINRDecimals(selectedPurchaseBill.netPayable)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 rounded-lg">
                      <div className="text-red-700 dark:text-red-400">Balance Due</div>
                      <div className="font-mono font-bold text-sm text-red-800 dark:text-red-300">
                        {formatINRDecimals(due)}
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    <table className="w-full text-xs text-left tabular-nums">
                      <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                        <tr>
                          <th className="py-2 px-3">Item Description</th>
                          <th className="py-2 px-3">HSN</th>
                          <th className="py-2 px-3 text-right">Qty</th>
                          <th className="py-2 px-3 text-right">Rate</th>
                          <th className="py-2 px-3 text-right">GST</th>
                          <th className="py-2 px-3 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {items.map((it) => (
                          <tr key={it.id}>
                            <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">{it.itemDescription}</td>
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
                            <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {formatINRDecimals(it.lineTotal)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {payments.length > 0 && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 font-semibold text-slate-800 dark:text-slate-200">
                        Payment Allocations ({payments.length})
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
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
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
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
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setSelectedVoucher(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full p-5 space-y-4 text-xs text-slate-800 dark:text-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Transporter Header from Company Settings */}
            <div className="border-b border-slate-200 dark:border-slate-800 pb-3 flex justify-between items-start">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 uppercase">
                  {erp?.activeCompany.name}
                </h3>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {erp?.activeCompany.address ? `${erp.activeCompany.address}, ` : ''}{erp?.activeCompany.city} {erp?.activeCompany.state} - {erp?.activeCompany.pincode}
                </div>
              </div>
              <div className="text-right text-[11px] font-mono text-slate-600 dark:text-slate-400">
                <div>GSTIN: <strong className="text-slate-900 dark:text-slate-100">{erp?.activeCompany.gstin || 'N/A'}</strong></div>
                <div>Ph: {erp?.activeCompany.phone || 'N/A'}</div>
              </div>
            </div>

            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="font-mono font-bold text-base text-blue-700 dark:text-blue-400">
                  {selectedVoucher.voucherNumber} · {selectedVoucher.voucherType} Voucher
                </div>
                <div className="text-slate-500 dark:text-slate-400 font-mono">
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
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                    <span>Edit</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedVoucher(null)}
                  className="p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-slate-700 dark:text-slate-300">
              {selectedVoucher.narration}
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="py-2 px-3">Ledger Account</th>
                    <th className="py-2 px-3 text-right">Debit (₹)</th>
                    <th className="py-2 px-3 text-right">Credit (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {voucherLines
                    .filter((l) => l.voucherId === selectedVoucher.id)
                    .map((l) => {
                      const acc = accounts.find((a) => a.id === l.accountId);
                      return (
                        <tr key={l.id}>
                          <td className="py-2 px-3">
                            <span className="font-mono text-slate-500 dark:text-slate-400 mr-1.5">{acc?.code}</span>
                            <span className="font-medium text-slate-900 dark:text-slate-100">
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
                <tfoot className="bg-slate-50 dark:bg-slate-950 border-t border-slate-300 dark:border-slate-700 font-bold text-slate-900 dark:text-slate-100">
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

      {/* ================= OFFICIAL FREIGHT TAX INVOICE MODAL ================= */}
      {selectedInvoice && (() => {
        const taxable = selectedInvoice.lrs.reduce(
          (sum, lr) => sum + Number(lr.totalFreight || 0),
          0
        );
        const compState = (erp?.activeCompany.state || '').trim().toLowerCase();
        const custState = (selectedInvoice.customer.state || compState).trim().toLowerCase();
        const compGstPrefix = (erp?.activeCompany.gstin || '').slice(0, 2);
        const custGstPrefix = (selectedInvoice.customer.gstin || '').slice(0, 2);
        const isIntraState =
          (compGstPrefix && custGstPrefix && compGstPrefix === custGstPrefix) ||
          compState === custState;

        const defaultRate = Number(erp?.activeCompany.defaultGstRate ?? 5);
        let cgstAmount = 0;
        let sgstAmount = 0;
        let igstAmount = 0;

        if (isIntraState) {
          cgstAmount = Math.round(taxable * (defaultRate / 2) * 100) / 10000;
          sgstAmount = cgstAmount;
        } else {
          igstAmount = Math.round(taxable * defaultRate * 100) / 10000;
        }

        const totalInvoiceVal = taxable + cgstAmount + sgstAmount + igstAmount;
        const bPrintCfg = billingTemplate.printConfig;
        const pageCssSize =
          bPrintCfg.paperSize === 'custom'
            ? `${bPrintCfg.customWidthMm}mm ${bPrintCfg.customHeightMm}mm`
            : `${bPrintCfg.paperSize} ${bPrintCfg.orientation}`;
        const printPageRule = `@media print { @page { size: ${pageCssSize}; margin: ${bPrintCfg.marginsMm.top}mm ${bPrintCfg.marginsMm.right}mm ${bPrintCfg.marginsMm.bottom}mm ${bPrintCfg.marginsMm.left}mm; } }`;
        const printFontCls =
          bPrintCfg.fontFamily === 'serif'
            ? 'font-serif'
            : bPrintCfg.fontFamily === 'mono'
            ? 'font-mono'
            : 'font-sans';
        const pFieldMap = new Map(bPrintCfg.fields.map((f) => [f.key, f]));
        const pFieldVisible = (k: string) => pFieldMap.get(k)?.visible ?? true;
        const pFieldLabel = (k: string, fallback: string) => pFieldMap.get(k)?.label || fallback;
        const customPrintFields = bPrintCfg.fields.filter((f) => f.isCustom && f.visible);
        const lrRefSummary = selectedInvoice.lrs.map((lr) => lr.lrNumber).join(', ');
        const invoicePrintValues = {
          invoiceNumber: selectedInvoice.invoiceNo,
          invoiceDate: formatDateIN(selectedInvoice.invoiceDate),
          partyName: selectedInvoice.customer.customerName,
          partyGstin: selectedInvoice.customer.gstin || 'Unregistered',
          billingAddress: selectedInvoice.customer.billingAddress || 'Office Address on File',
          lrNumber: lrRefSummary,
          hsnSac: '996511',
          taxableAmount: formatINRDecimals(taxable),
          gstAmount: formatINRDecimals(cgstAmount + sgstAmount + igstAmount),
          totalAmount: formatINRDecimals(totalInvoiceVal),
        };

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
            onClick={() => setSelectedInvoice(null)}
          >
            <div
              className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl max-w-3xl w-full my-auto shadow-2xl overflow-hidden text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <style>{printPageRule}</style>
              {/* Toolbar */}
              <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="flex items-center gap-2">
                  <ReceiptIndianRupee className="w-4 h-4 text-blue-400" />
                  <span className="font-semibold text-sm">
                    Freight Tax Invoice — {selectedInvoice.invoiceNo}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    ({erp?.activeCompany.name})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center rounded-md bg-slate-800 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setInvoicePrintLayoutMode('gst_invoice')}
                      className={`px-2 py-1 rounded cursor-pointer ${
                        invoicePrintLayoutMode === 'gst_invoice'
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      GST Tax Invoice
                    </button>
                    <button
                      type="button"
                      onClick={() => setInvoicePrintLayoutMode('configured_sheet')}
                      className={`px-2 py-1 rounded cursor-pointer ${
                        invoicePrintLayoutMode === 'configured_sheet'
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      Configured Layout
                    </button>
                  </div>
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
                        refBadge: selectedInvoice.invoiceNo,
                        values: invoicePrintValues,
                        customFields: billCustomFields,
                        printConfig: bPrintCfg,
                        fileName: `Invoice_${selectedInvoice.invoiceNo}.pdf`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg cursor-pointer transition-colors shadow-xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg cursor-pointer transition-colors shadow-xs"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Tax Invoice</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedInvoice(null)}
                    className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {invoicePrintLayoutMode === 'configured_sheet' ? (
                <div className="p-5 bg-slate-100 dark:bg-slate-950 print:p-0 print:bg-white">
                  <DynamicPrintDocument
                    printConfig={bPrintCfg}
                    company={erp?.activeCompany}
                    logoUrl={branding.logoUrl}
                    signatureUrl={branding.signatureUrl}
                    values={invoicePrintValues}
                    customFields={billCustomFields}
                  />
                </div>
              ) : (
              /* Printable Invoice Sheet */
              <div
                className={`bg-white text-slate-900 space-y-4 print:p-0 print:m-0 ${printFontCls}`}
                style={{
                  padding: `${bPrintCfg.paddingPx}px`,
                  fontSize: `${bPrintCfg.fontSizePt}pt`,
                }}
              >
                {/* Transporter Header from Company Settings */}
                {branding.letterheadHeaderUrl && bPrintCfg.showLogo ? (
                  <div className="text-center border-b-2 pb-3" style={{ borderColor: bPrintCfg.borderColor }}>
                    <img
                      src={branding.letterheadHeaderUrl}
                      alt="Letterhead"
                      referrerPolicy="no-referrer"
                      className="max-h-24 w-full object-contain mx-auto"
                    />
                  </div>
                ) : (
                  <div
                    className="border-b-2 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                    style={{ borderColor: bPrintCfg.borderColor }}
                  >
                    <div className="space-y-1 max-w-[65%]">
                      <div className="flex items-center gap-2.5">
                        {bPrintCfg.showLogo &&
                          (branding.logoUrl ? (
                            <img
                              src={branding.logoUrl}
                              alt="Logo"
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 object-contain rounded border border-slate-200 bg-white"
                            />
                          ) : (
                            <div
                              className="w-9 h-9 rounded text-white flex items-center justify-center font-black text-sm shrink-0"
                              style={{ backgroundColor: bPrintCfg.accentColor }}
                            >
                              {erp?.activeCompany.name.slice(0, 2).toUpperCase()}
                            </div>
                          ))}
                        <div>
                          <h1 className="font-display text-xl font-black text-slate-900 tracking-tight uppercase leading-tight">
                            {erp?.activeCompany.name}
                          </h1>
                          <div className="text-[11px] font-semibold text-slate-700">
                            {erp?.activeCompany.legalName}
                          </div>
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-600 leading-snug">
                        {erp?.activeCompany.address ? `${erp.activeCompany.address}, ` : ''}
                        {erp?.activeCompany.city || ''} {erp?.activeCompany.state || ''} {erp?.activeCompany.pincode ? `- ${erp.activeCompany.pincode}` : ''}
                      </div>
                      <div className="text-[11px] text-slate-700 font-mono">
                        Phone: <strong className="text-slate-900">{erp?.activeCompany.phone || 'N/A'}</strong>
                        {erp?.activeCompany.email && <span> · Email: {erp.activeCompany.email}</span>}
                      </div>
                    </div>

                    <div className="text-right space-y-1">
                      <div
                        className="inline-block px-2.5 py-0.5 rounded text-white font-mono text-[11px] font-bold uppercase tracking-wider"
                        style={{ backgroundColor: bPrintCfg.accentColor }}
                      >
                        {bPrintCfg.documentTitle || 'TAX INVOICE'}
                      </div>
                      {bPrintCfg.headerSubtitle && (
                        <div className="text-[10px] font-semibold text-slate-500">
                          {bPrintCfg.headerSubtitle}
                        </div>
                      )}
                      <div className="font-mono text-xs font-bold text-slate-900">
                        GSTIN: {erp?.activeCompany.gstin || 'UNREGISTERED'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600">
                        PAN: {erp?.activeCompany.pan || 'N/A'}
                      </div>
                      <div className="text-[10px] text-slate-500 font-medium">
                        State: {erp?.activeCompany.state || 'Maharashtra'} (Code: {(erp?.activeCompany.gstin || '').slice(0, 2) || '--'})
                      </div>
                    </div>
                  </div>
                )}

                {/* Invoice Meta Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border border-slate-300 rounded p-2.5 bg-slate-50/60 font-mono text-xs">
                  {pFieldVisible('invoiceNumber') && (
                    <div>
                      <div className="text-[10px] font-sans font-semibold text-slate-500 uppercase">
                        {pFieldLabel('invoiceNumber', 'Invoice Number')}
                      </div>
                      <div className="font-bold text-slate-900 text-sm">{selectedInvoice.invoiceNo}</div>
                    </div>
                  )}
                  {pFieldVisible('invoiceDate') && (
                    <div>
                      <div className="text-[10px] font-sans font-semibold text-slate-500 uppercase">
                        {pFieldLabel('invoiceDate', 'Invoice Date')}
                      </div>
                      <div className="font-bold text-slate-900">{formatDateIN(selectedInvoice.invoiceDate)}</div>
                    </div>
                  )}
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500 uppercase">Place of Supply</div>
                    <div className="font-bold text-slate-900">{selectedInvoice.customer.state || erp?.activeCompany.state || 'State'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500 uppercase">GTA Reverse Charge</div>
                    <div className="font-bold text-emerald-800 font-sans">Applicable (RCM)</div>
                  </div>
                </div>

                {/* Customer Bill To */}
                <div className="border border-slate-300 rounded p-3 bg-white space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider border-b border-slate-200 pb-1" style={{ color: bPrintCfg.accentColor }}>
                    Billed To Customer (Recipient)
                  </div>
                  {pFieldVisible('partyName') && (
                    <div className="font-bold text-slate-900 text-sm">{selectedInvoice.customer.customerName}</div>
                  )}
                  {pFieldVisible('billingAddress') && (
                    <div className="text-[11px] text-slate-600">
                      {pFieldLabel('billingAddress', 'Billing Address')}: {selectedInvoice.customer.billingAddress || 'Office Address on File'}
                    </div>
                  )}
                  {pFieldVisible('partyGstin') && (
                    <div className="font-mono text-[11px] text-slate-700">
                      {pFieldLabel('partyGstin', 'GSTIN')}: <strong>{selectedInvoice.customer.gstin || 'Unregistered'}</strong>
                    </div>
                  )}
                  {customPrintFields.length > 0 && (
                    <div className="pt-1.5 mt-1.5 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {customPrintFields.map((cf) => (
                        <div key={cf.key} className="text-[11px]">
                          <span className="text-slate-500">{cf.label}: </span>
                          <strong className="text-slate-900">{String(billCustomFields[cf.key] ?? '-')}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Particulars Table */}
                <div className="border border-slate-300 rounded overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 border-b border-slate-300 text-slate-700 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="py-2 px-3 w-8">#</th>
                        <th className="py-2 px-3">Service / Particulars</th>
                        {pFieldVisible('hsnSac') && (
                          <th className="py-2 px-3 font-mono">{pFieldLabel('hsnSac', 'SAC')}</th>
                        )}
                        {pFieldVisible('lrNumber') && (
                          <th className="py-2 px-3 font-mono">{pFieldLabel('lrNumber', 'LR No / Date')}</th>
                        )}
                        <th className="py-2 px-3 font-mono">Vehicle</th>
                        <th className="py-2 px-3 text-right">Net Wt</th>
                        <th className="py-2 px-3 text-right">Rate</th>
                        <th className="py-2 px-3 text-right">Taxable (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono">
                      {selectedInvoice.lrs.map((lr, idx) => (
                        <tr key={lr.id || idx}>
                          <td className="py-2.5 px-3 font-sans text-slate-500">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-sans">
                            <div className="font-bold text-slate-900">
                              Freight Transport — {lr.productName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-sans">
                              {lr.loadingStation} &rarr; {lr.destinationStation}
                            </div>
                          </td>
                          {pFieldVisible('hsnSac') && (
                            <td className="py-2.5 px-3 font-bold text-slate-700">9965</td>
                          )}
                          {pFieldVisible('lrNumber') && (
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-blue-900">{lr.lrNumber}</div>
                              <div className="text-[10px] text-slate-500">{lr.lrDate}</div>
                            </td>
                          )}
                          <td className="py-2.5 px-3 font-semibold text-slate-800">
                            {vehicles.find((v) => v.id === lr.vehicleId)?.registrationNumber || `#${lr.vehicleId}`}
                          </td>
                          <td className="py-2.5 px-3 text-right">{Number(lr.netWeight).toFixed(3)} MT</td>
                          <td className="py-2.5 px-3 text-right">₹{lr.freightRate}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                            {formatINRDecimals(Number(lr.totalFreight))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Tax & Total Calculation */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                  <div className="border border-slate-200 rounded p-3 space-y-2 bg-slate-50/60 text-xs">
                    <div className="font-bold text-slate-800 text-[11px] uppercase border-b border-slate-200 pb-1">
                      Remittance Bank Details for RTGS / NEFT
                    </div>
                    <div className="space-y-0.5 text-[11px] font-mono text-slate-700">
                      <div>Bank Name: <strong className="text-slate-900">{branding.bankName || 'HDFC Bank'}</strong></div>
                      <div>Account No: <strong className="text-slate-900">{branding.bankAccountNo || '50200012345678'}</strong></div>
                      <div>IFSC Code: <strong className="text-slate-900">{branding.bankIfsc || 'HDFC0000123'}</strong></div>
                      <div>Account Name: <strong className="text-slate-900">{erp?.activeCompany.legalName}</strong></div>
                    </div>
                    <div className="text-[10px] text-slate-500 pt-1">
                      Goods Transport Agency under Section 9(3) Reverse Charge Mechanism.
                    </div>
                  </div>

                  <div className="border border-slate-300 rounded overflow-hidden text-xs">
                    <div className="p-3 space-y-1.5 text-slate-700 tabular-nums font-mono">
                      {pFieldVisible('taxableAmount') && (
                        <div className="flex justify-between">
                          <span className="font-sans">{pFieldLabel('taxableAmount', 'Taxable Subtotal')}:</span>
                          <span className="font-bold text-slate-900">{formatINRDecimals(taxable)}</span>
                        </div>
                      )}
                      {pFieldVisible('gstAmount') && (isIntraState ? (
                        <>
                          <div className="flex justify-between text-slate-600">
                            <span className="font-sans">CGST (2.5%):</span>
                            <span>{formatINRDecimals(cgstAmount)}</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span className="font-sans">SGST (2.5%):</span>
                            <span>{formatINRDecimals(sgstAmount)}</span>
                          </div>
                        </>
                      ) : (
                        <div className="flex justify-between text-slate-600">
                          <span className="font-sans">IGST (5.0%):</span>
                          <span>{formatINRDecimals(igstAmount)}</span>
                        </div>
                      ))}
                      {pFieldVisible('totalAmount') && (
                        <div className="flex justify-between font-bold text-slate-900 border-t-2 border-slate-300 pt-2 text-base">
                          <span className="font-sans">{pFieldLabel('totalAmount', 'Total Invoice Amount')}:</span>
                          <span style={{ color: bPrintCfg.accentColor }}>{formatINRDecimals(totalInvoiceVal)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Signatory Footer */}
                <div className="pt-6 border-t-2 border-slate-300 flex justify-between items-end text-xs">
                  <div className="text-[11px] text-slate-500 max-w-sm">
                    {bPrintCfg.footerNote ||
                      'This is a computer-generated GST freight tax invoice issued in accordance with Rule 46 of the CGST Rules, 2017.'}
                  </div>
                  {bPrintCfg.showSignature && (
                    <div className="text-center space-y-3">
                      <div className="font-bold text-slate-900">
                        For {erp?.activeCompany.name}
                      </div>
                      {branding.signatureUrl && (
                        <img
                          src={branding.signatureUrl}
                          alt="Stamp"
                          referrerPolicy="no-referrer"
                          className="h-12 object-contain mx-auto"
                        />
                      )}
                      <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-500">
                        Authorized Signatory
                      </div>
                    </div>
                  )}
                </div>
              </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ================= ADD LEDGER ACCOUNT MODAL ================= */}
      {showNewAccountModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setShowNewAccountModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                {editingAccountId ? 'Edit Chart of Accounts Ledger' : 'Add Chart of Accounts Ledger'}
              </h3>
              <button
                type="button"
                onClick={() => setShowNewAccountModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAccount} className="space-y-3 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100">
              <DynamicFieldsGrid
                config={editingAccountId ? coaTemplate.editConfig : coaTemplate.entryConfig}
                moduleKey="chart_of_accounts"
                customFields={acctCustomFields}
                standardValues={newAcct as unknown as Record<string, unknown>}
                onCustomFieldChange={(key, val) =>
                  setAcctCustomFields((prev) => ({ ...prev, [key]: val }))
                }
                onStandardFieldChange={(key, val) =>
                  setNewAcct((prev) => ({ ...prev, [key]: String(val ?? '') }))
                }
                onBatchValuesChange={({ standardPatch, customPatch }) => {
                  if (standardPatch && Object.keys(standardPatch).length > 0) {
                    setNewAcct((prev) => ({ ...prev, ...standardPatch }));
                  }
                  if (customPatch && Object.keys(customPatch).length > 0) {
                    setAcctCustomFields((prev) => ({ ...prev, ...customPatch }));
                  }
                }}
                onValidationStateChange={({ blockErrors }) => setAcctCondBlockErrors(blockErrors)}
                renderField={({ field }) => {
                  switch (field.key) {
                    case 'code':
                      return (
                        <input
                          required={field.required}
                          disabled={editingAccountIsSystem}
                          value={newAcct.code}
                          onChange={(e) => setNewAcct({ ...newAcct, code: e.target.value.toUpperCase() })}
                          placeholder={field.placeholder || '5010'}
                          className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-md font-mono disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
                        />
                      );
                    case 'accountName':
                      return (
                        <input
                          required={field.required}
                          value={newAcct.accountName}
                          onChange={(e) => setNewAcct({ ...newAcct, accountName: e.target.value })}
                          placeholder={field.placeholder || 'ICICI Bank Current A/c'}
                          className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-md"
                        />
                      );
                    case 'accountGroup':
                      return (
                        <select
                          value={newAcct.accountGroup}
                          onChange={(e) => setNewAcct({ ...newAcct, accountGroup: e.target.value })}
                          className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                        >
                          <option value="Asset">Asset</option>
                          <option value="Liability">Liability</option>
                          <option value="Equity">Equity</option>
                          <option value="Income">Income</option>
                          <option value="Expense">Expense</option>
                        </select>
                      );
                    case 'subType':
                      return (
                        <select
                          value={newAcct.subType}
                          onChange={(e) => setNewAcct({ ...newAcct, subType: e.target.value })}
                          className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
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
                      );
                    case 'openingBalance':
                      return (
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={newAcct.openingBalance}
                          onChange={(e) => setNewAcct({ ...newAcct, openingBalance: e.target.value })}
                          className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-md font-mono text-right"
                        />
                      );
                    case 'openingSide':
                      return (
                        <select
                          value={newAcct.openingSide}
                          onChange={(e) => setNewAcct({ ...newAcct, openingSide: e.target.value })}
                          className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                        >
                          <option value="Dr">Debit (Dr)</option>
                          <option value="Cr">Credit (Cr)</option>
                        </select>
                      );
                    default:
                      return null;
                  }
                }}
              />
              {newAcct.accountGroup === 'Expense' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Expense Classification (Profit &amp; Loss Split)
                  </label>
                  <select
                    value={newAcct.expenseClassification}
                    onChange={(e) =>
                      setNewAcct({
                        ...newAcct,
                        expenseClassification: e.target.value as 'direct_operating' | 'indirect_overhead',
                        subType:
                          e.target.value === 'indirect_overhead' ? 'IndirectExpense' : 'DirectExpense',
                      })
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                  >
                    <option value="direct_operating">Direct Operating Expense (Diesel, Toll, Driver, Repair, Fleet)</option>
                    <option value="indirect_overhead">Indirect / Office Overhead (Office Rent, Staff, Admin)</option>
                  </select>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowNewAccountModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white font-semibold cursor-pointer"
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
          className="fixed inset-0 z-50 bg-slate-900/75 dark:bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{previewDoc.fileName}</span>
              <div className="flex items-center gap-2">
                <a
                  href={previewDoc.dataUrl}
                  download={previewDoc.fileName}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded font-semibold hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex-1 bg-slate-100 dark:bg-slate-950 flex items-center justify-center">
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
      {quickAddTarget && (
        <QuickAddMasterModal
          open={Boolean(quickAddTarget)}
          masterKind={quickAddTarget.kind as QuickAddMasterKind}
          initialSearchText={quickAddTarget.searchText}
          defaultSupplierType="spare_parts"
          defaultAccountGroup={
            quickAddTarget.kind === 'account' ? quickAddTarget.defaultGroup || 'Expense' : 'Expense'
          }
          onClose={() => setQuickAddTarget(null)}
          onCreated={handleQuickAddCreated}
        />
      )}
    </div>
  );
}
