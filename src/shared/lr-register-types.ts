export type OwnershipBucket = 'owned' | 'attached' | 'market';

export type LrPodStatus = 'unreturned' | 'returned';
export type LrBillingStatus = 'unbilled' | 'billed' | 'hold' | 'paid';
export type LrUnloadingStatus = 'pending' | 'completed';

export interface LrIntegrityIssue {
  code:
    | 'MISSING_WEIGHT'
    | 'MISSING_RATE'
    | 'MISSING_CONSIGNOR'
    | 'MISSING_CONSIGNEE'
    | 'MISSING_CUSTOMER'
    | 'UNASSIGNED_DRIVER'
    | 'MISSING_UNLOADING_DATE'
    | 'ABNORMAL_SHORTAGE'
    | 'DUPLICATE_LR'
    | 'MISSING_POD_ATTACHMENT';
  severity: 'error' | 'warning';
  message: string;
}

export interface LrRegisterRow {
  id: number;
  lrNumber: string;
  lrDate: string;
  financialYear: string;
  branchName: string | null;
  vehicleId: number;
  vehicleNumber: string;
  vehicleType: string;
  ownershipType: string;
  ownershipBucket: OwnershipBucket;
  vehicleOwnerName: string;
  orderId?: number | null;
  orderPlanId?: number | null;
  orderNumber?: string | null;
  marketVendorId?: number | null;
  marketVendorName?: string | null;
  loadingStatus?: string;
  rateBasis?: string;
  additionalDocDetails?: string | null;
  driverId: number;
  driverName: string;
  customerId: number;
  customerName: string;
  consignorId: number | null;
  consignorName: string;
  consigneeId: number | null;
  consigneeName: string;
  productName: string;
  loadingStation: string;
  destinationStation: string;
  grossWeight: string;
  tareWeight: string;
  netWeight: string;
  freightRate: string;
  totalFreight: string;
  gstRate: string;
  gstAmount: string;
  poNumber: string | null;
  freightOrderNumber: string | null;
  gatePassNumber: string | null;
  vesselDetails: string | null;
  terminalJetty: string | null;
  tankNumber: string | null;
  billOfEntry: string | null;
  returnStation?: string | null;
  loadedKm?: string | null;
  returnKm?: string | null;
  totalRoundTripKm?: string | null;
  estimatedTripHours?: string | null;
  routeIntelCache?: Record<string, any> | null;
  consigneeAddress?: string | null;
  consigneeCity?: string | null;
  consigneeMapAddress?: string | null;
  unloadingDate: string | null;
  unloadingNetWeight: string | null;
  shortageQty: string | null;
  unloadingStatus: string;
  billingStatus: string;
  podStatus: string;
  podReturnedDate: string | null;
  ewayBillNumber?: string | null;
  ewayBillDate?: string | null;
  ewayBillValidUntil?: string | null;
  tripSettlementStatus?: string;
  tripSettledDate?: string | null;
  approvalStatus: string;
  remarks: string | null;
  attachmentDocId: number | null;
  attachmentCount: number;
  ocrExtractedData: Record<string, any> | null;
  customFields: Record<string, unknown>;
  integrityIssues: LrIntegrityIssue[];
  hasIntegrityErrors: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface LrRegisterKpis {
  totalLrs: number;
  totalNetWeightMt: number;
  pendingUnloadingCount: number;
  pendingUnloadingNetWeightMt: number;
  unbilledTotalCount: number;
  unbilledOwnCount: number;
  unbilledAttachedCount: number;
  unbilledMarketCount: number;
  unbilledFreightTotal: number;
  unreturnedPodCount: number;
  integrityErrorCount: number;
}

export interface LrRegisterTotals {
  filteredCount: number;
  totalNetWeightMt: number;
  totalUnloadedWeightMt: number;
  totalShortageMt: number;
  totalFreight: number;
  totalGst: number;
}

export interface LrRegisterFilterOptions {
  financialYears: string[];
  branches: string[];
  loadingStations: string[];
  destinationStations: string[];
  products: string[];
  vehicleOwners: string[];
}

export interface LrRegisterResponse {
  rows: LrRegisterRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  kpis: LrRegisterKpis;
  totals: LrRegisterTotals;
  filterOptions: LrRegisterFilterOptions;
}

export type LrRegisterSortKey =
  | 'lrDate'
  | 'lrNumber'
  | 'vehicleNumber'
  | 'customerName'
  | 'consignorName'
  | 'productName'
  | 'netWeight'
  | 'shortageQty'
  | 'totalFreight'
  | 'unloadingStatus'
  | 'billingStatus'
  | 'podStatus';

export interface LrRegisterFilters {
  search: string;
  vesselSearch: string;
  financialYear: string;
  dateFrom: string;
  dateTo: string;
  branchName: string;
  consignorId: string;
  consigneeId: string;
  customerId: string;
  vehicleId: string;
  ownershipType: '' | OwnershipBucket;
  driverId: string;
  vehicleOwner: string;
  loadingStation: string;
  destinationStation: string;
  productName: string;
  unloadingStatus: '' | 'pending' | 'completed';
  billingStatus: '' | 'unbilled' | 'billed' | 'hold' | 'paid';
  podStatus: '' | 'unreturned' | 'returned';
  hasAttachments: '' | 'yes' | 'no';
  hasIntegrityErrors: boolean;
}

export const EMPTY_LR_REGISTER_FILTERS: LrRegisterFilters = {
  search: '',
  vesselSearch: '',
  financialYear: '',
  dateFrom: '',
  dateTo: '',
  branchName: '',
  consignorId: '',
  consigneeId: '',
  customerId: '',
  vehicleId: '',
  ownershipType: '',
  driverId: '',
  vehicleOwner: '',
  loadingStation: '',
  destinationStation: '',
  productName: '',
  unloadingStatus: '',
  billingStatus: '',
  podStatus: '',
  hasAttachments: '',
  hasIntegrityErrors: false,
};

export interface LrBulkApplyUpdates {
  consignorId?: number | null;
  consigneeId?: number | null;
  customerId?: number;
  vehicleId?: number;
  loadingStation?: string;
  destinationStation?: string;
  productName?: string;
  lrDate?: string;
  branchName?: string | null;
  billingStatus?: 'unbilled' | 'billed' | 'hold';
  podStatus?: 'unreturned' | 'returned';
  podReturnedDate?: string | null;
  freightRate?: number;
}

export interface LrBulkApplyRowResult {
  lrId: number;
  lrNumber: string;
  status: 'eligible' | 'updated' | 'blocked';
  reason?: string;
  beforeFreight?: number;
  afterFreight?: number;
}

export interface LrBulkApplyResponse {
  previewOnly: boolean;
  requestedCount: number;
  eligibleCount: number;
  updatedCount: number;
  blockedCount: number;
  results: LrBulkApplyRowResult[];
}

export interface LrImportPreviewRow {
  rowNumber: number;
  status: 'valid' | 'warning' | 'error';
  errors: string[];
  warnings: string[];
  raw: Record<string, string>;
  resolved: {
    lrNumber: string;
    lrDate: string;
    financialYear: string;
    branchName: string | null;
    vehicleId: number | null;
    vehicleNumber: string;
    driverId: number | null;
    driverName: string;
    customerId: number | null;
    customerName: string;
    consignorId: number | null;
    consignorName: string;
    consigneeId: number | null;
    consigneeName: string;
    productName: string;
    loadingStation: string;
    destinationStation: string;
    grossWeight: number;
    tareWeight: number;
    netWeight: number;
    freightRate: number;
    totalFreight: number;
    gstRate: number;
    gstAmount: number;
    billingStatus: 'unbilled' | 'billed' | 'hold';
    podStatus: 'unreturned' | 'returned';
    vesselDetails: string | null;
    freightOrderNumber: string | null;
    tankNumber: string | null;
    billOfEntry: string | null;
    poNumber: string | null;
    remarks: string | null;
  };
}

export interface LrImportPreviewResponse {
  fileName: string;
  totalRows: number;
  validCount: number;
  warningCount: number;
  errorCount: number;
  detectedColumns: string[];
  rows: LrImportPreviewRow[];
}

export interface LrImportCommitResponse {
  importedCount: number;
  skippedCount: number;
  importedLrNumbers: string[];
  errors: Array<{ rowNumber: number; lrNumber: string; error: string }>;
}

export interface LrAttachmentItem {
  id: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  docCategory: string;
  isPrimary: boolean;
  createdAt: string;
}

/**
 * Computes Indian Financial Year (Apr 1 - Mar 31) from YYYY-MM-DD date string.
 * Example: '2026-04-15' -> '2026-27', '2026-02-10' -> '2025-26'.
 */
export function computeFinancialYearFromDate(dateStr?: string | null): string {
  if (!dateStr || dateStr.length < 7) return '2026-27';
  const parts = dateStr.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return '2026-27';
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function normalizeOwnershipBucket(ownershipType?: string | null): OwnershipBucket {
  const v = (ownershipType || '').trim().toLowerCase();
  if (v === 'attached') return 'attached';
  if (v === 'market_hired' || v === 'market' || v === 'hired') return 'market';
  return 'owned';
}

export function formatOwnershipLabel(ownershipType?: string | null): string {
  const bucket = normalizeOwnershipBucket(ownershipType);
  if (bucket === 'attached') return 'Attached';
  if (bucket === 'market') return 'Market';
  return 'Own';
}

export function computeLrAmounts(params: {
  grossWeight?: number | null;
  tareWeight?: number | null;
  netWeight?: number | null;
  freightRate?: number | null;
  rateBasis?: string | null;
  gstRate?: number | null;
  defaultGstRate?: number;
}): {
  grossWeight: number;
  tareWeight: number;
  netWeight: number;
  freightRate: number;
  totalFreight: number;
  gstRate: number;
  gstAmount: number;
} {
  const grossWeight = Math.max(0, Number(params.grossWeight || 0) || 0);
  const tareWeight = Math.max(0, Number(params.tareWeight || 0) || 0);
  const rawNet = Number(params.netWeight || 0) || 0;
  const netWeight = rawNet > 0 ? rawNet : Math.max(0, grossWeight - tareWeight);
  const freightRate = Math.max(0, Number(params.freightRate || 0) || 0);
  // GST belongs strictly on Freight Billing (Module 10), not Loading Register (Module 3)
  const fallbackGst = Number.isFinite(params.defaultGstRate) ? Number(params.defaultGstRate) : 0;
  const rawGst = params.gstRate;
  const gstRate =
    rawGst !== null &&
    rawGst !== undefined &&
    Number.isFinite(Number(rawGst)) &&
    Number(rawGst) >= 0 &&
    Number(rawGst) <= 28
      ? Number(rawGst)
      : fallbackGst;
  const isFixedTrip = (params.rateBasis || '').trim().toLowerCase() === 'fixed_trip';
  const totalFreight = Number(
    (isFixedTrip ? freightRate : netWeight > 0 ? netWeight * freightRate : freightRate).toFixed(2)
  );
  const gstAmount = Number(((totalFreight * gstRate) / 100).toFixed(2));
  return {
    grossWeight,
    tareWeight,
    netWeight,
    freightRate,
    totalFreight,
    gstRate,
    gstAmount,
  };
}

