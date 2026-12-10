import { relations, sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. MULTI-TENANT COMPANIES
export const companies = pgTable(
  'companies',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    legalName: text('legal_name').notNull(),
    gstin: text('gstin'),
    pan: text('pan'),
    address: text('address'),
    city: text('city'),
    state: text('state'),
    pincode: text('pincode'),
    phone: text('phone'),
    email: text('email'),
    lrPrefix: text('lr_prefix').notNull().default('LR'),
    lrNextNumber: integer('lr_next_number').notNull().default(1001),
    invoicePrefix: text('invoice_prefix').notNull().default('INV'),
    invoiceNextNumber: integer('invoice_next_number').notNull().default(1001),
    purchasePrefix: text('purchase_prefix').notNull().default('PUR'),
    purchaseNextNumber: integer('purchase_next_number').notNull().default(101),
    defaultGstRate: numeric('default_gst_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('18.00'),
    marketTdsRate: numeric('market_tds_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('2.00'),
    driverBhathaRate: numeric('driver_bhatha_rate', { precision: 10, scale: 2 })
      .notNull()
      .default('400.00'),
    billingCycleDays: jsonb('billing_cycle_days')
      .$type<number[]>()
      .notNull()
      .default([10, 20, 30]),
    remainingSalaryAdjustmentMode: text('remaining_salary_adjustment_mode')
      .notNull()
      .default('vehicle_monthly_pnl'), // vehicle_monthly_pnl | adjust_by_average | adjust_by_lr_receive_date
    businessRules: jsonb('business_rules')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    fastagCorporateId: text('fastag_corporate_id'),
    fastagWalletThreshold: numeric('fastag_wallet_threshold', {
      precision: 12,
      scale: 2,
    })
      .notNull()
      .default('50000.00'),
    financialYear: text('financial_year').notNull().default('2026-27'),
    subscriptionPlan: text('subscription_plan').notNull().default('enterprise'),
    operatingModel: text('operating_model').notNull().default('self_managed'),
    brandingAssets: jsonb('branding_assets')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('companies_status_idx').on(table.status)]
);

// 2. USERS (LINKED TO FIREBASE AUTH UID)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  phone: text('phone'),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  status: text('status').notNull().default('active'),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 3. USER-COMPANY ROLE ASSIGNMENTS (MULTI-COMPANY RBAC)
export const userCompanyRoles = pgTable(
  'user_company_roles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('company_owner'),
    permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
    isDefault: boolean('is_default').notNull().default(false),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ucr_user_company_uidx').on(table.userId, table.companyId),
    index('ucr_company_idx').on(table.companyId),
  ]
);

// 4. CONFIGURABLE TRANSPORT WORKFLOW PER COMPANY
export const workflowConfigs = pgTable(
  'workflow_configs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    stepKey: text('step_key').notNull(),
    stepName: text('step_name').notNull(),
    stepOrder: integer('step_order').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    requiresApproval: boolean('requires_approval').notNull().default(false),
    gateRule: text('gate_rule'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('wf_company_step_uidx').on(table.companyId, table.stepKey),
  ]
);

// 5. CUSTOMER MASTER
export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    customerName: text('customer_name').notNull(),
    companyName: text('company_name').notNull(),
    tradeName: text('trade_name'),
    partyCategory: text('party_category').notNull().default('regular_freight'), // regular_freight | other_transport
    gstApplicability: text('gst_applicability').notNull().default('taxable_gst'), // taxable_gst | non_gst | custom
    customGstRate: numeric('custom_gst_rate', { precision: 5, scale: 2 }),
    gstin: text('gstin'),
    gstStateCode: text('gst_state_code'),
    gstStatus: text('gst_status'),
    gstVerifiedAt: timestamp('gst_verified_at'),
    pan: text('pan'),
    address: text('address'),
    billingAddress: text('billing_address'),
    state: text('state'),
    contactPerson: text('contact_person'),
    mobile: text('mobile').notNull(),
    email: text('email'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(30),
    creditLimit: numeric('credit_limit', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    balanceType: text('balance_type').notNull().default('dr'),
    status: text('status').notNull().default('active'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('customers_company_idx').on(table.companyId),
    index('customers_gstin_idx').on(table.companyId, table.gstin),
    uniqueIndex('customers_company_gstin_uidx')
      .on(table.companyId, table.gstin)
      .where(sql`${table.gstin} IS NOT NULL AND ${table.gstin} <> ''`),
    index('customers_mobile_idx').on(table.companyId, table.mobile),
  ]
);

// 6. CONSIGNOR & CONSIGNEE MASTER
export const consignorsConsignees = pgTable(
  'consignors_consignees',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    partyType: text('party_type').notNull().default('both'),
    name: text('name').notNull(),
    gstin: text('gstin'),
    address: text('address'),
    city: text('city'),
    mapAddress: text('map_address'),
    landmark: text('landmark'),
    latitude: numeric('latitude', { precision: 10, scale: 6 }),
    longitude: numeric('longitude', { precision: 10, scale: 6 }),
    contactPerson: text('contact_person'),
    mobile: text('mobile'),
    linkedCustomerId: integer('linked_customer_id').references(
      () => customers.id,
      { onDelete: 'set null' }
    ),
    billingMode: text('billing_mode').notNull().default('billed_to_customer'),
    status: text('status').notNull().default('active'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('cc_company_idx').on(table.companyId)]
);

// 7. SUPPLIER MASTER
export const suppliers = pgTable(
  'suppliers',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    supplierName: text('supplier_name').notNull(),
    supplierType: text('supplier_type').notNull().default('fuel_pump'),
    gstin: text('gstin'),
    address: text('address'),
    contactPerson: text('contact_person'),
    mobile: text('mobile').notNull(),
    email: text('email'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(15),
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    balanceType: text('balance_type').notNull().default('cr'),
    status: text('status').notNull().default('active'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('suppliers_company_idx').on(table.companyId),
    uniqueIndex('suppliers_company_gstin_uidx')
      .on(table.companyId, table.gstin)
      .where(sql`${table.gstin} IS NOT NULL AND ${table.gstin} <> ''`),
  ]
);

// 8. VEHICLE MASTER
export const vehicles = pgTable(
  'vehicles',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    registrationNumber: text('registration_number').notNull(),
    vehicleType: text('vehicle_type').notNull(),
    ownerName: text('owner_name').notNull(),
    ownershipType: text('ownership_type').notNull().default('owned'), // owned | attached | market_hired
    marketVendorId: integer('market_vendor_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    vehicleOwnerId: integer('vehicle_owner_id').references(() => vehicleOwners.id, {
      onDelete: 'set null',
    }),
    chassisNumber: text('chassis_number'),
    engineNumber: text('engine_number'),
    insuranceExpiry: text('insurance_expiry'),
    fitnessExpiry: text('fitness_expiry'),
    permitExpiry: text('permit_expiry'),
    pucExpiry: text('puc_expiry'),
    fastagId: text('fastag_id'),
    fastagBank: text('fastag_bank').default('HDFC Bank'),
    fuelType: text('fuel_type').notNull().default('diesel'),
    capacityMt: numeric('capacity_mt', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    loadedMileageKmpl: numeric('loaded_mileage_kmpl', { precision: 6, scale: 2 }),
    emptyMileageKmpl: numeric('empty_mileage_kmpl', { precision: 6, scale: 2 }),
    tankCapacityLitres: numeric('tank_capacity_litres', { precision: 8, scale: 2 }),
    externalGpsDeviceId: text('external_gps_device_id'),
    tollCategory: text('toll_category'),
    insuranceType: text('insurance_type'),
    idvInsurance: numeric('idv_insurance', { precision: 14, scale: 2 }),
    insurancePolicyNumber: text('insurance_policy_number'),
    insuranceCompany: text('insurance_company'),
    purchaseDate: text('purchase_date'),
    status: text('status').notNull().default('available'), // available | at_kandla | loaded | in_transit | at_destination | returning | under_maintenance | inactive
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('vehicles_company_reg_uidx').on(
      table.companyId,
      table.registrationNumber
    ),
    index('vehicles_company_idx').on(table.companyId),
  ]
);

// 8B. VEHICLE OWNER MASTER (OWN, GROUP, ATTACHED & MARKET FLEET OWNERS)
export const vehicleOwners = pgTable(
  'vehicle_owners',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    ownerName: text('owner_name').notNull(),
    companyName: text('company_name'),
    ownershipType: text('ownership_type').notNull().default('attached'), // owned | group | attached | market
    pan: text('pan'),
    gstin: text('gstin'),
    tdsRate: numeric('tds_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('1.00'),
    commissionRate: numeric('commission_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    mobile: text('mobile').notNull(),
    email: text('email'),
    address: text('address'),
    city: text('city'),
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    balanceType: text('balance_type').notNull().default('cr'), // cr | dr
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_owners_company_idx').on(table.companyId),
    index('veh_owners_pan_idx').on(table.companyId, table.pan),
    uniqueIndex('veh_owners_company_pan_uidx')
      .on(table.companyId, table.pan)
      .where(sql`${table.pan} IS NOT NULL AND ${table.pan} <> ''`),
  ]
);

// 8C. VEHICLE OWNER DETAILS (BANK, KYC, 194C TDS DECLARATION & SETTLEMENT PREFERENCES)
export const vehicleOwnerDetails = pgTable(
  'vehicle_owner_details',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    ownerId: integer('owner_id')
      .references(() => vehicleOwners.id, { onDelete: 'cascade' })
      .notNull(),
    accountHolderName: text('account_holder_name').notNull(),
    bankName: text('bank_name').notNull(),
    branchName: text('branch_name'),
    accountNumber: text('account_number').notNull(),
    ifscCode: text('ifsc_code').notNull(),
    upiId: text('upi_id'),
    aadhaarNumber: text('aadhaar_number'),
    panVerified: boolean('pan_verified').notNull().default(false),
    tdsDeclarationSubmitted: boolean('tds_declaration_submitted')
      .notNull()
      .default(false),
    fleetCount: integer('fleet_count').notNull().default(1),
    preferredPaymentMode: text('preferred_payment_mode')
      .notNull()
      .default('neft_rtgs'), // neft_rtgs | imps | cheque | upi | cash
    remarks: text('remarks'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_owner_details_company_idx').on(table.companyId),
    index('veh_owner_details_owner_idx').on(table.companyId, table.ownerId),
  ]
);

// 8C2. CONFIGURABLE VEHICLE DOCUMENT TYPE MASTER (PRE-SEEDED WITH 11 DEFAULT TANKER/TRANSPORT DOCS)
export const vehicleDocumentTypes = pgTable(
  'vehicle_document_types',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('veh_doc_types_company_code_uidx').on(table.companyId, table.code),
    index('veh_doc_types_company_idx').on(table.companyId),
  ]
);

// 8D. VEHICLE DOCUMENTS MASTER (INSURANCE, FITNESS, PERMITS, PUC, RC, TAX, CALIBRATION, HAZMAT)
export const vehicleDocuments = pgTable(
  'vehicle_documents',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    documentTypeId: integer('document_type_id').references(() => vehicleDocumentTypes.id, {
      onDelete: 'set null',
    }),
    documentType: text('document_type').notNull(), // slug e.g. puc | national_permit | gujarat_permit | insurance | fitness | fire_certificate | form_9_explosive | rule_18 | rule_19 | deepak_suraksha | calibration
    documentName: text('document_name'),
    documentNumber: text('document_number').notNull().default(''),
    issuingAuthority: text('issuing_authority'), // Agency
    issueDate: text('issue_date'), // Start Date
    expiryDate: text('expiry_date'), // Expiry Date
    expiryKm: numeric('expiry_km', { precision: 12, scale: 2 }),
    expiryHours: numeric('expiry_hours', { precision: 10, scale: 2 }),
    renewalCost: numeric('renewal_cost', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    reminderDays: integer('reminder_days').notNull().default(30),
    remarks: text('remarks'), // Document Description
    attachmentDocId: integer('attachment_doc_id').references(() => documents.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('valid'), // valid | expiring_soon | expired | renewed
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_docs_company_idx').on(table.companyId),
    index('veh_docs_vehicle_idx').on(table.companyId, table.vehicleId),
    index('veh_docs_type_idx').on(table.companyId, table.documentTypeId),
  ]
);

// 8E. VEHICLE LOANS & FINANCE MASTER
export const vehicleLoans = pgTable(
  'vehicle_loans',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    financierName: text('financier_name').notNull(), // e.g. HDFC Bank, Sundaram Finance, Cholamandalam
    loanAccountNumber: text('loan_account_number').notNull().default(''),
    totalLoanAmount: numeric('total_loan_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    interestRate: numeric('interest_rate', { precision: 6, scale: 3 })
      .notNull()
      .default('0.000'),
    tenureMonths: integer('tenure_months').notNull().default(36),
    monthlyEmiAmount: numeric('monthly_emi_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    emiStartDate: text('emi_start_date').notNull(), // YYYY-MM-DD
    emiEndDate: text('emi_end_date').notNull(), // YYYY-MM-DD
    autoDebitDay: integer('auto_debit_day').notNull().default(5), // 1..31
    bankAccountId: integer('bank_account_id')
      .references(() => accounts.id, { onDelete: 'restrict' })
      .notNull(),
    status: text('status').notNull().default('active'), // active | closed | foreclosed
    autoDebitEnabled: boolean('auto_debit_enabled').notNull().default(true),
    notes: text('notes'),
    sanctionLetterDocId: integer('sanction_letter_doc_id').references(() => documents.id, {
      onDelete: 'set null',
    }),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_loans_company_idx').on(table.companyId),
    index('veh_loans_vehicle_idx').on(table.companyId, table.vehicleId),
    index('veh_loans_autodebit_idx').on(table.companyId, table.status, table.autoDebitEnabled),
  ]
);

// 8F. VEHICLE LOAN MONTHLY EMI SCHEDULE & ACCOUNTING POSTING LEDGER
export const vehicleLoanEmis = pgTable(
  'vehicle_loan_emis',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    loanId: integer('loan_id')
      .references(() => vehicleLoans.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    installmentNumber: integer('installment_number').notNull(), // 1..N
    dueDate: text('due_date').notNull(), // YYYY-MM-DD
    emiAmount: numeric('emi_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    principalComponent: numeric('principal_component', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    interestComponent: numeric('interest_component', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    status: text('status').notNull().default('upcoming'), // upcoming | due_today | overdue | auto_posted | manually_paid | historical_paid
    postedDate: text('posted_date'), // YYYY-MM-DD when posted/paid
    voucherId: integer('voucher_id').references(() => vouchers.id, { onDelete: 'set null' }),
    voucherNumber: text('voucher_number'),
    vehicleExpenseId: integer('vehicle_expense_id').references(() => vehicleExpenses.id, {
      onDelete: 'set null',
    }),
    autoDebitSuppressed: boolean('auto_debit_suppressed').notNull().default(false),
    repostCount: integer('repost_count').notNull().default(0),
    remarks: text('remarks'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('veh_loan_emis_loan_inst_uidx').on(
      table.companyId,
      table.loanId,
      table.installmentNumber
    ),
    index('veh_loan_emis_company_due_idx').on(table.companyId, table.dueDate),
    index('veh_loan_emis_loan_idx').on(table.companyId, table.loanId),
    index('veh_loan_emis_vehicle_idx').on(table.companyId, table.vehicleId),
  ]
);

// 9. DRIVER MASTER (ALWAYS INCLUDES FATHER'S NAME)
export const drivers = pgTable(
  'drivers',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    fullName: text('full_name').notNull(),
    fatherName: text('father_name').notNull(),
    mobile: text('mobile').notNull(),
    address: text('address'),
    dateOfBirth: text('date_of_birth'),
    licenceNumber: text('licence_number').notNull(),
    licenceExpiry: text('licence_expiry'),
    hazardousLicenceNumber: text('hazardous_licence_number'),
    hazardousLicenceExpiry: text('hazardous_licence_expiry'),
    chLicenceNumber: text('ch_licence_number'),
    chLicenceExpiry: text('ch_licence_expiry'),
    joiningDate: text('joining_date'),
    salaryType: text('salary_type').notNull().default('per_trip'),
    salaryRate: numeric('salary_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    openingBalance: numeric('opening_balance', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    advanceBalance: numeric('advance_balance', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    assignedVehicleId: integer('assigned_vehicle_id').references(
      () => vehicles.id,
      { onDelete: 'set null' }
    ),
    vehicleAssignedFrom: text('vehicle_assigned_from'),
    vehicleAssignedTo: text('vehicle_assigned_to'),
    documentNotes: text('document_notes'),
    status: text('status').notNull().default('active'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('drivers_company_idx').on(table.companyId),
    uniqueIndex('drivers_company_dl_uidx').on(
      table.companyId,
      table.licenceNumber
    ),
  ]
);

// 9B. DRIVER VEHICLE ASSIGNMENTS HISTORY (WITH ASSIGN & UNASSIGN DATES)
export const driverVehicleAssignments = pgTable(
  'driver_vehicle_assignments',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    driverId: integer('driver_id')
      .references(() => drivers.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    assignedDate: text('assigned_date').notNull(),
    unassignedDate: text('unassigned_date'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('drv_veh_assign_company_idx').on(table.companyId),
    index('drv_veh_assign_driver_idx').on(table.driverId),
    index('drv_veh_assign_vehicle_idx').on(table.vehicleId),
  ]
);

// 10. OTHER REFERENCE MASTERS (Products, Stations, Loading/Unloading Locations, Pumps, Banks, Accounts, Expense Categories, Vehicle Types, GST Rates)
export const referenceMasters = pgTable(
  'reference_masters',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    masterType: text('master_type').notNull(),
    name: text('name').notNull(),
    code: text('code'),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').notNull().default('active'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('ref_masters_company_type_idx').on(table.companyId, table.masterType),
  ]
);

// 11. CUSTOMER FREIGHT & SALARY RATES
export const freightRates = pgTable(
  'freight_rates',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id')
      .references(() => customers.id, { onDelete: 'cascade' })
      .notNull(),
    productName: text('product_name').notNull(),
    fromStation: text('from_station').notNull(),
    toStation: text('to_station').notNull(),
    rateBasis: text('rate_basis').notNull().default('loading_weight'), // loading_weight | unloading_weight | fixed_trip | lower_of_loading_unloading | per_mt | per_trip | per_km
    rateAmount: numeric('rate_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    detentionRatePerDay: numeric('detention_rate_per_day', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    freeDetentionHours: integer('free_detention_hours').notNull().default(24),
    agreedAdditionalCharges: numeric('agreed_additional_charges', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    driverSalaryRate: numeric('driver_salary_rate', {
      precision: 12,
      scale: 2,
    })
      .notNull()
      .default('0.00'),
    effectiveFrom: text('effective_from'),
    effectiveTo: text('effective_to'),
    remarks: text('remarks'),
    status: text('status').notNull().default('active'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('freight_rates_company_idx').on(table.companyId)]
);

// 12. CORE OPERATIONAL TRANSACTIONS FOR LIVE DASHBOARD RECONCILIATION (LR, Unloading, Diesel, Expenses)
export const lrs = pgTable(
  'lrs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    lrNumber: text('lr_number').notNull(),
    lrDate: text('lr_date').notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id)
      .notNull(),
    driverId: integer('driver_id')
      .references(() => drivers.id)
      .notNull(),
    customerId: integer('customer_id')
      .references(() => customers.id)
      .notNull(),
    consignorId: integer('consignor_id').references(
      () => consignorsConsignees.id
    ),
    consigneeId: integer('consignee_id').references(
      () => consignorsConsignees.id
    ),
    shipToId: integer('ship_to_id').references(() => consignorsConsignees.id, {
      onDelete: 'set null',
    }),
    shipToName: text('ship_to_name'),
    productName: text('product_name').notNull(),
    loadingStation: text('loading_station').notNull(),
    destinationStation: text('destination_station').notNull(),
    grossWeight: numeric('gross_weight', { precision: 12, scale: 3 }).default(
      '0.000'
    ),
    tareWeight: numeric('tare_weight', { precision: 12, scale: 3 }).default(
      '0.000'
    ),
    netWeight: numeric('net_weight', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    freightRate: numeric('freight_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    totalFreight: numeric('total_freight', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    orderId: integer('order_id').references((): AnyPgColumn => partyOrders.id, {
      onDelete: 'set null',
    }),
    orderPlanId: integer('order_plan_id').references(
      (): AnyPgColumn => orderVehiclePlans.id,
      { onDelete: 'set null' }
    ),
    ownershipType: text('ownership_type').notNull().default('own'), // own | market
    marketVendorId: integer('market_vendor_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    loadingStatus: text('loading_status').notNull().default('loaded'), // planned | at_kandla | loaded | in_transit | unloaded | completed
    rateBasis: text('rate_basis').notNull().default('loading_weight'), // loading_weight | unloading_weight | fixed_trip | lower_of_loading_unloading
    additionalDocDetails: text('additional_doc_details'),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    gstAmount: numeric('gst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    poNumber: text('po_number'),
    freightOrderNumber: text('freight_order_number'),
    gatePassNumber: text('gate_pass_number'),
    vesselDetails: text('vessel_details'),
    terminalJetty: text('terminal_jetty'),
    tankNumber: text('tank_number'),
    billOfEntry: text('bill_of_entry'),
    unloadingDate: text('unloading_date'),
    unloadingNetWeight: numeric('unloading_net_weight', {
      precision: 12,
      scale: 3,
    }),
    shortageQty: numeric('shortage_qty', { precision: 12, scale: 3 }).default(
      '0.000'
    ),
    shortageRuleId: integer('shortage_rule_id'),
    shortagePartyExcess: numeric('shortage_party_excess', { precision: 12, scale: 3 }),
    shortagePartyAmount: numeric('shortage_party_amount', { precision: 14, scale: 2 }),
    shortageTransporterExcess: numeric('shortage_transporter_excess', { precision: 12, scale: 3 }),
    shortageTransporterAmount: numeric('shortage_transporter_amount', { precision: 14, scale: 2 }),
    shortageDriverExcess: numeric('shortage_driver_excess', { precision: 12, scale: 3 }),
    shortageDriverAmount: numeric('shortage_driver_amount', { precision: 14, scale: 2 }),
    unloadingStatus: text('unloading_status').notNull().default('pending'),
    billingStatus: text('billing_status').notNull().default('unbilled'),
    statementStatus: text('statement_status').notNull().default('unsettled'),
    podStatus: text('pod_status').notNull().default('unreturned'), // unreturned | returned
    podReturnedDate: text('pod_returned_date'),
    branchName: text('branch_name'),
    financialYear: text('financial_year'),
    approvalStatus: text('approval_status').notNull().default('none'), // none | pending | approved | rejected
    remarks: text('remarks'),
    returnStation: text('return_station'),
    loadedKm: numeric('loaded_km', { precision: 10, scale: 2 }),
    returnKm: numeric('return_km', { precision: 10, scale: 2 }),
    totalRoundTripKm: numeric('total_round_trip_km', { precision: 10, scale: 2 }),
    estimatedTripHours: numeric('estimated_trip_hours', { precision: 8, scale: 2 }),
    routeIntelCache: jsonb('route_intel_cache').$type<Record<string, unknown>>(),
    // e-Way Bill Validity Tracking (Optional)
    ewayBillNumber: text('eway_bill_number'),
    ewayBillDate: text('eway_bill_date'),
    ewayBillValidUntil: text('eway_bill_valid_until'), // ISO local datetime YYYY-MM-DDTHH:mm
    // Trip-Wise Settlement & Profitability
    tripSettlementStatus: text('trip_settlement_status').notNull().default('pending'), // pending | settled
    tripSettledDate: text('trip_settled_date'),
    tripDriverBhatta: numeric('trip_driver_bhatta', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    tripShortageDeduction: numeric('trip_shortage_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    tripSettlementNotes: text('trip_settlement_notes'),
    tripSettledBy: integer('trip_settled_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    tripSettledAt: timestamp('trip_settled_at'),
    plannedKm: numeric('planned_km', { precision: 10, scale: 2 }),
    plannedWaypoints: jsonb('planned_waypoints').$type<
      Array<{ label: string; lat: number; lng: number; legType?: 'loaded' | 'empty' }>
    >(),
    plannedPolyline: text('planned_polyline'),
    plannedRouteSummary: jsonb('planned_route_summary').$type<{
      provider: string;
      totalKm: number;
      durationMin: number;
      legCount: number;
      calculatedAt: string;
      osrmBaseUrl?: string;
      legs?: Array<{ from: string; to: string; distanceKm: number; durationMin: number }>;
    }>(),
    actualGpsKm: numeric('actual_gps_km', { precision: 10, scale: 2 }),
    attachmentDocId: integer('attachment_doc_id').references(() => documents.id, {
      onDelete: 'set null',
    }),
    ocrExtractedData: jsonb('ocr_extracted_data').$type<Record<string, unknown>>(),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('lrs_company_number_uidx').on(table.companyId, table.lrNumber),
    index('lrs_company_date_idx').on(table.companyId, table.lrDate),
  ]
);

export const dieselEntries = pgTable(
  'diesel_entries',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    entryDate: text('entry_date').notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id)
      .notNull(),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    lrNumber: text('lr_number'),
    driverId: integer('driver_id').references(() => drivers.id),
    supplierId: integer('supplier_id').references(() => suppliers.id),
    pumpName: text('pump_name').notNull(),
    quantityLitres: numeric('quantity_litres', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    ratePerLitre: numeric('rate_per_litre', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    odometerReading: integer('odometer_reading'),
    paymentMode: text('payment_mode').notNull().default('credit'),
    invoiceNumber: text('invoice_number'),
    remarks: text('remarks'),
    voucherId: integer('voucher_id').references((): AnyPgColumn => vouchers.id, {
      onDelete: 'set null',
    }),
    externalTxnId: text('external_txn_id'),
    integrationSource: text('integration_source').notNull().default('manual'),
    reconciliationStatus: text('reconciliation_status').notNull().default('verified'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('diesel_company_date_idx').on(table.companyId, table.entryDate),
    uniqueIndex('diesel_company_invoice_uidx')
      .on(table.companyId, table.invoiceNumber)
      .where(sql`${table.invoiceNumber} IS NOT NULL AND ${table.invoiceNumber} <> ''`),
    uniqueIndex('diesel_company_ext_txn_uidx')
      .on(table.companyId, table.externalTxnId)
      .where(sql`${table.externalTxnId} IS NOT NULL AND ${table.externalTxnId} <> ''`),
  ]
);

export const vehicleExpenses = pgTable(
  'vehicle_expenses',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    expenseDate: text('expense_date').notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id)
      .notNull(),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    lrNumber: text('lr_number'),
    driverId: integer('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
    category: text('category').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentMode: text('payment_mode').notNull().default('bank'),
    accountName: text('account_name').notNull().default('HDFC Current A/c'),
    referenceNumber: text('reference_number'),
    remarks: text('remarks'),
    approvalStatus: text('approval_status').notNull().default('none'), // none | pending | approved | rejected
    voucherId: integer('voucher_id').references((): AnyPgColumn => vouchers.id, {
      onDelete: 'set null',
    }),
    externalTxnId: text('external_txn_id'),
    integrationSource: text('integration_source').notNull().default('manual'),
    reconciliationStatus: text('reconciliation_status').notNull().default('verified'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_exp_company_date_idx').on(table.companyId, table.expenseDate),
    uniqueIndex('veh_exp_company_ext_txn_uidx')
      .on(table.companyId, table.externalTxnId)
      .where(sql`${table.externalTxnId} IS NOT NULL AND ${table.externalTxnId} <> ''`),
  ]
);

// 13. AUDIT LOGS (IMMUTABLE SECURITY & COMPLIANCE TRAIL)
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id').references(() => companies.id, {
      onDelete: 'set null',
    }),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    userEmail: text('user_email').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    summary: text('summary').notNull(),
    changes: jsonb('changes').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_company_created_idx').on(table.companyId, table.createdAt),
  ]
);

// 14. DOUBLE-ENTRY ACCOUNTING: CHART OF ACCOUNTS
export const accounts = pgTable(
  'accounts',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(),
    accountName: text('account_name').notNull(),
    accountGroup: text('account_group').notNull(), // Asset | Liability | Equity | Income | Expense
    subType: text('sub_type').notNull().default('General'), // Cash | Bank | Receivable | Payable | Tax | DirectExpense | DirectIncome | Capital | General
    expenseClassification: text('expense_classification').notNull().default('none'), // direct_operating | indirect_overhead | none
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    openingSide: text('opening_side').notNull().default('Dr'), // Dr | Cr
    isSystem: boolean('is_system').notNull().default(false),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('accounts_company_code_uidx').on(table.companyId, table.code),
    index('accounts_company_idx').on(table.companyId),
  ]
);

// 15. TENANT-ISOLATED DOCUMENT ATTACHMENTS (VENDOR BILL SCANS & SUPPORTING DOCS)
export const documents = pgTable(
  'documents',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull().default('draft'),
    docCategory: text('doc_category').notNull().default('VendorInvoice'),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    dataBase64: text('data_base64').notNull(),
    uploadedBy: integer('uploaded_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('documents_company_idx').on(table.companyId)]
);

// 16. DOUBLE-ENTRY ACCOUNTING VOUCHERS (PAYMENT / RECEIPT / JOURNAL / CONTRA / PURCHASE / SALES)
export const vouchers = pgTable(
  'vouchers',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    voucherNumber: text('voucher_number').notNull(),
    voucherType: text('voucher_type').notNull(),
    voucherDate: text('voucher_date').notNull(),
    supplierId: integer('supplier_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    customerId: integer('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    referenceNo: text('reference_no'),
    chequeNo: text('cheque_no'),
    narration: text('narration').notNull(),
    totalDebit: numeric('total_debit', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    totalCredit: numeric('total_credit', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    bankReconciled: boolean('bank_reconciled').notNull().default(false),
    bankClearDate: text('bank_clear_date'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('vouchers_company_num_uidx').on(
      table.companyId,
      table.voucherNumber
    ),
    index('vouchers_company_date_idx').on(table.companyId, table.voucherDate),
  ]
);

// 17. DOUBLE-ENTRY VOUCHER LINES
export const voucherLines = pgTable(
  'voucher_lines',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    voucherId: integer('voucher_id')
      .references(() => vouchers.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id')
      .references(() => accounts.id)
      .notNull(),
    debit: numeric('debit', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    credit: numeric('credit', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    lineNote: text('line_note'),
  },
  (table) => [
    index('vlines_company_voucher_idx').on(table.companyId, table.voucherId),
    index('vlines_company_account_idx').on(table.companyId, table.accountId),
  ]
);

// 18. VENDOR PURCHASE BILLS (INPUT GST ITC + TDS + BILL ALLOCATION)
export const purchaseBills = pgTable(
  'purchase_bills',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    billNumber: text('bill_number').notNull(),
    vendorBillNo: text('vendor_bill_no').notNull(),
    billDate: text('bill_date').notNull(),
    dueDate: text('due_date').notNull(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id)
      .notNull(),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    expenseAccountId: integer('expense_account_id')
      .references(() => accounts.id)
      .notNull(),
    voucherId: integer('voucher_id').references(() => vouchers.id, {
      onDelete: 'set null',
    }),
    gstMode: text('gst_mode').notNull().default('CGST_SGST'), // CGST_SGST | IGST | Exempt
    subtotal: numeric('subtotal', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    cgstAmount: numeric('cgst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    sgstAmount: numeric('sgst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    igstAmount: numeric('igst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    otherCharges: numeric('other_charges', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    tdsRate: numeric('tds_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    tdsAmount: numeric('tds_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    netPayable: numeric('net_payable', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentStatus: text('payment_status').notNull().default('Pending'), // Pending | Partial | Paid
    attachmentDocId: integer('attachment_doc_id').references(
      () => documents.id,
      { onDelete: 'set null' }
    ),
    remarks: text('remarks'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('pbills_company_num_uidx').on(table.companyId, table.billNumber),
    uniqueIndex('pbills_company_sup_vendor_bill_uidx')
      .on(table.companyId, table.supplierId, table.vendorBillNo)
      .where(sql`${table.vendorBillNo} IS NOT NULL AND ${table.vendorBillNo} <> ''`),
    index('pbills_company_date_idx').on(table.companyId, table.billDate),
    index('pbills_company_supplier_idx').on(table.companyId, table.supplierId),
  ]
);

// 19. PURCHASE BILL LINE ITEMS
export const purchaseBillItems = pgTable(
  'purchase_bill_items',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseBillId: integer('purchase_bill_id')
      .references(() => purchaseBills.id, { onDelete: 'cascade' })
      .notNull(),
    itemDescription: text('item_description').notNull(),
    hsnCode: text('hsn_code'),
    quantity: numeric('quantity', { precision: 12, scale: 3 })
      .notNull()
      .default('1.000'),
    unit: text('unit').notNull().default('Nos'),
    rate: numeric('rate', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    taxableAmount: numeric('taxable_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('18.00'),
    gstAmount: numeric('gst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    lineTotal: numeric('line_total', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
  },
  (table) => [
    index('pbitems_company_bill_idx').on(table.companyId, table.purchaseBillId),
  ]
);

// 20. PURCHASE BILL PAYMENT ALLOCATIONS
export const purchaseBillPayments = pgTable(
  'purchase_bill_payments',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseBillId: integer('purchase_bill_id')
      .references(() => purchaseBills.id, { onDelete: 'cascade' })
      .notNull(),
    voucherId: integer('voucher_id')
      .references(() => vouchers.id, { onDelete: 'cascade' })
      .notNull(),
    allocatedAmount: numeric('allocated_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentDate: text('payment_date').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('pbpay_company_bill_idx').on(table.companyId, table.purchaseBillId),
    index('pbpay_company_voucher_idx').on(table.companyId, table.voucherId),
  ]
);

// 21. OCR MASTER MAPPING HISTORY (LEARNS PREVIOUS USER-CONFIRMED OCR -> MASTER LINKS)
export const ocrMasterMappings = pgTable(
  'ocr_master_mappings',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    masterType: text('master_type').notNull(),
    rawTextNormalized: text('raw_text_normalized').notNull(),
    rawTextSample: text('raw_text_sample').notNull(),
    masterId: integer('master_id'),
    masterLabel: text('master_label').notNull(),
    usageCount: integer('usage_count').notNull().default(1),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ocr_map_company_type_norm_uidx').on(
      table.companyId,
      table.masterType,
      table.rawTextNormalized
    ),
    index('ocr_map_company_idx').on(table.companyId),
  ]
);

// 22. DYNAMIC FORM & PRINT CONFIGURATIONS (PER TENANT, PER MODULE)
export const formConfigs = pgTable(
  'form_configs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleKey: text('module_key').notNull(),
    templateKey: text('template_key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    isSystemPreset: boolean('is_system_preset').notNull().default(false),
    isActive: boolean('is_active').notNull().default(false),
    syncEditWithEntry: boolean('sync_edit_with_entry').notNull().default(true),
    entryConfig: jsonb('entry_config').$type<Record<string, unknown>>().notNull(),
    editConfig: jsonb('edit_config').$type<Record<string, unknown>>().notNull(),
    printConfig: jsonb('print_config').$type<Record<string, unknown>>().notNull(),
    listConfig: jsonb('list_config').$type<Record<string, unknown>>(),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('form_cfg_company_mod_tpl_uidx').on(
      table.companyId,
      table.moduleKey,
      table.templateKey
    ),
    index('form_cfg_company_mod_idx').on(table.companyId, table.moduleKey),
  ]
);

// 23. DEVELOPER TOOLS: CUSTOM ERP MODULES (TENANT-ISOLATED NO-CODE BUILDER)
export const customModules = pgTable(
  'custom_modules',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleKey: text('module_key').notNull(),
    name: text('name').notNull(),
    pluralName: text('plural_name').notNull(),
    description: text('description'),
    icon: text('icon').notNull().default('Layers'),
    sidebarGroup: text('sidebar_group').notNull().default('Custom Modules'),
    numberPrefix: text('number_prefix').notNull().default('MOD'),
    nextNumber: integer('next_number').notNull().default(1),
    status: text('status').notNull().default('active'), // active | inactive | archived
    listConfig: jsonb('list_config').$type<Record<string, unknown> | null>(),
    printConfig: jsonb('print_config').$type<Record<string, unknown> | null>(),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cmod_company_key_uidx').on(table.companyId, table.moduleKey),
    index('cmod_company_status_idx').on(table.companyId, table.status),
  ]
);

// 24. DEVELOPER TOOLS: CUSTOM MODULE FIELDS & DATA MAPPER RULES
export const customModuleFields = pgTable(
  'custom_module_fields',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleId: integer('module_id')
      .references(() => customModules.id, { onDelete: 'cascade' })
      .notNull(),
    fieldKey: text('field_key').notNull(),
    label: text('label').notNull(),
    fieldType: text('field_type').notNull(), // text | textarea | number | decimal | currency | date | datetime | select | checkbox | lookup | formula | attachment
    placeholder: text('placeholder'),
    defaultValue: text('default_value'),
    required: boolean('required').notNull().default(false),
    isUnique: boolean('is_unique').notNull().default(false),
    formulaExpression: text('formula_expression'),
    visibilityRules: jsonb('visibility_rules').$type<Record<string, unknown> | null>(),
    sortOrder: integer('sort_order').notNull().default(1),
    colSpan: integer('col_span').notNull().default(6),
    align: text('align').notNull().default('left'),
    options: jsonb('options').$type<string[]>().notNull().default([]),
    lookupConfig: jsonb('lookup_config').$type<Record<string, unknown> | null>(),
    showInEntry: boolean('show_in_entry').notNull().default(true),
    showInList: boolean('show_in_list').notNull().default(true),
    showInPrint: boolean('show_in_print').notNull().default(true),
    showInCsv: boolean('show_in_csv').notNull().default(true),
    status: text('status').notNull().default('active'), // active | archived
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cmodf_mod_key_uidx').on(table.moduleId, table.fieldKey),
    index('cmodf_company_mod_idx').on(table.companyId, table.moduleId),
  ]
);

// 25. DEVELOPER TOOLS: CUSTOM MODULE LIVE DATA RECORDS
export const customModuleRecords = pgTable(
  'custom_module_records',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleId: integer('module_id')
      .references(() => customModules.id, { onDelete: 'cascade' })
      .notNull(),
    recordNumber: text('record_number').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').notNull().default('active'), // active | archived
    approvalStatus: text('approval_status').notNull().default('none'), // none | pending | approved | rejected
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedBy: integer('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cmodr_company_mod_num_uidx').on(
      table.companyId,
      table.moduleId,
      table.recordNumber
    ),
    index('cmodr_company_mod_status_idx').on(
      table.companyId,
      table.moduleId,
      table.status
    ),
  ]
);

// 26. DEVELOPER TOOLS: PER-EMPLOYEE GRANULAR PERMISSIONS FOR CUSTOM MODULES
export const customModulePermissions = pgTable(
  'custom_module_permissions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleId: integer('module_id')
      .references(() => customModules.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    canView: boolean('can_view').notNull().default(false),
    canCreate: boolean('can_create').notNull().default(false),
    canEdit: boolean('can_edit').notNull().default(false),
    canDelete: boolean('can_delete').notNull().default(false),
    canPrint: boolean('can_print').notNull().default(false),
    canExport: boolean('can_export').notNull().default(false),
    canUploadAttachments: boolean('can_upload_attachments').notNull().default(false),
    updatedBy: integer('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cmodp_company_mod_user_uidx').on(
      table.companyId,
      table.moduleId,
      table.userId
    ),
    index('cmodp_company_user_idx').on(table.companyId, table.userId),
  ]
);

// 27. DEVELOPER TOOLS PHASE 2: CHILD TABLES (REPEATING LINE-ITEM SUB-TABLES)
export const customModuleChildTables = pgTable(
  'custom_module_child_tables',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleId: integer('module_id')
      .references(() => customModules.id, { onDelete: 'cascade' })
      .notNull(),
    tableKey: text('table_key').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    sortOrder: integer('sort_order').notNull().default(1),
    minRows: integer('min_rows').notNull().default(0),
    maxRows: integer('max_rows').notNull().default(100),
    columns: jsonb('columns').$type<Array<Record<string, unknown>>>().notNull().default([]),
    showInEntry: boolean('show_in_entry').notNull().default(true),
    showInPrint: boolean('show_in_print').notNull().default(true),
    status: text('status').notNull().default('active'), // active | archived
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cmodct_mod_key_uidx').on(table.moduleId, table.tableKey),
    index('cmodct_company_mod_idx').on(table.companyId, table.moduleId),
  ]
);

// 28. DEVELOPER TOOLS PHASE 2: CHILD TABLE ROW DATA
export const customModuleChildRows = pgTable(
  'custom_module_child_rows',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleId: integer('module_id')
      .references(() => customModules.id, { onDelete: 'cascade' })
      .notNull(),
    recordId: integer('record_id')
      .references(() => customModuleRecords.id, { onDelete: 'cascade' })
      .notNull(),
    childTableId: integer('child_table_id')
      .references(() => customModuleChildTables.id, { onDelete: 'cascade' })
      .notNull(),
    tableKey: text('table_key').notNull(),
    rowOrder: integer('row_order').notNull().default(1),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('cmodcr_company_rec_idx').on(table.companyId, table.recordId),
    index('cmodcr_mod_table_idx').on(table.moduleId, table.childTableId),
  ]
);

// 29. DEVELOPER TOOLS PHASE 2: CUSTOM MODULE TENANT-ISOLATED FILE ATTACHMENTS
export const customModuleAttachments = pgTable(
  'custom_module_attachments',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleId: integer('module_id')
      .references(() => customModules.id, { onDelete: 'cascade' })
      .notNull(),
    recordId: integer('record_id').references(() => customModuleRecords.id, {
      onDelete: 'set null',
    }),
    fieldKey: text('field_key').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    dataBase64: text('data_base64').notNull(),
    uploadedBy: integer('uploaded_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('cmodatt_company_mod_rec_idx').on(table.companyId, table.moduleId, table.recordId),
  ]
);

// 30. DEVELOPER TOOLS PHASE 2: EXISTING BUILT-IN MODULE DRAFTS (PER COMPANY)
export const builtinModuleCustomDrafts = pgTable(
  'builtin_module_custom_drafts',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleKey: text('module_key').notNull(),
    syncEditWithEntry: boolean('sync_edit_with_entry').notNull().default(true),
    entryConfig: jsonb('entry_config').$type<Record<string, unknown>>().notNull(),
    editConfig: jsonb('edit_config').$type<Record<string, unknown>>().notNull(),
    printConfig: jsonb('print_config').$type<Record<string, unknown>>().notNull(),
    listConfig: jsonb('list_config').$type<Record<string, unknown>>().notNull(),
    autoFillConfig: jsonb('auto_fill_config').$type<Record<string, unknown>>().notNull().default({}),
    updatedBy: integer('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('bmc_draft_company_mod_uidx').on(table.companyId, table.moduleKey),
  ]
);

// 31. DEVELOPER TOOLS PHASE 2: EXISTING BUILT-IN MODULE VERSION SNAPSHOTS (ROLLBACK HISTORY)
export const builtinModuleCustomVersions = pgTable(
  'builtin_module_custom_versions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    moduleKey: text('module_key').notNull(),
    versionNumber: integer('version_number').notNull(),
    actionType: text('action_type').notNull().default('publish'), // publish | rollback | reset
    summary: text('summary').notNull(),
    syncEditWithEntry: boolean('sync_edit_with_entry').notNull().default(true),
    entryConfig: jsonb('entry_config').$type<Record<string, unknown>>().notNull(),
    editConfig: jsonb('edit_config').$type<Record<string, unknown>>().notNull(),
    printConfig: jsonb('print_config').$type<Record<string, unknown>>().notNull(),
    listConfig: jsonb('list_config').$type<Record<string, unknown>>().notNull(),
    autoFillConfig: jsonb('auto_fill_config').$type<Record<string, unknown>>().notNull().default({}),
    publishedBy: integer('published_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    publishedAt: timestamp('published_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('bmc_ver_company_mod_num_uidx').on(
      table.companyId,
      table.moduleKey,
      table.versionNumber
    ),
    index('bmc_ver_company_mod_idx').on(table.companyId, table.moduleKey),
  ]
);

// 32. DEVELOPER TOOLS PHASE 3: ENFORCEABLE APPROVAL WORKFLOW RULES
export const approvalRules = pgTable(
  'approval_rules',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    targetType: text('target_type').notNull().default('custom_module'), // custom_module | builtin_expense | builtin_lr
    targetModuleKey: text('target_module_key').notNull(),
    conditionMode: text('condition_mode').notNull().default('always'), // always | conditions
    conditionMatch: text('condition_match').notNull().default('all'), // all | any
    conditions: jsonb('conditions').$type<Array<Record<string, unknown>>>().notNull().default([]),
    approverType: text('approver_type').notNull().default('role'), // role | user
    approverRole: text('approver_role'),
    approverUserId: integer('approver_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lockOnPending: boolean('lock_on_pending').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('appr_rules_company_mod_idx').on(table.companyId, table.targetModuleKey),
  ]
);

// 33. DEVELOPER TOOLS PHASE 3: APPROVAL REQUESTS (APPROVER INBOX)
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    ruleId: integer('rule_id').references(() => approvalRules.id, {
      onDelete: 'set null',
    }),
    ruleName: text('rule_name').notNull(),
    targetType: text('target_type').notNull(), // custom_module | builtin_expense | builtin_lr
    targetModuleKey: text('target_module_key').notNull(),
    targetModuleName: text('target_module_name').notNull(),
    recordId: integer('record_id').notNull(),
    recordRef: text('record_ref').notNull(),
    recordSummary: text('record_summary').notNull(),
    recordSnapshot: jsonb('record_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    approverType: text('approver_type').notNull().default('role'),
    approverRole: text('approver_role'),
    approverUserId: integer('approver_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('pending'), // pending | approved | rejected
    requestedBy: integer('requested_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    requestedByEmail: text('requested_by_email').notNull(),
    decidedBy: integer('decided_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    decidedByEmail: text('decided_by_email'),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('appr_req_company_status_idx').on(table.companyId, table.status),
    index('appr_req_company_rec_idx').on(
      table.companyId,
      table.targetModuleKey,
      table.recordId
    ),
  ]
);

// 34. DEVELOPER TOOLS PHASE 3: CONTROLLED NO-CODE AUTOMATION RULES (CUSTOM MODULES ONLY)
export const automationRules = pgTable(
  'automation_rules',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    moduleKey: text('module_key').notNull(),
    triggerEvent: text('trigger_event').notNull(), // on_create | on_update | on_status_changed | on_approved
    conditionMatch: text('condition_match').notNull().default('all'), // all | any
    conditions: jsonb('conditions').$type<Array<Record<string, unknown>>>().notNull().default([]),
    actions: jsonb('actions').$type<Array<Record<string, unknown>>>().notNull().default([]),
    isActive: boolean('is_active').notNull().default(true),
    executionCount: integer('execution_count').notNull().default(0),
    lastExecutedAt: timestamp('last_executed_at'),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('auto_rules_company_mod_idx').on(table.companyId, table.moduleKey),
  ]
);

// 35. DEVELOPER TOOLS PHASE 3: IN-APP NOTIFICATIONS & ALERTS
export const inAppNotifications = pgTable(
  'in_app_notifications',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    recipientUserId: integer('recipient_user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    recipientRole: text('recipient_role'),
    title: text('title').notNull(),
    message: text('message').notNull(),
    category: text('category').notNull().default('automation'), // approval | automation | system
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notif_company_created_idx').on(table.companyId, table.createdAt),
    index('notif_company_user_idx').on(table.companyId, table.recipientUserId),
  ]
);

// 36. DEVELOPER TOOLS PHASE 3: CROSS-MODULE SAVED REPORTS & CHARTS
export const savedReports = pgTable(
  'saved_reports',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    primaryModule: text('primary_module').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    isSharedWithCompany: boolean('is_shared_with_company').notNull().default(true),
    showOnDashboard: boolean('show_on_dashboard').notNull().default(false),
    dashboardOrder: integer('dashboard_order').notNull().default(0),
    dashboardConfig: jsonb('dashboard_config').$type<Record<string, unknown>>().notNull().default({}),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('saved_rep_company_idx').on(table.companyId),
    index('saved_rep_company_dash_idx').on(table.companyId, table.showOnDashboard),
  ]
);

// 37. ROUTE BENCHMARK MASTER (IDEAL FUEL QTY & IDEAL FASTAG PER ROUTE / VEHICLE TYPE)
export const routeBenchmarks = pgTable(
  'route_benchmarks',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    fromStation: text('from_station').notNull(),
    toStation: text('to_station').notNull(),
    vehicleType: text('vehicle_type'),
    idealFuelQty: numeric('ideal_fuel_qty', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    idealFastagAmount: numeric('ideal_fastag_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    distanceKm: numeric('distance_km', { precision: 10, scale: 2 }),
    benchmarkDays: numeric('benchmark_days', { precision: 6, scale: 2 }),
    remarks: text('remarks'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('route_bench_company_idx').on(table.companyId),
    index('route_bench_company_route_idx').on(
      table.companyId,
      table.fromStation,
      table.toStation
    ),
  ]
);

// 38. SAVED FREIGHT BILLS REGISTER (TRIP BILLS, DETENTION BILLS & FIX / MONTHLY HIRE BILLS)
export const freightBills = pgTable(
  'freight_bills',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    billNumber: text('bill_number').notNull(),
    financialYear: text('financial_year').notNull(),
    billDate: text('bill_date').notNull(),
    customerId: integer('customer_id')
      .references(() => customers.id)
      .notNull(),
    fromDate: text('from_date'),
    uptoDate: text('upto_date'),
    billType: text('bill_type').notNull().default('trip_tax_invoice'), // trip_tax_invoice | trip_bill_of_supply | detention_bill | fix_monthly_hire
    printFormat: text('print_format').notNull().default('regular'), // regular | shortage | detention | fix
    gstMode: text('gst_mode').notNull().default('CGST_SGST'), // CGST_SGST | IGST | Exempt
    totalTrips: integer('total_trips').notNull().default(0),
    totalFreight: numeric('total_freight', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    taxableValue: numeric('taxable_value', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    gstPercent: numeric('gst_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    cgstAmount: numeric('cgst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    sgstAmount: numeric('sgst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    igstAmount: numeric('igst_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    roundOff: numeric('round_off', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    finalBillAmount: numeric('final_bill_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    amountInWords: text('amount_in_words').notNull().default(''),
    paymentStatus: text('payment_status').notNull().default('Unpaid'), // Unpaid | Partial | Paid
    voucherId: integer('voucher_id').references(() => vouchers.id, {
      onDelete: 'set null',
    }),
    remarks: text('remarks'),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('fbills_company_fy_num_uidx').on(
      table.companyId,
      table.financialYear,
      table.billNumber
    ),
    index('fbills_company_date_idx').on(table.companyId, table.billDate),
    index('fbills_company_customer_idx').on(table.companyId, table.customerId),
  ]
);

// 39. SAVED FREIGHT BILL ITEMS (LINKED LRs, DETENTION LINES & FIX HIRE LINES)
export const freightBillItems = pgTable(
  'freight_bill_items',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    freightBillId: integer('freight_bill_id')
      .references(() => freightBills.id, { onDelete: 'cascade' })
      .notNull(),
    itemType: text('item_type').notNull().default('trip_lr'), // trip_lr | detention | fix_hire
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    fromDate: text('from_date'),
    uptoDate: text('upto_date'),
    days: numeric('days', { precision: 10, scale: 2 }).notNull().default('0.00'),
    rate: numeric('rate', { precision: 14, scale: 2 }).notNull().default('0.00'),
    amount: numeric('amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    shortageDeduction: numeric('shortage_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    description: text('description'),
    sortOrder: integer('sort_order').notNull().default(1),
  },
  (table) => [
    index('fbitems_company_bill_idx').on(table.companyId, table.freightBillId),
    index('fbitems_company_lr_idx').on(table.companyId, table.lrId),
    uniqueIndex('fbitems_company_lr_uidx')
      .on(table.companyId, table.lrId)
      .where(sql`${table.lrId} IS NOT NULL`),
  ]
);

// 40. SHORTAGE TOLERANCE & RATE MASTER (PARTY, TRANSPORTER & DRIVER RULES)
export const shortageToleranceRules = pgTable(
  'shortage_tolerance_rules',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    partyCustomerId: integer('party_customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    partyName: text('party_name'),
    fromStation: text('from_station').notNull(),
    toStation: text('to_station').notNull(),
    productName: text('product_name').notNull(),
    effectiveFrom: text('effective_from').notNull(),
    effectiveTo: text('effective_to'),
    toleranceType: text('tolerance_type').notNull().default('quantity'), // quantity | percentage
    deductionCondition: text('deduction_condition').notNull().default('excess_over_allowed'), // excess_over_allowed | full_if_exceeded | no_deduction
    rateUnit: text('rate_unit').notNull().default('per_mt'), // per_mt | per_kg | material_value
    calculationMethod: text('calculation_method').notNull().default('net_weight_diff'), // net_weight_diff | percentage_of_loaded | fixed_kg_tolerance
    requiresApproval: boolean('requires_approval').notNull().default(false),
    agreementRemarks: text('agreement_remarks'),
    partyMaxAllowed: numeric('party_max_allowed', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    partyShortageRate: numeric('party_shortage_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    partyRemarks: text('party_remarks'),
    transporterMaxAllowed: numeric('transporter_max_allowed', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    transporterShortageRate: numeric('transporter_shortage_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    transporterRemarks: text('transporter_remarks'),
    driverMaxAllowed: numeric('driver_max_allowed', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    driverShortageRate: numeric('driver_shortage_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    driverRemarks: text('driver_remarks'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('shortage_rules_company_idx').on(table.companyId),
    index('shortage_rules_company_route_idx').on(
      table.companyId,
      table.fromStation,
      table.toStation,
      table.productName
    ),
  ]
);

// 41. VEHICLE SALARY RATE MASTER (FIXED MONTHLY & DAILY DRIVER SALARY BY VEHICLE TYPE OR VEHICLE)
export const vehicleSalaryRates = pgTable(
  'vehicle_salary_rates',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, {
      onDelete: 'cascade',
    }),
    vehicleType: text('vehicle_type'),
    monthlySalaryRate: numeric('monthly_salary_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    dailySalaryRate: numeric('daily_salary_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    effectiveFrom: text('effective_from').notNull(),
    effectiveTo: text('effective_to'),
    remarks: text('remarks'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_sal_rate_company_idx').on(table.companyId),
    index('veh_sal_rate_company_veh_idx').on(table.companyId, table.vehicleId),
    index('veh_sal_rate_company_type_idx').on(table.companyId, table.vehicleType),
  ]
);

// 42. DRIVER SALARY SETTLEMENTS (DATE-RANGE SETTLEMENTS WITH VEHICLE-WISE BREAKDOWN)
export const driverSalarySettlements = pgTable(
  'driver_salary_settlements',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    settlementNumber: text('settlement_number').notNull(),
    driverId: integer('driver_id')
      .references(() => drivers.id)
      .notNull(),
    settlementDate: text('settlement_date').notNull(),
    fromDate: text('from_date').notNull(),
    uptoDate: text('upto_date').notNull(),
    totalPayableDays: numeric('total_payable_days', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    salaryType: text('salary_type').notNull().default('per_day'), // per_trip | per_km | per_day | fixed_monthly | custom
    salaryRate: numeric('salary_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    totalTrips: integer('total_trips').notNull().default(0),
    totalKm: numeric('total_km', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    baseSalaryAmount: numeric('base_salary_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    totalTripBhatta: numeric('total_trip_bhatta', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    grossPayable: numeric('gross_payable', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    totalAdvancesDeducted: numeric('total_advances_deducted', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    totalOtherDeductions: numeric('total_other_deductions', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    netPayable: numeric('net_payable', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentStatus: text('payment_status').notNull().default('unpaid'), // unpaid | paid
    paymentDate: text('payment_date'),
    paymentMode: text('payment_mode').notNull().default('Unpaid'), // Unpaid | Cash | Bank | UPI | NEFT | Cheque
    paymentReference: text('payment_reference'),
    tripBreakdown: jsonb('trip_breakdown')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    advanceBreakdown: jsonb('advance_breakdown')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    voucherId: integer('voucher_id').references(() => vouchers.id, {
      onDelete: 'set null',
    }),
    remarks: text('remarks'),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('drv_sal_settle_company_num_uidx').on(
      table.companyId,
      table.settlementNumber
    ),
    index('drv_sal_settle_company_drv_idx').on(table.companyId, table.driverId),
  ]
);

// 43. DRIVER SALARY SETTLEMENT VEHICLE-WISE DAY BREAKDOWN LINES
export const driverSalarySettlementLines = pgTable(
  'driver_salary_settlement_lines',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    settlementId: integer('settlement_id')
      .references(() => driverSalarySettlements.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id)
      .notNull(),
    fromDate: text('from_date').notNull(),
    uptoDate: text('upto_date').notNull(),
    days: numeric('days', { precision: 10, scale: 2 }).notNull().default('0.00'),
    dailyRate: numeric('daily_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    amount: numeric('amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    remarks: text('remarks'),
    sortOrder: integer('sort_order').notNull().default(1),
  },
  (table) => [
    index('drv_sal_lines_company_settle_idx').on(
      table.companyId,
      table.settlementId
    ),
  ]
);

// 43B. DRIVER CASH ADVANCES & DEDUCTIONS LEDGER
export const driverAdvances = pgTable(
  'driver_advances',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    driverId: integer('driver_id')
      .references(() => drivers.id, { onDelete: 'cascade' })
      .notNull(),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    entryDate: text('entry_date').notNull(),
    entryType: text('entry_type').notNull().default('advance'), // advance | deduction
    amount: numeric('amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentMode: text('payment_mode').notNull().default('Cash'), // Cash | Bank | UPI | NEFT | Cheque
    referenceNumber: text('reference_number'),
    remarks: text('remarks'),
    settlementId: integer('settlement_id').references(
      () => driverSalarySettlements.id,
      { onDelete: 'set null' }
    ),
    status: text('status').notNull().default('open'), // open | settled
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('drv_adv_company_drv_idx').on(table.companyId, table.driverId),
    index('drv_adv_company_status_idx').on(table.companyId, table.status),
  ]
);

// 44. VEHICLE OWNER STATEMENTS REGISTER (ATTACHED / OWNED FLEET HIRE SETTLEMENTS)
export const ownerStatements = pgTable(
  'owner_statements',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    statementNumber: text('statement_number').notNull(),
    financialYear: text('financial_year').notNull(),
    statementDate: text('statement_date').notNull(),
    vehicleOwnerId: integer('vehicle_owner_id')
      .references(() => vehicleOwners.id)
      .notNull(),
    fromDate: text('from_date').notNull(),
    uptoDate: text('upto_date').notNull(),
    filterVehicleId: integer('filter_vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    filterFromStation: text('filter_from_station'),
    filterToStation: text('filter_to_station'),
    totalTrips: integer('total_trips').notNull().default(0),
    grossFreight: numeric('gross_freight', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    shortageDeduction: numeric('shortage_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    advanceDeduction: numeric('advance_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    dieselDeduction: numeric('diesel_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    tdsPercent: numeric('tds_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    tdsAmount: numeric('tds_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    serviceCharge: numeric('service_charge', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    roundOff: numeric('round_off', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    netPayableAmount: numeric('net_payable_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentStatus: text('payment_status').notNull().default('Unpaid'), // Unpaid | Partial | Paid
    voucherId: integer('voucher_id').references(() => vouchers.id, {
      onDelete: 'set null',
    }),
    remarks: text('remarks'),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('owner_stmt_company_fy_num_uidx').on(
      table.companyId,
      table.financialYear,
      table.statementNumber
    ),
    index('owner_stmt_company_owner_idx').on(table.companyId, table.vehicleOwnerId),
    index('owner_stmt_company_date_idx').on(table.companyId, table.statementDate),
  ]
);

// 45. VEHICLE OWNER STATEMENT LINKED TRIPS
export const ownerStatementTrips = pgTable(
  'owner_statement_trips',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    statementId: integer('statement_id')
      .references(() => ownerStatements.id, { onDelete: 'cascade' })
      .notNull(),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    tripDate: text('trip_date'),
    lrNumber: text('lr_number'),
    routeSummary: text('route_summary'),
    grossFreight: numeric('gross_freight', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    shortageDeduction: numeric('shortage_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    advanceDeduction: numeric('advance_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    dieselDeduction: numeric('diesel_deduction', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    remarks: text('remarks'),
    sortOrder: integer('sort_order').notNull().default(1),
  },
  (table) => [
    index('owner_stmt_trips_company_stmt_idx').on(
      table.companyId,
      table.statementId
    ),
    index('owner_stmt_trips_company_lr_idx').on(table.companyId, table.lrId),
    uniqueIndex('owner_stmt_trips_company_lr_uidx')
      .on(table.companyId, table.lrId)
      .where(sql`${table.lrId} IS NOT NULL`),
  ]
);

// 46. ROUTE INTELLIGENCE & VERIFIED DISTANCE / TOLL CACHE (TENANT-SCOPED)
export const routeIntelligenceCache = pgTable(
  'route_intelligence_cache',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    routeKey: text('route_key').notNull(),
    originLabel: text('origin_label').notNull(),
    destinationLabel: text('destination_label').notNull(),
    returnLabel: text('return_label'),
    tripMode: text('trip_mode').notNull().default('round_trip'), // round_trip | custom_return | one_way | backload_return
    tollCategory: text('toll_category').notNull().default('4_6_axle'),
    loadedKm: numeric('loaded_km', { precision: 10, scale: 2 }).notNull().default('0.00'),
    returnKm: numeric('return_km', { precision: 10, scale: 2 }).notNull().default('0.00'),
    totalKm: numeric('total_km', { precision: 10, scale: 2 }).notNull().default('0.00'),
    onwardMinutes: integer('onward_minutes'),
    returnMinutes: integer('return_minutes'),
    totalTollAmount: numeric('total_toll_amount', { precision: 12, scale: 2 }),
    tollPlazas: jsonb('toll_plazas').$type<Array<Record<string, unknown>>>().notNull().default([]),
    highways: jsonb('highways').$type<string[]>().notNull().default([]),
    intelPayload: jsonb('intel_payload').$type<Record<string, unknown>>(),
    source: text('source').notNull().default('google_routes'), // google_routes | osrm | ai_estimate | manual_verified
    isVerified: boolean('is_verified').notNull().default(false),
    verifiedBy: integer('verified_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('route_intel_company_key_uidx').on(table.companyId, table.routeKey),
    index('route_intel_company_idx').on(table.companyId),
  ]
);

// 47. OPENSTREETMAP GEOCODING CACHE (MINIMIZES EXTERNAL NOMINATIM CALLS)
export const geocodingCache = pgTable(
  'geocoding_cache',
  {
    id: serial('id').primaryKey(),
    queryKey: text('query_key').notNull(),
    rawQuery: text('raw_query').notNull(),
    countryCode: text('country_code').notNull().default('in'),
    displayName: text('display_name').notNull(),
    city: text('city'),
    state: text('state'),
    latitude: numeric('latitude', { precision: 10, scale: 6 }).notNull(),
    longitude: numeric('longitude', { precision: 10, scale: 6 }).notNull(),
    provider: text('provider').notNull().default('osm_nominatim'),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>(),
    hitCount: integer('hit_count').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('geocoding_cache_query_key_uidx').on(table.queryKey),
  ]
);

// 48. PLUGGABLE INTEGRATION CONNECTOR CONFIGS (BACKEND-ONLY SECRETS)
export const integrationConfigs = pgTable(
  'integration_configs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    providerType: text('provider_type').notNull(), // gps | hdfc_fastag | bpcl_smartfleet
    providerLabel: text('provider_label').notNull(),
    mode: text('mode').notNull().default('MOCK'), // MOCK | LIVE | CSV_ONLY
    enabled: boolean('enabled').notNull().default(true),
    pollingIntervalSec: integer('polling_interval_sec').notNull().default(300),
    lastSyncedAt: timestamp('last_synced_at'),
    configMeta: jsonb('config_meta').$type<Record<string, unknown>>().notNull().default({}),
    encryptedCredentials: text('encrypted_credentials'),
    updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('int_cfg_company_provider_uidx').on(table.companyId, table.providerType),
    index('int_cfg_company_idx').on(table.companyId),
  ]
);

// 49. INTEGRATION SYNC & IMPORT LOGS
export const integrationSyncLogs = pgTable(
  'integration_sync_logs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    providerType: text('provider_type').notNull(), // gps | hdfc_fastag | bpcl_smartfleet
    mode: text('mode').notNull().default('MOCK'), // MOCK | LIVE | CSV_IMPORT
    triggerType: text('trigger_type').notNull().default('manual'), // manual | scheduled_poll | csv_import | mock_simulation
    status: text('status').notNull().default('success'), // success | partial | failed
    fetchedCount: integer('fetched_count').notNull().default(0),
    importedCount: integer('imported_count').notNull().default(0),
    duplicateCount: integer('duplicate_count').notNull().default(0),
    autoMatchedCount: integer('auto_matched_count').notNull().default(0),
    queuedCount: integer('queued_count').notNull().default(0),
    errorMessage: text('error_message'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    triggeredBy: integer('triggered_by').references(() => users.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at').defaultNow().notNull(),
  },
  (table) => [
    index('int_sync_company_provider_idx').on(table.companyId, table.providerType, table.startedAt),
  ]
);

// 50. GPS TELEMETRY POSITIONS, START/STOP & GEOFENCE EVENTS
export const gpsPositions = pgTable(
  'gps_positions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    externalEventId: text('external_event_id'),
    latitude: numeric('latitude', { precision: 10, scale: 6 }).notNull(),
    longitude: numeric('longitude', { precision: 10, scale: 6 }).notNull(),
    speedKmph: numeric('speed_kmph', { precision: 6, scale: 2 }).notNull().default('0.00'),
    ignitionOn: boolean('ignition_on').notNull().default(true),
    heading: integer('heading').default(0),
    odometerKm: numeric('odometer_km', { precision: 12, scale: 2 }),
    eventType: text('event_type').notNull().default('ping'), // ping | start | stop | geofence_enter | geofence_exit
    geofenceName: text('geofence_name'),
    geofenceType: text('geofence_type'), // loading | unloading | hub
    waitingMinutes: integer('waiting_minutes').notNull().default(0),
    recordedAt: timestamp('recorded_at').notNull(),
    sourceMode: text('source_mode').notNull().default('MOCK'), // MOCK | LIVE
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('gps_pos_company_ext_uidx')
      .on(table.companyId, table.externalEventId)
      .where(sql`${table.externalEventId} IS NOT NULL AND ${table.externalEventId} <> ''`),
    index('gps_pos_company_veh_time_idx').on(table.companyId, table.vehicleId, table.recordedAt),
    index('gps_pos_company_lr_idx').on(table.companyId, table.lrId),
  ]
);

// 51. GPS DAILY KM & WAITING TIME ROLLUPS
export const gpsDailyRollups = pgTable(
  'gps_daily_rollups',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    rollupDate: text('rollup_date').notNull(), // YYYY-MM-DD
    totalKm: numeric('total_km', { precision: 10, scale: 2 }).notNull().default('0.00'),
    drivingMinutes: integer('driving_minutes').notNull().default(0),
    idlingMinutes: integer('idling_minutes').notNull().default(0),
    waitingMinutes: integer('waiting_minutes').notNull().default(0),
    stopCount: integer('stop_count').notNull().default(0),
    maxSpeedKmph: numeric('max_speed_kmph', { precision: 6, scale: 2 }).notNull().default('0.00'),
    sourceMode: text('source_mode').notNull().default('MOCK'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('gps_rollup_company_veh_date_uidx').on(
      table.companyId,
      table.vehicleId,
      table.rollupDate
    ),
    index('gps_rollup_company_date_idx').on(table.companyId, table.rollupDate),
  ]
);

// 52. HDFC CORPORATE FASTAG TRANSACTIONS & RECONCILIATION QUEUE
export const fastagTransactions = pgTable(
  'fastag_transactions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    vehicleRegRaw: text('vehicle_reg_raw').notNull(),
    tagId: text('tag_id'),
    tollPlazaName: text('toll_plaza_name').notNull(),
    tollPlazaLat: numeric('toll_plaza_lat', { precision: 10, scale: 6 }),
    tollPlazaLng: numeric('toll_plaza_lng', { precision: 10, scale: 6 }),
    laneDirection: text('lane_direction'),
    txnTimestamp: timestamp('txn_timestamp').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    externalTxnId: text('external_txn_id').notNull(),
    sourceMode: text('source_mode').notNull().default('CSV_IMPORT'), // MOCK | CSV_IMPORT | LIVE
    matchStatus: text('match_status').notNull().default('manual_queue'), // auto_matched | manual_queue | confirmed | rejected
    matchConfidence: integer('match_confidence').notNull().default(0),
    matchReason: text('match_reason'),
    candidateLrIds: jsonb('candidate_lr_ids').$type<number[]>().notNull().default([]),
    vehicleExpenseId: integer('vehicle_expense_id').references(() => vehicleExpenses.id, {
      onDelete: 'set null',
    }),
    voucherId: integer('voucher_id').references(() => vouchers.id, {
      onDelete: 'set null',
    }),
    reviewedBy: integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at'),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('fastag_company_ext_txn_uidx').on(table.companyId, table.externalTxnId),
    index('fastag_company_status_idx').on(table.companyId, table.matchStatus),
    index('fastag_company_veh_time_idx').on(table.companyId, table.vehicleId, table.txnTimestamp),
  ]
);

// 53. BPCL SMARTFLEET FUEL TRANSACTIONS & RECONCILIATION QUEUE
export const bpclTransactions = pgTable(
  'bpcl_transactions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    driverId: integer('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'set null' }),
    vehicleRegRaw: text('vehicle_reg_raw').notNull(),
    driverNameRaw: text('driver_name_raw'),
    cardNumber: text('card_number'),
    fuelStationName: text('fuel_station_name').notNull(),
    stationCity: text('station_city'),
    stationLat: numeric('station_lat', { precision: 10, scale: 6 }),
    stationLng: numeric('station_lng', { precision: 10, scale: 6 }),
    txnTimestamp: timestamp('txn_timestamp').notNull(),
    quantityLitres: numeric('quantity_litres', { precision: 10, scale: 2 }).notNull().default('0.00'),
    ratePerLitre: numeric('rate_per_litre', { precision: 10, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    externalTxnId: text('external_txn_id').notNull(),
    sourceMode: text('source_mode').notNull().default('CSV_IMPORT'), // MOCK | CSV_IMPORT | LIVE
    matchStatus: text('match_status').notNull().default('manual_queue'), // auto_matched | manual_queue | confirmed | rejected
    matchConfidence: integer('match_confidence').notNull().default(0),
    matchReason: text('match_reason'),
    candidateLrIds: jsonb('candidate_lr_ids').$type<number[]>().notNull().default([]),
    dieselEntryId: integer('diesel_entry_id').references(() => dieselEntries.id, {
      onDelete: 'set null',
    }),
    voucherId: integer('voucher_id').references(() => vouchers.id, {
      onDelete: 'set null',
    }),
    reviewedBy: integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at'),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('bpcl_company_ext_txn_uidx').on(table.companyId, table.externalTxnId),
    index('bpcl_company_status_idx').on(table.companyId, table.matchStatus),
    index('bpcl_company_veh_time_idx').on(table.companyId, table.vehicleId, table.txnTimestamp),
  ]
);

// 54. TRIP RECONCILIATION ANOMALY FLAGS
export const tripAnomalies = pgTable(
  'trip_anomalies',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    lrId: integer('lr_id').references(() => lrs.id, { onDelete: 'cascade' }),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    anomalyKey: text('anomaly_key').notNull(),
    anomalyType: text('anomaly_type').notNull(), // route_deviation | excess_km | duplicate_entry | toll_gps_mismatch | fuel_exceeds_tank | abnormal_mileage_drop
    severity: text('severity').notNull().default('medium'), // low | medium | high | critical
    title: text('title').notNull(),
    description: text('description').notNull(),
    expectedValue: text('expected_value'),
    actualValue: text('actual_value'),
    variancePct: numeric('variance_pct', { precision: 8, scale: 2 }),
    status: text('status').notNull().default('open'), // open | acknowledged | resolved | false_positive
    resolvedBy: integer('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedNote: text('resolved_note'),
    resolvedAt: timestamp('resolved_at'),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('trip_anom_company_key_uidx').on(table.companyId, table.anomalyKey),
    index('trip_anom_company_status_idx').on(table.companyId, table.status),
    index('trip_anom_company_lr_idx').on(table.companyId, table.lrId),
  ]
);

// 55. STATION-WISE DRIVER ADVANCE MASTER (OFFICE-CONFIGURED TRIP ADVANCE RULES — NEVER INVENTED)
export const stationDriverAdvances = pgTable(
  'station_driver_advances',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    fromStation: text('from_station').notNull().default('Kandla'),
    toStation: text('to_station').notNull(),
    routeName: text('route_name'),
    vehicleType: text('vehicle_type'),
    expectedJourneyDays: numeric('expected_journey_days', { precision: 6, scale: 2 }),
    advanceAmount: numeric('advance_amount', { precision: 12, scale: 2 }),
    advanceRatePerDay: numeric('advance_rate_per_day', { precision: 12, scale: 2 }),
    specialAdjustment: numeric('special_adjustment', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    effectiveFrom: text('effective_from').notNull(),
    effectiveTo: text('effective_to'),
    remarks: text('remarks'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('stn_drv_adv_company_idx').on(table.companyId),
    index('stn_drv_adv_company_route_idx').on(
      table.companyId,
      table.fromStation,
      table.toStation
    ),
  ]
);

// 56. PARTY ORDERS (MODULE 2 — CUSTOMER ORDER & QUANTITY / TONNAGE FULFILLMENT)
export const partyOrders = pgTable(
  'party_orders',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    orderNumber: text('order_number').notNull(),
    orderDate: text('order_date').notNull(),
    customerId: integer('customer_id')
      .references(() => customers.id)
      .notNull(),
    loadingLocation: text('loading_location').notNull().default('Kandla'),
    destinationStation: text('destination_station').notNull(),
    productName: text('product_name').notNull(),
    orderedQtyMt: numeric('ordered_qty_mt', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    deliveryDeadline: text('delivery_deadline'),
    freightRate: numeric('freight_rate', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    rateBasis: text('rate_basis').notNull().default('loading_weight'), // loading_weight | unloading_weight | fixed_trip | lower_of_loading_unloading
    status: text('status').notNull().default('open'), // open | partially_planned | planned | in_progress | partially_delivered | completed | cancelled
    remarks: text('remarks'),
    attachmentDocId: integer('attachment_doc_id').references(() => documents.id, {
      onDelete: 'set null',
    }),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('party_orders_company_num_uidx').on(table.companyId, table.orderNumber),
    index('party_orders_company_idx').on(table.companyId),
    index('party_orders_company_customer_idx').on(table.companyId, table.customerId),
    index('party_orders_company_status_idx').on(table.companyId, table.status),
  ]
);

// 57. ORDER VEHICLE DISPATCH PLANS (MODULE 2 — OWN FLEET & HIRED MARKET VEHICLE PLANNING BOARD)
export const orderVehiclePlans = pgTable(
  'order_vehicle_plans',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id')
      .references(() => partyOrders.id, { onDelete: 'cascade' })
      .notNull(),
    ownershipType: text('ownership_type').notNull().default('own'), // own | market
    vehicleId: integer('vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    vehicleNumber: text('vehicle_number').notNull(),
    marketVendorId: integer('market_vendor_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    driverId: integer('driver_id').references(() => drivers.id, {
      onDelete: 'set null',
    }),
    plannedQtyMt: numeric('planned_qty_mt', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    plannedDispatchDate: text('planned_dispatch_date').notNull(),
    plannedReturnDate: text('planned_return_date'),
    status: text('status').notNull().default('planned'), // planned | dispatched | loaded | completed | cancelled
    conflictOverride: boolean('conflict_override').notNull().default(false),
    conflictOverrideReason: text('conflict_override_reason'),
    conflictOverrideBy: integer('conflict_override_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    linkedLrId: integer('linked_lr_id').references((): AnyPgColumn => lrs.id, {
      onDelete: 'set null',
    }),
    remarks: text('remarks'),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('order_plans_company_idx').on(table.companyId),
    index('order_plans_order_idx').on(table.companyId, table.orderId),
    index('order_plans_vehicle_idx').on(table.companyId, table.vehicleId),
    index('order_plans_driver_idx').on(table.companyId, table.driverId),
  ]
);

// RELATIONS
export const companiesRelations = relations(companies, ({ many }) => ({
  userRoles: many(userCompanyRoles),
  customers: many(customers),
  vehicles: many(vehicles),
  drivers: many(drivers),
  lrs: many(lrs),
}));

export const usersRelations = relations(users, ({ many }) => ({
  companyRoles: many(userCompanyRoles),
}));

export const userCompanyRolesRelations = relations(
  userCompanyRoles,
  ({ one }) => ({
    user: one(users, {
      fields: [userCompanyRoles.userId],
      references: [users.id],
    }),
    company: one(companies, {
      fields: [userCompanyRoles.companyId],
      references: [companies.id],
    }),
  })
);
