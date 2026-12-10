import { and, desc, eq, ilike, ne, or } from 'drizzle-orm';
import { db, withDbRetry } from './index.ts';
import {
  auditLogs,
  bpclTransactions,
  companies,
  consignorsConsignees,
  customers,
  dieselEntries,
  driverVehicleAssignments,
  drivers,
  fastagTransactions,
  freightBills,
  freightRates,
  lrs,
  referenceMasters,
  suppliers,
  tripAnomalies,
  userCompanyRoles,
  users,
  vehicleExpenses,
  vehicles,
  workflowConfigs,
} from './schema.ts';
import {
  ROLE_DEFINITIONS,
  RoleKey,
  STANDARD_WORKFLOW_STEPS,
} from '../shared/erp-types.ts';
import { computePostedLedgerPnL } from '../server/accounting-engine.ts';

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

function wrapDbError(context: string, error: unknown): never {
  if (error instanceof ConflictError || error instanceof NotFoundError) {
    throw error;
  }
  const pgCode = (error as { code?: string; cause?: { code?: string } })?.code ||
    (error as { cause?: { code?: string } })?.cause?.code;
  if (pgCode === '23505') {
    throw new ConflictError('A record with these unique details already exists in this company.');
  }
  console.error(`[ERP DB Error] ${context}:`, error);
  throw new Error(`Unable to complete ${context}. Please try again.`, { cause: error });
}

export function normalizeCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

export async function logAudit(entry: {
  companyId?: number | null;
  userId?: number | null;
  userEmail: string;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
  changes?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      companyId: entry.companyId ?? null,
      userId: entry.userId ?? null,
      userEmail: entry.userEmail,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId != null ? String(entry.entityId) : null,
      summary: entry.summary,
      changes: entry.changes ?? {},
    });
  } catch (error) {
    console.error('[ERP Audit] Failed to write audit log:', error);
  }
}

export async function syncAuthenticatedUser(params: {
  uid: string;
  email: string;
  fullName: string;
}) {
  try {
    return await withDbRetry(async () => {
      const emailLower = params.email.trim().toLowerCase();
      const existingCount = await db.select({ id: users.id }).from(users).limit(1);
      const shouldPromoteAdmin =
        existingCount.length === 0 || emailLower === 'agirs7717@gmail.com';

      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, emailLower))
        .limit(1);

      if (existingByEmail.length > 0 && existingByEmail[0].uid !== params.uid) {
        const updated = await db
          .update(users)
          .set({
            uid: params.uid,
            fullName: params.fullName || existingByEmail[0].fullName,
            lastLoginAt: new Date(),
            isSuperAdmin: existingByEmail[0].isSuperAdmin || shouldPromoteAdmin,
          })
          .where(eq(users.id, existingByEmail[0].id))
          .returning();
        return updated[0];
      }

      const result = await db
        .insert(users)
        .values({
          uid: params.uid,
          email: emailLower,
          fullName: params.fullName || emailLower.split('@')[0],
          isSuperAdmin: shouldPromoteAdmin,
          lastLoginAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: emailLower,
            fullName: params.fullName || emailLower.split('@')[0],
            lastLoginAt: new Date(),
          },
        })
        .returning();

      return result[0];
    });
  } catch (error) {
    wrapDbError('user synchronization', error);
  }
}

export async function ensureUserHasCompany(user: typeof users.$inferSelect) {
  try {
    const existingRoles = await withDbRetry(() =>
      db
        .select({
          roleRow: userCompanyRoles,
          company: companies,
        })
        .from(userCompanyRoles)
        .innerJoin(companies, eq(userCompanyRoles.companyId, companies.id))
        .where(
          and(
            eq(userCompanyRoles.userId, user.id),
            eq(userCompanyRoles.status, 'active')
          )
        )
        .orderBy(desc(userCompanyRoles.isDefault), companies.id)
    );

    if (existingRoles.length > 0) {
      return existingRoles;
    }

    const codeSuffix = String(user.id).padStart(3, '0');
    const createdCompany = await createCompanyWithDefaults(
      {
        code: `TRANS-${codeSuffix}`,
        name: 'Shree Ganesh Roadlines',
        legalName: 'Shree Ganesh Roadlines Pvt. Ltd.',
        gstin: '27AABCS4821K1Z5',
        pan: 'AABCS4821K',
        address: 'Plot 14, Kalamboli Steel Market, Navi Mumbai',
        city: 'Navi Mumbai',
        state: 'Maharashtra',
        pincode: '410218',
        phone: '+91 98204 51200',
        email: user.email,
        lrPrefix: 'SGR',
        lrNextNumber: 2026001,
        invoicePrefix: 'SGR/26-27/',
        invoiceNextNumber: 101,
        financialYear: '2026-27',
        subscriptionPlan: 'enterprise',
        operatingModel: 'self_managed',
      },
      user
    );

    return [
      {
        roleRow: createdCompany.roleRow,
        company: createdCompany.company,
      },
    ];
  } catch (error) {
    wrapDbError('workspace initialization', error);
  }
}

export async function createCompanyWithDefaults(
  input: {
    code: string;
    name: string;
    legalName: string;
    gstin?: string | null;
    pan?: string | null;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    pincode?: string | null;
    phone?: string | null;
    email?: string | null;
    lrPrefix?: string;
    lrNextNumber?: number;
    invoicePrefix?: string;
    invoiceNextNumber?: number;
    financialYear?: string;
    subscriptionPlan?: string;
    operatingModel?: string;
  },
  creator: typeof users.$inferSelect
) {
  try {
    const cleanCode = normalizeCode(input.code);
    const dup = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.code, cleanCode))
      .limit(1);
    if (dup.length > 0) {
      throw new ConflictError(`Company code "${cleanCode}" already exists.`);
    }

    const [company] = await db
      .insert(companies)
      .values({
        code: cleanCode,
        name: input.name.trim(),
        legalName: (input.legalName || input.name).trim(),
        gstin: input.gstin ? normalizeCode(input.gstin) : null,
        pan: input.pan ? normalizeCode(input.pan) : null,
        address: input.address?.trim() || null,
        city: input.city?.trim() || null,
        state: input.state?.trim() || null,
        pincode: input.pincode?.trim() || null,
        phone: input.phone?.trim() || null,
        email: input.email?.trim() || null,
        lrPrefix: input.lrPrefix?.trim() || 'LR',
        lrNextNumber: input.lrNextNumber ?? 1001,
        invoicePrefix: input.invoicePrefix?.trim() || 'INV',
        invoiceNextNumber: input.invoiceNextNumber ?? 1001,
        financialYear: input.financialYear?.trim() || '2026-27',
        subscriptionPlan: input.subscriptionPlan || 'enterprise',
        operatingModel: input.operatingModel || 'self_managed',
      })
      .returning();

    const [roleRow] = await db
      .insert(userCompanyRoles)
      .values({
        userId: creator.id,
        companyId: company.id,
        role: 'company_owner',
        permissions: ROLE_DEFINITIONS.company_owner.permissions,
        isDefault: true,
        status: 'active',
      })
      .returning();

    await db.insert(workflowConfigs).values(
      STANDARD_WORKFLOW_STEPS.map((s) => ({
        companyId: company.id,
        stepKey: s.stepKey,
        stepName: s.stepName,
        stepOrder: s.stepOrder,
        isEnabled: true,
        requiresApproval: s.requiresApproval,
        gateRule: s.gateRule,
      }))
    );

    const defaultRefs = [
      { masterType: 'vehicle_type', name: '12-Wheeler Tanker (25 KL)', code: 'TANK-12W', meta: { axles: 4 } },
      { masterType: 'vehicle_type', name: '10-Wheeler Open Body (18 MT)', code: 'OPEN-10W', meta: { axles: 3 } },
      { masterType: 'vehicle_type', name: '40ft High-Bed Trailer (35 MT)', code: 'TRL-40FT', meta: { axles: 5 } },
      { masterType: 'gst_rate', name: 'GTA RCM 5% (No ITC)', code: '5', meta: { rate: 5, sac: '996511' } },
      { masterType: 'gst_rate', name: 'GTA Forward Charge 12%', code: '12', meta: { rate: 12, sac: '996511' } },
      { masterType: 'expense_category', name: 'Diesel & Fuel', code: 'EXP-FUEL', meta: { group: 'Direct Operating' } },
      { masterType: 'expense_category', name: 'Repairs & Maintenance', code: 'EXP-REP', meta: { group: 'Direct Operating' } },
      { masterType: 'expense_category', name: 'Tyres & Tubes', code: 'EXP-TYRE', meta: { group: 'Direct Operating' } },
      { masterType: 'expense_category', name: 'Toll & HDFC FASTag', code: 'EXP-TOLL', meta: { group: 'Direct Operating' } },
      { masterType: 'expense_category', name: 'Insurance, Permit & Fitness', code: 'EXP-COMP', meta: { group: 'Statutory' } },
      { masterType: 'expense_category', name: 'Challan & RTO Expenses', code: 'EXP-RTO', meta: { group: 'Operating' } },
      { masterType: 'expense_category', name: 'Driver Trip Bata & Expenses', code: 'EXP-DRV', meta: { group: 'Direct Operating' } },
      { masterType: 'account', name: 'HDFC Bank Current A/c', code: 'BANK-HDFC', meta: { group: 'Bank Accounts' } },
      { masterType: 'account', name: 'HDFC Corporate FASTag Wallet', code: 'WALLET-FASTAG', meta: { group: 'Current Assets' } },
      { masterType: 'account', name: 'Office Petty Cash', code: 'CASH-MAIN', meta: { group: 'Cash-in-Hand' } },
      { masterType: 'account', name: 'Freight Income A/c', code: 'INC-FREIGHT', meta: { group: 'Direct Incomes' } },
    ];

    await db.insert(referenceMasters).values(
      defaultRefs.map((item) => ({
        companyId: company.id,
        masterType: item.masterType,
        name: item.name,
        code: item.code,
        meta: item.meta,
        status: 'active',
      }))
    );

    await logAudit({
      companyId: company.id,
      userId: creator.id,
      userEmail: creator.email,
      action: 'CREATE',
      entityType: 'company',
      entityId: company.id,
      summary: `Created transport company "${company.name}" (${company.code})`,
    });

    return { company, roleRow };
  } catch (error) {
    wrapDbError('company creation', error);
  }
}

export async function seedSampleTransportData(
  companyId: number,
  actor: { id: number; email: string }
) {
  try {
    const existingVehicles = await db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(eq(vehicles.companyId, companyId))
      .limit(1);

    if (existingVehicles.length > 0) {
      throw new ConflictError(
        'This company already has fleet records. Sample data can only be initialized into an empty company.'
      );
    }

    const insertedCustomers = await db
      .insert(customers)
      .values([
        {
          companyId,
          customerName: 'Bharat Petrochem Logistics',
          companyName: 'Bharat Petrochem Industries Ltd.',
          gstin: '27AAACB4192D1Z4',
          pan: 'AAACB4192D',
          address: 'MIDC Industrial Area, Taloja, Raigad, Maharashtra',
          billingAddress: 'Corporate Tower B, BKC, Mumbai 400051',
          contactPerson: 'Rajesh Kulkarni',
          mobile: '9820145120',
          email: 'dispatch@bharatpetrochem.in',
          paymentTermsDays: 30,
          creditLimit: '2500000.00',
          openingBalance: '485000.00',
          balanceType: 'dr',
          createdBy: actor.id,
        },
        {
          companyId,
          customerName: 'Deccan Steel Rolling Mills',
          companyName: 'Deccan Steel & Alloys Pvt. Ltd.',
          gstin: '27AABCD8810F1Z9',
          pan: 'AABCD8810F',
          address: 'Chakan Industrial Phase II, Pune, Maharashtra',
          billingAddress: 'Chakan Industrial Phase II, Pune 410501',
          contactPerson: 'Sandeep Deshmukh',
          mobile: '9850231904',
          email: 'logistics@deccansteel.co.in',
          paymentTermsDays: 45,
          creditLimit: '1800000.00',
          openingBalance: '312500.00',
          balanceType: 'dr',
          createdBy: actor.id,
        },
        {
          companyId,
          customerName: 'Kutch Bulk Edible Oils',
          companyName: 'Kutch Agro Refineries Ltd.',
          gstin: '24AAACK6102P1Z2',
          pan: 'AAACK6102P',
          address: 'Kandla Port Sector 9, Gandhidham, Gujarat',
          billingAddress: 'Gandhidham Commercial Complex, Gujarat 370201',
          contactPerson: 'Prakash Patel',
          mobile: '9825108732',
          email: 'supply@kutchagro.in',
          paymentTermsDays: 21,
          creditLimit: '2000000.00',
          openingBalance: '198000.00',
          balanceType: 'dr',
          createdBy: actor.id,
        },
      ])
      .returning();

    const insertedParties = await db
      .insert(consignorsConsignees)
      .values([
        {
          companyId,
          partyType: 'consignor',
          name: 'JNPT Liquid Terminal Jetty 2',
          gstin: '27AAACJ1102M1Z1',
          address: 'Nhava Sheva Port, Uran, Navi Mumbai',
          city: 'Navi Mumbai',
          contactPerson: 'Capt. Ajay Naik',
          mobile: '9820411029',
          linkedCustomerId: insertedCustomers[0].id,
          billingMode: 'billed_to_customer',
        },
        {
          companyId,
          partyType: 'consignee',
          name: 'Taloja Chemical Storage Yard',
          gstin: '27AAACB4192D1Z4',
          address: 'Plot G-42, Taloja MIDC, Raigad',
          city: 'Taloja',
          contactPerson: 'Vinayak More',
          mobile: '9819283746',
          linkedCustomerId: insertedCustomers[0].id,
          billingMode: 'billed_to_customer',
        },
        {
          companyId,
          partyType: 'both',
          name: 'Kandla Port Tank Farm Unit 4',
          gstin: '24AAACK6102P1Z2',
          address: 'Kandla Port Road, Gandhidham',
          city: 'Gandhidham',
          contactPerson: 'Mahesh Jadeja',
          mobile: '9825410982',
          linkedCustomerId: insertedCustomers[2].id,
          billingMode: 'billed_to_customer',
        },
      ])
      .returning();

    const insertedSuppliers = await db
      .insert(suppliers)
      .values([
        {
          companyId,
          supplierName: 'Highway Star HPCL Diesel Pump',
          supplierType: 'fuel_pump',
          gstin: '27ABCFH2190K1Z7',
          address: 'Mumbai-Pune Expressway, Khalapur',
          contactPerson: 'Nitin Pawar',
          mobile: '9822014412',
          paymentTermsDays: 15,
          openingBalance: '164000.00',
          balanceType: 'cr',
        },
        {
          companyId,
          supplierName: 'Kandla Fleet IOCL Bunk',
          supplierType: 'fuel_pump',
          gstin: '24ABCFK8812L1Z3',
          address: 'NH-41, Bhachau Highway, Gujarat',
          contactPerson: 'Harish Solanki',
          mobile: '9825901122',
          paymentTermsDays: 15,
          openingBalance: '92500.00',
          balanceType: 'cr',
        },
        {
          companyId,
          supplierName: 'Kalamboli Heavy Tyre & Alignment',
          supplierType: 'tyre_vendor',
          gstin: '27AACCK9931E1Z8',
          address: 'Steel Market Road, Kalamboli',
          contactPerson: 'Imran Shaikh',
          mobile: '9819044129',
          paymentTermsDays: 30,
          openingBalance: '48000.00',
          balanceType: 'cr',
        },
      ])
      .returning();

    const insertedVehicles = await db
      .insert(vehicles)
      .values([
        {
          companyId,
          registrationNumber: 'MH-46-BB-4821',
          vehicleType: '12-Wheeler Tanker (25 KL)',
          ownerName: 'Shree Ganesh Roadlines',
          ownershipType: 'owned',
          chassisNumber: 'MAT448120K3C19821',
          engineNumber: 'ISBE5924019821',
          insuranceExpiry: '2027-02-15',
          fitnessExpiry: '2027-01-20',
          permitExpiry: '2027-06-30',
          pucExpiry: '2026-12-22',
          fastagId: 'HDFC-FT-904821',
          fastagBank: 'HDFC Bank',
          fuelType: 'diesel',
          capacityMt: '25.00',
          purchaseDate: '2023-04-12',
          status: 'running',
        },
        {
          companyId,
          registrationNumber: 'MH-46-BB-7714',
          vehicleType: '12-Wheeler Tanker (25 KL)',
          ownerName: 'Shree Ganesh Roadlines',
          ownershipType: 'owned',
          chassisNumber: 'MAT448120K3C22104',
          engineNumber: 'ISBE5924022104',
          insuranceExpiry: '2026-12-18',
          fitnessExpiry: '2027-04-10',
          permitExpiry: '2027-08-15',
          pucExpiry: '2027-03-01',
          fastagId: 'HDFC-FT-907714',
          fastagBank: 'HDFC Bank',
          fuelType: 'diesel',
          capacityMt: '25.00',
          purchaseDate: '2023-08-19',
          status: 'running',
        },
        {
          companyId,
          registrationNumber: 'GJ-12-BW-3390',
          vehicleType: '40ft High-Bed Trailer (35 MT)',
          ownerName: 'Shree Ganesh Roadlines',
          ownershipType: 'owned',
          chassisNumber: 'MB1A3DYC9KP33901',
          engineNumber: 'H6E4S22033901',
          insuranceExpiry: '2027-05-12',
          fitnessExpiry: '2026-11-28',
          permitExpiry: '2027-05-12',
          pucExpiry: '2027-01-10',
          fastagId: 'HDFC-FT-903390',
          fastagBank: 'HDFC Bank',
          fuelType: 'diesel',
          capacityMt: '35.00',
          purchaseDate: '2022-11-05',
          status: 'idle',
        },
        {
          companyId,
          registrationNumber: 'MH-12-PQ-8902',
          vehicleType: '10-Wheeler Open Body (18 MT)',
          ownerName: 'Rameshwar Fleet Carriers (Attached)',
          ownershipType: 'attached',
          chassisNumber: 'MAT373145M2D89021',
          engineNumber: 'CUMM6B5989021',
          insuranceExpiry: '2027-03-22',
          fitnessExpiry: '2027-03-22',
          permitExpiry: '2027-09-01',
          pucExpiry: '2026-12-12',
          fastagId: 'HDFC-FT-908902',
          fastagBank: 'HDFC Bank',
          fuelType: 'diesel',
          capacityMt: '18.00',
          purchaseDate: '2021-07-14',
          status: 'maintenance',
        },
      ])
      .returning();

    const insertedDrivers = await db
      .insert(drivers)
      .values([
        {
          companyId,
          fullName: 'Ramesh Yadav',
          fatherName: 'Shivprasad Yadav',
          mobile: '9833104421',
          address: 'Azamgarh, UP / Camp: Kalamboli',
          licenceNumber: 'MH46-20180048219',
          licenceExpiry: '2028-04-30',
          joiningDate: '2023-05-01',
          salaryType: 'per_trip',
          salaryRate: '4200.00',
          openingBalance: '0.00',
          advanceBalance: '6500.00',
          assignedVehicleId: insertedVehicles[0].id,
          vehicleAssignedFrom: '2023-05-01',
          status: 'on_trip',
        },
        {
          companyId,
          fullName: 'Suresh Kumar Chauhan',
          fatherName: 'Ramavatar Chauhan',
          mobile: '9833108892',
          address: 'Jaunpur, UP / Camp: Panvel',
          licenceNumber: 'MH46-20190077142',
          licenceExpiry: '2027-09-15',
          joiningDate: '2023-09-10',
          salaryType: 'per_trip',
          salaryRate: '4500.00',
          openingBalance: '2400.00',
          advanceBalance: '4000.00',
          assignedVehicleId: insertedVehicles[1].id,
          vehicleAssignedFrom: '2023-09-10',
          status: 'on_trip',
        },
        {
          companyId,
          fullName: 'Baldev Singh Gill',
          fatherName: 'Harjinder Singh Gill',
          mobile: '9825190024',
          address: 'Ludhiana, PB / Camp: Gandhidham',
          licenceNumber: 'GJ12-20170033908',
          licenceExpiry: '2026-12-28',
          joiningDate: '2022-11-15',
          salaryType: 'fixed_monthly',
          salaryRate: '24000.00',
          openingBalance: '0.00',
          advanceBalance: '5000.00',
          assignedVehicleId: insertedVehicles[2].id,
          vehicleAssignedFrom: '2022-11-15',
          status: 'active',
        },
      ])
      .returning();

    await db.insert(driverVehicleAssignments).values([
      {
        companyId,
        driverId: insertedDrivers[0].id,
        vehicleId: insertedVehicles[0].id,
        assignedDate: '2023-05-01',
        remarks: 'Initial vehicle assignment',
      },
      {
        companyId,
        driverId: insertedDrivers[1].id,
        vehicleId: insertedVehicles[1].id,
        assignedDate: '2023-09-10',
        remarks: 'Initial vehicle assignment',
      },
      {
        companyId,
        driverId: insertedDrivers[2].id,
        vehicleId: insertedVehicles[2].id,
        assignedDate: '2022-11-15',
        remarks: 'Initial vehicle assignment',
      },
    ]);

    await db.insert(referenceMasters).values([
      { companyId, masterType: 'product', name: 'Industrial Solvent (Base Oil)', code: '2710', meta: { unit: 'MT' } },
      { companyId, masterType: 'product', name: 'HR Steel Coils', code: '7208', meta: { unit: 'MT' } },
      { companyId, masterType: 'product', name: 'Refined Palmolein Oil (Bulk)', code: '1511', meta: { unit: 'MT' } },
      { companyId, masterType: 'station', name: 'JNPT / Navi Mumbai', code: 'JNPT', meta: { state: 'Maharashtra' } },
      { companyId, masterType: 'station', name: 'Chakan / Pune', code: 'PNQ-CHK', meta: { state: 'Maharashtra' } },
      { companyId, masterType: 'station', name: 'Kandla Port / Gandhidham', code: 'KDL', meta: { state: 'Gujarat' } },
      { companyId, masterType: 'station', name: 'Taloja MIDC', code: 'TLJ', meta: { state: 'Maharashtra' } },
      { companyId, masterType: 'loading_location', name: 'JNPT Liquid Jetty 2', code: 'JNPT-J2', meta: { terminal: 'Liquid' } },
      { companyId, masterType: 'unloading_location', name: 'Chakan Plant Gate 3', code: 'CHK-G3', meta: { bay: 'Steel' } },
      { companyId, masterType: 'pump', name: 'Highway Star HPCL Diesel Pump', code: 'HPCL-KHL', meta: { highway: 'Mumbai-Pune Eway' } },
      { companyId, masterType: 'bank', name: 'HDFC Bank — Kalamboli Branch', code: 'HDFC0001824', meta: { accountNo: 'XXXX4920' } },
    ]);

    await db.insert(freightRates).values([
      {
        companyId,
        customerId: insertedCustomers[0].id,
        productName: 'Industrial Solvent (Base Oil)',
        fromStation: 'JNPT / Navi Mumbai',
        toStation: 'Chakan / Pune',
        rateBasis: 'per_mt',
        rateAmount: '1850.00',
        driverSalaryRate: '4200.00',
        effectiveFrom: '2026-04-01',
      },
      {
        companyId,
        customerId: insertedCustomers[1].id,
        productName: 'HR Steel Coils',
        fromStation: 'JNPT / Navi Mumbai',
        toStation: 'Chakan / Pune',
        rateBasis: 'per_mt',
        rateAmount: '1620.00',
        driverSalaryRate: '4500.00',
        effectiveFrom: '2026-04-01',
      },
      {
        companyId,
        customerId: insertedCustomers[2].id,
        productName: 'Refined Palmolein Oil (Bulk)',
        fromStation: 'Kandla Port / Gandhidham',
        toStation: 'Taloja MIDC',
        rateBasis: 'per_mt',
        rateAmount: '3450.00',
        driverSalaryRate: '6800.00',
        effectiveFrom: '2026-04-01',
      },
    ]);

    await db.insert(lrs).values([
      {
        companyId,
        lrNumber: 'SGR-2026001',
        lrDate: '2026-10-12',
        vehicleId: insertedVehicles[0].id,
        driverId: insertedDrivers[0].id,
        customerId: insertedCustomers[0].id,
        consignorId: insertedParties[0].id,
        consigneeId: insertedParties[1].id,
        productName: 'Industrial Solvent (Base Oil)',
        loadingStation: 'JNPT / Navi Mumbai',
        destinationStation: 'Chakan / Pune',
        grossWeight: '36.450',
        tareWeight: '11.950',
        netWeight: '24.500',
        freightRate: '1850.00',
        totalFreight: '45325.00',
        gstRate: '5.00',
        gstAmount: '2266.25',
        poNumber: 'PO-BP-8812',
        terminalJetty: 'JNPT Jetty 2',
        unloadingDate: '2026-10-13',
        unloadingNetWeight: '24.460',
        shortageQty: '0.040',
        unloadingStatus: 'completed',
        billingStatus: 'billed',
        createdBy: actor.id,
      },
      {
        companyId,
        lrNumber: 'SGR-2026002',
        lrDate: '2026-10-21',
        vehicleId: insertedVehicles[1].id,
        driverId: insertedDrivers[1].id,
        customerId: insertedCustomers[2].id,
        consignorId: insertedParties[2].id,
        consigneeId: insertedParties[1].id,
        productName: 'Refined Palmolein Oil (Bulk)',
        loadingStation: 'Kandla Port / Gandhidham',
        destinationStation: 'Taloja MIDC',
        grossWeight: '37.200',
        tareWeight: '12.400',
        netWeight: '24.800',
        freightRate: '3450.00',
        totalFreight: '85560.00',
        gstRate: '5.00',
        gstAmount: '4278.00',
        vesselDetails: 'MT Ocean Horizon',
        tankNumber: 'TK-09',
        unloadingDate: '2026-10-23',
        unloadingNetWeight: '24.710',
        shortageQty: '0.090',
        unloadingStatus: 'completed',
        billingStatus: 'billed',
        createdBy: actor.id,
      },
      {
        companyId,
        lrNumber: 'SGR-2026003',
        lrDate: '2026-11-08',
        vehicleId: insertedVehicles[2].id,
        driverId: insertedDrivers[2].id,
        customerId: insertedCustomers[1].id,
        productName: 'HR Steel Coils',
        loadingStation: 'JNPT / Navi Mumbai',
        destinationStation: 'Chakan / Pune',
        grossWeight: '48.100',
        tareWeight: '14.600',
        netWeight: '33.500',
        freightRate: '1620.00',
        totalFreight: '54270.00',
        gstRate: '5.00',
        gstAmount: '2713.50',
        poNumber: 'PO-DS-4490',
        unloadingDate: '2026-11-09',
        unloadingNetWeight: '33.500',
        shortageQty: '0.000',
        unloadingStatus: 'completed',
        billingStatus: 'unbilled',
        createdBy: actor.id,
      },
      {
        companyId,
        lrNumber: 'SGR-2026004',
        lrDate: '2026-11-24',
        vehicleId: insertedVehicles[0].id,
        driverId: insertedDrivers[0].id,
        customerId: insertedCustomers[2].id,
        consignorId: insertedParties[2].id,
        consigneeId: insertedParties[1].id,
        productName: 'Refined Palmolein Oil (Bulk)',
        loadingStation: 'Kandla Port / Gandhidham',
        destinationStation: 'Taloja MIDC',
        grossWeight: '36.900',
        tareWeight: '12.100',
        netWeight: '24.800',
        freightRate: '3450.00',
        totalFreight: '85560.00',
        gstRate: '5.00',
        gstAmount: '4278.00',
        unloadingDate: '2026-11-26',
        unloadingNetWeight: '24.780',
        shortageQty: '0.020',
        unloadingStatus: 'completed',
        billingStatus: 'unbilled',
        createdBy: actor.id,
      },
      {
        companyId,
        lrNumber: 'SGR-2026005',
        lrDate: '2026-12-02',
        vehicleId: insertedVehicles[1].id,
        driverId: insertedDrivers[1].id,
        customerId: insertedCustomers[0].id,
        consignorId: insertedParties[0].id,
        consigneeId: insertedParties[1].id,
        productName: 'Industrial Solvent (Base Oil)',
        loadingStation: 'JNPT / Navi Mumbai',
        destinationStation: 'Chakan / Pune',
        grossWeight: '36.600',
        tareWeight: '12.000',
        netWeight: '24.600',
        freightRate: '1850.00',
        totalFreight: '45510.00',
        gstRate: '5.00',
        gstAmount: '2275.50',
        unloadingStatus: 'pending',
        billingStatus: 'unbilled',
        createdBy: actor.id,
      },
      {
        companyId,
        lrNumber: 'SGR-2026006',
        lrDate: '2026-12-03',
        vehicleId: insertedVehicles[0].id,
        driverId: insertedDrivers[0].id,
        customerId: insertedCustomers[2].id,
        consignorId: insertedParties[2].id,
        consigneeId: insertedParties[1].id,
        productName: 'Refined Palmolein Oil (Bulk)',
        loadingStation: 'Kandla Port / Gandhidham',
        destinationStation: 'Taloja MIDC',
        grossWeight: '37.100',
        tareWeight: '12.200',
        netWeight: '24.900',
        freightRate: '3450.00',
        totalFreight: '85905.00',
        gstRate: '5.00',
        gstAmount: '4295.25',
        unloadingStatus: 'pending',
        billingStatus: 'unbilled',
        createdBy: actor.id,
      },
    ]);

    await db
      .update(companies)
      .set({ lrNextNumber: 2026007 })
      .where(eq(companies.id, companyId));

    await db.insert(dieselEntries).values([
      {
        companyId,
        entryDate: '2026-10-12',
        vehicleId: insertedVehicles[0].id,
        driverId: insertedDrivers[0].id,
        supplierId: insertedSuppliers[0].id,
        pumpName: 'Highway Star HPCL Diesel Pump',
        quantityLitres: '145.00',
        ratePerLitre: '91.40',
        totalAmount: '13253.00',
        odometerReading: 142810,
        paymentMode: 'credit',
        invoiceNumber: 'HPCL-99410',
      },
      {
        companyId,
        entryDate: '2026-10-21',
        vehicleId: insertedVehicles[1].id,
        driverId: insertedDrivers[1].id,
        supplierId: insertedSuppliers[1].id,
        pumpName: 'Kandla Fleet IOCL Bunk',
        quantityLitres: '310.00',
        ratePerLitre: '90.20',
        totalAmount: '27962.00',
        odometerReading: 118420,
        paymentMode: 'credit',
        invoiceNumber: 'IOCL-55219',
      },
      {
        companyId,
        entryDate: '2026-11-08',
        vehicleId: insertedVehicles[2].id,
        driverId: insertedDrivers[2].id,
        supplierId: insertedSuppliers[0].id,
        pumpName: 'Highway Star HPCL Diesel Pump',
        quantityLitres: '190.00',
        ratePerLitre: '91.40',
        totalAmount: '17366.00',
        odometerReading: 204910,
        paymentMode: 'credit',
        invoiceNumber: 'HPCL-99882',
      },
      {
        companyId,
        entryDate: '2026-11-24',
        vehicleId: insertedVehicles[0].id,
        driverId: insertedDrivers[0].id,
        supplierId: insertedSuppliers[1].id,
        pumpName: 'Kandla Fleet IOCL Bunk',
        quantityLitres: '305.00',
        ratePerLitre: '90.20',
        totalAmount: '27511.00',
        odometerReading: 143780,
        paymentMode: 'credit',
        invoiceNumber: 'IOCL-55704',
      },
      {
        companyId,
        entryDate: '2026-12-02',
        vehicleId: insertedVehicles[1].id,
        driverId: insertedDrivers[1].id,
        supplierId: insertedSuppliers[0].id,
        pumpName: 'Highway Star HPCL Diesel Pump',
        quantityLitres: '160.00',
        ratePerLitre: '91.40',
        totalAmount: '14624.00',
        odometerReading: 119510,
        paymentMode: 'credit',
        invoiceNumber: 'HPCL-100214',
      },
    ]);

    await db.insert(vehicleExpenses).values([
      {
        companyId,
        expenseDate: '2026-10-15',
        vehicleId: insertedVehicles[0].id,
        category: 'Toll & HDFC FASTag',
        amount: '4850.00',
        paymentMode: 'fastag',
        accountName: 'HDFC Corporate FASTag Wallet',
        referenceNumber: 'FT-OCT-01',
      },
      {
        companyId,
        expenseDate: '2026-10-25',
        vehicleId: insertedVehicles[1].id,
        category: 'Driver Trip Bata & Expenses',
        amount: '6200.00',
        paymentMode: 'cash',
        accountName: 'Office Petty Cash',
        referenceNumber: 'BATA-1025',
      },
      {
        companyId,
        expenseDate: '2026-11-14',
        vehicleId: insertedVehicles[3].id,
        category: 'Tyres & Tubes',
        amount: '38500.00',
        paymentMode: 'bank',
        accountName: 'HDFC Bank Current A/c',
        referenceNumber: 'KHT-2219',
        remarks: 'Rear axle 2 Apollo radial tyres replaced',
      },
      {
        companyId,
        expenseDate: '2026-11-19',
        vehicleId: insertedVehicles[3].id,
        category: 'Repairs & Maintenance',
        amount: '24200.00',
        paymentMode: 'bank',
        accountName: 'HDFC Bank Current A/c',
        referenceNumber: 'WRK-1182',
        remarks: 'Clutch plate & gearbox overhaul',
      },
      {
        companyId,
        expenseDate: '2026-12-01',
        vehicleId: insertedVehicles[0].id,
        category: 'Toll & HDFC FASTag',
        amount: '5320.00',
        paymentMode: 'fastag',
        accountName: 'HDFC Corporate FASTag Wallet',
        referenceNumber: 'FT-DEC-01',
      },
      {
        companyId,
        expenseDate: '2026-12-02',
        vehicleId: insertedVehicles[2].id,
        category: 'Insurance, Permit & Fitness',
        amount: '18900.00',
        paymentMode: 'bank',
        accountName: 'HDFC Bank Current A/c',
        referenceNumber: 'RTO-FIT-3390',
      },
    ]);

    await logAudit({
      companyId,
      userId: actor.id,
      userEmail: actor.email,
      action: 'CREATE',
      entityType: 'sample_dataset',
      entityId: companyId,
      summary: 'Initialized sample Indian fleet masters and operational transactions for evaluation',
    });

    return { ok: true };
  } catch (error) {
    wrapDbError('sample data initialization', error);
  }
}

// DUPLICATE CHECK HELPERS
export async function checkCustomerDuplicate(
  companyId: number,
  data: { customerName: string; gstin?: string | null; mobile: string },
  excludeId?: number
) {
  const conditions = [
    ilike(customers.customerName, data.customerName.trim()),
    eq(customers.mobile, data.mobile.trim()),
  ];
  const cleanGstin = normalizeCode(data.gstin);
  if (cleanGstin) {
    conditions.push(eq(customers.gstin, cleanGstin));
  }

  const baseCond = and(eq(customers.companyId, companyId), or(...conditions));
  const queryCond = excludeId
    ? and(baseCond, ne(customers.id, excludeId))
    : baseCond;

  const existing = await db.select().from(customers).where(queryCond).limit(1);
  if (existing.length > 0) {
    const m = existing[0];
    if (cleanGstin && m.gstin === cleanGstin) {
      throw new ConflictError(`Duplicate Customer: GSTIN "${cleanGstin}" is already registered to "${m.customerName}".`);
    }
    if (m.mobile === data.mobile.trim()) {
      throw new ConflictError(`Duplicate Customer: Mobile "${m.mobile}" is already registered to "${m.customerName}".`);
    }
    throw new ConflictError(`Duplicate Customer: "${m.customerName}" already exists in Customer Master.`);
  }
}

export async function checkSupplierDuplicate(
  companyId: number,
  data: { supplierName: string; gstin?: string | null; mobile: string },
  excludeId?: number
) {
  const conditions = [
    ilike(suppliers.supplierName, data.supplierName.trim()),
    eq(suppliers.mobile, data.mobile.trim()),
  ];
  const cleanGstin = normalizeCode(data.gstin);
  if (cleanGstin) {
    conditions.push(eq(suppliers.gstin, cleanGstin));
  }
  const baseCond = and(eq(suppliers.companyId, companyId), or(...conditions));
  const queryCond = excludeId ? and(baseCond, ne(suppliers.id, excludeId)) : baseCond;

  const existing = await db.select().from(suppliers).where(queryCond).limit(1);
  if (existing.length > 0) {
    const m = existing[0];
    if (cleanGstin && m.gstin === cleanGstin) {
      throw new ConflictError(`Duplicate Supplier: GSTIN "${cleanGstin}" already belongs to "${m.supplierName}".`);
    }
    if (m.mobile === data.mobile.trim()) {
      throw new ConflictError(`Duplicate Supplier: Mobile "${m.mobile}" already belongs to "${m.supplierName}".`);
    }
    throw new ConflictError(`Duplicate Supplier: "${m.supplierName}" already exists.`);
  }
}

export async function checkVehicleDuplicate(
  companyId: number,
  registrationNumber: string,
  excludeId?: number
) {
  const cleanReg = normalizeCode(registrationNumber);
  const baseCond = and(
    eq(vehicles.companyId, companyId),
    eq(vehicles.registrationNumber, cleanReg)
  );
  const queryCond = excludeId ? and(baseCond, ne(vehicles.id, excludeId)) : baseCond;
  const existing = await db.select().from(vehicles).where(queryCond).limit(1);
  if (existing.length > 0) {
    throw new ConflictError(`Duplicate Vehicle: Registration "${cleanReg}" already exists in Vehicle Master.`);
  }
}

export async function checkDriverDuplicate(
  companyId: number,
  data: { fullName: string; fatherName: string; licenceNumber: string; mobile: string },
  excludeId?: number
) {
  const cleanDl = normalizeCode(data.licenceNumber);
  const baseCond = and(
    eq(drivers.companyId, companyId),
    or(
      eq(drivers.licenceNumber, cleanDl),
      eq(drivers.mobile, data.mobile.trim()),
      and(
        ilike(drivers.fullName, data.fullName.trim()),
        ilike(drivers.fatherName, data.fatherName.trim())
      )
    )
  );
  const queryCond = excludeId ? and(baseCond, ne(drivers.id, excludeId)) : baseCond;
  const existing = await db.select().from(drivers).where(queryCond).limit(1);
  if (existing.length > 0) {
    const m = existing[0];
    if (m.licenceNumber === cleanDl) {
      throw new ConflictError(`Duplicate Driver: Licence "${cleanDl}" is already assigned to ${m.fullName} S/o ${m.fatherName}.`);
    }
    if (m.mobile === data.mobile.trim()) {
      throw new ConflictError(`Duplicate Driver: Mobile "${m.mobile}" is already registered to ${m.fullName} S/o ${m.fatherName}.`);
    }
    throw new ConflictError(`Duplicate Driver: "${m.fullName} S/o ${m.fatherName}" already exists.`);
  }
}

// LIVE OWNER DASHBOARD AGGREGATOR (100% SQL-DRIVEN, ZERO HARDCODED FIGURES)
export async function getDashboardAnalytics(companyId: number) {
  try {
    const [
      companyVehicles,
      companyCustomers,
      companySuppliers,
      companyDrivers,
      companyLrs,
      companyDiesel,
      companyExpenses,
      companyFreightBills,
      openAnomalies,
      fastagQueue,
      bpclQueue,
      ledgerPnL,
    ] = await Promise.all([
      db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
      db.select().from(customers).where(eq(customers.companyId, companyId)),
      db.select().from(suppliers).where(eq(suppliers.companyId, companyId)),
      db.select().from(drivers).where(eq(drivers.companyId, companyId)),
      db
        .select()
        .from(lrs)
        .where(eq(lrs.companyId, companyId))
        .orderBy(desc(lrs.lrDate), desc(lrs.id)),
      db
        .select()
        .from(dieselEntries)
        .where(eq(dieselEntries.companyId, companyId))
        .orderBy(desc(dieselEntries.entryDate)),
      db
        .select()
        .from(vehicleExpenses)
        .where(eq(vehicleExpenses.companyId, companyId))
        .orderBy(desc(vehicleExpenses.expenseDate)),
      db.select().from(freightBills).where(eq(freightBills.companyId, companyId)),
      db
        .select({ id: tripAnomalies.id, severity: tripAnomalies.severity })
        .from(tripAnomalies)
        .where(and(eq(tripAnomalies.companyId, companyId), eq(tripAnomalies.status, 'open'))),
      db
        .select({ id: fastagTransactions.id })
        .from(fastagTransactions)
        .where(
          and(
            eq(fastagTransactions.companyId, companyId),
            eq(fastagTransactions.matchStatus, 'manual_queue')
          )
        ),
      db
        .select({ id: bpclTransactions.id })
        .from(bpclTransactions)
        .where(
          and(
            eq(bpclTransactions.companyId, companyId),
            eq(bpclTransactions.matchStatus, 'manual_queue')
          )
        ),
      computePostedLedgerPnL(companyId),
    ]);

    const num = (v: string | number | null | undefined) => {
      const parsed = Number(v ?? 0);
      return Number.isFinite(parsed) ? parsed : 0;
    };

    const totalVehicles = companyVehicles.length;
    const activeVehicles = companyVehicles.filter((v) => v.status !== 'inactive').length;
    const runningVehicles = companyVehicles.filter((v) => v.status === 'running').length;
    const idleVehicles = companyVehicles.filter((v) => v.status === 'idle').length;
    const maintenanceVehicles = companyVehicles.filter((v) => v.status === 'maintenance').length;

    const totalTrips = companyLrs.length;
    const totalFreightRevenue = companyLrs.reduce((sum, r) => sum + num(r.totalFreight), 0);
    const totalDieselSpend = companyDiesel.reduce((sum, d) => sum + num(d.totalAmount), 0);
    const totalDieselLitres = companyDiesel.reduce((sum, d) => sum + num(d.quantityLitres), 0);
    const otherVehicleExpenses = companyExpenses.reduce((sum, e) => sum + num(e.amount), 0);
    const maintenanceSpend = companyExpenses
      .filter((e) =>
        ['Repairs & Maintenance', 'Tyres & Tubes'].includes(e.category)
      )
      .reduce((sum, e) => sum + num(e.amount), 0);

    // Driver salary estimate: fixed monthly drivers + completed trips for per-trip drivers (enforcing unloading gate!)
    const driverMap = new Map(companyDrivers.map((d) => [d.id, d]));
    let driverSalaryExpense = 0;
    for (const d of companyDrivers) {
      if (d.salaryType === 'fixed_monthly') {
        driverSalaryExpense += num(d.salaryRate);
      }
    }
    for (const lr of companyLrs) {
      if (lr.unloadingStatus === 'completed') {
        const drv = driverMap.get(lr.driverId);
        if (drv && drv.salaryType === 'per_trip') {
          driverSalaryExpense += num(drv.salaryRate);
        }
      }
    }

    const totalExpenses = totalDieselSpend + otherVehicleExpenses + driverSalaryExpense;
    const netProfit = totalFreightRevenue - totalExpenses;

    const customerOutstanding =
      companyCustomers.reduce(
        (sum, c) => sum + (c.balanceType === 'dr' ? num(c.openingBalance) : -num(c.openingBalance)),
        0
      ) +
      companyLrs
        .filter((r) => r.billingStatus !== 'paid')
        .reduce((sum, r) => sum + num(r.totalFreight) + num(r.gstAmount), 0);

    const supplierOutstanding =
      companySuppliers.reduce(
        (sum, s) => sum + (s.balanceType === 'cr' ? num(s.openingBalance) : -num(s.openingBalance)),
        0
      ) +
      companyDiesel
        .filter((d) => d.paymentMode === 'credit')
        .reduce((sum, d) => sum + num(d.totalAmount), 0);

    const pendingLrBillingCount = companyLrs.filter((r) => r.billingStatus === 'unbilled').length;
    const pendingLrBillingValue = companyLrs
      .filter((r) => r.billingStatus === 'unbilled')
      .reduce((sum, r) => sum + num(r.totalFreight), 0);
    const pendingUnloadingCount = companyLrs.filter((r) => r.unloadingStatus === 'pending').length;
    const driverAdvances = companyDrivers.reduce((sum, d) => sum + num(d.advanceBalance), 0);

    // Monthly Revenue / Expense / Profit / Diesel Trend
    const monthBucket = new Map<
      string,
      { month: string; revenue: number; expenses: number; diesel: number; litres: number; profit: number }
    >();
    const ensureMonth = (dateStr: string) => {
      const m = (dateStr || '').slice(0, 7) || 'Unknown';
      if (!monthBucket.has(m)) {
        monthBucket.set(m, { month: m, revenue: 0, expenses: 0, diesel: 0, litres: 0, profit: 0 });
      }
      return monthBucket.get(m)!;
    };

    for (const lr of companyLrs) {
      const b = ensureMonth(lr.lrDate);
      b.revenue += num(lr.totalFreight);
      if (lr.unloadingStatus === 'completed') {
        const drv = driverMap.get(lr.driverId);
        if (drv && drv.salaryType === 'per_trip') {
          b.expenses += num(drv.salaryRate);
        }
      }
    }
    for (const d of companyDiesel) {
      const b = ensureMonth(d.entryDate);
      const amt = num(d.totalAmount);
      b.diesel += amt;
      b.litres += num(d.quantityLitres);
      b.expenses += amt;
    }
    for (const e of companyExpenses) {
      const b = ensureMonth(e.expenseDate);
      b.expenses += num(e.amount);
    }

    const monthlyTrend = Array.from(monthBucket.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((row) => ({
        ...row,
        profit: Math.round((row.revenue - row.expenses) * 100) / 100,
      }));

    // Vehicle-wise profitability (separating Vehicle Loan EMI fixed costs clearly without double-counting)
    const vehicleProfitability = companyVehicles.map((v) => {
      const vLrs = companyLrs.filter((r) => r.vehicleId === v.id);
      const vDiesel = companyDiesel.filter((d) => d.vehicleId === v.id);
      const vExp = companyExpenses.filter((e) => e.vehicleId === v.id);
      const revenue = vLrs.reduce((s, r) => s + num(r.totalFreight), 0);
      const dieselCost = vDiesel.reduce((s, d) => s + num(d.totalAmount), 0);
      const emiCost = vExp
        .filter((e) => e.category === 'Vehicle Loan EMI')
        .reduce((s, e) => s + num(e.amount), 0);
      const otherCost = vExp
        .filter((e) => e.category !== 'Vehicle Loan EMI')
        .reduce((s, e) => s + num(e.amount), 0);
      const salaryCost = vLrs.reduce((s, r) => {
        if (r.unloadingStatus !== 'completed') return s;
        const drv = driverMap.get(r.driverId);
        return s + (drv && drv.salaryType === 'per_trip' ? num(drv.salaryRate) : 0);
      }, 0);
      const totalCost = dieselCost + emiCost + otherCost + salaryCost;
      return {
        vehicleId: v.id,
        registrationNumber: v.registrationNumber,
        vehicleType: v.vehicleType,
        status: v.status,
        trips: vLrs.length,
        revenue,
        dieselCost,
        emiCost,
        otherCost,
        salaryCost,
        totalCost,
        profit: revenue - totalCost,
      };
    });

    // Customer-wise revenue & outstanding
    const customerPerformance = companyCustomers.map((c) => {
      const cLrs = companyLrs.filter((r) => r.customerId === c.id);
      const freight = cLrs.reduce((s, r) => s + num(r.totalFreight), 0);
      const unbilled = cLrs
        .filter((r) => r.billingStatus === 'unbilled')
        .reduce((s, r) => s + num(r.totalFreight), 0);
      const outstanding =
        (c.balanceType === 'dr' ? num(c.openingBalance) : -num(c.openingBalance)) +
        cLrs
          .filter((r) => r.billingStatus !== 'paid')
          .reduce((s, r) => s + num(r.totalFreight) + num(r.gstAmount), 0);
      return {
        customerId: c.id,
        customerName: c.customerName,
        trips: cLrs.length,
        freight,
        unbilled,
        outstanding,
        creditLimit: num(c.creditLimit),
      };
    });

    // Expense category breakdown
    const expCatMap = new Map<string, number>();
    if (totalDieselSpend > 0) {
      expCatMap.set('Diesel & Fuel', totalDieselSpend);
    }
    if (driverSalaryExpense > 0) {
      expCatMap.set('Driver Salaries', driverSalaryExpense);
    }
    for (const e of companyExpenses) {
      expCatMap.set(e.category, (expCatMap.get(e.category) ?? 0) + num(e.amount));
    }
    const expenseByCategory = Array.from(expCatMap.entries())
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);

    // Compliance expiry alerts (within 30 days or already expired)
    const today = new Date();
    const alerts: Array<{
      entityType: 'vehicle' | 'driver';
      name: string;
      document: string;
      expiryDate: string;
      daysRemaining: number;
      severity: 'expired' | 'warning';
    }> = [];

    const checkExpiry = (
      entityType: 'vehicle' | 'driver',
      name: string,
      document: string,
      dateStr: string | null
    ) => {
      if (!dateStr) return;
      const dt = new Date(dateStr);
      if (Number.isNaN(dt.getTime())) return;
      const diffDays = Math.ceil((dt.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays <= 30) {
        alerts.push({
          entityType,
          name,
          document,
          expiryDate: dateStr,
          daysRemaining: diffDays,
          severity: diffDays < 0 ? 'expired' : 'warning',
        });
      }
    };

    for (const v of companyVehicles) {
      checkExpiry('vehicle', v.registrationNumber, 'Insurance', v.insuranceExpiry);
      checkExpiry('vehicle', v.registrationNumber, 'Fitness', v.fitnessExpiry);
      checkExpiry('vehicle', v.registrationNumber, 'National/State Permit', v.permitExpiry);
      checkExpiry('vehicle', v.registrationNumber, 'PUC Certificate', v.pucExpiry);
    }
    for (const d of companyDrivers) {
      checkExpiry('driver', `${d.fullName} S/o ${d.fatherName}`, 'Driving Licence', d.licenceExpiry);
    }
    alerts.sort((a, b) => a.daysRemaining - b.daysRemaining);

    // Daily / Recent Transactions Feed
    const vehicleRegMap = new Map(companyVehicles.map((v) => [v.id, v.registrationNumber]));
    const customerNameMap = new Map(companyCustomers.map((c) => [c.id, c.customerName]));
    const driverNameMap = new Map(companyDrivers.map((d) => [d.id, d.fullName]));

    // e-Way Bill Validity Alerts (in-transit / pending unloading LRs expiring within 24h or expired)
    const nowDt = new Date();
    const ewayAlerts: Array<{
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
    }> = [];
    for (const r of companyLrs) {
      if (r.unloadingStatus === 'completed') continue;
      if (!r.ewayBillValidUntil || !r.ewayBillValidUntil.trim()) continue;
      const raw = r.ewayBillValidUntil.trim();
      const norm = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:00` : raw;
      const expDt = new Date(norm);
      if (Number.isNaN(expDt.getTime())) continue;
      const diffMs = expDt.getTime() - nowDt.getTime();
      const hoursRemaining = Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10;
      if (diffMs < 0) {
        const overdueHrs = Math.abs(hoursRemaining);
        const overdueText =
          overdueHrs >= 24
            ? `${Math.floor(overdueHrs / 24)}d ${Math.round(overdueHrs % 24)}h overdue`
            : `${Math.max(1, Math.round(overdueHrs))}h overdue`;
        ewayAlerts.push({
          lrId: r.id,
          lrNumber: r.lrNumber,
          lrDate: r.lrDate,
          vehicleNumber: vehicleRegMap.get(r.vehicleId) || '-',
          driverName: driverNameMap.get(r.driverId) || '-',
          loadingStation: r.loadingStation,
          destinationStation: r.destinationStation,
          ewayBillNumber: r.ewayBillNumber || null,
          ewayBillDate: r.ewayBillDate || null,
          ewayBillValidUntil: raw,
          status: 'expired',
          hoursRemaining,
          label: `Expired ${overdueText}`,
        });
      } else if (hoursRemaining <= 24) {
        const leftText = hoursRemaining < 1 ? '<1h left' : `${Math.round(hoursRemaining)}h left`;
        ewayAlerts.push({
          lrId: r.id,
          lrNumber: r.lrNumber,
          lrDate: r.lrDate,
          vehicleNumber: vehicleRegMap.get(r.vehicleId) || '-',
          driverName: driverNameMap.get(r.driverId) || '-',
          loadingStation: r.loadingStation,
          destinationStation: r.destinationStation,
          ewayBillNumber: r.ewayBillNumber || null,
          ewayBillDate: r.ewayBillDate || null,
          ewayBillValidUntil: raw,
          status: 'expiring_soon',
          hoursRemaining,
          label: `Expiring in ${leftText}`,
        });
      }
    }
    ewayAlerts.sort((a, b) => a.hoursRemaining - b.hoursRemaining);
    const ewayBillAlerts = {
      expiredCount: ewayAlerts.filter((a) => a.status === 'expired').length,
      expiring24hCount: ewayAlerts.filter((a) => a.status === 'expiring_soon').length,
      totalAlertCount: ewayAlerts.length,
      alerts: ewayAlerts,
    };

    const recentTransactions = [
      ...companyLrs.slice(0, 8).map((r) => ({
        id: `lr-${r.id}`,
        date: r.lrDate,
        type: 'LR / Freight',
        reference: r.lrNumber,
        party: customerNameMap.get(r.customerId) || 'Customer',
        vehicle: vehicleRegMap.get(r.vehicleId) || '-',
        amount: num(r.totalFreight),
        direction: 'credit' as const,
        status: r.unloadingStatus === 'pending' ? 'Pending Unloading' : r.billingStatus === 'unbilled' ? 'Unbilled' : 'Billed',
      })),
      ...companyDiesel.slice(0, 6).map((d) => ({
        id: `dsl-${d.id}`,
        date: d.entryDate,
        type: 'Diesel Issue',
        reference: d.invoiceNumber || `DSL-${d.id}`,
        party: d.pumpName,
        vehicle: vehicleRegMap.get(d.vehicleId) || '-',
        amount: num(d.totalAmount),
        direction: 'debit' as const,
        status: `${num(d.quantityLitres).toFixed(0)} L`,
      })),
      ...companyExpenses.slice(0, 6).map((e) => ({
        id: `exp-${e.id}`,
        date: e.expenseDate,
        type: e.category,
        reference: e.referenceNumber || `EXP-${e.id}`,
        party: e.accountName,
        vehicle: vehicleRegMap.get(e.vehicleId) || '-',
        amount: num(e.amount),
        direction: 'debit' as const,
        status: e.paymentMode.toUpperCase(),
      })),
    ]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 12);

    const unpostedDieselCount = companyDiesel.filter((d) => !d.voucherId).length;
    const unpostedExpenseCount = companyExpenses.filter((e) => !e.voucherId).length;
    const unpostedFreightBillCount = companyFreightBills.filter((b) => !b.voucherId).length;
    const accountingReconciliation = {
      operationalRevenue: Math.round(totalFreightRevenue * 100) / 100,
      ledgerIncome: ledgerPnL.totalIncome,
      operationalExpenses: Math.round(totalExpenses * 100) / 100,
      ledgerExpense: ledgerPnL.totalExpense,
      operationalNetProfit: Math.round(netProfit * 100) / 100,
      ledgerNetProfit: ledgerPnL.netProfit,
      netProfitVariance: Math.round((netProfit - ledgerPnL.netProfit) * 100) / 100,
      postedVoucherCount: ledgerPnL.voucherCount,
      unpostedDieselCount,
      unpostedExpenseCount,
      unpostedFreightBillCount,
      openAnomaliesCount: openAnomalies.length,
      highSeverityAnomaliesCount: openAnomalies.filter((a) => a.severity === 'high').length,
      manualQueueCount: fastagQueue.length + bpclQueue.length,
    };

    return {
      kpis: {
        totalVehicles,
        activeVehicles,
        runningVehicles,
        idleVehicles,
        maintenanceVehicles,
        totalTrips,
        totalFreightRevenue,
        totalExpenses,
        netProfit,
        ledgerIncome: ledgerPnL.totalIncome,
        ledgerExpense: ledgerPnL.totalExpense,
        ledgerNetProfit: ledgerPnL.netProfit,
        totalDieselSpend,
        totalDieselLitres,
        driverSalaryExpense,
        maintenanceSpend,
        customerOutstanding,
        supplierOutstanding,
        pendingLrBillingCount,
        pendingLrBillingValue,
        pendingUnloadingCount,
        driverAdvances,
        openAnomaliesCount: openAnomalies.length,
        manualQueueCount: fastagQueue.length + bpclQueue.length,
        totalCustomers: companyCustomers.length,
        totalDrivers: companyDrivers.length,
        totalSuppliers: companySuppliers.length,
      },
      ledgerPnL,
      accountingReconciliation,
      monthlyTrend,
      vehicleProfitability,
      customerPerformance,
      expenseByCategory,
      complianceAlerts: alerts,
      ewayBillAlerts,
      recentTransactions,
    };
  } catch (error) {
    wrapDbError('dashboard analytics query', error);
  }
}
