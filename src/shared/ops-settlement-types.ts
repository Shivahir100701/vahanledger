// Shared types and helpers for:
// 1. Trip-Wise Settlement & Profitability
// 2. Driver Salary, Bhatta & Advance Settlement
// 3. e-Way Bill Validity Tracking & Alerts

export type EwayBillValidityStatus =
  | 'none'
  | 'completed'
  | 'valid'
  | 'expiring_soon'
  | 'expired';

export interface EwayBillValidityResult {
  status: EwayBillValidityStatus;
  hoursRemaining: number | null;
  label: string;
  shortLabel: string;
}

/**
 * Classifies e-Way Bill validity for an LR.
 * Active/in-transit alerts only apply while unloadingStatus !== 'completed'.
 * - > 24h remaining  -> 'valid' (Green)
 * - 0..24h remaining -> 'expiring_soon' (Amber)
 * - < 0h remaining   -> 'expired' (Red)
 */
export function classifyEwayBillStatus(
  ewayBillValidUntil: string | null | undefined,
  unloadingStatus: string | null | undefined,
  now: Date = new Date()
): EwayBillValidityResult {
  if (!ewayBillValidUntil || !String(ewayBillValidUntil).trim()) {
    return { status: 'none', hoursRemaining: null, label: '', shortLabel: '' };
  }

  if (unloadingStatus === 'completed') {
    return {
      status: 'completed',
      hoursRemaining: null,
      label: 'Delivered (Closed)',
      shortLabel: 'EWB Closed',
    };
  }

  const raw = String(ewayBillValidUntil).trim();
  // Support both YYYY-MM-DD and YYYY-MM-DDTHH:mm(:ss)
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:00` : raw;
  const expiryDt = new Date(normalized);
  if (Number.isNaN(expiryDt.getTime())) {
    return { status: 'none', hoursRemaining: null, label: '', shortLabel: '' };
  }

  const diffMs = expiryDt.getTime() - now.getTime();
  const hoursRemaining = Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10;

  if (diffMs < 0) {
    const overdueHrs = Math.abs(hoursRemaining);
    const overdueText =
      overdueHrs >= 24
        ? `${Math.floor(overdueHrs / 24)}d ${Math.round(overdueHrs % 24)}h ago`
        : `${Math.max(1, Math.round(overdueHrs))}h ago`;
    return {
      status: 'expired',
      hoursRemaining,
      label: `e-Way Bill Expired (${overdueText})`,
      shortLabel: `EWB Expired`,
    };
  }

  if (hoursRemaining <= 24) {
    const hrsLeft = Math.max(0.5, Math.round(hoursRemaining * 10) / 10);
    const leftText = hrsLeft < 1 ? '<1h left' : `${Math.round(hrsLeft)}h left`;
    return {
      status: 'expiring_soon',
      hoursRemaining,
      label: `e-Way Bill Expiring (${leftText})`,
      shortLabel: `EWB ${leftText}`,
    };
  }

  const daysLeft = Math.floor(hoursRemaining / 24);
  const remHrs = Math.round(hoursRemaining % 24);
  const validText = daysLeft > 0 ? `${daysLeft}d ${remHrs}h left` : `${Math.round(hoursRemaining)}h left`;
  return {
    status: 'valid',
    hoursRemaining,
    label: `e-Way Bill Valid (${validText})`,
    shortLabel: `EWB Valid`,
  };
}

export function formatEwayDateTime(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? `${raw.trim()}T23:59:00` : raw.trim();
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

// ============================================================================
// FEATURE 1: TRIP-WISE SETTLEMENT & PROFITABILITY TYPES
// ============================================================================

export interface TripSettlementSummaryRow {
  lrId: number;
  lrNumber: string;
  lrDate: string;
  vehicleId: number;
  vehicleNumber: string;
  driverId: number;
  driverName: string;
  customerId: number;
  customerName: string;
  loadingStation: string;
  destinationStation: string;
  productName: string;
  netWeight: number;
  unloadingNetWeight: number | null;
  unloadingStatus: string;
  unloadingDate: string | null;
  totalFreight: number;
  linkedDieselCount: number;
  linkedDieselCost: number;
  linkedDieselLitres: number;
  linkedExpenseCount: number;
  linkedExpenseCost: number;
  tripDriverBhatta: number;
  tripShortageDeduction: number;
  totalTripCost: number;
  netTripProfit: number;
  profitMarginPct: number;
  tripSettlementStatus: 'pending' | 'settled';
  tripSettledDate: string | null;
  tripSettlementNotes: string | null;
  ewayBillNumber: string | null;
  ewayBillValidUntil: string | null;
}

export interface TripSettlementKpis {
  totalTrips: number;
  pendingCount: number;
  settledCount: number;
  totalFreight: number;
  totalDieselCost: number;
  totalExpenseCost: number;
  totalDriverBhatta: number;
  totalShortageDeduction: number;
  totalTripCost: number;
  totalNetProfit: number;
  avgProfitMarginPct: number;
}

export interface TripLinkedDieselItem {
  id: number;
  entryDate: string;
  vehicleId: number;
  vehicleNumber: string;
  lrId: number | null;
  lrNumber: string | null;
  pumpName: string;
  invoiceNumber: string | null;
  quantityLitres: number;
  ratePerLitre: number;
  totalAmount: number;
  paymentMode: string;
  remarks: string | null;
  isLinkedToThisLr: boolean;
}

export interface TripLinkedExpenseItem {
  id: number;
  expenseDate: string;
  vehicleId: number;
  vehicleNumber: string;
  lrId: number | null;
  lrNumber: string | null;
  category: string;
  accountName: string;
  paymentMode: string;
  referenceNumber: string | null;
  amount: number;
  remarks: string | null;
  isLinkedToThisLr: boolean;
}

export interface TripSettlementDetailResponse {
  summary: TripSettlementSummaryRow;
  suggestedShortageDeduction: number;
  shortageTransporterAmount: number;
  shortageDriverAmount: number;
  shortagePartyAmount: number;
  linkedDiesel: TripLinkedDieselItem[];
  availableDiesel: TripLinkedDieselItem[];
  linkedExpenses: TripLinkedExpenseItem[];
  availableExpenses: TripLinkedExpenseItem[];
}

// ============================================================================
// FEATURE 2: DRIVER SALARY, BHATTA & ADVANCE SETTLEMENT TYPES
// ============================================================================

export type DriverPaymentMode = 'Unpaid' | 'Cash' | 'Bank' | 'UPI' | 'NEFT' | 'Cheque';

export interface DriverAdvanceRow {
  id: number;
  companyId: number;
  driverId: number;
  driverName?: string;
  lrId: number | null;
  lrNumber?: string | null;
  entryDate: string;
  entryType: 'advance' | 'deduction';
  amount: string;
  paymentMode: string;
  referenceNumber: string | null;
  remarks: string | null;
  settlementId: number | null;
  status: 'open' | 'settled';
  createdAt?: string;
}

export interface DriverSettlementTripItem {
  lrId: number;
  lrNumber: string;
  lrDate: string;
  unloadingDate: string | null;
  unloadingStatus: string;
  vehicleId: number;
  vehicleNumber: string;
  loadingStation: string;
  destinationStation: string;
  productName: string;
  distanceKm: number;
  tripSalary: number;
  tripBhatta: number;
  included: boolean;
}

export interface DriverSettlementAdvanceItem {
  advanceId: number;
  entryDate: string;
  entryType: 'advance' | 'deduction';
  amount: number;
  paymentMode: string;
  referenceNumber: string | null;
  remarks: string | null;
  included: boolean;
}

export interface DriverSettlementPreviewResponse {
  driver: {
    id: number;
    fullName: string;
    fatherName: string;
    mobile: string;
    salaryType: string;
    salaryRate: number;
    advanceBalance: number;
    openingBalance: number;
  };
  fromDate: string;
  uptoDate: string;
  periodDays: number;
  trips: DriverSettlementTripItem[];
  vehicleLines: Array<{
    vehicleId: number;
    vehicleNumber: string;
    fromDate: string;
    uptoDate: string;
    days: number;
    dailyRate: number;
    amount: number;
    remarks: string;
  }>;
  openAdvances: DriverSettlementAdvanceItem[];
  totals: {
    totalTrips: number;
    totalKm: number;
    totalPayableDays: number;
    baseSalaryAmount: number;
    totalTripBhatta: number;
    grossPayable: number;
    totalAdvancesDeducted: number;
    totalOtherDeductions: number;
    netPayable: number;
  };
}

// ============================================================================
// FEATURE 3: DASHBOARD E-WAY BILL ALERTS TYPES
// ============================================================================

export interface DashboardEwayBillAlert {
  lrId: number;
  lrNumber: string;
  lrDate: string;
  vehicleNumber: string;
  driverName: string;
  loadingStation: string;
  destinationStation: string;
  ewayBillNumber: string | null;
  ewayBillDate: string | null;
  ewayBillValidUntil: string;
  status: 'expired' | 'expiring_soon';
  hoursRemaining: number;
  label: string;
}

export interface DashboardEwayBillAlertsSummary {
  expiredCount: number;
  expiring24hCount: number;
  totalAlertCount: number;
  alerts: DashboardEwayBillAlert[];
}
