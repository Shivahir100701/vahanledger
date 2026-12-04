import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  FileText,
  Landmark,
  Plus,
  Printer,
  ReceiptIndianRupee,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '@/src/api/client';
import { SearchableSelect } from '@/src/components/common/SearchableSelect';
import { SecureMediaImage, uploadErpDocument } from '@/src/components/common/SecureMediaImage';
import { useERP } from '@/src/context/ERPContext';
import type { PurchaseBillRecord, VoucherRecord } from '@/src/types/erp';
import { formatDateIN, formatINR, todayIso } from '@/src/utils/formatters';

type AcctTab = 'purchase' | 'vouchers' | 'daybook' | 'ledger' | 'trial' | 'pnl' | 'balance' | 'taxation' | 'brs';

interface DraftPurchaseItem {
  itemDescription: string;
  hsnCode: string;
  quantity: string;
  unit: string;
  rate: string;
  gstRate: string;
}

export function AccountingView() {
  const { workspace, refreshWorkspace, navHint, clearNavHint } = useERP();
  const [tab, setTab] = useState<AcctTab>('purchase');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Double-entry voucher entry
  const [vType, setVType] = useState<'Payment' | 'Receipt' | 'Journal' | 'Contra'>('Payment');
  const [vDate, setVDate] = useState(todayIso());
  const [vRef, setVRef] = useState('');
  const [vChequeNo, setVChequeNo] = useState('');
  const [vNarration, setVNarration] = useState('');
  const [drAccountId, setDrAccountId] = useState('');
  const [crAccountId, setCrAccountId] = useState('');
  const [vAmount, setVAmount] = useState('');
  const [paymentVendorId, setPaymentVendorId] = useState('');
  const [billAllocMap, setBillAllocMap] = useState<Record<string, { selected: boolean; amount: string }>>({});

  // Purchase Bill entry
  const [showPurchaseForm, setShowPurchaseForm] = useState(true);
  const [pbVendorId, setPbVendorId] = useState('');
  const [pbVendorBillNo, setPbVendorBillNo] = useState('');
  const [pbBillDate, setPbBillDate] = useState(todayIso());
  const [pbDueDate, setPbDueDate] = useState(todayIso());
  const [pbVehicleId, setPbVehicleId] = useState('');
  const [pbExpenseAcctId, setPbExpenseAcctId] = useState('');
  const [pbGstMode, setPbGstMode] = useState<'CGST_SGST' | 'IGST' | 'Exempt'>('CGST_SGST');
  const [pbTdsRate, setPbTdsRate] = useState('0');
  const [pbOtherCharges, setPbOtherCharges] = useState('0');
  const [pbAttachDocId, setPbAttachDocId] = useState('');
  const [pbRemarks, setPbRemarks] = useState('');
  const [pbItems, setPbItems] = useState<DraftPurchaseItem[]>([
    { itemDescription: 'Radial Tubeless Tyres / Spares', hsnCode: '4011', quantity: '1', unit: 'Nos', rate: '12500', gstRate: '18' },
  ]);
  const [pbSearch, setPbSearch] = useState('');
  const [pbStatusFilter, setPbStatusFilter] = useState<'All' | 'Pending' | 'Partial' | 'Paid'>('All');

  // Ledger & Daybook & BRS filters
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [daybookSearch, setDaybookSearch] = useState('');
  const [daybookTypeFilter, setDaybookTypeFilter] = useState('All');
  const [brsAccountId, setBrsAccountId] = useState('');
  const [brsStatusFilter, setBrsStatusFilter] = useState<'All' | 'Unreconciled' | 'Reconciled'>('All');

  // Clickable Modals
  const [selectedPurchaseBill, setSelectedPurchaseBill] = useState<PurchaseBillRecord | null>(null);
  const [selectedVoucher, setSelectedVoucher] = useState<VoucherRecord | null>(null);

  useEffect(() => {
    if (!navHint) return;
    if (navHint.tab && ['purchase', 'vouchers', 'daybook', 'ledger', 'trial', 'pnl', 'balance', 'taxation', 'brs'].includes(navHint.tab)) {
      setTab(navHint.tab as AcctTab);
    }
    if (navHint.tab === 'ledger' && navHint.recordId) {
      setSelectedAccountId(navHint.recordId);
    }
    clearNavHint();
  }, [navHint, clearNavHint]);

  const accounts = workspace?.accounts || [];
  const vouchers = workspace?.vouchers || [];
  const voucherLines = workspace?.voucherLines || [];
  const parties = workspace?.parties || [];
  const vehicles = workspace?.vehicles || [];
  const freightBills = workspace?.freightBills || [];
  const ownerStatements = workspace?.ownerStatements || [];
  const purchaseBills = workspace?.purchaseBills || [];
  const purchaseBillItems = workspace?.purchaseBillItems || [];
  const purchaseBillPayments = workspace?.purchaseBillPayments || [];
  const accountingStatements = workspace?.accountingStatements;

  const vendorPayableAccount = useMemo(
    () => accounts.find((a) => a.code === '2002') || accounts.find((a) => a.code === '2001'),
    [accounts]
  );
  const defaultBankAccount = useMemo(
    () => accounts.find((a) => a.sub_type === 'Bank') || accounts.find((a) => a.sub_type === 'Cash'),
    [accounts]
  );
  const defaultPurchaseExpAccount = useMemo(
    () => accounts.find((a) => a.code === '5007') || accounts.find((a) => a.code === '5003') || accounts.find((a) => a.account_group === 'Expense'),
    [accounts]
  );

  const accountOptions = useMemo(
    () =>
      accounts.map((a) => ({
        value: a.id,
        label: `${a.code} — ${a.account_name}`,
        subLabel: `${a.account_group} · ${a.sub_type}`,
      })),
    [accounts]
  );

  const expenseAccountOptions = useMemo(
    () =>
      accounts
        .filter((a) => a.account_group === 'Expense' || a.account_group === 'Asset')
        .map((a) => ({
          value: a.id,
          label: `${a.code} — ${a.account_name}`,
          subLabel: `${a.account_group} · ${a.sub_type}`,
        })),
    [accounts]
  );

  const supplierOptions = useMemo(
    () =>
      parties
        .filter((p) => p.party_type === 'Supplier' || p.party_type === 'Pump' || p.party_type === 'Both' || p.party_type === 'VehicleOwner')
        .map((p) => ({
          value: p.id,
          label: p.party_name,
          subLabel: `${p.party_type} · ${p.city} ${p.gstin ? `· ${p.gstin}` : ''}`,
        })),
    [parties]
  );

  const vehicleOptions = useMemo(
    () =>
      vehicles.map((v) => ({
        value: v.id,
        label: v.vehicle_number,
        subLabel: `${v.ownership_type} · ${v.vehicle_type}`,
      })),
    [vehicles]
  );

  const pendingPurchaseBillsForVoucher = useMemo(() => {
    return purchaseBills
      .filter((pb) => {
        const due = Math.round((pb.net_payable - pb.paid_amount) * 100) / 100;
        if (due <= 0.5) return false;
        if (paymentVendorId && pb.vendor_party_id !== paymentVendorId) return false;
        return true;
      })
      .sort((a, b) => (a.bill_date > b.bill_date ? 1 : -1));
  }, [purchaseBills, paymentVendorId]);

  const accountLedgerRows = useMemo(() => {
    const accId = selectedAccountId || accounts[0]?.id;
    const acc = accounts.find((a) => a.id === accId);
    if (!acc) return { acc: null, rows: [] };
    let running = acc.opening_side === 'Dr' ? acc.opening_balance : -acc.opening_balance;
    const matchedLines = voucherLines
      .filter((vl) => vl.account_id === accId)
      .map((vl) => {
        const v = vouchers.find((x) => x.id === vl.voucher_id);
        return { vl, v };
      })
      .filter((x) => Boolean(x.v))
      .sort((a, b) => (a.v!.voucher_date > b.v!.voucher_date ? 1 : -1));

    const rows = matchedLines.map(({ vl, v }) => {
      running += vl.debit - vl.credit;
      return {
        id: vl.id,
        voucher: v!,
        date: v!.voucher_date,
        voucherNumber: v!.voucher_number,
        voucherType: v!.voucher_type,
        narration: vl.line_note || v!.narration,
        debit: vl.debit,
        credit: vl.credit,
        running,
      };
    });
    return { acc, rows };
  }, [selectedAccountId, accounts, voucherLines, vouchers]);

  // Live Purchase Bill preview calculations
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

  if (!workspace || !accountingStatements) return null;

  function handleSelectPurchaseVendor(vendorId: string) {
    setPbVendorId(vendorId);
    const vendor = parties.find((p) => p.id === vendorId);
    if (vendor) {
      setPbGstMode(vendor.state_code === workspace!.company.state_code ? 'CGST_SGST' : 'IGST');
      setPbTdsRate(vendor.tds_applicable ? String(vendor.tds_rate || 2) : '0');
    }
  }

  function syncAllocationSummary(nextMap: Record<string, { selected: boolean; amount: string }>, vendorIdOverride?: string) {
    setBillAllocMap(nextMap);
    const chosen = Object.entries(nextMap)
      .filter(([, cfg]) => cfg.selected && Number(cfg.amount) > 0)
      .map(([billId, cfg]) => ({
        bill: purchaseBills.find((b) => b.id === billId),
        amt: Number(cfg.amount) || 0,
      }))
      .filter((x) => Boolean(x.bill));

    if (chosen.length > 0) {
      const total = Math.round(chosen.reduce((s, x) => s + x.amt, 0) * 100) / 100;
      setVAmount(String(total));
      if (!drAccountId && vendorPayableAccount) setDrAccountId(vendorPayableAccount.id);
      if (!crAccountId && defaultBankAccount) setCrAccountId(defaultBankAccount.id);
      const billNums = chosen.map((x) => x.bill!.bill_number).join(', ');
      setVRef(billNums);
      const vPartyId = vendorIdOverride || paymentVendorId || chosen[0].bill!.vendor_party_id;
      const vName = parties.find((p) => p.id === vPartyId)?.party_name || 'Vendor';
      setVNarration(`Payment to ${vName} against Purchase Bill(s): ${billNums}`);
    }
  }

  function jumpToPayPurchaseBill(pb: PurchaseBillRecord) {
    const due = Math.max(0, Math.round((pb.net_payable - pb.paid_amount) * 100) / 100);
    setSelectedPurchaseBill(null);
    setTab('vouchers');
    setVType('Payment');
    setPaymentVendorId(pb.vendor_party_id);
    if (vendorPayableAccount) setDrAccountId(vendorPayableAccount.id);
    if (defaultBankAccount) setCrAccountId(defaultBankAccount.id);
    const nextMap = { [pb.id]: { selected: true, amount: String(due) } };
    syncAllocationSummary(nextMap, pb.vendor_party_id);
  }

  async function handleSavePurchaseBill(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!pbVendorId || pbItems.length === 0) {
      setFeedback({ type: 'err', msg: 'Select vendor and enter at least one purchase line item.' });
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ id: string; billNumber: string; netPayable: number }>('/api/erp/purchase-bills', {
        method: 'POST',
        body: JSON.stringify({
          vendorBillNo: pbVendorBillNo,
          billDate: pbBillDate,
          dueDate: pbDueDate,
          vendorPartyId: pbVendorId,
          vehicleId: pbVehicleId,
          expenseAccountId: pbExpenseAcctId || defaultPurchaseExpAccount?.id,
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
        }),
      });
      setPbVendorBillNo('');
      setPbRemarks('');
      setPbAttachDocId('');
      setPbOtherCharges('0');
      setFeedback({
        type: 'ok',
        msg: `Purchase Bill ${res.billNumber} saved (${formatINR(res.netPayable)}) with Input GST ITC & Vendor Payable ledger posting.`,
      });
      await refreshWorkspace();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Unable to save purchase bill.' });
    } finally {
      setSaving(false);
    }
  }

  async function handlePostVoucher(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const amt = Number(vAmount) || 0;
    if (!drAccountId || !crAccountId || drAccountId === crAccountId || amt <= 0) {
      setFeedback({ type: 'err', msg: 'Select distinct Debit & Credit accounts and a positive amount.' });
      return;
    }

    const allocations =
      vType === 'Payment'
        ? Object.entries(billAllocMap)
            .filter(([, cfg]) => cfg.selected && Number(cfg.amount) > 0)
            .map(([purchaseBillId, cfg]) => ({ purchaseBillId, amount: Number(cfg.amount) || 0 }))
        : [];

    if (allocations.length > 0) {
      const allocSum = Math.round(allocations.reduce((s, a) => s + a.amount, 0) * 100) / 100;
      if (allocSum > amt + 0.5) {
        setFeedback({ type: 'err', msg: `Allocated bill sum (${formatINR(allocSum)}) cannot exceed voucher amount (${formatINR(amt)}).` });
        return;
      }
    }

    setSaving(true);
    try {
      await apiRequest('/api/erp/vouchers', {
        method: 'POST',
        body: JSON.stringify({
          voucherType: vType,
          voucherDate: vDate,
          partyId: paymentVendorId,
          referenceNo: vRef,
          chequeNo: vChequeNo,
          narration: vNarration,
          lines: [
            { accountId: drAccountId, debit: amt, credit: 0, lineNote: vNarration },
            { accountId: crAccountId, debit: 0, credit: amt, lineNote: vNarration },
          ],
          purchaseBillAllocations: allocations,
        }),
      });
      setVAmount('');
      setVRef('');
      setVChequeNo('');
      setVNarration('');
      setBillAllocMap({});
      setFeedback({
        type: 'ok',
        msg:
          allocations.length > 0
            ? `${vType} voucher posted & settled against ${allocations.length} purchase bill(s).`
            : `${vType} voucher posted with balanced Debit = Credit.`,
      });
      await refreshWorkspace();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Voucher posting failed.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleReconcile(v: VoucherRecord) {
    setFeedback(null);
    try {
      await apiRequest(`/api/erp/vouchers/${v.id}/reconcile`, {
        method: 'PATCH',
        body: JSON.stringify({
          reconciled: !v.bank_reconciled,
          bankClearDate: todayIso(),
          chequeNo: v.cheque_no || '',
        }),
      });
      await refreshWorkspace();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Unable to update reconciliation status.' });
    }
  }

  function handleExportTallyXml() {
    if (!workspace) return;
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const acctById = new Map(accounts.map((a) => [a.id, a]));
    const voucherXml = vouchers
      .slice(0, 200)
      .map((v) => {
        const lines = voucherLines.filter((vl) => vl.voucher_id === v.id);
        const entriesXml = lines
          .map((l) => {
            const acc = acctById.get(l.account_id);
            const isDeemedPos = l.debit > 0 ? 'Yes' : 'No';
            const amt = l.debit > 0 ? -l.debit : l.credit;
            return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(acc?.account_name || 'Suspense')}</LEDGERNAME><ISDEEMEDPOSITIVE>${isDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${amt.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
          })
          .join('');
        return `<TALLYMESSAGE><VOUCHER VCHTYPE="${esc(v.voucher_type)}" ACTION="Create"><DATE>${v.voucher_date.replace(/-/g, '')}</DATE><VOUCHERNUMBER>${esc(v.voucher_number)}</VOUCHERNUMBER><NARRATION>${esc(v.narration)}</NARRATION>${entriesXml}</VOUCHER></TALLYMESSAGE>`;
      })
      .join('\n');

    const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${voucherXml}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tally_vouchers_${workspace.company.id}_${todayIso()}.xml`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'ok', msg: `Exported ${Math.min(200, vouchers.length)} vouchers to TallyPrime XML.` });
  }

  const filteredPurchaseBills = purchaseBills.filter((pb) => {
    if (pbStatusFilter !== 'All' && pb.payment_status !== pbStatusFilter) return false;
    if (!pbSearch.trim()) return true;
    const vendorName = parties.find((p) => p.id === pb.vendor_party_id)?.party_name || '';
    return `${pb.bill_number} ${pb.vendor_bill_no} ${vendorName} ${pb.remarks}`.toLowerCase().includes(pbSearch.trim().toLowerCase());
  });

  const filteredDaybook = vouchers.filter((v) => {
    if (daybookTypeFilter !== 'All' && v.voucher_type !== daybookTypeFilter) return false;
    if (!daybookSearch.trim()) return true;
    return `${v.voucher_number} ${v.narration} ${v.reference_no} ${v.cheque_no || ''}`.toLowerCase().includes(daybookSearch.trim().toLowerCase());
  });

  const bankAndCashIds = new Set(accounts.filter((a) => a.sub_type === 'Bank' || a.sub_type === 'Cash').map((a) => a.id));
  const activeBrsAcctId = brsAccountId || defaultBankAccount?.id || '';
  const brsVouchers = vouchers
    .filter((v) => {
      const lines = voucherLines.filter((vl) => vl.voucher_id === v.id);
      const touchesAcct = activeBrsAcctId ? lines.some((vl) => vl.account_id === activeBrsAcctId) : lines.some((vl) => bankAndCashIds.has(vl.account_id));
      if (!touchesAcct) return false;
      if (brsStatusFilter === 'Reconciled' && !v.bank_reconciled) return false;
      if (brsStatusFilter === 'Unreconciled' && v.bank_reconciled) return false;
      return true;
    })
    .slice(0, 200);

  // Taxation totals
  const gstSalesOut = {
    cgst: freightBills.reduce((s, b) => s + b.cgst_amount, 0),
    sgst: freightBills.reduce((s, b) => s + b.sgst_amount, 0),
    igst: freightBills.reduce((s, b) => s + b.igst_amount, 0),
    tdsRec: freightBills.reduce((s, b) => s + b.tds_amount, 0),
  };
  const gstPurchItc = {
    cgst: purchaseBills.reduce((s, p) => s + p.cgst_amount, 0),
    sgst: purchaseBills.reduce((s, p) => s + p.sgst_amount, 0),
    igst: purchaseBills.reduce((s, p) => s + p.igst_amount, 0),
    tdsPay: purchaseBills.reduce((s, p) => s + p.tds_amount, 0) + ownerStatements.reduce((s, o) => s + o.tds_amount, 0),
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation Tabs (Screenshot 27 Accounts Menu) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                tab === t.id ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleExportTallyXml}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg"
        >
          <Download className="w-3.5 h-3.5 text-[#6b1422]" />
          <span>Export to Tally XML</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between ${
            feedback.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* ================= TAB 1: PURCHASE BILLS ENTRY & REGISTER ================= */}
      {tab === 'purchase' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2">
                <ReceiptIndianRupee className="w-4 h-4 text-[#6b1422]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Vendor Purchase Bill Entry (with GST Input ITC &amp; Bill Scan Upload)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPurchaseForm((v) => !v)}
                className="text-xs font-semibold text-[#6b1422] hover:underline"
              >
                {showPurchaseForm ? 'Collapse Entry Form' : '+ New Purchase Bill'}
              </button>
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
                      value={pbVendorId}
                      onChange={handleSelectPurchaseVendor}
                      placeholder="Select Supplier / Spare Vendor / Pump..."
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
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Expense Ledger</label>
                    <SearchableSelect
                      compact
                      options={expenseAccountOptions}
                      value={pbExpenseAcctId || defaultPurchaseExpAccount?.id || ''}
                      onChange={setPbExpenseAcctId}
                      placeholder="Select Expense Account"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Bill Date</label>
                    <input type="date" value={pbBillDate} onChange={(e) => setPbBillDate(e.target.value)} className="w-full px-3 py-1.5 border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Due Date</label>
                    <input type="date" value={pbDueDate} onChange={(e) => setPbDueDate(e.target.value)} className="w-full px-3 py-1.5 border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Vehicle (Optional)</label>
                    <SearchableSelect
                      compact
                      options={vehicleOptions}
                      value={pbVehicleId}
                      onChange={setPbVehicleId}
                      placeholder="Common / Specific Tanker"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">GST Mode</label>
                      <select value={pbGstMode} onChange={(e) => setPbGstMode(e.target.value as 'CGST_SGST' | 'IGST' | 'Exempt')} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg">
                        <option value="CGST_SGST">CGST+SGST</option>
                        <option value="IGST">IGST</option>
                        <option value="Exempt">Exempt</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">TDS %</label>
                      <input type="number" step="0.1" value={pbTdsRate} onChange={(e) => setPbTdsRate(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono" />
                    </div>
                  </div>
                </div>

                {/* Line Items */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-xs text-left">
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
                                setPbItems((prev) => prev.map((row, i) => (i === idx ? { ...row, itemDescription: e.target.value } : row)))
                              }
                              className="w-full px-2 py-1 border border-slate-300 rounded"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={it.hsnCode}
                              onChange={(e) =>
                                setPbItems((prev) => prev.map((row, i) => (i === idx ? { ...row, hsnCode: e.target.value } : row)))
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
                                setPbItems((prev) => prev.map((row, i) => (i === idx ? { ...row, quantity: e.target.value } : row)))
                              }
                              className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={it.unit}
                              onChange={(e) =>
                                setPbItems((prev) => prev.map((row, i) => (i === idx ? { ...row, unit: e.target.value } : row)))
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
                                setPbItems((prev) => prev.map((row, i) => (i === idx ? { ...row, rate: e.target.value } : row)))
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
                                setPbItems((prev) => prev.map((row, i) => (i === idx ? { ...row, gstRate: e.target.value } : row)))
                              }
                              className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                            />
                          </td>
                          <td className="p-1.5 text-right font-mono font-semibold">
                            {formatINR(pbCalc.lines[idx]?.total || 0)}
                          </td>
                          <td className="p-1.5 text-center">
                            {pbItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setPbItems((prev) => prev.filter((_, i) => i !== idx))}
                                className="text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="p-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        setPbItems((prev) => [
                          ...prev,
                          { itemDescription: '', hsnCode: '8708', quantity: '1', unit: 'Nos', rate: '0', gstRate: '18' },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 bg-white rounded font-semibold hover:bg-slate-100"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Item Line</span>
                    </button>
                    <div className="font-mono text-xs flex flex-wrap gap-4">
                      <span>Subtotal: <strong>{formatINR(pbCalc.subtotal)}</strong></span>
                      <span>Input GST: <strong>{formatINR(pbCalc.totalGst)}</strong></span>
                      <span>TDS: <strong>-{formatINR(pbCalc.tdsAmount)}</strong></span>
                      <span className="text-[#6b1422]">Net Payable: <strong>{formatINR(pbCalc.netPayable)}</strong></span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                  <div className="flex items-center gap-3">
                    {pbAttachDocId && (
                      <SecureMediaImage documentId={pbAttachDocId} alt="Bill Scan" clickable className="w-11 h-11 rounded border border-slate-200 object-cover" />
                    )}
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 font-semibold">
                      <Camera className="w-3.5 h-3.5 text-[#6b1422]" />
                      <span>{pbAttachDocId ? 'Bill Scan Attached' : 'Upload Vendor Bill Photo/PDF'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,application/pdf"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const up = await uploadErpDocument({
                              entityType: 'PurchaseBill',
                              entityId: 'draft',
                              docCategory: 'VendorInvoice',
                              file,
                            });
                            setPbAttachDocId(up.id);
                            setFeedback({ type: 'ok', msg: `Attached bill scan ${up.fileName}.` });
                          } catch (err) {
                            setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Upload failed.' });
                          }
                        }}
                      />
                    </label>
                  </div>
                  <input
                    type="text"
                    value={pbRemarks}
                    onChange={(e) => setPbRemarks(e.target.value)}
                    placeholder="Purchase remarks / challan ref"
                    className="px-3 py-2 border border-slate-300 rounded-lg"
                  />
                  <div className="flex justify-end">
                    <button type="submit" disabled={saving} className="px-5 py-2 bg-[#6b1422] hover:bg-[#4f0d18] text-white font-semibold rounded-lg disabled:opacity-60">
                      {saving ? 'Posting Purchase...' : 'Save Purchase Bill & Post Voucher'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>

          {/* Purchase Bills Register */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">Purchase Bills Register</h3>
                <div className="text-[11px] text-slate-500">Click any Purchase Bill row to view line items, attached scan, or make payment</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={pbSearch}
                    onChange={(e) => setPbSearch(e.target.value)}
                    placeholder="Search bill / vendor..."
                    className="pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg w-48"
                  />
                </div>
                {(['All', 'Pending', 'Partial', 'Paid'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPbStatusFilter(st)}
                    className={`px-2.5 py-1.5 rounded-lg border font-semibold ${
                      pbStatusFilter === st ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Bill No</th>
                    <th className="py-2.5 px-3 font-semibold">Date</th>
                    <th className="py-2.5 px-3 font-semibold">Supplier / Vendor</th>
                    <th className="py-2.5 px-3 font-semibold">Vendor Inv / Vehicle</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Net Payable</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Paid</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Balance Due</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPurchaseBills.map((pb) => {
                    const vendor = parties.find((p) => p.id === pb.vendor_party_id);
                    const veh = vehicles.find((v) => v.id === pb.vehicle_id);
                    const due = Math.max(0, Math.round((pb.net_payable - pb.paid_amount) * 100) / 100);
                    return (
                      <tr
                        key={pb.id}
                        onClick={() => setSelectedPurchaseBill(pb)}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="py-2.5 px-3 font-mono font-semibold text-[#6b1422]">{pb.bill_number}</td>
                        <td className="py-2.5 px-3 font-mono">{formatDateIN(pb.bill_date)}</td>
                        <td className="py-2.5 px-3 font-medium">{vendor?.party_name || pb.vendor_party_id}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">
                          {pb.vendor_bill_no} {veh ? `· ${veh.vehicle_number}` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">{formatINR(pb.net_payable)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-700">{formatINR(pb.paid_amount)}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-rose-700">{formatINR(due)}</td>
                        <td className="py-2.5 px-3 font-semibold">{pb.payment_status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: PAYMENT / RECEIPT / JV / CONTRA WITH PURCHASE BILL ALLOCATION ================= */}
      {tab === 'vouchers' && (
        <div className="space-y-6">
          <form onSubmit={handlePostVoucher} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Double-Entry Voucher Entry {vType === 'Payment' ? '& Purchase Bill Reference' : ''}
            </h2>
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
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="Payment">Payment Voucher</option>
                  <option value="Receipt">Receipt Voucher</option>
                  <option value="Journal">Journal Voucher</option>
                  <option value="Contra">Contra (Cash / Bank Transfer)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Voucher Date</label>
                <input type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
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
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              {vType === 'Payment' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Vendor / Party (Filter Pending Purchase Bills)</label>
                  <SearchableSelect
                    options={supplierOptions}
                    value={paymentVendorId}
                    onChange={(val) => {
                      setPaymentVendorId(val);
                      setBillAllocMap({});
                    }}
                    placeholder="Optional: Filter vendor bills (type 2+ chars)"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Debit Account (Dr)</label>
                <SearchableSelect
                  required
                  options={accountOptions}
                  value={drAccountId}
                  onChange={setDrAccountId}
                  placeholder="Select Debit Account (type 2+ chars)"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Credit Account (Cr)</label>
                <SearchableSelect
                  required
                  options={accountOptions}
                  value={crAccountId}
                  onChange={setCrAccountId}
                  placeholder="Select Credit Account (type 2+ chars)"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Cheque No</label>
                <input
                  type="text"
                  value={vChequeNo}
                  onChange={(e) => setVChequeNo(e.target.value)}
                  placeholder="CHQ-001425"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Reference / UTR</label>
                <input
                  type="text"
                  value={vRef}
                  onChange={(e) => setVRef(e.target.value)}
                  placeholder="UTR / NEFT / Bill Ref"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Refer Pending Purchase Bills Table when Payment Voucher is selected */}
            {vType === 'Payment' && (
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/50">
                <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">
                    Refer Pending Purchase Bills ({pendingPurchaseBillsForVoucher.length} unpaid)
                  </span>
                  <span className="text-slate-500">Check bills to allocate payment &amp; auto-fill Dr Vendor Payable</span>
                </div>
                {pendingPurchaseBillsForVoucher.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500 text-center">No pending purchase bills for selected filter.</div>
                ) : (
                  <div className="max-h-56 overflow-y-auto">
                    <table className="w-full text-xs text-left tabular-nums bg-white">
                      <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 w-8">Pay</th>
                          <th className="py-2 px-3 font-semibold">Bill No</th>
                          <th className="py-2 px-3 font-semibold">Date</th>
                          <th className="py-2 px-3 font-semibold">Vendor</th>
                          <th className="py-2 px-3 font-semibold text-right">Net Payable</th>
                          <th className="py-2 px-3 font-semibold text-right">Due Bal</th>
                          <th className="py-2 px-3 font-semibold text-right w-32">Pay Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pendingPurchaseBillsForVoucher.slice(0, 60).map((pb) => {
                          const due = Math.max(0, Math.round((pb.net_payable - pb.paid_amount) * 100) / 100);
                          const cfg = billAllocMap[pb.id] || { selected: false, amount: String(due) };
                          const vendorName = parties.find((p) => p.id === pb.vendor_party_id)?.party_name || pb.vendor_party_id;
                          return (
                            <tr key={pb.id} className={cfg.selected ? 'bg-rose-50/60' : 'hover:bg-slate-50'}>
                              <td className="py-2 px-3">
                                <input
                                  type="checkbox"
                                  checked={cfg.selected}
                                  onChange={(e) => {
                                    const next = {
                                      ...billAllocMap,
                                      [pb.id]: { selected: e.target.checked, amount: cfg.amount || String(due) },
                                    };
                                    syncAllocationSummary(next);
                                  }}
                                />
                              </td>
                              <td className="py-2 px-3 font-mono font-semibold text-[#6b1422]">{pb.bill_number}</td>
                              <td className="py-2 px-3 font-mono">{formatDateIN(pb.bill_date)}</td>
                              <td className="py-2 px-3 truncate max-w-[180px]">{vendorName}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatINR(pb.net_payable)}</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-rose-700">{formatINR(due)}</td>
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
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button type="submit" disabled={saving} className="px-5 py-2 bg-[#6b1422] hover:bg-[#4f0d18] text-white text-xs font-semibold rounded-lg disabled:opacity-60">
              {saving ? 'Posting...' : 'Post Balanced Voucher'}
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {accountingStatements.trialBalance
              .filter((a) => a.subType === 'Cash' || a.subType === 'Bank')
              .map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(a.id);
                    setTab('ledger');
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-[#6b1422] rounded-xl p-4 transition-colors"
                >
                  <div className="text-xs text-slate-500">{a.code} · {a.subType}</div>
                  <div className="font-display font-semibold text-slate-900 mt-0.5">{a.accountName}</div>
                  <div className="font-mono font-bold text-lg text-[#6b1422] mt-2">{formatINR(a.netSigned)}</div>
                  <div className="text-[11px] text-slate-500 mt-1">Click to inspect ledger →</div>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* ================= TAB 3: DAY BOOK (CLICKABLE) ================= */}
      {tab === 'daybook' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">Accounting Day Book ({filteredDaybook.length} vouchers)</h2>
              <div className="text-[11px] text-slate-500">Click any voucher row to inspect Debit/Credit lines, Cheque No &amp; Purchase Bill links</div>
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
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Voucher No</th>
                  <th className="py-2.5 px-3 font-semibold">Type</th>
                  <th className="py-2.5 px-3 font-semibold">Cheque / Ref</th>
                  <th className="py-2.5 px-3 font-semibold">Narration</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Debit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDaybook.slice(0, 250).map((v) => (
                  <tr key={v.id} onClick={() => setSelectedVoucher(v)} className="hover:bg-slate-50 cursor-pointer">
                    <td className="py-2 px-3 font-mono">{formatDateIN(v.voucher_date)}</td>
                    <td className="py-2 px-3 font-mono font-semibold text-[#6b1422]">{v.voucher_number}</td>
                    <td className="py-2 px-3">{v.voucher_type}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{v.cheque_no || v.reference_no || '-'}</td>
                    <td className="py-2 px-3 text-slate-700 max-w-md truncate">{v.narration}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatINR(v.total_debit)}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatINR(v.total_credit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 4: LEDGERS (SEARCHABLE + CLICKABLE) ================= */}
      {tab === 'ledger' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">General &amp; Party Control Ledger</h2>
              <div className="text-[11px] text-slate-500">Click any transaction row to inspect full balanced voucher</div>
            </div>
            <div className="w-80">
              <SearchableSelect
                compact
                allowEmpty={false}
                options={accountOptions}
                value={selectedAccountId || accounts[0]?.id || ''}
                onChange={setSelectedAccountId}
                placeholder="Search ledger account (2+ chars)..."
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200">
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
                    <td className="py-2 px-3">OPENING</td>
                    <td className="py-2 px-3">Opening Balance ({accountLedgerRows.acc.opening_side})</td>
                    <td className="py-2 px-3 text-right font-mono">{accountLedgerRows.acc.opening_side === 'Dr' ? formatINR(accountLedgerRows.acc.opening_balance) : '-'}</td>
                    <td className="py-2 px-3 text-right font-mono">{accountLedgerRows.acc.opening_side === 'Cr' ? formatINR(accountLedgerRows.acc.opening_balance) : '-'}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatINR(accountLedgerRows.acc.opening_side === 'Dr' ? accountLedgerRows.acc.opening_balance : -accountLedgerRows.acc.opening_balance)}</td>
                  </tr>
                )}
                {accountLedgerRows.rows.map((r) => (
                  <tr key={r.id} onClick={() => setSelectedVoucher(r.voucher)} className="hover:bg-slate-50 cursor-pointer">
                    <td className="py-2 px-3 font-mono">{formatDateIN(r.date)}</td>
                    <td className="py-2 px-3 font-mono font-semibold text-[#6b1422]">{r.voucherNumber}</td>
                    <td className="py-2 px-3">{r.narration}</td>
                    <td className="py-2 px-3 text-right font-mono">{r.debit ? formatINR(r.debit) : '-'}</td>
                    <td className="py-2 px-3 text-right font-mono">{r.credit ? formatINR(r.credit) : '-'}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold">{formatINR(r.running)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 5: TRIAL BALANCE (CLICKABLE) ================= */}
      {tab === 'trial' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Code</th>
                <th className="py-2.5 px-3 font-semibold">Account Name (Click to Open Ledger)</th>
                <th className="py-2.5 px-3 font-semibold">Group</th>
                <th className="py-2.5 px-3 font-semibold text-right">Closing Debit</th>
                <th className="py-2.5 px-3 font-semibold text-right">Closing Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {accountingStatements.trialBalance.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => {
                    setSelectedAccountId(row.id);
                    setTab('ledger');
                  }}
                  className="hover:bg-slate-50 cursor-pointer"
                >
                  <td className="py-2 px-3 font-mono">{row.code}</td>
                  <td className="py-2 px-3 font-medium text-[#6b1422]">{row.accountName}</td>
                  <td className="py-2 px-3 text-slate-500">{row.accountGroup}</td>
                  <td className="py-2 px-3 text-right font-mono">{row.closingDebit ? formatINR(row.closingDebit) : '-'}</td>
                  <td className="py-2 px-3 text-right font-mono">{row.closingCredit ? formatINR(row.closingCredit) : '-'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 border-t-2 border-slate-300 font-bold">
              <tr>
                <td colSpan={3} className="py-2.5 px-3">Total Trial Balance</td>
                <td className="py-2.5 px-3 text-right font-mono">{formatINR(accountingStatements.trialBalanceTotals.debit)}</td>
                <td className="py-2.5 px-3 text-right font-mono">{formatINR(accountingStatements.trialBalanceTotals.credit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* ================= TAB 6: P&L ================= */}
      {tab === 'pnl' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 tabular-nums">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">Expenses</h3>
            <div className="space-y-1 text-xs">
              {accountingStatements.profitAndLoss.expenses.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(e.id);
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left"
                >
                  <span className="text-[#6b1422] font-medium">{e.accountName}</span>
                  <span className="font-mono font-semibold">{formatINR(e.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Expenses</span>
                <span className="font-mono">{formatINR(accountingStatements.profitAndLoss.totalExpense)}</span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">Income &amp; Net Profit</h3>
            <div className="space-y-1 text-xs">
              {accountingStatements.profitAndLoss.incomes.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(i.id);
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left"
                >
                  <span className="text-[#6b1422] font-medium">{i.accountName}</span>
                  <span className="font-mono font-semibold">{formatINR(i.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Income</span>
                <span className="font-mono">{formatINR(accountingStatements.profitAndLoss.totalIncome)}</span>
              </div>
              <div className="flex justify-between pt-3 border-t border-slate-300 font-bold text-base text-[#6b1422]">
                <span>Net Profit / (Loss)</span>
                <span className="font-mono">{formatINR(accountingStatements.profitAndLoss.netProfit)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 7: BALANCE SHEET ================= */}
      {tab === 'balance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 tabular-nums">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">Liabilities &amp; Equity</h3>
            <div className="space-y-1 text-xs">
              {accountingStatements.balanceSheet.equity.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(e.id);
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left"
                >
                  <span>{e.accountName}</span>
                  <span className="font-mono font-semibold">{formatINR(e.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between py-1.5 px-1 border-b border-slate-100 font-semibold text-[#6b1422]">
                <span>Current Period Net Profit</span>
                <span className="font-mono">{formatINR(accountingStatements.balanceSheet.currentPeriodProfit)}</span>
              </div>
              {accountingStatements.balanceSheet.liabilities.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(l.id);
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left"
                >
                  <span className="text-[#6b1422] font-medium">{l.accountName}</span>
                  <span className="font-mono font-semibold">{formatINR(l.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Liabilities &amp; Equity</span>
                <span className="font-mono">{formatINR(accountingStatements.balanceSheet.totalLiabilitiesAndEquity)}</span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3">Assets</h3>
            <div className="space-y-1 text-xs">
              {accountingStatements.balanceSheet.assets.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    setSelectedAccountId(a.id);
                    setTab('ledger');
                  }}
                  className="w-full flex justify-between py-1.5 px-1 border-b border-slate-100 hover:bg-slate-50 text-left"
                >
                  <span className="text-[#6b1422] font-medium">{a.accountName}</span>
                  <span className="font-mono font-semibold">{formatINR(a.amount)}</span>
                </button>
              ))}
              <div className="flex justify-between pt-3 font-bold text-sm">
                <span>Total Assets</span>
                <span className="font-mono">{formatINR(accountingStatements.balanceSheet.totalAssets)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 8: TAXATION (GSTR-1 / ITC / TDS) ================= */}
      {tab === 'taxation' && (
        <div className="space-y-5 tabular-nums">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">Output GST (Sales / Freight)</div>
              <div className="font-mono font-bold text-lg text-slate-900 mt-1">
                {formatINR(gstSalesOut.cgst + gstSalesOut.sgst + gstSalesOut.igst)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                CGST {formatINR(gstSalesOut.cgst)} · SGST {formatINR(gstSalesOut.sgst)} · IGST {formatINR(gstSalesOut.igst)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">Input GST Credit (Purchase ITC)</div>
              <div className="font-mono font-bold text-lg text-emerald-700 mt-1">
                {formatINR(gstPurchItc.cgst + gstPurchItc.sgst + gstPurchItc.igst)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                CGST {formatINR(gstPurchItc.cgst)} · SGST {formatINR(gstPurchItc.sgst)} · IGST {formatINR(gstPurchItc.igst)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">Net GST Liability (Output - ITC)</div>
              <div className="font-mono font-bold text-lg text-[#6b1422] mt-1">
                {formatINR(
                  gstSalesOut.cgst +
                    gstSalesOut.sgst +
                    gstSalesOut.igst -
                    (gstPurchItc.cgst + gstPurchItc.sgst + gstPurchItc.igst)
                )}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">GSTR-3B Net Offset Summary</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">TDS 194C Summary</div>
              <div className="font-mono font-bold text-sm text-slate-900 mt-1">Rec: {formatINR(gstSalesOut.tdsRec)}</div>
              <div className="font-mono font-bold text-sm text-rose-700 mt-0.5">Pay: {formatINR(gstPurchItc.tdsPay)}</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
              Purchase Input Tax Credit (GSTR-2B Match Register)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Bill No</th>
                    <th className="py-2.5 px-3 font-semibold">Vendor</th>
                    <th className="py-2.5 px-3 font-semibold">Vendor GSTIN</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Taxable</th>
                    <th className="py-2.5 px-3 font-semibold text-right">CGST</th>
                    <th className="py-2.5 px-3 font-semibold text-right">SGST</th>
                    <th className="py-2.5 px-3 font-semibold text-right">IGST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchaseBills.slice(0, 80).map((pb) => {
                    const v = parties.find((p) => p.id === pb.vendor_party_id);
                    return (
                      <tr key={pb.id} onClick={() => setSelectedPurchaseBill(pb)} className="hover:bg-slate-50 cursor-pointer">
                        <td className="py-2 px-3 font-mono font-semibold text-[#6b1422]">{pb.bill_number}</td>
                        <td className="py-2 px-3">{v?.party_name || '-'}</td>
                        <td className="py-2 px-3 font-mono">{v?.gstin || 'Unregistered'}</td>
                        <td className="py-2 px-3 text-right font-mono">{formatINR(pb.subtotal)}</td>
                        <td className="py-2 px-3 text-right font-mono">{formatINR(pb.cgst_amount)}</td>
                        <td className="py-2 px-3 text-right font-mono">{formatINR(pb.sgst_amount)}</td>
                        <td className="py-2 px-3 text-right font-mono">{formatINR(pb.igst_amount)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 9: BANK RECONCILIATION (BRS & CHEQUES) ================= */}
      {tab === 'brs' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Landmark className="w-5 h-5 text-[#6b1422]" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">Bank Reconciliation Statement (BRS) &amp; Cheque Tracker</h2>
                <div className="text-xs text-slate-500">Click Reconcile to mark cheque / NEFT bank statement clearing dates</div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={activeBrsAcctId}
                onChange={(e) => setBrsAccountId(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                {accounts
                  .filter((a) => a.sub_type === 'Bank' || a.sub_type === 'Cash')
                  .map((a) => (
                    <option key={a.id} value={a.id}>{a.code} — {a.account_name}</option>
                  ))}
              </select>
              {(['All', 'Unreconciled', 'Reconciled'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setBrsStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg border font-semibold ${
                    brsStatusFilter === st ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200">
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
                {brsVouchers.map((v) => (
                  <tr key={v.id} onClick={() => setSelectedVoucher(v)} className="hover:bg-slate-50 cursor-pointer">
                    <td className="py-2 px-3 font-mono">{formatDateIN(v.voucher_date)}</td>
                    <td className="py-2 px-3 font-mono font-semibold text-[#6b1422]">{v.voucher_number}</td>
                    <td className="py-2 px-3 font-mono">{v.cheque_no || v.reference_no || '-'}</td>
                    <td className="py-2 px-3 max-w-sm truncate">{v.narration}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold">{formatINR(v.total_debit)}</td>
                    <td className="py-2 px-3 font-mono">{v.bank_reconciled && v.bank_clear_date ? formatDateIN(v.bank_clear_date) : 'Pending'}</td>
                    <td className="py-2 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => void handleToggleReconcile(v)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-semibold ${
                          v.bank_reconciled
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{v.bank_reconciled ? 'Cleared' : 'Mark Cleared'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= PURCHASE BILL INSPECTOR MODAL ================= */}
      {selectedPurchaseBill && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" onClick={() => setSelectedPurchaseBill(null)}>
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="font-mono font-bold text-base text-[#6b1422]">{selectedPurchaseBill.bill_number}</div>
                <div className="text-slate-600">
                  Vendor: <strong>{parties.find((p) => p.id === selectedPurchaseBill.vendor_party_id)?.party_name || '-'}</strong> ·
                  Vendor Inv: <span className="font-mono">{selectedPurchaseBill.vendor_bill_no}</span> · Date {formatDateIN(selectedPurchaseBill.bill_date)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {selectedPurchaseBill.net_payable - selectedPurchaseBill.paid_amount > 0.5 && (
                  <button
                    type="button"
                    onClick={() => jumpToPayPurchaseBill(selectedPurchaseBill)}
                    className="px-3 py-1.5 bg-[#6b1422] text-white font-semibold rounded-lg"
                  >
                    Pay Against Bill
                  </button>
                )}
                <button type="button" onClick={() => setSelectedPurchaseBill(null)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {(() => {
              const items = purchaseBillItems.filter((it) => it.purchase_bill_id === selectedPurchaseBill.id);
              const payments = purchaseBillPayments.filter((p) => p.purchase_bill_id === selectedPurchaseBill.id);
              const due = Math.max(0, Math.round((selectedPurchaseBill.net_payable - selectedPurchaseBill.paid_amount) * 100) / 100);
              return (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-slate-500">Taxable Subtotal</div>
                      <div className="font-mono font-bold text-sm">{formatINR(selectedPurchaseBill.subtotal)}</div>
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-slate-500">Input GST ({selectedPurchaseBill.gst_mode})</div>
                      <div className="font-mono font-bold text-sm">
                        {formatINR(selectedPurchaseBill.cgst_amount + selectedPurchaseBill.sgst_amount + selectedPurchaseBill.igst_amount)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-slate-500">Net Payable (after TDS)</div>
                      <div className="font-mono font-bold text-sm">{formatINR(selectedPurchaseBill.net_payable)}</div>
                    </div>
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg">
                      <div className="text-rose-700">Balance Due</div>
                      <div className="font-mono font-bold text-sm text-rose-800">{formatINR(due)}</div>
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
                            <td className="py-2 px-3 font-medium">{it.item_description}</td>
                            <td className="py-2 px-3 font-mono">{it.hsn_code}</td>
                            <td className="py-2 px-3 text-right font-mono">{it.quantity} {it.unit}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatINR(it.rate)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatINR(it.gst_amount)} ({it.gst_rate}%)</td>
                            <td className="py-2 px-3 text-right font-mono font-semibold">{formatINR(it.line_total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {selectedPurchaseBill.attachment_doc_id && (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-[#6b1422]" />
                        <span>Attached Vendor Invoice Scan</span>
                      </div>
                      <SecureMediaImage
                        documentId={selectedPurchaseBill.attachment_doc_id}
                        alt={selectedPurchaseBill.bill_number}
                        clickable
                        className="w-36 h-24 rounded-lg object-cover border border-slate-200"
                      />
                    </div>
                  )}

                  {payments.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-800">Linked Payment Vouchers</div>
                      <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                        {payments.map((p) => {
                          const v = vouchers.find((vx) => vx.id === p.voucher_id);
                          return (
                            <div key={p.id} className="px-3 py-2 flex justify-between font-mono">
                              <span>{v?.voucher_number || p.voucher_id} · {formatDateIN(p.payment_date)}</span>
                              <span className="font-semibold text-emerald-700">{formatINR(p.allocated_amount)}</span>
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
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" onClick={() => setSelectedVoucher(null)}>
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-5 space-y-4 text-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="font-mono font-bold text-base text-[#6b1422]">{selectedVoucher.voucher_number}</div>
                <div className="text-slate-600">
                  {selectedVoucher.voucher_type} Voucher · {formatDateIN(selectedVoucher.voucher_date)} · Source: {selectedVoucher.source_module}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 rounded-lg font-semibold hover:bg-slate-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button type="button" onClick={() => setSelectedVoucher(null)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div><strong>Narration:</strong> {selectedVoucher.narration}</div>
              {(selectedVoucher.cheque_no || selectedVoucher.reference_no) && (
                <div className="mt-1 font-mono text-[11px]">
                  Cheque: {selectedVoucher.cheque_no || '-'} · Ref/UTR: {selectedVoucher.reference_no || '-'}
                </div>
              )}
            </div>

            {(() => {
              const lines = voucherLines.filter((vl) => vl.voucher_id === selectedVoucher.id);
              const linkedBills = purchaseBillPayments.filter((p) => p.voucher_id === selectedVoucher.id);
              return (
                <>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs text-left tabular-nums">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">Ledger Account</th>
                          <th className="py-2 px-3">Line Note</th>
                          <th className="py-2 px-3 text-right">Debit (₹)</th>
                          <th className="py-2 px-3 text-right">Credit (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {lines.map((l) => {
                          const acc = accounts.find((a) => a.id === l.account_id);
                          return (
                            <tr key={l.id}>
                              <td className="py-2 px-3 font-semibold">{acc ? `${acc.code} — ${acc.account_name}` : l.account_id}</td>
                              <td className="py-2 px-3 text-slate-600">{l.line_note}</td>
                              <td className="py-2 px-3 text-right font-mono">{l.debit ? formatINR(l.debit) : '-'}</td>
                              <td className="py-2 px-3 text-right font-mono">{l.credit ? formatINR(l.credit) : '-'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-slate-50 border-t border-slate-300 font-bold">
                        <tr>
                          <td colSpan={2} className="py-2 px-3">Total (Balanced)</td>
                          <td className="py-2 px-3 text-right font-mono">{formatINR(selectedVoucher.total_debit)}</td>
                          <td className="py-2 px-3 text-right font-mono">{formatINR(selectedVoucher.total_credit)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {linkedBills.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-800">Referenced Purchase Bills Settled</div>
                      <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                        {linkedBills.map((lb) => {
                          const pb = purchaseBills.find((x) => x.id === lb.purchase_bill_id);
                          return (
                            <div key={lb.id} className="px-3 py-2 flex justify-between font-mono">
                              <span>{pb?.bill_number || lb.purchase_bill_id}</span>
                              <span className="font-semibold text-emerald-700">{formatINR(lb.allocated_amount)}</span>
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
    </div>
  );
}
