import { Router } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  accounts,
  companies,
  consignorsConsignees,
  customers,
  documents,
  lrs,
  purchaseBillItems,
  purchaseBillPayments,
  purchaseBills,
  suppliers,
  vehicles,
  voucherLines,
  vouchers,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { validateBuiltinCustomFields } from './builtin-custom-validator.ts';
import { isWorkflowGateEnabled } from './accounting-engine.ts';

export const accountingRouter = Router();

export const DEFAULT_CHART_OF_ACCOUNTS = [
  { code: '1001', accountName: 'Office Petty Cash', accountGroup: 'Asset', subType: 'Cash', expenseClassification: 'none', openingBalance: '125000.00', openingSide: 'Dr', isSystem: true },
  { code: '1002', accountName: 'HDFC Bank Current A/c', accountGroup: 'Asset', subType: 'Bank', expenseClassification: 'none', openingBalance: '1450000.00', openingSide: 'Dr', isSystem: true },
  { code: '1003', accountName: 'HDFC Corporate FASTag Wallet', accountGroup: 'Asset', subType: 'Bank', expenseClassification: 'none', openingBalance: '85000.00', openingSide: 'Dr', isSystem: true },
  { code: '1101', accountName: 'Trade Receivables (Customers)', accountGroup: 'Asset', subType: 'Receivable', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '1201', accountName: 'Input CGST Credit (ITC)', accountGroup: 'Asset', subType: 'Tax', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '1202', accountName: 'Input SGST Credit (ITC)', accountGroup: 'Asset', subType: 'Tax', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '1203', accountName: 'Input IGST Credit (ITC)', accountGroup: 'Asset', subType: 'Tax', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '1204', accountName: 'TDS Receivable (194C)', accountGroup: 'Asset', subType: 'Tax', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '2001', accountName: 'Freight & Fleet Creditors', accountGroup: 'Liability', subType: 'Payable', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Cr', isSystem: true },
  { code: '2002', accountName: 'Vendor Payable (Suppliers & Pumps)', accountGroup: 'Liability', subType: 'Payable', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Cr', isSystem: true },
  { code: '2101', accountName: 'Output GST Liability', accountGroup: 'Liability', subType: 'Tax', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Cr', isSystem: true },
  { code: '2102', accountName: 'TDS Payable (194C / 194J)', accountGroup: 'Liability', subType: 'Tax', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Cr', isSystem: true },
  { code: '3001', accountName: 'Owner Capital & Retained Equity', accountGroup: 'Equity', subType: 'Capital', expenseClassification: 'none', openingBalance: '1660000.00', openingSide: 'Cr', isSystem: true },
  { code: '4001', accountName: 'Freight Revenue Income', accountGroup: 'Income', subType: 'DirectIncome', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Cr', isSystem: true },
  { code: '4002', accountName: 'Detention & Misc Transport Income', accountGroup: 'Income', subType: 'DirectIncome', expenseClassification: 'none', openingBalance: '0.00', openingSide: 'Cr', isSystem: true },
  { code: '5001', accountName: 'Diesel & Fuel Expenses', accountGroup: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '5002', accountName: 'Driver Salary & Trip Bata', accountGroup: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '5003', accountName: 'Vehicle Repairs & Maintenance', accountGroup: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '5004', accountName: 'Toll & FASTag Expenses', accountGroup: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '5005', accountName: 'Insurance, Permit & RTO Compliance', accountGroup: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '5006', accountName: 'Office & Administrative Expenses', accountGroup: 'Expense', subType: 'IndirectExpense', expenseClassification: 'indirect_overhead', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '5007', accountName: 'Tyres, Spares & Workshop Purchases', accountGroup: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
  { code: '5008', accountName: 'Vehicle Loan / EMI Expense', accountGroup: 'Expense', subType: 'DirectExpense', expenseClassification: 'direct_operating', openingBalance: '0.00', openingSide: 'Dr', isSystem: true },
];

export async function ensureDefaultChartOfAccounts(
  companyId: number,
  options?: { zeroBalances?: boolean }
) {
  const existing = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.companyId, companyId))
    .limit(1);

  if (existing.length > 0) return;

  await db
    .insert(accounts)
    .values(
      DEFAULT_CHART_OF_ACCOUNTS.map((a) => ({
        companyId,
        code: a.code,
        accountName: a.accountName,
        accountGroup: a.accountGroup,
        subType: a.subType,
        expenseClassification: a.expenseClassification,
        openingBalance: options?.zeroBalances ? '0.00' : a.openingBalance,
        openingSide: a.openingSide,
        isSystem: a.isSystem,
      }))
    )
    .onConflictDoNothing();
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function num(v: string | number | null | undefined): number {
  const parsed = Number(v ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function computeStatements(
  accountRows: Array<typeof accounts.$inferSelect>,
  lineRows: Array<typeof voucherLines.$inferSelect>
) {
  const drByAcc = new Map<number, number>();
  const crByAcc = new Map<number, number>();
  for (const line of lineRows) {
    drByAcc.set(line.accountId, round2((drByAcc.get(line.accountId) || 0) + num(line.debit)));
    crByAcc.set(line.accountId, round2((crByAcc.get(line.accountId) || 0) + num(line.credit)));
  }

  const trialBalance = accountRows.map((a) => {
    const openSigned = a.openingSide === 'Dr' ? num(a.openingBalance) : -num(a.openingBalance);
    const periodDr = drByAcc.get(a.id) || 0;
    const periodCr = crByAcc.get(a.id) || 0;
    const netSigned = round2(openSigned + periodDr - periodCr);
    return {
      id: a.id,
      code: a.code,
      accountName: a.accountName,
      accountGroup: a.accountGroup,
      subType: a.subType,
      expenseClassification: a.expenseClassification || 'none',
      closingDebit: netSigned > 0 ? netSigned : 0,
      closingCredit: netSigned < 0 ? Math.abs(netSigned) : 0,
      netSigned,
    };
  });

  const trialBalanceTotals = {
    debit: round2(trialBalance.reduce((s, r) => s + r.closingDebit, 0)),
    credit: round2(trialBalance.reduce((s, r) => s + r.closingCredit, 0)),
  };

  const incomes = trialBalance
    .filter((r) => r.accountGroup === 'Income')
    .map((r) => ({ id: r.id, code: r.code, accountName: r.accountName, amount: round2(-r.netSigned) }));
  const expenses = trialBalance
    .filter((r) => r.accountGroup === 'Expense')
    .map((r) => ({
      id: r.id,
      code: r.code,
      accountName: r.accountName,
      expenseClassification:
        r.expenseClassification === 'direct_operating' || r.expenseClassification === 'indirect_overhead'
          ? r.expenseClassification
          : r.subType === 'DirectExpense'
          ? 'direct_operating'
          : 'indirect_overhead',
      amount: round2(r.netSigned),
    }));

  const directOperatingExpenses = expenses.filter((e) => e.expenseClassification === 'direct_operating');
  const indirectOverheadExpenses = expenses.filter((e) => e.expenseClassification !== 'direct_operating');
  const totalDirectExpense = round2(directOperatingExpenses.reduce((s, e) => s + e.amount, 0));
  const totalIndirectExpense = round2(indirectOverheadExpenses.reduce((s, e) => s + e.amount, 0));

  const totalIncome = round2(incomes.reduce((s, i) => s + i.amount, 0));
  const totalExpense = round2(expenses.reduce((s, e) => s + e.amount, 0));
  const grossOperatingProfit = round2(totalIncome - totalDirectExpense);
  const netProfit = round2(totalIncome - totalExpense);

  const assets = trialBalance
    .filter((r) => r.accountGroup === 'Asset')
    .map((r) => ({ id: r.id, code: r.code, accountName: r.accountName, amount: round2(r.netSigned) }));
  const liabilities = trialBalance
    .filter((r) => r.accountGroup === 'Liability')
    .map((r) => ({ id: r.id, code: r.code, accountName: r.accountName, amount: round2(-r.netSigned) }));
  const equity = trialBalance
    .filter((r) => r.accountGroup === 'Equity')
    .map((r) => ({ id: r.id, code: r.code, accountName: r.accountName, amount: round2(-r.netSigned) }));

  const totalAssets = round2(assets.reduce((s, a) => s + a.amount, 0));
  const totalLiabilitiesAndEquity = round2(
    liabilities.reduce((s, l) => s + l.amount, 0) +
      equity.reduce((s, e) => s + e.amount, 0) +
      netProfit
  );

  return {
    trialBalance,
    trialBalanceTotals,
    profitAndLoss: {
      incomes,
      expenses,
      directOperatingExpenses,
      indirectOverheadExpenses,
      totalDirectExpense,
      totalIndirectExpense,
      grossOperatingProfit,
      totalIncome,
      totalExpense,
      netProfit,
    },
    balanceSheet: {
      assets,
      liabilities,
      equity,
      currentPeriodProfit: netProfit,
      totalAssets,
      totalLiabilitiesAndEquity,
    },
  };
}

// ==================== WORKSPACE (ACCOUNTS, VOUCHERS, PURCHASE BILLS, STATEMENTS) ====================
accountingRouter.get('/workspace', requirePermission('finance.view'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    await ensureDefaultChartOfAccounts(cid);

    const [
      acctRows,
      voucherRows,
      lineRows,
      pbRows,
      pbItemRows,
      pbPayRows,
      supplierRows,
      customerRows,
      partyRows,
      vehicleRows,
      lrRows,
    ] = await Promise.all([
      db.select().from(accounts).where(eq(accounts.companyId, cid)).orderBy(asc(accounts.code)),
      db.select().from(vouchers).where(eq(vouchers.companyId, cid)).orderBy(desc(vouchers.voucherDate), desc(vouchers.id)).limit(500),
      db.select().from(voucherLines).where(eq(voucherLines.companyId, cid)),
      db.select().from(purchaseBills).where(eq(purchaseBills.companyId, cid)).orderBy(desc(purchaseBills.billDate), desc(purchaseBills.id)).limit(300),
      db.select().from(purchaseBillItems).where(eq(purchaseBillItems.companyId, cid)),
      db.select().from(purchaseBillPayments).where(eq(purchaseBillPayments.companyId, cid)),
      db.select().from(suppliers).where(eq(suppliers.companyId, cid)).orderBy(asc(suppliers.supplierName)),
      db.select().from(customers).where(eq(customers.companyId, cid)).orderBy(asc(customers.customerName)),
      db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, cid)).orderBy(asc(consignorsConsignees.name)),
      db.select().from(vehicles).where(eq(vehicles.companyId, cid)).orderBy(asc(vehicles.registrationNumber)),
      db
        .select({
          id: lrs.id,
          lrNumber: lrs.lrNumber,
          lrDate: lrs.lrDate,
          customerId: lrs.customerId,
          consignorId: lrs.consignorId,
          consigneeId: lrs.consigneeId,
          vehicleId: lrs.vehicleId,
          loadingStation: lrs.loadingStation,
          destinationStation: lrs.destinationStation,
          productName: lrs.productName,
          netWeight: lrs.netWeight,
          freightRate: lrs.freightRate,
          totalFreight: lrs.totalFreight,
          gstRate: lrs.gstRate,
          gstAmount: lrs.gstAmount,
          billingStatus: lrs.billingStatus,
        })
        .from(lrs)
        .where(eq(lrs.companyId, cid))
        .orderBy(desc(lrs.id)),
    ]);

    const statements = computeStatements(acctRows, lineRows);

    // Output GST summary derived from LRs (freight billing output)
    const outputGstTotal = round2(lrRows.reduce((s, r) => s + num(r.gstAmount), 0));
    const outputCgst = round2(outputGstTotal / 2);
    const outputSgst = round2(outputGstTotal - outputCgst);

    res.json({
      accounts: acctRows.map((a) => ({
        ...a,
        openingBalance: num(a.openingBalance),
      })),
      vouchers: voucherRows.map((v) => ({
        ...v,
        totalDebit: num(v.totalDebit),
        totalCredit: num(v.totalCredit),
      })),
      voucherLines: lineRows.map((l) => ({
        ...l,
        debit: num(l.debit),
        credit: num(l.credit),
      })),
      purchaseBills: pbRows.map((pb) => ({
        ...pb,
        subtotal: num(pb.subtotal),
        cgstAmount: num(pb.cgstAmount),
        sgstAmount: num(pb.sgstAmount),
        igstAmount: num(pb.igstAmount),
        otherCharges: num(pb.otherCharges),
        totalAmount: num(pb.totalAmount),
        tdsRate: num(pb.tdsRate),
        tdsAmount: num(pb.tdsAmount),
        netPayable: num(pb.netPayable),
        paidAmount: num(pb.paidAmount),
      })),
      purchaseBillItems: pbItemRows.map((it) => ({
        ...it,
        quantity: num(it.quantity),
        rate: num(it.rate),
        taxableAmount: num(it.taxableAmount),
        gstRate: num(it.gstRate),
        gstAmount: num(it.gstAmount),
        lineTotal: num(it.lineTotal),
      })),
      purchaseBillPayments: pbPayRows.map((p) => ({
        ...p,
        allocatedAmount: num(p.allocatedAmount),
      })),
      suppliers: supplierRows,
      customers: customerRows,
      parties: partyRows,
      vehicles: vehicleRows,
      lrs: lrRows,
      taxSummary: {
        outputCgst,
        outputSgst,
        outputIgst: 0,
        outputTotal: outputGstTotal,
        inputCgst: round2(pbRows.reduce((s, p) => s + num(p.cgstAmount), 0)),
        inputSgst: round2(pbRows.reduce((s, p) => s + num(p.sgstAmount), 0)),
        inputIgst: round2(pbRows.reduce((s, p) => s + num(p.igstAmount), 0)),
        tdsPayable: round2(pbRows.reduce((s, p) => s + num(p.tdsAmount), 0)),
      },
      statements,
    });
  } catch (error) {
    console.error('[API /accounting/workspace] Error:', error);
    res.status(500).json({ error: 'Failed to load accounting workspace' });
  }
});

// ==================== CREATE CUSTOM ACCOUNT LEDGER ====================
accountingRouter.post('/accounts', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      code: z.string().trim().min(2).max(20),
      accountName: z.string().trim().min(2).max(140),
      accountGroup: z.enum(['Asset', 'Liability', 'Equity', 'Income', 'Expense']),
      subType: z.string().trim().min(2).max(40).default('General'),
      expenseClassification: z
        .enum(['none', 'direct_operating', 'indirect_overhead'])
        .optional(),
      openingBalance: z.coerce.number().min(0).default(0),
      openingSide: z.enum(['Dr', 'Cr']).default('Dr'),
      customFields: z.record(z.string(), z.unknown()).optional(),
    });
    const data = schema.parse(req.body);
    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'chart_of_accounts',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    const resolvedClass =
      data.accountGroup === 'Expense'
        ? data.expenseClassification && data.expenseClassification !== 'none'
          ? data.expenseClassification
          : data.subType === 'DirectExpense'
          ? 'direct_operating'
          : 'indirect_overhead'
        : 'none';

    const [created] = await db
      .insert(accounts)
      .values({
        companyId: req.companyId!,
        code: data.code.toUpperCase(),
        accountName: data.accountName,
        accountGroup: data.accountGroup,
        subType: data.subType,
        expenseClassification: resolvedClass,
        openingBalance: round2(data.openingBalance).toFixed(2),
        openingSide: data.openingSide,
        isSystem: false,
        customFields: cfCheck.customFields,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'account',
      entityId: created.id,
      summary: `Created ledger account ${created.code} — ${created.accountName} (${created.accountGroup}${created.accountGroup === 'Expense' ? `, ${created.expenseClassification}` : ''})`,
    });

    res.status(201).json(created);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid account details' });
    }
    if (error?.code === '23505' || error?.cause?.code === '23505') {
      return res.status(409).json({ error: 'An account with this ledger code already exists.' });
    }
    console.error('[API /accounting/accounts POST] Error:', error);
    res.status(500).json({ error: 'Failed to create ledger account' });
  }
});

accountingRouter.put('/accounts/:id', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid account ID' });
    const schema = z.object({
      code: z.string().trim().min(2).max(20).optional(),
      accountName: z.string().trim().min(2).max(140),
      accountGroup: z.enum(['Asset', 'Liability', 'Equity', 'Income', 'Expense']),
      subType: z.string().trim().min(2).max(40).default('General'),
      expenseClassification: z
        .enum(['none', 'direct_operating', 'indirect_overhead'])
        .optional(),
      openingBalance: z.coerce.number().min(0).default(0),
      openingSide: z.enum(['Dr', 'Cr']).default('Dr'),
      customFields: z.record(z.string(), z.unknown()).optional(),
    });
    const data = schema.parse(req.body);

    const [existing] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Ledger account not found' });

    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'chart_of_accounts',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data, code: data.code || existing.code },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const finalGroup = existing.isSystem ? existing.accountGroup : data.accountGroup;
    const resolvedClass =
      finalGroup === 'Expense'
        ? data.expenseClassification || existing.expenseClassification || 'indirect_overhead'
        : 'none';

    const [updated] = await db
      .update(accounts)
      .set({
        code: !existing.isSystem && data.code ? data.code.toUpperCase() : existing.code,
        accountName: data.accountName,
        accountGroup: finalGroup,
        subType: data.subType,
        expenseClassification: resolvedClass,
        openingBalance: round2(data.openingBalance).toFixed(2),
        openingSide: data.openingSide,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
      })
      .where(and(eq(accounts.id, id), eq(accounts.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'account',
      entityId: updated.id,
      summary: `Updated ledger account ${updated.code} — ${updated.accountName}`,
    });

    res.json(updated);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid account details' });
    }
    if (error?.code === '23505' || error?.cause?.code === '23505') {
      return res.status(409).json({ error: 'An account with this ledger code already exists.' });
    }
    console.error('[API /accounting/accounts PUT] Error:', error);
    res.status(500).json({ error: 'Failed to update ledger account' });
  }
});

accountingRouter.patch('/accounts/:id/classification', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid account ID' });
    const parsed = z
      .object({
        expenseClassification: z.enum(['direct_operating', 'indirect_overhead', 'none']),
      })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Ledger account not found' });
    if (existing.accountGroup !== 'Expense' && parsed.expenseClassification !== 'none') {
      return res.status(400).json({ error: 'Direct/Indirect classification only applies to Expense accounts.' });
    }

    const nextSubType =
      existing.accountGroup === 'Expense'
        ? parsed.expenseClassification === 'direct_operating'
          ? 'DirectExpense'
          : 'IndirectExpense'
        : existing.subType;

    const [updated] = await db
      .update(accounts)
      .set({
        expenseClassification: parsed.expenseClassification,
        subType: nextSubType,
      })
      .where(and(eq(accounts.id, id), eq(accounts.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'account_classification',
      entityId: updated.id,
      summary: `Tagged ledger ${updated.code} (${updated.accountName}) as ${updated.expenseClassification}`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid classification' });
    }
    console.error('[API /accounting/accounts/:id/classification PATCH] Error:', error);
    res.status(500).json({ error: 'Failed to update expense classification' });
  }
});

// ==================== PURCHASE BILLS (WITH GST INPUT ITC + TDS + DOUBLE-ENTRY POSTING) ====================
const purchaseBillSchema = z.object({
  vendorBillNo: z.string().trim().min(1, 'Vendor invoice number is required').max(60),
  billDate: z.string().trim().min(8).max(20),
  dueDate: z.string().trim().min(8).max(20),
  supplierId: z.coerce.number().int().positive(),
  vehicleId: z.coerce.number().int().positive().optional().nullable(),
  expenseAccountId: z.coerce.number().int().positive(),
  gstMode: z.enum(['CGST_SGST', 'IGST', 'Exempt']).default('CGST_SGST'),
  tdsRate: z.coerce.number().min(0).max(30).default(0),
  otherCharges: z.coerce.number().min(0).default(0),
  attachmentDocId: z.coerce.number().int().positive().optional().nullable(),
  remarks: z.string().trim().max(500).optional().nullable(),
  customFields: z.record(z.string(), z.unknown()).optional(),
  items: z
    .array(
      z.object({
        itemDescription: z.string().trim().min(1, 'Item description is required').max(200),
        hsnCode: z.string().trim().max(20).optional().default(''),
        quantity: z.coerce.number().positive(),
        unit: z.string().trim().min(1).max(24).default('Nos'),
        rate: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(40).default(18),
      })
    )
    .min(1, 'At least one purchase line item is required'),
});

accountingRouter.post('/purchase-bills', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    await ensureDefaultChartOfAccounts(cid);
    const data = purchaseBillSchema.parse(req.body);
    const cfCheck = await validateBuiltinCustomFields({
      companyId: cid,
      moduleKey: 'purchase_bill',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    // Verify all foreign keys belong strictly to active companyId
    const [supplierRow] = await db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, data.supplierId), eq(suppliers.companyId, cid)))
      .limit(1);
    if (!supplierRow) {
      return res.status(404).json({ error: 'Selected supplier was not found in this company.' });
    }

    const [expenseAcc] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, data.expenseAccountId), eq(accounts.companyId, cid)))
      .limit(1);
    if (!expenseAcc) {
      return res.status(404).json({ error: 'Selected expense ledger was not found in this company.' });
    }

    if (data.vehicleId) {
      const [veh] = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, cid)))
        .limit(1);
      if (!veh) {
        return res.status(404).json({ error: 'Selected vehicle was not found in this company.' });
      }
    }

    if (data.attachmentDocId) {
      const [doc] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, cid)))
        .limit(1);
      if (!doc) {
        return res.status(404).json({ error: 'Attached bill document was not found in this company.' });
      }
    }

    // Lookup system tax & payable control ledgers
    const systemAccts = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.companyId, cid), inArray(accounts.code, ['1201', '1202', '1203', '2002', '2102'])));
    const byCode = new Map(systemAccts.map((a) => [a.code, a]));
    const vendorPayableAcc = byCode.get('2002');
    if (!vendorPayableAcc) {
      return res.status(500).json({ error: 'Vendor Payable control ledger (2002) is missing.' });
    }

    let subtotal = 0;
    let totalGst = 0;
    const computedItems = data.items.map((it) => {
      const taxable = round2(it.quantity * it.rate);
      const effGstRate = data.gstMode === 'Exempt' ? 0 : it.gstRate;
      const gstAmt = round2((taxable * effGstRate) / 100);
      subtotal = round2(subtotal + taxable);
      totalGst = round2(totalGst + gstAmt);
      return {
        ...it,
        taxableAmount: taxable,
        gstRate: effGstRate,
        gstAmount: gstAmt,
        lineTotal: round2(taxable + gstAmt),
      };
    });

    const otherCharges = round2(data.otherCharges);
    const cgstAmount = data.gstMode === 'CGST_SGST' ? round2(totalGst / 2) : 0;
    const sgstAmount = data.gstMode === 'CGST_SGST' ? round2(totalGst - cgstAmount) : 0;
    const igstAmount = data.gstMode === 'IGST' ? totalGst : 0;
    const totalAmount = round2(subtotal + cgstAmount + sgstAmount + igstAmount + otherCharges);
    const tdsAmount = round2(((subtotal + otherCharges) * data.tdsRate) / 100);
    const netPayable = round2(totalAmount - tdsAmount);

    if (totalAmount <= 0) {
      return res.status(400).json({ error: 'Purchase bill total must be greater than zero.' });
    }

    const result = await db.transaction(async (tx) => {
      const [comp] = await tx
        .select({
          purchasePrefix: companies.purchasePrefix,
          purchaseNextNumber: companies.purchaseNextNumber,
        })
        .from(companies)
        .where(eq(companies.id, cid))
        .limit(1);

      const prefix = comp?.purchasePrefix || 'PUR';
      const nextNum = comp?.purchaseNextNumber || 101;
      const billNumber = `${prefix}/${nextNum}`;

      await tx
        .update(companies)
        .set({ purchaseNextNumber: nextNum + 1, updatedAt: new Date() })
        .where(eq(companies.id, cid));

      // Build balanced Purchase Voucher lines
      const vLines: Array<{ accountId: number; debit: number; credit: number; lineNote: string }> = [
        {
          accountId: expenseAcc.id,
          debit: round2(subtotal + otherCharges),
          credit: 0,
          lineNote: `Purchase ${billNumber} (${supplierRow.supplierName})`,
        },
      ];
      if (cgstAmount > 0 && byCode.get('1201')) {
        vLines.push({
          accountId: byCode.get('1201')!.id,
          debit: cgstAmount,
          credit: 0,
          lineNote: `Input CGST ITC on ${billNumber}`,
        });
      }
      if (sgstAmount > 0 && byCode.get('1202')) {
        vLines.push({
          accountId: byCode.get('1202')!.id,
          debit: sgstAmount,
          credit: 0,
          lineNote: `Input SGST ITC on ${billNumber}`,
        });
      }
      if (igstAmount > 0 && byCode.get('1203')) {
        vLines.push({
          accountId: byCode.get('1203')!.id,
          debit: igstAmount,
          credit: 0,
          lineNote: `Input IGST ITC on ${billNumber}`,
        });
      }
      if (tdsAmount > 0 && byCode.get('2102')) {
        vLines.push({
          accountId: byCode.get('2102')!.id,
          debit: 0,
          credit: tdsAmount,
          lineNote: `TDS ${data.tdsRate}% deducted on ${billNumber}`,
        });
      }
      vLines.push({
        accountId: vendorPayableAcc.id,
        debit: 0,
        credit: netPayable,
        lineNote: `Payable to ${supplierRow.supplierName} (Inv ${data.vendorBillNo.toUpperCase()})`,
      });

      const vTotalDr = round2(vLines.reduce((s, l) => s + l.debit, 0));
      const vTotalCr = round2(vLines.reduce((s, l) => s + l.credit, 0));

      const voucherNumber = `PV-${billNumber.replace(/\s+/g, '')}`;
      const [createdVoucher] = await tx
        .insert(vouchers)
        .values({
          companyId: cid,
          voucherNumber,
          voucherType: 'Purchase',
          voucherDate: data.billDate,
          supplierId: supplierRow.id,
          referenceNo: data.vendorBillNo.toUpperCase(),
          narration: `Purchase Bill ${billNumber} from ${supplierRow.supplierName} (Vendor Inv: ${data.vendorBillNo.toUpperCase()})${data.remarks ? ` · ${data.remarks}` : ''}`,
          totalDebit: vTotalDr.toFixed(2),
          totalCredit: vTotalCr.toFixed(2),
          createdBy: req.dbUser!.id,
        })
        .returning();

      await tx.insert(voucherLines).values(
        vLines.map((l) => ({
          companyId: cid,
          voucherId: createdVoucher.id,
          accountId: l.accountId,
          debit: l.debit.toFixed(2),
          credit: l.credit.toFixed(2),
          lineNote: l.lineNote,
        }))
      );

      const [createdBill] = await tx
        .insert(purchaseBills)
        .values({
          companyId: cid,
          billNumber,
          vendorBillNo: data.vendorBillNo.toUpperCase(),
          billDate: data.billDate,
          dueDate: data.dueDate,
          supplierId: supplierRow.id,
          vehicleId: data.vehicleId ?? null,
          expenseAccountId: expenseAcc.id,
          voucherId: createdVoucher.id,
          gstMode: data.gstMode,
          subtotal: subtotal.toFixed(2),
          cgstAmount: cgstAmount.toFixed(2),
          sgstAmount: sgstAmount.toFixed(2),
          igstAmount: igstAmount.toFixed(2),
          otherCharges: otherCharges.toFixed(2),
          totalAmount: totalAmount.toFixed(2),
          tdsRate: data.tdsRate.toFixed(2),
          tdsAmount: tdsAmount.toFixed(2),
          netPayable: netPayable.toFixed(2),
          paidAmount: '0.00',
          paymentStatus: 'Pending',
          attachmentDocId: data.attachmentDocId ?? null,
          remarks: data.remarks || null,
          customFields: cfCheck.customFields,
          createdBy: req.dbUser!.id,
        })
        .returning();

      await tx.insert(purchaseBillItems).values(
        computedItems.map((it) => ({
          companyId: cid,
          purchaseBillId: createdBill.id,
          itemDescription: it.itemDescription,
          hsnCode: it.hsnCode || null,
          quantity: it.quantity.toFixed(3),
          unit: it.unit,
          rate: it.rate.toFixed(2),
          taxableAmount: it.taxableAmount.toFixed(2),
          gstRate: it.gstRate.toFixed(2),
          gstAmount: it.gstAmount.toFixed(2),
          lineTotal: it.lineTotal.toFixed(2),
        }))
      );

      if (data.attachmentDocId) {
        await tx
          .update(documents)
          .set({ entityId: String(createdBill.id) })
          .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, cid)));
      }

      return { id: createdBill.id, billNumber, netPayable, voucherId: createdVoucher.id };
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'purchase_bill',
      entityId: result.id,
      summary: `Posted Purchase Bill ${result.billNumber} from ${supplierRow.supplierName} (Net Payable ₹${result.netPayable.toFixed(2)})`,
    });

    res.status(201).json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid purchase bill payload' });
    }
    console.error('[API /accounting/purchase-bills POST] Error:', error);
    res.status(500).json({ error: 'Failed to save purchase bill' });
  }
});

accountingRouter.put('/purchase-bills/:id', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid purchase bill ID' });
    await ensureDefaultChartOfAccounts(cid);
    const data = purchaseBillSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(purchaseBills)
      .where(and(eq(purchaseBills.id, id), eq(purchaseBills.companyId, cid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Purchase bill not found' });

    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: cid,
            moduleKey: 'purchase_bill',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const [supplierRow] = await db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, data.supplierId), eq(suppliers.companyId, cid)))
      .limit(1);
    if (!supplierRow) return res.status(404).json({ error: 'Selected supplier was not found in this company.' });

    const [expenseAcc] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, data.expenseAccountId), eq(accounts.companyId, cid)))
      .limit(1);
    if (!expenseAcc) return res.status(404).json({ error: 'Selected expense ledger was not found in this company.' });

    if (data.vehicleId) {
      const [veh] = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, cid)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Selected vehicle was not found in this company.' });
    }

    const systemAccts = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.companyId, cid), inArray(accounts.code, ['1201', '1202', '1203', '2002', '2102'])));
    const byCode = new Map(systemAccts.map((a) => [a.code, a]));
    const vendorPayableAcc = byCode.get('2002');
    if (!vendorPayableAcc) return res.status(500).json({ error: 'Vendor Payable control ledger (2002) is missing.' });

    let subtotal = 0;
    let totalGst = 0;
    const computedItems = data.items.map((it) => {
      const taxable = round2(it.quantity * it.rate);
      const effGstRate = data.gstMode === 'Exempt' ? 0 : it.gstRate;
      const gstAmt = round2((taxable * effGstRate) / 100);
      subtotal = round2(subtotal + taxable);
      totalGst = round2(totalGst + gstAmt);
      return {
        ...it,
        taxableAmount: taxable,
        gstRate: effGstRate,
        gstAmount: gstAmt,
        lineTotal: round2(taxable + gstAmt),
      };
    });

    const otherCharges = round2(data.otherCharges);
    const cgstAmount = data.gstMode === 'CGST_SGST' ? round2(totalGst / 2) : 0;
    const sgstAmount = data.gstMode === 'CGST_SGST' ? round2(totalGst - cgstAmount) : 0;
    const igstAmount = data.gstMode === 'IGST' ? totalGst : 0;
    const totalAmount = round2(subtotal + cgstAmount + sgstAmount + igstAmount + otherCharges);
    const tdsAmount = round2(((subtotal + otherCharges) * data.tdsRate) / 100);
    const netPayable = round2(totalAmount - tdsAmount);
    const existingPaid = num(existing.paidAmount);
    if (netPayable < existingPaid - 0.5) {
      return res.status(400).json({
        error: `Net payable (₹${netPayable.toFixed(2)}) cannot be lower than already settled amount (₹${existingPaid.toFixed(2)}).`,
      });
    }
    const paymentStatus =
      existingPaid <= 0 ? 'Pending' : existingPaid >= netPayable - 0.5 ? 'Paid' : 'Partial';

    await db.transaction(async (tx) => {
      const vLines: Array<{ accountId: number; debit: number; credit: number; lineNote: string }> = [
        {
          accountId: expenseAcc.id,
          debit: round2(subtotal + otherCharges),
          credit: 0,
          lineNote: `Purchase ${existing.billNumber} (${supplierRow.supplierName})`,
        },
      ];
      if (cgstAmount > 0 && byCode.get('1201')) {
        vLines.push({ accountId: byCode.get('1201')!.id, debit: cgstAmount, credit: 0, lineNote: `Input CGST ITC on ${existing.billNumber}` });
      }
      if (sgstAmount > 0 && byCode.get('1202')) {
        vLines.push({ accountId: byCode.get('1202')!.id, debit: sgstAmount, credit: 0, lineNote: `Input SGST ITC on ${existing.billNumber}` });
      }
      if (igstAmount > 0 && byCode.get('1203')) {
        vLines.push({ accountId: byCode.get('1203')!.id, debit: igstAmount, credit: 0, lineNote: `Input IGST ITC on ${existing.billNumber}` });
      }
      if (tdsAmount > 0 && byCode.get('2102')) {
        vLines.push({ accountId: byCode.get('2102')!.id, debit: 0, credit: tdsAmount, lineNote: `TDS ${data.tdsRate}% deducted on ${existing.billNumber}` });
      }
      vLines.push({
        accountId: vendorPayableAcc.id,
        debit: 0,
        credit: netPayable,
        lineNote: `Payable to ${supplierRow.supplierName} (Inv ${data.vendorBillNo.toUpperCase()})`,
      });

      const vTotalDr = round2(vLines.reduce((s, l) => s + l.debit, 0));
      const vTotalCr = round2(vLines.reduce((s, l) => s + l.credit, 0));

      if (existing.voucherId) {
        await tx
          .update(vouchers)
          .set({
            voucherDate: data.billDate,
            supplierId: supplierRow.id,
            referenceNo: data.vendorBillNo.toUpperCase(),
            narration: `Purchase Bill ${existing.billNumber} from ${supplierRow.supplierName} (Vendor Inv: ${data.vendorBillNo.toUpperCase()})${data.remarks ? ` · ${data.remarks}` : ''}`,
            totalDebit: vTotalDr.toFixed(2),
            totalCredit: vTotalCr.toFixed(2),
          })
          .where(and(eq(vouchers.id, existing.voucherId), eq(vouchers.companyId, cid)));

        await tx
          .delete(voucherLines)
          .where(and(eq(voucherLines.voucherId, existing.voucherId), eq(voucherLines.companyId, cid)));

        await tx.insert(voucherLines).values(
          vLines.map((l) => ({
            companyId: cid,
            voucherId: existing.voucherId!,
            accountId: l.accountId,
            debit: l.debit.toFixed(2),
            credit: l.credit.toFixed(2),
            lineNote: l.lineNote,
          }))
        );
      }

      await tx
        .update(purchaseBills)
        .set({
          vendorBillNo: data.vendorBillNo.toUpperCase(),
          billDate: data.billDate,
          dueDate: data.dueDate,
          supplierId: supplierRow.id,
          vehicleId: data.vehicleId ?? null,
          expenseAccountId: expenseAcc.id,
          gstMode: data.gstMode,
          subtotal: subtotal.toFixed(2),
          cgstAmount: cgstAmount.toFixed(2),
          sgstAmount: sgstAmount.toFixed(2),
          igstAmount: igstAmount.toFixed(2),
          otherCharges: otherCharges.toFixed(2),
          totalAmount: totalAmount.toFixed(2),
          tdsRate: data.tdsRate.toFixed(2),
          tdsAmount: tdsAmount.toFixed(2),
          netPayable: netPayable.toFixed(2),
          paymentStatus,
          attachmentDocId: data.attachmentDocId ?? existing.attachmentDocId,
          remarks: data.remarks || null,
          customFields: cfCheck ? cfCheck.customFields : existing.customFields,
        })
        .where(and(eq(purchaseBills.id, id), eq(purchaseBills.companyId, cid)));

      await tx
        .delete(purchaseBillItems)
        .where(and(eq(purchaseBillItems.purchaseBillId, id), eq(purchaseBillItems.companyId, cid)));

      await tx.insert(purchaseBillItems).values(
        computedItems.map((it) => ({
          companyId: cid,
          purchaseBillId: id,
          itemDescription: it.itemDescription,
          hsnCode: it.hsnCode || null,
          quantity: it.quantity.toFixed(3),
          unit: it.unit,
          rate: it.rate.toFixed(2),
          taxableAmount: it.taxableAmount.toFixed(2),
          gstRate: it.gstRate.toFixed(2),
          gstAmount: it.gstAmount.toFixed(2),
          lineTotal: it.lineTotal.toFixed(2),
        }))
      );
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'purchase_bill',
      entityId: id,
      summary: `Updated Purchase Bill ${existing.billNumber} from ${supplierRow.supplierName} (Net Payable ₹${netPayable.toFixed(2)})`,
    });

    res.json({ id, billNumber: existing.billNumber, netPayable });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid purchase bill payload' });
    }
    console.error('[API /accounting/purchase-bills PUT] Error:', error);
    res.status(500).json({ error: 'Failed to update purchase bill' });
  }
});

// ==================== DOUBLE-ENTRY VOUCHER POSTING WITH PURCHASE BILL ALLOCATION ====================
const voucherSchema = z.object({
  voucherType: z.enum(['Payment', 'Receipt', 'Journal', 'Contra']),
  voucherDate: z.string().trim().min(8).max(20),
  supplierId: z.coerce.number().int().positive().optional().nullable(),
  customerId: z.coerce.number().int().positive().optional().nullable(),
  referenceNo: z.string().trim().max(120).optional().nullable(),
  chequeNo: z.string().trim().max(60).optional().nullable(),
  narration: z.string().trim().min(2, 'Narration is required').max(500),
  customFields: z.record(z.string(), z.unknown()).optional(),
  lines: z
    .array(
      z.object({
        accountId: z.coerce.number().int().positive(),
        debit: z.coerce.number().min(0).default(0),
        credit: z.coerce.number().min(0).default(0),
        lineNote: z.string().trim().max(300).optional().nullable(),
      })
    )
    .min(2, 'Double-entry voucher requires at least 2 lines'),
  purchaseBillAllocations: z
    .array(
      z.object({
        purchaseBillId: z.coerce.number().int().positive(),
        amount: z.coerce.number().positive(),
      })
    )
    .optional()
    .default([]),
});

accountingRouter.post('/vouchers', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const data = voucherSchema.parse(req.body);
    const totalDrPreview = round2(data.lines.reduce((s, l) => s + l.debit, 0));
    const totalCrPreview = round2(data.lines.reduce((s, l) => s + l.credit, 0));
    const cfCheck = await validateBuiltinCustomFields({
      companyId: cid,
      moduleKey: 'voucher_entry',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data, totalDebit: totalDrPreview, totalCredit: totalCrPreview },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    const totalDr = round2(data.lines.reduce((s, l) => s + l.debit, 0));
    const totalCr = round2(data.lines.reduce((s, l) => s + l.credit, 0));
    if (totalDr <= 0 || Math.abs(totalDr - totalCr) > 0.01) {
      return res.status(400).json({
        error: `Voucher must balance: Total Debit (₹${totalDr}) must equal Total Credit (₹${totalCr}).`,
      });
    }

    // Verify all referenced accounts belong strictly to active tenant
    const uniqAccIds = Array.from(new Set(data.lines.map((l) => l.accountId)));
    const validAccts = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.companyId, cid), inArray(accounts.id, uniqAccIds)));
    if (validAccts.length !== uniqAccIds.length) {
      return res.status(404).json({ error: 'One or more ledger accounts do not belong to this company.' });
    }

    if (data.supplierId) {
      const [sup] = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, data.supplierId), eq(suppliers.companyId, cid)))
        .limit(1);
      if (!sup) return res.status(404).json({ error: 'Selected supplier not found in this company.' });
    }

    if (data.purchaseBillAllocations.length > 0) {
      const allocTotal = round2(data.purchaseBillAllocations.reduce((s, a) => s + a.amount, 0));
      if (allocTotal > totalDr + 0.5) {
        return res.status(400).json({ error: 'Allocated bill sum cannot exceed total voucher amount.' });
      }
    }

    const prefixMap: Record<string, string> = {
      Payment: 'PMT',
      Receipt: 'RCT',
      Journal: 'JV',
      Contra: 'CNT',
    };

    const created = await db.transaction(async (tx) => {
      const [{ cnt }] = await tx
        .select({ cnt: sql<number>`count(*)::int` })
        .from(vouchers)
        .where(and(eq(vouchers.companyId, cid), eq(vouchers.voucherType, data.voucherType)));
      const voucherNumber = `${prefixMap[data.voucherType]}-${String((cnt || 0) + 1001)}`;

      const [v] = await tx
        .insert(vouchers)
        .values({
          companyId: cid,
          voucherNumber,
          voucherType: data.voucherType,
          voucherDate: data.voucherDate,
          supplierId: data.supplierId ?? null,
          customerId: data.customerId ?? null,
          referenceNo: data.referenceNo || null,
          chequeNo: data.chequeNo || null,
          narration: data.narration,
          totalDebit: totalDr.toFixed(2),
          totalCredit: totalCr.toFixed(2),
          customFields: cfCheck.customFields,
          createdBy: req.dbUser!.id,
        })
        .returning();

      await tx.insert(voucherLines).values(
        data.lines.map((l) => ({
          companyId: cid,
          voucherId: v.id,
          accountId: l.accountId,
          debit: round2(l.debit).toFixed(2),
          credit: round2(l.credit).toFixed(2),
          lineNote: l.lineNote || data.narration,
        }))
      );

      // Apply purchase bill allocations if Payment voucher
      if (data.voucherType === 'Payment' && data.purchaseBillAllocations.length > 0) {
        for (const alloc of data.purchaseBillAllocations) {
          const [pb] = await tx
            .select()
            .from(purchaseBills)
            .where(and(eq(purchaseBills.id, alloc.purchaseBillId), eq(purchaseBills.companyId, cid)))
            .limit(1);
          if (!pb) {
            throw new Error(`Purchase bill #${alloc.purchaseBillId} not found in this company.`);
          }
          const currentPaid = num(pb.paidAmount);
          const netPayable = num(pb.netPayable);
          const remaining = round2(netPayable - currentPaid);
          const applied = round2(Math.min(alloc.amount, Math.max(0, remaining)));
          if (applied <= 0) continue;

          const newPaid = round2(currentPaid + applied);
          const newStatus = newPaid >= netPayable - 0.5 ? 'Paid' : 'Partial';

          await tx
            .update(purchaseBills)
            .set({
              paidAmount: newPaid.toFixed(2),
              paymentStatus: newStatus,
            })
            .where(and(eq(purchaseBills.id, pb.id), eq(purchaseBills.companyId, cid)));

          await tx.insert(purchaseBillPayments).values({
            companyId: cid,
            purchaseBillId: pb.id,
            voucherId: v.id,
            allocatedAmount: applied.toFixed(2),
            paymentDate: data.voucherDate,
          });
        }
      }

      return v;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'voucher',
      entityId: created.id,
      summary: `Posted ${created.voucherType} Voucher ${created.voucherNumber} for ₹${totalDr.toFixed(2)} — ${data.narration.slice(0, 100)}`,
    });

    res.status(201).json(created);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid voucher details' });
    }
    console.error('[API /accounting/vouchers POST] Error:', error);
    res.status(400).json({ error: error?.message || 'Failed to post voucher' });
  }
});

accountingRouter.put('/vouchers/:id', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid voucher ID' });
    const data = voucherSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(vouchers)
      .where(and(eq(vouchers.id, id), eq(vouchers.companyId, cid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Voucher not found' });
    if (existing.voucherType === 'Purchase') {
      return res.status(400).json({
        error: 'Purchase vouchers are linked to Purchase Bills. Edit the Purchase Bill directly to update its ledger posting.',
      });
    }
    if (existing.bankReconciled) {
      return res.status(400).json({
        error: 'This voucher is bank-reconciled. Unreconcile it in Bank Reconciliation before editing.',
      });
    }
    const immutableGate = await isWorkflowGateEnabled(cid, 'immutable_posted_vouchers');
    if (immutableGate) {
      return res.status(409).json({
        error: `Workflow gate active: Posted voucher ${existing.voucherNumber} is immutable. Use "Reverse Voucher" to post a contra/reversal journal entry instead.`,
      });
    }

    const totalDrPreview = round2(data.lines.reduce((s, l) => s + l.debit, 0));
    const totalCrPreview = round2(data.lines.reduce((s, l) => s + l.credit, 0));
    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: cid,
            moduleKey: 'voucher_entry',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data, totalDebit: totalDrPreview, totalCredit: totalCrPreview },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const totalDr = round2(data.lines.reduce((s, l) => s + l.debit, 0));
    const totalCr = round2(data.lines.reduce((s, l) => s + l.credit, 0));
    if (totalDr <= 0 || Math.abs(totalDr - totalCr) > 0.01) {
      return res.status(400).json({
        error: `Voucher must balance: Total Debit (₹${totalDr}) must equal Total Credit (₹${totalCr}).`,
      });
    }

    const uniqAccIds = Array.from(new Set(data.lines.map((l) => l.accountId)));
    const validAccts = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.companyId, cid), inArray(accounts.id, uniqAccIds)));
    if (validAccts.length !== uniqAccIds.length) {
      return res.status(404).json({ error: 'One or more ledger accounts do not belong to this company.' });
    }

    const updated = await db.transaction(async (tx) => {
      const [v] = await tx
        .update(vouchers)
        .set({
          voucherType: data.voucherType,
          voucherDate: data.voucherDate,
          supplierId: data.supplierId ?? null,
          customerId: data.customerId ?? null,
          referenceNo: data.referenceNo || null,
          chequeNo: data.chequeNo || null,
          narration: data.narration,
          totalDebit: totalDr.toFixed(2),
          totalCredit: totalCr.toFixed(2),
          customFields: cfCheck ? cfCheck.customFields : existing.customFields,
        })
        .where(and(eq(vouchers.id, id), eq(vouchers.companyId, cid)))
        .returning();

      await tx
        .delete(voucherLines)
        .where(and(eq(voucherLines.voucherId, id), eq(voucherLines.companyId, cid)));

      await tx.insert(voucherLines).values(
        data.lines.map((l) => ({
          companyId: cid,
          voucherId: id,
          accountId: l.accountId,
          debit: round2(l.debit).toFixed(2),
          credit: round2(l.credit).toFixed(2),
          lineNote: l.lineNote || data.narration,
        }))
      );

      return v;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'voucher',
      entityId: updated.id,
      summary: `Updated ${updated.voucherType} Voucher ${updated.voucherNumber} for ₹${totalDr.toFixed(2)}`,
    });

    res.json(updated);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid voucher details' });
    }
    console.error('[API /accounting/vouchers PUT] Error:', error);
    res.status(400).json({ error: error?.message || 'Failed to update voucher' });
  }
});

// ==================== BANK RECONCILIATION (BRS) ====================
accountingRouter.patch('/vouchers/:id/reconcile', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid voucher ID' });

    const schema = z.object({
      reconciled: z.boolean(),
      bankClearDate: z.string().trim().max(20).optional().nullable(),
      chequeNo: z.string().trim().max(60).optional().nullable(),
    });
    const data = schema.parse(req.body);

    const [updated] = await db
      .update(vouchers)
      .set({
        bankReconciled: data.reconciled,
        bankClearDate: data.reconciled ? data.bankClearDate || new Date().toISOString().slice(0, 10) : null,
        chequeNo: data.chequeNo !== undefined ? data.chequeNo || null : undefined,
      })
      .where(and(eq(vouchers.id, id), eq(vouchers.companyId, req.companyId!)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Voucher not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'bank_reconciliation',
      entityId: updated.id,
      summary: `Marked voucher ${updated.voucherNumber} as ${data.reconciled ? `Cleared (${updated.bankClearDate})` : 'Unreconciled'}`,
    });

    res.json(updated);
  } catch (error) {
    console.error('[API /accounting/vouchers/reconcile] Error:', error);
    res.status(500).json({ error: 'Failed to update bank reconciliation status' });
  }
});

// ==================== TENANT-ISOLATED DOCUMENT UPLOAD & VIEW ====================
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const MAX_DOC_BYTES = 2 * 1024 * 1024; // 2 MB

accountingRouter.post('/documents', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      entityType: z.string().trim().min(1).max(40).default('PurchaseBill'),
      entityId: z.string().trim().max(60).default('draft'),
      docCategory: z.string().trim().max(40).default('VendorInvoice'),
      fileName: z.string().trim().min(1).max(160),
      mimeType: z.string().trim().min(3).max(80),
      dataBase64: z.string().min(8),
    });
    const data = schema.parse(req.body);

    if (!ALLOWED_MIME_TYPES.has(data.mimeType)) {
      return res.status(400).json({ error: 'Only PNG, JPEG, WebP images and PDF files are permitted.' });
    }

    const cleanBase64 = data.dataBase64.includes(',') ? data.dataBase64.split(',')[1] : data.dataBase64;
    const sizeBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (sizeBytes > MAX_DOC_BYTES) {
      return res.status(400).json({ error: 'File exceeds the 2 MB upload limit.' });
    }

    const [created] = await db
      .insert(documents)
      .values({
        companyId: req.companyId!,
        entityType: data.entityType,
        entityId: data.entityId,
        docCategory: data.docCategory,
        fileName: data.fileName.replace(/[^\w.\-\s()]/g, '_'),
        mimeType: data.mimeType,
        sizeBytes,
        dataBase64: cleanBase64,
        uploadedBy: req.dbUser!.id,
      })
      .returning({
        id: documents.id,
        fileName: documents.fileName,
        mimeType: documents.mimeType,
        sizeBytes: documents.sizeBytes,
      });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid document payload' });
    }
    console.error('[API /accounting/documents POST] Error:', error);
    res.status(500).json({ error: 'Failed to upload bill attachment' });
  }
});

accountingRouter.get('/documents/:id', requirePermission('finance.view'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid document ID' });

    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.companyId, req.companyId!)))
      .limit(1);

    if (!doc) return res.status(404).json({ error: 'Document not found' });

    res.json({
      id: doc.id,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      dataUrl: `data:${doc.mimeType};base64,${doc.dataBase64}`,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve document' });
  }
});

// ==================== VOUCHER REVERSAL (FOR IMMUTABLE POSTED VOUCHERS) ====================
accountingRouter.post('/vouchers/:id/reverse', requirePermission('finance.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid voucher ID' });

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : '';
    const reversalDate =
      typeof req.body?.reversalDate === 'string' && req.body.reversalDate.length >= 8
        ? req.body.reversalDate.slice(0, 10)
        : new Date().toISOString().slice(0, 10);

    const [orig] = await db
      .select()
      .from(vouchers)
      .where(and(eq(vouchers.id, id), eq(vouchers.companyId, cid)))
      .limit(1);
    if (!orig) return res.status(404).json({ error: 'Voucher not found' });

    const origLines = await db
      .select()
      .from(voucherLines)
      .where(and(eq(voucherLines.voucherId, id), eq(voucherLines.companyId, cid)));
    if (origLines.length < 2) {
      return res.status(400).json({ error: 'Original voucher has insufficient lines to reverse.' });
    }

    const revNumber = `REV-${orig.voucherNumber}-${Date.now().toString().slice(-4)}`;
    const reversed = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(vouchers)
        .values({
          companyId: cid,
          voucherNumber: revNumber,
          voucherType: 'Journal',
          voucherDate: reversalDate,
          supplierId: orig.supplierId,
          customerId: orig.customerId,
          referenceNo: orig.voucherNumber,
          narration: `Reversal of ${orig.voucherNumber}${reason ? `: ${reason}` : ''}`,
          totalDebit: orig.totalCredit,
          totalCredit: orig.totalDebit,
          createdBy: req.dbUser!.id,
        })
        .returning();

      await tx.insert(voucherLines).values(
        origLines.map((l) => ({
          companyId: cid,
          voucherId: created.id,
          accountId: l.accountId,
          debit: l.credit,
          credit: l.debit,
          lineNote: `Reversal of ${orig.voucherNumber}: ${l.lineNote || orig.narration}`,
        }))
      );
      return created;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'voucher_reversal',
      entityId: reversed.id,
      summary: `Posted reversal voucher ${reversed.voucherNumber} for ${orig.voucherNumber} (₹${reversed.totalDebit})`,
    });

    res.status(201).json(reversed);
  } catch (error) {
    console.error('[API /accounting/vouchers/:id/reverse] Error:', error);
    res.status(500).json({ error: 'Failed to reverse voucher' });
  }
});

// ==================== UNTRUNCATED TALLYPRIME XML EXPORT (>200 / UNLIMITED VOUCHERS) ====================
function escapeXml(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildTallyPrimeXml(params: {
  companyName: string;
  vouchersList: Array<{
    id: number;
    voucherNumber: string;
    voucherType: string;
    voucherDate: string;
    narration: string;
    referenceNo: string | null;
  }>;
  linesByVoucherId: Map<
    number,
    Array<{ accountName: string; debit: number; credit: number }>
  >;
}): string {
  const chunks: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    '      <REQUESTDESC>',
    '        <REPORTNAME>Vouchers</REPORTNAME>',
    `        <STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(params.companyName)}</SVCURRENTCOMPANY></STATICVARIABLES>`,
    '      </REQUESTDESC>',
    '      <REQUESTDATA>',
  ];

  for (const v of params.vouchersList) {
    const lines = params.linesByVoucherId.get(v.id) || [];
    const dateStr = (v.voucherDate || '').replace(/-/g, '').slice(0, 8);
    const vchType = escapeXml(v.voucherType || 'Journal');
    const vchNo = escapeXml(v.voucherNumber);
    const narration = escapeXml(v.narration);
    const refXml = v.referenceNo ? `<REFERENCE>${escapeXml(v.referenceNo)}</REFERENCE>` : '';

    const entries = lines
      .map((l) => {
        const isDr = l.debit > 0;
        const amt = isDr ? -Math.abs(l.debit) : Math.abs(l.credit);
        return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${escapeXml(l.accountName)}</LEDGERNAME><ISDEEMEDPOSITIVE>${isDr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amt.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
      })
      .join('');

    chunks.push(
      `        <TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${vchType}" ACTION="Create"><DATE>${dateStr}</DATE><VOUCHERTYPENAME>${vchType}</VOUCHERTYPENAME><VOUCHERNUMBER>${vchNo}</VOUCHERNUMBER>${refXml}<NARRATION>${narration}</NARRATION>${entries}</VOUCHER></TALLYMESSAGE>`
    );
  }

  chunks.push('      </REQUESTDATA>', '    </IMPORTDATA>', '  </BODY>', '</ENVELOPE>');
  return chunks.join('\n');
}

accountingRouter.get('/tally-export', requirePermission('finance.view'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const fromDate = typeof req.query.fromDate === 'string' && req.query.fromDate.length >= 8 ? req.query.fromDate.slice(0, 10) : null;
    const toDate = typeof req.query.toDate === 'string' && req.query.toDate.length >= 8 ? req.query.toDate.slice(0, 10) : null;

    const [[comp], acctRows, allVouchers, allLines] = await Promise.all([
      db.select({ name: companies.name, code: companies.code }).from(companies).where(eq(companies.id, cid)).limit(1),
      db.select({ id: accounts.id, accountName: accounts.accountName }).from(accounts).where(eq(accounts.companyId, cid)),
      db.select().from(vouchers).where(eq(vouchers.companyId, cid)).orderBy(asc(vouchers.voucherDate), asc(vouchers.id)),
      db.select().from(voucherLines).where(eq(voucherLines.companyId, cid)).orderBy(asc(voucherLines.id)),
    ]);

    const filteredVouchers = allVouchers.filter((v) => {
      if (fromDate && v.voucherDate < fromDate) return false;
      if (toDate && v.voucherDate > toDate) return false;
      return true;
    });

    const acctNameById = new Map(acctRows.map((a) => [a.id, a.accountName]));
    const linesByVoucherId = new Map<number, Array<{ accountName: string; debit: number; credit: number }>>();
    for (const l of allLines) {
      const arr = linesByVoucherId.get(l.voucherId) || [];
      arr.push({
        accountName: acctNameById.get(l.accountId) || 'Suspense Account',
        debit: Number(l.debit || 0),
        credit: Number(l.credit || 0),
      });
      linesByVoucherId.set(l.voucherId, arr);
    }

    const xml = buildTallyPrimeXml({
      companyName: comp?.name || 'VahanLedger Transport',
      vouchersList: filteredVouchers,
      linesByVoucherId,
    });

    const today = new Date().toISOString().slice(0, 10);
    const filename = `tally_vouchers_${(comp?.code || 'ERP').replace(/[^a-zA-Z0-9_-]/g, '')}_${today}.xml`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Voucher-Count', String(filteredVouchers.length));
    res.send(xml);
  } catch (error) {
    console.error('[API /accounting/tally-export] Error:', error);
    res.status(500).json({ error: 'Failed to export TallyPrime XML' });
  }
});
