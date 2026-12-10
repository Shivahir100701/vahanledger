// Shared types, helpers, Indian Rupees words formatter & Shortage Tolerance engine
// for the 4 ERP modules: Saved Freight Bills, Shortage Tolerance Master,
// Driver Salary Rates & Settlements, and Vehicle Owner Statements Register.

export type FreightBillType =
  | 'trip_tax_invoice'
  | 'trip_bill_of_supply'
  | 'detention_bill'
  | 'fix_monthly_hire';

export type FreightBillPrintFormat = 'regular' | 'shortage' | 'detention' | 'fix';

export type FreightBillGstMode = 'CGST_SGST' | 'IGST' | 'Exempt';

export const FREIGHT_BILL_TYPE_LABELS: Record<FreightBillType, string> = {
  trip_tax_invoice: 'Trip Bill (Tax Invoice)',
  trip_bill_of_supply: 'Trip Bill (Bill of Supply)',
  detention_bill: 'Detention Bill (Supplementary)',
  fix_monthly_hire: 'Fix / Monthly Hire Bill',
};

export const FREIGHT_BILL_PRINT_FORMAT_LABELS: Record<FreightBillPrintFormat, string> = {
  regular: 'Regular',
  shortage: 'Shortage',
  detention: 'Detention',
  fix: 'Fix',
};

export const FREIGHT_RATE_BASES: Array<{ key: string; label: string }> = [
  { key: 'per_mt', label: 'Per MT' },
  { key: 'fixed_trip', label: 'Fixed Trip' },
  { key: 'per_kl', label: 'Per KL' },
  { key: 'per_litre', label: 'Per Litre' },
];

export interface FreightBillItemDto {
  id?: number;
  freightBillId?: number;
  itemType: 'trip_lr' | 'detention' | 'fix_hire';
  lrId?: number | null;
  vehicleId?: number | null;
  fromDate?: string | null;
  uptoDate?: string | null;
  days?: number;
  rate?: number;
  amount: number;
  shortageDeduction?: number;
  description?: string | null;
  sortOrder?: number;
  // Hydrated display labels
  lrNumber?: string | null;
  lrDate?: string | null;
  vehicleNumber?: string | null;
  routeSummary?: string | null;
  productName?: string | null;
  netWeight?: number | null;
  shortageQty?: number | null;
}

export interface FreightBillRow {
  id: number;
  companyId: number;
  billNumber: string;
  financialYear: string;
  billDate: string;
  customerId: number;
  customerName?: string;
  customerGstin?: string | null;
  customerAddress?: string | null;
  fromDate: string | null;
  uptoDate: string | null;
  billType: FreightBillType;
  printFormat: FreightBillPrintFormat;
  gstMode: FreightBillGstMode;
  totalTrips: number;
  totalFreight: number;
  taxableValue: number;
  gstPercent: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  roundOff: number;
  finalBillAmount: number;
  amountInWords: string;
  paymentStatus: 'Unpaid' | 'Partial' | 'Paid';
  remarks: string | null;
  items: FreightBillItemDto[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ShortageToleranceRuleRow {
  id: number;
  companyId: number;
  partyCustomerId: number | null;
  partyName: string | null;
  fromStation: string;
  toStation: string;
  productName: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  toleranceType: 'quantity' | 'percentage';
  deductionCondition?: 'excess_over_allowed' | 'full_if_exceeded' | 'no_deduction' | string;
  rateUnit?: 'per_mt' | 'per_kg' | 'material_value' | string;
  calculationMethod?: string | null;
  requiresApproval?: boolean;
  agreementRemarks?: string | null;
  partyMaxAllowed: string;
  partyShortageRate: string;
  partyRemarks: string | null;
  transporterMaxAllowed: string;
  transporterShortageRate: string;
  transporterRemarks: string | null;
  driverMaxAllowed: string;
  driverShortageRate: string;
  driverRemarks: string | null;
  status: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ShortagePartyEvaluation {
  maxAllowedInput: number;
  allowedQtyMt: number;
  excessQtyMt: number;
  chargeableQtyMt: number;
  rate: number;
  rateUnit: string;
  deductionCondition: string;
  amount: number;
  remarks: string | null;
}

export interface ShortageEvaluationResult {
  rule: ShortageToleranceRuleRow;
  loadedNetMt: number;
  shortageQtyMt: number;
  party: ShortagePartyEvaluation;
  transporter: ShortagePartyEvaluation;
  driver: ShortagePartyEvaluation;
}

export interface VehicleSalaryRateRow {
  id: number;
  companyId: number;
  vehicleId: number | null;
  vehicleNumber?: string | null;
  vehicleType?: string | null;
  monthlySalaryRate?: string | null;
  dailySalaryRate: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  remarks: string | null;
  status: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface StationDriverAdvanceRow {
  id: number;
  companyId: number;
  fromStation: string;
  toStation: string;
  routeName: string | null;
  vehicleType: string | null;
  expectedJourneyDays: string | null;
  advanceAmount: string | null;
  perDayRate: string | null;
  specialAdjustment: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  remarks: string | null;
  status: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DriverSalarySettlementLineDto {
  id?: number;
  settlementId?: number;
  vehicleId: number;
  vehicleNumber?: string;
  fromDate: string;
  uptoDate: string;
  days: number;
  dailyRate: number;
  amount: number;
  remarks?: string | null;
  sortOrder?: number;
}

export interface DriverSalarySettlementRow {
  id: number;
  companyId: number;
  settlementNumber: string;
  driverId: number;
  driverName?: string;
  driverFatherName?: string;
  settlementDate: string;
  fromDate: string;
  uptoDate: string;
  totalPayableDays: number;
  totalAmount: number;
  salaryType?: string;
  salaryRate?: number;
  totalTrips?: number;
  totalKm?: number;
  baseSalaryAmount?: number;
  totalTripBhatta?: number;
  grossPayable?: number;
  totalAdvancesDeducted?: number;
  totalOtherDeductions?: number;
  netPayable?: number;
  paymentStatus?: 'unpaid' | 'paid';
  paymentDate?: string | null;
  paymentMode: 'Cash' | 'Bank' | 'UPI' | 'NEFT' | 'Cheque' | 'Unpaid';
  paymentReference: string | null;
  tripBreakdown?: Array<Record<string, unknown>>;
  advanceBreakdown?: Array<Record<string, unknown>>;
  remarks: string | null;
  lines: DriverSalarySettlementLineDto[];
  createdAt?: string;
  updatedAt?: string;
}

export interface OwnerStatementTripDto {
  id?: number;
  statementId?: number;
  lrId?: number | null;
  vehicleId?: number | null;
  vehicleNumber?: string | null;
  tripDate?: string | null;
  lrNumber?: string | null;
  routeSummary?: string | null;
  grossFreight: number;
  shortageDeduction: number;
  advanceDeduction: number;
  dieselDeduction: number;
  remarks?: string | null;
  sortOrder?: number;
}

export interface OwnerStatementRow {
  id: number;
  companyId: number;
  statementNumber: string;
  financialYear: string;
  statementDate: string;
  vehicleOwnerId: number;
  ownerName?: string;
  ownerPan?: string | null;
  ownerMobile?: string | null;
  fromDate: string;
  uptoDate: string;
  filterVehicleId: number | null;
  filterVehicleNumber?: string | null;
  filterFromStation: string | null;
  filterToStation: string | null;
  totalTrips: number;
  grossFreight: number;
  shortageDeduction: number;
  advanceDeduction: number;
  dieselDeduction: number;
  tdsPercent: number;
  tdsAmount: number;
  serviceCharge: number;
  roundOff: number;
  netPayableAmount: number;
  paymentStatus: 'Unpaid' | 'Partial' | 'Paid';
  remarks: string | null;
  trips: OwnerStatementTripDto[];
  createdAt?: string;
  updatedAt?: string;
}

export function round2(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function round3(val: number): number {
  return Math.round((Number(val) || 0) * 1000) / 1000;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n] || '';
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h && rem) return `${ONES[h]} Hundred ${twoDigitsToWords(rem)}`;
  if (h) return `${ONES[h]} Hundred`;
  return twoDigitsToWords(rem);
}

/**
 * Converts a numeric INR amount into Indian numbering system words
 * (e.g., 125430.50 -> "Rupees One Lakh Twenty Five Thousand Four Hundred Thirty and Fifty Paise Only").
 */
export function numberToIndianRupeesWords(rawAmount: number): string {
  const safe = Number(rawAmount);
  if (!Number.isFinite(safe) || safe <= 0) return 'Rupees Zero Only';

  const rounded = round2(Math.abs(safe));
  let whole = Math.floor(rounded);
  const paise = Math.round((rounded - whole) * 100);

  const parts: string[] = [];
  const crore = Math.floor(whole / 10_000_000);
  whole %= 10_000_000;
  const lakh = Math.floor(whole / 100_000);
  whole %= 100_000;
  const thousand = Math.floor(whole / 1_000);
  const hundredPart = whole % 1_000;

  if (crore > 0) parts.push(`${threeDigitsToWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundredPart > 0) parts.push(threeDigitsToWords(hundredPart));

  const rupeeText = parts.length > 0 ? parts.join(' ') : 'Zero';
  if (paise > 0) {
    return `Rupees ${rupeeText} and ${twoDigitsToWords(paise)} Paise Only`;
  }
  return `Rupees ${rupeeText} Only`;
}

function normStr(v: string | null | undefined): string {
  return (v || '').trim().toLowerCase();
}

/**
 * Matches the most specific active Shortage Tolerance rule for a trip
 * (prefers exact Party + From + To + Product with latest effectiveFrom <= asOfDate,
 * falling back to generic Party = All rule for the same route & product).
 */
export function matchShortageToleranceRule(
  rules: ShortageToleranceRuleRow[],
  params: {
    customerId?: number | null;
    fromStation?: string | null;
    toStation?: string | null;
    productName?: string | null;
    asOfDate?: string | null;
  }
): ShortageToleranceRuleRow | null {
  const from = normStr(params.fromStation);
  const to = normStr(params.toStation);
  const prod = normStr(params.productName);
  const asOf = (params.asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  if (!from || !to || !prod) return null;

  const candidates = rules.filter((r) => {
    if (r.status !== 'active') return false;
    if (normStr(r.fromStation) !== from) return false;
    if (normStr(r.toStation) !== to) return false;
    if (normStr(r.productName) !== prod) return false;
    if (r.effectiveFrom && r.effectiveFrom > asOf) return false;
    if (r.effectiveTo && r.effectiveTo < asOf) return false;
    if (r.partyCustomerId !== null && r.partyCustomerId !== params.customerId) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aExact = a.partyCustomerId !== null && a.partyCustomerId === params.customerId ? 1 : 0;
    const bExact = b.partyCustomerId !== null && b.partyCustomerId === params.customerId ? 1 : 0;
    if (bExact !== aExact) return bExact - aExact;
    if (b.effectiveFrom !== a.effectiveFrom) return b.effectiveFrom.localeCompare(a.effectiveFrom);
    return b.id - a.id;
  });

  return candidates[0];
}

export function evaluateShortageAgainstRule(
  rule: ShortageToleranceRuleRow,
  loadedNetMt: number,
  shortageQtyMt: number
): ShortageEvaluationResult {
  const safeLoaded = Math.max(0, Number(loadedNetMt) || 0);
  const safeShortage = Math.max(0, Number(shortageQtyMt) || 0);
  const condition = rule.deductionCondition || 'excess_over_allowed';
  const rateUnit = rule.rateUnit || 'per_mt';

  const calcSide = (
    maxAllowedRaw: string | number,
    rateRaw: string | number,
    remarks: string | null
  ): ShortagePartyEvaluation => {
    const maxInput = Math.max(0, Number(maxAllowedRaw) || 0);
    const rate = Math.max(0, Number(rateRaw) || 0);
    const allowedQtyMt =
      rule.toleranceType === 'percentage'
        ? round3((safeLoaded * maxInput) / 100)
        : round3(maxInput);
    const excessQtyMt = round3(Math.max(0, safeShortage - allowedQtyMt));

    let chargeableQtyMt = 0;
    if (condition === 'no_deduction') {
      chargeableQtyMt = 0;
    } else if (condition === 'full_if_exceeded') {
      chargeableQtyMt = excessQtyMt > 0 ? round3(safeShortage) : 0;
    } else {
      chargeableQtyMt = excessQtyMt;
    }

    const multiplier = rateUnit === 'per_kg' ? chargeableQtyMt * 1000 : chargeableQtyMt;
    const amount = round2(multiplier * rate);
    return {
      maxAllowedInput: maxInput,
      allowedQtyMt,
      excessQtyMt,
      chargeableQtyMt,
      rate,
      rateUnit,
      deductionCondition: condition,
      amount,
      remarks,
    };
  };

  return {
    rule,
    loadedNetMt: safeLoaded,
    shortageQtyMt: safeShortage,
    party: calcSide(rule.partyMaxAllowed, rule.partyShortageRate, rule.partyRemarks),
    transporter: calcSide(
      rule.transporterMaxAllowed,
      rule.transporterShortageRate,
      rule.transporterRemarks
    ),
    driver: calcSide(rule.driverMaxAllowed, rule.driverShortageRate, rule.driverRemarks),
  };
}

export function inclusiveDaysBetween(fromDate: string, uptoDate: string): number {
  if (!fromDate || !uptoDate) return 0;
  const start = new Date(`${fromDate.slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${uptoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const diff = Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return Math.max(0, diff);
}
