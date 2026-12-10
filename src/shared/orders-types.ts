export type PartyOrderStatus =
  | 'open'
  | 'partially_planned'
  | 'planned'
  | 'in_progress'
  | 'partially_delivered'
  | 'completed'
  | 'cancelled';

export type OrderVehiclePlanStatus =
  | 'planned'
  | 'dispatched'
  | 'loaded'
  | 'completed'
  | 'cancelled';

export type LrLoadingStatus =
  | 'planned'
  | 'at_kandla'
  | 'loaded'
  | 'in_transit'
  | 'unloaded'
  | 'completed';

export const LR_LOADING_STATUSES: Array<{ key: LrLoadingStatus; label: string }> = [
  { key: 'planned', label: 'Planned' },
  { key: 'at_kandla', label: 'At Kandla / Loading Yard' },
  { key: 'loaded', label: 'Loaded' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'unloaded', label: 'Unloaded' },
  { key: 'completed', label: 'Completed' },
];

export const PARTY_ORDER_STATUS_LABELS: Record<PartyOrderStatus, string> = {
  open: 'Open',
  partially_planned: 'Partially Planned',
  planned: 'Fully Planned',
  in_progress: 'In Progress',
  partially_delivered: 'Partially Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export interface OrderVehiclePlanItem {
  id: number;
  orderId: number;
  ownershipType: 'own' | 'market';
  vehicleId: number | null;
  vehicleNumber: string;
  marketVendorId: number | null;
  marketVendorName: string | null;
  driverId: number | null;
  driverName: string | null;
  plannedQtyMt: number;
  plannedDispatchDate: string;
  plannedReturnDate: string | null;
  status: OrderVehiclePlanStatus;
  conflictOverride: boolean;
  conflictOverrideReason: string | null;
  linkedLrId: number | null;
  linkedLrNumber: string | null;
  linkedLrNetWeight: number | null;
  linkedLrUnloadingStatus: string | null;
  remarks: string | null;
  createdAt: string;
}

export interface PartyOrderLinkedLrSummary {
  id: number;
  lrNumber: string;
  lrDate: string;
  vehicleNumber: string;
  driverName: string;
  ownershipType: string;
  netWeightMt: number;
  unloadingNetWeightMt: number | null;
  unloadingStatus: string;
  loadingStatus: string;
  billingStatus: string;
}

export interface PartyOrderItem {
  id: number;
  orderNumber: string;
  orderDate: string;
  customerId: number;
  customerName: string;
  loadingLocation: string;
  destinationStation: string;
  productName: string;
  orderedQtyMt: number;
  plannedQtyMt: number;
  actualLoadedMt: number;
  deliveredMt: number;
  pendingToLoadMt: number;
  pendingToDeliverMt: number;
  unplannedMt: number;
  completionPct: number;
  deliveryDeadline: string | null;
  freightRate: number;
  rateBasis: string;
  status: PartyOrderStatus;
  remarks: string | null;
  attachmentDocId: number | null;
  planCount: number;
  lrCount: number;
  plans: OrderVehiclePlanItem[];
  linkedLrs: PartyOrderLinkedLrSummary[];
  createdAt: string;
}

export interface DispatchConflictEntry {
  kind: 'vehicle_active_lr' | 'vehicle_active_plan' | 'driver_active_lr' | 'driver_active_plan';
  entityLabel: string;
  reference: string;
  route: string;
  date: string;
  status: string;
}

export interface VehicleRecommendationItem {
  vehicleId: number;
  registrationNumber: string;
  vehicleType: string;
  ownershipType: 'owned' | 'attached' | 'market_hired';
  ownerName: string;
  marketVendorId: number | null;
  marketVendorName: string | null;
  status: string;
  statusLabel: string;
  capacityMt: number;
  assignedDriverId: number | null;
  assignedDriverName: string | null;
  lastGpsLocation: string | null;
  lastGpsAt: string | null;
  activeConflicts: DispatchConflictEntry[];
  isAvailableNow: boolean;
  isMaintenanceBlocked: boolean;
  recommendationScore: number;
  recommendationTag: 'Recommended' | 'Returning Soon' | 'Busy / Conflict' | 'Under Maintenance';
  reasons: string[];
}

export interface OrderToLrPrefillDetail {
  orderId: number;
  orderPlanId?: number | null;
  orderNumber: string;
  customerId: number;
  ownershipType: 'own' | 'market';
  vehicleId?: number | null;
  vehicleNumber?: string;
  marketVendorId?: number | null;
  driverId?: number | null;
  productName: string;
  loadingStation: string;
  destinationStation: string;
  freightRate: number;
  rateBasis: string;
  plannedQtyMt?: number;
  lrDate?: string;
}

export interface Lr360DetailResponse {
  lr: {
    id: number;
    lrNumber: string;
    lrDate: string;
    financialYear: string | null;
    branchName: string | null;
    ownershipType: 'own' | 'market';
    loadingStatus: string;
    unloadingStatus: string;
    billingStatus: string;
    statementStatus: string;
    podStatus: string;
    podReturnedDate: string | null;
    productName: string;
    loadingStation: string;
    destinationStation: string;
    returnStation: string | null;
    grossWeight: number;
    tareWeight: number;
    netWeight: number;
    unloadingDate: string | null;
    unloadingNetWeight: number | null;
    shortageQty: number;
    freightRate: number;
    rateBasis: string;
    totalFreight: number;
    vesselDetails: string | null;
    freightOrderNumber: string | null;
    tankNumber: string | null;
    billOfEntry: string | null;
    poNumber: string | null;
    gatePassNumber: string | null;
    terminalJetty: string | null;
    additionalDocDetails: string | null;
    ewayBillNumber: string | null;
    ewayBillDate: string | null;
    ewayBillValidUntil: string | null;
    plannedKm: number | null;
    actualGpsKm: number | null;
    totalRoundTripKm: number | null;
    remarks: string | null;
    tripSettlementStatus: string;
    tripDriverBhatta: number;
    tripShortageDeduction: number;
    ocrExtractedData: Record<string, unknown> | null;
    customFields: Record<string, unknown>;
    createdAt: string;
    updatedAt: string;
  };
  order: {
    id: number;
    orderNumber: string;
    orderDate: string;
    orderedQtyMt: number;
    deliveryDeadline: string | null;
    status: string;
    planId: number | null;
    plannedDispatchDate: string | null;
    conflictOverride: boolean;
    conflictOverrideReason: string | null;
  } | null;
  vehicle: {
    id: number;
    registrationNumber: string;
    vehicleType: string;
    ownershipType: string;
    ownerName: string;
    capacityMt: number;
    status: string;
  } | null;
  marketVendor: {
    id: number;
    supplierName: string;
    mobile: string;
    gstin: string | null;
  } | null;
  driver: {
    id: number;
    fullName: string;
    fatherName: string;
    mobile: string;
    licenceNumber: string;
    salaryType: string;
    salaryRate: number;
  } | null;
  parties: {
    customer: { id: number; name: string; gstin: string | null; mobile: string } | null;
    consignor: { id: number; name: string; city: string | null; gstin: string | null } | null;
    consignee: { id: number; name: string; city: string | null; gstin: string | null } | null;
  };
  shortage: {
    loadedMt: number;
    unloadedMt: number | null;
    shortageMt: number;
    ruleMatched: boolean;
    ruleSummary: string | null;
    partyExcessMt: number;
    partyDeductionAmount: number;
    transporterExcessMt: number;
    transporterDeductionAmount: number;
    driverExcessMt: number;
    driverRecoveryAmount: number;
    driverRecoveryPctOfParty: number;
    driverRecoveryEnforced100Pct: boolean;
  };
  documents: Array<{
    id: number;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    docCategory: string;
    isPrimary: boolean;
    createdAt: string;
  }>;
  diesel: {
    entries: Array<{
      id: number;
      entryDate: string;
      pumpName: string;
      source: string;
      quantityLitres: number;
      ratePerLitre: number;
      totalAmount: number;
      invoiceNumber: string | null;
      paymentMode: string;
    }>;
    totalLitres: number;
    totalAmount: number;
  };
  tolls: {
    entries: Array<{
      id: number;
      source: 'fastag' | 'expense';
      txnDate: string;
      plazaName: string;
      amount: number;
      referenceNo: string | null;
      matchStatus: string;
    }>;
    totalAmount: number;
  };
  driverAdvancesAndBills: {
    advances: Array<{
      id: number;
      entryDate: string;
      entryType: string;
      amount: number;
      paymentMode: string;
      referenceNumber: string | null;
      remarks: string | null;
      status: string;
    }>;
    tripExpenses: Array<{
      id: number;
      expenseDate: string;
      category: string;
      amount: number;
      paymentMode: string;
      referenceNumber: string | null;
      remarks: string | null;
    }>;
    totalAdvance: number;
    totalTripExpenses: number;
    tripBhatta: number;
  };
  salaryOrMarketHire: {
    mode: 'own_allocated_salary' | 'market_hire';
    monthlyVehicleSalaryRate: number;
    dailySalaryRate: number;
    routeBenchmarkDays: number;
    benchmarkSource: string;
    allocatedSalaryAmount: number;
    marketHireGross: number;
    marketHireTds: number;
    marketHireDeductions: number;
    marketHireNetPayable: number;
    ownerStatementNumber: string | null;
    ownerStatementStatus: string | null;
  };
  maintenanceAndOtherExpenses: {
    entries: Array<{
      id: number;
      expenseDate: string;
      category: string;
      amount: number;
      paymentMode: string;
      referenceNumber: string | null;
      remarks: string | null;
    }>;
    totalAmount: number;
  };
  billingAndCollection: {
    billId: number | null;
    billNumber: string | null;
    billDate: string | null;
    billType: string | null;
    taxableAmount: number;
    gstAmount: number;
    finalBillAmount: number;
    paymentStatus: string;
    courierStatus: string;
  };
  vouchers: Array<{
    id: number;
    voucherNumber: string;
    voucherType: string;
    voucherDate: string;
    narration: string;
    totalDebit: number;
    totalCredit: number;
  }>;
  profitability: {
    freightRevenue: number;
    shortagePartyDeduction: number;
    driverShortageRecovery: number;
    netFreightRevenue: number;
    dieselCost: number;
    tollCost: number;
    tripBillsAndBhatta: number;
    allocatedSalaryOrMarketHire: number;
    maintenanceAndOtherCost: number;
    totalDirectCost: number;
    netProfit: number;
    profitMarginPct: number;
    costPerKm: number | null;
    revenuePerKm: number | null;
  };
}
