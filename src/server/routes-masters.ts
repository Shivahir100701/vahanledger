import { Router } from 'express';
import { and, asc, desc, eq, ilike, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  consignorsConsignees,
  customers,
  drivers,
  freightRates,
  referenceMasters,
  suppliers,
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

export const mastersRouter = Router();

const numericString = z
  .union([z.number(), z.string()])
  .transform((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(2) : '0.00';
  });

const customerSchema = z.object({
  customerName: z.string().trim().min(2, 'Customer name is required').max(160),
  companyName: z.string().trim().min(2, 'Company name is required').max(180),
  gstin: z.string().trim().max(20).optional().nullable(),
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
});

const partySchema = z.object({
  partyType: z.enum(['consignor', 'consignee', 'both']).default('both'),
  name: z.string().trim().min(2, 'Party name is required').max(160),
  gstin: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  contactPerson: z.string().trim().max(120).optional().nullable(),
  mobile: z.string().trim().max(20).optional().nullable(),
  linkedCustomerId: z.coerce.number().int().positive().optional().nullable(),
  billingMode: z
    .enum(['billed_to_customer', 'billed_to_consignor', 'billed_to_consignee', 'to_pay'])
    .default('billed_to_customer'),
  status: z.enum(['active', 'inactive']).default('active'),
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
});

const vehicleSchema = z.object({
  registrationNumber: z.string().trim().min(5, 'Registration number is required').max(24),
  vehicleType: z.string().trim().min(2, 'Vehicle type is required').max(100),
  ownerName: z.string().trim().min(2, 'Owner name is required').max(150),
  ownershipType: z.enum(['owned', 'attached', 'market_hired']).default('owned'),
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
  purchaseDate: z.string().trim().max(20).optional().nullable(),
  status: z.enum(['running', 'idle', 'maintenance', 'inactive']).default('idle'),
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
  documentNotes: z.string().trim().max(400).optional().nullable(),
  status: z.enum(['active', 'on_trip', 'on_leave', 'inactive']).default('active'),
});

const referenceSchema = z.object({
  masterType: z.enum([
    'product',
    'station',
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
});

const freightRateSchema = z.object({
  customerId: z.coerce.number().int().positive('Select a valid customer'),
  productName: z.string().trim().min(1, 'Product is required').max(140),
  fromStation: z.string().trim().min(1, 'Loading station is required').max(120),
  toStation: z.string().trim().min(1, 'Destination station is required').max(120),
  rateBasis: z.enum(['per_mt', 'per_trip', 'per_km']).default('per_mt'),
  rateAmount: numericString,
  driverSalaryRate: numericString.default('0.00'),
  effectiveFrom: z.string().trim().max(20).optional().nullable(),
  status: z.enum(['active', 'inactive']).default('active'),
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
    await checkCustomerDuplicate(req.companyId!, data);
    const [created] = await db
      .insert(customers)
      .values({
        ...data,
        gstin: data.gstin ? normalizeCode(data.gstin) : null,
        pan: data.pan ? normalizeCode(data.pan) : null,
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
      summary: `Added customer "${created.customerName}" (${created.gstin || created.mobile})`,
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
    await checkCustomerDuplicate(req.companyId!, data, id);
    const [updated] = await db
      .update(customers)
      .set({
        ...data,
        gstin: data.gstin ? normalizeCode(data.gstin) : null,
        pan: data.pan ? normalizeCode(data.pan) : null,
        email: data.email || null,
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
      summary: `Updated customer "${updated.customerName}"`,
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

    const [created] = await db
      .insert(consignorsConsignees)
      .values({
        ...data,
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
    const cleanGstin = data.gstin ? normalizeCode(data.gstin) : null;
    const [updated] = await db
      .update(consignorsConsignees)
      .set({ ...data, gstin: cleanGstin, linkedCustomerId: data.linkedCustomerId || null })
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
    await checkSupplierDuplicate(req.companyId!, data);
    const [created] = await db
      .insert(suppliers)
      .values({
        ...data,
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
    await checkSupplierDuplicate(req.companyId!, data, id);
    const [updated] = await db
      .update(suppliers)
      .set({
        ...data,
        gstin: data.gstin ? normalizeCode(data.gstin) : null,
        email: data.email || null,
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
    const cleanReg = normalizeCode(data.registrationNumber);
    await checkVehicleDuplicate(req.companyId!, cleanReg);
    const [created] = await db
      .insert(vehicles)
      .values({
        ...data,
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
      summary: `Registered vehicle "${created.registrationNumber}" (${created.vehicleType})`,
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
    const cleanReg = normalizeCode(data.registrationNumber);
    await checkVehicleDuplicate(req.companyId!, cleanReg, id);
    const [updated] = await db
      .update(vehicles)
      .set({
        ...data,
        registrationNumber: cleanReg,
        chassisNumber: data.chassisNumber ? normalizeCode(data.chassisNumber) : null,
        engineNumber: data.engineNumber ? normalizeCode(data.engineNumber) : null,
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
      summary: `Updated vehicle "${updated.registrationNumber}"`,
    });
    res.json(updated);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update vehicle');
  }
});

mastersRouter.delete('/vehicles/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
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
    await checkDriverDuplicate(req.companyId!, data);
    const [created] = await db
      .insert(drivers)
      .values({
        ...data,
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
    const [updated] = await db
      .update(drivers)
      .set({
        ...data,
        licenceNumber: normalizeCode(data.licenceNumber),
        assignedVehicleId: data.assignedVehicleId || null,
      })
      .where(and(eq(drivers.id, id), eq(drivers.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Driver not found' });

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

mastersRouter.delete('/drivers/:id', requirePermission('masters.delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid ID' });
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

    const [created] = await db
      .insert(referenceMasters)
      .values({ ...data, companyId: req.companyId! })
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
    const data = referenceSchema.parse(req.body);
    const dup = await db
      .select()
      .from(referenceMasters)
      .where(
        and(
          eq(referenceMasters.companyId, req.companyId!),
          eq(referenceMasters.masterType, data.masterType),
          ilike(referenceMasters.name, data.name),
          ne(referenceMasters.id, id)
        )
      )
      .limit(1);
    if (dup.length > 0) {
      return res.status(409).json({ error: `Duplicate entry: "${data.name}" already exists.` });
    }
    const [updated] = await db
      .update(referenceMasters)
      .set(data)
      .where(and(eq(referenceMasters.id, id), eq(referenceMasters.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Record not found' });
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
    const [created] = await db
      .insert(freightRates)
      .values({ ...data, companyId: req.companyId! })
      .returning();
    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'freight_rate',
      entityId: created.id,
      summary: `Set freight rate ${created.fromStation} -> ${created.toStation} (${created.productName}) @ ₹${created.rateAmount}`,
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
    const [updated] = await db
      .update(freightRates)
      .set(data)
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
      summary: `Updated freight rate ${updated.fromStation} -> ${updated.toStation} (${updated.productName}) @ ₹${updated.rateAmount}`,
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
