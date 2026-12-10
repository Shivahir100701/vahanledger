import { Router } from 'express';
import { and, asc, desc, eq, ilike, isNull, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { db } from '../db/index.ts';
import {
  consignorsConsignees,
  customers,
  driverVehicleAssignments,
  drivers,
  freightRates,
  referenceMasters,
  routeBenchmarks,
  stationDriverAdvances,
  suppliers,
  vehicleDocuments,
  vehicleOwnerDetails,
  vehicleOwners,
  vehicles,
} from '../db/schema.ts';
import {
  ConflictError,
  checkCustomerDuplicate,
  checkDriverDuplicate,
  checkSupplierDuplicate,
  checkVehicleDuplicate,
  logAudit,
  normalizeCode,
} from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { assertNoCustomModuleDependents } from './custom-module-service.ts';
import { validateBuiltinCustomFields } from './builtin-custom-validator.ts';
import { INDIAN_GST_STATE_CODES_MAP, normalizeVehicleStatus } from '../shared/erp-types.ts';

export const mastersRouter = Router();

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const PAN_ENTITY_TYPES: Record<string, string> = {
  P: 'Proprietorship / Individual',
  C: 'Private / Public Company',
  F: 'Partnership Firm / LLP',
  H: 'Hindu Undivided Family (HUF)',
  A: 'Association of Persons (AOP)',
  B: 'Body of Individuals (BOI)',
  T: 'Trust',
  G: 'Government Entity',
  L: 'Local Authority',
  J: 'Artificial Juridical Person',
};

function verifyGstinChecksum(gstin: string): boolean {
  const clean = gstin.trim().toUpperCase();
  if (!GSTIN_REGEX.test(clean)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const codePoint = GSTIN_CHARSET.indexOf(clean[i]);
    if (codePoint < 0) return false;
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const expectedIdx = (36 - (sum % 36)) % 36;
  return GSTIN_CHARSET[expectedIdx] === clean[14];
}

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function neutralizeXlsxCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

const numericString = z
  .union([z.number(), z.string()])
  .transform((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(2) : '0.00';
  });

const customerSchema = z.object({
  customerName: z.string().trim().min(2, 'Customer name is required').max(160),
  companyName: z.string().trim().min(2, 'Company name is required').max(180),
  tradeName: z.string().trim().max(180).optional().nullable(),
  partyCategory: z.enum(['regular_freight', 'transport_company']).default('regular_freight'),
  gstApplicability: z.enum(['taxable_gst', 'non_gst', 'custom']).default('taxable_gst'),
  customGstRate: z
    .union([z.number(), z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === null || v === undefined || String(v).trim() === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 28 ? n.toFixed(2) : null;
    }),
  gstin: z.string().trim().max(20).optional().nullable(),
  gstStateCode: z.string().trim().max(4).optional().nullable(),
  gstStatus: z.string().trim().max(32).optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  pan: z.string().trim().max(15).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  billingAddress: z.string().trim().max(500).optional().nullable(),
  contactPerson: z.string().trim().max(120).optional().nullable(),
  mobile: z.string().trim().min(7, 'Valid mobile number is required').max(20),
  email: z.string().trim().email('Invalid email').optional().or(z.literal('')).nullable(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(30),
  creditLimit: numericString.default('0.00'),
  openingBalance: numericString.default('0.00'),
  balanceType: z.enum(['dr', 'cr']).default('dr'),
  status: z.enum(['active', 'inactive']).default('active'),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const optionalDecimalString = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(2) : null;
  });

const optionalCoordString = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(6) : null;
  });

const partySchema = z.object({
  partyType: z.enum(['consignor', 'consignee', 'both']).default('both'),
  name: z.string().trim().min(2, 'Party name is required').max(160),
  gstin: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  mapAddress: z.string().trim().max(500).optional().nullable(),
  landmark: z.string().trim().max(240).optional().nullable(),
  latitude: optionalCoordString,
  longitude: optionalCoordString,
  contactPerson: z.string().trim().max(120).optional().nullable(),
  mobile: z.string().trim().max(20).optional().nullable(),
  linkedCustomerId: z.coerce.number().int().positive().optional().nullable(),
  billingMode: z
    .enum(['billed_to_customer', 'billed_to_consignor', 'billed_to_consignee', 'to_pay'])
    .default('billed_to_customer'),
  status: z.enum(['active', 'inactive']).default('active'),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const supplierSchema = z.object({
  supplierName: z.string().trim().min(2, 'Supplier name is required').max(160),
  supplierType: z
    .enum(['fuel_pump', 'workshop', 'tyre_vendor', 'spare_parts', 'market_vehicle_owner', 'other'])
    .default('fuel_pump'),
  gstin: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  contactPerson: z.string().trim().max(120).optional().nullable(),
  mobile: z.string().trim().min(7, 'Valid mobile number is required').max(20),
  email: z.string().trim().email('Invalid email').optional().or(z.literal('')).nullable(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(15),
  openingBalance: numericString.default('0.00'),
  balanceType: z.enum(['cr', 'dr']).default('cr'),
  status: z.enum(['active', 'inactive']).default('active'),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const vehicleSchema = z.object({
  registrationNumber: z.string().trim().min(5, 'Registration number is required').max(24),
  vehicleType: z.string().trim().min(2, 'Vehicle type is required').max(100),
  ownerName: z.string().trim().min(2, 'Owner name is required').max(150),
  ownershipType: z.enum(['owned', 'attached', 'market_hired']).default('owned'),
  marketVendorId: z.coerce.number().int().positive().optional().nullable(),
  vehicleOwnerId: z.coerce.number().int().positive().optional().nullable(),
  chassisNumber: z.string().trim().max(40).optional().nullable(),
  engineNumber: z.string().trim().max(40).optional().nullable(),
  insuranceExpiry: z.string().trim().max(20).optional().nullable(),
  fitnessExpiry: z.string().trim().max(20).optional().nullable(),
  permitExpiry: z.string().trim().max(20).optional().nullable(),
  pucExpiry: z.string().trim().max(20).optional().nullable(),
  fastagId: z.string().trim().max(60).optional().nullable(),
  fastagBank: z.string().trim().max(60).optional().nullable(),
  fuelType: z.enum(['diesel', 'cng', 'electric']).default('diesel'),
  capacityMt: numericString.default('0.00'),
  loadedMileageKmpl: optionalDecimalString,
  emptyMileageKmpl: optionalDecimalString,
  tollCategory: z.string().trim().max(40).optional().nullable(),
  purchaseDate: z.string().trim().max(20).optional().nullable(),
  status: z
    .enum([
      'available',
      'at_kandla',
      'loaded',
      'in_transit',
      'at_destination',
      'returning',
      'under_maintenance',
      'inactive',
      'running',
      'idle',
      'maintenance',
    ])
    .default('available'),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const driverSchema = z.object({
  fullName: z.string().trim().min(2, 'Driver full name is required').max(140),
  fatherName: z.string().trim().min(2, "Father's name is mandatory for driver identification").max(140),
  mobile: z.string().trim().min(7, 'Valid mobile number is required').max(20),
  address: z.string().trim().max(500).optional().nullable(),
  licenceNumber: z.string().trim().min(4, 'Driving licence number is required').max(40),
  licenceExpiry: z.string().trim().max(20).optional().nullable(),
  joiningDate: z.string().trim().max(20).optional().nullable(),
  salaryType: z.enum(['per_trip', 'per_km', 'per_day', 'fixed_monthly', 'custom']).default('per_trip'),
  salaryRate: numericString.default('0.00'),
  openingBalance: numericString.default('0.00'),
  advanceBalance: numericString.default('0.00'),
  assignedVehicleId: z.coerce.number().int().positive().optional().nullable(),
  vehicleAssignedFrom: z.string().trim().max(20).optional().nullable(),
  vehicleAssignedTo: z.string().trim().max(20).optional().nullable(),
  documentNotes: z.string().trim().max(400).optional().nullable(),
  status: z.enum(['active', 'on_trip', 'on_leave', 'inactive']).default('active'),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const referenceSchema = z.object({
  masterType: z.enum([
    'product',
    'station',
    'terminal',
    'tank',
    'loading_location',
    'unloading_location',
    'pump',
    'bank',
    'account',
    'expense_category',
    'vehicle_type',
    'gst_rate',
  ]),
  name: z.string().trim().min(1, 'Name is required').max(140),
  code: z.string().trim().max(40).optional().nullable(),
  meta: z.record(z.string(), z.unknown()).optional().default({}),
  status: z.enum(['active', 'inactive']).default('active'),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const referenceUpdateSchema = referenceSchema.partial({ masterType: true });

const vehicleOwnerSchema = z.object({
  ownerName: z.string().trim().min(2, 'Owner name is required').max(160),
  companyName: z.string().trim().max(180).optional().nullable(),
  ownershipType: z.enum(['owned', 'group', 'attached', 'market']).default('attached'),
  pan: z.string().trim().max(15).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  tdsRate: numericString.default('1.00'),
  commissionRate: numericString.default('0.00'),
  mobile: z.string().trim().min(7, 'Valid mobile number is required').max(20),
  email: z.string().trim().email('Invalid email').optional().or(z.literal('')).nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  openingBalance: numericString.default('0.00'),
  balanceType: z.enum(['cr', 'dr']).default('cr'),
  status: z.enum(['active', 'inactive']).default('active'),
});

const vehicleOwnerDetailSchema = z.object({
  ownerId: z.coerce.number().int().positive('Select a valid vehicle owner'),
  accountHolderName: z.string().trim().min(2, 'Account holder name is required').max(160),
  bankName: z.string().trim().min(2, 'Bank name is required').max(140),
  branchName: z.string().trim().max(140).optional().nullable(),
  accountNumber: z.string().trim().min(4, 'Account number is required').max(40),
  ifscCode: z.string().trim().min(4, 'IFSC code is required').max(20),
  upiId: z.string().trim().max(100).optional().nullable(),
  aadhaarNumber: z.string().trim().max(20).optional().nullable(),
  panVerified: z.boolean().optional().default(false),
  tdsDeclarationSubmitted: z.boolean().optional().default(false),
  fleetCount: z.coerce.number().int().min(0).max(9999).default(1),
  preferredPaymentMode: z.enum(['neft_rtgs', 'imps', 'cheque', 'upi', 'cash']).default('neft_rtgs'),
  remarks: z.string().trim().max(500).optional().nullable(),
  status: z.enum(['active', 'inactive']).default('active'),
});

const vehicleDocumentSchema = z.object({
  vehicleId: z.coerce.number().int().positive('Select a valid vehicle'),
  documentType: z.enum([
    'rc_book',
    'insurance',
    'fitness',
    'national_permit',
    'state_permit',
    'puc',
    'road_tax',
    'calibration',
    'hazmat_permit',
    'explosive_licence',
    'other',
  ]),
  documentNumber: z.string().trim().min(2, 'Document number is required').max(80),
  issuingAuthority: z.string().trim().max(140).optional().nullable(),
  issueDate: z.string().trim().max(20).optional().nullable(),
  expiryDate: z.string().trim().max(20).optional().nullable(),
  renewalCost: numericString.default('0.00'),
  reminderDays: z.coerce.number().int().min(0).max(365).default(30),
  remarks: z.string().trim().max(500).optional().nullable(),
  status: z.enum(['valid', 'expiring_soon', 'expired', 'renewed']).default('valid'),
});

const freightRateSchema = z.object({
  customerId: z.coerce.number().int().positive('Select a valid customer'),
  productName: z.string().trim().min(1, 'Product is required').max(140),
  fromStation: z.string().trim().min(1, 'Loading station is required').max(120),
  toStation: z.string().trim().min(1, 'Destination station is required').max(120),
  rateBasis: z
    .enum([
      'loading_weight',
      'unloading_weight',
      'fixed_trip',
      'lower_of_loading_unloading',
      'per_mt',
      'per_trip',
      'per_km',
    ])
    .default('loading_weight'),
  rateAmount: numericString,
  driverSalaryRate: numericString.default('0.00'),
  detentionRatePerDay: numericString.default('0.00'),
  freeDetentionHours: z.coerce.number().int().min(0).max(720).default(24),
  agreedAdditionalCharges: numericString.default('0.00'),
  effectiveFrom: z.string().trim().max(20).optional().nullable(),
  effectiveTo: z.string().trim().max(20).optional().nullable(),
  remarks: z.string().trim().max(400).optional().nullable(),
  status: z.enum(['active', 'inactive']).default('active'),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

function handleRouteError(res: any, error: unknown, fallback: string) {
  if (error instanceof z.ZodError) {
    return res.status(400).json({ error: error.issues[0]?.message || 'Validation error' });
  }
  if (error instanceof ConflictError) {
    return res.status(409).json({ error: error.message });
  }
  console.error(`[Masters API] ${fallback}:`, error);
  return res.status(500).json({ error: fallback });
}

// ==================== GSTIN LOOKUP & VALIDATION ====================
mastersRouter.post('/gstin-lookup', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const raw = String(req.body?.gstin || '').trim().toUpperCase();
    if (!raw || raw.length !== 15) {
      return res.status(400).json({ error: 'Enter a valid 15-character Indian GSTIN (e.g., 24AAACG1234A1Z5).' });
    }
    if (!GSTIN_REGEX.test(raw)) {
      return res.status(400).json({ error: 'GSTIN format is invalid. Expected 2-digit state code + 10-char PAN + 3-char suffix.' });
    }
    const checksumValid = verifyGstinChecksum(raw);
    const stateCode = raw.slice(0, 2);
    const stateName = INDIAN_GST_STATE_CODES_MAP[stateCode] || null;
    if (!stateName) {
      return res.status(400).json({ error: `Unknown Indian GST state code "${stateCode}".` });
    }
    const pan = raw.slice(2, 12);
    const entityCode = pan[3];
    const entityType = PAN_ENTITY_TYPES[entityCode] || 'Registered Taxpayer';

    // Check if already exists in this company's customer master
    const [existingCustomer] = await db
      .select({ id: customers.id, customerName: customers.customerName, companyName: customers.companyName })
      .from(customers)
      .where(and(eq(customers.companyId, req.companyId!), eq(customers.gstin, raw)))
      .limit(1);

    const apiUrl = (process.env.GSTIN_LOOKUP_API_URL || '').trim();
    const apiKey = (process.env.GSTIN_LOOKUP_API_KEY || '').trim();

    if (apiUrl && apiKey && isSafeExternalHttpsUrl(apiUrl)) {
      try {
        const endpoint = apiUrl.includes('{gstin}')
          ? apiUrl.replace('{gstin}', encodeURIComponent(raw))
          : `${apiUrl.replace(/\/+$/, '')}/${encodeURIComponent(raw)}`;
        const upstream = await fetch(endpoint, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'x-api-key': apiKey,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (upstream.ok) {
          const payload: any = await upstream.json();
          const dataObj = payload?.data || payload?.taxpayer || payload || {};
          const legalName = dataObj.lgnm || dataObj.legalName || dataObj.legal_name || null;
          const tradeName = dataObj.tradeNam || dataObj.tradeName || dataObj.trade_name || null;
          const gstStatus = dataObj.sts || dataObj.status || 'Active';
          const pradr = dataObj?.pradr?.adr || dataObj.address || dataObj.principalAddress || null;
          return res.json({
            mode: 'live_api',
            providerConfigured: true,
            gstin: raw,
            checksumValid,
            stateCode,
            stateName,
            pan,
            entityType,
            legalName,
            tradeName,
            address: pradr,
            gstStatus,
            duplicateCustomer: existingCustomer || null,
            message: 'Live GSTIN taxpayer details fetched from configured GST verification provider.',
          });
        }
      } catch (err) {
        console.warn('[Masters API] Live GSTIN lookup provider failed, falling back to structural validation:', err);
      }
    }

    res.json({
      mode: 'structured_verify',
      providerConfigured: Boolean(apiUrl && apiKey),
      gstin: raw,
      checksumValid,
      stateCode,
      stateName,
      pan,
      entityType,
      legalName: null,
      tradeName: null,
      address: null,
      gstStatus: checksumValid ? 'Format Verified' : 'Checksum Mismatch',
      duplicateCustomer: existingCustomer || null,
      message: checksumValid
        ? 'GSTIN format & CBIC checksum verified. State & PAN extracted — review and complete legal/trade name below. (Configure GSTIN_LOOKUP_API_URL & GSTIN_LOOKUP_API_KEY in server env for live taxpayer auto-fetch.)'
        : 'GSTIN format matches pattern, but the 15th check digit did not match the CBIC checksum. Please verify the GSTIN before saving.',
    });
  } catch (error) {
    handleRouteError(res, error, 'Failed to verify GSTIN');
  }
});

// ==================== CUSTOMERS ====================
mastersRouter.get('/customers', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(customers)
      .where(eq(customers.companyId, req.companyId!))
      .orderBy(desc(customers.id));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch customers');
  }
});

mastersRouter.post('/customers', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = customerSchema.parse(req.body);
    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'customer_master',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    await checkCustomerDuplicate(req.companyId!, data);
    const cleanGstin = data.gstin ? normalizeCode(data.gstin) : null;
    const derivedStateCode =
      data.gstStateCode?.trim() ||
      (cleanGstin && /^\d{2}/.test(cleanGstin) ? cleanGstin.slice(0, 2) : null);
    const derivedState =
      data.state?.trim() ||
      (derivedStateCode ? INDIAN_GST_STATE_CODES_MAP[derivedStateCode] || null : null);
    const derivedPan =
      data.pan ? normalizeCode(data.pan) : cleanGstin && cleanGstin.length >= 12 ? cleanGstin.slice(2, 12) : null;

    const [created] = await db
      .insert(customers)
      .values({
        ...data,
        customFields: cfCheck.customFields,
        gstin: cleanGstin,
        gstStateCode: derivedStateCode,
        state: derivedState,
        gstStatus: data.gstStatus || (cleanGstin && verifyGstinChecksum(cleanGstin) ? 'Verified' : null),
        gstVerifiedAt: cleanGstin && verifyGstinChecksum(cleanGstin) ? new Date() : null,
        pan: derivedPan,
        email: data.email || null,
        companyId: req.companyId!,
        createdBy: req.dbUser!.id,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'customer',
      entityId: created.id,
      summary: `Added ${created.partyCategory === 'transport_company' ? 'transport partner' : 'customer'} "${created.customerName}" (${created.gstin || created.mobile}, GST: ${created.gstApplicability})`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create customer');
  }
});

mastersRouter.put('/customers/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer ID' });
    const data = customerSchema.parse(req.body);
    const [existing] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, id), eq(customers.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Customer not found' });

    await checkCustomerDuplicate(req.companyId!, data, id);
    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'customer_master',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const cleanGstin = data.gstin ? normalizeCode(data.gstin) : null;
    const derivedStateCode =
      data.gstStateCode?.trim() ||
      (cleanGstin && /^\d{2}/.test(cleanGstin) ? cleanGstin.slice(0, 2) : null);
    const derivedState =
      data.state?.trim() ||
      (derivedStateCode ? INDIAN_GST_STATE_CODES_MAP[derivedStateCode] || null : null);
    const derivedPan =
      data.pan ? normalizeCode(data.pan) : cleanGstin && cleanGstin.length >= 12 ? cleanGstin.slice(2, 12) : null;

    const [updated] = await db
      .update(customers)
      .set({
        ...data,
        gstin: cleanGstin,
        gstStateCode: derivedStateCode,
        state: derivedState,
        gstStatus: data.gstStatus || (cleanGstin && verifyGstinChecksum(cleanGstin) ? 'Verified' : existing.gstStatus),
        gstVerifiedAt: cleanGstin && verifyGstinChecksum(cleanGstin) ? existing.gstVerifiedAt || new Date() : existing.gstVerifiedAt,
        pan: derivedPan,
        email: data.email || null,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
        updatedAt: new Date(),
      })
      .where(and(eq(customers.id, id), eq(customers.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Customer not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'customer',
      entityId: updated.id,
      summary: `Updated customer "${updated.customerName}" (${updated.partyCategory}, GST: ${updated.gstApplicability})`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update customer');
  }
});

mastersRouter.delete('/customers/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer ID' });
    await assertNoCustomModuleDependents(req.companyId!, 'customers', id);
    const [deleted] = await db
      .delete(customers)
      .where(and(eq(customers.id, id), eq(customers.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Customer not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'customer',
      entityId: id,
      summary: `Deleted customer "${deleted.customerName}"`,
    });
    res.json({ deletedId: id });
  } catch (error: any) {
    if (error?.code === '23503' || error?.cause?.code === '23503') {
      return res.status(409).json({
        error: 'Cannot delete this customer because linked LRs or freight transactions exist. Set status to Inactive instead.',
      });
    }
    handleRouteError(res, error, 'Failed to delete customer');
  }
});

// ==================== CONSIGNORS & CONSIGNEES ====================
mastersRouter.get('/parties', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(consignorsConsignees)
      .where(eq(consignorsConsignees.companyId, req.companyId!))
      .orderBy(desc(consignorsConsignees.id));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch consignors/consignees');
  }
});

mastersRouter.post('/parties', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = partySchema.parse(req.body);
    const cleanGstin = data.gstin ? normalizeCode(data.gstin) : null;
    const dupConds = [ilike(consignorsConsignees.name, data.name)];
    if (cleanGstin) dupConds.push(eq(consignorsConsignees.gstin, cleanGstin));
    const dup = await db
      .select()
      .from(consignorsConsignees)
      .where(and(eq(consignorsConsignees.companyId, req.companyId!), or(...dupConds)))
      .limit(1);
    if (dup.length > 0) {
      return res.status(409).json({
        error: `Duplicate Consignor/Consignee: "${dup[0].name}" already exists with this name or GSTIN.`,
      });
    }

    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'consignor_consignee',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    const [created] = await db
      .insert(consignorsConsignees)
      .values({
        ...data,
        customFields: cfCheck.customFields,
        gstin: cleanGstin,
        linkedCustomerId: data.linkedCustomerId || null,
        companyId: req.companyId!,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'consignor_consignee',
      entityId: created.id,
      summary: `Added ${created.partyType} "${created.name}"`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create consignor/consignee');
  }
});

mastersRouter.put('/parties/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = partySchema.parse(req.body);
    const [existing] = await db
      .select()
      .from(consignorsConsignees)
      .where(and(eq(consignorsConsignees.id, id), eq(consignorsConsignees.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Party not found' });

    const cleanGstin = data.gstin ? normalizeCode(data.gstin) : null;
    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'consignor_consignee',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const [updated] = await db
      .update(consignorsConsignees)
      .set({
        ...data,
        gstin: cleanGstin,
        linkedCustomerId: data.linkedCustomerId || null,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
      })
      .where(and(eq(consignorsConsignees.id, id), eq(consignorsConsignees.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Party not found' });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update consignor/consignee');
  }
});

mastersRouter.delete('/parties/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    await assertNoCustomModuleDependents(req.companyId!, 'consignors_consignees', id);
    const [deleted] = await db
      .delete(consignorsConsignees)
      .where(and(eq(consignorsConsignees.id, id), eq(consignorsConsignees.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Party not found' });
    res.json({ deletedId: id });
  } catch (error: any) {
    if (error?.code === '23503' || error?.cause?.code === '23503') {
      return res.status(409).json({ error: 'Cannot delete party linked to existing LR entries.' });
    }
    handleRouteError(res, error, 'Failed to delete consignor/consignee');
  }
});

// ==================== SUPPLIERS ====================
mastersRouter.get('/suppliers', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.companyId, req.companyId!))
      .orderBy(desc(suppliers.id));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch suppliers');
  }
});

mastersRouter.post('/suppliers', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = supplierSchema.parse(req.body);
    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'supplier_master',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    await checkSupplierDuplicate(req.companyId!, data);
    const [created] = await db
      .insert(suppliers)
      .values({
        ...data,
        customFields: cfCheck.customFields,
        gstin: data.gstin ? normalizeCode(data.gstin) : null,
        email: data.email || null,
        companyId: req.companyId!,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'supplier',
      entityId: created.id,
      summary: `Added supplier "${created.supplierName}" (${created.supplierType})`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create supplier');
  }
});

mastersRouter.put('/suppliers/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = supplierSchema.parse(req.body);
    const [existing] = await db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Supplier not found' });

    await checkSupplierDuplicate(req.companyId!, data, id);
    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'supplier_master',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const [updated] = await db
      .update(suppliers)
      .set({
        ...data,
        gstin: data.gstin ? normalizeCode(data.gstin) : null,
        email: data.email || null,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
      })
      .where(and(eq(suppliers.id, id), eq(suppliers.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Supplier not found' });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update supplier');
  }
});

mastersRouter.delete('/suppliers/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    await assertNoCustomModuleDependents(req.companyId!, 'suppliers', id);
    const [deleted] = await db
      .delete(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Supplier not found' });
    res.json({ deletedId: id });
  } catch (error: any) {
    if (error?.code === '23503' || error?.cause?.code === '23503') {
      return res.status(409).json({ error: 'Cannot delete supplier linked to existing diesel or expense records.' });
    }
    handleRouteError(res, error, 'Failed to delete supplier');
  }
});

// ==================== VEHICLES ====================
mastersRouter.get('/vehicles', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(vehicles)
      .where(eq(vehicles.companyId, req.companyId!))
      .orderBy(asc(vehicles.registrationNumber));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch vehicles');
  }
});

mastersRouter.post('/vehicles', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = vehicleSchema.parse(req.body);
    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'vehicle_master',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    if (data.marketVendorId) {
      const [sup] = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, data.marketVendorId), eq(suppliers.companyId, req.companyId!)))
        .limit(1);
      if (!sup) return res.status(403).json({ error: 'Selected market transport vendor does not belong to this company.' });
    }
    if (data.vehicleOwnerId) {
      const [own] = await db
        .select({ id: vehicleOwners.id })
        .from(vehicleOwners)
        .where(and(eq(vehicleOwners.id, data.vehicleOwnerId), eq(vehicleOwners.companyId, req.companyId!)))
        .limit(1);
      if (!own) return res.status(403).json({ error: 'Selected vehicle owner does not belong to this company.' });
    }

    const cleanReg = normalizeCode(data.registrationNumber);
    await checkVehicleDuplicate(req.companyId!, cleanReg);
    const normalizedStatus = normalizeVehicleStatus(data.status);
    const [created] = await db
      .insert(vehicles)
      .values({
        ...data,
        status: normalizedStatus,
        marketVendorId: data.marketVendorId ?? null,
        vehicleOwnerId: data.vehicleOwnerId ?? null,
        customFields: cfCheck.customFields,
        registrationNumber: cleanReg,
        chassisNumber: data.chassisNumber ? normalizeCode(data.chassisNumber) : null,
        engineNumber: data.engineNumber ? normalizeCode(data.engineNumber) : null,
        companyId: req.companyId!,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'vehicle',
      entityId: created.id,
      summary: `Registered vehicle "${created.registrationNumber}" (${created.vehicleType}, ${created.ownershipType}, status: ${created.status})`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create vehicle');
  }
});

mastersRouter.put('/vehicles/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = vehicleSchema.parse(req.body);
    const [existing] = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.id, id), eq(vehicles.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Vehicle not found' });

    if (data.marketVendorId) {
      const [sup] = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, data.marketVendorId), eq(suppliers.companyId, req.companyId!)))
        .limit(1);
      if (!sup) return res.status(403).json({ error: 'Selected market transport vendor does not belong to this company.' });
    }
    if (data.vehicleOwnerId) {
      const [own] = await db
        .select({ id: vehicleOwners.id })
        .from(vehicleOwners)
        .where(and(eq(vehicleOwners.id, data.vehicleOwnerId), eq(vehicleOwners.companyId, req.companyId!)))
        .limit(1);
      if (!own) return res.status(403).json({ error: 'Selected vehicle owner does not belong to this company.' });
    }

    const cleanReg = normalizeCode(data.registrationNumber);
    await checkVehicleDuplicate(req.companyId!, cleanReg, id);
    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'vehicle_master',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const normalizedStatus = normalizeVehicleStatus(data.status);
    const [updated] = await db
      .update(vehicles)
      .set({
        ...data,
        status: normalizedStatus,
        marketVendorId: data.marketVendorId ?? null,
        vehicleOwnerId: data.vehicleOwnerId ?? null,
        registrationNumber: cleanReg,
        chassisNumber: data.chassisNumber ? normalizeCode(data.chassisNumber) : null,
        engineNumber: data.engineNumber ? normalizeCode(data.engineNumber) : null,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
        updatedAt: new Date(),
      })
      .where(and(eq(vehicles.id, id), eq(vehicles.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Vehicle not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'vehicle',
      entityId: updated.id,
      summary: `Updated vehicle "${updated.registrationNumber}" (status: ${updated.status})`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update vehicle');
  }
});

mastersRouter.patch('/vehicles/:id/status', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid vehicle ID' });
    const parsed = z
      .object({
        status: z.enum([
          'available',
          'at_kandla',
          'loaded',
          'in_transit',
          'at_destination',
          'returning',
          'under_maintenance',
          'inactive',
          'running',
          'idle',
          'maintenance',
        ]),
        remarks: z.string().trim().max(300).optional().nullable(),
      })
      .parse(req.body);
    const nextStatus = normalizeVehicleStatus(parsed.status);

    const [updated] = await db
      .update(vehicles)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(and(eq(vehicles.id, id), eq(vehicles.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Vehicle not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'vehicle_status',
      entityId: updated.id,
      summary: `Changed status of ${updated.registrationNumber} -> ${nextStatus}${parsed.remarks ? ` (${parsed.remarks})` : ''}`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update vehicle status');
  }
});

// ==================== VEHICLE-DRIVER MASTER EXCEL EXPORT (.XLSX) ====================
mastersRouter.get('/vehicles-drivers/export-xlsx', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const [vehRows, drvRows, assignRows, supRows, ownerRows] = await Promise.all([
      db.select().from(vehicles).where(eq(vehicles.companyId, cid)).orderBy(asc(vehicles.registrationNumber)),
      db.select().from(drivers).where(eq(drivers.companyId, cid)).orderBy(asc(drivers.fullName)),
      db
        .select()
        .from(driverVehicleAssignments)
        .where(eq(driverVehicleAssignments.companyId, cid))
        .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id)),
      db.select({ id: suppliers.id, supplierName: suppliers.supplierName }).from(suppliers).where(eq(suppliers.companyId, cid)),
      db.select({ id: vehicleOwners.id, ownerName: vehicleOwners.ownerName }).from(vehicleOwners).where(eq(vehicleOwners.companyId, cid)),
    ]);

    const supMap = new Map(supRows.map((s) => [s.id, s.supplierName]));
    const ownerMap = new Map(ownerRows.map((o) => [o.id, o.ownerName]));
    const drvById = new Map(drvRows.map((d) => [d.id, d]));
    const vehById = new Map(vehRows.map((v) => [v.id, v]));

    // Active assignment per vehicle
    const activeAssignByVehicle = new Map<number, typeof assignRows[number]>();
    for (const a of assignRows) {
      if (!a.unassignedDate && !activeAssignByVehicle.has(a.vehicleId)) {
        activeAssignByVehicle.set(a.vehicleId, a);
      }
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'VahanLedger Transport ERP';
    wb.created = new Date();

    const ws1 = wb.addWorksheet('Vehicle-Driver Master');
    ws1.columns = [
      { header: 'Vehicle No.', key: 'reg', width: 18 },
      { header: 'Ownership', key: 'ownership', width: 16 },
      { header: 'Owner / Market Vendor', key: 'owner', width: 26 },
      { header: 'Vehicle Type', key: 'type', width: 20 },
      { header: 'Capacity (MT)', key: 'capacity', width: 14 },
      { header: 'Lifecycle Status', key: 'status', width: 18 },
      { header: 'Assigned Driver', key: 'driverName', width: 24 },
      { header: "Father's Name (S/o)", key: 'fatherName', width: 22 },
      { header: 'Driver Mobile', key: 'driverMobile', width: 16 },
      { header: 'Licence No.', key: 'licenceNo', width: 20 },
      { header: 'Assignment Date', key: 'assignedDate', width: 16 },
      { header: 'Insurance Expiry', key: 'insExp', width: 16 },
      { header: 'Fitness Expiry', key: 'fitExp', width: 16 },
      { header: 'Permit Expiry', key: 'permExp', width: 16 },
      { header: 'PUC Expiry', key: 'pucExp', width: 16 },
    ];

    ws1.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws1.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    ws1.views = [{ state: 'frozen', ySplit: 1 }];

    for (const v of vehRows) {
      const activeAssign = activeAssignByVehicle.get(v.id);
      const assignedDrv =
        (activeAssign ? drvById.get(activeAssign.driverId) : null) ||
        drvRows.find((d) => d.assignedVehicleId === v.id) ||
        null;
      const vendorOrOwner =
        (v.marketVendorId ? supMap.get(v.marketVendorId) : null) ||
        (v.vehicleOwnerId ? ownerMap.get(v.vehicleOwnerId) : null) ||
        v.ownerName;

      ws1.addRow({
        reg: neutralizeXlsxCell(v.registrationNumber),
        ownership:
          v.ownershipType === 'owned'
            ? 'Own Fleet'
            : v.ownershipType === 'market_hired'
            ? 'Market / Hired'
            : 'Attached',
        owner: neutralizeXlsxCell(vendorOrOwner),
        type: neutralizeXlsxCell(v.vehicleType),
        capacity: Number(v.capacityMt || 0),
        status: normalizeVehicleStatus(v.status),
        driverName: neutralizeXlsxCell(assignedDrv?.fullName || 'Unassigned'),
        fatherName: neutralizeXlsxCell(assignedDrv?.fatherName || ''),
        driverMobile: neutralizeXlsxCell(assignedDrv?.mobile || ''),
        licenceNo: neutralizeXlsxCell(assignedDrv?.licenceNumber || ''),
        assignedDate: neutralizeXlsxCell(
          activeAssign?.assignedDate || assignedDrv?.vehicleAssignedFrom || ''
        ),
        insExp: neutralizeXlsxCell(v.insuranceExpiry || ''),
        fitExp: neutralizeXlsxCell(v.fitnessExpiry || ''),
        permExp: neutralizeXlsxCell(v.permitExpiry || ''),
        pucExp: neutralizeXlsxCell(v.pucExpiry || ''),
      });
    }

    const ws2 = wb.addWorksheet('Assignment History');
    ws2.columns = [
      { header: 'Vehicle No.', key: 'reg', width: 18 },
      { header: 'Driver Name', key: 'driverName', width: 24 },
      { header: "Father's Name (S/o)", key: 'fatherName', width: 22 },
      { header: 'Driver Mobile', key: 'mobile', width: 16 },
      { header: 'Assignment Date', key: 'assignedDate', width: 16 },
      { header: 'Unassigned Date', key: 'unassignedDate', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Remarks', key: 'remarks', width: 32 },
    ];
    ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws2.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    ws2.views = [{ state: 'frozen', ySplit: 1 }];

    for (const a of assignRows) {
      const veh = vehById.get(a.vehicleId);
      const drv = drvById.get(a.driverId);
      ws2.addRow({
        reg: neutralizeXlsxCell(veh?.registrationNumber || `#${a.vehicleId}`),
        driverName: neutralizeXlsxCell(drv?.fullName || `#${a.driverId}`),
        fatherName: neutralizeXlsxCell(drv?.fatherName || ''),
        mobile: neutralizeXlsxCell(drv?.mobile || ''),
        assignedDate: neutralizeXlsxCell(a.assignedDate),
        unassignedDate: neutralizeXlsxCell(a.unassignedDate || ''),
        status: a.unassignedDate ? 'Closed' : 'Active',
        remarks: neutralizeXlsxCell(a.remarks || ''),
      });
    }

    const buffer = await wb.xlsx.writeBuffer();
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="VahanLedger-Vehicle-Driver-Master-${today}.xlsx"`
    );
    res.send(Buffer.from(buffer));
  } catch (error) {
    handleRouteError(res, error, 'Failed to export Vehicle-Driver Excel workbook');
  }
});

mastersRouter.delete('/vehicles/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    await assertNoCustomModuleDependents(req.companyId!, 'vehicles', id);
    const [deleted] = await db
      .delete(vehicles)
      .where(and(eq(vehicles.id, id), eq(vehicles.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Vehicle not found' });
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'vehicle',
      entityId: id,
      summary: `Deleted vehicle "${deleted.registrationNumber}"`,
    });
    res.json({ deletedId: id });
  } catch (error: any) {
    if (error?.code === '23503' || error?.cause?.code === '23503') {
      return res.status(409).json({
        error: 'Cannot delete this vehicle because historical LRs, diesel entries, or expenses reference it. Mark it Inactive instead.',
      });
    }
    handleRouteError(res, error, 'Failed to delete vehicle');
  }
});

// ==================== DRIVERS (WITH MANDATORY FATHER'S NAME) ====================
mastersRouter.get('/drivers', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(drivers)
      .where(eq(drivers.companyId, req.companyId!))
      .orderBy(asc(drivers.fullName));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch drivers');
  }
});

mastersRouter.post('/drivers', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = driverSchema.parse(req.body);
    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'driver_master',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    await checkDriverDuplicate(req.companyId!, data);
    const [created] = await db
      .insert(drivers)
      .values({
        ...data,
        customFields: cfCheck.customFields,
        licenceNumber: normalizeCode(data.licenceNumber),
        assignedVehicleId: data.assignedVehicleId || null,
        companyId: req.companyId!,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'driver',
      entityId: created.id,
      summary: `Added driver "${created.fullName} S/o ${created.fatherName}" (DL: ${created.licenceNumber})`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create driver');
  }
});

mastersRouter.put('/drivers/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = driverSchema.parse(req.body);
    await checkDriverDuplicate(req.companyId!, data, id);

    const [existing] = await db
      .select()
      .from(drivers)
      .where(and(eq(drivers.id, id), eq(drivers.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Driver not found' });

    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'driver_master',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const [updated] = await db
      .update(drivers)
      .set({
        fullName: data.fullName,
        fatherName: data.fatherName,
        mobile: data.mobile,
        address: data.address,
        licenceNumber: normalizeCode(data.licenceNumber),
        licenceExpiry: data.licenceExpiry,
        joiningDate: data.joiningDate,
        salaryType: data.salaryType,
        salaryRate: data.salaryRate,
        openingBalance: data.openingBalance,
        advanceBalance: data.advanceBalance,
        documentNotes: data.documentNotes,
        status: data.status,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
      })
      .where(and(eq(drivers.id, id), eq(drivers.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'driver',
      entityId: updated.id,
      summary: `Updated driver "${updated.fullName} S/o ${updated.fatherName}"`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update driver');
  }
});

// ==================== DRIVER VEHICLE ASSIGNMENTS (LIST PAGE WITH DATES) ====================
mastersRouter.get('/driver-assignments', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(driverVehicleAssignments)
      .where(eq(driverVehicleAssignments.companyId, req.companyId!))
      .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch driver vehicle assignments');
  }
});

const assignVehicleSchema = z.object({
  vehicleId: z.coerce.number().int().positive('Select a vehicle to assign'),
  assignedDate: z.string().trim().min(8, 'Assign date is required').max(20),
  remarks: z.string().trim().max(300).optional().nullable(),
});

const unassignVehicleSchema = z.object({
  unassignedDate: z.string().trim().min(8, 'Unassign date is required').max(20),
  remarks: z.string().trim().max(300).optional().nullable(),
});

mastersRouter.post('/drivers/:id/assign-vehicle', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const driverId = Number(req.params.id);
    if (!Number.isInteger(driverId)) return res.status(400).json({ error: 'Invalid driver ID' });
    const data = assignVehicleSchema.parse(req.body);

    const [driver] = await db
      .select()
      .from(drivers)
      .where(and(eq(drivers.id, driverId), eq(drivers.companyId, req.companyId!)))
      .limit(1);
    if (!driver) return res.status(404).json({ error: 'Driver not found' });

    const [vehicle] = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)))
      .limit(1);
    if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

    const activeForDriver = await db
      .select()
      .from(driverVehicleAssignments)
      .where(
        and(
          eq(driverVehicleAssignments.companyId, req.companyId!),
          eq(driverVehicleAssignments.driverId, driverId),
          isNull(driverVehicleAssignments.unassignedDate)
        )
      )
      .limit(1);
    if (activeForDriver.length > 0 || driver.assignedVehicleId) {
      return res.status(409).json({
        error: 'Driver already has an assigned vehicle. Please unassign the current vehicle with a date first.',
      });
    }

    const activeForVehicle = await db
      .select()
      .from(driverVehicleAssignments)
      .where(
        and(
          eq(driverVehicleAssignments.companyId, req.companyId!),
          eq(driverVehicleAssignments.vehicleId, data.vehicleId),
          isNull(driverVehicleAssignments.unassignedDate)
        )
      )
      .limit(1);
    if (activeForVehicle.length > 0) {
      const [otherDriver] = await db
        .select()
        .from(drivers)
        .where(eq(drivers.id, activeForVehicle[0].driverId))
        .limit(1);
      return res.status(409).json({
        error: `Vehicle ${vehicle.registrationNumber} is currently assigned to ${
          otherDriver ? `${otherDriver.fullName} S/o ${otherDriver.fatherName}` : 'another driver'
        } since ${activeForVehicle[0].assignedDate}. Unassign them first.`,
      });
    }

    const existingVehicleAssignments = await db
      .select()
      .from(driverVehicleAssignments)
      .where(
        and(
          eq(driverVehicleAssignments.companyId, req.companyId!),
          eq(driverVehicleAssignments.vehicleId, data.vehicleId)
        )
      );
    const overlappingClosed = existingVehicleAssignments.find(
      (a) =>
        a.unassignedDate &&
        data.assignedDate > a.assignedDate &&
        data.assignedDate < a.unassignedDate
    );
    if (overlappingClosed) {
      return res.status(409).json({
        error: `Assign date ${data.assignedDate} overlaps with an existing assignment (${overlappingClosed.assignedDate} to ${overlappingClosed.unassignedDate}) for vehicle ${vehicle.registrationNumber}.`,
      });
    }

    const [assignment] = await db
      .insert(driverVehicleAssignments)
      .values({
        companyId: req.companyId!,
        driverId,
        vehicleId: data.vehicleId,
        assignedDate: data.assignedDate,
        unassignedDate: null,
        remarks: data.remarks || null,
      })
      .returning();

    const [updatedDriver] = await db
      .update(drivers)
      .set({
        assignedVehicleId: data.vehicleId,
        vehicleAssignedFrom: data.assignedDate,
        vehicleAssignedTo: null,
      })
      .where(and(eq(drivers.id, driverId), eq(drivers.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'ASSIGN_VEHICLE',
      entityType: 'driver',
      entityId: driverId,
      summary: `Assigned vehicle ${vehicle.registrationNumber} to driver "${driver.fullName} S/o ${driver.fatherName}" from ${data.assignedDate}`,
    });

    res.status(201).json({ driver: updatedDriver, assignment });
  } catch (error) {
    handleRouteError(res, error, 'Failed to assign vehicle to driver');
  }
});

mastersRouter.post('/drivers/:id/unassign-vehicle', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const driverId = Number(req.params.id);
    if (!Number.isInteger(driverId)) return res.status(400).json({ error: 'Invalid driver ID' });
    const data = unassignVehicleSchema.parse(req.body);

    const [driver] = await db
      .select()
      .from(drivers)
      .where(and(eq(drivers.id, driverId), eq(drivers.companyId, req.companyId!)))
      .limit(1);
    if (!driver) return res.status(404).json({ error: 'Driver not found' });

    const [active] = await db
      .select()
      .from(driverVehicleAssignments)
      .where(
        and(
          eq(driverVehicleAssignments.companyId, req.companyId!),
          eq(driverVehicleAssignments.driverId, driverId),
          isNull(driverVehicleAssignments.unassignedDate)
        )
      )
      .orderBy(desc(driverVehicleAssignments.id))
      .limit(1);

    let updatedAssignment: typeof driverVehicleAssignments.$inferSelect | undefined;
    if (active) {
      if (data.unassignedDate < active.assignedDate) {
        return res.status(400).json({
          error: `Unassign date (${data.unassignedDate}) cannot be earlier than assign date (${active.assignedDate}).`,
        });
      }
      [updatedAssignment] = await db
        .update(driverVehicleAssignments)
        .set({
          unassignedDate: data.unassignedDate,
          remarks: data.remarks || active.remarks,
        })
        .where(eq(driverVehicleAssignments.id, active.id))
        .returning();
    } else if (driver.assignedVehicleId) {
      const fromDate = driver.vehicleAssignedFrom || driver.joiningDate || data.unassignedDate;
      if (data.unassignedDate < fromDate) {
        return res.status(400).json({
          error: `Unassign date (${data.unassignedDate}) cannot be earlier than assign date (${fromDate}).`,
        });
      }
      [updatedAssignment] = await db
        .insert(driverVehicleAssignments)
        .values({
          companyId: req.companyId!,
          driverId,
          vehicleId: driver.assignedVehicleId,
          assignedDate: fromDate,
          unassignedDate: data.unassignedDate,
          remarks: data.remarks || null,
        })
        .returning();
    } else {
      return res.status(400).json({ error: 'Driver currently has no vehicle assigned.' });
    }

    const [updatedDriver] = await db
      .update(drivers)
      .set({
        assignedVehicleId: null,
        vehicleAssignedTo: data.unassignedDate,
      })
      .where(and(eq(drivers.id, driverId), eq(drivers.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UNASSIGN_VEHICLE',
      entityType: 'driver',
      entityId: driverId,
      summary: `Unassigned vehicle from driver "${driver.fullName} S/o ${driver.fatherName}" on ${data.unassignedDate}`,
    });

    res.json({ driver: updatedDriver, assignment: updatedAssignment });
  } catch (error) {
    handleRouteError(res, error, 'Failed to unassign vehicle from driver');
  }
});

mastersRouter.delete('/drivers/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    await assertNoCustomModuleDependents(req.companyId!, 'drivers', id);
    const [deleted] = await db
      .delete(drivers)
      .where(and(eq(drivers.id, id), eq(drivers.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Driver not found' });
    res.json({ deletedId: id });
  } catch (error: any) {
    if (error?.code === '23503' || error?.cause?.code === '23503') {
      return res.status(409).json({ error: 'Cannot delete driver with existing LR or diesel records. Set status to Inactive instead.' });
    }
    handleRouteError(res, error, 'Failed to delete driver');
  }
});

// ==================== OTHER REFERENCE MASTERS ====================
mastersRouter.get('/references', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const masterType = typeof req.query.type === 'string' ? req.query.type : null;
    const cond = masterType
      ? and(eq(referenceMasters.companyId, req.companyId!), eq(referenceMasters.masterType, masterType))
      : eq(referenceMasters.companyId, req.companyId!);

    const rows = await db
      .select()
      .from(referenceMasters)
      .where(cond)
      .orderBy(asc(referenceMasters.masterType), asc(referenceMasters.name));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch reference masters');
  }
});

mastersRouter.post('/references', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = referenceSchema.parse(req.body);
    const dup = await db
      .select()
      .from(referenceMasters)
      .where(
        and(
          eq(referenceMasters.companyId, req.companyId!),
          eq(referenceMasters.masterType, data.masterType),
          ilike(referenceMasters.name, data.name)
        )
      )
      .limit(1);
    if (dup.length > 0) {
      return res.status(409).json({
        error: `Duplicate entry: "${data.name}" already exists under ${data.masterType.replace('_', ' ')}.`,
      });
    }

    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'reference_masters',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    const [created] = await db
      .insert(referenceMasters)
      .values({ ...data, customFields: cfCheck.customFields, companyId: req.companyId! })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: `master_${data.masterType}`,
      entityId: created.id,
      summary: `Added ${data.masterType.replace('_', ' ')} "${created.name}"`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create reference master');
  }
});

mastersRouter.put('/references/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [existing] = await db
      .select()
      .from(referenceMasters)
      .where(and(eq(referenceMasters.id, id), eq(referenceMasters.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Record not found' });

    const data = referenceUpdateSchema.parse(req.body);
    const effectiveType = data.masterType || existing.masterType;
    const dup = await db
      .select()
      .from(referenceMasters)
      .where(
        and(
          eq(referenceMasters.companyId, req.companyId!),
          eq(referenceMasters.masterType, effectiveType),
          ilike(referenceMasters.name, data.name),
          ne(referenceMasters.id, id)
        )
      )
      .limit(1);
    if (dup.length > 0) {
      return res.status(409).json({ error: `Duplicate entry: "${data.name}" already exists.` });
    }
    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'reference_masters',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data, masterType: effectiveType },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const [updated] = await db
      .update(referenceMasters)
      .set({
        masterType: effectiveType,
        name: data.name,
        code: data.code !== undefined ? data.code : existing.code,
        meta: data.meta !== undefined ? data.meta : existing.meta,
        status: data.status || existing.status,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
      })
      .where(and(eq(referenceMasters.id, id), eq(referenceMasters.companyId, req.companyId!)))
      .returning();
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update reference master');
  }
});

mastersRouter.delete('/references/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(referenceMasters)
      .where(and(eq(referenceMasters.id, id), eq(referenceMasters.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Record not found' });
    res.json({ deletedId: id });
  } catch (error) {
    handleRouteError(res, error, 'Failed to delete reference master');
  }
});

// ==================== CUSTOMER FREIGHT & SALARY RATES ====================
mastersRouter.get('/freight-rates', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(freightRates)
      .where(eq(freightRates.companyId, req.companyId!))
      .orderBy(desc(freightRates.id));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch freight rates');
  }
});

mastersRouter.post('/freight-rates', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = freightRateSchema.parse(req.body);
    const [cust] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, data.customerId), eq(customers.companyId, req.companyId!)))
      .limit(1);
    if (!cust) return res.status(403).json({ error: 'Selected customer does not belong to this company.' });

    const existingRates = await db
      .select()
      .from(freightRates)
      .where(and(eq(freightRates.companyId, req.companyId!), eq(freightRates.customerId, data.customerId)));
    const dup = existingRates.find(
      (r) =>
        r.productName.trim().toLowerCase() === data.productName.trim().toLowerCase() &&
        r.fromStation.trim().toLowerCase() === data.fromStation.trim().toLowerCase() &&
        r.toStation.trim().toLowerCase() === data.toStation.trim().toLowerCase() &&
        (r.effectiveFrom || '') === (data.effectiveFrom || '')
    );
    if (dup) {
      return res.status(409).json({
        error: `Duplicate Freight Rate already exists for ${data.fromStation} -> ${data.toStation} (${data.productName}) with the same Effective From date.`,
      });
    }

    const cfCheck = await validateBuiltinCustomFields({
      companyId: req.companyId!,
      moduleKey: 'freight_rates',
      mode: 'entry',
      rawCustomFields: data.customFields,
      standardValues: { ...data },
    });
    if (!cfCheck.valid) return res.status(cfCheck.statusCode).json({ error: cfCheck.error });

    const [created] = await db
      .insert(freightRates)
      .values({
        ...data,
        effectiveFrom: data.effectiveFrom || null,
        effectiveTo: data.effectiveTo || null,
        remarks: data.remarks || null,
        customFields: cfCheck.customFields,
        companyId: req.companyId!,
      })
      .returning();
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'freight_rate',
      entityId: created.id,
      summary: `Set freight rate ${created.fromStation} -> ${created.toStation} (${created.productName}) @ ₹${created.rateAmount} (${created.rateBasis})`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create freight rate');
  }
});

mastersRouter.put('/freight-rates/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = freightRateSchema.parse(req.body);
    const [existing] = await db
      .select()
      .from(freightRates)
      .where(and(eq(freightRates.id, id), eq(freightRates.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Rate not found' });

    const cfCheck =
      data.customFields !== undefined
        ? await validateBuiltinCustomFields({
            companyId: req.companyId!,
            moduleKey: 'freight_rates',
            mode: 'edit',
            rawCustomFields: data.customFields,
            existingCustomFields: existing.customFields,
            excludeRecordId: id,
            standardValues: { ...data },
          })
        : null;
    if (cfCheck && !cfCheck.valid) {
      return res.status(cfCheck.statusCode).json({ error: cfCheck.error });
    }

    const [updated] = await db
      .update(freightRates)
      .set({
        ...data,
        effectiveFrom: data.effectiveFrom || null,
        effectiveTo: data.effectiveTo || null,
        remarks: data.remarks || null,
        customFields: cfCheck ? cfCheck.customFields : existing.customFields,
      })
      .where(and(eq(freightRates.id, id), eq(freightRates.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Rate not found' });
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'freight_rate',
      entityId: updated.id,
      summary: `Updated freight rate ${updated.fromStation} -> ${updated.toStation} (${updated.productName}) @ ₹${updated.rateAmount} (${updated.rateBasis})`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update freight rate');
  }
});

mastersRouter.delete('/freight-rates/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(freightRates)
      .where(and(eq(freightRates.id, id), eq(freightRates.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Rate not found' });
    res.json({ deletedId: id });
  } catch (error) {
    handleRouteError(res, error, 'Failed to delete freight rate');
  }
});

// ==================== VEHICLE OWNER MASTER ====================
mastersRouter.get('/vehicle-owners', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(vehicleOwners)
      .where(eq(vehicleOwners.companyId, req.companyId!))
      .orderBy(asc(vehicleOwners.ownerName));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch vehicle owners');
  }
});

mastersRouter.post('/vehicle-owners', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = vehicleOwnerSchema.parse(req.body);
    const cleanPan = data.pan ? normalizeCode(data.pan) : null;
    const cleanGstin = data.gstin ? normalizeCode(data.gstin) : null;
    const dupConds = [ilike(vehicleOwners.ownerName, data.ownerName)];
    if (cleanPan) dupConds.push(eq(vehicleOwners.pan, cleanPan));

    const dup = await db
      .select()
      .from(vehicleOwners)
      .where(and(eq(vehicleOwners.companyId, req.companyId!), or(...dupConds)))
      .limit(1);
    if (dup.length > 0) {
      return res.status(409).json({
        error: `Duplicate Vehicle Owner: "${dup[0].ownerName}" already exists with this name or PAN.`,
      });
    }

    const [created] = await db
      .insert(vehicleOwners)
      .values({
        ...data,
        pan: cleanPan,
        gstin: cleanGstin,
        email: data.email || null,
        companyId: req.companyId!,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'vehicle_owner',
      entityId: created.id,
      summary: `Added vehicle owner "${created.ownerName}" (${created.ownershipType})`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create vehicle owner');
  }
});

mastersRouter.put('/vehicle-owners/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = vehicleOwnerSchema.parse(req.body);
    const cleanPan = data.pan ? normalizeCode(data.pan) : null;
    const cleanGstin = data.gstin ? normalizeCode(data.gstin) : null;

    const [updated] = await db
      .update(vehicleOwners)
      .set({
        ...data,
        pan: cleanPan,
        gstin: cleanGstin,
        email: data.email || null,
        updatedAt: new Date(),
      })
      .where(and(eq(vehicleOwners.id, id), eq(vehicleOwners.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Vehicle owner not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'vehicle_owner',
      entityId: updated.id,
      summary: `Updated vehicle owner "${updated.ownerName}"`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update vehicle owner');
  }
});

mastersRouter.delete('/vehicle-owners/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(vehicleOwners)
      .where(and(eq(vehicleOwners.id, id), eq(vehicleOwners.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Vehicle owner not found' });
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'vehicle_owner',
      entityId: id,
      summary: `Deleted vehicle owner "${deleted.ownerName}"`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    handleRouteError(res, error, 'Failed to delete vehicle owner');
  }
});

// ==================== VEHICLE OWNER DETAILS (BANK, KYC, 194C) ====================
mastersRouter.get('/vehicle-owner-details', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(vehicleOwnerDetails)
      .where(eq(vehicleOwnerDetails.companyId, req.companyId!))
      .orderBy(desc(vehicleOwnerDetails.id));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch vehicle owner details');
  }
});

mastersRouter.post('/vehicle-owner-details', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = vehicleOwnerDetailSchema.parse(req.body);
    const [owner] = await db
      .select()
      .from(vehicleOwners)
      .where(and(eq(vehicleOwners.id, data.ownerId), eq(vehicleOwners.companyId, req.companyId!)))
      .limit(1);
    if (!owner) return res.status(404).json({ error: 'Selected vehicle owner not found in active company.' });

    const [created] = await db
      .insert(vehicleOwnerDetails)
      .values({
        ...data,
        ifscCode: normalizeCode(data.ifscCode),
        accountNumber: data.accountNumber.replace(/\s+/g, ''),
        companyId: req.companyId!,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'vehicle_owner_detail',
      entityId: created.id,
      summary: `Added bank & KYC detail for owner "${owner.ownerName}" (${created.bankName})`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create vehicle owner details');
  }
});

mastersRouter.put('/vehicle-owner-details/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = vehicleOwnerDetailSchema.parse(req.body);
    const [owner] = await db
      .select()
      .from(vehicleOwners)
      .where(and(eq(vehicleOwners.id, data.ownerId), eq(vehicleOwners.companyId, req.companyId!)))
      .limit(1);
    if (!owner) return res.status(404).json({ error: 'Selected vehicle owner not found in active company.' });

    const [updated] = await db
      .update(vehicleOwnerDetails)
      .set({
        ...data,
        ifscCode: normalizeCode(data.ifscCode),
        accountNumber: data.accountNumber.replace(/\s+/g, ''),
        updatedAt: new Date(),
      })
      .where(and(eq(vehicleOwnerDetails.id, id), eq(vehicleOwnerDetails.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Owner detail record not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'vehicle_owner_detail',
      entityId: updated.id,
      summary: `Updated bank & KYC detail for owner "${owner.ownerName}"`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update vehicle owner details');
  }
});

mastersRouter.delete('/vehicle-owner-details/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(vehicleOwnerDetails)
      .where(and(eq(vehicleOwnerDetails.id, id), eq(vehicleOwnerDetails.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Owner detail record not found' });
    res.json({ deletedId: id });
  } catch (error) {
    handleRouteError(res, error, 'Failed to delete vehicle owner details');
  }
});

// ==================== VEHICLE DOCUMENTS MASTER ====================
async function syncVehicleExpiryFromDocument(
  companyId: number,
  vehicleId: number,
  documentType: string,
  expiryDate?: string | null
) {
  if (!expiryDate) return;
  const patch: Record<string, any> = {};
  if (documentType === 'insurance') patch.insuranceExpiry = expiryDate;
  else if (documentType === 'fitness') patch.fitnessExpiry = expiryDate;
  else if (documentType === 'national_permit' || documentType === 'state_permit') patch.permitExpiry = expiryDate;
  else if (documentType === 'puc') patch.pucExpiry = expiryDate;
  if (Object.keys(patch).length > 0) {
    patch.updatedAt = new Date();
    await db
      .update(vehicles)
      .set(patch)
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.companyId, companyId)));
  }
}

mastersRouter.get('/vehicle-documents', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(vehicleDocuments)
      .where(eq(vehicleDocuments.companyId, req.companyId!))
      .orderBy(asc(vehicleDocuments.expiryDate), desc(vehicleDocuments.id));
    res.json(rows);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch vehicle documents');
  }
});

mastersRouter.post('/vehicle-documents', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = vehicleDocumentSchema.parse(req.body);
    const [veh] = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)))
      .limit(1);
    if (!veh) return res.status(404).json({ error: 'Selected vehicle not found in active company.' });

    const [created] = await db
      .insert(vehicleDocuments)
      .values({
        ...data,
        documentNumber: data.documentNumber.toUpperCase(),
        companyId: req.companyId!,
      })
      .returning();

    await syncVehicleExpiryFromDocument(req.companyId!, data.vehicleId, data.documentType, data.expiryDate);

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'vehicle_document',
      entityId: created.id,
      summary: `Added ${created.documentType} (${created.documentNumber}) for vehicle ${veh.registrationNumber}`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create vehicle document');
  }
});

mastersRouter.put('/vehicle-documents/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = vehicleDocumentSchema.parse(req.body);
    const [veh] = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, req.companyId!)))
      .limit(1);
    if (!veh) return res.status(404).json({ error: 'Selected vehicle not found in active company.' });

    const [updated] = await db
      .update(vehicleDocuments)
      .set({
        ...data,
        documentNumber: data.documentNumber.toUpperCase(),
        updatedAt: new Date(),
      })
      .where(and(eq(vehicleDocuments.id, id), eq(vehicleDocuments.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Vehicle document not found' });

    await syncVehicleExpiryFromDocument(req.companyId!, data.vehicleId, data.documentType, data.expiryDate);

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'vehicle_document',
      entityId: updated.id,
      summary: `Updated ${updated.documentType} (${updated.documentNumber}) for vehicle ${veh.registrationNumber}`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update vehicle document');
  }
});

mastersRouter.delete('/vehicle-documents/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(vehicleDocuments)
      .where(and(eq(vehicleDocuments.id, id), eq(vehicleDocuments.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Vehicle document not found' });
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'vehicle_document',
      entityId: id,
      summary: `Deleted ${deleted.documentType} (${deleted.documentNumber})`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    handleRouteError(res, error, 'Failed to delete vehicle document');
  }
});

// ==================== ROUTE BENCHMARK MASTER (IDEAL FUEL, FASTAG & BENCHMARK DAYS) ====================
const routeBenchmarkSchema = z.object({
  fromStation: z.string().trim().min(1, 'From Station is required').max(140),
  toStation: z.string().trim().min(1, 'To Station is required').max(140),
  vehicleType: z.string().trim().max(80).optional().nullable(),
  idealFuelQty: numericString,
  idealFastagAmount: numericString,
  distanceKm: optionalDecimalString,
  benchmarkDays: optionalDecimalString,
  remarks: z.string().trim().max(400).optional().nullable(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
});

mastersRouter.get('/route-benchmarks', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const rows = await db
      .select()
      .from(routeBenchmarks)
      .where(eq(routeBenchmarks.companyId, req.companyId!))
      .orderBy(asc(routeBenchmarks.fromStation), asc(routeBenchmarks.toStation), asc(routeBenchmarks.vehicleType));

    const filtered = q
      ? rows.filter(
          (r) =>
            r.fromStation.toLowerCase().includes(q) ||
            r.toStation.toLowerCase().includes(q) ||
            (r.vehicleType || '').toLowerCase().includes(q) ||
            (r.remarks || '').toLowerCase().includes(q)
        )
      : rows;
    res.json(filtered);
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch route benchmarks');
  }
});

mastersRouter.post('/route-benchmarks', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = routeBenchmarkSchema.parse(req.body);
    const normVehicleType = data.vehicleType?.trim() || null;

    const existing = await db
      .select()
      .from(routeBenchmarks)
      .where(eq(routeBenchmarks.companyId, req.companyId!));
    const dup = existing.find(
      (r) =>
        r.fromStation.trim().toLowerCase() === data.fromStation.trim().toLowerCase() &&
        r.toStation.trim().toLowerCase() === data.toStation.trim().toLowerCase() &&
        (r.vehicleType || '').trim().toLowerCase() === (normVehicleType || '').toLowerCase()
    );
    if (dup) {
      return res.status(409).json({
        error: `A route benchmark for "${data.fromStation} → ${data.toStation}"${
          normVehicleType ? ` (${normVehicleType})` : ' (All Vehicle Types)'
        } already exists.`,
      });
    }

    const [created] = await db
      .insert(routeBenchmarks)
      .values({
        companyId: req.companyId!,
        fromStation: data.fromStation.trim(),
        toStation: data.toStation.trim(),
        vehicleType: normVehicleType,
        idealFuelQty: data.idealFuelQty,
        idealFastagAmount: data.idealFastagAmount,
        distanceKm: data.distanceKm,
        benchmarkDays: data.benchmarkDays,
        remarks: data.remarks || null,
        status: data.status || 'active',
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'route_benchmark',
      entityId: created.id,
      summary: `Created route benchmark ${created.fromStation} → ${created.toStation} (${
        created.vehicleType || 'All Types'
      }): Fuel ${created.idealFuelQty}L, Fastag ₹${created.idealFastagAmount}${
        created.benchmarkDays ? `, ${created.benchmarkDays} Benchmark Days` : ''
      }`,
    });
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error, 'Failed to create route benchmark');
  }
});

mastersRouter.put('/route-benchmarks/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = routeBenchmarkSchema.parse(req.body);
    const normVehicleType = data.vehicleType?.trim() || null;

    const existing = await db
      .select()
      .from(routeBenchmarks)
      .where(and(eq(routeBenchmarks.companyId, req.companyId!), ne(routeBenchmarks.id, id)));
    const dup = existing.find(
      (r) =>
        r.fromStation.trim().toLowerCase() === data.fromStation.trim().toLowerCase() &&
        r.toStation.trim().toLowerCase() === data.toStation.trim().toLowerCase() &&
        (r.vehicleType || '').trim().toLowerCase() === (normVehicleType || '').toLowerCase()
    );
    if (dup) {
      return res.status(409).json({
        error: `Another route benchmark for "${data.fromStation} → ${data.toStation}"${
          normVehicleType ? ` (${normVehicleType})` : ' (All Vehicle Types)'
        } already exists.`,
      });
    }

    const [updated] = await db
      .update(routeBenchmarks)
      .set({
        fromStation: data.fromStation.trim(),
        toStation: data.toStation.trim(),
        vehicleType: normVehicleType,
        idealFuelQty: data.idealFuelQty,
        idealFastagAmount: data.idealFastagAmount,
        distanceKm: data.distanceKm,
        benchmarkDays: data.benchmarkDays,
        remarks: data.remarks || null,
        status: data.status || 'active',
        updatedAt: new Date(),
      })
      .where(and(eq(routeBenchmarks.id, id), eq(routeBenchmarks.companyId, req.companyId!)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Route benchmark not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'route_benchmark',
      entityId: updated.id,
      summary: `Updated route benchmark ${updated.fromStation} → ${updated.toStation} (${
        updated.vehicleType || 'All Types'
      }): Fuel ${updated.idealFuelQty}L, Fastag ₹${updated.idealFastagAmount}${
        updated.benchmarkDays ? `, ${updated.benchmarkDays} Benchmark Days` : ''
      }`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update route benchmark');
  }
});

mastersRouter.delete('/route-benchmarks/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(routeBenchmarks)
      .where(and(eq(routeBenchmarks.id, id), eq(routeBenchmarks.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Route benchmark not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'route_benchmark',
      entityId: id,
      summary: `Deleted route benchmark ${deleted.fromStation} → ${deleted.toStation}`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    handleRouteError(res, error, 'Failed to delete route benchmark');
  }
});

// ==================== STATION-WISE DRIVER ADVANCE MASTER ====================
const stationAdvanceSchema = z.object({
  fromStation: z.string().trim().min(1, 'From Station is required').max(140),
  toStation: z.string().trim().min(1, 'Destination Station is required').max(140),
  routeName: z.string().trim().max(180).optional().nullable(),
  vehicleType: z.string().trim().max(80).optional().nullable(),
  expectedJourneyDays: optionalDecimalString,
  advanceAmount: optionalDecimalString,
  advanceRatePerDay: optionalDecimalString,
  perDayRate: optionalDecimalString,
  specialAdjustment: optionalDecimalString,
  effectiveFrom: z.string().trim().min(8, 'Effective From date is required').max(20),
  effectiveTo: z.string().trim().max(20).optional().nullable(),
  remarks: z.string().trim().max(400).optional().nullable(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
});

function serializeStationAdvance(row: typeof stationDriverAdvances.$inferSelect) {
  return {
    ...row,
    perDayRate: row.advanceRatePerDay,
  };
}

mastersRouter.get('/station-advances', requirePermission('masters.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(stationDriverAdvances)
      .where(eq(stationDriverAdvances.companyId, req.companyId!))
      .orderBy(
        asc(stationDriverAdvances.toStation),
        desc(stationDriverAdvances.effectiveFrom),
        desc(stationDriverAdvances.id)
      );
    res.json(rows.map(serializeStationAdvance));
  } catch (error) {
    handleRouteError(res, error, 'Failed to load station-wise driver advance rules');
  }
});

mastersRouter.post('/station-advances', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const data = stationAdvanceSchema.parse(req.body);
    const normVehicleType = data.vehicleType?.trim() || null;

    const existing = await db
      .select()
      .from(stationDriverAdvances)
      .where(eq(stationDriverAdvances.companyId, req.companyId!));
    const dup = existing.find(
      (r) =>
        r.fromStation.trim().toLowerCase() === data.fromStation.trim().toLowerCase() &&
        r.toStation.trim().toLowerCase() === data.toStation.trim().toLowerCase() &&
        (r.vehicleType || '').trim().toLowerCase() === (normVehicleType || '').toLowerCase() &&
        r.effectiveFrom === data.effectiveFrom
    );
    if (dup) {
      return res.status(409).json({
        error: `A Station-Wise Driver Advance rule for ${data.fromStation} → ${data.toStation} (${
          normVehicleType || 'All Types'
        }, WEF ${data.effectiveFrom}) already exists.`,
      });
    }

    const [created] = await db
      .insert(stationDriverAdvances)
      .values({
        companyId: req.companyId!,
        fromStation: data.fromStation.trim(),
        toStation: data.toStation.trim(),
        routeName: data.routeName?.trim() || null,
        vehicleType: normVehicleType,
        expectedJourneyDays: data.expectedJourneyDays ?? null,
        advanceAmount: data.advanceAmount ?? null,
        advanceRatePerDay: data.advanceRatePerDay ?? data.perDayRate ?? null,
        specialAdjustment: data.specialAdjustment ?? '0.00',
        effectiveFrom: data.effectiveFrom,
        effectiveTo: data.effectiveTo || null,
        remarks: data.remarks || null,
        status: data.status || 'active',
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'station_driver_advance',
      entityId: created.id,
      summary: `Added Station Driver Advance rule ${created.fromStation} → ${created.toStation} (${
        created.advanceAmount ? `₹${created.advanceAmount}` : 'Pending office rate'
      }, WEF ${created.effectiveFrom})`,
    });
    res.status(201).json(serializeStationAdvance(created));
  } catch (error) {
    handleRouteError(res, error, 'Failed to create station-wise driver advance rule');
  }
});

mastersRouter.put('/station-advances/:id', requirePermission('masters.write'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const data = stationAdvanceSchema.parse(req.body);
    const normVehicleType = data.vehicleType?.trim() || null;

    const existing = await db
      .select()
      .from(stationDriverAdvances)
      .where(and(eq(stationDriverAdvances.companyId, req.companyId!), ne(stationDriverAdvances.id, id)));
    const dup = existing.find(
      (r) =>
        r.fromStation.trim().toLowerCase() === data.fromStation.trim().toLowerCase() &&
        r.toStation.trim().toLowerCase() === data.toStation.trim().toLowerCase() &&
        (r.vehicleType || '').trim().toLowerCase() === (normVehicleType || '').toLowerCase() &&
        r.effectiveFrom === data.effectiveFrom
    );
    if (dup) {
      return res.status(409).json({
        error: `Another Station-Wise Driver Advance rule for ${data.fromStation} → ${data.toStation} (WEF ${data.effectiveFrom}) already exists.`,
      });
    }

    const [updated] = await db
      .update(stationDriverAdvances)
      .set({
        fromStation: data.fromStation.trim(),
        toStation: data.toStation.trim(),
        routeName: data.routeName?.trim() || null,
        vehicleType: normVehicleType,
        expectedJourneyDays: data.expectedJourneyDays ?? null,
        advanceAmount: data.advanceAmount ?? null,
        advanceRatePerDay: data.advanceRatePerDay ?? data.perDayRate ?? null,
        specialAdjustment: data.specialAdjustment ?? '0.00',
        effectiveFrom: data.effectiveFrom,
        effectiveTo: data.effectiveTo || null,
        remarks: data.remarks || null,
        status: data.status || 'active',
        updatedAt: new Date(),
      })
      .where(and(eq(stationDriverAdvances.id, id), eq(stationDriverAdvances.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Station advance rule not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'station_driver_advance',
      entityId: updated.id,
      summary: `Updated Station Driver Advance rule ${updated.fromStation} → ${updated.toStation}`,
    });
    res.json(serializeStationAdvance(updated));
  } catch (error) {
    handleRouteError(res, error, 'Failed to update station-wise driver advance rule');
  }
});

mastersRouter.delete('/station-advances/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
    const [deleted] = await db
      .delete(stationDriverAdvances)
      .where(and(eq(stationDriverAdvances.id, id), eq(stationDriverAdvances.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Station advance rule not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'station_driver_advance',
      entityId: id,
      summary: `Deleted Station Driver Advance rule ${deleted.fromStation} → ${deleted.toStation}`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    handleRouteError(res, error, 'Failed to delete station-wise driver advance rule');
  }
});
