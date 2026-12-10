import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  vehicleExpenses,
  vehicleLoanEmis,
  vehicleLoans,
  vehicles,
  voucherLines,
  vouchers,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { ensureDefaultChartOfAccounts } from './routes-accounting.ts';
import {
  calculateStandardMonthlyEmi,
  computeInstallmentDueDate,
  getLocalTodayIso,
  isEmiSettledStatus,
  resolveLiveEmiStatus,
  round2,
} from '../shared/vehicle-loans-types.ts';

export interface LoanEngineActor {
  userId?: number | null;
  userEmail?: string;
}

const SYSTEM_ACTOR: LoanEngineActor = {
  userId: null,
  userEmail: 'system@vahanledger.auto-debit',
};

// Per-company in-memory mutex to prevent redundant overlapping catch-up sweeps.
// True duplicate safety is enforced inside PostgreSQL via SELECT ... FOR UPDATE + unique constraints.
const activeCompanySweeps = new Map<number, Promise<{ postedCount: number; postedTotal: number }>>();

/**
 * Ensures the company has the "Vehicle Loan / EMI Expense" ledger (code 5008)
 * in its Chart of Accounts, creating it automatically if absent.
 */
export async function ensureVehicleEmiExpenseAccount(
  companyId: number,
  executor: typeof db | any = db
): Promise<typeof accounts.$inferSelect> {
  await ensureDefaultChartOfAccounts(companyId);

  const existingByCode = await executor
    .select()
    .from(accounts)
    .where(and(eq(accounts.companyId, companyId), eq(accounts.code, '5008')))
    .limit(1);
  if (existingByCode.length > 0) return existingByCode[0];

  // Fallback check by name in case user already created a Vehicle Loan / EMI Expense ledger
  const allExpenses = await executor
    .select()
    .from(accounts)
    .where(and(eq(accounts.companyId, companyId), eq(accounts.accountGroup, 'Expense')));
  const matchedByName = allExpenses.find(
    (a: typeof accounts.$inferSelect) =>
      /vehicle\s*loan|emi\s*expense/i.test(a.accountName)
  );
  if (matchedByName) return matchedByName;

  const [created] = await executor
    .insert(accounts)
    .values({
      companyId,
      code: '5008',
      accountName: 'Vehicle Loan / EMI Expense',
      accountGroup: 'Expense',
      subType: 'DirectExpense',
      openingBalance: '0.00',
      openingSide: 'Dr',
      isSystem: true,
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;

  const [refetched] = await executor
    .select()
    .from(accounts)
    .where(and(eq(accounts.companyId, companyId), eq(accounts.code, '5008')))
    .limit(1);
  return refetched;
}

/**
 * Computes amortized month-by-month EMI schedule rows with accurate principal/interest split
 * and clamped calendar due dates (e.g., Day 31 clamps to Feb 28/29).
 */
export function buildAmortizedScheduleRows(params: {
  totalLoanAmount: number;
  interestRate: number;
  tenureMonths: number;
  monthlyEmiAmount: number;
  emiStartDate: string;
  autoDebitDay: number;
  historicalPaidThroughInstallment?: number;
  todayIso?: string;
}) {
  const N = Math.max(1, Math.min(360, Math.floor(params.tenureMonths)));
  const principalTotal = Math.max(0, round2(params.totalLoanAmount));
  const annualRate = Math.max(0, Number(params.interestRate) || 0);
  const monthlyRate = annualRate / 12 / 100;
  const emiAmount =
    params.monthlyEmiAmount > 0
      ? round2(params.monthlyEmiAmount)
      : calculateStandardMonthlyEmi(principalTotal, annualRate, N);
  const todayIso = params.todayIso || getLocalTodayIso();
  const histThrough = Math.max(0, Math.floor(params.historicalPaidThroughInstallment || 0));

  let remainingPrincipal = principalTotal;
  const rows: Array<{
    installmentNumber: number;
    dueDate: string;
    emiAmount: string;
    principalComponent: string;
    interestComponent: string;
    status: string;
    postedDate: string | null;
    remarks: string | null;
  }> = [];

  for (let i = 1; i <= N; i++) {
    const dueDate = computeInstallmentDueDate(params.emiStartDate, i - 1, params.autoDebitDay);
    let interest = monthlyRate > 0 ? round2(remainingPrincipal * monthlyRate) : 0;
    let principal = round2(emiAmount - interest);
    if (principal < 0) {
      principal = 0;
      interest = emiAmount;
    }
    if (i === N && remainingPrincipal > 0) {
      principal = round2(Math.min(emiAmount, remainingPrincipal));
      interest = round2(Math.max(0, emiAmount - principal));
    } else if (principal > remainingPrincipal) {
      principal = round2(remainingPrincipal);
      interest = round2(Math.max(0, emiAmount - principal));
    }
    remainingPrincipal = round2(Math.max(0, remainingPrincipal - principal));

    const isHistorical = i <= histThrough;
    const status = isHistorical
      ? 'historical_paid'
      : resolveLiveEmiStatus('upcoming', dueDate, todayIso);

    rows.push({
      installmentNumber: i,
      dueDate,
      emiAmount: emiAmount.toFixed(2),
      principalComponent: principal.toFixed(2),
      interestComponent: interest.toFixed(2),
      status,
      postedDate: isHistorical ? dueDate : null,
      remarks: isHistorical ? 'Marked as already paid before ERP onboarding (historical)' : null,
    });
  }

  return rows;
}

/**
 * Atomically posts a single EMI installment into:
 *   1. Double-entry Accounting (`vouchers` + `voucher_lines`: Dr Vehicle Loan / EMI Expense, Cr Linked Bank Account)
 *   2. Vehicle Expenses (`vehicle_expenses`: category "Vehicle Loan EMI", tagged to exact vehicleId)
 *   3. `vehicle_loan_emis` status (`auto_posted` or `manually_paid`) with voucher & expense links
 *
 * Uses SELECT ... FOR UPDATE row locking inside a PostgreSQL transaction to guarantee
 * zero duplicate postings under refreshes, concurrent logins, or overlapping schedules.
 */
export async function postSingleEmiInstallment(params: {
  companyId: number;
  emiId: number;
  mode: 'auto' | 'manual';
  actor?: LoanEngineActor;
}): Promise<{
  posted: boolean;
  alreadyPosted?: boolean;
  skippedReason?: string;
  voucherId?: number;
  voucherNumber?: string;
  vehicleExpenseId?: number;
  amount?: number;
}> {
  const { companyId, emiId, mode } = params;
  const actor = params.actor || SYSTEM_ACTOR;
  const todayIso = getLocalTodayIso();

  // Ensure expense account exists outside/before lock to avoid lock contention
  await ensureVehicleEmiExpenseAccount(companyId);

  const txResult = await db.transaction(async (tx) => {
    // 1. Acquire strict row-level lock on this installment
    const lockRes = await tx.execute(
      sql`SELECT id, loan_id, vehicle_id, installment_number, due_date, emi_amount, status, voucher_id, vehicle_expense_id, auto_debit_suppressed, repost_count
          FROM vehicle_loan_emis
          WHERE id = ${emiId} AND company_id = ${companyId}
          FOR UPDATE`
    );
    const locked = (lockRes.rows || [])[0] as Record<string, any> | undefined;
    if (!locked) {
      return { posted: false, skippedReason: 'EMI installment not found' };
    }

    // Strict duplicate protection
    if (locked.voucher_id || isEmiSettledStatus(String(locked.status))) {
      return {
        posted: false,
        alreadyPosted: true,
        voucherId: locked.voucher_id ? Number(locked.voucher_id) : undefined,
        skippedReason: 'Installment is already posted or marked paid',
      };
    }

    if (mode === 'auto' && Boolean(locked.auto_debit_suppressed)) {
      return {
        posted: false,
        skippedReason: 'Auto-debit suppressed after manual reversal',
      };
    }

    // 2. Load & verify parent loan, vehicle, bank account, and EMI expense account
    const [loan] = await tx
      .select()
      .from(vehicleLoans)
      .where(
        and(eq(vehicleLoans.id, Number(locked.loan_id)), eq(vehicleLoans.companyId, companyId))
      )
      .limit(1);
    if (!loan) {
      return { posted: false, skippedReason: 'Parent loan not found' };
    }

    if (mode === 'auto') {
      if (loan.status !== 'active' || !loan.autoDebitEnabled) {
        return { posted: false, skippedReason: 'Loan is not active or auto-debit is disabled' };
      }
      if (String(locked.due_date) > todayIso) {
        return { posted: false, skippedReason: 'Installment due date is in the future' };
      }
    }

    const [vehicle] = await tx
      .select({
        id: vehicles.id,
        registrationNumber: vehicles.registrationNumber,
      })
      .from(vehicles)
      .where(and(eq(vehicles.id, loan.vehicleId), eq(vehicles.companyId, companyId)))
      .limit(1);
    if (!vehicle) {
      return { posted: false, skippedReason: 'Linked vehicle not found' };
    }

    const [bankAcc] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, loan.bankAccountId), eq(accounts.companyId, companyId)))
      .limit(1);
    if (!bankAcc) {
      return { posted: false, skippedReason: 'Linked company bank account not found' };
    }

    const emiExpenseAcc = await ensureVehicleEmiExpenseAccount(companyId, tx);

    const amount = round2(Number(locked.emi_amount || loan.monthlyEmiAmount || 0));
    if (amount <= 0) {
      return { posted: false, skippedReason: 'EMI amount must be greater than zero' };
    }

    const instNo = Number(locked.installment_number);
    const repostCount = Number(locked.repost_count || 0);
    const dueDate = String(locked.due_date);

    // Deterministic unique voucher number per (company, loan, installment, repostCount)
    const baseVoucherNum = `EMI-${loan.id}-${String(instNo).padStart(2, '0')}`;
    const voucherNumber = repostCount > 0 ? `${baseVoucherNum}-R${repostCount}` : baseVoucherNum;

    // Extra belt-and-suspenders check: ensure no active voucher with same voucherNumber exists
    const existingVoucher = await tx
      .select({ id: vouchers.id, voucherNumber: vouchers.voucherNumber })
      .from(vouchers)
      .where(and(eq(vouchers.companyId, companyId), eq(vouchers.voucherNumber, voucherNumber)))
      .limit(1);
    if (existingVoucher.length > 0) {
      // Link back cleanly if somehow orphaned, without double posting
      return {
        posted: false,
        alreadyPosted: true,
        voucherId: existingVoucher[0].id,
        voucherNumber: existingVoucher[0].voucherNumber,
        skippedReason: 'Matching EMI voucher already exists',
      };
    }

    const prefixLabel = mode === 'auto' ? 'Auto-Debit EMI' : 'Manual EMI';
    const acctSuffix = loan.loanAccountNumber ? ` (${loan.loanAccountNumber})` : '';
    const narration = `${prefixLabel} #${instNo} - ${vehicle.registrationNumber} - ${loan.financierName} Loan${acctSuffix}`;
    const referenceNo = `LOAN-${loan.id}-EMI-${instNo}`;

    // 3. Create balanced Double-Entry Payment Voucher (booked on the EMI due date)
    const [createdVoucher] = await tx
      .insert(vouchers)
      .values({
        companyId,
        voucherNumber,
        voucherType: 'Payment',
        voucherDate: dueDate,
        supplierId: null,
        customerId: null,
        referenceNo,
        chequeNo: mode === 'auto' ? 'ECS/NACH' : 'BANK',
        narration,
        totalDebit: amount.toFixed(2),
        totalCredit: amount.toFixed(2),
        bankReconciled: false,
        bankClearDate: null,
        customFields: {
          sourceModule: 'vehicle_loan_emi',
          vehicleId: vehicle.id,
          vehicleRegistration: vehicle.registrationNumber,
          loanId: loan.id,
          emiId,
          installmentNumber: instNo,
        },
        createdBy: actor.userId ?? null,
      })
      .returning();

    await tx.insert(voucherLines).values([
      {
        companyId,
        voucherId: createdVoucher.id,
        accountId: emiExpenseAcc.id,
        debit: amount.toFixed(2),
        credit: '0.00',
        lineNote: `${prefixLabel} #${instNo}/${loan.tenureMonths} · Vehicle ${vehicle.registrationNumber} · ${loan.financierName}`,
      },
      {
        companyId,
        voucherId: createdVoucher.id,
        accountId: bankAcc.id,
        debit: '0.00',
        credit: amount.toFixed(2),
        lineNote: `Bank Auto-Debit/Payment for ${vehicle.registrationNumber} EMI #${instNo} (${loan.financierName})`,
      },
    ]);

    // 4. Create linked Vehicle Expense record tagged to Vehicle Number for Vehicle-Wise P&L & Cost Reports
    const [createdExpense] = await tx
      .insert(vehicleExpenses)
      .values({
        companyId,
        expenseDate: dueDate,
        vehicleId: vehicle.id,
        lrId: null,
        lrNumber: null,
        driverId: null,
        category: 'Vehicle Loan EMI',
        amount: amount.toFixed(2),
        paymentMode: 'bank',
        accountName: bankAcc.accountName,
        referenceNumber: voucherNumber,
        remarks: narration,
        approvalStatus: 'approved',
        customFields: {
          sourceModule: 'vehicle_loan_emi',
          loanId: loan.id,
          emiId,
          voucherId: createdVoucher.id,
          financierName: loan.financierName,
          installmentNumber: instNo,
        },
      })
      .returning();

    // 5. Update EMI schedule row status & links
    await tx
      .update(vehicleLoanEmis)
      .set({
        status: mode === 'auto' ? 'auto_posted' : 'manually_paid',
        postedDate: todayIso,
        voucherId: createdVoucher.id,
        voucherNumber: createdVoucher.voucherNumber,
        vehicleExpenseId: createdExpense.id,
        autoDebitSuppressed: false,
        remarks: narration,
        updatedAt: new Date(),
      })
      .where(and(eq(vehicleLoanEmis.id, emiId), eq(vehicleLoanEmis.companyId, companyId)));

    return {
      posted: true,
      voucherId: createdVoucher.id,
      voucherNumber: createdVoucher.voucherNumber,
      vehicleExpenseId: createdExpense.id,
      amount,
      narration,
      vehicleReg: vehicle.registrationNumber,
      bankName: bankAcc.accountName,
    };
  });

  if (txResult.posted) {
    await logAudit({
      companyId,
      userId: actor.userId ?? null,
      userEmail: actor.userEmail || SYSTEM_ACTOR.userEmail!,
      action: mode === 'auto' ? 'AUTO_POST_EMI' : 'POST_EMI',
      entityType: 'vehicle_loan_emi',
      entityId: `${emiId}:${txResult.voucherNumber}`,
      summary: `${txResult.narration} — Posted Voucher ${txResult.voucherNumber} for ₹${txResult.amount?.toFixed(2)} from ${txResult.bankName}`,
    });
  }

  return txResult;
}

/**
 * Safely reverses a wrongly posted EMI:
 *  - Verifies the linked voucher is not bank-reconciled.
 *  - Deletes the linked voucher (cascades voucher_lines) and linked vehicle_expenses row inside one transaction.
 *  - Resets the installment status back to its live date-derived status (upcoming / due_today / overdue)
 *    and sets `autoDebitSuppressed = true` so the automatic scheduler does not immediately re-post it.
 */
export async function reversePostedEmiInstallment(params: {
  companyId: number;
  emiId: number;
  actor: LoanEngineActor;
}): Promise<{
  reversed: boolean;
  previousStatus: string;
  previousVoucherNumber: string | null;
  newStatus: string;
}> {
  const { companyId, emiId, actor } = params;
  const todayIso = getLocalTodayIso();

  const result = await db.transaction(async (tx) => {
    const lockRes = await tx.execute(
      sql`SELECT id, loan_id, vehicle_id, installment_number, due_date, emi_amount, status, voucher_id, voucher_number, vehicle_expense_id, repost_count
          FROM vehicle_loan_emis
          WHERE id = ${emiId} AND company_id = ${companyId}
          FOR UPDATE`
    );
    const locked = (lockRes.rows || [])[0] as Record<string, any> | undefined;
    if (!locked) {
      throw new Error('EMI installment not found');
    }

    const prevStatus = String(locked.status);
    if (!isEmiSettledStatus(prevStatus)) {
      throw new Error('This EMI installment is not currently posted or paid.');
    }

    const voucherId = locked.voucher_id ? Number(locked.voucher_id) : null;
    const prevVoucherNumber = locked.voucher_number ? String(locked.voucher_number) : null;
    const vehicleExpenseId = locked.vehicle_expense_id ? Number(locked.vehicle_expense_id) : null;

    if (voucherId) {
      const [vRow] = await tx
        .select({ id: vouchers.id, bankReconciled: vouchers.bankReconciled })
        .from(vouchers)
        .where(and(eq(vouchers.id, voucherId), eq(vouchers.companyId, companyId)))
        .limit(1);
      if (vRow?.bankReconciled) {
        throw new Error(
          'This EMI voucher is already bank-reconciled in BRS. Please unreconcile it in Accounting → Bank Reconciliation before reversing.'
        );
      }
      if (vRow) {
        await tx
          .delete(vouchers)
          .where(and(eq(vouchers.id, voucherId), eq(vouchers.companyId, companyId)));
      }
    }

    if (vehicleExpenseId) {
      await tx
        .delete(vehicleExpenses)
        .where(
          and(eq(vehicleExpenses.id, vehicleExpenseId), eq(vehicleExpenses.companyId, companyId))
        );
    }

    const newStatus = resolveLiveEmiStatus('upcoming', String(locked.due_date), todayIso);
    const nextRepostCount = Number(locked.repost_count || 0) + (voucherId ? 1 : 0);

    await tx
      .update(vehicleLoanEmis)
      .set({
        status: newStatus,
        postedDate: null,
        voucherId: null,
        voucherNumber: null,
        vehicleExpenseId: null,
        autoDebitSuppressed: true,
        repostCount: nextRepostCount,
        remarks: `Reversed on ${todayIso} by ${actor.userEmail || 'Owner'}`,
        updatedAt: new Date(),
      })
      .where(and(eq(vehicleLoanEmis.id, emiId), eq(vehicleLoanEmis.companyId, companyId)));

    return {
      reversed: true,
      previousStatus: prevStatus,
      previousVoucherNumber: prevVoucherNumber,
      newStatus,
      installmentNumber: Number(locked.installment_number),
      amount: round2(Number(locked.emi_amount || 0)),
    };
  });

  await logAudit({
    companyId,
    userId: actor.userId ?? null,
    userEmail: actor.userEmail || SYSTEM_ACTOR.userEmail!,
    action: 'REVERSE_EMI',
    entityType: 'vehicle_loan_emi',
    entityId: `${emiId}:${result.previousVoucherNumber || 'historical'}`,
    summary: `Reversed EMI #${result.installmentNumber} (₹${result.amount.toFixed(2)}, prev ${result.previousStatus}${result.previousVoucherNumber ? `, Voucher ${result.previousVoucherNumber}` : ''})`,
  });

  return {
    reversed: true,
    previousStatus: result.previousStatus,
    previousVoucherNumber: result.previousVoucherNumber,
    newStatus: result.newStatus,
  };
}

/**
 * Runs a safe, idempotent auto-debit catch-up check for a single company.
 * Finds all ACTIVE loans with `autoDebitEnabled = true` and posts every due installment
 * (`dueDate <= todayIso`) that has not yet been posted, marked historical paid, or suppressed.
 */
export async function runAutoDebitCatchupForCompany(
  companyId: number,
  actor?: LoanEngineActor
): Promise<{ postedCount: number; postedTotal: number }> {
  const existingPromise = activeCompanySweeps.get(companyId);
  if (existingPromise) {
    return existingPromise;
  }

  const sweepPromise = (async () => {
    try {
      const todayIso = getLocalTodayIso();
      const activeLoans = await db
        .select({ id: vehicleLoans.id })
        .from(vehicleLoans)
        .where(
          and(
            eq(vehicleLoans.companyId, companyId),
            eq(vehicleLoans.status, 'active'),
            eq(vehicleLoans.autoDebitEnabled, true)
          )
        );

      if (activeLoans.length === 0) {
        return { postedCount: 0, postedTotal: 0 };
      }

      const loanIds = activeLoans.map((l) => l.id);
      const dueEmis = await db
        .select({
          id: vehicleLoanEmis.id,
          status: vehicleLoanEmis.status,
          dueDate: vehicleLoanEmis.dueDate,
        })
        .from(vehicleLoanEmis)
        .where(
          and(
            eq(vehicleLoanEmis.companyId, companyId),
            inArray(vehicleLoanEmis.loanId, loanIds),
            lte(vehicleLoanEmis.dueDate, todayIso),
            isNull(vehicleLoanEmis.voucherId),
            eq(vehicleLoanEmis.autoDebitSuppressed, false)
          )
        )
        .orderBy(asc(vehicleLoanEmis.dueDate), asc(vehicleLoanEmis.installmentNumber));

      let postedCount = 0;
      let postedTotal = 0;

      for (const emi of dueEmis) {
        if (isEmiSettledStatus(emi.status)) continue;
        const res = await postSingleEmiInstallment({
          companyId,
          emiId: emi.id,
          mode: 'auto',
          actor: actor || SYSTEM_ACTOR,
        });
        if (res.posted) {
          postedCount += 1;
          postedTotal = round2(postedTotal + (res.amount || 0));
        }
      }

      return { postedCount, postedTotal };
    } finally {
      activeCompanySweeps.delete(companyId);
    }
  })();

  activeCompanySweeps.set(companyId, sweepPromise);
  return sweepPromise;
}

/**
 * Runs auto-debit catch-up across all companies that have active auto-debit loans.
 */
export async function runGlobalVehicleLoanAutoDebitSweep(): Promise<{
  companiesChecked: number;
  postedCount: number;
  postedTotal: number;
}> {
  const companyRows = await db
    .selectDistinct({ companyId: vehicleLoans.companyId })
    .from(vehicleLoans)
    .where(and(eq(vehicleLoans.status, 'active'), eq(vehicleLoans.autoDebitEnabled, true)));

  let postedCount = 0;
  let postedTotal = 0;
  for (const row of companyRows) {
    try {
      const res = await runAutoDebitCatchupForCompany(row.companyId, SYSTEM_ACTOR);
      postedCount += res.postedCount;
      postedTotal = round2(postedTotal + res.postedTotal);
    } catch (err) {
      console.error(`[AutoDebit EMI Scheduler] Company #${row.companyId} sweep error:`, err);
    }
  }
  return { companiesChecked: companyRows.length, postedCount, postedTotal };
}

let schedulerStarted = false;

/**
 * Starts the automatic background Auto-Debit EMI scheduler:
 * - Runs a startup catch-up sweep shortly after server boot.
 * - Re-runs every 30 minutes automatically while the server is running.
 */
export function startVehicleLoanAutoDebitScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const startupTimer = setTimeout(() => {
    runGlobalVehicleLoanAutoDebitSweep()
      .then((res) => {
        if (res.postedCount > 0) {
          console.log(
            `[AutoDebit EMI Scheduler] Startup catch-up posted ${res.postedCount} EMI(s) totalling ₹${res.postedTotal.toFixed(2)}.`
          );
        }
      })
      .catch((err) => {
        console.error('[AutoDebit EMI Scheduler] Startup sweep failed:', err);
      });
  }, 4000);
  startupTimer.unref();

  const intervalTimer = setInterval(() => {
    runGlobalVehicleLoanAutoDebitSweep()
      .then((res) => {
        if (res.postedCount > 0) {
          console.log(
            `[AutoDebit EMI Scheduler] Scheduled sweep posted ${res.postedCount} EMI(s) totalling ₹${res.postedTotal.toFixed(2)}.`
          );
        }
      })
      .catch((err) => {
        console.error('[AutoDebit EMI Scheduler] Periodic sweep failed:', err);
      });
  }, 30 * 60 * 1000);
  intervalTimer.unref();
}
