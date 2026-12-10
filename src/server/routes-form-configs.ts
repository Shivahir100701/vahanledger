import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  accounts,
  consignorsConsignees,
  customers,
  dieselEntries,
  documents,
  drivers,
  formConfigs,
  freightRates,
  lrs,
  purchaseBills,
  referenceMasters,
  suppliers,
  vehicleExpenses,
  vehicles,
  vouchers,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  EntryLayoutConfig,
  ERP_FORM_MODULES,
  ErpFormModuleKey,
  FormLayoutTemplate,
  ListLayoutConfig,
  PrintLayoutConfig,
} from '../shared/form-config-types.ts';
import {
  applyCoreFieldProtections,
  applyCorePrintProtections,
  buildDefaultListConfig,
  buildDefaultTemplatesForModule,
  cloneDeep,
  mergeMissingListColumns,
  mergeMissingSystemFields,
  validateProtectedFormTemplate,
} from '../shared/form-presets.ts';
import {
  builtinEntryLayoutSchema as entryLayoutSchema,
  builtinListLayoutSchema as listLayoutSchema,
  builtinPrintLayoutSchema as printLayoutSchema,
} from './builtin-schema.ts';
import {
  getLookupOptionsForSource,
  getLookupSourcesForCompany,
} from './custom-module-service.ts';

export const formConfigRouter = Router();

const VALID_MODULE_KEYS = new Set<string>(ERP_FORM_MODULES.map((m) => m.key));

function isValidModuleKey(val: string): val is ErpFormModuleKey {
  return VALID_MODULE_KEYS.has(val);
}

function formatTemplateRow(row: typeof formConfigs.$inferSelect): FormLayoutTemplate {
  const modKey = isValidModuleKey(row.moduleKey) ? row.moduleKey : 'loading';
  const entryConfig = mergeMissingSystemFields(row.entryConfig as unknown as EntryLayoutConfig, modKey);
  const editConfig = mergeMissingSystemFields(row.editConfig as unknown as EntryLayoutConfig, modKey);
  const printConfig = applyCorePrintProtections(row.printConfig as unknown as PrintLayoutConfig, modKey);
  return {
    id: row.id,
    companyId: row.companyId,
    moduleKey: modKey,
    templateKey: row.templateKey,
    name: row.name,
    description: row.description,
    isSystemPreset: row.isSystemPreset,
    isActive: row.isActive,
    syncEditWithEntry: row.syncEditWithEntry,
    entryConfig,
    editConfig,
    printConfig,
    listConfig: mergeMissingListColumns(
      row.listConfig as unknown as ListLayoutConfig | null | undefined,
      modKey,
      entryConfig,
      editConfig
    ),
    createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : undefined,
  };
}

export async function ensureModuleSystemPresets(companyId: number, moduleKey?: ErpFormModuleKey) {
  const keys: ErpFormModuleKey[] = moduleKey
    ? [moduleKey]
    : ERP_FORM_MODULES.map((m) => m.key);

  const existing = await db
    .select({
      id: formConfigs.id,
      moduleKey: formConfigs.moduleKey,
      templateKey: formConfigs.templateKey,
      isActive: formConfigs.isActive,
    })
    .from(formConfigs)
    .where(
      moduleKey
        ? and(eq(formConfigs.companyId, companyId), eq(formConfigs.moduleKey, moduleKey))
        : eq(formConfigs.companyId, companyId)
    );

  const existingByPair = new Set(existing.map((r) => `${r.moduleKey}::${r.templateKey}`));
  const activeByModule = new Set(
    existing.filter((r) => r.isActive).map((r) => r.moduleKey)
  );

  for (const mk of keys) {
    const defs = buildDefaultTemplatesForModule(mk);
    const hasActive = activeByModule.has(mk);
    for (const def of defs) {
      const pairKey = `${mk}::${def.templateKey}`;
      if (!existingByPair.has(pairKey)) {
        await db
          .insert(formConfigs)
          .values({
            companyId,
            moduleKey: mk,
            templateKey: def.templateKey,
            name: def.name,
            description: def.description,
            isSystemPreset: def.isSystemPreset,
            isActive: !hasActive && def.isDefaultActive,
            syncEditWithEntry: def.syncEditWithEntry,
            entryConfig: cloneDeep(def.entryConfig) as unknown as Record<string, unknown>,
            editConfig: cloneDeep(def.editConfig) as unknown as Record<string, unknown>,
            printConfig: cloneDeep(def.printConfig) as unknown as Record<string, unknown>,
            listConfig: cloneDeep(def.listConfig) as unknown as Record<string, unknown>,
          })
          .onConflictDoNothing();
        if (!hasActive && def.isDefaultActive) {
          activeByModule.add(mk);
        }
      }
    }
  }
}

// ==================== GET ALL TEMPLATES FOR ACTIVE COMPANY ====================
formConfigRouter.get('/', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(eq(formConfigs.companyId, cid))
      .orderBy(asc(formConfigs.moduleKey), desc(formConfigs.isSystemPreset), asc(formConfigs.id));

    res.json(rows.map(formatTemplateRow));
  } catch (error) {
    console.error('[FormConfig API] GET / error:', error);
    res.status(500).json({ error: 'Failed to load form configurations' });
  }
});

// ==================== GET ACTIVE LAYOUT PER MODULE ====================
formConfigRouter.get('/active', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(eq(formConfigs.companyId, cid))
      .orderBy(desc(formConfigs.isActive), asc(formConfigs.id));

    const result: Record<string, FormLayoutTemplate> = {};
    for (const row of rows) {
      if (!result[row.moduleKey] && (row.isActive || row.templateKey === 'current')) {
        result[row.moduleKey] = formatTemplateRow(row);
      }
    }
    for (const row of rows) {
      if (!result[row.moduleKey]) {
        result[row.moduleKey] = formatTemplateRow(row);
      }
    }

    res.json(result);
  } catch (error) {
    console.error('[FormConfig API] GET /active error:', error);
    res.status(500).json({ error: 'Failed to load active form layouts' });
  }
});

// ==================== RUNTIME LOOKUP SOURCES & OPTIONS FOR CUSTOM FIELDS ====================
formConfigRouter.get('/lookup-sources', async (req: AuthRequest, res) => {
  try {
    const sources = await getLookupSourcesForCompany(req.companyId!);
    res.json(sources);
  } catch (error) {
    console.error('[FormConfig API] GET /lookup-sources error:', error);
    res.status(500).json({ error: 'Failed to load lookup sources' });
  }
});

formConfigRouter.get('/lookup-options/:sourceKey', async (req: AuthRequest, res) => {
  try {
    const sourceKey = decodeURIComponent(String(req.params.sourceKey || '')).trim();
    const displayField =
      typeof req.query.displayField === 'string' ? req.query.displayField.trim() : undefined;
    if (!sourceKey) {
      return res.status(400).json({ error: 'Lookup source key is required' });
    }
    const options = await getLookupOptionsForSource(req.companyId!, sourceKey, displayField);
    res.json(options);
  } catch (error) {
    console.error('[FormConfig API] GET /lookup-options error:', error);
    res.status(500).json({ error: 'Failed to load lookup options' });
  }
});

// ==================== SMART AUTO-FETCH RESOLVER (MASTER + RECENT TRANSACTIONS) ====================
const AUTO_FETCH_SOURCES = new Set([
  'vehicles',
  'drivers',
  'customers',
  'consignors_consignees',
  'suppliers',
  'lrs',
  'most_recent_lr_by_vehicle',
  'most_recent_lr_by_driver',
  'most_recent_lr_by_customer',
  'most_recent_lr_by_consignor',
  'most_recent_lr_by_consignee',
  'most_recent_diesel_by_vehicle',
]);

async function enrichLrRecord(cid: number, lrRow: typeof lrs.$inferSelect) {
  const [vehRow, drvRow, custRow, consrRow, conseRow] = await Promise.all([
    lrRow.vehicleId
      ? db
          .select({ registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(and(eq(vehicles.id, lrRow.vehicleId), eq(vehicles.companyId, cid)))
          .limit(1)
      : Promise.resolve([]),
    lrRow.driverId
      ? db
          .select({ fullName: drivers.fullName, mobile: drivers.mobile })
          .from(drivers)
          .where(and(eq(drivers.id, lrRow.driverId), eq(drivers.companyId, cid)))
          .limit(1)
      : Promise.resolve([]),
    lrRow.customerId
      ? db
          .select({ customerName: customers.customerName, gstin: customers.gstin })
          .from(customers)
          .where(and(eq(customers.id, lrRow.customerId), eq(customers.companyId, cid)))
          .limit(1)
      : Promise.resolve([]),
    lrRow.consignorId
      ? db
          .select({ name: consignorsConsignees.name })
          .from(consignorsConsignees)
          .where(and(eq(consignorsConsignees.id, lrRow.consignorId), eq(consignorsConsignees.companyId, cid)))
          .limit(1)
      : Promise.resolve([]),
    lrRow.consigneeId
      ? db
          .select({ name: consignorsConsignees.name })
          .from(consignorsConsignees)
          .where(and(eq(consignorsConsignees.id, lrRow.consigneeId), eq(consignorsConsignees.companyId, cid)))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const route =
    lrRow.loadingStation && lrRow.destinationStation
      ? `${lrRow.loadingStation} → ${lrRow.destinationStation}`
      : lrRow.loadingStation || lrRow.destinationStation || '';

  return {
    id: lrRow.id,
    lrNumber: lrRow.lrNumber,
    lrDate: lrRow.lrDate,
    loadingStation: lrRow.loadingStation,
    destinationStation: lrRow.destinationStation,
    route,
    productName: lrRow.productName,
    vehicleId: lrRow.vehicleId,
    vehicleNumber: vehRow[0]?.registrationNumber || '',
    driverId: lrRow.driverId,
    driverName: drvRow[0]?.fullName || '',
    driverMobile: drvRow[0]?.mobile || '',
    customerId: lrRow.customerId,
    customerName: custRow[0]?.customerName || '',
    customerGstin: custRow[0]?.gstin || '',
    consignorId: lrRow.consignorId,
    consignorName: consrRow[0]?.name || '',
    consigneeId: lrRow.consigneeId,
    consigneeName: conseRow[0]?.name || '',
    grossWeight: lrRow.grossWeight,
    tareWeight: lrRow.tareWeight,
    netWeight: lrRow.netWeight,
    freightRate: lrRow.freightRate,
    totalFreight: lrRow.totalFreight,
    poNumber: lrRow.poNumber || '',
    freightOrderNumber: lrRow.freightOrderNumber || '',
    gatePassNumber: lrRow.gatePassNumber || '',
    unloadingStatus: lrRow.unloadingStatus,
    billingStatus: lrRow.billingStatus,
    podStatus: lrRow.podStatus,
    remarks: lrRow.remarks || '',
    customFields: (lrRow.customFields as Record<string, unknown>) || {},
  };
}

formConfigRouter.get('/resolve-autofetch', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const source = typeof req.query.source === 'string' ? req.query.source.trim() : '';
    const rawValue = typeof req.query.value === 'string' ? req.query.value.trim() : '';

    if (!source || !AUTO_FETCH_SOURCES.has(source)) {
      return res.status(400).json({ error: 'Unsupported auto-fetch source' });
    }
    if (!rawValue) {
      return res.json({ found: false, record: null });
    }

    const numericId = Number(rawValue);
    const hasValidId = Number.isInteger(numericId) && numericId > 0;

    if (source === 'most_recent_lr_by_vehicle') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [row] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), eq(lrs.vehicleId, numericId)))
        .orderBy(desc(lrs.lrDate), desc(lrs.id))
        .limit(1);
      if (!row) return res.json({ found: false, record: null });
      const record = await enrichLrRecord(cid, row);
      return res.json({ found: true, sourceLabel: 'Most Recent LR', record });
    }

    if (source === 'most_recent_lr_by_driver') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [row] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), eq(lrs.driverId, numericId)))
        .orderBy(desc(lrs.lrDate), desc(lrs.id))
        .limit(1);
      if (!row) return res.json({ found: false, record: null });
      const record = await enrichLrRecord(cid, row);
      return res.json({ found: true, sourceLabel: 'Most Recent LR', record });
    }

    if (source === 'most_recent_lr_by_customer') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [row] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), eq(lrs.customerId, numericId)))
        .orderBy(desc(lrs.lrDate), desc(lrs.id))
        .limit(1);
      if (!row) return res.json({ found: false, record: null });
      const record = await enrichLrRecord(cid, row);
      return res.json({ found: true, sourceLabel: 'Most Recent LR', record });
    }

    if (source === 'most_recent_lr_by_consignor') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [row] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), eq(lrs.consignorId, numericId)))
        .orderBy(desc(lrs.lrDate), desc(lrs.id))
        .limit(1);
      if (!row) return res.json({ found: false, record: null });
      const record = await enrichLrRecord(cid, row);
      return res.json({ found: true, sourceLabel: 'Most Recent LR', record });
    }

    if (source === 'most_recent_lr_by_consignee') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [row] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), eq(lrs.consigneeId, numericId)))
        .orderBy(desc(lrs.lrDate), desc(lrs.id))
        .limit(1);
      if (!row) return res.json({ found: false, record: null });
      const record = await enrichLrRecord(cid, row);
      return res.json({ found: true, sourceLabel: 'Most Recent LR', record });
    }

    if (source === 'most_recent_diesel_by_vehicle') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [row] = await db
        .select()
        .from(dieselEntries)
        .where(and(eq(dieselEntries.companyId, cid), eq(dieselEntries.vehicleId, numericId)))
        .orderBy(desc(dieselEntries.entryDate), desc(dieselEntries.id))
        .limit(1);
      if (!row) return res.json({ found: false, record: null });
      return res.json({
        found: true,
        sourceLabel: 'Most Recent Diesel Entry',
        record: {
          id: row.id,
          entryDate: row.entryDate,
          pumpName: row.pumpName,
          quantityLitres: row.quantityLitres,
          ratePerLitre: row.ratePerLitre,
          totalAmount: row.totalAmount,
          odometerReading: row.odometerReading ?? '',
          invoiceNumber: row.invoiceNumber || '',
          paymentMode: row.paymentMode,
          remarks: row.remarks || '',
          customFields: (row.customFields as Record<string, unknown>) || {},
        },
      });
    }

    if (source === 'vehicles') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.companyId, cid), eq(vehicles.id, numericId)))
        .limit(1);
      if (!veh) return res.json({ found: false, record: null });

      const [assignedDrvRows, latestLrRows] = await Promise.all([
        db
          .select({
            id: drivers.id,
            fullName: drivers.fullName,
            mobile: drivers.mobile,
            licenceNumber: drivers.licenceNumber,
          })
          .from(drivers)
          .where(and(eq(drivers.companyId, cid), eq(drivers.assignedVehicleId, veh.id)))
          .limit(1),
        db
          .select({
            lrNumber: lrs.lrNumber,
            loadingStation: lrs.loadingStation,
            destinationStation: lrs.destinationStation,
            productName: lrs.productName,
          })
          .from(lrs)
          .where(and(eq(lrs.companyId, cid), eq(lrs.vehicleId, veh.id)))
          .orderBy(desc(lrs.lrDate), desc(lrs.id))
          .limit(1),
      ]);

      const drv = assignedDrvRows[0];
      const latestLr = latestLrRows[0];
      return res.json({
        found: true,
        sourceLabel: 'Vehicle Master',
        record: {
          ...veh,
          assignedDriverId: drv ? String(drv.id) : '',
          assignedDriverName: drv?.fullName || '',
          assignedDriverMobile: drv?.mobile || '',
          assignedDriverLicence: drv?.licenceNumber || '',
          latestLrNumber: latestLr?.lrNumber || '',
          latestLrRoute: latestLr
            ? `${latestLr.loadingStation} → ${latestLr.destinationStation}`
            : '',
          latestLrProduct: latestLr?.productName || '',
        },
      });
    }

    if (source === 'drivers') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [drv] = await db
        .select()
        .from(drivers)
        .where(and(eq(drivers.companyId, cid), eq(drivers.id, numericId)))
        .limit(1);
      if (!drv) return res.json({ found: false, record: null });
      let assignedVehicleNumber = '';
      if (drv.assignedVehicleId) {
        const [veh] = await db
          .select({ registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(and(eq(vehicles.companyId, cid), eq(vehicles.id, drv.assignedVehicleId)))
          .limit(1);
        assignedVehicleNumber = veh?.registrationNumber || '';
      }
      return res.json({
        found: true,
        sourceLabel: 'Driver Master',
        record: { ...drv, assignedVehicleNumber },
      });
    }

    if (source === 'customers') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [cust] = await db
        .select()
        .from(customers)
        .where(and(eq(customers.companyId, cid), eq(customers.id, numericId)))
        .limit(1);
      if (!cust) return res.json({ found: false, record: null });
      return res.json({ found: true, sourceLabel: 'Customer Master', record: cust });
    }

    if (source === 'consignors_consignees') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [party] = await db
        .select()
        .from(consignorsConsignees)
        .where(and(eq(consignorsConsignees.companyId, cid), eq(consignorsConsignees.id, numericId)))
        .limit(1);
      if (!party) return res.json({ found: false, record: null });
      let linkedCustomerName = '';
      let linkedCustomerGstin = '';
      if (party.linkedCustomerId) {
        const [cust] = await db
          .select({ customerName: customers.customerName, gstin: customers.gstin })
          .from(customers)
          .where(and(eq(customers.companyId, cid), eq(customers.id, party.linkedCustomerId)))
          .limit(1);
        linkedCustomerName = cust?.customerName || '';
        linkedCustomerGstin = cust?.gstin || '';
      }
      return res.json({
        found: true,
        sourceLabel: 'Party Master',
        record: { ...party, linkedCustomerName, linkedCustomerGstin },
      });
    }

    if (source === 'suppliers') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [sup] = await db
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.companyId, cid), eq(suppliers.id, numericId)))
        .limit(1);
      if (!sup) return res.json({ found: false, record: null });
      return res.json({ found: true, sourceLabel: 'Supplier Master', record: sup });
    }

    if (source === 'lrs') {
      if (!hasValidId) return res.json({ found: false, record: null });
      const [lrRow] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), eq(lrs.id, numericId)))
        .limit(1);
      if (!lrRow) return res.json({ found: false, record: null });
      const record = await enrichLrRecord(cid, lrRow);
      return res.json({ found: true, sourceLabel: 'LR Entry', record });
    }

    return res.json({ found: false, record: null });
  } catch (error) {
    console.error('[FormConfig API] GET /resolve-autofetch error:', error);
    res.status(500).json({ error: 'Failed to resolve auto-fetch value' });
  }
});

// ==================== BUILT-IN CUSTOM FIELD ATTACHMENT UPLOAD / DOWNLOAD ====================
const builtinAttachmentUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().min(3).max(120),
  dataBase64: z.string().min(4),
  moduleKey: z.string().trim().max(80).optional(),
});

formConfigRouter.post('/attachments', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const data = builtinAttachmentUploadSchema.parse(req.body);
    const base64Body = data.dataBase64.includes(',')
      ? data.dataBase64.split(',').pop() || ''
      : data.dataBase64;
    const sizeBytes = Buffer.byteLength(base64Body, 'base64');
    if (sizeBytes > 4 * 1024 * 1024) {
      return res.status(400).json({ error: 'Attachment file exceeds 4 MB limit.' });
    }
    const [doc] = await db
      .insert(documents)
      .values({
        companyId: cid,
        entityType: 'builtin_custom_field',
        entityId: data.moduleKey || 'custom_field',
        docCategory: 'CustomFieldAttachment',
        fileName: data.fileName,
        mimeType: data.mimeType,
        sizeBytes,
        dataBase64: data.dataBase64,
        uploadedBy: req.dbUser?.id ?? null,
      })
      .returning({
        id: documents.id,
        fileName: documents.fileName,
        mimeType: documents.mimeType,
        sizeBytes: documents.sizeBytes,
      });

    res.status(201).json({
      docId: doc.id,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid attachment payload' });
    }
    console.error('[FormConfig API] POST /attachments error:', error);
    res.status(500).json({ error: 'Failed to upload custom field attachment' });
  }
});

formConfigRouter.get('/attachments/:docId', async (req: AuthRequest, res) => {
  try {
    const docId = Number(req.params.docId);
    if (!Number.isInteger(docId) || docId <= 0) {
      return res.status(400).json({ error: 'Invalid attachment ID' });
    }
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.companyId, req.companyId!)))
      .limit(1);
    if (!doc) {
      return res.status(404).json({ error: 'Attachment not found in this company' });
    }
    res.json({
      docId: doc.id,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      dataBase64: doc.dataBase64,
    });
  } catch (error) {
    console.error('[FormConfig API] GET /attachments/:docId error:', error);
    res.status(500).json({ error: 'Failed to load attachment' });
  }
});

// ==================== LIVE PREVIEW SANDBOX SAMPLE RECORDS ====================
formConfigRouter.get('/sample-records/:moduleKey', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;

    if (moduleKey === 'loading' || moduleKey === 'lr_entry' || moduleKey === 'unloading' || moduleKey === 'billing') {
      const rows = await db
        .select()
        .from(lrs)
        .where(eq(lrs.companyId, cid))
        .orderBy(desc(lrs.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.lrNumber} · ${r.loadingStation} -> ${r.destinationStation}`,
          standardValues: {
            lrNumber: r.lrNumber,
            lrDate: r.lrDate,
            vehicleId: r.vehicleId ? String(r.vehicleId) : '',
            driverId: r.driverId ? String(r.driverId) : '',
            customerId: r.customerId ? String(r.customerId) : '',
            consignorId: r.consignorId ? String(r.consignorId) : '',
            consigneeId: r.consigneeId ? String(r.consigneeId) : '',
            productName: r.productName,
            loadingStation: r.loadingStation,
            destinationStation: r.destinationStation,
            grossWeight: Number(r.grossWeight || 0),
            tareWeight: Number(r.tareWeight || 0),
            netWeight: Number(r.netWeight || 0),
            freightRate: Number(r.freightRate || 0),
            totalFreight: Number(r.totalFreight || 0),
            gstRate: Number(r.gstRate || 0),
            gstAmount: Number(r.gstAmount || 0),
            poNumber: r.poNumber || '',
            freightOrderNumber: r.freightOrderNumber || '',
            gatePassNumber: r.gatePassNumber || '',
            remarks: r.remarks || '',
            unloadingDate: r.unloadingDate || '',
            unloadingNetWeight: r.unloadingNetWeight ? Number(r.unloadingNetWeight) : '',
            shortageQty: r.shortageQty ? Number(r.shortageQty) : 0,
            unloadingStatus: r.unloadingStatus,
            billingStatus: r.billingStatus,
            podStatus: r.podStatus,
            branchName: r.branchName || '',
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'diesel_entry') {
      const rows = await db
        .select()
        .from(dieselEntries)
        .where(eq(dieselEntries.companyId, cid))
        .orderBy(desc(dieselEntries.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.entryDate} · ${r.pumpName} (${r.quantityLitres}L)`,
          standardValues: {
            entryDate: r.entryDate,
            vehicleId: r.vehicleId ? String(r.vehicleId) : '',
            driverId: r.driverId ? String(r.driverId) : '',
            supplierId: r.supplierId ? String(r.supplierId) : '',
            pumpName: r.pumpName,
            quantityLitres: Number(r.quantityLitres || 0),
            ratePerLitre: Number(r.ratePerLitre || 0),
            totalAmount: Number(r.totalAmount || 0),
            odometerReading: r.odometerReading ?? '',
            paymentMode: r.paymentMode,
            invoiceNumber: r.invoiceNumber || '',
            remarks: r.remarks || '',
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'vehicle_expense') {
      const rows = await db
        .select()
        .from(vehicleExpenses)
        .where(eq(vehicleExpenses.companyId, cid))
        .orderBy(desc(vehicleExpenses.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.expenseDate} · ${r.category} (₹${r.amount})`,
          standardValues: {
            expenseDate: r.expenseDate,
            vehicleId: r.vehicleId ? String(r.vehicleId) : '',
            category: r.category,
            amount: Number(r.amount || 0),
            paymentMode: r.paymentMode,
            accountName: r.accountName,
            referenceNumber: r.referenceNumber || '',
            remarks: r.remarks || '',
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'purchase_bill') {
      const rows = await db
        .select()
        .from(purchaseBills)
        .where(eq(purchaseBills.companyId, cid))
        .orderBy(desc(purchaseBills.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.billNumber} · ${r.vendorBillNo} (₹${r.totalAmount})`,
          standardValues: {
            billNumber: r.billNumber,
            vendorBillNo: r.vendorBillNo,
            billDate: r.billDate,
            dueDate: r.dueDate,
            supplierId: r.supplierId ? String(r.supplierId) : '',
            vehicleId: r.vehicleId ? String(r.vehicleId) : '',
            gstMode: r.gstMode,
            subtotal: Number(r.subtotal || 0),
            otherCharges: Number(r.otherCharges || 0),
            totalAmount: Number(r.totalAmount || 0),
            tdsRate: Number(r.tdsRate || 0),
            netPayable: Number(r.netPayable || 0),
            remarks: r.remarks || '',
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'voucher_entry') {
      const rows = await db
        .select()
        .from(vouchers)
        .where(eq(vouchers.companyId, cid))
        .orderBy(desc(vouchers.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.voucherNumber} · ${r.voucherType} (₹${r.totalDebit})`,
          standardValues: {
            voucherNumber: r.voucherNumber,
            voucherType: r.voucherType,
            voucherDate: r.voucherDate,
            supplierId: r.supplierId ? String(r.supplierId) : '',
            customerId: r.customerId ? String(r.customerId) : '',
            referenceNo: r.referenceNo || '',
            chequeNo: r.chequeNo || '',
            narration: r.narration,
            totalDebit: Number(r.totalDebit || 0),
            totalCredit: Number(r.totalCredit || 0),
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'chart_of_accounts') {
      const rows = await db
        .select()
        .from(accounts)
        .where(eq(accounts.companyId, cid))
        .orderBy(desc(accounts.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.code} — ${r.accountName}`,
          standardValues: {
            code: r.code,
            accountName: r.accountName,
            accountGroup: r.accountGroup,
            subType: r.subType,
            openingBalance: Number(r.openingBalance || 0),
            openingSide: r.openingSide,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'vehicle_master') {
      const rows = await db
        .select()
        .from(vehicles)
        .where(eq(vehicles.companyId, cid))
        .orderBy(desc(vehicles.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.registrationNumber}${r.vehicleType ? ` · ${r.vehicleType}` : ''}`,
          standardValues: {
            registrationNumber: r.registrationNumber,
            vehicleType: r.vehicleType || '',
            chassisNumber: r.chassisNumber || '',
            engineNumber: r.engineNumber || '',
            capacityMt: r.capacityMt ? Number(r.capacityMt) : '',
            ownerName: r.ownerName || '',
            ownershipType: r.ownershipType || 'owned',
            fuelType: r.fuelType || 'diesel',
            fitnessExpiry: r.fitnessExpiry || '',
            insuranceExpiry: r.insuranceExpiry || '',
            permitExpiry: r.permitExpiry || '',
            pucExpiry: r.pucExpiry || '',
            fastagId: r.fastagId || '',
            status: r.status,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'driver_master') {
      const rows = await db
        .select()
        .from(drivers)
        .where(eq(drivers.companyId, cid))
        .orderBy(desc(drivers.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.fullName} (${r.mobile})`,
          standardValues: {
            fullName: r.fullName,
            fatherName: r.fatherName,
            mobile: r.mobile,
            address: r.address || '',
            licenceNumber: r.licenceNumber,
            licenceExpiry: r.licenceExpiry || '',
            joiningDate: r.joiningDate || '',
            salaryType: r.salaryType,
            salaryRate: Number(r.salaryRate || 0),
            assignedVehicleId: r.assignedVehicleId ? String(r.assignedVehicleId) : '',
            status: r.status,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'customer_master') {
      const rows = await db
        .select()
        .from(customers)
        .where(eq(customers.companyId, cid))
        .orderBy(desc(customers.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.customerName}${r.gstin ? ` (${r.gstin})` : ''}`,
          standardValues: {
            customerName: r.customerName,
            companyName: r.companyName,
            gstin: r.gstin || '',
            pan: r.pan || '',
            address: r.address || '',
            billingAddress: r.billingAddress || '',
            contactPerson: r.contactPerson || '',
            mobile: r.mobile || '',
            email: r.email || '',
            paymentTermsDays: r.paymentTermsDays ?? 30,
            creditLimit: Number(r.creditLimit || 0),
            status: r.status,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'consignor_consignee') {
      const rows = await db
        .select()
        .from(consignorsConsignees)
        .where(eq(consignorsConsignees.companyId, cid))
        .orderBy(desc(consignorsConsignees.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.name} (${r.partyType})`,
          standardValues: {
            partyType: r.partyType,
            name: r.name,
            gstin: r.gstin || '',
            address: r.address || '',
            city: r.city || '',
            contactPerson: r.contactPerson || '',
            mobile: r.mobile || '',
            linkedCustomerId: r.linkedCustomerId ? String(r.linkedCustomerId) : '',
            billingMode: r.billingMode || 'billed_to_customer',
            status: r.status,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'supplier_master') {
      const rows = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.companyId, cid))
        .orderBy(desc(suppliers.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.supplierName} (${r.supplierType})`,
          standardValues: {
            supplierType: r.supplierType,
            supplierName: r.supplierName,
            gstin: r.gstin || '',
            address: r.address || '',
            contactPerson: r.contactPerson || '',
            mobile: r.mobile || '',
            email: r.email || '',
            paymentTermsDays: r.paymentTermsDays ?? 15,
            status: r.status,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'freight_rates') {
      const rows = await db
        .select()
        .from(freightRates)
        .where(eq(freightRates.companyId, cid))
        .orderBy(desc(freightRates.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.productName}: ${r.fromStation} -> ${r.toStation}`,
          standardValues: {
            customerId: String(r.customerId),
            productName: r.productName,
            fromStation: r.fromStation,
            toStation: r.toStation,
            rateBasis: r.rateBasis,
            rateAmount: Number(r.rateAmount || 0),
            driverSalaryRate: Number(r.driverSalaryRate || 0),
            effectiveFrom: r.effectiveFrom || '',
            status: r.status,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    if (moduleKey === 'reference_masters') {
      const rows = await db
        .select()
        .from(referenceMasters)
        .where(eq(referenceMasters.companyId, cid))
        .orderBy(desc(referenceMasters.id))
        .limit(8);
      return res.json(
        rows.map((r) => ({
          id: r.id,
          label: `${r.masterType}: ${r.name}`,
          standardValues: {
            masterType: r.masterType,
            name: r.name,
            code: r.code || '',
            status: r.status,
          },
          customFields: (r.customFields as Record<string, unknown>) || {},
        }))
      );
    }

    return res.json([]);
  } catch (error) {
    console.error('[FormConfig API] GET /sample-records/:moduleKey error:', error);
    res.status(500).json({ error: 'Failed to load sample records' });
  }
});

// ==================== GET TEMPLATES FOR A SINGLE MODULE ====================
formConfigRouter.get('/:moduleKey', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid, moduleKey);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isSystemPreset), asc(formConfigs.id));

    res.json(rows.map(formatTemplateRow));
  } catch (error) {
    console.error('[FormConfig API] GET /:moduleKey error:', error);
    res.status(500).json({ error: 'Failed to load module templates' });
  }
});

// ==================== CREATE / DUPLICATE CUSTOM LAYOUT ====================
const createTemplateSchema = z.object({
  moduleKey: z.string().refine(isValidModuleKey, 'Invalid module key'),
  name: z.string().trim().min(2, 'Layout name is required').max(100),
  description: z.string().trim().max(240).optional().nullable(),
  syncEditWithEntry: z.boolean().default(true),
  entryConfig: entryLayoutSchema,
  editConfig: entryLayoutSchema,
  printConfig: printLayoutSchema,
  listConfig: listLayoutSchema.optional(),
  activateImmediately: z.boolean().optional().default(false),
});

formConfigRouter.post('/', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const data = createTemplateSchema.parse(req.body);
    const modKey = data.moduleKey as ErpFormModuleKey;
    const rawEditConfig = data.syncEditWithEntry ? data.entryConfig : data.editConfig;
    const protectionCheck = validateProtectedFormTemplate(modKey, {
      entryConfig: data.entryConfig as EntryLayoutConfig,
      editConfig: rawEditConfig as EntryLayoutConfig,
      printConfig: data.printConfig as PrintLayoutConfig,
      syncEditWithEntry: data.syncEditWithEntry,
    });
    if (!protectionCheck.valid) {
      return res.status(400).json({ error: protectionCheck.error });
    }

    const normalizedEntry = applyCoreFieldProtections(data.entryConfig as EntryLayoutConfig, modKey);
    const normalizedEdit = applyCoreFieldProtections(rawEditConfig as EntryLayoutConfig, modKey);
    const normalizedPrint = applyCorePrintProtections(data.printConfig as PrintLayoutConfig, modKey);

    const slug = data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32);
    const templateKey = `custom_${slug || 'layout'}_${Date.now().toString(36)}`;
    const normalizedListConfig = mergeMissingListColumns(
      data.listConfig,
      modKey,
      normalizedEntry,
      normalizedEdit
    );

    const created = await db.transaction(async (tx) => {
      if (data.activateImmediately) {
        await tx
          .update(formConfigs)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, data.moduleKey)));
      }

      const [row] = await tx
        .insert(formConfigs)
        .values({
          companyId: cid,
          moduleKey: data.moduleKey,
          templateKey,
          name: data.name,
          description: data.description || 'Custom user layout',
          isSystemPreset: false,
          isActive: Boolean(data.activateImmediately),
          syncEditWithEntry: data.syncEditWithEntry,
          entryConfig: normalizedEntry as unknown as Record<string, unknown>,
          editConfig: (data.syncEditWithEntry ? normalizedEntry : normalizedEdit) as unknown as Record<string, unknown>,
          printConfig: normalizedPrint as unknown as Record<string, unknown>,
          listConfig: normalizedListConfig as unknown as Record<string, unknown>,
          createdBy: req.dbUser!.id,
        })
        .returning();
      return row;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'form_config',
      entityId: created.id,
      summary: `Created custom form layout "${created.name}" for ${created.moduleKey}`,
    });

    res.status(201).json(formatTemplateRow(created));
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid form configuration payload' });
    }
    console.error('[FormConfig API] POST / error:', error);
    res.status(500).json({ error: 'Failed to save custom form layout' });
  }
});

// ==================== UPDATE EXISTING TEMPLATE ====================
const updateTemplateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(240).optional().nullable(),
  syncEditWithEntry: z.boolean().optional(),
  entryConfig: entryLayoutSchema,
  editConfig: entryLayoutSchema,
  printConfig: printLayoutSchema,
  listConfig: listLayoutSchema.optional(),
});

formConfigRouter.put('/:id', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid layout ID' });
    const cid = req.companyId!;
    const data = updateTemplateSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Form layout not found' });

    const modKey = isValidModuleKey(existing.moduleKey) ? existing.moduleKey : 'loading';
    const syncEdit = data.syncEditWithEntry ?? existing.syncEditWithEntry;
    const rawEditConfig = syncEdit ? data.entryConfig : data.editConfig;
    const protectionCheck = validateProtectedFormTemplate(modKey, {
      entryConfig: data.entryConfig as EntryLayoutConfig,
      editConfig: rawEditConfig as EntryLayoutConfig,
      printConfig: data.printConfig as PrintLayoutConfig,
      syncEditWithEntry: syncEdit,
    });
    if (!protectionCheck.valid) {
      return res.status(400).json({ error: protectionCheck.error });
    }

    const normalizedEntry = applyCoreFieldProtections(data.entryConfig as EntryLayoutConfig, modKey);
    const normalizedEdit = applyCoreFieldProtections(rawEditConfig as EntryLayoutConfig, modKey);
    const normalizedPrint = applyCorePrintProtections(data.printConfig as PrintLayoutConfig, modKey);

    const nextListConfig = mergeMissingListColumns(
      (data.listConfig ?? existing.listConfig) as ListLayoutConfig | null | undefined,
      modKey,
      normalizedEntry,
      normalizedEdit
    ) as unknown as Record<string, unknown>;

    const [updated] = await db
      .update(formConfigs)
      .set({
        name: existing.isSystemPreset ? existing.name : data.name || existing.name,
        description: data.description !== undefined ? data.description : existing.description,
        syncEditWithEntry: syncEdit,
        entryConfig: normalizedEntry as unknown as Record<string, unknown>,
        editConfig: (syncEdit ? normalizedEntry : normalizedEdit) as unknown as Record<string, unknown>,
        printConfig: normalizedPrint as unknown as Record<string, unknown>,
        listConfig: nextListConfig,
        updatedAt: new Date(),
      })
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'form_config',
      entityId: updated.id,
      summary: `Updated form & print configuration "${updated.name}" (${updated.moduleKey})`,
    });

    res.json(formatTemplateRow(updated));
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid form configuration update' });
    }
    console.error('[FormConfig API] PUT /:id error:', error);
    res.status(500).json({ error: 'Failed to update form configuration' });
  }
});

// ==================== APPLY / SWITCH ACTIVE LAYOUT ====================
formConfigRouter.post('/:id/apply', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid layout ID' });
    const cid = req.companyId!;

    const [target] = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .limit(1);

    if (!target) return res.status(404).json({ error: 'Target form layout not found' });

    const updated = await db.transaction(async (tx) => {
      await tx
        .update(formConfigs)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, target.moduleKey)));

      const [activeRow] = await tx
        .update(formConfigs)
        .set({ isActive: true, updatedAt: new Date() })
        .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
        .returning();

      return activeRow;
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'APPLY_LAYOUT',
      entityType: 'form_config',
      entityId: updated.id,
      summary: `Applied "${updated.name}" as active layout for ${updated.moduleKey}`,
    });

    res.json(formatTemplateRow(updated));
  } catch (error) {
    console.error('[FormConfig API] POST /:id/apply error:', error);
    res.status(500).json({ error: 'Failed to apply selected form layout' });
  }
});

// ==================== RESET MODULE PRESETS TO FACTORY DEFAULTS ====================
formConfigRouter.post('/:moduleKey/reset', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    const templateKey = typeof req.body?.templateKey === 'string' ? req.body.templateKey : null;
    const defs = buildDefaultTemplatesForModule(moduleKey);

    await ensureModuleSystemPresets(cid, moduleKey);

    await db.transaction(async (tx) => {
      const targets = templateKey
        ? defs.filter((d) => d.templateKey === templateKey)
        : defs;

      if (!templateKey) {
        await tx
          .update(formConfigs)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)));
      }

      for (const def of targets) {
        await tx
          .update(formConfigs)
          .set({
            name: def.name,
            description: def.description,
            syncEditWithEntry: def.syncEditWithEntry,
            entryConfig: cloneDeep(def.entryConfig) as unknown as Record<string, unknown>,
            editConfig: cloneDeep(def.editConfig) as unknown as Record<string, unknown>,
            printConfig: cloneDeep(def.printConfig) as unknown as Record<string, unknown>,
            listConfig: cloneDeep(def.listConfig) as unknown as Record<string, unknown>,
            ...(templateKey ? {} : { isActive: def.isDefaultActive }),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(formConfigs.companyId, cid),
              eq(formConfigs.moduleKey, moduleKey),
              eq(formConfigs.templateKey, def.templateKey)
            )
          );
      }
    });

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isSystemPreset), asc(formConfigs.id));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'RESET',
      entityType: 'form_config',
      summary: `Reset ${templateKey || 'all system'} layout(s) for ${moduleKey} to factory default`,
    });

    res.json(rows.map(formatTemplateRow));
  } catch (error) {
    console.error('[FormConfig API] POST /:moduleKey/reset error:', error);
    res.status(500).json({ error: 'Failed to reset module form configuration' });
  }
});

// ==================== DELETE NON-ACTIVE CUSTOM LAYOUT ====================
formConfigRouter.delete('/:id', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid layout ID' });
    const cid = req.companyId!;

    const [existing] = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Form layout not found' });
    if (existing.isSystemPreset) {
      return res.status(400).json({ error: 'System preset layouts cannot be deleted. Use Reset to Default instead.' });
    }
    if (existing.isActive) {
      return res.status(400).json({ error: 'Cannot delete the currently active layout. Apply another layout first.' });
    }

    await db
      .delete(formConfigs)
      .where(and(eq(formConfigs.id, id), eq(formConfigs.companyId, cid)));

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'form_config',
      entityId: id,
      summary: `Deleted custom layout "${existing.name}" (${existing.moduleKey})`,
    });

    res.json({ deletedId: id });
  } catch (error) {
    console.error('[FormConfig API] DELETE /:id error:', error);
    res.status(500).json({ error: 'Failed to delete custom layout' });
  }
});

// ==================== UPDATE / RESET LIST TABLE COLUMNS FROM ANY MODULE PAGE ====================
formConfigRouter.put('/list/:moduleKey', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    const parsed = listLayoutSchema.parse(req.body);
    await ensureModuleSystemPresets(cid, moduleKey);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isActive), asc(formConfigs.id));

    const target = rows.find((r) => r.isActive) || rows.find((r) => r.templateKey === 'current') || rows[0];
    if (!target) {
      return res.status(404).json({ error: 'Module layout not found' });
    }

    const normalized = mergeMissingListColumns(
      parsed,
      moduleKey,
      target.entryConfig as unknown as EntryLayoutConfig,
      target.editConfig as unknown as EntryLayoutConfig
    );
    const [updated] = await db
      .update(formConfigs)
      .set({
        listConfig: normalized as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(and(eq(formConfigs.id, target.id), eq(formConfigs.companyId, cid)))
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE_LIST_COLUMNS',
      entityType: 'form_config',
      entityId: updated.id,
      summary: `Customized list table columns for ${moduleKey}`,
    });

    res.json(formatTemplateRow(updated));
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid list columns payload' });
    }
    console.error('[FormConfig API] PUT /list/:moduleKey error:', error);
    res.status(500).json({ error: 'Failed to save list column preferences' });
  }
});

formConfigRouter.post('/list/:moduleKey/reset', requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const moduleKey = String(req.params.moduleKey);
    if (!isValidModuleKey(moduleKey)) {
      return res.status(400).json({ error: 'Unsupported ERP form module key' });
    }
    const cid = req.companyId!;
    await ensureModuleSystemPresets(cid, moduleKey);

    const rows = await db
      .select()
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, cid), eq(formConfigs.moduleKey, moduleKey)))
      .orderBy(desc(formConfigs.isActive), asc(formConfigs.id));

    const target = rows.find((r) => r.isActive) || rows.find((r) => r.templateKey === 'current') || rows[0];
    if (!target) {
      return res.status(404).json({ error: 'Module layout not found' });
    }

    const defaultList = mergeMissingListColumns(
      buildDefaultListConfig(moduleKey),
      moduleKey,
      target.entryConfig as unknown as EntryLayoutConfig,
      target.editConfig as unknown as EntryLayoutConfig
    );
    const [updated] = await db
      .update(formConfigs)
      .set({
        listConfig: defaultList as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(and(eq(formConfigs.id, target.id), eq(formConfigs.companyId, cid)))
      .returning();

    res.json(formatTemplateRow(updated));
  } catch (error) {
    console.error('[FormConfig API] POST /list/:moduleKey/reset error:', error);
    res.status(500).json({ error: 'Failed to reset list column preferences' });
  }
});
