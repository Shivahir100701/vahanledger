export type VehicleLoanStatus = 'active' | 'closed' | 'foreclosed';

export type VehicleEmiStoredStatus =
  | 'upcoming'
  | 'due_today'
  | 'overdue'
  | 'auto_posted'
  | 'manually_paid'
  | 'historical_paid';

export interface VehicleLoanAttachmentMeta {
  id: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface VehicleLoanBankAccountOption {
  id: number;
  code: string;
  accountName: string;
  subType: string;
  closingBalance: number;
}

export interface VehicleLoanEmiItem {
  id: number;
  loanId: number;
  vehicleId: number;
  installmentNumber: number;
  tenureMonths: number;
  dueDate: string;
  emiAmount: number;
  principalComponent: number;
  interestComponent: number;
  status: VehicleEmiStoredStatus;
  postedDate: string | null;
  voucherId: number | null;
  voucherNumber: string | null;
  vehicleExpenseId: number | null;
  autoDebitSuppressed: boolean;
  remarks: string | null;
}

export interface VehicleLoanItem {
  id: number;
  vehicleId: number;
  financierName: string;
  loanAccountNumber: string;
  totalLoanAmount: number;
  interestRate: number;
  tenureMonths: number;
  monthlyEmiAmount: number;
  emiStartDate: string;
  emiEndDate: string;
  autoDebitDay: number;
  bankAccountId: number;
  bankAccountCode: string;
  bankAccountName: string;
  status: VehicleLoanStatus;
  autoDebitEnabled: boolean;
  notes: string;
  sanctionLetterDocId: number | null;
  sanctionLetter: VehicleLoanAttachmentMeta | null;
  // Computed live metrics per loan
  emisPaidCount: number;
  emisPaidAmount: number;
  remainingBalance: number;
  remainingPrincipal: number;
  nextEmiDueDate: string | null;
  nextEmiAmount: number;
  overdueCount: number;
  emis: VehicleLoanEmiItem[];
}

export interface VehicleLoansWorkspaceResponse {
  vehicle: {
    id: number;
    registrationNumber: string;
    vehicleType: string;
    ownerName: string;
  };
  summary: {
    totalLoanAmount: number;
    totalEmisPaidCount: number;
    totalEmisCount: number;
    totalEmisPaidAmount: number;
    remainingPrincipal: number;
    remainingPayable: number;
    nextEmiDueDate: string | null;
    nextEmiAmount: number;
    activeLoansCount: number;
    monthlyEmiCommitment: number;
  };
  bankAccounts: VehicleLoanBankAccountOption[];
  loans: VehicleLoanItem[];
  lastAutoDebitRun?: {
    postedCount: number;
    postedTotal: number;
  };
}

export interface DashboardUpcomingEmiItem {
  emiId: number;
  loanId: number;
  vehicleId: number;
  registrationNumber: string;
  financierName: string;
  loanAccountNumber: string;
  installmentNumber: number;
  tenureMonths: number;
  dueDate: string;
  daysUntilDue: number;
  emiAmount: number;
  bankAccountId: number;
  bankAccountName: string;
  autoDebitEnabled: boolean;
  status: VehicleEmiStoredStatus;
}

export interface DashboardEmiSummaryResponse {
  monthLabel: string;
  thisMonthScheduledTotal: number;
  thisMonthScheduledCount: number;
  thisMonthPaidTotal: number;
  thisMonthPaidCount: number;
  thisMonthRemainingTotal: number;
  thisMonthRemainingCount: number;
  overdueCount: number;
  overdueTotal: number;
  activeLoansCount: number;
  autoDebitEnabledCount: number;
  upcoming7Days: DashboardUpcomingEmiItem[];
  bankBalanceNeeds: Array<{
    bankAccountId: number;
    bankAccountName: string;
    dueNext7DaysAmount: number;
    dueNext7DaysCount: number;
    currentBalance: number;
  }>;
  autoPostedThisCheck: number;
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Standard reducing-balance EMI formula.
 * Falls back cleanly to principal / tenure when interestRate is 0.
 */
export function calculateStandardMonthlyEmi(
  principal: number,
  annualInterestRatePct: number,
  tenureMonths: number
): number {
  const P = Number(principal) || 0;
  const N = Math.max(1, Math.floor(Number(tenureMonths) || 1));
  const annualR = Math.max(0, Number(annualInterestRatePct) || 0);
  if (P <= 0) return 0;
  if (annualR === 0) return round2(P / N);
  const r = annualR / 12 / 100;
  const pow = Math.pow(1 + r, N);
  return round2((P * r * pow) / (pow - 1));
}

/**
 * Computes YYYY-MM-DD for a specific month offset from startDate,
 * clamping autoDebitDay cleanly (e.g., 31 -> Feb 28/29, Apr 30).
 */
export function computeInstallmentDueDate(
  startDateIso: string,
  monthOffset: number,
  autoDebitDay: number
): string {
  const m = (startDateIso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const baseYear = m ? Number(m[1]) : new Date().getFullYear();
  const baseMonth = m ? Number(m[2]) - 1 : new Date().getMonth(); // 0-indexed
  const baseDay = m ? Number(m[3]) : new Date().getDate();

  const totalMonths = baseYear * 12 + baseMonth + monthOffset;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths % 12; // 0..11
  const lastDayOfTargetMonth = new Date(targetYear, targetMonth + 1, 0).getDate();

  const desiredDay =
    monthOffset === 0
      ? Math.min(Math.max(1, autoDebitDay || baseDay), lastDayOfTargetMonth)
      : Math.min(Math.max(1, autoDebitDay || baseDay), lastDayOfTargetMonth);

  const yyyy = String(targetYear).padStart(4, '0');
  const mm = String(targetMonth + 1).padStart(2, '0');
  const dd = String(desiredDay).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function computeEndDateFromSchedule(
  startDateIso: string,
  tenureMonths: number,
  autoDebitDay: number
): string {
  const n = Math.max(1, Math.floor(Number(tenureMonths) || 1));
  return computeInstallmentDueDate(startDateIso, n - 1, autoDebitDay);
}

/**
 * Returns local calendar YYYY-MM-DD (IST-friendly / server local date).
 */
export function getLocalTodayIso(referenceDate: Date = new Date()): string {
  const yyyy = referenceDate.getFullYear();
  const mm = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const dd = String(referenceDate.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function resolveLiveEmiStatus(
  storedStatus: string,
  dueDate: string,
  todayIso: string = getLocalTodayIso()
): VehicleEmiStoredStatus {
  if (
    storedStatus === 'auto_posted' ||
    storedStatus === 'manually_paid' ||
    storedStatus === 'historical_paid'
  ) {
    return storedStatus;
  }
  if (!dueDate) return 'upcoming';
  if (dueDate < todayIso) return 'overdue';
  if (dueDate === todayIso) return 'due_today';
  return 'upcoming';
}

export function isEmiSettledStatus(status: string): boolean {
  return (
    status === 'auto_posted' ||
    status === 'manually_paid' ||
    status === 'historical_paid'
  );
}
