import { Router } from 'express';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  accounts,
  documents,
  vehicleLoanEmis,
  vehicleLoans,
  vehicles,
  voucherLines,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { ensureDefaultChartOfAccounts } from './routes-accounting.ts';
import {
  buildAmortizedScheduleRows,
  postSingleEmiInstallment,
  reversePostedEmiInstallment,
  runAutoDebitCatchupForCompany,
} from './vehicle-loan-engine.ts';
import {
  calculateStandardMonthlyEmi,
  computeEndDateFromSchedule,
  DashboardEmiSummaryResponse,
  DashboardUpcomingEmiItem,
  getLocalTodayIso,
  isEmiSettledStatus,
  resolveLiveEmiStatus,
  round2,
  VehicleLoanAttachmentMeta,
  VehicleLoanBankAccountOption,
  VehicleLoanEmiItem,
  VehicleLoanItem,
  VehicleLoanStatus,
} from '../shared/vehicle-loans-types.ts';

export const vehicleLoansRouter = Router();

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

function normalizeMime(mime: string): string {
  const m = mime.trim().toLowerCase();
  return m === 'image/jpg' ? 'image/jpeg' : m;
}

function validateMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return buf.subarray(0, 4).toString('ascii') === '%PDF';
  }
  if (mimeType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw.replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').trim();
  return (cleaned || 'loan-sanction-letter.pdf').slice(0, 140);
}

async function getCompanyBankAccountOptions(companyId: number): Promise<VehicleLoanBankAccountOption[]> {
  await ensureDefaultChartOfAccounts(companyId);
  const [acctRows, lineRows] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.companyId, companyId), eq(accounts.accountGroup, 'Asset')))
      .orderBy(asc(accounts.code)),
    db
      .select({
        accountId: voucherLines.accountId,
        debit: voucherLines.debit,
        credit: voucherLines.credit,
      })
      .from(voucherLines)
      .where(eq(voucherLines.companyId, companyId)),
  ]);

  const bankAccts = acctRows.filter(
    (a) =>
      a.subType === 'Bank' ||
      a.subType === 'Cash' ||
      /bank|current\s*a\/c|cc\s*a\/c|od\s*a\/c|cash/i.test(a.accountName)
  );
  const list = bankAccts.length > 0 ? bankAccts : acctRows;

  const drMap = new Map<number, number>();
  const crMap = new Map<number, number>();
  for (const l of lineRows) {
    drMap.set(l.accountId, round2((drMap.get(l.accountId) || 0) + Number(l.debit || 0)));
    crMap.set(l.accountId, round2((crMap.get(l.accountId) || 0) + Number(l.credit || 0)));
  }

  return list.map((a) => {
    const open =
      a.openingSide === 'Dr' ? Number(a.openingBalance || 0) : -Number(a.openingBalance || 0);
    const closing = round2(open + (drMap.get(a.id) || 0) - (crMap.get(a.id) || 0));
    return {
      id: a.id,
      code: a.code,
      accountName: a.accountName,
      subType: a.subType,
      closingBalance: closing,
    };
  });
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = fromIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const b = toIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!a || !b) return 0;
  const d1 = new Date(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const d2 = new Date(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
}

// ==================== 1. VEHICLE LOANS WORKSPACE ====================
vehicleLoansRouter.get(
  '/vehicles/:vehicleId',
  requirePermission('masters.view'),
  async (req: AuthRequest, res) => {
    try {
      const vehicleId = Number(req.params.vehicleId);
      if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
        return res.status(400).json({ error: 'Invalid vehicle ID' });
      }
      const cid = req.companyId!;

      // Run safe idempotent auto-debit catch-up for the company
      const catchup = await runAutoDebitCatchupForCompany(cid, {
        userId: req.dbUser?.id ?? null,
        userEmail: req.dbUser?.email,
      });

      const [vehicle] = await db
        .select({
          id: vehicles.id,
          registrationNumber: vehicles.registrationNumber,
          vehicleType: vehicles.vehicleType,
          ownerName: vehicles.ownerName,
        })
        .from(vehicles)
        .where(and(eq(vehicles.id, vehicleId), eq(vehicles.companyId, cid)))
        .limit(1);

      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

      const [bankAccounts, loanRows, emiRows] = await Promise.all([
        getCompanyBankAccountOptions(cid),
        db
          .select()
          .from(vehicleLoans)
          .where(and(eq(vehicleLoans.companyId, cid), eq(vehicleLoans.vehicleId, vehicleId)))
          .orderBy(desc(vehicleLoans.createdAt), desc(vehicleLoans.id)),
        db
          .select()
          .from(vehicleLoanEmis)
          .where(and(eq(vehicleLoanEmis.companyId, cid), eq(vehicleLoanEmis.vehicleId, vehicleId)))
          .orderBy(asc(vehicleLoanEmis.installmentNumber)),
      ]);

      const bankMap = new Map(bankAccounts.map((b) => [b.id, b]));
      const docIds = Array.from(
        new Set(
          loanRows
            .map((l) => l.sanctionLetterDocId)
            .filter((id): id is number => Boolean(id))
        )
      );
      const docMap = new Map<number, VehicleLoanAttachmentMeta>();
      if (docIds.length > 0) {
        const docRows = await db
          .select({
            id: documents.id,
            fileName: documents.fileName,
            mimeType: documents.mimeType,
            sizeBytes: documents.sizeBytes,
            createdAt: documents.createdAt,
          })
          .from(documents)
          .where(and(eq(documents.companyId, cid), inArray(documents.id, docIds)));
        for (const d of docRows) {
          docMap.set(d.id, {
            id: d.id,
            fileName: d.fileName,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            createdAt: d.createdAt.toISOString(),
          });
        }
      }

      const todayIso = getLocalTodayIso();
      const emisByLoan = new Map<number, VehicleLoanEmiItem[]>();
      const tenureByLoan = new Map(loanRows.map((l) => [l.id, l.tenureMonths]));

      for (const e of emiRows) {
        const list = emisByLoan.get(e.loanId) || [];
        list.push({
          id: e.id,
          loanId: e.loanId,
          vehicleId: e.vehicleId,
          installmentNumber: e.installmentNumber,
          tenureMonths: tenureByLoan.get(e.loanId) || 1,
          dueDate: e.dueDate,
          emiAmount: Number(e.emiAmount || 0),
          principalComponent: Number(e.principalComponent || 0),
          interestComponent: Number(e.interestComponent || 0),
          status: resolveLiveEmiStatus(e.status, e.dueDate, todayIso),
          postedDate: e.postedDate || null,
          voucherId: e.voucherId ?? null,
          voucherNumber: e.voucherNumber || null,
          vehicleExpenseId: e.vehicleExpenseId ?? null,
          autoDebitSuppressed: Boolean(e.autoDebitSuppressed),
          remarks: e.remarks || null,
        });
        emisByLoan.set(e.loanId, list);
      }

      const loans: VehicleLoanItem[] = loanRows.map((l) => {
        const emis = emisByLoan.get(l.id) || [];
        const bank = bankMap.get(l.bankAccountId);
        const totalLoanAmount = Number(l.totalLoanAmount || 0);
        const paidEmis = emis.filter((e) => isEmiSettledStatus(e.status));
        const unpaidEmis = emis.filter((e) => !isEmiSettledStatus(e.status));
        const emisPaidCount = paidEmis.length;
        const emisPaidAmount = round2(paidEmis.reduce((s, e) => s + e.emiAmount, 0));
        const paidPrincipal = round2(paidEmis.reduce((s, e) => s + e.principalComponent, 0));
        const remainingPrincipal =
          l.status === 'active'
            ? round2(Math.max(0, totalLoanAmount - paidPrincipal))
            : 0;
        const remainingBalance =
          l.status === 'active'
            ? round2(unpaidEmis.reduce((s, e) => s + e.emiAmount, 0))
            : 0;
        const nextEmi = l.status === 'active' ? unpaidEmis[0] || null : null;
        const overdueCount =
          l.status === 'active'
            ? unpaidEmis.filter((e) => e.status === 'overdue').length
            : 0;

        return {
          id: l.id,
          vehicleId: l.vehicleId,
          financierName: l.financierName,
          loanAccountNumber: l.loanAccountNumber || '',
          totalLoanAmount,
          interestRate: Number(l.interestRate || 0),
          tenureMonths: l.tenureMonths,
          monthlyEmiAmount: Number(l.monthlyEmiAmount || 0),
          emiStartDate: l.emiStartDate,
          emiEndDate: l.emiEndDate,
          autoDebitDay: l.autoDebitDay,
          bankAccountId: l.bankAccountId,
          bankAccountCode: bank?.code || '',
          bankAccountName: bank?.accountName || 'Linked Bank Account',
          status: (l.status as VehicleLoanStatus) || 'active',
          autoDebitEnabled: Boolean(l.autoDebitEnabled),
          notes: l.notes || '',
          sanctionLetterDocId: l.sanctionLetterDocId ?? null,
          sanctionLetter: l.sanctionLetterDocId
            ? docMap.get(l.sanctionLetterDocId) || null
            : null,
          emisPaidCount,
          emisPaidAmount,
          remainingBalance,
          remainingPrincipal,
          nextEmiDueDate: nextEmi?.dueDate || null,
          nextEmiAmount: nextEmi?.emiAmount || 0,
          overdueCount,
          emis,
        };
      });

      const activeLoans = loans.filter((l) => l.status === 'active');
      const nextCandidates = activeLoans
        .filter((l) => l.nextEmiDueDate)
        .sort((a, b) => (a.nextEmiDueDate || '').localeCompare(b.nextEmiDueDate || ''));

      const summary = {
        totalLoanAmount: round2(loans.reduce((s, l) => s + l.totalLoanAmount, 0)),
        totalEmisPaidCount: loans.reduce((s, l) => s + l.emisPaidCount, 0),
        totalEmisCount: loans.reduce((s, l) => s + l.emis.length, 0),
        totalEmisPaidAmount: round2(loans.reduce((s, l) => s + l.emisPaidAmount, 0)),
        remainingPrincipal: round2(loans.reduce((s, l) => s + l.remainingPrincipal, 0)),
        remainingPayable: round2(loans.reduce((s, l) => s + l.remainingBalance, 0)),
        nextEmiDueDate: nextCandidates[0]?.nextEmiDueDate || null,
        nextEmiAmount: nextCandidates[0]?.nextEmiAmount || 0,
        activeLoansCount: activeLoans.length,
        monthlyEmiCommitment: round2(activeLoans.reduce((s, l) => s + l.monthlyEmiAmount, 0)),
      };

      res.json({
        vehicle,
        summary,
        bankAccounts,
        loans,
        lastAutoDebitRun: catchup,
      });
    } catch (error) {
      console.error('[VehicleLoans API] GET /vehicles/:vehicleId failed:', error);
      res.status(500).json({ error: 'Failed to load vehicle loans' });
    }
  }
);

// ==================== 2. CREATE / UPDATE / DELETE VEHICLE LOAN ====================

const loanUpsertSchema = z.object({
  financierName: z.string().trim().min(2, 'Financier / Bank Name is required').max(140),
  loanAccountNumber: z.string().trim().max(80).optional().default(''),
  totalLoanAmount: z.coerce.number().positive('Total Loan Amount must be greater than 0'),
  interestRate: z.coerce.number().min(0).max(60).default(0),
  tenureMonths: z.coerce.number().int().min(1).max(240),
  monthlyEmiAmount: z.coerce.number().positive('Monthly EMI Amount must be greater than 0').optional(),
  emiStartDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid EMI Start Date (YYYY-MM-DD) is required'),
  emiEndDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  autoDebitDay: z.coerce.number().int().min(1).max(31).default(5),
  bankAccountId: z.coerce.number().int().positive('Linked Company Bank Account is required'),
  status: z.enum(['active', 'closed', 'foreclosed']).default('active'),
  autoDebitEnabled: z.boolean().default(true),
  notes: z.string().trim().max(1000).optional().default(''),
  historicalPaidThroughInstallment: z.coerce.number().int().min(0).max(240).optional().default(0),
});

vehicleLoansRouter.post(
  '/vehicles/:vehicleId',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const vehicleId = Number(req.params.vehicleId);
      if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
        return res.status(400).json({ error: 'Invalid vehicle ID' });
      }
      const data = loanUpsertSchema.parse(req.body);
      const cid = req.companyId!;

      const [vehicle] = await db
        .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(and(eq(vehicles.id, vehicleId), eq(vehicles.companyId, cid)))
        .limit(1);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

      const [bankAcc] = await db
        .select({ id: accounts.id, accountName: accounts.accountName })
        .from(accounts)
        .where(and(eq(accounts.id, data.bankAccountId), eq(accounts.companyId, cid)))
        .limit(1);
      if (!bankAcc) {
        return res.status(400).json({ error: 'Selected Company Bank Account was not found in Chart of Accounts.' });
      }

      const monthlyEmi =
        data.monthlyEmiAmount && data.monthlyEmiAmount > 0
          ? round2(data.monthlyEmiAmount)
          : calculateStandardMonthlyEmi(data.totalLoanAmount, data.interestRate, data.tenureMonths);

      const emiEndDate =
        data.emiEndDate ||
        computeEndDateFromSchedule(data.emiStartDate, data.tenureMonths, data.autoDebitDay);

      const scheduleRows = buildAmortizedScheduleRows({
        totalLoanAmount: data.totalLoanAmount,
        interestRate: data.interestRate,
        tenureMonths: data.tenureMonths,
        monthlyEmiAmount: monthlyEmi,
        emiStartDate: data.emiStartDate,
        autoDebitDay: data.autoDebitDay,
        historicalPaidThroughInstallment: data.historicalPaidThroughInstallment,
      });

      const createdLoan = await db.transaction(async (tx) => {
        const [loan] = await tx
          .insert(vehicleLoans)
          .values({
            companyId: cid,
            vehicleId,
            financierName: data.financierName,
            loanAccountNumber: data.loanAccountNumber || '',
            totalLoanAmount: round2(data.totalLoanAmount).toFixed(2),
            interestRate: Number(data.interestRate).toFixed(3),
            tenureMonths: data.tenureMonths,
            monthlyEmiAmount: monthlyEmi.toFixed(2),
            emiStartDate: data.emiStartDate,
            emiEndDate,
            autoDebitDay: data.autoDebitDay,
            bankAccountId: data.bankAccountId,
            status: data.status,
            autoDebitEnabled: data.autoDebitEnabled,
            notes: data.notes || null,
            createdBy: req.dbUser?.id ?? null,
          })
          .returning();

        if (scheduleRows.length > 0) {
          await tx.insert(vehicleLoanEmis).values(
            scheduleRows.map((r) => ({
              companyId: cid,
              loanId: loan.id,
              vehicleId,
              installmentNumber: r.installmentNumber,
              dueDate: r.dueDate,
              emiAmount: r.emiAmount,
              principalComponent: r.principalComponent,
              interestComponent: r.interestComponent,
              status: r.status,
              postedDate: r.postedDate,
              remarks: r.remarks,
            }))
          );
        }

        return loan;
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'CREATE',
        entityType: 'vehicle_loan',
        entityId: createdLoan.id,
        summary: `Added vehicle loan (${data.financierName}, ₹${round2(data.totalLoanAmount).toFixed(2)}, ${data.tenureMonths} EMIs of ₹${monthlyEmi.toFixed(2)}) for ${vehicle.registrationNumber}`,
      });

      // Immediately run safe auto-debit catch-up if Active + Auto-Debit ON
      let autoDebitResult = { postedCount: 0, postedTotal: 0 };
      if (data.status === 'active' && data.autoDebitEnabled) {
        autoDebitResult = await runAutoDebitCatchupForCompany(cid, {
          userId: req.dbUser?.id ?? null,
          userEmail: req.dbUser?.email,
        });
      }

      res.status(201).json({
        loan: createdLoan,
        generatedInstallments: scheduleRows.length,
        autoDebitResult,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid loan data' });
      }
      console.error('[VehicleLoans API] POST /vehicles/:vehicleId failed:', error);
      res.status(500).json({ error: 'Failed to create vehicle loan' });
    }
  }
);

vehicleLoansRouter.put(
  '/loans/:loanId',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = Number(req.params.loanId);
      if (!Number.isInteger(loanId) || loanId <= 0) {
        return res.status(400).json({ error: 'Invalid loan ID' });
      }
      const data = loanUpsertSchema.parse(req.body);
      const cid = req.companyId!;

      const [existing] = await db
        .select()
        .from(vehicleLoans)
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Vehicle loan not found' });

      const [bankAcc] = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.id, data.bankAccountId), eq(accounts.companyId, cid)))
        .limit(1);
      if (!bankAcc) {
        return res.status(400).json({ error: 'Selected Company Bank Account not found.' });
      }

      const monthlyEmi =
        data.monthlyEmiAmount && data.monthlyEmiAmount > 0
          ? round2(data.monthlyEmiAmount)
          : calculateStandardMonthlyEmi(data.totalLoanAmount, data.interestRate, data.tenureMonths);

      const emiEndDate =
        data.emiEndDate ||
        computeEndDateFromSchedule(data.emiStartDate, data.tenureMonths, data.autoDebitDay);

      const desiredSchedule = buildAmortizedScheduleRows({
        totalLoanAmount: data.totalLoanAmount,
        interestRate: data.interestRate,
        tenureMonths: data.tenureMonths,
        monthlyEmiAmount: monthlyEmi,
        emiStartDate: data.emiStartDate,
        autoDebitDay: data.autoDebitDay,
        historicalPaidThroughInstallment: 0,
      });

      const updated = await db.transaction(async (tx) => {
        const [loanRow] = await tx
          .update(vehicleLoans)
          .set({
            financierName: data.financierName,
            loanAccountNumber: data.loanAccountNumber || '',
            totalLoanAmount: round2(data.totalLoanAmount).toFixed(2),
            interestRate: Number(data.interestRate).toFixed(3),
            tenureMonths: data.tenureMonths,
            monthlyEmiAmount: monthlyEmi.toFixed(2),
            emiStartDate: data.emiStartDate,
            emiEndDate,
            autoDebitDay: data.autoDebitDay,
            bankAccountId: data.bankAccountId,
            status: data.status,
            autoDebitEnabled: data.autoDebitEnabled,
            notes: data.notes || null,
            updatedAt: new Date(),
          })
          .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
          .returning();

        // Sync EMI schedule safely: NEVER overwrite or delete already posted/paid installments
        const existingEmis = await tx
          .select()
          .from(vehicleLoanEmis)
          .where(and(eq(vehicleLoanEmis.companyId, cid), eq(vehicleLoanEmis.loanId, loanId)))
          .orderBy(asc(vehicleLoanEmis.installmentNumber));

        const existingByInst = new Map(existingEmis.map((e) => [e.installmentNumber, e]));

        for (const desired of desiredSchedule) {
          const cur = existingByInst.get(desired.installmentNumber);
          if (!cur) {
            await tx.insert(vehicleLoanEmis).values({
              companyId: cid,
              loanId,
              vehicleId: existing.vehicleId,
              installmentNumber: desired.installmentNumber,
              dueDate: desired.dueDate,
              emiAmount: desired.emiAmount,
              principalComponent: desired.principalComponent,
              interestComponent: desired.interestComponent,
              status: desired.status,
              postedDate: null,
              remarks: null,
            });
          } else if (!isEmiSettledStatus(cur.status) && !cur.voucherId) {
            await tx
              .update(vehicleLoanEmis)
              .set({
                dueDate: desired.dueDate,
                emiAmount: desired.emiAmount,
                principalComponent: desired.principalComponent,
                interestComponent: desired.interestComponent,
                status: desired.status,
                updatedAt: new Date(),
              })
              .where(and(eq(vehicleLoanEmis.id, cur.id), eq(vehicleLoanEmis.companyId, cid)));
          }
        }

        // Remove unposted surplus rows if tenure was shortened
        for (const cur of existingEmis) {
          if (
            cur.installmentNumber > data.tenureMonths &&
            !isEmiSettledStatus(cur.status) &&
            !cur.voucherId
          ) {
            await tx
              .delete(vehicleLoanEmis)
              .where(and(eq(vehicleLoanEmis.id, cur.id), eq(vehicleLoanEmis.companyId, cid)));
          }
        }

        return loanRow;
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'vehicle_loan',
        entityId: loanId,
        summary: `Updated vehicle loan #${loanId} (${data.financierName}, status: ${data.status}, auto-debit: ${data.autoDebitEnabled ? 'ON' : 'OFF'})`,
      });

      let autoDebitResult = { postedCount: 0, postedTotal: 0 };
      if (data.status === 'active' && data.autoDebitEnabled) {
        autoDebitResult = await runAutoDebitCatchupForCompany(cid, {
          userId: req.dbUser?.id ?? null,
          userEmail: req.dbUser?.email,
        });
      }

      res.json({ loan: updated, autoDebitResult });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid loan payload' });
      }
      console.error('[VehicleLoans API] PUT /loans/:loanId failed:', error);
      res.status(500).json({ error: 'Failed to update vehicle loan' });
    }
  }
);

// Quick toggle for Pause/Resume Auto-Debit or Close/Foreclose/Reopen Loan
const patchLoanControlSchema = z.object({
  autoDebitEnabled: z.boolean().optional(),
  status: z.enum(['active', 'closed', 'foreclosed']).optional(),
});

vehicleLoansRouter.patch(
  '/loans/:loanId/control',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = Number(req.params.loanId);
      if (!Number.isInteger(loanId) || loanId <= 0) {
        return res.status(400).json({ error: 'Invalid loan ID' });
      }
      const data = patchLoanControlSchema.parse(req.body);
      const cid = req.companyId!;

      const [existing] = await db
        .select()
        .from(vehicleLoans)
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Vehicle loan not found' });

      const nextStatus = data.status ?? existing.status;
      const nextAutoDebit =
        nextStatus !== 'active'
          ? false
          : data.autoDebitEnabled !== undefined
          ? data.autoDebitEnabled
          : existing.autoDebitEnabled;

      const [updated] = await db
        .update(vehicleLoans)
        .set({
          status: nextStatus,
          autoDebitEnabled: nextAutoDebit,
          updatedAt: new Date(),
        })
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
        .returning();

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'vehicle_loan',
        entityId: loanId,
        summary: `Updated loan #${loanId} controls: status=${nextStatus}, autoDebit=${nextAutoDebit ? 'ON' : 'OFF'}`,
      });

      let autoDebitResult = { postedCount: 0, postedTotal: 0 };
      if (nextStatus === 'active' && nextAutoDebit) {
        autoDebitResult = await runAutoDebitCatchupForCompany(cid, {
          userId: req.dbUser?.id ?? null,
          userEmail: req.dbUser?.email,
        });
      }

      res.json({ loan: updated, autoDebitResult });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid request' });
      }
      console.error('[VehicleLoans API] PATCH /loans/:loanId/control failed:', error);
      res.status(500).json({ error: 'Failed to update loan controls' });
    }
  }
);

vehicleLoansRouter.delete(
  '/loans/:loanId',
  requirePermission('masters.delete'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = Number(req.params.loanId);
      if (!Number.isInteger(loanId) || loanId <= 0) {
        return res.status(400).json({ error: 'Invalid loan ID' });
      }
      const cid = req.companyId!;

      const [existing] = await db
        .select()
        .from(vehicleLoans)
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Vehicle loan not found' });

      const postedEmis = await db
        .select({ id: vehicleLoanEmis.id })
        .from(vehicleLoanEmis)
        .where(
          and(
            eq(vehicleLoanEmis.companyId, cid),
            eq(vehicleLoanEmis.loanId, loanId),
            inArray(vehicleLoanEmis.status, ['auto_posted', 'manually_paid'])
          )
        )
        .limit(1);

      if (postedEmis.length > 0) {
        return res.status(400).json({
          error:
            'This loan has posted accounting EMI vouchers. Reverse those EMIs first or mark the loan as Closed/Foreclosed.',
        });
      }

      await db
        .delete(vehicleLoans)
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)));

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'vehicle_loan',
        entityId: loanId,
        summary: `Deleted vehicle loan #${loanId} (${existing.financierName})`,
      });

      res.json({ deletedId: loanId });
    } catch (error) {
      console.error('[VehicleLoans API] DELETE /loans/:loanId failed:', error);
      res.status(500).json({ error: 'Failed to delete vehicle loan' });
    }
  }
);

// ==================== 3. HISTORICAL MARKING, MANUAL POST, REVERSE & SYNC ====================

const markHistoricalSchema = z.object({
  emiId: z.coerce.number().int().positive().optional(),
  upToInstallment: z.coerce.number().int().min(1).max(240).optional(),
  markAsPaid: z.boolean().default(true),
});

vehicleLoansRouter.post(
  '/loans/:loanId/mark-historical',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = Number(req.params.loanId);
      if (!Number.isInteger(loanId) || loanId <= 0) {
        return res.status(400).json({ error: 'Invalid loan ID' });
      }
      const data = markHistoricalSchema.parse(req.body);
      const cid = req.companyId!;

      const [loan] = await db
        .select()
        .from(vehicleLoans)
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
        .limit(1);
      if (!loan) return res.status(404).json({ error: 'Vehicle loan not found' });

      const todayIso = getLocalTodayIso();
      const emis = await db
        .select()
        .from(vehicleLoanEmis)
        .where(and(eq(vehicleLoanEmis.companyId, cid), eq(vehicleLoanEmis.loanId, loanId)))
        .orderBy(asc(vehicleLoanEmis.installmentNumber));

      let updatedCount = 0;

      await db.transaction(async (tx) => {
        for (const emi of emis) {
          const matches = data.emiId
            ? emi.id === data.emiId
            : data.upToInstallment !== undefined
            ? emi.installmentNumber <= data.upToInstallment
            : false;
          if (!matches) continue;

          // Never touch installments that already have live accounting vouchers
          if (emi.voucherId || emi.status === 'auto_posted' || emi.status === 'manually_paid') {
            continue;
          }

          if (data.markAsPaid) {
            await tx
              .update(vehicleLoanEmis)
              .set({
                status: 'historical_paid',
                postedDate: emi.dueDate,
                remarks: 'Already Paid (Historical — no bank debit)',
                updatedAt: new Date(),
              })
              .where(and(eq(vehicleLoanEmis.id, emi.id), eq(vehicleLoanEmis.companyId, cid)));
            updatedCount += 1;
          } else if (emi.status === 'historical_paid') {
            const liveStatus = resolveLiveEmiStatus('upcoming', emi.dueDate, todayIso);
            await tx
              .update(vehicleLoanEmis)
              .set({
                status: liveStatus,
                postedDate: null,
                remarks: null,
                updatedAt: new Date(),
              })
              .where(and(eq(vehicleLoanEmis.id, emi.id), eq(vehicleLoanEmis.companyId, cid)));
            updatedCount += 1;
          }
        }
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'vehicle_loan_emi',
        entityId: loanId,
        summary: `${data.markAsPaid ? 'Marked' : 'Unmarked'} ${updatedCount} EMI installment(s) as Already Paid (Historical) on Loan #${loanId}`,
      });

      res.json({ updatedCount });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid request' });
      }
      console.error('[VehicleLoans API] POST /loans/:loanId/mark-historical failed:', error);
      res.status(500).json({ error: 'Failed to update historical EMI status' });
    }
  }
);

vehicleLoansRouter.post(
  '/emis/:emiId/post',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      if (!perms.includes('finance.write') && !perms.includes('masters.write')) {
        return res.status(403).json({ error: 'Permission denied to post EMI voucher.' });
      }
      const emiId = Number(req.params.emiId);
      if (!Number.isInteger(emiId) || emiId <= 0) {
        return res.status(400).json({ error: 'Invalid EMI ID' });
      }

      const result = await postSingleEmiInstallment({
        companyId: req.companyId!,
        emiId,
        mode: 'manual',
        actor: {
          userId: req.dbUser?.id ?? null,
          userEmail: req.dbUser?.email,
        },
      });

      if (!result.posted) {
        const statusCode = result.alreadyPosted ? 409 : 400;
        return res.status(statusCode).json({
          error: result.skippedReason || 'EMI installment could not be posted',
          alreadyPosted: Boolean(result.alreadyPosted),
          voucherNumber: result.voucherNumber,
        });
      }

      res.json(result);
    } catch (error: any) {
      console.error('[VehicleLoans API] POST /emis/:emiId/post failed:', error);
      res.status(500).json({ error: error?.message || 'Failed to post EMI installment' });
    }
  }
);

vehicleLoansRouter.post(
  '/emis/:emiId/reverse',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      if (!perms.includes('finance.write') && !perms.includes('masters.write')) {
        return res.status(403).json({ error: 'Permission denied to reverse EMI voucher.' });
      }
      const emiId = Number(req.params.emiId);
      if (!Number.isInteger(emiId) || emiId <= 0) {
        return res.status(400).json({ error: 'Invalid EMI ID' });
      }

      const result = await reversePostedEmiInstallment({
        companyId: req.companyId!,
        emiId,
        actor: {
          userId: req.dbUser?.id ?? null,
          userEmail: req.dbUser?.email,
        },
      });

      res.json(result);
    } catch (error: any) {
      console.error('[VehicleLoans API] POST /emis/:emiId/reverse failed:', error);
      res.status(400).json({ error: error?.message || 'Failed to reverse EMI installment' });
    }
  }
);

vehicleLoansRouter.post(
  '/sync-auto-debit',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      if (
        !perms.includes('finance.write') &&
        !perms.includes('masters.write') &&
        !perms.includes('dashboard.view')
      ) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      const result = await runAutoDebitCatchupForCompany(req.companyId!, {
        userId: req.dbUser?.id ?? null,
        userEmail: req.dbUser?.email,
      });

      res.json(result);
    } catch (error) {
      console.error('[VehicleLoans API] POST /sync-auto-debit failed:', error);
      res.status(500).json({ error: 'Failed to run Auto-Debit EMI check' });
    }
  }
);

// ==================== 4. SANCTION LETTER PDF UPLOAD / PREVIEW / DELETE ====================

const sanctionUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().min(3).max(80),
  dataBase64: z.string().min(8),
});

vehicleLoansRouter.post(
  '/loans/:loanId/sanction-letter',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = Number(req.params.loanId);
      if (!Number.isInteger(loanId) || loanId <= 0) {
        return res.status(400).json({ error: 'Invalid loan ID' });
      }
      const data = sanctionUploadSchema.parse(req.body);
      const cid = req.companyId!;

      const [loan] = await db
        .select()
        .from(vehicleLoans)
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
        .limit(1);
      if (!loan) return res.status(404).json({ error: 'Vehicle loan not found' });

      const mime = normalizeMime(data.mimeType);
      if (!ALLOWED_UPLOAD_MIMES.has(mime)) {
        return res.status(400).json({ error: 'Only PDF, PNG, JPG, and WebP files are allowed.' });
      }

      const cleanBase64 = data.dataBase64.includes(',')
        ? data.dataBase64.split(',')[1]
        : data.dataBase64;
      const decoded = Buffer.from(cleanBase64, 'base64');
      if (decoded.length === 0 || decoded.length > MAX_UPLOAD_BYTES) {
        return res.status(400).json({ error: 'File must be between 1 byte and 8 MB.' });
      }
      if (!validateMagicBytes(decoded, mime)) {
        return res.status(400).json({ error: 'Uploaded file content does not match its declared file type.' });
      }

      const safeFileName = sanitizeFilename(data.fileName);

      const savedDoc = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(documents)
          .values({
            companyId: cid,
            entityType: 'VEHICLE_LOAN',
            entityId: String(loanId),
            docCategory: 'Loan Sanction Letter',
            fileName: safeFileName,
            mimeType: mime,
            sizeBytes: decoded.length,
            dataBase64: cleanBase64,
            uploadedBy: req.dbUser?.id ?? null,
          })
          .returning();

        const oldDocId = loan.sanctionLetterDocId;
        await tx
          .update(vehicleLoans)
          .set({ sanctionLetterDocId: created.id, updatedAt: new Date() })
          .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)));

        if (oldDocId && oldDocId !== created.id) {
          await tx
            .delete(documents)
            .where(
              and(
                eq(documents.id, oldDocId),
                eq(documents.companyId, cid),
                eq(documents.entityType, 'VEHICLE_LOAN')
              )
            );
        }

        return created;
      });

      res.status(201).json({
        id: savedDoc.id,
        fileName: savedDoc.fileName,
        mimeType: savedDoc.mimeType,
        sizeBytes: savedDoc.sizeBytes,
        createdAt: savedDoc.createdAt.toISOString(),
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid file payload' });
      }
      console.error('[VehicleLoans API] POST sanction-letter failed:', error);
      res.status(500).json({ error: 'Failed to upload sanction letter' });
    }
  }
);

vehicleLoansRouter.get(
  '/files/:docId',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      if (!perms.includes('masters.view') && !perms.includes('dashboard.view') && !perms.includes('finance.view')) {
        return res.status(403).json({ error: 'Permission denied' });
      }
      const docId = Number(req.params.docId);
      if (!Number.isInteger(docId) || docId <= 0) {
        return res.status(400).json({ error: 'Invalid file ID' });
      }

      const [doc] = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, docId),
            eq(documents.companyId, req.companyId!),
            eq(documents.entityType, 'VEHICLE_LOAN')
          )
        )
        .limit(1);
      if (!doc) return res.status(404).json({ error: 'Sanction letter file not found' });

      res.json({
        id: doc.id,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        docCategory: doc.docCategory,
        dataBase64: doc.dataBase64,
        createdAt: doc.createdAt.toISOString(),
      });
    } catch (error) {
      console.error('[VehicleLoans API] GET /files/:docId failed:', error);
      res.status(500).json({ error: 'Failed to load sanction letter file' });
    }
  }
);

vehicleLoansRouter.delete(
  '/loans/:loanId/sanction-letter',
  requirePermission('masters.write'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = Number(req.params.loanId);
      if (!Number.isInteger(loanId) || loanId <= 0) {
        return res.status(400).json({ error: 'Invalid loan ID' });
      }
      const cid = req.companyId!;

      const [loan] = await db
        .select()
        .from(vehicleLoans)
        .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)))
        .limit(1);
      if (!loan) return res.status(404).json({ error: 'Vehicle loan not found' });

      if (loan.sanctionLetterDocId) {
        await db.transaction(async (tx) => {
          await tx
            .update(vehicleLoans)
            .set({ sanctionLetterDocId: null, updatedAt: new Date() })
            .where(and(eq(vehicleLoans.id, loanId), eq(vehicleLoans.companyId, cid)));
          await tx
            .delete(documents)
            .where(
              and(
                eq(documents.id, loan.sanctionLetterDocId!),
                eq(documents.companyId, cid),
                eq(documents.entityType, 'VEHICLE_LOAN')
              )
            );
        });
      }

      res.json({ ok: true });
    } catch (error) {
      console.error('[VehicleLoans API] DELETE sanction-letter failed:', error);
      res.status(500).json({ error: 'Failed to delete sanction letter' });
    }
  }
);

// ==================== 5. OWNER DASHBOARD — UPCOMING & DUE VEHICLE EMIS ====================

vehicleLoansRouter.get(
  '/dashboard-summary',
  async (req: AuthRequest, res) => {
    try {
      const perms = req.permissions || [];
      if (!perms.includes('dashboard.view') && !perms.includes('masters.view') && !perms.includes('finance.view')) {
        return res.status(403).json({ error: 'Permission denied' });
      }
      const cid = req.companyId!;

      // Always run safe catch-up check so Owner Dashboard immediately reflects due auto-debit EMIs
      const catchup = await runAutoDebitCatchupForCompany(cid, {
        userId: req.dbUser?.id ?? null,
        userEmail: req.dbUser?.email,
      });

      const todayIso = getLocalTodayIso();
      const thisMonthPrefix = todayIso.slice(0, 7); // YYYY-MM
      const monthLabel = new Date(
        Number(todayIso.slice(0, 4)),
        Number(todayIso.slice(5, 7)) - 1,
        1
      ).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

      const [bankAccounts, companyVehicles, allLoans, allEmis] = await Promise.all([
        getCompanyBankAccountOptions(cid),
        db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(eq(vehicles.companyId, cid)),
        db.select().from(vehicleLoans).where(eq(vehicleLoans.companyId, cid)),
        db
          .select()
          .from(vehicleLoanEmis)
          .where(eq(vehicleLoanEmis.companyId, cid))
          .orderBy(asc(vehicleLoanEmis.dueDate), asc(vehicleLoanEmis.installmentNumber)),
      ]);

      const bankMap = new Map(bankAccounts.map((b) => [b.id, b]));
      const vehicleMap = new Map(companyVehicles.map((v) => [v.id, v.registrationNumber]));
      const loanMap = new Map(allLoans.map((l) => [l.id, l]));

      let thisMonthScheduledTotal = 0;
      let thisMonthScheduledCount = 0;
      let thisMonthPaidTotal = 0;
      let thisMonthPaidCount = 0;
      let thisMonthRemainingTotal = 0;
      let thisMonthRemainingCount = 0;
      let overdueCount = 0;
      let overdueTotal = 0;

      const upcoming7Days: DashboardUpcomingEmiItem[] = [];
      const bankNeedsMap = new Map<
        number,
        {
          bankAccountId: number;
          bankAccountName: string;
          dueNext7DaysAmount: number;
          dueNext7DaysCount: number;
          currentBalance: number;
        }
      >();

      for (const emi of allEmis) {
        const loan = loanMap.get(emi.loanId);
        if (!loan) continue;
        const liveStatus = resolveLiveEmiStatus(emi.status, emi.dueDate, todayIso);
        const settled = isEmiSettledStatus(liveStatus);
        const amount = Number(emi.emiAmount || 0);

        // Include in "This Month" totals if loan is active OR if the EMI was already posted/paid this month
        if (emi.dueDate.startsWith(thisMonthPrefix) && (loan.status === 'active' || settled)) {
          thisMonthScheduledTotal = round2(thisMonthScheduledTotal + amount);
          thisMonthScheduledCount += 1;
          if (settled) {
            thisMonthPaidTotal = round2(thisMonthPaidTotal + amount);
            thisMonthPaidCount += 1;
          } else {
            thisMonthRemainingTotal = round2(thisMonthRemainingTotal + amount);
            thisMonthRemainingCount += 1;
          }
        }

        if (loan.status !== 'active' || settled) continue;

        const daysUntilDue = daysBetweenIso(todayIso, emi.dueDate);
        if (daysUntilDue < 0) {
          overdueCount += 1;
          overdueTotal = round2(overdueTotal + amount);
        }

        // Include Overdue + Due Today + Next 7 Days so owner never misses a bank funding need
        if (daysUntilDue <= 7) {
          const bank = bankMap.get(loan.bankAccountId);
          const bankName = bank?.accountName || 'Linked Bank Account';
          upcoming7Days.push({
            emiId: emi.id,
            loanId: loan.id,
            vehicleId: loan.vehicleId,
            registrationNumber: vehicleMap.get(loan.vehicleId) || `Vehicle #${loan.vehicleId}`,
            financierName: loan.financierName,
            loanAccountNumber: loan.loanAccountNumber || '',
            installmentNumber: emi.installmentNumber,
            tenureMonths: loan.tenureMonths,
            dueDate: emi.dueDate,
            daysUntilDue,
            emiAmount: amount,
            bankAccountId: loan.bankAccountId,
            bankAccountName: bankName,
            autoDebitEnabled: Boolean(loan.autoDebitEnabled),
            status: liveStatus,
          });

          const prev = bankNeedsMap.get(loan.bankAccountId) || {
            bankAccountId: loan.bankAccountId,
            bankAccountName: bankName,
            dueNext7DaysAmount: 0,
            dueNext7DaysCount: 0,
            currentBalance: bank?.closingBalance ?? 0,
          };
          prev.dueNext7DaysAmount = round2(prev.dueNext7DaysAmount + amount);
          prev.dueNext7DaysCount += 1;
          bankNeedsMap.set(loan.bankAccountId, prev);
        }
      }

      const activeLoans = allLoans.filter((l) => l.status === 'active');
      const payload: DashboardEmiSummaryResponse = {
        monthLabel,
        thisMonthScheduledTotal,
        thisMonthScheduledCount,
        thisMonthPaidTotal,
        thisMonthPaidCount,
        thisMonthRemainingTotal,
        thisMonthRemainingCount,
        overdueCount,
        overdueTotal,
        activeLoansCount: activeLoans.length,
        autoDebitEnabledCount: activeLoans.filter((l) => l.autoDebitEnabled).length,
        upcoming7Days,
        bankBalanceNeeds: Array.from(bankNeedsMap.values()).sort(
          (a, b) => b.dueNext7DaysAmount - a.dueNext7DaysAmount
        ),
        autoPostedThisCheck: catchup.postedCount,
      };

      res.json(payload);
    } catch (error) {
      console.error('[VehicleLoans API] GET /dashboard-summary failed:', error);
      res.status(500).json({ error: 'Failed to load Vehicle EMI dashboard summary' });
    }
  }
);
