import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  vouchers,
  voucherLines,
  workflowConfigs,
} from '../db/schema.ts';
import { logger } from './logger.ts';

type DbLike = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

// Indian GST 2-digit State Codes (CBIC)
export const INDIAN_STATE_GST_CODES: Record<string, string> = {
  'jammu and kashmir': '01',
  'himachal pradesh': '02',
  punjab: '03',
  chandigarh: '04',
  uttarakhand: '05',
  haryana: '06',
  delhi: '07',
  rajasthan: '08',
  'uttar pradesh': '09',
  bihar: '10',
  sikkim: '11',
  'arunachal pradesh': '12',
  nagaland: '13',
  manipur: '14',
  mizoram: '15',
  tripura: '16',
  meghalaya: '17',
  assam: '18',
  'west bengal': '19',
  jharkhand: '20',
  odisha: '21',
  orissa: '21',
  chhattisgarh: '22',
  'madhya pradesh': '23',
  gujarat: '24',
  'dadra and nagar haveli and daman and diu': '26',
  maharashtra: '27',
  'andhra pradesh': '37',
  karnataka: '29',
  goa: '30',
  lakshadweep: '31',
  kerala: '32',
  'tamil nadu': '33',
  puducherry: '34',
  'andaman and nicobar islands': '35',
  telangana: '36',
  ladakh: '38',
};

export function extractStateCode(
  gstin?: string | null,
  stateName?: string | null
): string | null {
  const cleanGstin = (gstin || '').trim().toUpperCase();
  if (/^\d{2}[A-Z0-9]{13}$/.test(cleanGstin)) {
    return cleanGstin.slice(0, 2);
  }
  const normState = (stateName || '').trim().toLowerCase();
  if (normState && INDIAN_STATE_GST_CODES[normState]) {
    return INDIAN_STATE_GST_CODES[normState];
  }
  return null;
}

/**
 * Resolves CGST_SGST (intra-state), IGST (inter-state), or Exempt using party GST applicability
 * plus GSTIN state code / state name comparison against the company's GSTIN/state.
 */
export function resolveGstModeForParty(params: {
  companyGstin?: string | null;
  companyState?: string | null;
  customerGstin?: string | null;
  customerState?: string | null;
  customerGstApplicability?: string | null;
  customerCustomGstRate?: number | string | null;
  companyDefaultGstRate?: number | string | null;
  requestedMode?: 'CGST_SGST' | 'IGST' | 'Exempt' | 'AUTO';
}): {
  gstMode: 'CGST_SGST' | 'IGST' | 'Exempt';
  effectiveGstRate: number;
  companyStateCode: string | null;
  customerStateCode: string | null;
  autoResolved: boolean;
  reason: string;
} {
  const companyStateCode = extractStateCode(params.companyGstin, params.companyState);
  const customerStateCode = extractStateCode(params.customerGstin, params.customerState);
  const defaultRate = Number(params.companyDefaultGstRate ?? 18);
  const safeDefaultRate = Number.isFinite(defaultRate) ? defaultRate : 18;
  const applicability = (params.customerGstApplicability || 'taxable_gst').trim().toLowerCase();

  if (applicability === 'non_gst' || params.requestedMode === 'Exempt') {
    return {
      gstMode: 'Exempt',
      effectiveGstRate: 0,
      companyStateCode,
      customerStateCode,
      autoResolved: applicability === 'non_gst',
      reason:
        applicability === 'non_gst'
          ? 'Party configured as Non-GST / Exempt in Party Master'
          : 'Exempt / Bill of Supply selected',
    };
  }

  const effectiveGstRate =
    applicability === 'custom' &&
    params.customerCustomGstRate !== null &&
    params.customerCustomGstRate !== undefined &&
    Number.isFinite(Number(params.customerCustomGstRate))
      ? Number(params.customerCustomGstRate)
      : safeDefaultRate;

  if (companyStateCode && customerStateCode) {
    const sameState = companyStateCode === customerStateCode;
    return {
      gstMode: sameState ? 'CGST_SGST' : 'IGST',
      effectiveGstRate,
      companyStateCode,
      customerStateCode,
      autoResolved: true,
      reason: sameState
        ? `Same state (${companyStateCode}) -> CGST + SGST`
        : `Different states (${companyStateCode} vs ${customerStateCode}) -> IGST`,
    };
  }

  return {
    gstMode: params.requestedMode === 'IGST' ? 'IGST' : 'CGST_SGST',
    effectiveGstRate,
    companyStateCode,
    customerStateCode,
    autoResolved: false,
    reason: 'Fallback GST mode (missing company or party state code)',
  };
}

// ==================== WORKFLOW GATE RULE ENFORCEMENT ====================

export async function isWorkflowGateEnabled(
  companyId: number,
  gateRule: string,
  executor: DbLike = db
): Promise<boolean> {
  const [row] = await executor
    .select({ isEnabled: workflowConfigs.isEnabled })
    .from(workflowConfigs)
    .where(
      and(
        eq(workflowConfigs.companyId, companyId),
        eq(workflowConfigs.gateRule, gateRule)
      )
    )
    .limit(1);
  return Boolean(row?.isEnabled);
}

// ==================== SYSTEM LEDGER RESOLUTION ====================

const SYSTEM_ACCOUNTS: Record<
  string,
  {
    name: string;
    group: 'Asset' | 'Liability' | 'Income' | 'Expense' | 'Equity';
    subType: string;
    expenseClassification: 'none' | 'direct_operating' | 'indirect_overhead';
    openingSide: 'Dr' | 'Cr';
  }
> = {
  '1001': { name: 'Cash in Hand', group: 'Asset', subType: 'Cash', expenseClassification: 'none', openingSide: 'Dr' },
  '1002': { name: 'HDFC Current A/c', group: 'Asset', subType: 'Bank', expenseClassification: 'none', openingSide: 'Dr' },
  '1003': { name: 'FASTag Corporate Wallet', group: 'Asset', subType: 'Bank', expenseClassification: 'none', openingSide: 'Dr' },
  '1101': { name: 'Sundry Debtors (Customers)', group: 'Asset', subType: 'Receivable', expenseClassification: 'none', openingSide: 'Dr' },
  '1102': { name: 'GST Input Credit (ITC)', group: 'Asset', subType: 'Tax', expenseClassification: 'none', openingSide: 'Dr' },
  '1103': { name: 'Driver Advances Receivable', group: 'Asset', subType: 'Receivable', expenseClassification: 'none', openingSide: 'Dr' },
  '2001': { name: 'Fleet & Freight Creditors', group: 'Liability', subType: 'Payable', expenseClassification: 'none', openingSide: 'Cr' },
  '2002': { name: 'Fuel & Pump Creditors', group: 'Liability', subType: 'Payable', expenseClassification: 'none', openingSide: 'Cr' },
  '2101': { name: 'GST Output Liability', group: 'Liability', subType: 'Tax', expenseClassification: 'none', openingSide: 'Cr' },
  '2102': { name: 'TDS Payable', group: 'Liability', subType: 'Tax', expenseClassification: 'none', openingSide: 'Cr' },
  '4001': { name: 'Freight & Transport Income', group: 'Income', subType: 'DirectIncome', expenseClassification: 'none', openingSide: 'Cr' },
  '4002': { name: 'Commission & Service Charge Income', group: 'Income', subType: 'DirectIncome', expenseClassification: 'none', openingSide: 'Cr' },
  '5001': { name: 'Diesel & Fuel Expenses', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
  '5002': { name: 'Driver Salary & Trip Bata', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
  '5003': { name: 'Repairs & Maintenance', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
  '5004': { name: 'Toll & FASTag Expenses', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
  '5005': { name: 'Insurance & Permit Expenses', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
  '5006': { name: 'Office & Admin Expenses', group: 'Expense', subType: 'General', expenseClassification: 'indirect_overhead', openingSide: 'Dr' },
  '5007': { name: 'Tyres & Spare Parts', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
  '5008': { name: 'Vehicle Loan / EMI Expense', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
  '5009': { name: 'Fleet Hire & Attached Vehicle Freight', group: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingSide: 'Dr' },
};

export async function ensureLedgerByCode(
  tx: DbLike,
  companyId: number,
  code: string
): Promise<number> {
  const [existing] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.companyId, companyId), eq(accounts.code, code)))
    .limit(1);
  if (existing) return existing.id;

  const def = SYSTEM_ACCOUNTS[code] || {
    name: `Ledger ${code}`,
    group: 'Expense' as const,
    subType: 'General',
    expenseClassification: 'indirect_overhead' as const,
    openingSide: 'Dr' as const,
  };

  const [created] = await tx
    .insert(accounts)
    .values({
      companyId,
      code,
      accountName: def.name,
      accountGroup: def.group,
      subType: def.subType,
      expenseClassification: def.expenseClassification,
      openingBalance: '0.00',
      openingSide: def.openingSide,
      isSystem: true,
    })
    .onConflictDoNothing()
    .returning({ id: accounts.id });

  if (created) return created.id;

  const [refetched] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.companyId, companyId), eq(accounts.code, code)))
    .limit(1);
  return refetched.id;
}

async function resolvePaymentCreditLedger(
  tx: DbLike,
  companyId: number,
  paymentMode: string,
  accountName?: string | null,
  creditDefaultCode = '2001'
): Promise<number> {
  const mode = (paymentMode || '').trim().toLowerCase();
  const acct = (accountName || '').trim().toLowerCase();

  if (mode === 'fastag' || mode === 'wallet' || acct.includes('fastag')) {
    return ensureLedgerByCode(tx, companyId, '1003');
  }
  if (mode === 'cash' || acct === 'cash' || acct.includes('cash in hand')) {
    return ensureLedgerByCode(tx, companyId, '1001');
  }
  if (mode === 'credit' || mode === 'unpaid') {
    return ensureLedgerByCode(tx, companyId, creditDefaultCode);
  }

  if (accountName && accountName.trim()) {
    const bankAccounts = await tx
      .select({ id: accounts.id, accountName: accounts.accountName })
      .from(accounts)
      .where(and(eq(accounts.companyId, companyId), eq(accounts.subType, 'Bank')));
    const match = bankAccounts.find(
      (b) => b.accountName.trim().toLowerCase() === acct
    );
    if (match) return match.id;
    if (bankAccounts.length > 0) return bankAccounts[0].id;
  }

  return ensureLedgerByCode(tx, companyId, '1002');
}

function resolveExpenseDebitCode(category: string): string {
  const c = (category || '').trim().toLowerCase();
  if (c.includes('toll') || c.includes('fastag')) return '5004';
  if (c.includes('diesel') || c.includes('fuel')) return '5001';
  if (c.includes('tyre') || c.includes('tire') || c.includes('spare')) return '5007';
  if (c.includes('repair') || c.includes('maint') || c.includes('service') || c.includes('workshop')) return '5003';
  if (c.includes('insur') || c.includes('permit') || c.includes('rto') || c.includes('puc') || c.includes('fitness') || c.includes('tax')) return '5005';
  if (c.includes('bhatta') || c.includes('bata') || c.includes('driver') || c.includes('salary') || c.includes('food')) return '5002';
  if (c.includes('emi') || c.includes('loan')) return '5008';
  return '5006';
}

interface PostingLine {
  accountId: number;
  debit: number;
  credit: number;
  lineNote?: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Core balanced double-entry upsert helper.
 * Guarantees Sum(Dr) === Sum(Cr) before persisting inside `tx`.
 */
export async function upsertBalancedVoucher(
  tx: DbLike,
  params: {
    companyId: number;
    existingVoucherId?: number | null;
    voucherNumber: string;
    voucherType: 'Sales' | 'Purchase' | 'Payment' | 'Receipt' | 'Journal' | 'Contra';
    voucherDate: string;
    narration: string;
    referenceNo?: string | null;
    supplierId?: number | null;
    customerId?: number | null;
    lines: PostingLine[];
    userId?: number | null;
  }
): Promise<number | null> {
  const cleanLines = params.lines
    .map((l) => ({
      accountId: l.accountId,
      debit: round2(Math.max(0, l.debit)),
      credit: round2(Math.max(0, l.credit)),
      lineNote: l.lineNote || params.narration,
    }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  if (cleanLines.length < 2) {
    return params.existingVoucherId ?? null;
  }

  const totalDebit = round2(cleanLines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(cleanLines.reduce((s, l) => s + l.credit, 0));

  if (totalDebit <= 0 || Math.abs(totalDebit - totalCredit) > 0.02) {
    throw new Error(
      `Unbalanced double-entry voucher blocked (${params.voucherNumber}): Dr ${totalDebit.toFixed(2)} vs Cr ${totalCredit.toFixed(2)}`
    );
  }

  const drift = round2(totalDebit - totalCredit);
  if (drift !== 0) {
    const creditLine = cleanLines.find((l) => l.credit > Math.abs(drift));
    if (creditLine) {
      creditLine.credit = round2(creditLine.credit + drift);
    }
  }

  const finalDr = round2(cleanLines.reduce((s, l) => s + l.debit, 0));
  const finalCr = round2(cleanLines.reduce((s, l) => s + l.credit, 0));

  let voucherId = params.existingVoucherId ?? null;

  if (voucherId) {
    const [existing] = await tx
      .select({ id: vouchers.id })
      .from(vouchers)
      .where(and(eq(vouchers.id, voucherId), eq(vouchers.companyId, params.companyId)))
      .limit(1);

    if (existing) {
      await tx
        .update(vouchers)
        .set({
          voucherType: params.voucherType,
          voucherDate: params.voucherDate,
          narration: params.narration,
          referenceNo: params.referenceNo ?? null,
          supplierId: params.supplierId ?? null,
          customerId: params.customerId ?? null,
          totalDebit: finalDr.toFixed(2),
          totalCredit: finalCr.toFixed(2),
        })
        .where(and(eq(vouchers.id, voucherId), eq(vouchers.companyId, params.companyId)));

      await tx
        .delete(voucherLines)
        .where(and(eq(voucherLines.voucherId, voucherId), eq(voucherLines.companyId, params.companyId)));
    } else {
      voucherId = null;
    }
  }

  if (!voucherId) {
    let candidateNo = params.voucherNumber.trim().toUpperCase().slice(0, 64);
    const [dup] = await tx
      .select({ id: vouchers.id })
      .from(vouchers)
      .where(and(eq(vouchers.companyId, params.companyId), eq(vouchers.voucherNumber, candidateNo)))
      .limit(1);
    if (dup) {
      candidateNo = `${candidateNo}-${Date.now().toString().slice(-5)}`;
    }

    const [created] = await tx
      .insert(vouchers)
      .values({
        companyId: params.companyId,
        voucherNumber: candidateNo,
        voucherType: params.voucherType,
        voucherDate: params.voucherDate,
        narration: params.narration,
        referenceNo: params.referenceNo ?? null,
        supplierId: params.supplierId ?? null,
        customerId: params.customerId ?? null,
        totalDebit: finalDr.toFixed(2),
        totalCredit: finalCr.toFixed(2),
        createdBy: params.userId ?? null,
      })
      .returning({ id: vouchers.id });
    voucherId = created.id;
  }

  await tx.insert(voucherLines).values(
    cleanLines.map((l) => ({
      companyId: params.companyId,
      voucherId: voucherId!,
      accountId: l.accountId,
      debit: l.debit.toFixed(2),
      credit: l.credit.toFixed(2),
      lineNote: l.lineNote,
    }))
  );

  return voucherId;
}

export async function deleteLinkedVoucher(
  tx: DbLike,
  companyId: number,
  voucherId: number | null | undefined
): Promise<void> {
  if (!voucherId) return;
  await tx
    .delete(voucherLines)
    .where(and(eq(voucherLines.voucherId, voucherId), eq(voucherLines.companyId, companyId)));
  await tx
    .delete(vouchers)
    .where(and(eq(vouchers.id, voucherId), eq(vouchers.companyId, companyId)));
}

// ==================== MODULE-SPECIFIC DOUBLE-ENTRY POSTERS ====================

export async function syncFreightBillVoucher(
  tx: DbLike,
  params: {
    companyId: number;
    billId: number;
    existingVoucherId?: number | null;
    billNumber: string;
    billDate: string;
    customerId: number;
    customerName: string;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    roundOff: number;
    finalBillAmount: number;
    gstMode: string;
    userId?: number | null;
  }
): Promise<number | null> {
  const finalAmt = round2(params.finalBillAmount);
  if (finalAmt <= 0) return params.existingVoucherId ?? null;

  const drDebtorsId = await ensureLedgerByCode(tx, params.companyId, '1101');
  const crFreightIncomeId = await ensureLedgerByCode(tx, params.companyId, '4001');
  const crGstOutputId = await ensureLedgerByCode(tx, params.companyId, '2101');

  const totalGst = round2(params.cgstAmount + params.sgstAmount + params.igstAmount);
  const netRevenue = round2(Math.max(0, finalAmt - totalGst));

  const lines: PostingLine[] = [
    {
      accountId: drDebtorsId,
      debit: finalAmt,
      credit: 0,
      lineNote: `Freight Invoice ${params.billNumber} - ${params.customerName}`,
    },
    {
      accountId: crFreightIncomeId,
      debit: 0,
      credit: netRevenue,
      lineNote: `Freight & Transport Revenue (${params.billNumber})`,
    },
  ];

  if (totalGst > 0) {
    const gstLabel =
      params.gstMode === 'IGST'
        ? `Output IGST ₹${params.igstAmount.toFixed(2)}`
        : `Output CGST ₹${params.cgstAmount.toFixed(2)} + SGST ₹${params.sgstAmount.toFixed(2)}`;
    lines.push({
      accountId: crGstOutputId,
      debit: 0,
      credit: totalGst,
      lineNote: gstLabel,
    });
  }

  return upsertBalancedVoucher(tx, {
    companyId: params.companyId,
    existingVoucherId: params.existingVoucherId,
    voucherNumber: `FB-${params.billNumber}`,
    voucherType: 'Sales',
    voucherDate: params.billDate,
    narration: `Freight Bill ${params.billNumber} raised to ${params.customerName} (${params.gstMode})`,
    referenceNo: params.billNumber,
    customerId: params.customerId,
    lines,
    userId: params.userId,
  });
}

export async function syncDieselEntryVoucher(
  tx: DbLike,
  params: {
    companyId: number;
    dieselId: number;
    existingVoucherId?: number | null;
    entryDate: string;
    vehicleReg: string;
    lrNumber?: string | null;
    pumpName: string;
    quantityLitres: number;
    totalAmount: number;
    paymentMode: string;
    invoiceNumber?: string | null;
    supplierId?: number | null;
    userId?: number | null;
  }
): Promise<number | null> {
  const amt = round2(params.totalAmount);
  if (amt <= 0) return params.existingVoucherId ?? null;

  const drDieselId = await ensureLedgerByCode(tx, params.companyId, '5001');
  const crLedgerId = await resolvePaymentCreditLedger(
    tx,
    params.companyId,
    params.paymentMode,
    null,
    '2002'
  );

  const isCredit = (params.paymentMode || '').toLowerCase() === 'credit';
  const lrTag = params.lrNumber ? ` · LR ${params.lrNumber}` : '';

  return upsertBalancedVoucher(tx, {
    companyId: params.companyId,
    existingVoucherId: params.existingVoucherId,
    voucherNumber: `DSL-${params.dieselId}`,
    voucherType: isCredit ? 'Purchase' : 'Payment',
    voucherDate: params.entryDate,
    narration: `Diesel ${params.quantityLitres.toFixed(1)}L for ${params.vehicleReg} at ${params.pumpName}${lrTag}`,
    referenceNo: params.invoiceNumber || `DSL-${params.dieselId}`,
    supplierId: params.supplierId ?? null,
    lines: [
      {
        accountId: drDieselId,
        debit: amt,
        credit: 0,
        lineNote: `${params.vehicleReg} · ${params.quantityLitres.toFixed(2)}L @ ${params.pumpName}`,
      },
      {
        accountId: crLedgerId,
        debit: 0,
        credit: amt,
        lineNote: `Mode: ${params.paymentMode}`,
      },
    ],
    userId: params.userId,
  });
}

export async function syncVehicleExpenseVoucher(
  tx: DbLike,
  params: {
    companyId: number;
    expenseId: number;
    existingVoucherId?: number | null;
    expenseDate: string;
    vehicleReg: string;
    lrNumber?: string | null;
    category: string;
    amount: number;
    paymentMode: string;
    accountName?: string | null;
    referenceNumber?: string | null;
    userId?: number | null;
  }
): Promise<number | null> {
  if (params.category === 'Vehicle Loan EMI') {
    return params.existingVoucherId ?? null;
  }
  const amt = round2(params.amount);
  if (amt <= 0) return params.existingVoucherId ?? null;

  const debitCode = resolveExpenseDebitCode(params.category);
  const drExpId = await ensureLedgerByCode(tx, params.companyId, debitCode);
  const crLedgerId = await resolvePaymentCreditLedger(
    tx,
    params.companyId,
    params.paymentMode,
    params.accountName,
    '2001'
  );

  const lrTag = params.lrNumber ? ` · LR ${params.lrNumber}` : '';

  return upsertBalancedVoucher(tx, {
    companyId: params.companyId,
    existingVoucherId: params.existingVoucherId,
    voucherNumber: `EXP-${params.expenseId}`,
    voucherType: 'Payment',
    voucherDate: params.expenseDate,
    narration: `${params.category} expense for ${params.vehicleReg}${lrTag}`,
    referenceNo: params.referenceNumber || `EXP-${params.expenseId}`,
    lines: [
      {
        accountId: drExpId,
        debit: amt,
        credit: 0,
        lineNote: `${params.category} (${params.vehicleReg})`,
      },
      {
        accountId: crLedgerId,
        debit: 0,
        credit: amt,
        lineNote: `${params.accountName || params.paymentMode}`,
      },
    ],
    userId: params.userId,
  });
}

export async function syncDriverSettlementVoucher(
  tx: DbLike,
  params: {
    companyId: number;
    settlementId: number;
    existingVoucherId?: number | null;
    settlementNumber: string;
    settlementDate: string;
    driverName: string;
    grossPayable: number;
    advancesDeducted: number;
    otherDeductions: number;
    netPayable: number;
    paymentStatus: string;
    paymentMode: string;
    paymentReference?: string | null;
    userId?: number | null;
  }
): Promise<number | null> {
  const gross = round2(params.grossPayable);
  if (gross <= 0) return params.existingVoucherId ?? null;

  const drSalaryId = await ensureLedgerByCode(tx, params.companyId, '5002');
  const crAdvanceId = await ensureLedgerByCode(tx, params.companyId, '1103');
  const isPaid = params.paymentStatus.toLowerCase() === 'paid';
  const crPayableOrCashId = isPaid
    ? await resolvePaymentCreditLedger(tx, params.companyId, params.paymentMode, null, '1001')
    : await ensureLedgerByCode(tx, params.companyId, '2001');

  const deductions = round2(params.advancesDeducted + params.otherDeductions);
  const net = round2(Math.max(0, gross - deductions));

  const lines: PostingLine[] = [
    {
      accountId: drSalaryId,
      debit: gross,
      credit: 0,
      lineNote: `Driver Salary & Trip Bhatta — ${params.driverName} (${params.settlementNumber})`,
    },
  ];
  if (deductions > 0) {
    lines.push({
      accountId: crAdvanceId,
      debit: 0,
      credit: Math.min(gross, deductions),
      lineNote: `Advance / Deduction Recovery — ${params.driverName}`,
    });
  }
  if (net > 0) {
    lines.push({
      accountId: crPayableOrCashId,
      debit: 0,
      credit: net,
      lineNote: isPaid
        ? `Paid via ${params.paymentMode} ${params.paymentReference || ''}`.trim()
        : `Accrued Driver Salary Payable — ${params.driverName}`,
    });
  }

  return upsertBalancedVoucher(tx, {
    companyId: params.companyId,
    existingVoucherId: params.existingVoucherId,
    voucherNumber: `DSAL-${params.settlementNumber}`,
    voucherType: isPaid ? 'Payment' : 'Journal',
    voucherDate: params.settlementDate,
    narration: `Driver Salary Settlement ${params.settlementNumber} — ${params.driverName} (${isPaid ? `Paid via ${params.paymentMode}` : 'Accrued'})`,
    referenceNo: params.paymentReference || params.settlementNumber,
    lines,
    userId: params.userId,
  });
}

export async function syncOwnerStatementVoucher(
  tx: DbLike,
  params: {
    companyId: number;
    statementId: number;
    existingVoucherId?: number | null;
    statementNumber: string;
    statementDate: string;
    ownerName: string;
    grossFreight: number;
    shortageDeduction: number;
    advanceDeduction: number;
    dieselDeduction: number;
    tdsAmount: number;
    serviceCharge: number;
    roundOff: number;
    netPayableAmount: number;
    paymentStatus: string;
    userId?: number | null;
  }
): Promise<number | null> {
  const grossAdjusted = round2(params.grossFreight + params.roundOff);
  if (grossAdjusted <= 0) return params.existingVoucherId ?? null;

  const drFleetHireId = await ensureLedgerByCode(tx, params.companyId, '5009');
  const crTdsId = await ensureLedgerByCode(tx, params.companyId, '2102');
  const crCommissionId = await ensureLedgerByCode(tx, params.companyId, '4002');
  const crDieselRecoveryId = await ensureLedgerByCode(tx, params.companyId, '5001');
  const crAdvanceRecoveryId = await ensureLedgerByCode(tx, params.companyId, '1103');
  const isPaid = params.paymentStatus.toLowerCase() === 'paid';
  const crOwnerSettlementId = isPaid
    ? await ensureLedgerByCode(tx, params.companyId, '1002')
    : await ensureLedgerByCode(tx, params.companyId, '2001');

  const lines: PostingLine[] = [
    {
      accountId: drFleetHireId,
      debit: grossAdjusted,
      credit: 0,
      lineNote: `Attached/Market Fleet Hire — ${params.ownerName} (${params.statementNumber})`,
    },
  ];

  let totalCredits = 0;
  const addCr = (accountId: number, amt: number, lineNote: string) => {
    const val = round2(Math.max(0, amt));
    if (val > 0) {
      lines.push({ accountId, debit: 0, credit: val, lineNote });
      totalCredits = round2(totalCredits + val);
    }
  };

  addCr(crTdsId, params.tdsAmount, `194C TDS Deducted — ${params.ownerName}`);
  addCr(crCommissionId, params.serviceCharge, `Commission / Service Charge — ${params.statementNumber}`);
  addCr(crDieselRecoveryId, params.dieselDeduction, `Diesel Recovery from Owner — ${params.ownerName}`);
  addCr(
    crAdvanceRecoveryId,
    round2(params.advanceDeduction + params.shortageDeduction),
    `Advance & Shortage Recovery — ${params.ownerName}`
  );

  const remainingNet = round2(grossAdjusted - totalCredits);
  if (remainingNet > 0) {
    addCr(
      crOwnerSettlementId,
      remainingNet,
      isPaid
        ? `Owner Settlement Paid — ${params.ownerName}`
        : `Owner Settlement Payable — ${params.ownerName}`
    );
  } else if (remainingNet < 0) {
    lines.push({
      accountId: crAdvanceRecoveryId,
      debit: Math.abs(remainingNet),
      credit: 0,
      lineNote: `Net Recoverable from Owner — ${params.ownerName}`,
    });
  }

  try {
    return await upsertBalancedVoucher(tx, {
      companyId: params.companyId,
      existingVoucherId: params.existingVoucherId,
      voucherNumber: `OST-${params.statementNumber}`,
      voucherType: isPaid ? 'Payment' : 'Journal',
      voucherDate: params.statementDate,
      narration: `Vehicle Owner Statement ${params.statementNumber} — ${params.ownerName} (Net ₹${params.netPayableAmount.toFixed(2)})`,
      referenceNo: params.statementNumber,
      lines,
      userId: params.userId,
    });
  } catch (err) {
    logger.error('accounting-engine', 'owner_statement_voucher_failed', 'Failed to post owner statement voucher', {
      companyId: params.companyId,
      meta: { statementNumber: params.statementNumber, error: err instanceof Error ? err.message : String(err) },
    });
    throw err;
  }
}

/**
 * Computes live ledger P&L summary directly from posted vouchers & voucher_lines
 * so Owner Dashboard profitability and Accounting P&L stay strictly aligned.
 */
export async function computePostedLedgerPnL(
  companyId: number,
  executor: DbLike = db
): Promise<{
  totalIncome: number;
  totalExpense: number;
  directOperatingExpense: number;
  indirectOverheadExpense: number;
  grossOperatingProfit: number;
  netProfit: number;
  freightIncome: number;
  dieselExpense: number;
  tollExpense: number;
  driverSalaryExpense: number;
  fleetHireExpense: number;
  otherOperatingExpense: number;
  voucherCount: number;
}> {
  const [companyAccounts, companyVouchers, lines] = await Promise.all([
    executor.select().from(accounts).where(eq(accounts.companyId, companyId)),
    executor.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.companyId, companyId)),
    executor.select().from(voucherLines).where(eq(voucherLines.companyId, companyId)),
  ]);

  const acctById = new Map(companyAccounts.map((a) => [a.id, a]));
  let totalIncome = 0;
  let totalExpense = 0;
  let directOperatingExpense = 0;
  let indirectOverheadExpense = 0;
  let freightIncome = 0;
  let dieselExpense = 0;
  let tollExpense = 0;
  let driverSalaryExpense = 0;
  let fleetHireExpense = 0;
  let otherOperatingExpense = 0;

  for (const l of lines) {
    const acct = acctById.get(l.accountId);
    if (!acct) continue;
    const dr = Number(l.debit || 0);
    const cr = Number(l.credit || 0);
    if (acct.accountGroup === 'Income') {
      const net = cr - dr;
      totalIncome += net;
      if (acct.code === '4001') freightIncome += net;
    } else if (acct.accountGroup === 'Expense') {
      const net = dr - cr;
      totalExpense += net;
      if (acct.expenseClassification === 'indirect_overhead' || (acct.expenseClassification !== 'direct_operating' && acct.subType !== 'DirectExpense')) {
        indirectOverheadExpense += net;
      } else {
        directOperatingExpense += net;
      }
      if (acct.code === '5001') dieselExpense += net;
      else if (acct.code === '5004') tollExpense += net;
      else if (acct.code === '5002') driverSalaryExpense += net;
      else if (acct.code === '5009') fleetHireExpense += net;
      else otherOperatingExpense += net;
    }
  }

  return {
    totalIncome: round2(totalIncome),
    totalExpense: round2(totalExpense),
    directOperatingExpense: round2(directOperatingExpense),
    indirectOverheadExpense: round2(indirectOverheadExpense),
    grossOperatingProfit: round2(totalIncome - directOperatingExpense),
    netProfit: round2(totalIncome - totalExpense),
    freightIncome: round2(freightIncome),
    dieselExpense: round2(dieselExpense),
    tollExpense: round2(tollExpense),
    driverSalaryExpense: round2(driverSalaryExpense),
    fleetHireExpense: round2(fleetHireExpense),
    otherOperatingExpense: round2(otherOperatingExpense),
    voucherCount: companyVouchers.length,
  };
}
