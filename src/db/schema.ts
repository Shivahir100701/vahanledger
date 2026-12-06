import { relations } from 'drizzle-orm';
import {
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
      .default('5.00'),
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
    gstin: text('gstin'),
    pan: text('pan'),
    address: text('address'),
    billingAddress: text('billing_address'),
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
  (table) => [index('suppliers_company_idx').on(table.companyId)]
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
    ownershipType: text('ownership_type').notNull().default('owned'),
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
    purchaseDate: text('purchase_date'),
    status: text('status').notNull().default('idle'),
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
    documentType: text('document_type').notNull(), // rc_book | insurance | fitness | national_permit | state_permit | puc | road_tax | calibration | hazmat_permit | explosive_licence | other
    documentNumber: text('document_number').notNull(),
    issuingAuthority: text('issuing_authority'),
    issueDate: text('issue_date'),
    expiryDate: text('expiry_date'),
    renewalCost: numeric('renewal_cost', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    reminderDays: integer('reminder_days').notNull().default(30),
    remarks: text('remarks'),
    status: text('status').notNull().default('valid'), // valid | expiring_soon | expired | renewed
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_docs_company_idx').on(table.companyId),
    index('veh_docs_vehicle_idx').on(table.companyId, table.vehicleId),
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
    licenceNumber: text('licence_number').notNull(),
    licenceExpiry: text('licence_expiry'),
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
    rateBasis: text('rate_basis').notNull().default('per_mt'),
    rateAmount: numeric('rate_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    driverSalaryRate: numeric('driver_salary_rate', {
      precision: 12,
      scale: 2,
    })
      .notNull()
      .default('0.00'),
    effectiveFrom: text('effective_from'),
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
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('5.00'),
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
    unloadingStatus: text('unloading_status').notNull().default('pending'),
    billingStatus: text('billing_status').notNull().default('unbilled'),
    remarks: text('remarks'),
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
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('diesel_company_date_idx').on(table.companyId, table.entryDate)]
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
    category: text('category').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentMode: text('payment_mode').notNull().default('bank'),
    accountName: text('account_name').notNull().default('HDFC Current A/c'),
    referenceNumber: text('reference_number'),
    remarks: text('remarks'),
    customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('veh_exp_company_date_idx').on(table.companyId, table.expenseDate),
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
    fieldType: text('field_type').notNull(), // text | textarea | number | decimal | currency | date | datetime | select | checkbox | lookup
    placeholder: text('placeholder'),
    defaultValue: text('default_value'),
    required: boolean('required').notNull().default(false),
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
