import { and, eq, notInArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  companies,
  consignorsConsignees,
  customers,
  dieselEntries,
  documents,
  driverSalarySettlementLines,
  driverSalarySettlements,
  driverVehicleAssignments,
  drivers,
  freightBillItems,
  freightBills,
  freightRates,
  lrs,
  ownerStatementTrips,
  ownerStatements,
  purchaseBillItems,
  purchaseBillPayments,
  purchaseBills,
  referenceMasters,
  shortageToleranceRules,
  suppliers,
  vehicleDocuments,
  vehicleExpenses,
  vehicleOwnerDetails,
  vehicleOwners,
  vehicleSalaryRates,
  vehicles,
  voucherLines,
  vouchers,
} from '../db/schema.ts';
import { logAudit, normalizeCode } from '../db/erp-repo.ts';
import {
  DEFAULT_CHART_OF_ACCOUNTS,
  ensureDefaultChartOfAccounts,
} from './routes-accounting.ts';
import { computeFinancialYearFromDate } from '../shared/lr-register-types.ts';
import {
  inclusiveDaysBetween,
  numberToIndianRupeesWords,
  round2,
  round3,
} from '../shared/erp-new-modules.ts';
import {
  cleanMobile,
  cleanSpacedUpper,
  cleanText,
  cleanUpperCode,
  ParsedSqlDump,
  ParsedSqlRow,
  ParsedSqlTable,
  parseMysqlDump,
  pickCol,
  SqlCellValue,
  toIsoDate,
  toNumber,
} from './legacy-sql-parser.ts';

export type DuplicateMode = 'skip' | 'update';
export type ImportMode = 'merge' | 'clear_and_fresh';

export interface ClearedSummary {
  totalCleared: number;
  lrs: number;
  dieselEntries: number;
  vehicleExpenses: number;
  freightBills: number;
  freightBillItems: number;
  vouchers: number;
  voucherLines: number;
  purchaseBills: number;
  ownerStatements: number;
  ownerStatementTrips: number;
  driverSalarySettlements: number;
  driverSalarySettlementLines: number;
  vehicleSalaryRates: number;
  freightRates: number;
  shortageToleranceRules: number;
  vehicles: number;
  vehicleOwners: number;
  drivers: number;
  driverVehicleAssignments: number;
  vehicleDocuments: number;
  customers: number;
  consignorsConsignees: number;
  suppliers: number;
  referenceMasters: number;
  customAccounts: number;
  systemAccountsReset: number;
  operationalDocuments: number;
}

export type ImportCategoryKey =
  | 'stations'
  | 'products'
  | 'terminals'
  | 'tanks'
  | 'vehicles'
  | 'customers'
  | 'parties'
  | 'drivers'
  | 'vehicleOwners'
  | 'pumps'
  | 'banks'
  | 'expenseAccounts'
  | 'freightRates'
  | 'shortageRules'
  | 'vehicleSalaryRates'
  | 'vehicleDriverLinks'
  | 'vehicleOwnerLinks'
  | 'lrs'
  | 'dieselSlips'
  | 'paymentExpenses'
  | 'accountingVouchers'
  | 'freightBills'
  | 'freightBillItems'
  | 'driverSalarySettlements'
  | 'ownerStatements';

export interface CategoryCounts {
  found: number;
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
}

export interface ImportFailureDetail {
  category: string;
  table: string;
  rowIndex: number;
  reference: string;
  reason: string;
}

export interface DetectedTableInfo {
  tableName: string;
  mappedTo: string;
  rowCount: number;
  columns: string[];
}

export interface LegacySqlPreviewResult {
  companyId: number;
  companyName: string;
  totalTables: number;
  totalRows: number;
  categories: Record<ImportCategoryKey, number>;
  detectedTables: DetectedTableInfo[];
  emptyTables: string[];
  unmappedTables: string[];
  warnings: string[];
  potentialDuplicates: Record<string, number>;
  existingCompanyCounts: {
    totalRecords: number;
    lrs: number;
    dieselEntries: number;
    vehicleExpenses: number;
    freightBills: number;
    vouchers: number;
    purchaseBills: number;
    ownerStatements: number;
    driverSalarySettlements: number;
    vehicles: number;
    drivers: number;
    customers: number;
    suppliers: number;
    vehicleOwners: number;
    otherMasters: number;
  };
  readyToImport: boolean;
}

export interface LegacySqlImportReport {
  companyId: number;
  companyName: string;
  importMode: ImportMode;
  duplicateMode: DuplicateMode;
  durationMs: number;
  rolledBack: boolean;
  clearedSummary?: ClearedSummary;
  categories: Record<ImportCategoryKey, CategoryCounts>;
  totals: {
    found: number;
    imported: number;
    updated: number;
    skipped: number;
    failed: number;
  };
  warnings: string[];
  failures: ImportFailureDetail[];
}

export interface ImportProgressEvent {
  type: 'progress';
  step: number;
  totalSteps: number;
  stage: string;
  detail: string;
  percent: number;
}

const CATEGORY_KEYS: ImportCategoryKey[] = [
  'stations',
  'products',
  'terminals',
  'tanks',
  'vehicles',
  'customers',
  'parties',
  'drivers',
  'vehicleOwners',
  'pumps',
  'banks',
  'expenseAccounts',
  'freightRates',
  'shortageRules',
  'vehicleSalaryRates',
  'vehicleDriverLinks',
  'vehicleOwnerLinks',
  'lrs',
  'dieselSlips',
  'paymentExpenses',
  'accountingVouchers',
  'freightBills',
  'freightBillItems',
  'driverSalarySettlements',
  'ownerStatements',
];

function emptyCategoryMap(): Record<ImportCategoryKey, number> {
  return Object.fromEntries(CATEGORY_KEYS.map((k) => [k, 0])) as Record<ImportCategoryKey, number>;
}

function emptyReportCategories(): Record<ImportCategoryKey, CategoryCounts> {
  return Object.fromEntries(
    CATEGORY_KEYS.map((k) => [k, { found: 0, imported: 0, updated: 0, skipped: 0, failed: 0 }])
  ) as Record<ImportCategoryKey, CategoryCounts>;
}

type TableRole =
  | 'main_master'
  | 'stations'
  | 'products'
  | 'terminals'
  | 'tanks'
  | 'vehicles'
  | 'customers'
  | 'parties'
  | 'drivers'
  | 'vehicle_owners'
  | 'pumps'
  | 'banks'
  | 'expense_accounts'
  | 'freight_rates'
  | 'shortage_rules'
  | 'vehicle_salary_rates'
  | 'vehicle_driver_details'
  | 'vehicle_owner_details'
  | 'loading_entry'
  | 'diesel_slip'
  | 'payment_entry'
  | 'bills_register'
  | 'bills_detention_details'
  | 'driver_salary_settlement'
  | 'driver_salary_settlement_details'
  | 'statements_register'
  | 'statement_details'
  | 'system_metadata'
  | 'unknown';

function normTblName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function classifyTableRole(tableName: string): TableRole {
  const n = normTblName(tableName);

  // Explicit Shree Rameshwar Transline legacy table names first
  if (n === 'tblmainmaster' || n === 'mainmaster' || n === 'tblmasters' || n === 'tblaccountmaster') {
    return 'main_master';
  }
  if (n === 'tblloadingentry' || n === 'loadingentry' || n === 'tbllrentry' || n === 'tblbiltyentry' || n === 'tbllrs') {
    return 'loading_entry';
  }
  if (n === 'tbldieselissueslipentry' || n === 'dieselissueslipentry' || n === 'tbldieselentry' || n === 'tbldieselslips') {
    return 'diesel_slip';
  }
  if (n === 'tblpaymentsentry' || n === 'tblpaymententry' || n === 'paymentsentry' || n === 'tblvoucherentry' || n === 'tblvouchers') {
    return 'payment_entry';
  }
  if (n === 'tblbillsregister' || n === 'billsregister' || n === 'tblfreightbills' || n === 'tblbills' || n === 'tblbillregister') {
    return 'bills_register';
  }
  if (
    n === 'tblbillsdetentiondetails' ||
    n === 'billsdetentiondetails' ||
    n === 'tblbilldetentiondetails' ||
    n === 'tblbilldetails' ||
    n === 'tblbillsdetails' ||
    n === 'tblfreightbillitems'
  ) {
    return 'bills_detention_details';
  }
  if (
    n === 'tbldriversalarysettlement' ||
    n === 'driversalarysettlement' ||
    n === 'tbldriversalary' ||
    n === 'tblsalarysettlement'
  ) {
    return 'driver_salary_settlement';
  }
  if (
    n === 'tbldriversalarysettlementdetails' ||
    n === 'tbldriversalarysettlementdetail' ||
    n === 'driversalarysettlementdetails' ||
    n === 'tbldriversalarydetails' ||
    n === 'tblsalarysettlementdetails'
  ) {
    return 'driver_salary_settlement_details';
  }
  if (
    n === 'tblstatementsregister' ||
    n === 'statementsregister' ||
    n === 'tblstatementregister' ||
    n === 'tblownerstatements' ||
    n === 'tblvehiclestatements'
  ) {
    return 'statements_register';
  }
  if (
    n === 'tblstatementsdetails' ||
    n === 'tblstatementdetails' ||
    n === 'tblstatementtrips' ||
    n === 'tblownerstatementtrips'
  ) {
    return 'statement_details';
  }

  // Supporting Master & Rate tables
  if (/^(tbl)?station(master|s)?$/.test(n) || n === 'tblcitymaster' || n === 'tblcities') return 'stations';
  if (/^(tbl)?product(master|s)?$/.test(n) || n === 'tblmaterialmaster' || n === 'tblitems') return 'products';
  if (/^(tbl)?terminal(master|s)?$/.test(n) || n === 'tbljettymaster') return 'terminals';
  if (/^(tbl)?tank(master|s)?$/.test(n)) return 'tanks';
  if (/^(tbl)?vehicle(master|s)?$/.test(n) || n === 'tbltruckmaster') return 'vehicles';
  if (/^(tbl)?customer(master|s)?$/.test(n) || n === 'tblpartymaster' || n === 'tblparties') return 'customers';
  if (/^(tbl)?(consignor|consignee|consignorconsignee|shipto)/.test(n)) return 'parties';
  if (/^(tbl)?driver(master|s)?$/.test(n)) return 'drivers';
  if (/^(tbl)?(vehicleowner|owner)(master|s)?$/.test(n)) return 'vehicle_owners';
  if (/^(tbl)?(pump|pumpcard|supplier|petrolpump)(master|s)?$/.test(n)) return 'pumps';
  if (/^(tbl)?bank(master|s)?$/.test(n)) return 'banks';
  if (
    /^(tbl)?expense(account|head|category|categories|master)s?$/.test(n) ||
    n.includes('expenseaccount') ||
    n.includes('expensehead')
  ) {
    return 'expense_accounts';
  }
  if (
    /^(tbl)?(freightrate|ratemaster|billingrate|customerfreightrate)s?$/.test(n) ||
    n.includes('freightrate') ||
    n.includes('billingrate')
  ) {
    return 'freight_rates';
  }
  if (
    n === 'tblshortagealloweddetails' ||
    n === 'shortagealloweddetails' ||
    n.includes('shortagetolerance') ||
    n.includes('shortagerule') ||
    n.includes('shortageallowed') ||
    n === 'tblshortagemaster' ||
    n === 'tblshortagerates'
  ) {
    return 'shortage_rules';
  }
  if (n.includes('vehiclesalaryrate') || n === 'tblsalaryratemaster' || n.includes('driversalaryrate')) {
    return 'vehicle_salary_rates';
  }
  if (
    n === 'tblvehicledriverdetails' ||
    n === 'vehicledriverdetails' ||
    n === 'tbldrivervehicleassignments' ||
    n === 'tblvehicledriver'
  ) {
    return 'vehicle_driver_details';
  }
  if (
    n === 'tblvehicleownerdetails' ||
    n === 'vehicleownerdetails' ||
    n === 'tblvehicleownerlinks' ||
    n === 'tblvehicleownerhistory'
  ) {
    return 'vehicle_owner_details';
  }
  if (
    n === 'tblfinyears' ||
    n === 'tblmodules' ||
    n === 'tblstates' ||
    n === 'tblusers' ||
    n === 'tbluserrights'
  ) {
    return 'system_metadata';
  }
  return 'unknown';
}

type MainMasterBucket =
  | 'vehicles'
  | 'customers'
  | 'parties'
  | 'drivers'
  | 'vehicleOwners'
  | 'pumps'
  | 'banks'
  | 'expenseAccounts';

function classifyMainMasterRow(row: Record<string, SqlCellValue>): MainMasterBucket {
  const rawType = (
    cleanText(
      pickCol(row, [
        'AccountType',
        'AcType',
        'MasterType',
        'Type',
        'GroupName',
        'UnderGroup',
        'Category',
        'LedgerGroup',
        'AcGroup',
        'HeadType',
      ])
    ) || ''
  ).toLowerCase();

  const regLike = cleanText(
    pickCol(row, ['VehicleNo', 'VehNo', 'RegistrationNo', 'RegNo', 'ChassisNo', 'EngineNo', 'VehicleType'])
  );
  const dlLike = cleanText(
    pickCol(row, ['LicenceNo', 'LicenseNo', 'DLNo', 'DrivingLicence', 'HazardousLicence', 'HazLicence'])
  );
  const pumpCardLike = cleanText(pickCol(row, ['CardNo', 'PumpCardNo', 'FuelCardNo']));

  if (
    rawType.includes('vehicle owner') ||
    rawType.includes('fleet owner') ||
    rawType === 'owner' ||
    rawType === 'owners' ||
    rawType.includes('transporter') ||
    rawType.includes('broker') ||
    rawType.includes('attached owner')
  ) {
    return 'vehicleOwners';
  }
  if (
    rawType.includes('vehicle') ||
    rawType.includes('tanker') ||
    rawType.includes('truck') ||
    rawType.includes('lorry') ||
    rawType.includes('trailer') ||
    rawType.includes('bulker') ||
    rawType.includes('fleet')
  ) {
    return 'vehicles';
  }
  if (rawType.includes('driver') || rawType.includes('cleaner') || rawType.includes('khalasi')) {
    return 'drivers';
  }
  if (
    rawType.includes('pump') ||
    rawType.includes('petrol') ||
    rawType.includes('diesel') ||
    rawType.includes('fuel') ||
    rawType.includes('supplier') ||
    rawType.includes('vendor') ||
    Boolean(pumpCardLike)
  ) {
    return 'pumps';
  }
  if (rawType.includes('consignor') || rawType.includes('consignee') || rawType.includes('ship to') || rawType.includes('shipto')) {
    return 'parties';
  }
  if (
    rawType.includes('customer') ||
    rawType.includes('party') ||
    rawType.includes('client') ||
    rawType.includes('debtor') ||
    rawType.includes('billing')
  ) {
    return 'customers';
  }
  if (rawType === 'bank' || rawType.includes('bank ') || rawType.includes(' bank') || rawType.includes('banks')) {
    return 'banks';
  }
  if (
    rawType.includes('cash') ||
    rawType.includes('expense') ||
    rawType.includes('exp ') ||
    rawType.includes('indirect') ||
    rawType.includes('direct exp') ||
    rawType.includes('income') ||
    rawType.includes('ledger') ||
    rawType.includes('account') ||
    rawType.includes('workshop') ||
    rawType.includes('office')
  ) {
    return 'expenseAccounts';
  }

  // Fallback heuristics if AccountType is missing/unusual
  if (dlLike) return 'drivers';
  if (regLike && /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/i.test(regLike.replace(/[\s-]/g, ''))) {
    return 'vehicles';
  }
  const gstin = cleanText(pickCol(row, ['GSTIN', 'GSTNo', 'GstinNo']));
  if (gstin) return 'customers';

  return 'expenseAccounts';
}

function normalizeLegacyKey(val: SqlCellValue): string | null {
  const s = cleanText(val);
  if (!s) return null;
  if (/^-?\d+(?:\.0+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isSafeInteger(n)) {
      return String(n);
    }
  }
  return s.toUpperCase();
}

function isNonZeroRef(val: SqlCellValue): boolean {
  const key = normalizeLegacyKey(val);
  return Boolean(key && key !== '0' && key !== '-1');
}

function isNumericLiteralText(val: string | null): boolean {
  return Boolean(val && /^-?\d+(?:\.\d+)?$/.test(val.trim()));
}

const LEGACY_ID_ALIASES = [
  'Code',
  'RecordNo',
  'RecordId',
  'MasterId',
  'MasterCode',
  'AcId',
  'AcCode',
  'AccountId',
  'AccountCode',
  'Id',
  'ID',
  'SrNo',
  'SNo',
];

function getLegacyRecordIds(row: Record<string, SqlCellValue>): string[] {
  const seen = new Set<string>();
  const normalizedEntries = new Map<string, SqlCellValue>();
  for (const [k, v] of Object.entries(row)) {
    normalizedEntries.set(k.toLowerCase().replace(/[^a-z0-9]/g, ''), v);
  }
  for (const alias of LEGACY_ID_ALIASES) {
    const raw = Object.prototype.hasOwnProperty.call(row, alias)
      ? row[alias]
      : (normalizedEntries.get(alias.toLowerCase().replace(/[^a-z0-9]/g, '')) ?? null);
    const key = normalizeLegacyKey(raw);
    if (key && key !== '0' && key !== '-1') {
      seen.add(key);
    }
  }
  return Array.from(seen);
}

function getLegacyRecordId(row: Record<string, SqlCellValue>): string | null {
  return getLegacyRecordIds(row)[0] ?? null;
}

function parsePaymentMode(val: SqlCellValue, fallback: 'cash' | 'bank' | 'credit' | 'card' = 'bank'): string {
  const s = (cleanText(val) || '').toLowerCase();
  if (s.includes('cash')) return 'cash';
  if (s.includes('card') || s.includes('petro')) return 'card';
  if (s.includes('credit') || s.includes('unpaid') || s.includes('cr')) return 'credit';
  if (s.includes('fastag') || s.includes('toll')) return 'fastag';
  if (s.includes('bank') || s.includes('neft') || s.includes('rtgs') || s.includes('upi') || s.includes('cheque')) {
    return 'bank';
  }
  return fallback;
}

function parseSalaryPaymentMode(val: SqlCellValue): 'Cash' | 'Bank' | 'Unpaid' {
  const s = (cleanText(val) || '').toLowerCase();
  if (s.includes('cash')) return 'Cash';
  if (s.includes('bank') || s.includes('neft') || s.includes('rtgs') || s.includes('upi') || s.includes('cheque') || s.includes('paid')) {
    if (s.includes('unpaid')) return 'Unpaid';
    return 'Bank';
  }
  return 'Unpaid';
}

function parseBillType(val: SqlCellValue, printFmtRaw?: string | null): {
  billType: 'trip_tax_invoice' | 'trip_bill_of_supply' | 'detention_bill' | 'fix_monthly_hire';
  printFormat: 'regular' | 'shortage' | 'detention' | 'fix';
} {
  const s = (cleanText(val) || '').toLowerCase();
  const pf = (printFmtRaw || '').toLowerCase();
  let billType: 'trip_tax_invoice' | 'trip_bill_of_supply' | 'detention_bill' | 'fix_monthly_hire' = 'trip_tax_invoice';
  if (s.includes('detention') || pf.includes('detention')) billType = 'detention_bill';
  else if (s.includes('fix') || s.includes('monthly') || pf.includes('fix')) billType = 'fix_monthly_hire';
  else if (s.includes('supply') || s.includes('bos') || s.includes('exempt')) billType = 'trip_bill_of_supply';

  let printFormat: 'regular' | 'shortage' | 'detention' | 'fix' = 'regular';
  if (pf.includes('short') || s.includes('short')) printFormat = 'shortage';
  else if (pf.includes('detention') || billType === 'detention_bill') printFormat = 'detention';
  else if (pf.includes('fix') || billType === 'fix_monthly_hire') printFormat = 'fix';

  return { billType, printFormat };
}

function parsePaymentEntryKind(row: Record<string, SqlCellValue>): {
  target: 'vehicle_expense' | 'accounting_voucher';
  category: string;
  voucherType: 'Payment' | 'Receipt' | 'Journal' | 'Contra';
} {
  const rawType = (
    cleanText(
      pickCol(row, [
        'PaymentType',
        'VoucherType',
        'EntryType',
        'ExpenseType',
        'Category',
        'HeadName',
        'AccountName',
        'PaidFor',
      ])
    ) || ''
  ).toLowerCase();

  const hasVehOrTrip = [
    'Vehicle',
    'VehicleId',
    'VehId',
    'TruckId',
    'VehicleCode',
    'VehicleNo',
    'VehNo',
    'TruckNo',
    'TripRecordNo',
    'LRId',
    'LRNo',
  ].some((col) => isNonZeroRef(pickCol(row, [col])));

  let category =
    cleanText(pickCol(row, ['Category', 'ExpenseType', 'HeadName', 'AccountName', 'PaymentType'])) ||
    'Trip Advance';

  if (rawType.includes('bhatha') || rawType.includes('bata') || rawType.includes('bhatta')) {
    category = 'Driver Bata';
  } else if (rawType.includes('advance') || rawType.includes('trip adv')) {
    category = 'Trip Advance';
  } else if (rawType.includes('repair') || rawType.includes('maint') || rawType.includes('tyre')) {
    category = 'Vehicle Repairing';
  } else if (rawType.includes('toll') || rawType.includes('fastag')) {
    category = 'Toll / FASTag';
  }

  let voucherType: 'Payment' | 'Receipt' | 'Journal' | 'Contra' = 'Payment';
  if (rawType.includes('receipt') || rawType === 'rcpt') voucherType = 'Receipt';
  else if (rawType.includes('journal') || rawType === 'jv') voucherType = 'Journal';
  else if (rawType.includes('contra')) voucherType = 'Contra';

  if (
    hasVehOrTrip ||
    rawType.includes('bhatha') ||
    rawType.includes('bata') ||
    rawType.includes('bhatta') ||
    rawType.includes('repair') ||
    rawType.includes('trip advance') ||
    rawType.includes('toll')
  ) {
    return { target: 'vehicle_expense', category, voucherType };
  }

  return { target: 'accounting_voucher', category, voucherType };
}

function roleLabel(role: TableRole): string {
  const labels: Record<TableRole, string> = {
    main_master: 'Unified Master (tblmainmaster -> Vehicles, Customers, Drivers, Owners, Pumps, Banks/Accounts)',
    stations: 'Station Master',
    products: 'Product Master',
    terminals: 'Terminal Master',
    tanks: 'Tank Master',
    vehicles: 'Vehicles Master',
    customers: 'Customers & Parties Master',
    parties: 'Consignors / Consignees / Ship To',
    drivers: 'Drivers Master',
    vehicle_owners: 'Vehicle Owners Master',
    pumps: 'Fuel Pumps & Cards',
    banks: 'Company Banks',
    expense_accounts: 'Expense & Chart of Accounts',
    freight_rates: 'Freight Rates Master',
    shortage_rules: 'Shortage Tolerance Rules',
    vehicle_salary_rates: 'Vehicle Salary Rates Master',
    vehicle_driver_details: 'Vehicle-Driver Assignment History',
    vehicle_owner_details: 'Vehicle-Owner Assignment History',
    loading_entry: 'Loading / LR / Unloading Register',
    diesel_slip: 'Diesel Issue Slips',
    payment_entry: 'Payments, Trip Advances & Expenses',
    bills_register: 'Saved Freight Bills Register',
    bills_detention_details: 'Freight Bill / Detention / Fix Line Items',
    driver_salary_settlement: 'Driver Salary Settlements',
    driver_salary_settlement_details: 'Driver Salary Vehicle Breakdown Lines',
    statements_register: 'Vehicle Owner Statements Register',
    statement_details: 'Owner Statement Linked Trips',
    system_metadata: 'Legacy System Metadata (Safely Skipped — Users/RBAC/FY Preserved)',
    unknown: 'Unmapped Legacy Table',
  };
  return labels[role];
}

function getTablesForRole(dump: ParsedSqlDump, role: TableRole): ParsedSqlTable[] {
  const result: ParsedSqlTable[] = [];
  for (const key of dump.tableOrder) {
    const t = dump.tables.get(key);
    if (!t || t.rows.length === 0) continue;
    if (classifyTableRole(t.tableName) === role) {
      result.push(t);
    }
  }
  return result;
}

// ==================== DRY-RUN PREVIEW ====================
export async function previewLegacySqlDump(
  companyId: number,
  sqlContent: string
): Promise<LegacySqlPreviewResult> {
  const [comp] = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  if (!comp) {
    throw new Error('Active company not found.');
  }

  const parsed = parseMysqlDump(sqlContent);
  const categories = emptyCategoryMap();
  const detectedTables: DetectedTableInfo[] = [];
  const unmappedTables: string[] = [];
  const skippedMetadataTables: string[] = [];
  const warnings: string[] = [...parsed.parseWarnings];

  const mainMasterVehicles = new Set<string>();
  const mainMasterCustomers = new Set<string>();
  const mainMasterCustomerNames = new Set<string>();
  const mainMasterDrivers = new Set<string>();
  const mainMasterDriverNames = new Set<string>();

  for (const key of parsed.tableOrder) {
    const tbl = parsed.tables.get(key);
    if (!tbl) continue;
    const role = classifyTableRole(tbl.tableName);
    detectedTables.push({
      tableName: tbl.tableName,
      mappedTo: roleLabel(role),
      rowCount: tbl.rows.length,
      columns: tbl.columns,
    });
    if (tbl.rows.length === 0) continue;

    switch (role) {
      case 'stations':
        categories.stations += tbl.rows.length;
        break;
      case 'products':
        categories.products += tbl.rows.length;
        break;
      case 'terminals':
        categories.terminals += tbl.rows.length;
        break;
      case 'tanks':
        categories.tanks += tbl.rows.length;
        break;
      case 'vehicles':
        categories.vehicles += tbl.rows.length;
        for (const r of tbl.rows) {
          const reg = cleanUpperCode(pickCol(r.values, ['VehicleNo', 'RegistrationNumber', 'RegNo', 'AccountName', 'AcName', 'Name', 'Title']));
          if (reg) mainMasterVehicles.add(reg);
          for (const id of getLegacyRecordIds(r.values)) {
            mainMasterVehicles.add(`ID:${id}`);
          }
        }
        break;
      case 'customers':
        categories.customers += tbl.rows.length;
        for (const r of tbl.rows) {
          const nm = cleanText(pickCol(r.values, ['CustomerName', 'PartyName', 'AccountName', 'AcName', 'Name', 'Title']));
          if (nm) mainMasterCustomerNames.add(nm.toLowerCase());
          for (const id of getLegacyRecordIds(r.values)) {
            mainMasterCustomers.add(`ID:${id}`);
          }
        }
        break;
      case 'parties':
        categories.parties += tbl.rows.length;
        break;
      case 'drivers':
        categories.drivers += tbl.rows.length;
        for (const r of tbl.rows) {
          const nm = cleanText(pickCol(r.values, ['DriverName', 'FullName', 'AccountName', 'AcName', 'Name']));
          if (nm) mainMasterDriverNames.add(nm.toLowerCase());
          for (const id of getLegacyRecordIds(r.values)) {
            mainMasterDrivers.add(`ID:${id}`);
          }
        }
        break;
      case 'vehicle_owners':
        categories.vehicleOwners += tbl.rows.length;
        break;
      case 'pumps':
        categories.pumps += tbl.rows.length;
        break;
      case 'banks':
        categories.banks += tbl.rows.length;
        break;
      case 'expense_accounts':
        categories.expenseAccounts += tbl.rows.length;
        break;
      case 'main_master':
        for (const r of tbl.rows) {
          const bucket = classifyMainMasterRow(r.values);
          categories[bucket] += 1;
          const ids = getLegacyRecordIds(r.values);
          const nm = cleanText(pickCol(r.values, ['AccountName', 'AcName', 'Name', 'Title', 'PartyName', 'VehicleNo', 'DriverName']));
          if (bucket === 'vehicles') {
            const reg = cleanUpperCode(pickCol(r.values, ['VehicleNo', 'VehNo', 'RegistrationNo', 'RegNo', 'AccountName', 'AcName', 'Name', 'Title']));
            if (reg) mainMasterVehicles.add(reg);
            for (const id of ids) mainMasterVehicles.add(`ID:${id}`);
          } else if (bucket === 'customers') {
            if (nm) mainMasterCustomerNames.add(nm.toLowerCase());
            for (const id of ids) mainMasterCustomers.add(`ID:${id}`);
          } else if (bucket === 'drivers') {
            if (nm) mainMasterDriverNames.add(nm.toLowerCase());
            for (const id of ids) mainMasterDrivers.add(`ID:${id}`);
          }
        }
        break;
      case 'freight_rates':
        categories.freightRates += tbl.rows.length;
        break;
      case 'shortage_rules':
        categories.shortageRules += tbl.rows.length;
        break;
      case 'vehicle_salary_rates':
        categories.vehicleSalaryRates += tbl.rows.length;
        break;
      case 'vehicle_driver_details':
        categories.vehicleDriverLinks += tbl.rows.length;
        break;
      case 'vehicle_owner_details':
        categories.vehicleOwnerLinks += tbl.rows.length;
        break;
      case 'loading_entry':
        categories.lrs += tbl.rows.length;
        break;
      case 'diesel_slip':
        categories.dieselSlips += tbl.rows.length;
        break;
      case 'payment_entry':
        for (const r of tbl.rows) {
          const kind = parsePaymentEntryKind(r.values);
          if (kind.target === 'vehicle_expense') categories.paymentExpenses += 1;
          else categories.accountingVouchers += 1;
        }
        break;
      case 'bills_register':
        categories.freightBills += tbl.rows.length;
        break;
      case 'bills_detention_details':
        categories.freightBillItems += tbl.rows.length;
        break;
      case 'driver_salary_settlement':
        categories.driverSalarySettlements += tbl.rows.length;
        break;
      case 'driver_salary_settlement_details':
        break;
      case 'statements_register':
        categories.ownerStatements += tbl.rows.length;
        break;
      case 'statement_details':
        break;
      case 'system_metadata':
        skippedMetadataTables.push(`${tbl.tableName} (${tbl.rows.length} rows)`);
        break;
      case 'unknown':
        unmappedTables.push(`${tbl.tableName} (${tbl.rows.length} rows)`);
        break;
    }
  }

  // Query existing company records for clean duplicate estimates + Mode B clear preview
  const [
    existingVehs,
    existingCusts,
    existingDrivers,
    existingLrs,
    existingDiesel,
    existingExpenses,
    existingBills,
    existingStmts,
    existingVouchers,
    existingPurchaseBills,
    existingSettlements,
    existingSuppliers,
    existingOwners,
    existingRefMasters,
  ] = await Promise.all([
    db.select({ registrationNumber: vehicles.registrationNumber }).from(vehicles).where(eq(vehicles.companyId, companyId)),
    db.select({ customerName: customers.customerName }).from(customers).where(eq(customers.companyId, companyId)),
    db.select({ licenceNumber: drivers.licenceNumber, fullName: drivers.fullName }).from(drivers).where(eq(drivers.companyId, companyId)),
    db.select({ lrNumber: lrs.lrNumber }).from(lrs).where(eq(lrs.companyId, companyId)),
    db.select({ invoiceNumber: dieselEntries.invoiceNumber }).from(dieselEntries).where(eq(dieselEntries.companyId, companyId)),
    db.select({ id: vehicleExpenses.id }).from(vehicleExpenses).where(eq(vehicleExpenses.companyId, companyId)),
    db.select({ billNumber: freightBills.billNumber, financialYear: freightBills.financialYear }).from(freightBills).where(eq(freightBills.companyId, companyId)),
    db.select({ statementNumber: ownerStatements.statementNumber, financialYear: ownerStatements.financialYear }).from(ownerStatements).where(eq(ownerStatements.companyId, companyId)),
    db.select({ voucherNumber: vouchers.voucherNumber }).from(vouchers).where(eq(vouchers.companyId, companyId)),
    db.select({ id: purchaseBills.id }).from(purchaseBills).where(eq(purchaseBills.companyId, companyId)),
    db.select({ id: driverSalarySettlements.id }).from(driverSalarySettlements).where(eq(driverSalarySettlements.companyId, companyId)),
    db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.companyId, companyId)),
    db.select({ id: vehicleOwners.id }).from(vehicleOwners).where(eq(vehicleOwners.companyId, companyId)),
    db
      .select({ id: referenceMasters.id })
      .from(referenceMasters)
      .where(and(eq(referenceMasters.companyId, companyId), notInArray(referenceMasters.masterType, ['vehicle_type', 'gst_rate']))),
  ]);

  const vehRegSet = new Set(existingVehs.map((v) => v.registrationNumber.toUpperCase()));
  const custNameSet = new Set(existingCusts.map((c) => c.customerName.trim().toLowerCase()));
  const dlSet = new Set(existingDrivers.map((d) => d.licenceNumber.toUpperCase()));
  const drvNameSet = new Set(existingDrivers.map((d) => d.fullName.trim().toLowerCase()));
  const lrNumSet = new Set(existingLrs.map((l) => l.lrNumber.toUpperCase()));
  const dieselSlipSet = new Set(
    existingDiesel.map((d) => (d.invoiceNumber || '').toUpperCase()).filter(Boolean)
  );
  const billKeySet = new Set(
    existingBills.map((b) => `${b.financialYear}::${b.billNumber.toUpperCase()}`)
  );
  const stmtKeySet = new Set(
    existingStmts.map((s) => `${s.financialYear}::${s.statementNumber.toUpperCase()}`)
  );
  const voucherNumSet = new Set(existingVouchers.map((v) => v.voucherNumber.toUpperCase()));

  const potentialDuplicates: Record<string, number> = {
    vehicles: 0,
    customers: 0,
    drivers: 0,
    lrs: 0,
    dieselSlips: 0,
    freightBills: 0,
    ownerStatements: 0,
    vouchers: 0,
  };

  for (const t of getTablesForRole(parsed, 'main_master')) {
    for (const r of t.rows) {
      const b = classifyMainMasterRow(r.values);
      if (b === 'vehicles') {
        const reg = cleanUpperCode(pickCol(r.values, ['VehicleNo', 'VehNo', 'RegistrationNo', 'RegNo', 'AccountName', 'AcName', 'Name', 'Title']));
        if (reg && vehRegSet.has(reg)) potentialDuplicates.vehicles++;
      } else if (b === 'customers') {
        const nm = cleanText(pickCol(r.values, ['CustomerName', 'PartyName', 'AccountName', 'AcName', 'Name', 'Title']));
        if (nm && custNameSet.has(nm.toLowerCase())) potentialDuplicates.customers++;
      } else if (b === 'drivers') {
        const dl = cleanUpperCode(pickCol(r.values, ['LicenceNo', 'LicenseNo', 'DLNo', 'DrivingLicence']));
        if (dl && dlSet.has(dl)) potentialDuplicates.drivers++;
      }
    }
  }
  for (const t of getTablesForRole(parsed, 'vehicles')) {
    for (const r of t.rows) {
      const reg = cleanUpperCode(pickCol(r.values, ['VehicleNo', 'RegistrationNumber', 'RegNo', 'AccountName', 'AcName', 'Name']));
      if (reg && vehRegSet.has(reg)) potentialDuplicates.vehicles++;
    }
  }
  for (const t of getTablesForRole(parsed, 'customers')) {
    for (const r of t.rows) {
      const nm = cleanText(pickCol(r.values, ['CustomerName', 'AccountName', 'AcName', 'Name']));
      if (nm && custNameSet.has(nm.toLowerCase())) potentialDuplicates.customers++;
    }
  }

  let lrMissingVehicles = 0;
  let lrMissingCustomers = 0;
  const parsedLrKeys = new Set<string>();
  for (const t of getTablesForRole(parsed, 'loading_entry')) {
    for (const r of t.rows) {
      const lrNo = cleanSpacedUpper(pickCol(r.values, ['LRNo', 'LrNumber', 'BiltyNo', 'LRNumber']));
      if (lrNo && lrNumSet.has(lrNo)) potentialDuplicates.lrs++;
      if (lrNo) parsedLrKeys.add(lrNo);
      for (const recNo of getLegacyRecordIds(r.values)) {
        parsedLrKeys.add(`ID:${recNo}`);
      }

      const vehIdRaw = pickCol(r.values, ['Vehicle', 'VehicleId', 'VehId', 'TruckId', 'VehicleCode', 'VehCode']);
      const vehNoRaw = pickCol(r.values, ['VehicleNo', 'VehNo', 'TruckNo', 'RegistrationNo', 'TankerNo', 'Vehicle']);
      const vehKey = normalizeLegacyKey(vehIdRaw);
      const vehReg = cleanUpperCode(vehNoRaw);
      const hasVeh =
        (vehKey && vehKey !== '0' && mainMasterVehicles.has(`ID:${vehKey}`)) ||
        (vehReg && (mainMasterVehicles.has(vehReg) || vehRegSet.has(vehReg)));
      if (!hasVeh) lrMissingVehicles++;

      const custIdRaw = pickCol(r.values, ['Party', 'PartyId', 'CustomerId', 'Customer', 'BillingPartyId', 'BillToId', 'PartyCode', 'CustomerCode']);
      const custNameRaw = pickCol(r.values, ['PartyName', 'CustomerName', 'BillingPartyName', 'BillToName', 'Party', 'Customer']);
      const custKey = normalizeLegacyKey(custIdRaw);
      const custName = cleanText(custNameRaw);
      const hasCust =
        (custKey && custKey !== '0' && mainMasterCustomers.has(`ID:${custKey}`)) ||
        (custName && (mainMasterCustomerNames.has(custName.toLowerCase()) || custNameSet.has(custName.toLowerCase())));
      if (!hasCust) lrMissingCustomers++;
    }
  }

  let dieselMissingLr = 0;
  for (const t of getTablesForRole(parsed, 'diesel_slip')) {
    for (const r of t.rows) {
      const slipNo = cleanSpacedUpper(pickCol(r.values, ['SlipNo', 'InvoiceNo', 'DieselSlipNo', 'MemoNo', 'BillNo']));
      if (slipNo && slipNo !== '0' && dieselSlipSet.has(slipNo)) potentialDuplicates.dieselSlips++;
      const tripRef = normalizeLegacyKey(pickCol(r.values, ['TripRecordNo', 'TripId', 'LRId', 'LoadingId', 'TripNo']));
      const lrNoRef = cleanSpacedUpper(pickCol(r.values, ['LRNo', 'LRNumber']));
      const hasLr =
        (tripRef && tripRef !== '0' && parsedLrKeys.has(`ID:${tripRef}`)) ||
        (lrNoRef && (parsedLrKeys.has(lrNoRef) || lrNumSet.has(lrNoRef)));
      if (((tripRef && tripRef !== '0') || lrNoRef) && !hasLr) dieselMissingLr++;
    }
  }

  for (const t of getTablesForRole(parsed, 'bills_register')) {
    for (const r of t.rows) {
      const bNo = cleanSpacedUpper(pickCol(r.values, ['BillNo', 'BillNumber', 'InvoiceNo']));
      const bDate = toIsoDate(pickCol(r.values, ['BillDate', 'Date'])) || '2025-04-01';
      const fy = cleanText(pickCol(r.values, ['FinancialYear', 'FY', 'FinYear'])) || computeFinancialYearFromDate(bDate);
      if (bNo && billKeySet.has(`${fy}::${bNo}`)) potentialDuplicates.freightBills++;
    }
  }

  for (const t of getTablesForRole(parsed, 'statements_register')) {
    for (const r of t.rows) {
      const sNo = cleanSpacedUpper(pickCol(r.values, ['StatementNo', 'StatementNumber', 'StmtNo']));
      const sDate = toIsoDate(pickCol(r.values, ['StatementDate', 'Date'])) || '2025-04-01';
      const fy = cleanText(pickCol(r.values, ['FinancialYear', 'FY', 'FinYear'])) || computeFinancialYearFromDate(sDate);
      if (sNo && stmtKeySet.has(`${fy}::${sNo}`)) potentialDuplicates.ownerStatements++;
    }
  }

  for (const t of getTablesForRole(parsed, 'payment_entry')) {
    for (const r of t.rows) {
      const vNo = cleanSpacedUpper(pickCol(r.values, ['VoucherNo', 'PaymentNo', 'ReceiptNo', 'VoucherNumber']));
      if (vNo && vNo !== '0' && voucherNumSet.has(vNo)) potentialDuplicates.vouchers++;
    }
  }

  if (parsed.emptyTables.length > 0) {
    warnings.push(
      `Skipped ${parsed.emptyTables.length} empty table(s) with 0 rows: ${parsed.emptyTables.slice(0, 10).join(', ')}${
        parsed.emptyTables.length > 10 ? '...' : ''
      }.`
    );
  }
  if (skippedMetadataTables.length > 0) {
    warnings.push(
      `Safely skipping ${skippedMetadataTables.length} old-system metadata table(s) (${skippedMetadataTables.join(', ')}) to preserve VahanLedger users, RBAC roles, states & FY setup.`
    );
  }
  if (unmappedTables.length > 0) {
    warnings.push(
      `${unmappedTables.length} table(s) did not match a standard VahanLedger entity and will be ignored: ${unmappedTables.join(', ')}.`
    );
  }
  if (lrMissingVehicles > 0) {
    warnings.push(
      `${lrMissingVehicles} LR row(s) reference vehicles not listed in master tables — importer will check existing company vehicles or auto-fail unmatched rows safely.`
    );
  }
  if (lrMissingCustomers > 0) {
    warnings.push(
      `${lrMissingCustomers} LR row(s) reference parties not listed in master tables — importer will check existing company customers or auto-fail unmatched rows safely.`
    );
  }
  if (dieselMissingLr > 0) {
    warnings.push(
      `${dieselMissingLr} diesel slip(s) reference a TripRecordNo / LR not found in this backup or company register — vehicle link will still be preserved.`
    );
  }
  const mappedRowCount = Object.values(categories).reduce((sum, n) => sum + n, 0);
  if (parsed.totalRows === 0) {
    warnings.push('No INSERT data rows were detected in the uploaded .sql file.');
  } else if (mappedRowCount === 0) {
    warnings.push(
      'None of the tables in the uploaded .sql file matched VahanLedger ERP entities. Clear & Fresh Import is disabled until a valid VahanLedger/legacy ERP backup is uploaded.'
    );
  }

  // Touch unused check helpers cleanly
  void mainMasterDrivers;
  void mainMasterDriverNames;
  void drvNameSet;

  const existingCompanyCounts = {
    totalRecords:
      existingLrs.length +
      existingDiesel.length +
      existingExpenses.length +
      existingBills.length +
      existingVouchers.length +
      existingPurchaseBills.length +
      existingStmts.length +
      existingSettlements.length +
      existingVehs.length +
      existingDrivers.length +
      existingCusts.length +
      existingSuppliers.length +
      existingOwners.length +
      existingRefMasters.length,
    lrs: existingLrs.length,
    dieselEntries: existingDiesel.length,
    vehicleExpenses: existingExpenses.length,
    freightBills: existingBills.length,
    vouchers: existingVouchers.length,
    purchaseBills: existingPurchaseBills.length,
    ownerStatements: existingStmts.length,
    driverSalarySettlements: existingSettlements.length,
    vehicles: existingVehs.length,
    drivers: existingDrivers.length,
    customers: existingCusts.length,
    suppliers: existingSuppliers.length,
    vehicleOwners: existingOwners.length,
    otherMasters: existingRefMasters.length,
  };

  return {
    companyId: comp.id,
    companyName: comp.name,
    totalTables: detectedTables.length,
    totalRows: parsed.totalRows,
    categories,
    detectedTables,
    emptyTables: parsed.emptyTables,
    unmappedTables,
    warnings,
    potentialDuplicates,
    existingCompanyCounts,
    readyToImport: parsed.totalRows > 0 && mappedRowCount > 0,
  };
}

// ==================== TRANSACTIONAL LEGACY IMPORT EXECUTION ====================
export async function executeLegacySqlImport(params: {
  companyId: number;
  userId: number;
  userEmail: string;
  sqlContent: string;
  importMode?: ImportMode;
  duplicateMode: DuplicateMode;
  abortOnRowFailure?: boolean;
  confirmClearAck?: boolean;
  confirmClearText?: string;
  onProgress?: (ev: ImportProgressEvent) => void;
}): Promise<LegacySqlImportReport> {
  const startMs = Date.now();
  const {
    companyId,
    userId,
    userEmail,
    sqlContent,
    importMode = 'merge',
    duplicateMode: requestedDuplicateMode,
    abortOnRowFailure = false,
    confirmClearAck = false,
    confirmClearText = '',
    onProgress,
  } = params;

  const totalSteps = importMode === 'clear_and_fresh' ? 5 : 4;
  const emit = (step: number, stage: string, detail: string, percent: number) => {
    onProgress?.({ type: 'progress', step, totalSteps, stage, detail, percent });
  };

  const [comp] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  if (!comp) {
    throw new Error('Active company not found.');
  }

  // Enforce explicit double-confirmation before anything else in clear_and_fresh mode
  if (importMode === 'clear_and_fresh') {
    if (!confirmClearAck || confirmClearText.trim() !== 'CLEAR') {
      throw new Error(
        'Safety confirmation failed: Check the confirmation box and type CLEAR before wiping existing company data.'
      );
    }
  }

  // STEP 1: VALIDATE & PARSE SQL FIRST (NEVER CLEAR ANYTHING IF INVALID OR UNMAPPED)
  emit(
    1,
    'Validating SQL...',
    `Parsing and validating .sql backup structure for ${comp.name} before modifying any records...`,
    5
  );

  const parsed = parseMysqlDump(sqlContent);
  if (parsed.totalRows === 0) {
    throw new Error('The uploaded .sql file contains no INSERT statements with data rows. No existing data was cleared.');
  }

  let hasMappedRows = false;
  for (const key of parsed.tableOrder) {
    const tbl = parsed.tables.get(key);
    if (!tbl || tbl.rows.length === 0) continue;
    const r = classifyTableRole(tbl.tableName);
    if (r !== 'unknown' && r !== 'system_metadata') {
      hasMappedRows = true;
      break;
    }
  }
  if (!hasMappedRows) {
    throw new Error(
      'Uploaded .sql file contains no recognized VahanLedger/legacy ERP tables with data rows. No existing data was cleared.'
    );
  }

  // Effective duplicate mode inside transaction:
  // In clear_and_fresh mode, all operational & master tables are cleared first, and kept system accounts update cleanly from backup if matched.
  const duplicateMode: DuplicateMode =
    importMode === 'clear_and_fresh' ? 'update' : requestedDuplicateMode;

  const cats = emptyReportCategories();
  const warnings: string[] = [...parsed.parseWarnings];
  const failures: ImportFailureDetail[] = [];

  if (parsed.emptyTables.length > 0) {
    warnings.push(
      `Skipped ${parsed.emptyTables.length} empty table(s): ${parsed.emptyTables.slice(0, 8).join(', ')}.`
    );
  }

  const recordRowFailure = (
    category: ImportCategoryKey,
    table: string,
    rowIndex: number,
    reference: string,
    reason: string
  ) => {
    cats[category].failed++;
    failures.push({ category, table, rowIndex, reference, reason });
    if (abortOnRowFailure) {
      throw new Error(`Import aborted on ${table} row #${rowIndex} (${reference}): ${reason}`);
    }
  };

  let savepointCounter = 0;

  const runInSavepoint = async <T>(
    tx: any,
    category: ImportCategoryKey,
    table: string,
    rowIndex: number,
    reference: string,
    fn: () => Promise<T>
  ): Promise<T | null> => {
    const sp = `sp_leg_${++savepointCounter}`;
    await tx.execute(sql.raw(`SAVEPOINT ${sp}`));
    try {
      const res = await fn();
      await tx.execute(sql.raw(`RELEASE SAVEPOINT ${sp}`));
      return res;
    } catch (err: any) {
      await tx.execute(sql.raw(`ROLLBACK TO SAVEPOINT ${sp}`));
      await tx.execute(sql.raw(`RELEASE SAVEPOINT ${sp}`));
      const msg = err?.message || 'Unexpected database error';
      recordRowFailure(category, table, rowIndex, reference, msg);
      return null;
    }
  };

  await ensureDefaultChartOfAccounts(companyId, {
    zeroBalances: importMode === 'clear_and_fresh',
  });

  let rolledBack = false;
  let clearedSummary: ClearedSummary | undefined;

  try {
    await db.transaction(async (tx) => {
      // ==================== OPTIONAL STEP: CLEAR EXISTING ACTIVE COMPANY DATA ====================
      if (importMode === 'clear_and_fresh') {
        emit(
          2,
          'Clearing existing company data...',
          `Safely clearing operational & master records strictly for ${comp.name} (preserving users, RBAC, settings, Developer Tools & custom reports)...`,
          15
        );

        const delOwnerTrips = await tx
          .delete(ownerStatementTrips)
          .where(eq(ownerStatementTrips.companyId, companyId))
          .returning({ id: ownerStatementTrips.id });
        const delOwnerStmts = await tx
          .delete(ownerStatements)
          .where(eq(ownerStatements.companyId, companyId))
          .returning({ id: ownerStatements.id });

        const delSettleLines = await tx
          .delete(driverSalarySettlementLines)
          .where(eq(driverSalarySettlementLines.companyId, companyId))
          .returning({ id: driverSalarySettlementLines.id });
        const delSettles = await tx
          .delete(driverSalarySettlements)
          .where(eq(driverSalarySettlements.companyId, companyId))
          .returning({ id: driverSalarySettlements.id });

        const delBillItems = await tx
          .delete(freightBillItems)
          .where(eq(freightBillItems.companyId, companyId))
          .returning({ id: freightBillItems.id });
        const delBills = await tx
          .delete(freightBills)
          .where(eq(freightBills.companyId, companyId))
          .returning({ id: freightBills.id });

        await tx
          .delete(purchaseBillPayments)
          .where(eq(purchaseBillPayments.companyId, companyId));
        await tx
          .delete(purchaseBillItems)
          .where(eq(purchaseBillItems.companyId, companyId));
        const delPurchaseBills = await tx
          .delete(purchaseBills)
          .where(eq(purchaseBills.companyId, companyId))
          .returning({ id: purchaseBills.id });

        const delVoucherLines = await tx
          .delete(voucherLines)
          .where(eq(voucherLines.companyId, companyId))
          .returning({ id: voucherLines.id });
        const delVouchers = await tx
          .delete(vouchers)
          .where(eq(vouchers.companyId, companyId))
          .returning({ id: vouchers.id });

        const delDiesel = await tx
          .delete(dieselEntries)
          .where(eq(dieselEntries.companyId, companyId))
          .returning({ id: dieselEntries.id });
        const delExpenses = await tx
          .delete(vehicleExpenses)
          .where(eq(vehicleExpenses.companyId, companyId))
          .returning({ id: vehicleExpenses.id });

        const delLrs = await tx
          .delete(lrs)
          .where(eq(lrs.companyId, companyId))
          .returning({ id: lrs.id });

        const delSalaryRates = await tx
          .delete(vehicleSalaryRates)
          .where(eq(vehicleSalaryRates.companyId, companyId))
          .returning({ id: vehicleSalaryRates.id });
        const delShortageRules = await tx
          .delete(shortageToleranceRules)
          .where(eq(shortageToleranceRules.companyId, companyId))
          .returning({ id: shortageToleranceRules.id });
        const delFreightRates = await tx
          .delete(freightRates)
          .where(eq(freightRates.companyId, companyId))
          .returning({ id: freightRates.id });

        const delDrvAssignments = await tx
          .delete(driverVehicleAssignments)
          .where(eq(driverVehicleAssignments.companyId, companyId))
          .returning({ id: driverVehicleAssignments.id });
        const delVehDocs = await tx
          .delete(vehicleDocuments)
          .where(eq(vehicleDocuments.companyId, companyId))
          .returning({ id: vehicleDocuments.id });
        await tx
          .delete(vehicleOwnerDetails)
          .where(eq(vehicleOwnerDetails.companyId, companyId));

        const delParties = await tx
          .delete(consignorsConsignees)
          .where(eq(consignorsConsignees.companyId, companyId))
          .returning({ id: consignorsConsignees.id });
        const delDrivers = await tx
          .delete(drivers)
          .where(eq(drivers.companyId, companyId))
          .returning({ id: drivers.id });
        const delVehicles = await tx
          .delete(vehicles)
          .where(eq(vehicles.companyId, companyId))
          .returning({ id: vehicles.id });
        const delOwners = await tx
          .delete(vehicleOwners)
          .where(eq(vehicleOwners.companyId, companyId))
          .returning({ id: vehicleOwners.id });
        const delCustomers = await tx
          .delete(customers)
          .where(eq(customers.companyId, companyId))
          .returning({ id: customers.id });
        const delSuppliers = await tx
          .delete(suppliers)
          .where(eq(suppliers.companyId, companyId))
          .returning({ id: suppliers.id });

        // Wipe Stations, Products, Terminals, Tanks, Pumps, Banks, Expense Categories while keeping system Vehicle Types & GST Rates intact
        const delRefs = await tx
          .delete(referenceMasters)
          .where(
            and(
              eq(referenceMasters.companyId, companyId),
              notInArray(referenceMasters.masterType, ['vehicle_type', 'gst_rate'])
            )
          )
          .returning({ id: referenceMasters.id });

        // Wipe operational attachments (custom_module_attachments is a separate table and remains untouched)
        const delDocs = await tx
          .delete(documents)
          .where(eq(documents.companyId, companyId))
          .returning({ id: documents.id });

        // Delete custom/non-system ledger accounts and reset system default accounts to zero opening balance
        const delCustomAccts = await tx
          .delete(accounts)
          .where(and(eq(accounts.companyId, companyId), eq(accounts.isSystem, false)))
          .returning({ id: accounts.id });
        const resetSysAccts = await tx
          .update(accounts)
          .set({ openingBalance: '0.00' })
          .where(and(eq(accounts.companyId, companyId), eq(accounts.isSystem, true)))
          .returning({ id: accounts.id });
        if (resetSysAccts.length === 0) {
          await tx
            .insert(accounts)
            .values(
              DEFAULT_CHART_OF_ACCOUNTS.map((a) => ({
                companyId,
                code: a.code,
                accountName: a.accountName,
                accountGroup: a.accountGroup,
                subType: a.subType,
                openingBalance: '0.00',
                openingSide: a.openingSide,
                isSystem: a.isSystem,
              }))
            )
            .onConflictDoNothing();
        }

        // Reset next-number sequences cleanly before Step 2 advances them from freshly imported LRs/Bills
        await tx
          .update(companies)
          .set({
            lrNextNumber: 1001,
            invoiceNextNumber: 1001,
            purchaseNextNumber: 101,
            updatedAt: new Date(),
          })
          .where(eq(companies.id, companyId));
        comp.lrNextNumber = 1001;
        comp.invoiceNextNumber = 1001;

        const totalCleared =
          delLrs.length +
          delDiesel.length +
          delExpenses.length +
          delBills.length +
          delBillItems.length +
          delVouchers.length +
          delVoucherLines.length +
          delPurchaseBills.length +
          delOwnerStmts.length +
          delOwnerTrips.length +
          delSettles.length +
          delSettleLines.length +
          delSalaryRates.length +
          delFreightRates.length +
          delShortageRules.length +
          delVehicles.length +
          delOwners.length +
          delDrivers.length +
          delDrvAssignments.length +
          delVehDocs.length +
          delCustomers.length +
          delParties.length +
          delSuppliers.length +
          delRefs.length +
          delCustomAccts.length +
          delDocs.length;

        clearedSummary = {
          totalCleared,
          lrs: delLrs.length,
          dieselEntries: delDiesel.length,
          vehicleExpenses: delExpenses.length,
          freightBills: delBills.length,
          freightBillItems: delBillItems.length,
          vouchers: delVouchers.length,
          voucherLines: delVoucherLines.length,
          purchaseBills: delPurchaseBills.length,
          ownerStatements: delOwnerStmts.length,
          ownerStatementTrips: delOwnerTrips.length,
          driverSalarySettlements: delSettles.length,
          driverSalarySettlementLines: delSettleLines.length,
          vehicleSalaryRates: delSalaryRates.length,
          freightRates: delFreightRates.length,
          shortageToleranceRules: delShortageRules.length,
          vehicles: delVehicles.length,
          vehicleOwners: delOwners.length,
          drivers: delDrivers.length,
          driverVehicleAssignments: delDrvAssignments.length,
          vehicleDocuments: delVehDocs.length,
          customers: delCustomers.length,
          consignorsConsignees: delParties.length,
          suppliers: delSuppliers.length,
          referenceMasters: delRefs.length,
          customAccounts: delCustomAccts.length,
          systemAccountsReset: resetSysAccts.length,
          operationalDocuments: delDocs.length,
        };
      }

      // Preload existing company data into memory indexes sequentially on tx (single pg client)
      const exRefs = await tx.select().from(referenceMasters).where(eq(referenceMasters.companyId, companyId));
      const exVehs = await tx.select().from(vehicles).where(eq(vehicles.companyId, companyId));
      const exCusts = await tx.select().from(customers).where(eq(customers.companyId, companyId));
      const exParties = await tx.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, companyId));
      const exDrivers = await tx.select().from(drivers).where(eq(drivers.companyId, companyId));
      const exOwners = await tx.select().from(vehicleOwners).where(eq(vehicleOwners.companyId, companyId));
      const exSuppliers = await tx.select().from(suppliers).where(eq(suppliers.companyId, companyId));
      const exAccounts = await tx.select().from(accounts).where(eq(accounts.companyId, companyId));
      const exRates = await tx.select().from(freightRates).where(eq(freightRates.companyId, companyId));
      const exShortages = await tx.select().from(shortageToleranceRules).where(eq(shortageToleranceRules.companyId, companyId));
      const exSalaryRates = await tx.select().from(vehicleSalaryRates).where(eq(vehicleSalaryRates.companyId, companyId));
      const exLrs = await tx.select().from(lrs).where(eq(lrs.companyId, companyId));
      const exDiesel = await tx.select().from(dieselEntries).where(eq(dieselEntries.companyId, companyId));
      const exExpenses = await tx.select().from(vehicleExpenses).where(eq(vehicleExpenses.companyId, companyId));
      const exVouchers = await tx.select().from(vouchers).where(eq(vouchers.companyId, companyId));
      const exBills = await tx.select().from(freightBills).where(eq(freightBills.companyId, companyId));
      const exSettlements = await tx.select().from(driverSalarySettlements).where(eq(driverSalarySettlements.companyId, companyId));
      const exStatements = await tx.select().from(ownerStatements).where(eq(ownerStatements.companyId, companyId));

      // In-memory lookup registries (updated dynamically as we insert/update)
      const refMap = new Map<string, typeof exRefs[number]>();
      for (const r of exRefs) refMap.set(`${r.masterType}::${r.name.trim().toLowerCase()}`, r);

      const ensureRefMaster = async (
        masterType: string,
        name: string,
        code?: string | null,
        meta?: Record<string, unknown>,
        trackCategory?: ImportCategoryKey,
        modeOverride?: DuplicateMode
      ): Promise<{ id: number; action: 'inserted' | 'updated' | 'skipped' }> => {
        const cleanNm = name.trim();
        const key = `${masterType}::${cleanNm.toLowerCase()}`;
        const existing = refMap.get(key);
        const effMode = modeOverride ?? duplicateMode;
        if (existing) {
          if (effMode === 'update') {
            const [updated] = await tx
              .update(referenceMasters)
              .set({
                code: code !== undefined ? code : existing.code,
                meta: meta ? { ...(existing.meta || {}), ...meta } : existing.meta,
              })
              .where(and(eq(referenceMasters.id, existing.id), eq(referenceMasters.companyId, companyId)))
              .returning();
            if (updated) refMap.set(key, updated);
            if (trackCategory) cats[trackCategory].updated++;
            return { id: existing.id, action: 'updated' };
          }
          if (trackCategory) cats[trackCategory].skipped++;
          return { id: existing.id, action: 'skipped' };
        }
        const [created] = await tx
          .insert(referenceMasters)
          .values({
            companyId,
            masterType,
            name: cleanNm,
            code: code || null,
            meta: meta || {},
            status: 'active',
          })
          .returning();
        refMap.set(key, created);
        if (trackCategory) cats[trackCategory].imported++;
        return { id: created.id, action: 'inserted' };
      };

      const vehByReg = new Map<string, typeof exVehs[number]>();
      const vehByLegacyId = new Map<string, typeof exVehs[number]>();
      for (const v of exVehs) vehByReg.set(v.registrationNumber.toUpperCase(), v);

      const custByName = new Map<string, typeof exCusts[number]>();
      const custByGstin = new Map<string, typeof exCusts[number]>();
      const custByLegacyId = new Map<string, typeof exCusts[number]>();
      for (const c of exCusts) {
        custByName.set(c.customerName.trim().toLowerCase(), c);
        if (c.gstin) custByGstin.set(c.gstin.toUpperCase(), c);
      }

      const partyByName = new Map<string, typeof exParties[number]>();
      const partyByLegacyId = new Map<string, typeof exParties[number]>();
      for (const p of exParties) partyByName.set(p.name.trim().toLowerCase(), p);

      const drvByDl = new Map<string, typeof exDrivers[number]>();
      const drvByName = new Map<string, typeof exDrivers[number]>();
      const drvByLegacyId = new Map<string, typeof exDrivers[number]>();
      for (const d of exDrivers) {
        drvByDl.set(d.licenceNumber.toUpperCase(), d);
        drvByName.set(d.fullName.trim().toLowerCase(), d);
      }

      const ownerByName = new Map<string, typeof exOwners[number]>();
      const ownerByPan = new Map<string, typeof exOwners[number]>();
      const ownerByLegacyId = new Map<string, typeof exOwners[number]>();
      for (const o of exOwners) {
        ownerByName.set(o.ownerName.trim().toLowerCase(), o);
        if (o.pan) ownerByPan.set(o.pan.toUpperCase(), o);
      }

      const supByName = new Map<string, typeof exSuppliers[number]>();
      const supByLegacyId = new Map<string, typeof exSuppliers[number]>();
      for (const s of exSuppliers) supByName.set(s.supplierName.trim().toLowerCase(), s);

      const acctByCode = new Map<string, typeof exAccounts[number]>();
      const acctByName = new Map<string, typeof exAccounts[number]>();
      const acctByLegacyId = new Map<string, typeof exAccounts[number]>();
      for (const a of exAccounts) {
        acctByCode.set(a.code.toUpperCase(), a);
        acctByName.set(a.accountName.trim().toLowerCase(), a);
      }

      const stationByLegacyId = new Map<string, string>();
      const productByLegacyId = new Map<string, string>();
      const terminalByLegacyId = new Map<string, string>();
      const tankByLegacyId = new Map<string, string>();

      const lrByNumber = new Map<string, typeof exLrs[number]>();
      const lrByLegacyId = new Map<string, typeof exLrs[number]>();
      for (const l of exLrs) lrByNumber.set(l.lrNumber.toUpperCase(), l);

      const dieselBySlip = new Map<string, typeof exDiesel[number]>();
      for (const d of exDiesel) {
        if (d.invoiceNumber) dieselBySlip.set(d.invoiceNumber.toUpperCase(), d);
      }

      const expenseByRef = new Map<string, typeof exExpenses[number]>();
      for (const e of exExpenses) {
        if (e.referenceNumber) expenseByRef.set(e.referenceNumber.toUpperCase(), e);
      }

      const voucherByNum = new Map<string, typeof exVouchers[number]>();
      for (const v of exVouchers) voucherByNum.set(v.voucherNumber.toUpperCase(), v);

      const billByKey = new Map<string, typeof exBills[number]>();
      const billByLegacyId = new Map<string, typeof exBills[number]>();
      for (const b of exBills) billByKey.set(`${b.financialYear}::${b.billNumber.toUpperCase()}`, b);

      const settleByNum = new Map<string, typeof exSettlements[number]>();
      const settleByLegacyId = new Map<string, typeof exSettlements[number]>();
      for (const s of exSettlements) settleByNum.set(s.settlementNumber.toUpperCase(), s);

      const stmtByKey = new Map<string, typeof exStatements[number]>();
      const stmtByLegacyId = new Map<string, typeof exStatements[number]>();
      for (const s of exStatements) stmtByKey.set(`${s.financialYear}::${s.statementNumber.toUpperCase()}`, s);

      // ==================== STEP 1: MASTERS ====================
      emit(
        importMode === 'clear_and_fresh' ? 3 : 2,
        'Importing Masters...',
        'Importing Stations, Products, Terminals, Tanks, Vehicles, Customers, Drivers, Owners, Pumps & Accounts...',
        importMode === 'clear_and_fresh' ? 35 : 30
      );

      // 1A. Reference Masters (Stations, Products, Terminals, Tanks)
      const importRefTable = async (
        role: TableRole,
        masterType: string,
        cat: ImportCategoryKey,
        idMap: Map<string, string>
      ) => {
        for (const tbl of getTablesForRole(parsed, role)) {
          for (const row of tbl.rows) {
            cats[cat].found++;
            const name = cleanText(
              pickCol(row.values, [
                'Name',
                'StationName',
                'ProductName',
                'TerminalName',
                'TankName',
                'TankNo',
                'JettyName',
                'CityName',
                'Title',
                'AccountName',
              ])
            );
            const legacyId = getLegacyRecordId(row.values);
            if (!name) {
              recordRowFailure(cat, tbl.tableName, row.rowIndex, legacyId || `Row ${row.rowIndex}`, `Missing ${masterType} name.`);
              continue;
            }
            const code = cleanText(
              pickCol(row.values, ['Code', 'ShortCode', 'StationCode', 'HSN', 'HSNCode', 'TerminalCode', 'TankCode'])
            );
            const stateName = cleanText(pickCol(row.values, ['State', 'StateName']));
            const capacity = cleanText(pickCol(row.values, ['Capacity', 'Volume']));
            const meta: Record<string, unknown> = {};
            if (stateName) meta.state = stateName;
            if (capacity) meta.capacity = capacity;
            if (legacyId) meta.legacyId = legacyId;

            await runInSavepoint(tx, cat, tbl.tableName, row.rowIndex, name, async () => {
              await ensureRefMaster(masterType, name, code, meta, cat);
              if (legacyId) idMap.set(legacyId, name);
            });
          }
        }
      };

      await importRefTable('stations', 'station', 'stations', stationByLegacyId);
      await importRefTable('products', 'product', 'products', productByLegacyId);
      await importRefTable('terminals', 'terminal', 'terminals', terminalByLegacyId);
      await importRefTable('tanks', 'tank', 'tanks', tankByLegacyId);

      // Helper writers for split master entities
      const upsertVehicleOwner = async (
        tblName: string,
        row: ParsedSqlRow,
        fallbackOwnerName?: string | null
      ) => {
        const legacyId = getLegacyRecordId(row.values);
        const ownerName =
          cleanText(pickCol(row.values, ['OwnerName', 'AccountName', 'AcName', 'Name', 'PartyName'])) ||
          fallbackOwnerName;
        if (!ownerName) {
          recordRowFailure('vehicleOwners', tblName, row.rowIndex, legacyId || `Row ${row.rowIndex}`, 'Missing vehicle owner name.');
          return null;
        }
        const pan = cleanUpperCode(pickCol(row.values, ['PAN', 'PanNo', 'PANNo']));
        const gstin = cleanUpperCode(pickCol(row.values, ['GSTIN', 'GSTNo']));
        const companyName = cleanText(pickCol(row.values, ['CompanyName', 'FirmName', 'TradeName']));
        const mobile = cleanMobile(pickCol(row.values, ['Mobile', 'MobileNo', 'Phone', 'ContactNo']));
        const email = cleanText(pickCol(row.values, ['Email', 'EmailId']));
        const address = cleanText(pickCol(row.values, ['Address', 'Address1', 'FullAddress']));
        const city = cleanText(pickCol(row.values, ['City', 'Station', 'Town']));
        const tdsRate = toNumber(pickCol(row.values, ['TDSRate', 'TDSPercent', 'TDS']), 1);
        const commRate = toNumber(pickCol(row.values, ['CommissionRate', 'ServiceChargePercent']), 0);
        const rawOwnType = (cleanText(pickCol(row.values, ['OwnershipType', 'OwnerType'])) || 'attached').toLowerCase();
        const ownershipType = rawOwnType.includes('own')
          ? 'owned'
          : rawOwnType.includes('group')
          ? 'group'
          : rawOwnType.includes('market')
          ? 'market'
          : 'attached';
        const opBal = Math.abs(toNumber(pickCol(row.values, ['OpeningBalance', 'OpBal']), 0));
        const opSide = (cleanText(pickCol(row.values, ['BalanceType', 'DrCr', 'OpeningType'])) || 'cr').toLowerCase().includes('dr')
          ? 'dr'
          : 'cr';

        const existing =
          ownerByName.get(ownerName.toLowerCase()) ||
          (pan ? ownerByPan.get(pan) : undefined);

        if (existing) {
          if (duplicateMode === 'update') {
            const [updated] = await tx
              .update(vehicleOwners)
              .set({
                companyName: companyName ?? existing.companyName,
                ownershipType,
                pan: pan ?? existing.pan,
                gstin: gstin ?? existing.gstin,
                tdsRate: round2(tdsRate).toFixed(2),
                commissionRate: round2(commRate).toFixed(2),
                mobile: mobile || existing.mobile,
                email: email ?? existing.email,
                address: address ?? existing.address,
                city: city ?? existing.city,
                openingBalance: round2(opBal).toFixed(2),
                balanceType: opSide,
                updatedAt: new Date(),
              })
              .where(and(eq(vehicleOwners.id, existing.id), eq(vehicleOwners.companyId, companyId)))
              .returning();
            ownerByName.set(updated.ownerName.trim().toLowerCase(), updated);
            if (updated.pan) ownerByPan.set(updated.pan.toUpperCase(), updated);
            if (legacyId) ownerByLegacyId.set(legacyId, updated);
            cats.vehicleOwners.updated++;
            return updated;
          }
          if (legacyId) ownerByLegacyId.set(legacyId, existing);
          cats.vehicleOwners.skipped++;
          return existing;
        }

        const [created] = await tx
          .insert(vehicleOwners)
          .values({
            companyId,
            ownerName,
            companyName,
            ownershipType,
            pan,
            gstin,
            tdsRate: round2(tdsRate).toFixed(2),
            commissionRate: round2(commRate).toFixed(2),
            mobile,
            email,
            address,
            city,
            openingBalance: round2(opBal).toFixed(2),
            balanceType: opSide,
            status: 'active',
          })
          .returning();

        // Save bank KYC details if included on legacy owner row
        const bankName = cleanText(pickCol(row.values, ['BankName']));
        const acctNo = cleanText(pickCol(row.values, ['BankAccountNo', 'AccountNo', 'AcNo']));
        const ifsc = cleanUpperCode(pickCol(row.values, ['IFSC', 'IFSCCode']));
        if (bankName && acctNo && ifsc) {
          await tx.insert(vehicleOwnerDetails).values({
            companyId,
            ownerId: created.id,
            accountHolderName: ownerName,
            bankName,
            accountNumber: acctNo.replace(/\s+/g, ''),
            ifscCode: ifsc,
            panVerified: Boolean(pan),
            tdsDeclarationSubmitted: tdsRate > 0,
            preferredPaymentMode: 'neft_rtgs',
            status: 'active',
          });
        }

        ownerByName.set(created.ownerName.trim().toLowerCase(), created);
        if (created.pan) ownerByPan.set(created.pan.toUpperCase(), created);
        if (legacyId) ownerByLegacyId.set(legacyId, created);
        cats.vehicleOwners.imported++;
        return created;
      };

      const upsertVehicle = async (tblName: string, row: ParsedSqlRow) => {
        const legacyId = getLegacyRecordId(row.values);
        const reg = cleanUpperCode(
          pickCol(row.values, ['VehicleNo', 'VehNo', 'RegistrationNumber', 'RegistrationNo', 'RegNo', 'TruckNo', 'AccountName', 'Name'])
        );
        if (!reg || reg.length < 4) {
          recordRowFailure('vehicles', tblName, row.rowIndex, reg || legacyId || `Row ${row.rowIndex}`, 'Missing or invalid vehicle registration number.');
          return null;
        }
        const vehicleType =
          cleanText(pickCol(row.values, ['VehicleType', 'VehType', 'BodyType', 'TankerType', 'Model', 'SubType'])) ||
          'Tanker';
        await ensureRefMaster('vehicle_type', vehicleType, vehicleType.slice(0, 12).toUpperCase(), {}, undefined, 'skip');

        const ownerName =
          cleanText(pickCol(row.values, ['OwnerName', 'VehicleOwner', 'Owner', 'OwnerFirm'])) ||
          comp.name;
        const rawOwnType = (cleanText(pickCol(row.values, ['OwnershipType', 'OwnerType'])) || 'owned').toLowerCase();
        const ownershipType = rawOwnType.includes('attach')
          ? 'attached'
          : rawOwnType.includes('market') || rawOwnType.includes('hire')
          ? 'market_hired'
          : 'owned';

        const chassisNumber = cleanUpperCode(pickCol(row.values, ['ChassisNo', 'ChassisNumber']));
        const engineNumber = cleanUpperCode(pickCol(row.values, ['EngineNo', 'EngineNumber']));
        const insuranceExpiry = toIsoDate(pickCol(row.values, ['InsuranceExpiry', 'InsExpiry', 'InsuranceDate']));
        const fitnessExpiry = toIsoDate(pickCol(row.values, ['FitnessExpiry', 'FitExpiry', 'FitnessDate']));
        const permitExpiry = toIsoDate(pickCol(row.values, ['PermitExpiry', 'NPExpiry', 'PermitDate']));
        const pucExpiry = toIsoDate(pickCol(row.values, ['PUCExpiry', 'PucDate']));
        const fastagId = cleanText(pickCol(row.values, ['FastagId', 'FastagNo', 'TagNo']));
        const fastagBank = cleanText(pickCol(row.values, ['FastagBank'])) || 'HDFC Bank';
        const rawFuel = (cleanText(pickCol(row.values, ['FuelType'])) || 'diesel').toLowerCase();
        const fuelType = rawFuel.includes('cng') ? 'cng' : rawFuel.includes('elec') ? 'electric' : 'diesel';
        const capacityMt = toNumber(pickCol(row.values, ['Capacity', 'CapacityMT', 'LoadCapacity']), 0);
        const purchaseDate = toIsoDate(pickCol(row.values, ['PurchaseDate', 'RegDate']));
        const customFields: Record<string, unknown> = {};
        if (legacyId) customFields.legacyRecordNo = legacyId;

        const existing = vehByReg.get(reg);
        if (existing) {
          if (duplicateMode === 'update') {
            const [updated] = await tx
              .update(vehicles)
              .set({
                vehicleType,
                ownerName,
                ownershipType,
                chassisNumber: chassisNumber ?? existing.chassisNumber,
                engineNumber: engineNumber ?? existing.engineNumber,
                insuranceExpiry: insuranceExpiry ?? existing.insuranceExpiry,
                fitnessExpiry: fitnessExpiry ?? existing.fitnessExpiry,
                permitExpiry: permitExpiry ?? existing.permitExpiry,
                pucExpiry: pucExpiry ?? existing.pucExpiry,
                fastagId: fastagId ?? existing.fastagId,
                fastagBank,
                fuelType,
                capacityMt: round2(capacityMt).toFixed(2),
                purchaseDate: purchaseDate ?? existing.purchaseDate,
                customFields: { ...(existing.customFields || {}), ...customFields },
                updatedAt: new Date(),
              })
              .where(and(eq(vehicles.id, existing.id), eq(vehicles.companyId, companyId)))
              .returning();
            vehByReg.set(reg, updated);
            if (legacyId) vehByLegacyId.set(legacyId, updated);
            cats.vehicles.updated++;
            return updated;
          }
          if (legacyId) vehByLegacyId.set(legacyId, existing);
          cats.vehicles.skipped++;
          return existing;
        }

        const [created] = await tx
          .insert(vehicles)
          .values({
            companyId,
            registrationNumber: reg,
            vehicleType,
            ownerName,
            ownershipType,
            chassisNumber,
            engineNumber,
            insuranceExpiry,
            fitnessExpiry,
            permitExpiry,
            pucExpiry,
            fastagId,
            fastagBank,
            fuelType,
            capacityMt: round2(capacityMt).toFixed(2),
            purchaseDate,
            status: 'idle',
            customFields,
          })
          .returning();
        vehByReg.set(reg, created);
        if (legacyId) vehByLegacyId.set(legacyId, created);
        cats.vehicles.imported++;
        return created;
      };

      const upsertCustomer = async (tblName: string, row: ParsedSqlRow) => {
        const legacyId = getLegacyRecordId(row.values);
        const customerName = cleanText(
          pickCol(row.values, ['CustomerName', 'PartyName', 'AccountName', 'AcName', 'Name', 'Title'])
        );
        if (!customerName || customerName.length < 2) {
          recordRowFailure('customers', tblName, row.rowIndex, legacyId || `Row ${row.rowIndex}`, 'Missing customer / party name.');
          return null;
        }
        const companyName =
          cleanText(pickCol(row.values, ['CompanyName', 'FirmName', 'TradeName', 'LegalName'])) || customerName;
        const gstin = cleanUpperCode(pickCol(row.values, ['GSTIN', 'GSTNo', 'GstinNo', 'GSTNumber']));
        const pan = cleanUpperCode(pickCol(row.values, ['PAN', 'PANNo', 'PanNumber']));
        const address = cleanText(pickCol(row.values, ['Address', 'Address1', 'StreetAddress', 'OfficeAddress']));
        const billingAddress =
          cleanText(pickCol(row.values, ['BillingAddress', 'BillAddress'])) || address;
        const state = cleanText(pickCol(row.values, ['State', 'StateName', 'PlaceOfSupply']));
        const contactPerson = cleanText(pickCol(row.values, ['ContactPerson', 'Attn', 'PersonName']));
        const mobile = cleanMobile(pickCol(row.values, ['Mobile', 'MobileNo', 'Phone', 'ContactNo', 'PhoneNo']));
        const email = cleanText(pickCol(row.values, ['Email', 'EmailId', 'MailId']));
        const paymentTermsDays = Math.max(
          0,
          Math.min(365, Math.round(toNumber(pickCol(row.values, ['CreditDays', 'PaymentTermsDays', 'DueDays']), 30)))
        );
        const creditLimit = toNumber(pickCol(row.values, ['CreditLimit']), 0);
        const openingBalance = Math.abs(toNumber(pickCol(row.values, ['OpeningBalance', 'OpBal']), 0));
        const balanceType = (cleanText(pickCol(row.values, ['BalanceType', 'DrCr', 'OpeningType'])) || 'dr')
          .toLowerCase()
          .includes('cr')
          ? 'cr'
          : 'dr';

        const customFields: Record<string, unknown> = {};
        if (legacyId) customFields.legacyRecordNo = legacyId;
        if (state) customFields.state = state;

        const existing =
          custByName.get(customerName.toLowerCase()) ||
          (gstin ? custByGstin.get(gstin) : undefined);

        if (existing) {
          if (duplicateMode === 'update') {
            const [updated] = await tx
              .update(customers)
              .set({
                companyName,
                gstin: gstin ?? existing.gstin,
                pan: pan ?? existing.pan,
                address: address ?? existing.address,
                billingAddress: billingAddress ?? existing.billingAddress,
                state: state ?? existing.state,
                contactPerson: contactPerson ?? existing.contactPerson,
                mobile: mobile || existing.mobile,
                email: email ?? existing.email,
                paymentTermsDays,
                creditLimit: round2(creditLimit).toFixed(2),
                openingBalance: round2(openingBalance).toFixed(2),
                balanceType,
                customFields: { ...(existing.customFields || {}), ...customFields },
                updatedAt: new Date(),
              })
              .where(and(eq(customers.id, existing.id), eq(customers.companyId, companyId)))
              .returning();
            custByName.set(updated.customerName.trim().toLowerCase(), updated);
            if (updated.gstin) custByGstin.set(updated.gstin.toUpperCase(), updated);
            if (legacyId) custByLegacyId.set(legacyId, updated);
            cats.customers.updated++;
            return updated;
          }
          if (legacyId) custByLegacyId.set(legacyId, existing);
          cats.customers.skipped++;
          return existing;
        }

        const [created] = await tx
          .insert(customers)
          .values({
            companyId,
            customerName,
            companyName,
            gstin,
            pan,
            address,
            billingAddress,
            state,
            contactPerson,
            mobile,
            email,
            paymentTermsDays,
            creditLimit: round2(creditLimit).toFixed(2),
            openingBalance: round2(openingBalance).toFixed(2),
            balanceType,
            status: 'active',
            customFields,
            createdBy: userId,
          })
          .returning();
        custByName.set(created.customerName.trim().toLowerCase(), created);
        if (created.gstin) custByGstin.set(created.gstin.toUpperCase(), created);
        if (legacyId) custByLegacyId.set(legacyId, created);
        cats.customers.imported++;
        return created;
      };

      const upsertParty = async (
        tblName: string,
        row: ParsedSqlRow,
        defaultPartyType: 'consignor' | 'consignee' | 'both' = 'both'
      ) => {
        const legacyId = getLegacyRecordId(row.values);
        const name = cleanText(
          pickCol(row.values, ['Name', 'PartyName', 'AccountName', 'AcName', 'ConsignorName', 'ConsigneeName'])
        );
        if (!name || name.length < 2) {
          recordRowFailure('parties', tblName, row.rowIndex, legacyId || `Row ${row.rowIndex}`, 'Missing consignor/consignee name.');
          return null;
        }
        const rawPt = (cleanText(pickCol(row.values, ['PartyType', 'AccountType', 'Type'])) || '').toLowerCase();
        const partyType: 'consignor' | 'consignee' | 'both' =
          rawPt.includes('consignor') && !rawPt.includes('consignee')
            ? 'consignor'
            : rawPt.includes('consignee') && !rawPt.includes('consignor')
            ? 'consignee'
            : defaultPartyType;
        const gstin = cleanUpperCode(pickCol(row.values, ['GSTIN', 'GSTNo']));
        const address = cleanText(pickCol(row.values, ['Address', 'Address1']));
        const city = cleanText(pickCol(row.values, ['City', 'Station', 'State']));
        const contactPerson = cleanText(pickCol(row.values, ['ContactPerson']));
        const mobile = cleanText(pickCol(row.values, ['Mobile', 'MobileNo', 'Phone']));
        const linkedCustId = cleanText(pickCol(row.values, ['LinkedCustomerId', 'CustomerId']));
        const linkedCustomerId = linkedCustId ? custByLegacyId.get(linkedCustId)?.id ?? null : null;
        const customFields: Record<string, unknown> = {};
        if (legacyId) customFields.legacyRecordNo = legacyId;

        const existing = partyByName.get(name.toLowerCase());
        if (existing) {
          if (duplicateMode === 'update') {
            const [updated] = await tx
              .update(consignorsConsignees)
              .set({
                partyType,
                gstin: gstin ?? existing.gstin,
                address: address ?? existing.address,
                city: city ?? existing.city,
                contactPerson: contactPerson ?? existing.contactPerson,
                mobile: mobile ?? existing.mobile,
                linkedCustomerId: linkedCustomerId ?? existing.linkedCustomerId,
                customFields: { ...(existing.customFields || {}), ...customFields },
              })
              .where(
                and(eq(consignorsConsignees.id, existing.id), eq(consignorsConsignees.companyId, companyId))
              )
              .returning();
            partyByName.set(updated.name.trim().toLowerCase(), updated);
            if (legacyId) partyByLegacyId.set(legacyId, updated);
            cats.parties.updated++;
            return updated;
          }
          if (legacyId) partyByLegacyId.set(legacyId, existing);
          cats.parties.skipped++;
          return existing;
        }

        const [created] = await tx
          .insert(consignorsConsignees)
          .values({
            companyId,
            partyType,
            name,
            gstin,
            address,
            city,
            contactPerson,
            mobile,
            linkedCustomerId,
            billingMode: 'billed_to_customer',
            status: 'active',
            customFields,
          })
          .returning();
        partyByName.set(created.name.trim().toLowerCase(), created);
        if (legacyId) partyByLegacyId.set(legacyId, created);
        cats.parties.imported++;
        return created;
      };

      const upsertDriver = async (tblName: string, row: ParsedSqlRow) => {
        const legacyId = getLegacyRecordId(row.values);
        const fullName = cleanText(
          pickCol(row.values, ['DriverName', 'FullName', 'AccountName', 'AcName', 'Name'])
        );
        if (!fullName || fullName.length < 2) {
          recordRowFailure('drivers', tblName, row.rowIndex, legacyId || `Row ${row.rowIndex}`, 'Missing driver name.');
          return null;
        }
        const fatherName =
          cleanText(pickCol(row.values, ['FatherName', 'S_o', 'FathersName', 'CareOf', 'ParentName'])) ||
          'Not Provided';
        const mobile = cleanMobile(pickCol(row.values, ['Mobile', 'MobileNo', 'Phone', 'ContactNo']));
        const address = cleanText(pickCol(row.values, ['Address', 'Address1', 'PermanentAddress']));
        const dateOfBirth = toIsoDate(pickCol(row.values, ['DOB', 'DateOfBirth', 'BirthDate']));
        const rawDl = cleanUpperCode(
          pickCol(row.values, ['LicenceNo', 'LicenseNo', 'DLNo', 'DrivingLicence', 'DrivingLicenseNo'])
        );
        const licenceNumber =
          rawDl && rawDl.length >= 4
            ? rawDl
            : `LEG-DL-${legacyId || row.rowIndex}-${normalizeCode(fullName).slice(0, 6) || 'DRV'}`;
        const licenceExpiry = toIsoDate(
          pickCol(row.values, ['LicenceExpiry', 'LicenseExpiry', 'DLExpiry', 'LicenceExpDate', 'DLExpDate'])
        );
        const hazardousLicenceNumber = cleanUpperCode(
          pickCol(row.values, ['HazardousLicenceNo', 'HazardousLicence', 'HazLicenceNo', 'HazLicence'])
        );
        const hazardousLicenceExpiry = toIsoDate(
          pickCol(row.values, ['HazardousLicenceExpiry', 'HazLicenceExpiry', 'HazardousExpiry', 'HazExpDate'])
        );
        const chLicenceNumber = cleanUpperCode(
          pickCol(row.values, ['ChLicenceNo', 'ChLicence', 'CHLicenceNo', 'CleanerLicenceNo'])
        );
        const chLicenceExpiry = toIsoDate(
          pickCol(row.values, ['ChLicenceExpiry', 'CHLicenceExpiry', 'ChExpDate'])
        );
        const joiningDate = toIsoDate(pickCol(row.values, ['JoiningDate', 'DOJ', 'JoinDate']));
        const openingBalance = toNumber(pickCol(row.values, ['OpeningBalance', 'OpBal']), 0);
        const salaryRate = toNumber(pickCol(row.values, ['SalaryRate', 'DailyRate', 'Rate']), 0);
        const notesParts = [
          hazardousLicenceNumber ? `Haz DL: ${hazardousLicenceNumber}` : null,
          hazardousLicenceExpiry ? `Haz Exp: ${hazardousLicenceExpiry}` : null,
          chLicenceNumber ? `Ch Lic: ${chLicenceNumber}` : null,
          chLicenceExpiry ? `Ch Exp: ${chLicenceExpiry}` : null,
          dateOfBirth ? `DOB: ${dateOfBirth}` : null,
        ].filter(Boolean);
        const documentNotes =
          cleanText(pickCol(row.values, ['Remarks', 'Notes', 'DocumentNotes'])) ||
          (notesParts.length > 0 ? notesParts.join(' · ') : null);

        const customFields: Record<string, unknown> = {};
        if (legacyId) customFields.legacyRecordNo = legacyId;
        if (dateOfBirth) customFields.dateOfBirth = dateOfBirth;
        if (hazardousLicenceNumber) customFields.hazardousLicenceNumber = hazardousLicenceNumber;
        if (hazardousLicenceExpiry) customFields.hazardousLicenceExpiry = hazardousLicenceExpiry;
        if (chLicenceNumber) customFields.chLicenceNumber = chLicenceNumber;
        if (chLicenceExpiry) customFields.chLicenceExpiry = chLicenceExpiry;

        const existing =
          drvByDl.get(licenceNumber) || drvByName.get(fullName.toLowerCase());

        if (existing) {
          if (duplicateMode === 'update') {
            const [updated] = await tx
              .update(drivers)
              .set({
                fatherName: fatherName !== 'Not Provided' ? fatherName : existing.fatherName,
                mobile: mobile !== '0000000000' ? mobile : existing.mobile,
                address: address ?? existing.address,
                dateOfBirth: dateOfBirth ?? existing.dateOfBirth,
                licenceExpiry: licenceExpiry ?? existing.licenceExpiry,
                hazardousLicenceNumber: hazardousLicenceNumber ?? existing.hazardousLicenceNumber,
                hazardousLicenceExpiry: hazardousLicenceExpiry ?? existing.hazardousLicenceExpiry,
                chLicenceNumber: chLicenceNumber ?? existing.chLicenceNumber,
                chLicenceExpiry: chLicenceExpiry ?? existing.chLicenceExpiry,
                joiningDate: joiningDate ?? existing.joiningDate,
                openingBalance: round2(openingBalance).toFixed(2),
                salaryRate: salaryRate > 0 ? round2(salaryRate).toFixed(2) : existing.salaryRate,
                documentNotes: documentNotes ?? existing.documentNotes,
                customFields: { ...(existing.customFields || {}), ...customFields },
              })
              .where(and(eq(drivers.id, existing.id), eq(drivers.companyId, companyId)))
              .returning();
            drvByDl.set(updated.licenceNumber.toUpperCase(), updated);
            drvByName.set(updated.fullName.trim().toLowerCase(), updated);
            if (legacyId) drvByLegacyId.set(legacyId, updated);
            cats.drivers.updated++;
            return updated;
          }
          if (legacyId) drvByLegacyId.set(legacyId, existing);
          cats.drivers.skipped++;
          return existing;
        }

        const [created] = await tx
          .insert(drivers)
          .values({
            companyId,
            fullName,
            fatherName,
            mobile,
            address,
            dateOfBirth,
            licenceNumber,
            licenceExpiry,
            hazardousLicenceNumber,
            hazardousLicenceExpiry,
            chLicenceNumber,
            chLicenceExpiry,
            joiningDate,
            salaryType: salaryRate > 0 ? 'per_day' : 'per_trip',
            salaryRate: round2(salaryRate).toFixed(2),
            openingBalance: round2(Math.abs(openingBalance)).toFixed(2),
            advanceBalance: '0.00',
            documentNotes,
            status: 'active',
            customFields,
          })
          .returning();
        drvByDl.set(created.licenceNumber.toUpperCase(), created);
        drvByName.set(created.fullName.trim().toLowerCase(), created);
        if (legacyId) drvByLegacyId.set(legacyId, created);
        cats.drivers.imported++;
        return created;
      };

      const upsertPump = async (tblName: string, row: ParsedSqlRow) => {
        const legacyId = getLegacyRecordId(row.values);
        const pumpName = cleanText(
          pickCol(row.values, ['PumpName', 'SupplierName', 'AccountName', 'AcName', 'Name', 'CardName'])
        );
        if (!pumpName || pumpName.length < 2) {
          recordRowFailure('pumps', tblName, row.rowIndex, legacyId || `Row ${row.rowIndex}`, 'Missing pump or card account name.');
          return null;
        }
        const cardNo = cleanText(pickCol(row.values, ['CardNo', 'PumpCardNo', 'FuelCardNo', 'Code']));
        const gstin = cleanUpperCode(pickCol(row.values, ['GSTIN', 'GSTNo']));
        const address = cleanText(pickCol(row.values, ['Address', 'Address1', 'Location']));
        const contactPerson = cleanText(pickCol(row.values, ['ContactPerson'])) || (cardNo ? `Card: ${cardNo}` : null);
        const mobile = cleanMobile(pickCol(row.values, ['Mobile', 'MobileNo', 'Phone']));
        const opBal = Math.abs(toNumber(pickCol(row.values, ['OpeningBalance', 'OpBal']), 0));
        const customFields: Record<string, unknown> = {};
        if (legacyId) customFields.legacyRecordNo = legacyId;
        if (cardNo) customFields.cardNumber = cardNo;

        await ensureRefMaster(
          'pump',
          pumpName,
          cardNo || null,
          { legacyId, cardNumber: cardNo || undefined, address },
          undefined,
          duplicateMode
        );

        const existing = supByName.get(pumpName.toLowerCase());
        if (existing) {
          if (duplicateMode === 'update') {
            const [updated] = await tx
              .update(suppliers)
              .set({
                gstin: gstin ?? existing.gstin,
                address: address ?? existing.address,
                contactPerson: contactPerson ?? existing.contactPerson,
                mobile: mobile !== '0000000000' ? mobile : existing.mobile,
                openingBalance: round2(opBal).toFixed(2),
                customFields: { ...(existing.customFields || {}), ...customFields },
              })
              .where(and(eq(suppliers.id, existing.id), eq(suppliers.companyId, companyId)))
              .returning();
            supByName.set(updated.supplierName.trim().toLowerCase(), updated);
            if (legacyId) supByLegacyId.set(legacyId, updated);
            cats.pumps.updated++;
            return updated;
          }
          if (legacyId) supByLegacyId.set(legacyId, existing);
          cats.pumps.skipped++;
          return existing;
        }

        const [created] = await tx
          .insert(suppliers)
          .values({
            companyId,
            supplierName: pumpName,
            supplierType: 'fuel_pump',
            gstin,
            address,
            contactPerson,
            mobile,
            openingBalance: round2(opBal).toFixed(2),
            balanceType: 'cr',
            status: 'active',
            customFields,
          })
          .returning();
        supByName.set(created.supplierName.trim().toLowerCase(), created);
        if (legacyId) supByLegacyId.set(legacyId, created);
        cats.pumps.imported++;
        return created;
      };

      const upsertBankOrAccount = async (
        tblName: string,
        row: ParsedSqlRow,
        kind: 'bank' | 'expenseAccounts'
      ) => {
        const legacyId = getLegacyRecordId(row.values);
        const accountName = cleanText(
          pickCol(row.values, ['AccountName', 'AcName', 'BankName', 'LedgerName', 'Name', 'HeadName'])
        );
        const catKey: ImportCategoryKey = kind === 'bank' ? 'banks' : 'expenseAccounts';
        if (!accountName || accountName.length < 2) {
          recordRowFailure(catKey, tblName, row.rowIndex, legacyId || `Row ${row.rowIndex}`, 'Missing bank or account ledger name.');
          return null;
        }

        const rawType = (cleanText(pickCol(row.values, ['AccountType', 'AcType', 'GroupName', 'Type'])) || '').toLowerCase();
        const isBank = kind === 'bank' || rawType.includes('bank');
        const isCash = rawType.includes('cash');
        const isIncome = rawType.includes('income') || rawType.includes('revenue');
        const isLiability = rawType.includes('liab') || rawType.includes('creditor') || rawType.includes('loan');

        const accountGroup = isBank || isCash
          ? 'Asset'
          : isIncome
          ? 'Income'
          : isLiability
          ? 'Liability'
          : 'Expense';
        const subType = isBank
          ? 'Bank'
          : isCash
          ? 'Cash'
          : isIncome
          ? 'DirectIncome'
          : rawType.includes('direct')
          ? 'DirectExpense'
          : 'IndirectExpense';

        const opBal = Math.abs(toNumber(pickCol(row.values, ['OpeningBalance', 'OpBal']), 0));
        const opSideRaw = cleanText(pickCol(row.values, ['BalanceType', 'DrCr', 'OpeningType']));
        const openingSide = opSideRaw
          ? opSideRaw.toLowerCase().includes('cr')
            ? 'Cr'
            : 'Dr'
          : accountGroup === 'Income' || accountGroup === 'Liability'
          ? 'Cr'
          : 'Dr';

        const ifsc = cleanUpperCode(pickCol(row.values, ['IFSC', 'IFSCCode', 'BranchCode', 'Code']));
        const bankAcNo = cleanText(pickCol(row.values, ['AccountNo', 'BankAccountNo', 'AcNo']));
        const refType = isBank ? 'bank' : accountGroup === 'Expense' ? 'expense_category' : 'account';

        await ensureRefMaster(
          refType,
          accountName,
          ifsc || bankAcNo || null,
          { legacyId, bankAccountNo: bankAcNo || undefined },
          undefined,
          duplicateMode
        );

        const rawCode =
          cleanUpperCode(pickCol(row.values, ['LedgerCode', 'AccountCode', 'AcCode', 'Code'])) ||
          `LEG${legacyId || row.rowIndex}`.slice(0, 18);

        const existing = acctByName.get(accountName.toLowerCase()) || acctByCode.get(rawCode);
        if (existing) {
          if (duplicateMode === 'update') {
            const [updated] = await tx
              .update(accounts)
              .set({
                accountName,
                accountGroup: existing.isSystem ? existing.accountGroup : accountGroup,
                subType,
                openingBalance: round2(opBal).toFixed(2),
                openingSide,
              })
              .where(and(eq(accounts.id, existing.id), eq(accounts.companyId, companyId)))
              .returning();
            acctByCode.set(updated.code.toUpperCase(), updated);
            acctByName.set(updated.accountName.trim().toLowerCase(), updated);
            if (legacyId) acctByLegacyId.set(legacyId, updated);
            cats[catKey].updated++;
            return updated;
          }
          if (legacyId) acctByLegacyId.set(legacyId, existing);
          cats[catKey].skipped++;
          return existing;
        }

        // Ensure unique ledger code
        let uniqueCode = rawCode;
        let suffix = 1;
        while (acctByCode.has(uniqueCode)) {
          uniqueCode = `${rawCode.slice(0, 14)}_${suffix++}`;
        }

        const [created] = await tx
          .insert(accounts)
          .values({
            companyId,
            code: uniqueCode,
            accountName,
            accountGroup,
            subType,
            openingBalance: round2(opBal).toFixed(2),
            openingSide,
            isSystem: false,
            customFields: legacyId ? { legacyRecordNo: legacyId, bankAccountNo: bankAcNo || undefined } : {},
          })
          .returning();
        acctByCode.set(created.code.toUpperCase(), created);
        acctByName.set(created.accountName.trim().toLowerCase(), created);
        if (legacyId) acctByLegacyId.set(legacyId, created);
        cats[catKey].imported++;
        return created;
      };

      // 1B. Dedicated Master Tables (if present separately)
      for (const tbl of getTablesForRole(parsed, 'vehicle_owners')) {
        for (const row of tbl.rows) {
          cats.vehicleOwners.found++;
          const label = cleanText(pickCol(row.values, ['OwnerName', 'Name'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'vehicleOwners', tbl.tableName, row.rowIndex, label, () =>
            upsertVehicleOwner(tbl.tableName, row)
          );
        }
      }
      for (const tbl of getTablesForRole(parsed, 'vehicles')) {
        for (const row of tbl.rows) {
          cats.vehicles.found++;
          const label = cleanText(pickCol(row.values, ['VehicleNo', 'RegistrationNumber', 'Name'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'vehicles', tbl.tableName, row.rowIndex, label, () =>
            upsertVehicle(tbl.tableName, row)
          );
        }
      }
      for (const tbl of getTablesForRole(parsed, 'customers')) {
        for (const row of tbl.rows) {
          cats.customers.found++;
          const label = cleanText(pickCol(row.values, ['CustomerName', 'AccountName', 'Name'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'customers', tbl.tableName, row.rowIndex, label, () =>
            upsertCustomer(tbl.tableName, row)
          );
        }
      }
      for (const tbl of getTablesForRole(parsed, 'parties')) {
        for (const row of tbl.rows) {
          cats.parties.found++;
          const label = cleanText(pickCol(row.values, ['Name', 'PartyName'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'parties', tbl.tableName, row.rowIndex, label, () =>
            upsertParty(tbl.tableName, row)
          );
        }
      }
      for (const tbl of getTablesForRole(parsed, 'drivers')) {
        for (const row of tbl.rows) {
          cats.drivers.found++;
          const label = cleanText(pickCol(row.values, ['DriverName', 'FullName', 'Name'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'drivers', tbl.tableName, row.rowIndex, label, () =>
            upsertDriver(tbl.tableName, row)
          );
        }
      }
      for (const tbl of getTablesForRole(parsed, 'pumps')) {
        for (const row of tbl.rows) {
          cats.pumps.found++;
          const label = cleanText(pickCol(row.values, ['PumpName', 'SupplierName', 'Name'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'pumps', tbl.tableName, row.rowIndex, label, () =>
            upsertPump(tbl.tableName, row)
          );
        }
      }
      for (const tbl of getTablesForRole(parsed, 'banks')) {
        for (const row of tbl.rows) {
          cats.banks.found++;
          const label = cleanText(pickCol(row.values, ['BankName', 'AccountName', 'Name'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'banks', tbl.tableName, row.rowIndex, label, () =>
            upsertBankOrAccount(tbl.tableName, row, 'bank')
          );
        }
      }
      for (const tbl of getTablesForRole(parsed, 'expense_accounts')) {
        for (const row of tbl.rows) {
          cats.expenseAccounts.found++;
          const label = cleanText(pickCol(row.values, ['AccountName', 'Name'])) || `Row ${row.rowIndex}`;
          await runInSavepoint(tx, 'expenseAccounts', tbl.tableName, row.rowIndex, label, () =>
            upsertBankOrAccount(tbl.tableName, row, 'expenseAccounts')
          );
        }
      }

      // 1C. Split Unified Master Table (`tblmainmaster`)
      for (const tbl of getTablesForRole(parsed, 'main_master')) {
        for (const row of tbl.rows) {
          const bucket = classifyMainMasterRow(row.values);
          cats[bucket].found++;
          const label =
            cleanText(pickCol(row.values, ['AccountName', 'AcName', 'Name', 'VehicleNo', 'DriverName'])) ||
            `Row ${row.rowIndex}`;

          await runInSavepoint(tx, bucket, tbl.tableName, row.rowIndex, label, async () => {
            switch (bucket) {
              case 'vehicleOwners':
                return upsertVehicleOwner(tbl.tableName, row);
              case 'vehicles':
                return upsertVehicle(tbl.tableName, row);
              case 'customers':
                return upsertCustomer(tbl.tableName, row);
              case 'parties':
                return upsertParty(tbl.tableName, row);
              case 'drivers':
                return upsertDriver(tbl.tableName, row);
              case 'pumps':
                return upsertPump(tbl.tableName, row);
              case 'banks':
                return upsertBankOrAccount(tbl.tableName, row, 'bank');
              case 'expenseAccounts':
                return upsertBankOrAccount(tbl.tableName, row, 'expenseAccounts');
            }
          });
        }
      }

      // ==================== RESOLUTION HELPERS FOR STEPS 2-4 ====================
      const resolveCustomer = (
        idVal: SqlCellValue,
        nameVal: SqlCellValue
      ): typeof exCusts[number] | undefined => {
        const lid = cleanText(idVal);
        if (lid && custByLegacyId.has(lid)) return custByLegacyId.get(lid);
        const nm = cleanText(nameVal);
        if (nm) return custByName.get(nm.toLowerCase());
        return undefined;
      };

      const resolveVehicle = (
        idVal: SqlCellValue,
        regVal: SqlCellValue
      ): typeof exVehs[number] | undefined => {
        const lid = cleanText(idVal);
        if (lid && vehByLegacyId.has(lid)) return vehByLegacyId.get(lid);
        const reg = cleanUpperCode(regVal);
        if (reg) return vehByReg.get(reg);
        return undefined;
      };

      const resolveDriver = (
        idVal: SqlCellValue,
        nameVal: SqlCellValue,
        dlVal?: SqlCellValue
      ): typeof exDrivers[number] | undefined => {
        const lid = cleanText(idVal);
        if (lid && drvByLegacyId.has(lid)) return drvByLegacyId.get(lid);
        const dl = dlVal ? cleanUpperCode(dlVal) : null;
        if (dl && drvByDl.has(dl)) return drvByDl.get(dl);
        const nm = cleanText(nameVal);
        if (nm) return drvByName.get(nm.toLowerCase());
        return undefined;
      };

      const resolveOwner = (
        idVal: SqlCellValue,
        nameVal: SqlCellValue
      ): typeof exOwners[number] | undefined => {
        const lid = cleanText(idVal);
        if (lid && ownerByLegacyId.has(lid)) return ownerByLegacyId.get(lid);
        const nm = cleanText(nameVal);
        if (nm) return ownerByName.get(nm.toLowerCase());
        return undefined;
      };

      const resolveStation = (idVal: SqlCellValue, nameVal: SqlCellValue): string => {
        const nm = cleanText(nameVal);
        if (nm) return nm;
        const lid = cleanText(idVal);
        if (lid && stationByLegacyId.has(lid)) return stationByLegacyId.get(lid)!;
        return '';
      };

      const resolveProduct = (idVal: SqlCellValue, nameVal: SqlCellValue): string => {
        const nm = cleanText(nameVal);
        if (nm) return nm;
        const lid = cleanText(idVal);
        if (lid && productByLegacyId.has(lid)) return productByLegacyId.get(lid)!;
        return '';
      };

      const resolvePartyOrAutoCreate = async (
        idVal: SqlCellValue,
        nameVal: SqlCellValue,
        partyType: 'consignor' | 'consignee' | 'both'
      ): Promise<typeof exParties[number] | null> => {
        const lid = cleanText(idVal);
        if (lid && partyByLegacyId.has(lid)) return partyByLegacyId.get(lid)!;
        let nm = cleanText(nameVal);
        if (!nm && lid && custByLegacyId.has(lid)) {
          nm = custByLegacyId.get(lid)!.customerName;
        }
        if (!nm || nm.length < 2) return null;
        const existing = partyByName.get(nm.toLowerCase());
        if (existing) return existing;
        const [created] = await tx
          .insert(consignorsConsignees)
          .values({
            companyId,
            partyType,
            name: nm,
            billingMode: 'billed_to_customer',
            status: 'active',
          })
          .returning();
        partyByName.set(created.name.trim().toLowerCase(), created);
        if (lid) partyByLegacyId.set(lid, created);
        return created;
      };

      // ==================== STEP 2: FREIGHT RATES & SHORTAGE TOLERANCE RULES ====================
      emit(
        importMode === 'clear_and_fresh' ? 4 : 3,
        'Importing Rates, Rules & Core Operations...',
        'Importing Billing Freight Rates, Shortage Tolerance Rules & Vehicle Salary Rates...',
        importMode === 'clear_and_fresh' ? 55 : 50
      );

      for (const tbl of getTablesForRole(parsed, 'freight_rates')) {
        for (const row of tbl.rows) {
          cats.freightRates.found++;
          const cust = resolveCustomer(
            pickCol(row.values, ['PartyId', 'CustomerId', 'AcId']),
            pickCol(row.values, ['PartyName', 'CustomerName', 'AccountName'])
          );
          const productName =
            resolveProduct(
              pickCol(row.values, ['ProductId', 'MaterialId']),
              pickCol(row.values, ['ProductName', 'Product', 'MaterialName'])
            ) || 'General Cargo';
          const fromStation = resolveStation(
            pickCol(row.values, ['FromStationId', 'LoadingStationId']),
            pickCol(row.values, ['FromStation', 'LoadingStation', 'Source'])
          );
          const toStation = resolveStation(
            pickCol(row.values, ['ToStationId', 'DestinationStationId', 'UnloadingStationId']),
            pickCol(row.values, ['ToStation', 'DestinationStation', 'Destination'])
          );
          const refLabel = `${cust?.customerName || 'Unknown'} (${fromStation}->${toStation})`;
          if (!cust) {
            recordRowFailure('freightRates', tbl.tableName, row.rowIndex, refLabel, 'Linked customer / party was not found.');
            continue;
          }
          if (!fromStation || !toStation) {
            recordRowFailure('freightRates', tbl.tableName, row.rowIndex, refLabel, 'From Station and To Station are required for Freight Rate.');
            continue;
          }

          const rateAmount = toNumber(pickCol(row.values, ['Rate', 'FreightRate', 'RateAmount', 'BillingRate']), 0);
          const driverSalaryRate = toNumber(pickCol(row.values, ['DriverSalaryRate', 'SalaryRate', 'DriverRate']), 0);
          const rawBasis = (cleanText(pickCol(row.values, ['RateBasis', 'Basis', 'RateType'])) || 'per_mt').toLowerCase();
          const rateBasis = rawBasis.includes('trip') ? 'per_trip' : rawBasis.includes('km') ? 'per_km' : 'per_mt';
          const effectiveFrom = toIsoDate(pickCol(row.values, ['EffectiveFrom', 'WEF', 'WEFDate', 'FromDate']));

          await runInSavepoint(tx, 'freightRates', tbl.tableName, row.rowIndex, refLabel, async () => {
            await ensureRefMaster('station', fromStation, null, {}, undefined, 'skip');
            await ensureRefMaster('station', toStation, null, {}, undefined, 'skip');
            await ensureRefMaster('product', productName, null, {}, undefined, 'skip');

            const existing = exRates.find(
              (r) =>
                r.customerId === cust.id &&
                r.fromStation.toLowerCase() === fromStation.toLowerCase() &&
                r.toStation.toLowerCase() === toStation.toLowerCase() &&
                r.productName.toLowerCase() === productName.toLowerCase() &&
                (r.effectiveFrom || '') === (effectiveFrom || '')
            );
            if (existing) {
              if (duplicateMode === 'update') {
                await tx
                  .update(freightRates)
                  .set({
                    rateBasis,
                    rateAmount: round2(rateAmount).toFixed(2),
                    driverSalaryRate: round2(driverSalaryRate).toFixed(2),
                    effectiveFrom,
                  })
                  .where(and(eq(freightRates.id, existing.id), eq(freightRates.companyId, companyId)));
                cats.freightRates.updated++;
              } else {
                cats.freightRates.skipped++;
              }
              return;
            }
            const [created] = await tx
              .insert(freightRates)
              .values({
                companyId,
                customerId: cust.id,
                productName,
                fromStation,
                toStation,
                rateBasis,
                rateAmount: round2(rateAmount).toFixed(2),
                driverSalaryRate: round2(driverSalaryRate).toFixed(2),
                effectiveFrom,
                status: 'active',
              })
              .returning();
            exRates.push(created);
            cats.freightRates.imported++;
          });
        }
      }

      for (const tbl of getTablesForRole(parsed, 'shortage_rules')) {
        for (const row of tbl.rows) {
          cats.shortageRules.found++;
          const cust = resolveCustomer(
            pickCol(row.values, ['PartyId', 'CustomerId', 'PartyCustomerId']),
            pickCol(row.values, ['PartyName', 'CustomerName'])
          );
          const partyName = cust?.customerName || cleanText(pickCol(row.values, ['PartyName', 'CustomerName']));
          const fromStation = resolveStation(
            pickCol(row.values, ['FromStationId']),
            pickCol(row.values, ['FromStation', 'LoadingStation'])
          );
          const toStation = resolveStation(
            pickCol(row.values, ['ToStationId']),
            pickCol(row.values, ['ToStation', 'DestinationStation'])
          );
          const productName = resolveProduct(
            pickCol(row.values, ['ProductId']),
            pickCol(row.values, ['ProductName', 'Product'])
          );
          const effectiveFrom =
            toIsoDate(pickCol(row.values, ['WEF', 'EffectiveFrom', 'EffectiveDate', 'FromDate'])) || '2024-04-01';
          const refLabel = `${partyName || 'All Parties'} ${fromStation}->${toStation} (${productName || 'Product'})`;

          if (!fromStation || !toStation || !productName) {
            recordRowFailure(
              'shortageRules',
              tbl.tableName,
              row.rowIndex,
              refLabel,
              'From Station, To Station, and Product are required for Shortage Tolerance Rule.'
            );
            continue;
          }

          const rawTolType = (cleanText(pickCol(row.values, ['ToleranceType', 'Type', 'CalculationType'])) || 'quantity').toLowerCase();
          const toleranceType = rawTolType.includes('per') || rawTolType.includes('%') ? 'percentage' : 'quantity';

          const partyMaxAllowed = toNumber(pickCol(row.values, ['PartyMaxAllowed', 'PartyTolerance', 'PartyLimit']), 0);
          const partyShortageRate = toNumber(pickCol(row.values, ['PartyShortageRate', 'PartyRate']), 0);
          const partyRemarks = cleanText(pickCol(row.values, ['PartyRemarks']));
          const transporterMaxAllowed = toNumber(
            pickCol(row.values, ['TransporterMaxAllowed', 'TransporterTolerance', 'TransporterLimit']),
            0
          );
          const transporterShortageRate = toNumber(
            pickCol(row.values, ['TransporterShortageRate', 'TransporterRate']),
            0
          );
          const transporterRemarks = cleanText(pickCol(row.values, ['TransporterRemarks']));
          const driverMaxAllowed = toNumber(pickCol(row.values, ['DriverMaxAllowed', 'DriverTolerance', 'DriverLimit']), 0);
          const driverShortageRate = toNumber(pickCol(row.values, ['DriverShortageRate', 'DriverRate']), 0);
          const driverRemarks = cleanText(pickCol(row.values, ['DriverRemarks']));

          await runInSavepoint(tx, 'shortageRules', tbl.tableName, row.rowIndex, refLabel, async () => {
            const existing = exShortages.find(
              (s) =>
                (s.partyName || '').toLowerCase() === (partyName || '').toLowerCase() &&
                s.fromStation.toLowerCase() === fromStation.toLowerCase() &&
                s.toStation.toLowerCase() === toStation.toLowerCase() &&
                s.productName.toLowerCase() === productName.toLowerCase() &&
                s.effectiveFrom === effectiveFrom
            );
            if (existing) {
              if (duplicateMode === 'update') {
                await tx
                  .update(shortageToleranceRules)
                  .set({
                    partyCustomerId: cust?.id ?? existing.partyCustomerId,
                    toleranceType,
                    partyMaxAllowed: round3(partyMaxAllowed).toFixed(3),
                    partyShortageRate: round2(partyShortageRate).toFixed(2),
                    partyRemarks,
                    transporterMaxAllowed: round3(transporterMaxAllowed).toFixed(3),
                    transporterShortageRate: round2(transporterShortageRate).toFixed(2),
                    transporterRemarks,
                    driverMaxAllowed: round3(driverMaxAllowed).toFixed(3),
                    driverShortageRate: round2(driverShortageRate).toFixed(2),
                    driverRemarks,
                    updatedAt: new Date(),
                  })
                  .where(and(eq(shortageToleranceRules.id, existing.id), eq(shortageToleranceRules.companyId, companyId)));
                cats.shortageRules.updated++;
              } else {
                cats.shortageRules.skipped++;
              }
              return;
            }

            const [created] = await tx
              .insert(shortageToleranceRules)
              .values({
                companyId,
                partyCustomerId: cust?.id ?? null,
                partyName,
                fromStation,
                toStation,
                productName,
                effectiveFrom,
                toleranceType,
                partyMaxAllowed: round3(partyMaxAllowed).toFixed(3),
                partyShortageRate: round2(partyShortageRate).toFixed(2),
                partyRemarks,
                transporterMaxAllowed: round3(transporterMaxAllowed).toFixed(3),
                transporterShortageRate: round2(transporterShortageRate).toFixed(2),
                transporterRemarks,
                driverMaxAllowed: round3(driverMaxAllowed).toFixed(3),
                driverShortageRate: round2(driverShortageRate).toFixed(2),
                driverRemarks,
                status: 'active',
              })
              .returning();
            exShortages.push(created);
            cats.shortageRules.imported++;
          });
        }
      }

      for (const tbl of getTablesForRole(parsed, 'vehicle_salary_rates')) {
        for (const row of tbl.rows) {
          cats.vehicleSalaryRates.found++;
          const veh = resolveVehicle(
            pickCol(row.values, ['VehicleId', 'VehId', 'TruckId']),
            pickCol(row.values, ['VehicleNo', 'VehNo', 'RegistrationNo'])
          );
          const effectiveFrom =
            toIsoDate(pickCol(row.values, ['WEF', 'EffectiveFrom', 'EffectiveDate'])) || '2024-04-01';
          const dailyRate = toNumber(pickCol(row.values, ['DailyRate', 'DailySalaryRate', 'SalaryRate', 'Rate']), 0);
          if (!veh) {
            recordRowFailure(
              'vehicleSalaryRates',
              tbl.tableName,
              row.rowIndex,
              `Row ${row.rowIndex}`,
              'Vehicle not found for salary rate rule.'
            );
            continue;
          }
          await runInSavepoint(tx, 'vehicleSalaryRates', tbl.tableName, row.rowIndex, veh.registrationNumber, async () => {
            const existing = exSalaryRates.find(
              (r) => r.vehicleId === veh.id && r.effectiveFrom === effectiveFrom
            );
            if (existing) {
              if (duplicateMode === 'update') {
                await tx
                  .update(vehicleSalaryRates)
                  .set({
                    dailySalaryRate: round2(dailyRate).toFixed(2),
                    remarks: cleanText(pickCol(row.values, ['Remarks'])),
                    updatedAt: new Date(),
                  })
                  .where(and(eq(vehicleSalaryRates.id, existing.id), eq(vehicleSalaryRates.companyId, companyId)));
                cats.vehicleSalaryRates.updated++;
              } else {
                cats.vehicleSalaryRates.skipped++;
              }
              return;
            }
            const [created] = await tx
              .insert(vehicleSalaryRates)
              .values({
                companyId,
                vehicleId: veh.id,
                dailySalaryRate: round2(dailyRate).toFixed(2),
                effectiveFrom,
                remarks: cleanText(pickCol(row.values, ['Remarks'])),
                status: 'active',
              })
              .returning();
            exSalaryRates.push(created);
            cats.vehicleSalaryRates.imported++;
          });
        }
      }

      // ==================== STEP 3: CORE OPERATIONS (LOADING / LR / UNLOADING) ====================
      emit(
        importMode === 'clear_and_fresh' ? 4 : 3,
        'Importing Rates, Rules & Core Operations...',
        'Importing Loading, LR/Bilty & Unloading entries with Vehicle, Driver, Customer & Terminal links...',
        importMode === 'clear_and_fresh' ? 68 : 65
      );

      let maxImportedLrNum = 0;

      for (const tbl of getTablesForRole(parsed, 'loading_entry')) {
        for (const row of tbl.rows) {
          cats.lrs.found++;
          const legacyId = getLegacyRecordId(row.values);
          const rawLrNumber = cleanSpacedUpper(
            pickCol(row.values, ['LRNo', 'LRNumber', 'BiltyNo', 'LrNo'])
          );
          const lrDate =
            toIsoDate(pickCol(row.values, ['LRDate', 'LoadingDate', 'Date', 'EntryDate'])) ||
            new Date().toISOString().slice(0, 10);
          const lrNumber = rawLrNumber || `LEG-LR-${legacyId || row.rowIndex}`;

          const veh = resolveVehicle(
            pickCol(row.values, ['VehicleId', 'VehId', 'TruckId', 'Vehicle']),
            pickCol(row.values, ['VehicleNo', 'VehNo', 'TruckNo', 'RegistrationNo', 'TankerNo', 'Vehicle'])
          );
          if (!veh) {
            recordRowFailure('lrs', tbl.tableName, row.rowIndex, lrNumber, `Vehicle could not be matched for LR ${lrNumber}.`);
            continue;
          }

          const cust = resolveCustomer(
            pickCol(row.values, ['PartyId', 'CustomerId', 'BillingPartyId', 'BillToId', 'Party']),
            pickCol(row.values, ['PartyName', 'CustomerName', 'BillingPartyName', 'BillToName', 'Party'])
          );
          if (!cust) {
            recordRowFailure(
              'lrs',
              tbl.tableName,
              row.rowIndex,
              lrNumber,
              `Customer / Billing Party could not be matched for LR ${lrNumber}.`
            );
            continue;
          }

          let drv = resolveDriver(
            pickCol(row.values, ['DriverId', 'DrvId']),
            pickCol(row.values, ['DriverName', 'DrvName']),
            pickCol(row.values, ['DriverLicenceNo', 'DLNo'])
          );
          if (!drv) {
            drv = Array.from(drvByDl.values()).find((d) => d.assignedVehicleId === veh.id);
          }
          if (!drv) {
            // Ensure a fallback legacy driver record exists if legacy LR omitted driver
            const fallbackDl = `LEG-UNASSIGNED-${veh.registrationNumber}`;
            drv = drvByDl.get(fallbackDl);
            if (!drv) {
              const [createdFallbackDrv] = await tx
                .insert(drivers)
                .values({
                  companyId,
                  fullName: `Legacy Driver (${veh.registrationNumber})`,
                  fatherName: 'Not Recorded',
                  mobile: '0000000000',
                  licenceNumber: fallbackDl,
                  status: 'active',
                  customFields: { legacyAutoCreated: true },
                })
                .returning();
              drv = createdFallbackDrv;
              drvByDl.set(fallbackDl, drv);
              exDrivers.push(drv);
            }
          }

          const productName =
            resolveProduct(
              pickCol(row.values, ['ProductId', 'MaterialId']),
              pickCol(row.values, ['ProductName', 'Product', 'MaterialName'])
            ) || 'Liquid Cargo';
          const loadingStation =
            resolveStation(
              pickCol(row.values, ['FromStationId', 'LoadingStationId', 'SourceId']),
              pickCol(row.values, ['FromStation', 'LoadingStation', 'Source'])
            ) || 'Origin';
          const destinationStation =
            resolveStation(
              pickCol(row.values, ['ToStationId', 'DestinationStationId', 'UnloadingStationId']),
              pickCol(row.values, ['ToStation', 'DestinationStation', 'Destination'])
            ) || 'Destination';

          const terminalJetty =
            cleanText(pickCol(row.values, ['TerminalName', 'Terminal', 'TerminalJetty', 'Jetty'])) ||
            (() => {
              const tid = cleanText(pickCol(row.values, ['TerminalId', 'JettyId']));
              return tid ? terminalByLegacyId.get(tid) || null : null;
            })();
          const tankNumber =
            cleanText(pickCol(row.values, ['TankNo', 'TankNumber', 'TankName'])) ||
            (() => {
              const tkid = cleanText(pickCol(row.values, ['TankId']));
              return tkid ? tankByLegacyId.get(tkid) || null : null;
            })();

          const grossWeight = toNumber(pickCol(row.values, ['GrossWeight', 'GrossWt', 'LoadingGrossWt']), 0);
          const tareWeight = toNumber(pickCol(row.values, ['TareWeight', 'TareWt', 'LoadingTareWt']), 0);
          let netWeight = toNumber(pickCol(row.values, ['NetWeight', 'NetWt', 'LoadingNetWt', 'Qty', 'Quantity']), 0);
          if (netWeight <= 0 && grossWeight > tareWeight) {
            netWeight = round3(grossWeight - tareWeight);
          }

          const freightRate = toNumber(pickCol(row.values, ['FreightRate', 'Rate', 'BillingRate']), 0);
          let totalFreight = toNumber(pickCol(row.values, ['TotalFreight', 'FreightAmount', 'Freight', 'Amount']), 0);
          if (totalFreight <= 0 && netWeight > 0 && freightRate > 0) {
            totalFreight = round2(netWeight * freightRate);
          }
          const gstRate = toNumber(pickCol(row.values, ['GSTPercent', 'GSTRate', 'TaxPercent']), 5);
          const gstAmount =
            toNumber(pickCol(row.values, ['GSTAmount', 'TaxAmount']), 0) ||
            round2((totalFreight * gstRate) / 100);

          const unloadingDate = toIsoDate(pickCol(row.values, ['UnloadingDate', 'UnloadDate', 'ArrivalDate']));
          const unloadingNetWeightRaw = pickCol(row.values, ['UnloadingNetWeight', 'UnloadNetWt', 'UnloadingQty', 'DeliveredQty']);
          const unloadingNetWeight =
            unloadingNetWeightRaw !== null && unloadingNetWeightRaw !== ''
              ? toNumber(unloadingNetWeightRaw, 0)
              : null;
          let shortageQty = toNumber(pickCol(row.values, ['ShortageQty', 'Shortage', 'ShortageWt']), 0);
          if (shortageQty === 0 && unloadingNetWeight !== null && netWeight > unloadingNetWeight) {
            shortageQty = round3(netWeight - unloadingNetWeight);
          }
          const unloadingStatus = unloadingDate || unloadingNetWeight !== null ? 'completed' : 'pending';

          const billRef = cleanText(pickCol(row.values, ['BillNo', 'BillNumber', 'BillRecordNo']));
          const isBilledRaw = cleanText(pickCol(row.values, ['BillingStatus', 'BillStatus', 'IsBilled']));
          const billingStatus =
            billRef || (isBilledRaw && /^(1|true|yes|billed)$/i.test(isBilledRaw)) ? 'billed' : 'unbilled';

          const stmtRef = cleanText(pickCol(row.values, ['StatementNo', 'StatementNumber', 'StatementRecordNo']));
          const isSettledRaw = cleanText(pickCol(row.values, ['StatementStatus', 'IsSettled', 'OwnerStatementStatus']));
          const statementStatus =
            stmtRef || (isSettledRaw && /^(1|true|yes|settled)$/i.test(isSettledRaw)) ? 'settled' : 'unsettled';

          const vesselDetails = cleanText(pickCol(row.values, ['VesselName', 'VesselDetails', 'Vessel']));
          const billOfEntry = cleanText(pickCol(row.values, ['BENo', 'BillOfEntry', 'BE_No']));
          const gatePassNumber = cleanText(pickCol(row.values, ['GatePassNo', 'GatePassNumber', 'GPNo']));
          const poNumber = cleanText(pickCol(row.values, ['PONo', 'PONumber']));
          const freightOrderNumber = cleanText(pickCol(row.values, ['FONo', 'FreightOrderNo', 'FreightOrderNumber']));
          const financialYear =
            cleanText(pickCol(row.values, ['FinancialYear', 'FY', 'FinYear'])) ||
            computeFinancialYearFromDate(lrDate);
          const branchName = cleanText(pickCol(row.values, ['BranchName', 'Branch'])) || 'Head Office';
          const remarks = cleanText(pickCol(row.values, ['Remarks', 'Narration', 'Notes']));
          const shipToName = cleanText(pickCol(row.values, ['ShipTo', 'ShipToName', 'DeliveryParty']));

          const numMatch = /(\d+)$/.exec(lrNumber);
          if (numMatch) {
            const parsedNum = Number(numMatch[1]);
            if (Number.isInteger(parsedNum) && parsedNum > maxImportedLrNum && parsedNum < 10000000) {
              maxImportedLrNum = parsedNum;
            }
          }

          await runInSavepoint(tx, 'lrs', tbl.tableName, row.rowIndex, lrNumber, async () => {
            await ensureRefMaster('station', loadingStation, null, {}, undefined, 'skip');
            await ensureRefMaster('station', destinationStation, null, {}, undefined, 'skip');
            await ensureRefMaster('product', productName, null, {}, undefined, 'skip');
            if (terminalJetty) await ensureRefMaster('terminal', terminalJetty, null, {}, undefined, 'skip');
            if (tankNumber) await ensureRefMaster('tank', tankNumber, null, {}, undefined, 'skip');

            const consignorParty = await resolvePartyOrAutoCreate(
              pickCol(row.values, ['ConsignorId']),
              pickCol(row.values, ['ConsignorName', 'Consignor']),
              'consignor'
            );
            const consigneeParty = await resolvePartyOrAutoCreate(
              pickCol(row.values, ['ConsigneeId']),
              pickCol(row.values, ['ConsigneeName', 'Consignee']),
              'consignee'
            );
            const shipToParty = await resolvePartyOrAutoCreate(
              pickCol(row.values, ['ShipToId']),
              shipToName,
              'consignee'
            );

            const customFields: Record<string, unknown> = {
              ...(legacyId ? { legacyRecordNo: legacyId } : {}),
              ...(billRef ? { legacyBillRef: billRef } : {}),
              ...(stmtRef ? { legacyStatementRef: stmtRef } : {}),
            };

            const existing = lrByNumber.get(lrNumber);
            if (existing) {
              if (duplicateMode === 'update') {
                const [updated] = await tx
                  .update(lrs)
                  .set({
                    lrDate,
                    vehicleId: veh.id,
                    driverId: drv!.id,
                    customerId: cust.id,
                    consignorId: consignorParty?.id ?? existing.consignorId,
                    consigneeId: consigneeParty?.id ?? existing.consigneeId,
                    shipToId: shipToParty?.id ?? existing.shipToId,
                    shipToName: shipToName ?? existing.shipToName,
                    productName,
                    loadingStation,
                    destinationStation,
                    grossWeight: round3(grossWeight).toFixed(3),
                    tareWeight: round3(tareWeight).toFixed(3),
                    netWeight: round3(netWeight).toFixed(3),
                    freightRate: round2(freightRate).toFixed(2),
                    totalFreight: round2(totalFreight).toFixed(2),
                    gstRate: round2(gstRate).toFixed(2),
                    gstAmount: round2(gstAmount).toFixed(2),
                    poNumber,
                    freightOrderNumber,
                    gatePassNumber,
                    vesselDetails,
                    terminalJetty,
                    tankNumber,
                    billOfEntry,
                    unloadingDate,
                    unloadingNetWeight:
                      unloadingNetWeight !== null ? round3(unloadingNetWeight).toFixed(3) : null,
                    shortageQty: round3(shortageQty).toFixed(3),
                    unloadingStatus,
                    billingStatus,
                    statementStatus,
                    branchName,
                    financialYear,
                    remarks,
                    customFields: { ...(existing.customFields || {}), ...customFields },
                    updatedAt: new Date(),
                  })
                  .where(and(eq(lrs.id, existing.id), eq(lrs.companyId, companyId)))
                  .returning();
                lrByNumber.set(lrNumber, updated);
                if (legacyId) lrByLegacyId.set(legacyId, updated);
                cats.lrs.updated++;
              } else {
                if (legacyId) lrByLegacyId.set(legacyId, existing);
                cats.lrs.skipped++;
              }
              return;
            }

            const [created] = await tx
              .insert(lrs)
              .values({
                companyId,
                lrNumber,
                lrDate,
                vehicleId: veh.id,
                driverId: drv!.id,
                customerId: cust.id,
                consignorId: consignorParty?.id ?? null,
                consigneeId: consigneeParty?.id ?? null,
                shipToId: shipToParty?.id ?? null,
                shipToName,
                productName,
                loadingStation,
                destinationStation,
                grossWeight: round3(grossWeight).toFixed(3),
                tareWeight: round3(tareWeight).toFixed(3),
                netWeight: round3(netWeight).toFixed(3),
                freightRate: round2(freightRate).toFixed(2),
                totalFreight: round2(totalFreight).toFixed(2),
                gstRate: round2(gstRate).toFixed(2),
                gstAmount: round2(gstAmount).toFixed(2),
                poNumber,
                freightOrderNumber,
                gatePassNumber,
                vesselDetails,
                terminalJetty,
                tankNumber,
                billOfEntry,
                unloadingDate,
                unloadingNetWeight:
                  unloadingNetWeight !== null ? round3(unloadingNetWeight).toFixed(3) : null,
                shortageQty: round3(shortageQty).toFixed(3),
                unloadingStatus,
                billingStatus,
                statementStatus,
                podStatus: unloadingStatus === 'completed' ? 'returned' : 'unreturned',
                branchName,
                financialYear,
                remarks,
                customFields,
                createdBy: userId,
              })
              .returning();
            lrByNumber.set(lrNumber, created);
            if (legacyId) lrByLegacyId.set(legacyId, created);
            cats.lrs.imported++;
          });
        }
      }

      // Helper to resolve LR from TripRecordNo / LRNo
      const resolveLr = (
        tripRecVal: SqlCellValue,
        lrNumVal: SqlCellValue
      ): typeof exLrs[number] | undefined => {
        const tripRec = cleanText(tripRecVal);
        if (tripRec && lrByLegacyId.has(tripRec)) return lrByLegacyId.get(tripRec);
        const lrNum = cleanSpacedUpper(lrNumVal);
        if (lrNum && lrByNumber.has(lrNum)) return lrByNumber.get(lrNum);
        return undefined;
      };

      // ==================== STEP 4: DIESEL SLIPS, PAYMENTS, BILLS, SALARIES, OWNER STATEMENTS ====================
      emit(
        importMode === 'clear_and_fresh' ? 5 : 4,
        'Importing Operations & Finance...',
        'Importing Diesel Issue Slips, Payments, Vouchers, Freight Bills, Driver Salaries & Owner Statements...',
        importMode === 'clear_and_fresh' ? 85 : 82
      );

      // 4A. Diesel Issue Slips (`tbldieselissueslipentry`)
      for (const tbl of getTablesForRole(parsed, 'diesel_slip')) {
        for (const row of tbl.rows) {
          cats.dieselSlips.found++;
          const legacyId = getLegacyRecordId(row.values);
          const tripRecordNo = cleanText(pickCol(row.values, ['TripRecordNo', 'TripId', 'LRId']));
          const linkedLr = resolveLr(tripRecordNo, pickCol(row.values, ['LRNo', 'LRNumber', 'BiltyNo']));
          const veh =
            resolveVehicle(
              pickCol(row.values, ['VehicleId', 'VehId', 'TruckId']),
              pickCol(row.values, ['VehicleNo', 'VehNo', 'TruckNo', 'RegistrationNo'])
            ) || (linkedLr ? exVehs.concat(Array.from(vehByReg.values())).find((v) => v.id === linkedLr.vehicleId) : undefined);

          const invoiceNumber = cleanSpacedUpper(
            pickCol(row.values, ['SlipNo', 'InvoiceNo', 'DieselSlipNo', 'MemoNo', 'BillNo'])
          );
          const refLabel = invoiceNumber || `Trip ${tripRecordNo || '?'} Row ${row.rowIndex}`;

          if (!veh) {
            recordRowFailure(
              'dieselSlips',
              tbl.tableName,
              row.rowIndex,
              refLabel,
              'Could not match Vehicle or linked Trip/LR vehicle for diesel slip.'
            );
            continue;
          }

          const drv =
            resolveDriver(
              pickCol(row.values, ['DriverId', 'DrvId']),
              pickCol(row.values, ['DriverName'])
            ) ||
            (linkedLr
              ? Array.from(drvByDl.values()).find((d) => d.id === linkedLr.driverId)
              : undefined);

          const pumpId = cleanText(pickCol(row.values, ['PumpId', 'SupplierId', 'CardId']));
          const rawPumpName = cleanText(pickCol(row.values, ['PumpName', 'StationName', 'SupplierName', 'FuelPump']));
          const sup =
            (pumpId && supByLegacyId.get(pumpId)) ||
            (rawPumpName ? supByName.get(rawPumpName.toLowerCase()) : undefined);
          const pumpName = sup?.supplierName || rawPumpName || 'Diesel Pump';

          const entryDate =
            toIsoDate(pickCol(row.values, ['SlipDate', 'EntryDate', 'IssueDate', 'Date'])) ||
            linkedLr?.lrDate ||
            new Date().toISOString().slice(0, 10);
          const quantityLitres = toNumber(pickCol(row.values, ['Qty', 'Quantity', 'Litres', 'QuantityLitres', 'DieselQty']), 0);
          const ratePerLitre = toNumber(pickCol(row.values, ['Rate', 'RatePerLitre', 'DieselRate']), 0);
          const totalAmount =
            toNumber(pickCol(row.values, ['Amount', 'TotalAmount', 'NetAmount']), 0) ||
            round2(quantityLitres * ratePerLitre);
          const odo = pickCol(row.values, ['Odometer', 'OdometerReading', 'KM', 'MeterReading']);
          const odometerReading = odo !== null && odo !== '' ? Math.round(toNumber(odo, 0)) : null;
          const paymentMode = parsePaymentMode(pickCol(row.values, ['PaymentMode', 'Mode', 'PayMode']), 'credit');
          const baseRemarks = cleanText(pickCol(row.values, ['Remarks', 'Narration', 'Notes']));
          const remarks = linkedLr
            ? [baseRemarks, `LR ${linkedLr.lrNumber}`].filter(Boolean).join(' · ')
            : baseRemarks;

          const customFields: Record<string, unknown> = {
            ...(legacyId ? { legacyRecordNo: legacyId } : {}),
            ...(tripRecordNo ? { tripRecordNo } : {}),
            ...(linkedLr ? { lrId: linkedLr.id, lrNumber: linkedLr.lrNumber } : {}),
          };

          await runInSavepoint(tx, 'dieselSlips', tbl.tableName, row.rowIndex, refLabel, async () => {
            const existing = invoiceNumber ? dieselBySlip.get(invoiceNumber) : undefined;
            if (existing) {
              if (duplicateMode === 'update') {
                const [updated] = await tx
                  .update(dieselEntries)
                  .set({
                    entryDate,
                    vehicleId: veh.id,
                    lrId: linkedLr?.id ?? existing.lrId,
                    lrNumber: linkedLr?.lrNumber ?? existing.lrNumber,
                    driverId: drv?.id ?? existing.driverId,
                    supplierId: sup?.id ?? existing.supplierId,
                    pumpName,
                    quantityLitres: round2(quantityLitres).toFixed(2),
                    ratePerLitre: round2(ratePerLitre).toFixed(2),
                    totalAmount: round2(totalAmount).toFixed(2),
                    odometerReading,
                    paymentMode,
                    remarks,
                    customFields: { ...(existing.customFields || {}), ...customFields },
                  })
                  .where(and(eq(dieselEntries.id, existing.id), eq(dieselEntries.companyId, companyId)))
                  .returning();
                if (invoiceNumber) dieselBySlip.set(invoiceNumber, updated);
                cats.dieselSlips.updated++;
              } else {
                cats.dieselSlips.skipped++;
              }
              return;
            }

            const [created] = await tx
              .insert(dieselEntries)
              .values({
                companyId,
                entryDate,
                vehicleId: veh.id,
                lrId: linkedLr?.id ?? null,
                lrNumber: linkedLr?.lrNumber ?? null,
                driverId: drv?.id ?? null,
                supplierId: sup?.id ?? null,
                pumpName,
                quantityLitres: round2(quantityLitres).toFixed(2),
                ratePerLitre: round2(ratePerLitre).toFixed(2),
                totalAmount: round2(totalAmount).toFixed(2),
                odometerReading,
                paymentMode,
                invoiceNumber,
                remarks,
                customFields,
              })
              .returning();
            if (invoiceNumber) dieselBySlip.set(invoiceNumber, created);
            cats.dieselSlips.imported++;
          });
        }
      }

      // Refresh account lookups (for default Chart of Accounts matching)
      const allAcctsNow = Array.from(acctByName.values());
      const findLedger = (preferId: SqlCellValue, preferName: SqlCellValue, fallbackCode: string) => {
        const lid = cleanText(preferId);
        if (lid && acctByLegacyId.has(lid)) return acctByLegacyId.get(lid)!;
        const nm = cleanText(preferName);
        if (nm && acctByName.has(nm.toLowerCase())) return acctByName.get(nm.toLowerCase())!;
        return acctByCode.get(fallbackCode) || allAcctsNow[0];
      };

      // 4B. Payment Entries (`tblpaymentsentry`) -> Trip Advances/Bhatha/Repairing -> vehicle_expenses, Office/Workshop -> vouchers
      for (const tbl of getTablesForRole(parsed, 'payment_entry')) {
        for (const row of tbl.rows) {
          const kind = parsePaymentEntryKind(row.values);
          const legacyId = getLegacyRecordId(row.values);
          const entryDate =
            toIsoDate(pickCol(row.values, ['PaymentDate', 'VoucherDate', 'Date', 'EntryDate'])) ||
            new Date().toISOString().slice(0, 10);
          const voucherNo = cleanSpacedUpper(
            pickCol(row.values, ['VoucherNo', 'PaymentNo', 'ReceiptNo', 'ReferenceNo', 'VoucherNumber'])
          );
          const amount = Math.abs(toNumber(pickCol(row.values, ['Amount', 'PaidAmount', 'TotalAmount', 'NetAmount']), 0));
          const payMode = parsePaymentMode(pickCol(row.values, ['PaymentMode', 'Mode', 'PayMode']), 'cash');
          const remarks = cleanText(pickCol(row.values, ['Remarks', 'Narration', 'Description', 'Notes']));
          const accountName =
            cleanText(pickCol(row.values, ['CashBankName', 'PaidThrough', 'BankName', 'AccountName'])) ||
            (payMode === 'cash' ? 'Office Petty Cash' : 'HDFC Bank Current A/c');

          const tripRecordNo = cleanText(pickCol(row.values, ['TripRecordNo', 'TripId', 'LRId']));
          const linkedLr = resolveLr(tripRecordNo, pickCol(row.values, ['LRNo', 'LRNumber']));
          const veh =
            resolveVehicle(
              pickCol(row.values, ['VehicleId', 'VehId', 'TruckId']),
              pickCol(row.values, ['VehicleNo', 'VehNo', 'TruckNo', 'RegistrationNo'])
            ) || (linkedLr ? Array.from(vehByReg.values()).find((v) => v.id === linkedLr.vehicleId) : undefined);

          const refLabel = voucherNo || `${kind.category} (${entryDate})`;

          if (amount <= 0) {
            const catK: ImportCategoryKey =
              kind.target === 'vehicle_expense' ? 'paymentExpenses' : 'accountingVouchers';
            cats[catK].found++;
            recordRowFailure(catK, tbl.tableName, row.rowIndex, refLabel, 'Payment/Expense amount must be greater than zero.');
            continue;
          }

          if (kind.target === 'vehicle_expense' && veh) {
            cats.paymentExpenses.found++;
            const drv =
              resolveDriver(
                pickCol(row.values, ['DriverId', 'DrvId']),
                pickCol(row.values, ['DriverName'])
              ) ||
              (linkedLr
                ? Array.from(drvByDl.values()).find((d) => d.id === linkedLr.driverId)
                : undefined);

            const expRemarks = linkedLr
              ? [remarks, `LR ${linkedLr.lrNumber}`].filter(Boolean).join(' · ')
              : remarks;
            const customFields: Record<string, unknown> = {
              ...(legacyId ? { legacyRecordNo: legacyId } : {}),
              ...(tripRecordNo ? { tripRecordNo } : {}),
              ...(linkedLr ? { lrId: linkedLr.id, lrNumber: linkedLr.lrNumber } : {}),
            };
            const refKey = voucherNo || (legacyId ? `LEG-PAY-${legacyId}` : null);

            await runInSavepoint(tx, 'paymentExpenses', tbl.tableName, row.rowIndex, refLabel, async () => {
              const existing = refKey ? expenseByRef.get(refKey.toUpperCase()) : undefined;
              if (existing) {
                if (duplicateMode === 'update') {
                  const [updated] = await tx
                    .update(vehicleExpenses)
                    .set({
                      expenseDate: entryDate,
                      vehicleId: veh.id,
                      lrId: linkedLr?.id ?? existing.lrId,
                      lrNumber: linkedLr?.lrNumber ?? existing.lrNumber,
                      driverId: drv?.id ?? existing.driverId,
                      category: kind.category,
                      amount: round2(amount).toFixed(2),
                      paymentMode: payMode,
                      accountName,
                      remarks: expRemarks,
                      customFields: { ...(existing.customFields || {}), ...customFields },
                    })
                    .where(and(eq(vehicleExpenses.id, existing.id), eq(vehicleExpenses.companyId, companyId)))
                    .returning();
                  if (refKey) expenseByRef.set(refKey.toUpperCase(), updated);
                  cats.paymentExpenses.updated++;
                } else {
                  cats.paymentExpenses.skipped++;
                }
                return;
              }

              const [created] = await tx
                .insert(vehicleExpenses)
                .values({
                  companyId,
                  expenseDate: entryDate,
                  vehicleId: veh.id,
                  lrId: linkedLr?.id ?? null,
                  lrNumber: linkedLr?.lrNumber ?? null,
                  driverId: drv?.id ?? null,
                  category: kind.category,
                  amount: round2(amount).toFixed(2),
                  paymentMode: payMode,
                  accountName,
                  referenceNumber: refKey,
                  remarks: expRemarks,
                  approvalStatus: 'none',
                  customFields,
                })
                .returning();
              if (refKey) expenseByRef.set(refKey.toUpperCase(), created);
              cats.paymentExpenses.imported++;
            });
          } else {
            // Office / Workshop / General Accounting Voucher
            cats.accountingVouchers.found++;
            const vNum = voucherNo || `LEG-VCH-${legacyId || row.rowIndex}`;
            const expLedger = findLedger(
              pickCol(row.values, ['AccountId', 'HeadId', 'LedgerId']),
              pickCol(row.values, ['HeadName', 'AccountName', 'Category']),
              '5006'
            );
            const cashBankLedger = findLedger(
              pickCol(row.values, ['CashBankId', 'PaidThroughId']),
              pickCol(row.values, ['CashBankName', 'PaidThrough', 'BankName']),
              payMode === 'cash' ? '1001' : '1002'
            );
            const drAcc = kind.voucherType === 'Receipt' ? cashBankLedger : expLedger;
            const crAcc = kind.voucherType === 'Receipt' ? expLedger : cashBankLedger;

            if (!drAcc || !crAcc) {
              recordRowFailure(
                'accountingVouchers',
                tbl.tableName,
                row.rowIndex,
                vNum,
                'Could not resolve debit/credit ledger accounts for voucher.'
              );
              continue;
            }

            const narration =
              remarks ||
              `${kind.category}${veh ? ` (${veh.registrationNumber})` : ''} — Legacy Voucher ${vNum}`;

            await runInSavepoint(tx, 'accountingVouchers', tbl.tableName, row.rowIndex, vNum, async () => {
              const existing = voucherByNum.get(vNum);
              if (existing) {
                if (duplicateMode === 'update') {
                  await tx
                    .update(vouchers)
                    .set({
                      voucherType: kind.voucherType,
                      voucherDate: entryDate,
                      narration,
                      totalDebit: round2(amount).toFixed(2),
                      totalCredit: round2(amount).toFixed(2),
                      customFields: legacyId ? { legacyRecordNo: legacyId } : existing.customFields,
                    })
                    .where(and(eq(vouchers.id, existing.id), eq(vouchers.companyId, companyId)));
                  await tx
                    .delete(voucherLines)
                    .where(and(eq(voucherLines.voucherId, existing.id), eq(voucherLines.companyId, companyId)));
                  await tx.insert(voucherLines).values([
                    {
                      companyId,
                      voucherId: existing.id,
                      accountId: drAcc.id,
                      debit: round2(amount).toFixed(2),
                      credit: '0.00',
                      lineNote: narration,
                    },
                    {
                      companyId,
                      voucherId: existing.id,
                      accountId: crAcc.id,
                      debit: '0.00',
                      credit: round2(amount).toFixed(2),
                      lineNote: narration,
                    },
                  ]);
                  cats.accountingVouchers.updated++;
                } else {
                  cats.accountingVouchers.skipped++;
                }
                return;
              }

              const [createdV] = await tx
                .insert(vouchers)
                .values({
                  companyId,
                  voucherNumber: vNum,
                  voucherType: kind.voucherType,
                  voucherDate: entryDate,
                  referenceNo: cleanText(pickCol(row.values, ['ReferenceNo', 'ChequeNo'])),
                  chequeNo: cleanText(pickCol(row.values, ['ChequeNo', 'UTRNo'])),
                  narration,
                  totalDebit: round2(amount).toFixed(2),
                  totalCredit: round2(amount).toFixed(2),
                  customFields: legacyId ? { legacyRecordNo: legacyId } : {},
                  createdBy: userId,
                })
                .returning();
              await tx.insert(voucherLines).values([
                {
                  companyId,
                  voucherId: createdV.id,
                  accountId: drAcc.id,
                  debit: round2(amount).toFixed(2),
                  credit: '0.00',
                  lineNote: narration,
                },
                {
                  companyId,
                  voucherId: createdV.id,
                  accountId: crAcc.id,
                  debit: '0.00',
                  credit: round2(amount).toFixed(2),
                  lineNote: narration,
                },
              ]);
              voucherByNum.set(vNum, createdV);
              cats.accountingVouchers.imported++;
            });
          }
        }
      }

      // 4C. Saved Freight Bills & Detention/Fix Details (`tblbillsregister` + `tblbillsdetentiondetails`)
      // Pre-index detail rows by BillRecordNo / BillNo
      const billDetailsByBillKey = new Map<string, Array<{ table: string; row: ParsedSqlRow }>>();
      for (const dtbl of getTablesForRole(parsed, 'bills_detention_details')) {
        for (const row of dtbl.rows) {
          cats.freightBillItems.found++;
          const billRec = cleanText(pickCol(row.values, ['BillRecordNo', 'BillId', 'FreightBillId', 'MasterId']));
          const billNo = cleanSpacedUpper(pickCol(row.values, ['BillNo', 'BillNumber', 'InvoiceNo']));
          const key = billRec ? `ID:${billRec}` : billNo ? `NO:${billNo}` : '';
          if (!key) {
            recordRowFailure(
              'freightBillItems',
              dtbl.tableName,
              row.rowIndex,
              `Row ${row.rowIndex}`,
              'Bill detail row is missing BillRecordNo / BillNo link.'
            );
            continue;
          }
          const list = billDetailsByBillKey.get(key) || [];
          list.push({ table: dtbl.tableName, row });
          billDetailsByBillKey.set(key, list);
        }
      }

      let maxImportedBillNum = 0;

      for (const tbl of getTablesForRole(parsed, 'bills_register')) {
        for (const row of tbl.rows) {
          cats.freightBills.found++;
          const legacyId = getLegacyRecordId(row.values);
          const billNumber =
            cleanSpacedUpper(pickCol(row.values, ['BillNo', 'BillNumber', 'InvoiceNo'])) ||
            `LEG-BILL-${legacyId || row.rowIndex}`;
          const billDate =
            toIsoDate(pickCol(row.values, ['BillDate', 'Date', 'InvoiceDate'])) ||
            new Date().toISOString().slice(0, 10);
          const financialYear =
            cleanText(pickCol(row.values, ['FinancialYear', 'FY', 'FinYear'])) ||
            computeFinancialYearFromDate(billDate);

          const cust = resolveCustomer(
            pickCol(row.values, ['PartyId', 'CustomerId', 'BillToId']),
            pickCol(row.values, ['PartyName', 'CustomerName', 'BillToName'])
          );
          if (!cust) {
            recordRowFailure(
              'freightBills',
              tbl.tableName,
              row.rowIndex,
              `${billNumber} (${financialYear})`,
              `Customer not found for Bill ${billNumber}.`
            );
            continue;
          }

          const { billType, printFormat } = parseBillType(
            pickCol(row.values, ['BillType', 'InvoiceType', 'Type']),
            cleanText(pickCol(row.values, ['PrintFormat', 'Format', 'PrintType']))
          );
          const fromDate = toIsoDate(pickCol(row.values, ['FromDate']));
          const uptoDate = toIsoDate(pickCol(row.values, ['UptoDate', 'ToDate']));
          const gstPercent = toNumber(pickCol(row.values, ['GSTPercent', 'GSTPer', 'GSTRate']), 0);
          const cgstAmount = toNumber(pickCol(row.values, ['CGST', 'CGSTAmount']), 0);
          const sgstAmount = toNumber(pickCol(row.values, ['SGST', 'SGSTAmount']), 0);
          const igstAmount = toNumber(pickCol(row.values, ['IGST', 'IGSTAmount']), 0);
          const gstMode =
            billType === 'trip_bill_of_supply' || (gstPercent === 0 && cgstAmount === 0 && sgstAmount === 0 && igstAmount === 0)
              ? 'Exempt'
              : igstAmount > 0
              ? 'IGST'
              : 'CGST_SGST';

          // Collect detail lines + linked LRs
          const detailEntries = [
            ...(legacyId ? billDetailsByBillKey.get(`ID:${legacyId}`) || [] : []),
            ...(billDetailsByBillKey.get(`NO:${billNumber}`) || []),
          ];

          // Match LRs tagged with this BillNo / BillRecordNo in tblloadingentry or comma-separated LRIds/LRNumbers
          const matchedLrs: Array<typeof exLrs[number]> = [];
          const matchedLrIds = new Set<number>();

          for (const lrRow of lrByNumber.values()) {
            const cf = (lrRow.customFields || {}) as Record<string, unknown>;
            const legBillRef = String(cf.legacyBillRef || '').trim().toUpperCase();
            if (
              legBillRef &&
              (legBillRef === billNumber || (legacyId && legBillRef === legacyId.toUpperCase()))
            ) {
              if (!matchedLrIds.has(lrRow.id)) {
                matchedLrIds.add(lrRow.id);
                matchedLrs.push(lrRow);
              }
            }
          }

          const explicitLrListRaw = cleanText(pickCol(row.values, ['LRIds', 'LRNumbers', 'TripRecordNos', 'LRNos']));
          if (explicitLrListRaw) {
            for (const tok of explicitLrListRaw.split(/[,;|]+/).map((s) => s.trim()).filter(Boolean)) {
              const found = resolveLr(tok, tok);
              if (found && !matchedLrIds.has(found.id)) {
                matchedLrIds.add(found.id);
                matchedLrs.push(found);
              }
            }
          }

          const billItemsToInsert: Array<{
            itemType: 'trip_lr' | 'detention' | 'fix_hire';
            lrId: number | null;
            vehicleId: number | null;
            fromDate: string | null;
            uptoDate: string | null;
            days: string;
            rate: string;
            amount: string;
            shortageDeduction: string;
            description: string | null;
            sortOrder: number;
          }> = [];

          let sortIdx = 1;
          for (const det of detailEntries) {
            const detLr = resolveLr(
              pickCol(det.row.values, ['TripRecordNo', 'LRId']),
              pickCol(det.row.values, ['LRNo', 'LRNumber'])
            );
            const detVeh = resolveVehicle(
              pickCol(det.row.values, ['VehicleId', 'VehId']),
              pickCol(det.row.values, ['VehicleNo', 'VehNo', 'RegistrationNo'])
            );
            const itemTypeRaw = (cleanText(pickCol(det.row.values, ['ItemType', 'DetailType'])) || '').toLowerCase();
            const itemType: 'trip_lr' | 'detention' | 'fix_hire' =
              itemTypeRaw.includes('fix') || billType === 'fix_monthly_hire'
                ? 'fix_hire'
                : detLr
                ? 'trip_lr'
                : 'detention';
            const dFrom = toIsoDate(pickCol(det.row.values, ['FromDate']));
            const dUpto = toIsoDate(pickCol(det.row.values, ['UptoDate', 'ToDate']));
            const days = toNumber(pickCol(det.row.values, ['Days', 'DetentionDays']), 0);
            const rate = toNumber(pickCol(det.row.values, ['Rate', 'DetentionRate', 'FixRate']), 0);
            const amount =
              toNumber(pickCol(det.row.values, ['Amount', 'DetentionAmount', 'FixAmount', 'FreightAmount']), 0) ||
              round2(days * rate);
            const shortageDed = toNumber(pickCol(det.row.values, ['ShortageDeduction', 'ShortageAmount']), 0);
            const description =
              cleanText(pickCol(det.row.values, ['Remarks', 'Description', 'Particulars'])) ||
              (detLr ? `LR ${detLr.lrNumber}` : null);

            if (detLr) matchedLrIds.add(detLr.id);
            billItemsToInsert.push({
              itemType,
              lrId: detLr?.id ?? null,
              vehicleId: detVeh?.id ?? detLr?.vehicleId ?? null,
              fromDate: dFrom,
              uptoDate: dUpto,
              days: round2(days).toFixed(2),
              rate: round2(rate).toFixed(2),
              amount: round2(amount).toFixed(2),
              shortageDeduction: round2(shortageDed).toFixed(2),
              description,
              sortOrder: sortIdx++,
            });
          }

          for (const lrRow of matchedLrs) {
            const alreadyInItems = billItemsToInsert.some((it) => it.lrId === lrRow.id);
            if (!alreadyInItems) {
              billItemsToInsert.push({
                itemType: 'trip_lr',
                lrId: lrRow.id,
                vehicleId: lrRow.vehicleId,
                fromDate: lrRow.lrDate,
                uptoDate: lrRow.unloadingDate,
                days: '0.00',
                rate: lrRow.freightRate,
                amount: lrRow.totalFreight,
                shortageDeduction: round2(Number(lrRow.shortagePartyAmount || 0)).toFixed(2),
                description: `${lrRow.lrNumber} · ${lrRow.loadingStation} -> ${lrRow.destinationStation}`,
                sortOrder: sortIdx++,
              });
            }
          }

          const itemsSum = round2(billItemsToInsert.reduce((s, it) => s + Number(it.amount), 0));
          const totalFreight =
            toNumber(pickCol(row.values, ['TotalFreight', 'FreightTotal', 'GrossAmount']), 0) || itemsSum;
          const taxableValue =
            toNumber(pickCol(row.values, ['TaxableValue', 'TaxableAmount', 'NetFreight']), 0) || totalFreight;
          const totalTrips =
            Math.round(toNumber(pickCol(row.values, ['TotalTrips', 'TripCount']), 0)) ||
            billItemsToInsert.filter((i) => i.itemType === 'trip_lr').length;
          const roundOff = toNumber(pickCol(row.values, ['RoundOff']), 0);
          const finalBillAmount =
            toNumber(pickCol(row.values, ['FinalBillAmount', 'BillAmount', 'NetAmount', 'GrandTotal']), 0) ||
            round2(taxableValue + cgstAmount + sgstAmount + igstAmount + roundOff);
          const amountInWords =
            cleanText(pickCol(row.values, ['AmountInWords'])) || numberToIndianRupeesWords(finalBillAmount);
          const paySt = (cleanText(pickCol(row.values, ['PaymentStatus', 'Status'])) || 'Unpaid').toLowerCase();
          const paymentStatus = paySt.includes('paid') && !paySt.includes('un')
            ? 'Paid'
            : paySt.includes('part')
            ? 'Partial'
            : 'Unpaid';
          const remarks = cleanText(pickCol(row.values, ['Remarks', 'Narration']));

          const bNumMatch = /(\d+)$/.exec(billNumber);
          if (bNumMatch) {
            const n = Number(bNumMatch[1]);
            if (Number.isInteger(n) && n > maxImportedBillNum && n < 10000000) maxImportedBillNum = n;
          }

          const billKey = `${financialYear}::${billNumber}`;
          await runInSavepoint(tx, 'freightBills', tbl.tableName, row.rowIndex, billNumber, async () => {
            const existing = billByKey.get(billKey);
            let savedBill: typeof exBills[number];

            if (existing) {
              if (duplicateMode === 'update') {
                const [updated] = await tx
                  .update(freightBills)
                  .set({
                    billDate,
                    customerId: cust.id,
                    fromDate,
                    uptoDate,
                    billType,
                    printFormat,
                    gstMode,
                    totalTrips,
                    totalFreight: round2(totalFreight).toFixed(2),
                    taxableValue: round2(taxableValue).toFixed(2),
                    gstPercent: round2(gstPercent).toFixed(2),
                    cgstAmount: round2(cgstAmount).toFixed(2),
                    sgstAmount: round2(sgstAmount).toFixed(2),
                    igstAmount: round2(igstAmount).toFixed(2),
                    roundOff: round2(roundOff).toFixed(2),
                    finalBillAmount: round2(finalBillAmount).toFixed(2),
                    amountInWords,
                    paymentStatus,
                    remarks,
                    updatedAt: new Date(),
                  })
                  .where(and(eq(freightBills.id, existing.id), eq(freightBills.companyId, companyId)))
                  .returning();
                await tx
                  .delete(freightBillItems)
                  .where(and(eq(freightBillItems.freightBillId, existing.id), eq(freightBillItems.companyId, companyId)));
                savedBill = updated;
                billByKey.set(billKey, updated);
                if (legacyId) billByLegacyId.set(legacyId, updated);
                cats.freightBills.updated++;
                cats.freightBillItems.updated += detailEntries.length;
              } else {
                if (legacyId) billByLegacyId.set(legacyId, existing);
                cats.freightBills.skipped++;
                cats.freightBillItems.skipped += detailEntries.length;
                return;
              }
            } else {
              const [created] = await tx
                .insert(freightBills)
                .values({
                  companyId,
                  billNumber,
                  financialYear,
                  billDate,
                  customerId: cust.id,
                  fromDate,
                  uptoDate,
                  billType,
                  printFormat,
                  gstMode,
                  totalTrips,
                  totalFreight: round2(totalFreight).toFixed(2),
                  taxableValue: round2(taxableValue).toFixed(2),
                  gstPercent: round2(gstPercent).toFixed(2),
                  cgstAmount: round2(cgstAmount).toFixed(2),
                  sgstAmount: round2(sgstAmount).toFixed(2),
                  igstAmount: round2(igstAmount).toFixed(2),
                  roundOff: round2(roundOff).toFixed(2),
                  finalBillAmount: round2(finalBillAmount).toFixed(2),
                  amountInWords,
                  paymentStatus,
                  remarks,
                  createdBy: userId,
                })
                .returning();
              savedBill = created;
              billByKey.set(billKey, created);
              if (legacyId) billByLegacyId.set(legacyId, created);
              cats.freightBills.imported++;
              cats.freightBillItems.imported += detailEntries.length;
            }

            if (billItemsToInsert.length > 0) {
              await tx.insert(freightBillItems).values(
                billItemsToInsert.map((it) => ({
                  companyId,
                  freightBillId: savedBill.id,
                  ...it,
                }))
              );
              const lrIdsToMark = billItemsToInsert
                .map((it) => it.lrId)
                .filter((x): x is number => Boolean(x));
              for (const lrId of lrIdsToMark) {
                await tx
                  .update(lrs)
                  .set({ billingStatus: 'billed', updatedAt: new Date() })
                  .where(and(eq(lrs.id, lrId), eq(lrs.companyId, companyId)));
              }
            }
          });
        }
      }

      // 4D. Driver Salary Settlements (`tbldriversalarysettlement` & details)
      const salaryDetailsByHeaderKey = new Map<string, ParsedSqlRow[]>();
      for (const dtbl of getTablesForRole(parsed, 'driver_salary_settlement_details')) {
        for (const row of dtbl.rows) {
          const hdrId = cleanText(pickCol(row.values, ['SettlementId', 'SettlementRecordNo', 'HeaderId', 'MasterId']));
          const hdrNo = cleanSpacedUpper(pickCol(row.values, ['SettlementNo', 'SettlementNumber']));
          const key = hdrId ? `ID:${hdrId}` : hdrNo ? `NO:${hdrNo}` : '';
          if (!key) continue;
          const list = salaryDetailsByHeaderKey.get(key) || [];
          list.push(row);
          salaryDetailsByHeaderKey.set(key, list);
        }
      }

      for (const tbl of getTablesForRole(parsed, 'driver_salary_settlement')) {
        for (const row of tbl.rows) {
          cats.driverSalarySettlements.found++;
          const legacyId = getLegacyRecordId(row.values);
          const settlementNumber =
            cleanSpacedUpper(pickCol(row.values, ['SettlementNo', 'SettlementNumber', 'SalaryNo'])) ||
            `LEG-DSAL-${legacyId || row.rowIndex}`;
          const drv = resolveDriver(
            pickCol(row.values, ['DriverId', 'DrvId']),
            pickCol(row.values, ['DriverName', 'FullName']),
            pickCol(row.values, ['LicenceNo', 'DLNo'])
          );
          if (!drv) {
            recordRowFailure(
              'driverSalarySettlements',
              tbl.tableName,
              row.rowIndex,
              settlementNumber,
              `Driver could not be matched for salary settlement ${settlementNumber}.`
            );
            continue;
          }

          const settlementDate =
            toIsoDate(pickCol(row.values, ['SettlementDate', 'Date', 'EntryDate'])) ||
            new Date().toISOString().slice(0, 10);
          const fromDate = toIsoDate(pickCol(row.values, ['FromDate'])) || settlementDate;
          const uptoDate = toIsoDate(pickCol(row.values, ['UptoDate', 'ToDate'])) || settlementDate;
          const paymentMode = parseSalaryPaymentMode(pickCol(row.values, ['PaymentMode', 'Mode', 'PayMode']));
          const paymentReference = cleanText(pickCol(row.values, ['PaymentReference', 'RefNo', 'ChequeNo']));
          const remarks = cleanText(pickCol(row.values, ['Remarks', 'Narration']));

          const detailRows = [
            ...(legacyId ? salaryDetailsByHeaderKey.get(`ID:${legacyId}`) || [] : []),
            ...(salaryDetailsByHeaderKey.get(`NO:${settlementNumber}`) || []),
          ];

          const linesToInsert: Array<{
            vehicleId: number;
            fromDate: string;
            uptoDate: string;
            days: string;
            dailyRate: string;
            amount: string;
            remarks: string | null;
            sortOrder: number;
          }> = [];

          let sortIdx = 1;
          for (const dRow of detailRows) {
            const dVeh = resolveVehicle(
              pickCol(dRow.values, ['VehicleId', 'VehId']),
              pickCol(dRow.values, ['VehicleNo', 'VehNo', 'RegistrationNo'])
            );
            if (!dVeh) continue;
            const dFrom = toIsoDate(pickCol(dRow.values, ['FromDate'])) || fromDate;
            const dUpto = toIsoDate(pickCol(dRow.values, ['UptoDate', 'ToDate'])) || uptoDate;
            const days =
              toNumber(pickCol(dRow.values, ['Days', 'PayableDays', 'TotalDays']), 0) ||
              inclusiveDaysBetween(dFrom, dUpto);
            const dailyRate = toNumber(pickCol(dRow.values, ['DailyRate', 'Rate', 'SalaryRate']), 0);
            const amount =
              toNumber(pickCol(dRow.values, ['Amount', 'LineAmount', 'SalaryAmount']), 0) ||
              round2(days * dailyRate);
            linesToInsert.push({
              vehicleId: dVeh.id,
              fromDate: dFrom,
              uptoDate: dUpto,
              days: round2(days).toFixed(2),
              dailyRate: round2(dailyRate).toFixed(2),
              amount: round2(amount).toFixed(2),
              remarks: cleanText(pickCol(dRow.values, ['Remarks'])),
              sortOrder: sortIdx++,
            });
          }

          // Fallback single line if legacy dump stored flat header with VehicleNo / Days / Rate
          if (linesToInsert.length === 0) {
            const headerVeh =
              resolveVehicle(
                pickCol(row.values, ['VehicleId', 'VehId']),
                pickCol(row.values, ['VehicleNo', 'VehNo', 'RegistrationNo'])
              ) ||
              (drv.assignedVehicleId
                ? Array.from(vehByReg.values()).find((v) => v.id === drv.assignedVehicleId)
                : undefined) ||
              Array.from(vehByReg.values())[0];

            if (headerVeh) {
              const days =
                toNumber(pickCol(row.values, ['TotalPayableDays', 'Days', 'PayableDays']), 0) ||
                inclusiveDaysBetween(fromDate, uptoDate);
              const totalAmt = toNumber(pickCol(row.values, ['TotalAmount', 'Amount', 'SalaryAmount']), 0);
              const dailyRate =
                toNumber(pickCol(row.values, ['DailyRate', 'Rate']), 0) ||
                (days > 0 ? round2(totalAmt / days) : 0);
              linesToInsert.push({
                vehicleId: headerVeh.id,
                fromDate,
                uptoDate,
                days: round2(days).toFixed(2),
                dailyRate: round2(dailyRate).toFixed(2),
                amount: round2(totalAmt || days * dailyRate).toFixed(2),
                remarks,
                sortOrder: 1,
              });
            }
          }

          const totalPayableDays =
            toNumber(pickCol(row.values, ['TotalPayableDays', 'Days', 'PayableDays']), 0) ||
            round2(linesToInsert.reduce((s, l) => s + Number(l.days), 0));
          const totalAmount =
            toNumber(pickCol(row.values, ['TotalAmount', 'Amount', 'NetPayable']), 0) ||
            round2(linesToInsert.reduce((s, l) => s + Number(l.amount), 0));

          await runInSavepoint(
            tx,
            'driverSalarySettlements',
            tbl.tableName,
            row.rowIndex,
            settlementNumber,
            async () => {
              const existing = settleByNum.get(settlementNumber);
              let savedHeader: typeof exSettlements[number];

              if (existing) {
                if (duplicateMode === 'update') {
                  const [updated] = await tx
                    .update(driverSalarySettlements)
                    .set({
                      driverId: drv.id,
                      settlementDate,
                      fromDate,
                      uptoDate,
                      totalPayableDays: round2(totalPayableDays).toFixed(2),
                      totalAmount: round2(totalAmount).toFixed(2),
                      paymentMode,
                      paymentReference,
                      remarks,
                      updatedAt: new Date(),
                    })
                    .where(
                      and(
                        eq(driverSalarySettlements.id, existing.id),
                        eq(driverSalarySettlements.companyId, companyId)
                      )
                    )
                    .returning();
                  await tx
                    .delete(driverSalarySettlementLines)
                    .where(
                      and(
                        eq(driverSalarySettlementLines.settlementId, existing.id),
                        eq(driverSalarySettlementLines.companyId, companyId)
                      )
                    );
                  savedHeader = updated;
                  settleByNum.set(settlementNumber, updated);
                  if (legacyId) settleByLegacyId.set(legacyId, updated);
                  cats.driverSalarySettlements.updated++;
                } else {
                  if (legacyId) settleByLegacyId.set(legacyId, existing);
                  cats.driverSalarySettlements.skipped++;
                  return;
                }
              } else {
                const [created] = await tx
                  .insert(driverSalarySettlements)
                  .values({
                    companyId,
                    settlementNumber,
                    driverId: drv.id,
                    settlementDate,
                    fromDate,
                    uptoDate,
                    totalPayableDays: round2(totalPayableDays).toFixed(2),
                    totalAmount: round2(totalAmount).toFixed(2),
                    paymentMode,
                    paymentReference,
                    remarks,
                    createdBy: userId,
                  })
                  .returning();
                savedHeader = created;
                settleByNum.set(settlementNumber, created);
                if (legacyId) settleByLegacyId.set(legacyId, created);
                cats.driverSalarySettlements.imported++;
              }

              if (linesToInsert.length > 0) {
                await tx.insert(driverSalarySettlementLines).values(
                  linesToInsert.map((l) => ({
                    companyId,
                    settlementId: savedHeader.id,
                    ...l,
                  }))
                );
              }
            }
          );
        }
      }

      // 4E. Vehicle Owner Statements (`tblstatementsregister` & optional trip details)
      const stmtDetailsByHeaderKey = new Map<string, ParsedSqlRow[]>();
      for (const dtbl of getTablesForRole(parsed, 'statement_details')) {
        for (const row of dtbl.rows) {
          const hdrId = cleanText(pickCol(row.values, ['StatementId', 'StatementRecordNo', 'MasterId']));
          const hdrNo = cleanSpacedUpper(pickCol(row.values, ['StatementNo', 'StatementNumber', 'StmtNo']));
          const key = hdrId ? `ID:${hdrId}` : hdrNo ? `NO:${hdrNo}` : '';
          if (!key) continue;
          const list = stmtDetailsByHeaderKey.get(key) || [];
          list.push(row);
          stmtDetailsByHeaderKey.set(key, list);
        }
      }

      for (const tbl of getTablesForRole(parsed, 'statements_register')) {
        for (const row of tbl.rows) {
          cats.ownerStatements.found++;
          const legacyId = getLegacyRecordId(row.values);
          const statementNumber =
            cleanSpacedUpper(pickCol(row.values, ['StatementNo', 'StatementNumber', 'StmtNo'])) ||
            `LEG-STMT-${legacyId || row.rowIndex}`;
          const statementDate =
            toIsoDate(pickCol(row.values, ['StatementDate', 'Date', 'EntryDate'])) ||
            new Date().toISOString().slice(0, 10);
          const financialYear =
            cleanText(pickCol(row.values, ['FinancialYear', 'FY', 'FinYear'])) ||
            computeFinancialYearFromDate(statementDate);
          const fromDate = toIsoDate(pickCol(row.values, ['FromDate'])) || statementDate;
          const uptoDate = toIsoDate(pickCol(row.values, ['UptoDate', 'ToDate'])) || statementDate;

          let owner = resolveOwner(
            pickCol(row.values, ['OwnerId', 'VehicleOwnerId', 'TransporterId']),
            pickCol(row.values, ['OwnerName', 'VehicleOwnerName', 'TransporterName', 'AccountName'])
          );
          const filterVeh = resolveVehicle(
            pickCol(row.values, ['VehicleId', 'FilterVehicleId']),
            pickCol(row.values, ['VehicleNo', 'FilterVehicleNo', 'RegistrationNo'])
          );
          if (!owner && filterVeh) {
            owner = ownerByName.get(filterVeh.ownerName.trim().toLowerCase());
          }
          if (!owner) {
            recordRowFailure(
              'ownerStatements',
              tbl.tableName,
              row.rowIndex,
              `${statementNumber} (${financialYear})`,
              `Vehicle Owner could not be matched for statement ${statementNumber}.`
            );
            continue;
          }

          const tripsToInsert: Array<{
            lrId: number | null;
            vehicleId: number | null;
            tripDate: string | null;
            lrNumber: string | null;
            routeSummary: string | null;
            grossFreight: string;
            shortageDeduction: string;
            advanceDeduction: string;
            dieselDeduction: string;
            remarks: string | null;
            sortOrder: number;
          }> = [];
          const matchedLrIds = new Set<number>();
          let sortIdx = 1;

          const detailRows = [
            ...(legacyId ? stmtDetailsByHeaderKey.get(`ID:${legacyId}`) || [] : []),
            ...(stmtDetailsByHeaderKey.get(`NO:${statementNumber}`) || []),
          ];
          for (const dRow of detailRows) {
            const detLr = resolveLr(
              pickCol(dRow.values, ['TripRecordNo', 'LRId']),
              pickCol(dRow.values, ['LRNo', 'LRNumber'])
            );
            const detVeh = resolveVehicle(
              pickCol(dRow.values, ['VehicleId', 'VehId']),
              pickCol(dRow.values, ['VehicleNo', 'VehNo', 'RegistrationNo'])
            );
            if (detLr) matchedLrIds.add(detLr.id);
            tripsToInsert.push({
              lrId: detLr?.id ?? null,
              vehicleId: detVeh?.id ?? detLr?.vehicleId ?? filterVeh?.id ?? null,
              tripDate: toIsoDate(pickCol(dRow.values, ['TripDate', 'LRDate'])) || detLr?.lrDate || null,
              lrNumber: detLr?.lrNumber || cleanSpacedUpper(pickCol(dRow.values, ['LRNo', 'LRNumber'])),
              routeSummary:
                cleanText(pickCol(dRow.values, ['RouteSummary', 'Route'])) ||
                (detLr ? `${detLr.loadingStation} -> ${detLr.destinationStation} (${detLr.productName})` : null),
              grossFreight: round2(
                toNumber(pickCol(dRow.values, ['GrossFreight', 'Freight', 'Amount']), Number(detLr?.totalFreight || 0))
              ).toFixed(2),
              shortageDeduction: round2(toNumber(pickCol(dRow.values, ['ShortageDeduction', 'Shortage']), 0)).toFixed(2),
              advanceDeduction: round2(toNumber(pickCol(dRow.values, ['AdvanceDeduction', 'Advance']), 0)).toFixed(2),
              dieselDeduction: round2(toNumber(pickCol(dRow.values, ['DieselDeduction', 'Diesel']), 0)).toFixed(2),
              remarks: cleanText(pickCol(dRow.values, ['Remarks'])),
              sortOrder: sortIdx++,
            });
          }

          // Match LRs linked via StatementNo / StatementRecordNo
          for (const lrRow of lrByNumber.values()) {
            const cf = (lrRow.customFields || {}) as Record<string, unknown>;
            const legStmtRef = String(cf.legacyStatementRef || '').trim().toUpperCase();
            if (
              legStmtRef &&
              (legStmtRef === statementNumber || (legacyId && legStmtRef === legacyId.toUpperCase())) &&
              !matchedLrIds.has(lrRow.id)
            ) {
              matchedLrIds.add(lrRow.id);
              tripsToInsert.push({
                lrId: lrRow.id,
                vehicleId: lrRow.vehicleId,
                tripDate: lrRow.lrDate,
                lrNumber: lrRow.lrNumber,
                routeSummary: `${lrRow.loadingStation} -> ${lrRow.destinationStation} (${lrRow.productName})`,
                grossFreight: lrRow.totalFreight,
                shortageDeduction: round2(Number(lrRow.shortageTransporterAmount || 0)).toFixed(2),
                advanceDeduction: '0.00',
                dieselDeduction: '0.00',
                remarks: null,
                sortOrder: sortIdx++,
              });
            }
          }

          const explicitLrList = cleanText(pickCol(row.values, ['LRIds', 'LRNumbers', 'TripRecordNos']));
          if (explicitLrList) {
            for (const tok of explicitLrList.split(/[,;|]+/).map((s) => s.trim()).filter(Boolean)) {
              const found = resolveLr(tok, tok);
              if (found && !matchedLrIds.has(found.id)) {
                matchedLrIds.add(found.id);
                tripsToInsert.push({
                  lrId: found.id,
                  vehicleId: found.vehicleId,
                  tripDate: found.lrDate,
                  lrNumber: found.lrNumber,
                  routeSummary: `${found.loadingStation} -> ${found.destinationStation} (${found.productName})`,
                  grossFreight: found.totalFreight,
                  shortageDeduction: round2(Number(found.shortageTransporterAmount || 0)).toFixed(2),
                  advanceDeduction: '0.00',
                  dieselDeduction: '0.00',
                  remarks: null,
                  sortOrder: sortIdx++,
                });
              }
            }
          }

          const grossFreight =
            toNumber(pickCol(row.values, ['GrossFreight', 'TotalFreight', 'FreightAmount']), 0) ||
            round2(tripsToInsert.reduce((s, t) => s + Number(t.grossFreight), 0));
          const shortageDeduction = toNumber(pickCol(row.values, ['ShortageDeduction', 'ShortageAmount']), 0);
          const advanceDeduction = toNumber(pickCol(row.values, ['AdvanceDeduction', 'AdvanceAmount']), 0);
          const dieselDeduction = toNumber(pickCol(row.values, ['DieselDeduction', 'DieselAmount']), 0);
          const tdsPercent = toNumber(pickCol(row.values, ['TDSPercent', 'TDSRate']), Number(owner.tdsRate || 0));
          const tdsAmount =
            toNumber(pickCol(row.values, ['TDSAmount', 'TDS']), 0) ||
            round2((grossFreight * tdsPercent) / 100);
          const serviceCharge = toNumber(pickCol(row.values, ['ServiceCharge', 'Commission']), 0);
          const roundOff = toNumber(pickCol(row.values, ['RoundOff']), 0);
          const netPayableAmount =
            toNumber(pickCol(row.values, ['NetPayableAmount', 'NetPayable', 'NetAmount']), 0) ||
            round2(
              grossFreight - shortageDeduction - advanceDeduction - dieselDeduction - tdsAmount - serviceCharge + roundOff
            );
          const totalTrips =
            Math.round(toNumber(pickCol(row.values, ['TotalTrips', 'TripCount']), 0)) || tripsToInsert.length;
          const filterFromStation = cleanText(pickCol(row.values, ['FilterFromStation', 'FromStation']));
          const filterToStation = cleanText(pickCol(row.values, ['FilterToStation', 'ToStation']));
          const paySt = (cleanText(pickCol(row.values, ['PaymentStatus', 'Status'])) || 'Unpaid').toLowerCase();
          const paymentStatus = paySt.includes('paid') && !paySt.includes('un')
            ? 'Paid'
            : paySt.includes('part')
            ? 'Partial'
            : 'Unpaid';
          const remarks = cleanText(pickCol(row.values, ['Remarks', 'Narration']));

          const stmtKey = `${financialYear}::${statementNumber}`;
          await runInSavepoint(tx, 'ownerStatements', tbl.tableName, row.rowIndex, statementNumber, async () => {
            const existing = stmtByKey.get(stmtKey);
            let savedStmt: typeof exStatements[number];

            if (existing) {
              if (duplicateMode === 'update') {
                const [updated] = await tx
                  .update(ownerStatements)
                  .set({
                    statementDate,
                    vehicleOwnerId: owner!.id,
                    fromDate,
                    uptoDate,
                    filterVehicleId: filterVeh?.id ?? null,
                    filterFromStation,
                    filterToStation,
                    totalTrips,
                    grossFreight: round2(grossFreight).toFixed(2),
                    shortageDeduction: round2(shortageDeduction).toFixed(2),
                    advanceDeduction: round2(advanceDeduction).toFixed(2),
                    dieselDeduction: round2(dieselDeduction).toFixed(2),
                    tdsPercent: round2(tdsPercent).toFixed(2),
                    tdsAmount: round2(tdsAmount).toFixed(2),
                    serviceCharge: round2(serviceCharge).toFixed(2),
                    roundOff: round2(roundOff).toFixed(2),
                    netPayableAmount: round2(netPayableAmount).toFixed(2),
                    paymentStatus,
                    remarks,
                    updatedAt: new Date(),
                  })
                  .where(and(eq(ownerStatements.id, existing.id), eq(ownerStatements.companyId, companyId)))
                  .returning();
                await tx
                  .delete(ownerStatementTrips)
                  .where(and(eq(ownerStatementTrips.statementId, existing.id), eq(ownerStatementTrips.companyId, companyId)));
                savedStmt = updated;
                stmtByKey.set(stmtKey, updated);
                if (legacyId) stmtByLegacyId.set(legacyId, updated);
                cats.ownerStatements.updated++;
              } else {
                if (legacyId) stmtByLegacyId.set(legacyId, existing);
                cats.ownerStatements.skipped++;
                return;
              }
            } else {
              const [created] = await tx
                .insert(ownerStatements)
                .values({
                  companyId,
                  statementNumber,
                  financialYear,
                  statementDate,
                  vehicleOwnerId: owner!.id,
                  fromDate,
                  uptoDate,
                  filterVehicleId: filterVeh?.id ?? null,
                  filterFromStation,
                  filterToStation,
                  totalTrips,
                  grossFreight: round2(grossFreight).toFixed(2),
                  shortageDeduction: round2(shortageDeduction).toFixed(2),
                  advanceDeduction: round2(advanceDeduction).toFixed(2),
                  dieselDeduction: round2(dieselDeduction).toFixed(2),
                  tdsPercent: round2(tdsPercent).toFixed(2),
                  tdsAmount: round2(tdsAmount).toFixed(2),
                  serviceCharge: round2(serviceCharge).toFixed(2),
                  roundOff: round2(roundOff).toFixed(2),
                  netPayableAmount: round2(netPayableAmount).toFixed(2),
                  paymentStatus,
                  remarks,
                  createdBy: userId,
                })
                .returning();
              savedStmt = created;
              stmtByKey.set(stmtKey, created);
              if (legacyId) stmtByLegacyId.set(legacyId, created);
              cats.ownerStatements.imported++;
            }

            if (tripsToInsert.length > 0) {
              await tx.insert(ownerStatementTrips).values(
                tripsToInsert.map((t) => ({
                  companyId,
                  statementId: savedStmt.id,
                  ...t,
                }))
              );
              const lrIdsToMark = tripsToInsert
                .map((t) => t.lrId)
                .filter((x): x is number => Boolean(x));
              for (const lrId of lrIdsToMark) {
                await tx
                  .update(lrs)
                  .set({ statementStatus: 'settled', updatedAt: new Date() })
                  .where(and(eq(lrs.id, lrId), eq(lrs.companyId, companyId)));
              }
            }
          });
        }
      }

      // Advance company next-number sequences safely if imported numbers are higher
      const companyPatches: Record<string, unknown> = {};
      if (maxImportedLrNum >= (comp.lrNextNumber || 1001)) {
        companyPatches.lrNextNumber = maxImportedLrNum + 1;
      }
      if (maxImportedBillNum >= (comp.invoiceNextNumber || 1001)) {
        companyPatches.invoiceNextNumber = maxImportedBillNum + 1;
      }
      if (Object.keys(companyPatches).length > 0) {
        companyPatches.updatedAt = new Date();
        await tx.update(companies).set(companyPatches).where(eq(companies.id, companyId));
      }
    });
  } catch (err) {
    rolledBack = true;
    throw err;
  }

  const totals = CATEGORY_KEYS.reduce(
    (acc, key) => {
      acc.found += cats[key].found;
      acc.imported += cats[key].imported;
      acc.updated += cats[key].updated;
      acc.skipped += cats[key].skipped;
      acc.failed += cats[key].failed;
      return acc;
    },
    { found: 0, imported: 0, updated: 0, skipped: 0, failed: 0 }
  );

  await logAudit({
    companyId,
    userId,
    userEmail,
    action: importMode === 'clear_and_fresh' ? 'LEGACY_SQL_FRESH_IMPORT' : 'LEGACY_SQL_IMPORT',
    entityType: 'company_legacy_sql',
    entityId: companyId,
    summary:
      importMode === 'clear_and_fresh'
        ? `Legacy SQL Clear & Fresh Import: cleared ${clearedSummary?.totalCleared || 0} old records, imported ${totals.imported} records (${totals.updated} system updates, ${totals.skipped} skipped, ${totals.failed} failed) into ${comp.name}`
        : `Legacy SQL Backup Import (${requestedDuplicateMode} mode): ${totals.imported} imported, ${totals.updated} updated, ${totals.skipped} skipped, ${totals.failed} failed across ${comp.name}`,
  });

  return {
    companyId: comp.id,
    companyName: comp.name,
    importMode,
    duplicateMode: requestedDuplicateMode,
    durationMs: Date.now() - startMs,
    rolledBack,
    clearedSummary,
    categories: cats,
    totals,
    warnings,
    failures,
  };
}
