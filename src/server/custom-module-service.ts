import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  consignorsConsignees,
  customModuleAttachments,
  customModuleChildRows,
  customModuleChildTables,
  customModuleFields,
  customModulePermissions,
  customModuleRecords,
  customModules,
  customers,
  dieselEntries,
  drivers,
  formConfigs,
  freightRates,
  lrs,
  suppliers,
  vehicleOwners,
  vehicles,
} from '../db/schema.ts';
import { ConflictError } from '../db/erp-repo.ts';
import { AuthRequest } from '../middleware/auth.ts';
import { isCompanyOwnerRole } from '../shared/erp-types.ts';
import {
  BUILTIN_LOOKUP_SOURCES,
  CustomChildTableColumn,
  CustomFieldType,
  CustomModuleAttachmentMeta,
  CustomModuleChildRowItem,
  CustomModuleChildTableDef,
  CustomModuleFieldDef,
  CustomModuleListConfig,
  CustomModulePermissionSet,
  FieldVisibilityConfig,
  LookupFieldConfig,
  LookupOptionItem,
  LookupSourceOptionMeta,
  LookupTargetSource,
} from '../shared/dev-tools-types.ts';
import {
  evaluateVisibilityRules,
  recomputeParentFormulas,
  recomputeRowFormulas,
} from '../shared/formula-engine.ts';

export function isCompanyOwnerRequest(req: AuthRequest): boolean {
  return isCompanyOwnerRole(req.activeRole, req.dbUser?.isSuperAdmin);
}

export function slugifyModuleKey(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 44);
  if (!cleaned) return 'custom_module';
  return /^[a-z]/.test(cleaned) ? cleaned : `m_${cleaned}`;
}

export function slugifyFieldKey(input: string): string {
  const words = input
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'field_1';
  const camel = words
    .map((w, idx) =>
      idx === 0
        ? w.toLowerCase()
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    )
    .join('')
    .slice(0, 44);
  return /^[a-zA-Z]/.test(camel) ? camel : `f_${camel}`;
}

export function slugifyTableKey(input: string): string {
  const camel = slugifyFieldKey(input);
  return camel === 'field_1' ? 'line_items' : camel;
}

export async function ensureUniqueModuleKey(
  companyId: number,
  desiredKey: string,
  excludeModuleId?: number
): Promise<string> {
  const base = slugifyModuleKey(desiredKey);
  const existing = await db
    .select({ id: customModules.id, moduleKey: customModules.moduleKey })
    .from(customModules)
    .where(eq(customModules.companyId, companyId));

  const used = new Set(
    existing
      .filter((r) => r.id !== excludeModuleId)
      .map((r) => r.moduleKey.toLowerCase())
  );
  if (!used.has(base.toLowerCase())) return base;
  let counter = 2;
  while (used.has(`${base}_${counter}`.toLowerCase())) {
    counter++;
  }
  return `${base}_${counter}`;
}

export function buildDefaultListConfigForFields(
  fields: Array<{
    fieldKey: string;
    label: string;
    showInList: boolean;
    sortOrder: number;
    status?: string;
  }>
): CustomModuleListConfig {
  const cols = [
    {
      key: 'recordNumber',
      label: 'Record No.',
      visible: true,
      order: 1,
      lockedVisible: true,
    },
    ...fields
      .filter((f) => (f.status ?? 'active') === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((f, idx) => ({
        key: f.fieldKey,
        label: f.label,
        visible: f.showInList,
        order: idx + 2,
      })),
    {
      key: 'status',
      label: 'Status',
      visible: true,
      order: fields.length + 2,
    },
  ];
  return { columns: cols };
}

export function syncListConfigWithFields(
  existingListConfig: CustomModuleListConfig | null | undefined,
  fields: Array<{
    fieldKey: string;
    label: string;
    showInList: boolean;
    sortOrder: number;
    status?: string;
  }>
): CustomModuleListConfig {
  const activeFields = fields
    .filter((f) => (f.status ?? 'active') === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (!existingListConfig || !Array.isArray(existingListConfig.columns) || existingListConfig.columns.length === 0) {
    return buildDefaultListConfigForFields(activeFields);
  }

  const activeFieldMap = new Map(activeFields.map((f) => [f.fieldKey, f]));
  const kept: CustomModuleListConfig['columns'] = [];
  const seen = new Set<string>();

  for (const col of [...existingListConfig.columns].sort((a, b) => a.order - b.order)) {
    if (col.key === 'recordNumber') {
      kept.push({ ...col, label: col.label || 'Record No.', visible: true, lockedVisible: true });
      seen.add('recordNumber');
    } else if (col.key === 'status') {
      kept.push({ ...col, label: col.label || 'Status' });
      seen.add('status');
    } else if (activeFieldMap.has(col.key)) {
      const f = activeFieldMap.get(col.key)!;
      kept.push({
        ...col,
        label: f.label,
        visible: col.visible,
      });
      seen.add(col.key);
    }
  }

  if (!seen.has('recordNumber')) {
    kept.unshift({ key: 'recordNumber', label: 'Record No.', visible: true, order: 1, lockedVisible: true });
  }
  for (const f of activeFields) {
    if (!seen.has(f.fieldKey)) {
      kept.push({
        key: f.fieldKey,
        label: f.label,
        visible: f.showInList,
        order: kept.length + 1,
      });
    }
  }
  if (!seen.has('status')) {
    kept.push({ key: 'status', label: 'Status', visible: true, order: kept.length + 1 });
  }

  return {
    columns: kept.map((c, idx) => ({ ...c, order: idx + 1 })),
  };
}

export async function loadChildTablesForModules(
  companyId: number,
  moduleIds: number[],
  includeArchived = false
): Promise<CustomModuleChildTableDef[]> {
  if (moduleIds.length === 0) return [];
  const rows = await db
    .select()
    .from(customModuleChildTables)
    .where(
      and(
        eq(customModuleChildTables.companyId, companyId),
        inArray(customModuleChildTables.moduleId, moduleIds)
      )
    )
    .orderBy(asc(customModuleChildTables.sortOrder), asc(customModuleChildTables.id));

  return rows
    .filter((r) => includeArchived || r.status === 'active')
    .map((r) => ({
      id: r.id,
      companyId: r.companyId,
      moduleId: r.moduleId,
      tableKey: r.tableKey,
      title: r.title,
      description: r.description,
      sortOrder: r.sortOrder,
      minRows: r.minRows,
      maxRows: r.maxRows,
      columns: (Array.isArray(r.columns) ? r.columns : []) as unknown as CustomChildTableColumn[],
      showInEntry: r.showInEntry,
      showInPrint: r.showInPrint,
      status: (r.status as 'active' | 'archived') || 'active',
      createdAt: r.createdAt?.toISOString(),
      updatedAt: r.updatedAt?.toISOString(),
    }));
}

export async function loadRecordDetailsHydration(
  companyId: number,
  moduleId: number,
  fields: Array<{ fieldKey: string; fieldType: string }>,
  childTables: CustomModuleChildTableDef[],
  records: Array<{ id: number; data: Record<string, unknown> }>
): Promise<{
  childRowsMap: Map<number, Record<string, CustomModuleChildRowItem[]>>;
  attachmentsMap: Map<number, Record<string, CustomModuleAttachmentMeta>>;
}> {
  const childRowsMap = new Map<number, Record<string, CustomModuleChildRowItem[]>>();
  const attachmentsMap = new Map<number, Record<string, CustomModuleAttachmentMeta>>();
  if (records.length === 0) return { childRowsMap, attachmentsMap };

  const recordIds = records.map((r) => r.id);
  for (const r of records) {
    childRowsMap.set(r.id, {});
    attachmentsMap.set(r.id, {});
  }

  // Load child rows
  if (childTables.length > 0) {
    const rawChildRows = await db
      .select()
      .from(customModuleChildRows)
      .where(
        and(
          eq(customModuleChildRows.companyId, companyId),
          eq(customModuleChildRows.moduleId, moduleId),
          inArray(customModuleChildRows.recordId, recordIds)
        )
      )
      .orderBy(asc(customModuleChildRows.rowOrder), asc(customModuleChildRows.id));

    for (const cr of rawChildRows) {
      const recMap = childRowsMap.get(cr.recordId);
      if (!recMap) continue;
      if (!recMap[cr.tableKey]) recMap[cr.tableKey] = [];
      recMap[cr.tableKey].push({
        id: cr.id,
        rowOrder: cr.rowOrder,
        data: (cr.data || {}) as Record<string, unknown>,
      });
    }
  }

  // Load attachment metadata (without base64 payload)
  const attachmentFieldKeys = fields
    .filter((f) => f.fieldType === 'attachment')
    .map((f) => f.fieldKey);
  if (attachmentFieldKeys.length > 0) {
    const attIds = new Set<number>();
    for (const r of records) {
      for (const fk of attachmentFieldKeys) {
        const val = r.data?.[fk];
        const num = Number(val);
        if (Number.isInteger(num) && num > 0) attIds.add(num);
      }
    }

    const attRows = await db
      .select({
        id: customModuleAttachments.id,
        moduleId: customModuleAttachments.moduleId,
        recordId: customModuleAttachments.recordId,
        fieldKey: customModuleAttachments.fieldKey,
        fileName: customModuleAttachments.fileName,
        mimeType: customModuleAttachments.mimeType,
        sizeBytes: customModuleAttachments.sizeBytes,
        uploadedBy: customModuleAttachments.uploadedBy,
        createdAt: customModuleAttachments.createdAt,
      })
      .from(customModuleAttachments)
      .where(
        and(
          eq(customModuleAttachments.companyId, companyId),
          eq(customModuleAttachments.moduleId, moduleId),
          inArray(customModuleAttachments.recordId, recordIds)
        )
      );

    const byAttId = new Map<number, CustomModuleAttachmentMeta>();
    for (const a of attRows) {
      const meta: CustomModuleAttachmentMeta = {
        id: a.id,
        moduleId: a.moduleId,
        recordId: a.recordId,
        fieldKey: a.fieldKey,
        fileName: a.fileName,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        uploadedBy: a.uploadedBy,
        createdAt: a.createdAt.toISOString(),
      };
      byAttId.set(a.id, meta);
      if (a.recordId && attachmentsMap.has(a.recordId)) {
        attachmentsMap.get(a.recordId)![a.fieldKey] = meta;
      }
    }

    // Also hydrate any attachment referenced in record.data by ID
    for (const r of records) {
      const map = attachmentsMap.get(r.id)!;
      for (const fk of attachmentFieldKeys) {
        const num = Number(r.data?.[fk]);
        if (Number.isInteger(num) && num > 0 && byAttId.has(num) && !map[fk]) {
          map[fk] = byAttId.get(num)!;
        }
      }
    }
  }

  return { childRowsMap, attachmentsMap };
}

const LOOKUP_SOURCE_TO_BUILTIN_MOD: Record<string, string[]> = {
  vehicles: ['vehicle_master'],
  drivers: ['driver_master'],
  customers: ['customer_master'],
  consignors_consignees: ['consignor_consignee'],
  suppliers: ['supplier_master'],
  lrs: ['loading', 'lr_entry'],
  diesel_entries: ['diesel_entry'],
  freight_rates: ['freight_rates'],
  accounts: ['chart_of_accounts'],
};

export async function getLookupSourcesForCompany(
  companyId: number,
  excludeModuleId?: number
): Promise<LookupSourceOptionMeta[]> {
  const [customMods, activeBuiltinConfigs] = await Promise.all([
    db
      .select()
      .from(customModules)
      .where(eq(customModules.companyId, companyId))
      .orderBy(asc(customModules.name)),
    db
      .select({
        moduleKey: formConfigs.moduleKey,
        entryConfig: formConfigs.entryConfig,
      })
      .from(formConfigs)
      .where(and(eq(formConfigs.companyId, companyId), eq(formConfigs.isActive, true))),
  ]);

  // Collect custom fields (cf_*) defined on built-in modules so ANY lookup can auto-fetch them too
  const extraBuiltinSourceFields = new Map<string, Array<{ key: string; label: string }>>();
  for (const cfg of activeBuiltinConfigs) {
    const entry = cfg.entryConfig as { fields?: Array<{ key: string; label: string; isCustom?: boolean; fieldType?: string }> } | null;
    if (!entry?.fields) continue;
    for (const f of entry.fields) {
      if ((f.isCustom || f.key.startsWith('cf_')) && f.fieldType !== 'attachment') {
        const list = extraBuiltinSourceFields.get(cfg.moduleKey) || [];
        if (!list.some((x) => x.key === f.key)) {
          list.push({ key: f.key, label: `${f.label} (Custom)` });
          extraBuiltinSourceFields.set(cfg.moduleKey, list);
        }
      }
    }
  }

  const enrichedBuiltins: LookupSourceOptionMeta[] = BUILTIN_LOOKUP_SOURCES.map((src) => {
    const modKeys = LOOKUP_SOURCE_TO_BUILTIN_MOD[src.sourceKey] || [];
    const extras: Array<{ key: string; label: string }> = [];
    const seen = new Set(src.autoFillSourceFields.map((x) => x.key));
    for (const mk of modKeys) {
      for (const cf of extraBuiltinSourceFields.get(mk) || []) {
        if (!seen.has(cf.key)) {
          seen.add(cf.key);
          extras.push(cf);
        }
      }
    }
    return extras.length > 0
      ? { ...src, autoFillSourceFields: [...src.autoFillSourceFields, ...extras] }
      : src;
  });

  const customIds = customMods
    .filter((m) => m.id !== excludeModuleId && m.status !== 'archived')
    .map((m) => m.id);

  const customFields =
    customIds.length > 0
      ? await db
          .select()
          .from(customModuleFields)
          .where(
            and(
              eq(customModuleFields.companyId, companyId),
              inArray(customModuleFields.moduleId, customIds),
              eq(customModuleFields.status, 'active')
            )
          )
          .orderBy(asc(customModuleFields.sortOrder))
      : [];

  const customMetas: LookupSourceOptionMeta[] = customMods
    .filter((m) => m.id !== excludeModuleId && m.status !== 'archived')
    .map((m) => {
      const mFields = customFields.filter((f) => f.moduleId === m.id);
      const displayFields = [
        { key: 'recordNumber', label: 'Record Number' },
        ...mFields
          .filter(
            (f) =>
              f.fieldType !== 'textarea' &&
              f.fieldType !== 'lookup' &&
              f.fieldType !== 'attachment' &&
              f.fieldType !== 'section_header' &&
              f.fieldType !== 'divider' &&
              f.fieldType !== 'info_note'
          )
          .map((f) => ({ key: f.fieldKey, label: f.label })),
      ];
      const autoFillSourceFields = [
        { key: 'recordNumber', label: 'Record Number' },
        { key: 'status', label: 'Status' },
        ...mFields
          .filter(
            (f) =>
              f.fieldType !== 'attachment' &&
              f.fieldType !== 'section_header' &&
              f.fieldType !== 'divider' &&
              f.fieldType !== 'info_note'
          )
          .map((f) => ({ key: f.fieldKey, label: f.label })),
      ];
      return {
        sourceKey: `custom:${m.moduleKey}` as LookupTargetSource,
        label: `${m.name} (Custom Module)`,
        category: 'Custom Module',
        displayFields,
        autoFillSourceFields,
      };
    });

  return [...enrichedBuiltins, ...customMetas];
}

function mergeCustomFieldsIntoMap(
  target: Record<string, string>,
  customFields: Record<string, unknown> | null | undefined
) {
  if (!customFields || typeof customFields !== 'object') return;
  for (const [k, v] of Object.entries(customFields)) {
    if (v === null || v === undefined) continue;
    target[k] = Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}

export async function getLookupOptionsForSource(
  companyId: number,
  sourceKey: LookupTargetSource | string,
  displayField?: string
): Promise<LookupOptionItem[]> {
  if (sourceKey === 'vehicles') {
    const [vehRows, drvRows, recentLrs] = await Promise.all([
      db
        .select()
        .from(vehicles)
        .where(eq(vehicles.companyId, companyId))
        .orderBy(asc(vehicles.registrationNumber)),
      db.select().from(drivers).where(eq(drivers.companyId, companyId)),
      db
        .select({
          id: lrs.id,
          vehicleId: lrs.vehicleId,
          lrNumber: lrs.lrNumber,
          loadingStation: lrs.loadingStation,
          destinationStation: lrs.destinationStation,
          productName: lrs.productName,
        })
        .from(lrs)
        .where(eq(lrs.companyId, companyId))
        .orderBy(desc(lrs.lrDate), desc(lrs.id)),
    ]);
    const drvByVehicle = new Map<number, typeof drivers.$inferSelect>();
    for (const d of drvRows) {
      if (d.assignedVehicleId && !drvByVehicle.has(d.assignedVehicleId)) {
        drvByVehicle.set(d.assignedVehicleId, d);
      }
    }
    const latestLrByVehicle = new Map<number, (typeof recentLrs)[number]>();
    for (const r of recentLrs) {
      if (!latestLrByVehicle.has(r.vehicleId)) {
        latestLrByVehicle.set(r.vehicleId, r);
      }
    }
    return vehRows.map((v) => {
      const drv = drvByVehicle.get(v.id);
      const latestLr = latestLrByVehicle.get(v.id);
      const fields: Record<string, string> = {
        registrationNumber: v.registrationNumber,
        vehicleType: v.vehicleType,
        ownershipType: v.ownershipType,
        ownerName: v.ownerName,
        capacityMt: String(v.capacityMt ?? '0'),
        fastagId: v.fastagId || '',
        fastagBank: v.fastagBank || '',
        fuelType: v.fuelType,
        insuranceExpiry: v.insuranceExpiry || '',
        fitnessExpiry: v.fitnessExpiry || '',
        permitExpiry: v.permitExpiry || '',
        status: v.status,
        assignedDriverId: drv ? String(drv.id) : '',
        assignedDriverName: drv ? drv.fullName : '',
        assignedDriverMobile: drv ? drv.mobile : '',
        assignedDriverLicence: drv ? drv.licenceNumber : '',
        latestLrId: latestLr ? String(latestLr.id) : '',
        latestLrNumber: latestLr ? latestLr.lrNumber : '',
        latestLrRoute: latestLr ? `${latestLr.loadingStation} → ${latestLr.destinationStation}` : '',
        latestLrProduct: latestLr ? latestLr.productName : '',
      };
      mergeCustomFieldsIntoMap(fields, v.customFields);
      const primary = (displayField && fields[displayField]) || v.registrationNumber;
      const subParts = [v.vehicleType, v.ownerName, drv ? `Driver: ${drv.fullName}` : '']
        .filter(Boolean)
        .join(' · ');
      return {
        value: String(v.id),
        label: primary,
        subLabel: subParts,
        fields,
      };
    });
  }

  if (sourceKey === 'drivers') {
    const [drvRows, vehRows] = await Promise.all([
      db
        .select()
        .from(drivers)
        .where(eq(drivers.companyId, companyId))
        .orderBy(asc(drivers.fullName)),
      db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
    ]);
    const vehMap = new Map(vehRows.map((v) => [v.id, v]));
    return drvRows.map((d) => {
      const veh = d.assignedVehicleId ? vehMap.get(d.assignedVehicleId) : undefined;
      const fullWithFather = `${d.fullName} S/o ${d.fatherName}`;
      const fields: Record<string, string> = {
        fullName: d.fullName,
        fatherName: d.fatherName,
        mobile: d.mobile,
        licenceNumber: d.licenceNumber,
        licenceExpiry: d.licenceExpiry || '',
        salaryType: d.salaryType,
        salaryRate: String(d.salaryRate ?? '0'),
        assignedVehicleId: d.assignedVehicleId ? String(d.assignedVehicleId) : '',
        assignedVehicleNumber: veh?.registrationNumber || '',
        status: d.status,
      };
      mergeCustomFieldsIntoMap(fields, d.customFields);
      const primary =
        displayField === 'licenceNumber'
          ? d.licenceNumber
          : displayField === 'mobile'
          ? d.mobile
          : (displayField && fields[displayField]) || fullWithFather;
      return {
        value: String(d.id),
        label: primary,
        subLabel: `DL: ${d.licenceNumber} · ${d.mobile}${veh ? ` · ${veh.registrationNumber}` : ''}`,
        fields,
      };
    });
  }

  if (sourceKey === 'customers') {
    const rows = await db
      .select()
      .from(customers)
      .where(eq(customers.companyId, companyId))
      .orderBy(asc(customers.customerName));
    return rows.map((c) => {
      const fields: Record<string, string> = {
        customerName: c.customerName,
        companyName: c.companyName,
        gstin: c.gstin || '',
        pan: c.pan || '',
        mobile: c.mobile,
        email: c.email || '',
        contactPerson: c.contactPerson || '',
        billingAddress: c.billingAddress || '',
        address: c.address || '',
        paymentTermsDays: String(c.paymentTermsDays ?? 30),
        creditLimit: String(c.creditLimit ?? '0'),
      };
      mergeCustomFieldsIntoMap(fields, c.customFields);
      const primary = (displayField && fields[displayField]) || c.customerName;
      return {
        value: String(c.id),
        label: primary,
        subLabel: [c.companyName !== primary ? c.companyName : '', c.gstin || '', c.mobile]
          .filter(Boolean)
          .join(' · '),
        fields,
      };
    });
  }

  if (sourceKey === 'consignors_consignees') {
    const [rows, custRows] = await Promise.all([
      db
        .select()
        .from(consignorsConsignees)
        .where(eq(consignorsConsignees.companyId, companyId))
        .orderBy(asc(consignorsConsignees.name)),
      db.select().from(customers).where(eq(customers.companyId, companyId)),
    ]);
    const custMap = new Map(custRows.map((c) => [c.id, c]));
    return rows.map((p) => {
      const linkedCust = p.linkedCustomerId ? custMap.get(p.linkedCustomerId) : undefined;
      const fields: Record<string, string> = {
        name: p.name,
        partyType: p.partyType,
        city: p.city || '',
        gstin: p.gstin || '',
        contactPerson: p.contactPerson || '',
        mobile: p.mobile || '',
        address: p.address || '',
        linkedCustomerId: p.linkedCustomerId ? String(p.linkedCustomerId) : '',
        linkedCustomerName: linkedCust?.customerName || '',
        linkedCustomerGstin: linkedCust?.gstin || '',
      };
      mergeCustomFieldsIntoMap(fields, p.customFields);
      const primary = (displayField && fields[displayField]) || p.name;
      return {
        value: String(p.id),
        label: primary,
        subLabel: [p.partyType.toUpperCase(), p.city, p.gstin].filter(Boolean).join(' · '),
        fields,
      };
    });
  }

  if (sourceKey === 'suppliers') {
    const rows = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.companyId, companyId))
      .orderBy(asc(suppliers.supplierName));
    return rows.map((s) => {
      const fields: Record<string, string> = {
        supplierName: s.supplierName,
        supplierType: s.supplierType,
        mobile: s.mobile,
        email: s.email || '',
        contactPerson: s.contactPerson || '',
        gstin: s.gstin || '',
        address: s.address || '',
        paymentTermsDays: String(s.paymentTermsDays ?? 15),
      };
      mergeCustomFieldsIntoMap(fields, s.customFields);
      const primary = (displayField && fields[displayField]) || s.supplierName;
      return {
        value: String(s.id),
        label: primary,
        subLabel: [s.supplierType.replace('_', ' '), s.mobile, s.gstin].filter(Boolean).join(' · '),
        fields,
      };
    });
  }

  if (sourceKey === 'vehicle_owners') {
    const rows = await db
      .select()
      .from(vehicleOwners)
      .where(eq(vehicleOwners.companyId, companyId))
      .orderBy(asc(vehicleOwners.ownerName));
    return rows.map((o) => {
      const fields: Record<string, string> = {
        ownerName: o.ownerName,
        companyName: o.companyName || '',
        ownershipType: o.ownershipType,
        pan: o.pan || '',
        gstin: o.gstin || '',
        tdsRate: String(o.tdsRate ?? '1.00'),
        commissionRate: String(o.commissionRate ?? '0.00'),
        mobile: o.mobile,
        city: o.city || '',
      };
      const primary = (displayField && fields[displayField]) || o.ownerName;
      return {
        value: String(o.id),
        label: primary,
        subLabel: [o.companyName, o.pan, o.mobile].filter(Boolean).join(' · '),
        fields,
      };
    });
  }

  if (sourceKey === 'freight_rates') {
    const [rows, custRows] = await Promise.all([
      db
        .select()
        .from(freightRates)
        .where(eq(freightRates.companyId, companyId))
        .orderBy(asc(freightRates.productName)),
      db.select().from(customers).where(eq(customers.companyId, companyId)),
    ]);
    const custMap = new Map(custRows.map((c) => [c.id, c]));
    return rows.map((r) => {
      const cust = custMap.get(r.customerId);
      const laneLabel = `${r.productName}: ${r.fromStation} → ${r.toStation}`;
      const fields: Record<string, string> = {
        laneLabel,
        customerId: String(r.customerId),
        customerName: cust?.customerName || '',
        productName: r.productName,
        fromStation: r.fromStation,
        toStation: r.toStation,
        rateBasis: r.rateBasis,
        rateAmount: String(r.rateAmount ?? '0'),
        driverSalaryRate: String(r.driverSalaryRate ?? '0'),
      };
      mergeCustomFieldsIntoMap(fields, r.customFields);
      const primary = (displayField && fields[displayField]) || laneLabel;
      return {
        value: String(r.id),
        label: primary,
        subLabel: [cust?.customerName, `₹${r.rateAmount} (${r.rateBasis})`].filter(Boolean).join(' · '),
        fields,
      };
    });
  }

  if (sourceKey === 'lrs') {
    const [lrRows, vehRows, drvRows, custRows] = await Promise.all([
      db
        .select()
        .from(lrs)
        .where(eq(lrs.companyId, companyId))
        .orderBy(desc(lrs.lrDate), desc(lrs.id)),
      db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
      db.select().from(drivers).where(eq(drivers.companyId, companyId)),
      db.select().from(customers).where(eq(customers.companyId, companyId)),
    ]);
    const vehMap = new Map(vehRows.map((v) => [v.id, v]));
    const drvMap = new Map(drvRows.map((d) => [d.id, d]));
    const custMap = new Map(custRows.map((c) => [c.id, c]));
    return lrRows.map((r) => {
      const veh = vehMap.get(r.vehicleId);
      const drv = drvMap.get(r.driverId);
      const cust = custMap.get(r.customerId);
      const routeLabel = `${r.lrNumber} (${r.loadingStation} → ${r.destinationStation})`;
      const fields: Record<string, string> = {
        lrNumber: r.lrNumber,
        lrDate: r.lrDate,
        routeLabel,
        vehicleId: String(r.vehicleId),
        vehicleNumber: veh?.registrationNumber || '',
        driverId: String(r.driverId),
        driverName: drv?.fullName || '',
        customerId: String(r.customerId),
        customerName: cust?.customerName || '',
        productName: r.productName,
        loadingStation: r.loadingStation,
        destinationStation: r.destinationStation,
        netWeight: String(r.netWeight ?? '0'),
        totalFreight: String(r.totalFreight ?? '0'),
        unloadingStatus: r.unloadingStatus,
      };
      mergeCustomFieldsIntoMap(fields, r.customFields);
      const primary =
        displayField === 'productName'
          ? `${r.lrNumber} · ${r.productName}`
          : displayField === 'routeLabel'
          ? routeLabel
          : (displayField && fields[displayField]) || r.lrNumber;
      return {
        value: String(r.id),
        label: primary,
        subLabel: [
          r.lrDate,
          veh?.registrationNumber,
          drv?.fullName,
          cust?.customerName,
          `${r.loadingStation} → ${r.destinationStation}`,
        ]
          .filter(Boolean)
          .join(' · '),
        fields,
      };
    });
  }

  if (sourceKey === 'diesel_entries') {
    const [dRows, vehRows] = await Promise.all([
      db
        .select()
        .from(dieselEntries)
        .where(eq(dieselEntries.companyId, companyId))
        .orderBy(desc(dieselEntries.entryDate), desc(dieselEntries.id)),
      db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
    ]);
    const vehMap = new Map(vehRows.map((v) => [v.id, v]));
    return dRows.map((d) => {
      const veh = vehMap.get(d.vehicleId);
      const slipLabel = d.invoiceNumber
        ? `${d.invoiceNumber} (${d.pumpName} · ${d.entryDate})`
        : `${d.pumpName} (${d.entryDate})`;
      const fields: Record<string, string> = {
        entryDate: d.entryDate,
        slipLabel,
        vehicleId: String(d.vehicleId),
        vehicleNumber: veh?.registrationNumber || '',
        pumpName: d.pumpName,
        quantityLitres: String(d.quantityLitres ?? '0'),
        ratePerLitre: String(d.ratePerLitre ?? '0'),
        totalAmount: String(d.totalAmount ?? '0'),
        invoiceNumber: d.invoiceNumber || '',
      };
      mergeCustomFieldsIntoMap(fields, d.customFields);
      const primary = (displayField && fields[displayField]) || slipLabel;
      return {
        value: String(d.id),
        label: primary,
        subLabel: [veh?.registrationNumber, `${d.quantityLitres}L`, `₹${d.totalAmount}`]
          .filter(Boolean)
          .join(' · '),
        fields,
      };
    });
  }

  if (sourceKey === 'accounts') {
    const rows = await db
      .select()
      .from(accounts)
      .where(eq(accounts.companyId, companyId))
      .orderBy(asc(accounts.accountName));
    return rows.map((a) => {
      const fields: Record<string, string> = {
        accountName: a.accountName,
        code: a.code,
        accountGroup: a.accountGroup,
        subType: a.subType,
      };
      mergeCustomFieldsIntoMap(fields, a.customFields);
      const primary = (displayField && fields[displayField]) || a.accountName;
      return {
        value: String(a.id),
        label: primary,
        subLabel: `${a.code} · ${a.accountGroup} (${a.subType})`,
        fields,
      };
    });
  }

  if (sourceKey.startsWith('custom:')) {
    const targetKey = sourceKey.slice('custom:'.length);
    const [targetMod] = await db
      .select()
      .from(customModules)
      .where(
        and(
          eq(customModules.companyId, companyId),
          eq(customModules.moduleKey, targetKey)
        )
      )
      .limit(1);
    if (!targetMod) return [];

    const [tFields, tRecords] = await Promise.all([
      db
        .select()
        .from(customModuleFields)
        .where(
          and(
            eq(customModuleFields.companyId, companyId),
            eq(customModuleFields.moduleId, targetMod.id)
          )
        )
        .orderBy(asc(customModuleFields.sortOrder)),
      db
        .select()
        .from(customModuleRecords)
        .where(
          and(
            eq(customModuleRecords.companyId, companyId),
            eq(customModuleRecords.moduleId, targetMod.id),
            eq(customModuleRecords.status, 'active')
          )
        )
        .orderBy(desc(customModuleRecords.id)),
    ]);

    return tRecords.map((rec) => {
      const fields: Record<string, string> = {
        recordNumber: rec.recordNumber,
        status: rec.status,
      };
      for (const f of tFields) {
        const val = rec.data?.[f.fieldKey];
        fields[f.fieldKey] = val === null || val === undefined ? '' : String(val);
      }
      const primary =
        (displayField && fields[displayField]) || rec.recordNumber;
      const summaryParts = tFields
        .filter((f) => f.showInList && f.fieldKey !== displayField)
        .slice(0, 3)
        .map((f) => fields[f.fieldKey])
        .filter(Boolean);
      return {
        value: String(rec.id),
        label: primary === rec.recordNumber ? rec.recordNumber : `${primary} (${rec.recordNumber})`,
        subLabel: summaryParts.join(' · ') || targetMod.name,
        fields,
      };
    });
  }

  return [];
}

export async function resolveLookupMapsForRecords(
  companyId: number,
  fields: Array<{
    fieldKey: string;
    fieldType: string;
    lookupConfig: Record<string, unknown> | null;
  }>,
  records: Array<{ id: number; data: Record<string, unknown> }>
): Promise<
  Map<
    number,
    Record<
      string,
      { value: string; label: string; subLabel?: string; missing?: boolean }
    >
  >
> {
  const result = new Map<
    number,
    Record<
      string,
      { value: string; label: string; subLabel?: string; missing?: boolean }
    >
  >();
  for (const r of records) {
    result.set(r.id, {});
  }

  const lookupFields = fields.filter(
    (f) => f.fieldType === 'lookup' && f.lookupConfig && typeof f.lookupConfig === 'object'
  );
  if (lookupFields.length === 0 || records.length === 0) {
    return result;
  }

  const sourceCache = new Map<string, Map<string, LookupOptionItem>>();

  for (const field of lookupFields) {
    const cfg = field.lookupConfig as unknown as LookupFieldConfig;
    const cacheKey = `${cfg.targetSource}::${cfg.displayField || ''}`;
    if (!sourceCache.has(cacheKey)) {
      const opts = await getLookupOptionsForSource(
        companyId,
        cfg.targetSource,
        cfg.displayField
      );
      sourceCache.set(cacheKey, new Map(opts.map((o) => [o.value, o])));
    }
    const optMap = sourceCache.get(cacheKey)!;

    for (const rec of records) {
      const rawVal = rec.data?.[field.fieldKey];
      if (rawVal === null || rawVal === undefined || rawVal === '') continue;
      const valStr = String(rawVal);
      const found = optMap.get(valStr);
      const recMap = result.get(rec.id)!;
      if (found) {
        recMap[field.fieldKey] = {
          value: valStr,
          label: found.label,
          subLabel: found.subLabel,
        };
      } else {
        recMap[field.fieldKey] = {
          value: valStr,
          label: 'Archived / Unavailable Record',
          missing: true,
        };
      }
    }
  }

  return result;
}

export async function validateAndNormalizeRecordData(params: {
  companyId: number;
  moduleId: number;
  fields: Array<{
    fieldKey: string;
    label: string;
    fieldType: CustomFieldType | string;
    required: boolean;
    isUnique?: boolean;
    formulaExpression?: string | null;
    visibilityRules?: Record<string, unknown> | null;
    autoNumberConfig?: { prefix?: string; startNumber?: number; padding?: number } | null;
    options: string[];
    lookupConfig: Record<string, unknown> | null;
    status: string;
    showInEntry: boolean;
  }>;
  childTables?: CustomModuleChildTableDef[];
  rawInput: Record<string, unknown>;
  rawChildRows?: Record<string, Array<{ id?: number; rowOrder?: number; data: Record<string, unknown> }>>;
  existingData?: Record<string, unknown>;
  excludeRecordId?: number;
}): Promise<{
  data: Record<string, unknown>;
  childRows: Record<string, CustomModuleChildRowItem[]>;
  attachmentIdsToLink: number[];
  error?: string;
  statusCode?: number;
}> {
  const {
    companyId,
    moduleId,
    fields,
    childTables = [],
    rawInput,
    rawChildRows = {},
    existingData = {},
    excludeRecordId,
  } = params;
  const normalized: Record<string, unknown> = { ...existingData };
  const activeFields = fields.filter((f) => f.status === 'active');
  const activeChildTables = childTables.filter((t) => t.status === 'active');

  const sourceOptionsCache = new Map<string, Set<string>>();
  const attachmentIdsToLink: number[] = [];

  // Pre-build combined snapshot for visibility evaluation
  const visibilityEvalContext: Record<string, unknown> = {
    ...existingData,
    ...rawInput,
  };

  for (const field of activeFields) {
    if (
      field.fieldType === 'formula' ||
      field.fieldType === 'section_header' ||
      field.fieldType === 'divider' ||
      field.fieldType === 'info_note'
    ) {
      continue;
    }

    const isVisibleByRule = evaluateVisibilityRules(
      (field.visibilityRules as FieldVisibilityConfig | null | undefined) ?? null,
      visibilityEvalContext
    );
    const enforceRequired = field.required && field.showInEntry && isVisibleByRule;

    const hasProp = Object.prototype.hasOwnProperty.call(rawInput, field.fieldKey);
    const val = hasProp ? rawInput[field.fieldKey] : normalized[field.fieldKey];

    if (field.fieldType === 'autonumber') {
      const existingStr =
        normalized[field.fieldKey] === null || normalized[field.fieldKey] === undefined
          ? ''
          : String(normalized[field.fieldKey]).trim();
      const inputStr = val === null || val === undefined ? '' : String(val).trim();
      if (inputStr) {
        normalized[field.fieldKey] = inputStr;
      } else if (existingStr) {
        normalized[field.fieldKey] = existingStr;
      } else {
        const cfg =
          field.autoNumberConfig ||
          ((field.visibilityRules as any)?.autoNumberConfig as
            | { prefix?: string; startNumber?: number; padding?: number }
            | undefined) ||
          {};
        const prefix = (cfg.prefix || 'NUM').trim().toUpperCase();
        const startNum = Math.max(1, Number(cfg.startNumber || 1));
        const padding = Math.min(8, Math.max(1, Number(cfg.padding || 4)));
        const existingRecs = await db
          .select({ data: customModuleRecords.data })
          .from(customModuleRecords)
          .where(
            and(
              eq(customModuleRecords.companyId, companyId),
              eq(customModuleRecords.moduleId, moduleId)
            )
          );
        let maxSeq = startNum - 1;
        for (const r of existingRecs) {
          const prev = String(r.data?.[field.fieldKey] || '');
          const m = prev.match(/(\d+)$/);
          if (m) {
            const n = Number(m[1]);
            if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
          }
        }
        const nextNum = Math.max(startNum, maxSeq + 1);
        normalized[field.fieldKey] = `${prefix}-${String(nextNum).padStart(padding, '0')}`;
      }
      visibilityEvalContext[field.fieldKey] = normalized[field.fieldKey];
      continue;
    }

    if (field.fieldType === 'checkbox') {
      const boolVal =
        val === true || val === 'true' || val === '1' || val === 1 || val === 'yes';
      if (enforceRequired && !boolVal) {
        return {
          error: `"${field.label}" must be checked.`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = boolVal;
      visibilityEvalContext[field.fieldKey] = boolVal;
      continue;
    }

    if (field.fieldType === 'multiselect') {
      const arr = Array.isArray(val)
        ? val.map((x) => String(x).trim()).filter(Boolean)
        : typeof val === 'string' && val.trim()
          ? val.split(',').map((x) => x.trim()).filter(Boolean)
          : [];
      if (enforceRequired && arr.length === 0) {
        return {
          error: `Select at least one option for "${field.label}".`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = arr;
      visibilityEvalContext[field.fieldKey] = arr;
      continue;
    }

    const strVal = val === null || val === undefined ? '' : String(val).trim();
    if (enforceRequired && !strVal) {
      return {
        error: `"${field.label}" is required.`,
        statusCode: 400,
        data: {},
        childRows: {},
        attachmentIdsToLink: [],
      };
    }

    if (!strVal) {
      normalized[field.fieldKey] = '';
      visibilityEvalContext[field.fieldKey] = '';
      continue;
    }

    if (field.fieldType === 'number') {
      const parsed = Number(strVal);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        return {
          error: `"${field.label}" must be a valid whole number.`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = parsed;
    } else if (
      field.fieldType === 'decimal' ||
      field.fieldType === 'currency' ||
      field.fieldType === 'percentage'
    ) {
      const parsed = Number(strVal);
      if (!Number.isFinite(parsed)) {
        return {
          error: `"${field.label}" must be a valid numeric amount.`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = Number(parsed.toFixed(2));
    } else if (field.fieldType === 'select' || field.fieldType === 'radio') {
      if (field.options.length > 0 && !field.options.includes(strVal)) {
        return {
          error: `Invalid choice "${strVal}" for "${field.label}".`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = strVal;
    } else if (field.fieldType === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(strVal)) {
        return {
          error: `"${field.label}" must be a valid email address.`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = strVal;
    } else if (field.fieldType === 'phone') {
      const digits = strVal.replace(/[\s\-+()]/g, '');
      if (!/^\d{6,15}$/.test(digits)) {
        return {
          error: `"${field.label}" must be a valid phone number.`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = strVal;
    } else if (field.fieldType === 'time') {
      if (!/^\d{2}:\d{2}(:\d{2})?$/.test(strVal)) {
        return {
          error: `"${field.label}" must be a valid HH:MM time.`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = strVal;
    } else if (field.fieldType === 'lookup') {
      const cfg = field.lookupConfig as unknown as LookupFieldConfig | null;
      if (!cfg?.targetSource) {
        return {
          error: `Lookup configuration is missing for "${field.label}".`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      if (!sourceOptionsCache.has(cfg.targetSource)) {
        const opts = await getLookupOptionsForSource(companyId, cfg.targetSource);
        sourceOptionsCache.set(cfg.targetSource, new Set(opts.map((o) => o.value)));
      }
      const validIds = sourceOptionsCache.get(cfg.targetSource)!;
      if (!validIds.has(strVal)) {
        return {
          error: `Selected "${field.label}" record does not exist in this company.`,
          statusCode: 403,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = strVal;
    } else if (field.fieldType === 'attachment') {
      const attId = Number(strVal);
      if (!Number.isInteger(attId) || attId <= 0) {
        return {
          error: `Invalid attachment reference for "${field.label}".`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      const [attRow] = await db
        .select({ id: customModuleAttachments.id })
        .from(customModuleAttachments)
        .where(
          and(
            eq(customModuleAttachments.id, attId),
            eq(customModuleAttachments.companyId, companyId),
            eq(customModuleAttachments.moduleId, moduleId)
          )
        )
        .limit(1);
      if (!attRow) {
        return {
          error: `Attached file for "${field.label}" was not found in this company.`,
          statusCode: 403,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      normalized[field.fieldKey] = attId;
      attachmentIdsToLink.push(attId);
    } else {
      normalized[field.fieldKey] = strVal;
    }

    visibilityEvalContext[field.fieldKey] = normalized[field.fieldKey];
  }

  // Enforce Unique Field constraints (case-insensitive within active records of same company + module)
  const uniqueFields = activeFields.filter((f) => Boolean(f.isUnique));
  if (uniqueFields.length > 0) {
    const existingRecords = await db
      .select({
        id: customModuleRecords.id,
        recordNumber: customModuleRecords.recordNumber,
        data: customModuleRecords.data,
        status: customModuleRecords.status,
      })
      .from(customModuleRecords)
      .where(
        and(
          eq(customModuleRecords.companyId, companyId),
          eq(customModuleRecords.moduleId, moduleId)
        )
      );

    for (const uf of uniqueFields) {
      const candidateRaw = normalized[uf.fieldKey];
      const candidateStr =
        candidateRaw === undefined || candidateRaw === null ? '' : String(candidateRaw).trim();
      if (!candidateStr) continue;
      const candidateLower = candidateStr.toLowerCase();

      const clash = existingRecords.find((r) => {
        if (r.id === excludeRecordId || r.status === 'archived') return false;
        const otherRaw = r.data?.[uf.fieldKey];
        const otherStr =
          otherRaw === undefined || otherRaw === null ? '' : String(otherRaw).trim();
        return otherStr !== '' && otherStr.toLowerCase() === candidateLower;
      });

      if (clash) {
        return {
          error: `Duplicate value for "${uf.label}": "${candidateStr}" already exists on ${clash.recordNumber}.`,
          statusCode: 409,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
    }
  }

  // Validate and normalize Child Tables
  const normalizedChildRows: Record<string, CustomModuleChildRowItem[]> = {};
  for (const table of activeChildTables) {
    const incomingRows = Array.isArray(rawChildRows[table.tableKey])
      ? rawChildRows[table.tableKey]
      : [];

    if (table.showInEntry) {
      if (incomingRows.length < table.minRows) {
        return {
          error: `"${table.title}" requires at least ${table.minRows} row(s).`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
      if (incomingRows.length > table.maxRows) {
        return {
          error: `"${table.title}" allows a maximum of ${table.maxRows} row(s).`,
          statusCode: 400,
          data: {},
          childRows: {},
          attachmentIdsToLink: [],
        };
      }
    }

    const outRows: CustomModuleChildRowItem[] = [];
    for (let rIdx = 0; rIdx < incomingRows.length; rIdx++) {
      const rawRowData = incomingRows[rIdx]?.data || {};
      const normRow: Record<string, unknown> = {};

      for (const col of table.columns || []) {
        if (col.colType === 'formula') continue;
        const rawVal = rawRowData[col.colKey];
        const strVal = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();

        if (col.required && !strVal) {
          return {
            error: `"${table.title}" Row #${rIdx + 1}: "${col.label}" is required.`,
            statusCode: 400,
            data: {},
            childRows: {},
            attachmentIdsToLink: [],
          };
        }

        if (!strVal) {
          normRow[col.colKey] = '';
          continue;
        }

        if (col.colType === 'number') {
          const parsed = Number(strVal);
          if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
            return {
              error: `"${table.title}" Row #${rIdx + 1}: "${col.label}" must be a whole number.`,
              statusCode: 400,
              data: {},
              childRows: {},
              attachmentIdsToLink: [],
            };
          }
          normRow[col.colKey] = parsed;
        } else if (col.colType === 'decimal' || col.colType === 'currency') {
          const parsed = Number(strVal);
          if (!Number.isFinite(parsed)) {
            return {
              error: `"${table.title}" Row #${rIdx + 1}: "${col.label}" must be a valid number.`,
              statusCode: 400,
              data: {},
              childRows: {},
              attachmentIdsToLink: [],
            };
          }
          normRow[col.colKey] = Number(parsed.toFixed(2));
        } else if (col.colType === 'select') {
          const opts = col.options || [];
          if (opts.length > 0 && !opts.includes(strVal)) {
            return {
              error: `"${table.title}" Row #${rIdx + 1}: Invalid option "${strVal}" for "${col.label}".`,
              statusCode: 400,
              data: {},
              childRows: {},
              attachmentIdsToLink: [],
            };
          }
          normRow[col.colKey] = strVal;
        } else if (col.colType === 'lookup') {
          const cfg = col.lookupConfig;
          if (cfg?.targetSource) {
            if (!sourceOptionsCache.has(cfg.targetSource)) {
              const opts = await getLookupOptionsForSource(companyId, cfg.targetSource);
              sourceOptionsCache.set(cfg.targetSource, new Set(opts.map((o) => o.value)));
            }
            const validIds = sourceOptionsCache.get(cfg.targetSource)!;
            if (!validIds.has(strVal)) {
              return {
                error: `"${table.title}" Row #${rIdx + 1}: Selected "${col.label}" record is invalid for this company.`,
                statusCode: 403,
                data: {},
                childRows: {},
                attachmentIdsToLink: [],
              };
            }
          }
          normRow[col.colKey] = strVal;
        } else {
          normRow[col.colKey] = strVal;
        }
      }

      const withRowFormulas = recomputeRowFormulas(table.columns || [], normRow);
      outRows.push({
        rowOrder: rIdx + 1,
        data: withRowFormulas,
      });
    }

    normalizedChildRows[table.tableKey] = outRows;
  }

  // Recompute parent-level calculated formula fields (including child table rollups)
  const finalParentData = recomputeParentFormulas(
    activeFields as unknown as CustomModuleFieldDef[],
    normalized,
    activeChildTables,
    normalizedChildRows
  );

  return {
    data: finalParentData,
    childRows: normalizedChildRows,
    attachmentIdsToLink,
  };
}

export async function getEffectiveCustomModulePermissions(params: {
  companyId: number;
  moduleId: number;
  userId: number;
  isOwner: boolean;
}): Promise<CustomModulePermissionSet> {
  if (params.isOwner) {
    return {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canPrint: true,
      canExport: true,
      canUploadAttachments: true,
    };
  }

  const [perm] = await db
    .select()
    .from(customModulePermissions)
    .where(
      and(
        eq(customModulePermissions.companyId, params.companyId),
        eq(customModulePermissions.moduleId, params.moduleId),
        eq(customModulePermissions.userId, params.userId)
      )
    )
    .limit(1);

  if (!perm) {
    return {
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canPrint: false,
      canExport: false,
      canUploadAttachments: false,
    };
  }

  return {
    canView: perm.canView,
    canCreate: perm.canCreate,
    canEdit: perm.canEdit,
    canDelete: perm.canDelete,
    canPrint: perm.canPrint,
    canExport: perm.canExport,
    canUploadAttachments: Boolean(perm.canUploadAttachments),
  };
}

/**
 * Checks whether any Custom Module record inside the same company references
 * `sourceKey` with `targetId` via a lookup field. Throws ConflictError if found.
 */
export async function assertNoCustomModuleDependents(
  companyId: number,
  sourceKey: LookupTargetSource,
  targetId: number | string
): Promise<void> {
  const targetStr = String(targetId);

  const lookupFields = await db
    .select({
      moduleId: customModuleFields.moduleId,
      fieldKey: customModuleFields.fieldKey,
      fieldLabel: customModuleFields.label,
      lookupConfig: customModuleFields.lookupConfig,
      moduleName: customModules.name,
      moduleStatus: customModules.status,
    })
    .from(customModuleFields)
    .innerJoin(customModules, eq(customModuleFields.moduleId, customModules.id))
    .where(
      and(
        eq(customModuleFields.companyId, companyId),
        eq(customModuleFields.fieldType, 'lookup')
      )
    );

  const matchingFields = lookupFields.filter((f) => {
    const cfg = f.lookupConfig as Record<string, unknown> | null;
    return cfg && cfg.targetSource === sourceKey;
  });

  if (matchingFields.length === 0) return;

  const moduleIds = Array.from(new Set(matchingFields.map((f) => f.moduleId)));
  const records = await db
    .select({
      moduleId: customModuleRecords.moduleId,
      recordNumber: customModuleRecords.recordNumber,
      data: customModuleRecords.data,
    })
    .from(customModuleRecords)
    .where(
      and(
        eq(customModuleRecords.companyId, companyId),
        inArray(customModuleRecords.moduleId, moduleIds)
      )
    );

  const hits: string[] = [];
  for (const field of matchingFields) {
    for (const rec of records) {
      if (rec.moduleId !== field.moduleId) continue;
      const val = rec.data?.[field.fieldKey];
      if (val !== null && val !== undefined && String(val) === targetStr) {
        hits.push(`${field.moduleName} (${rec.recordNumber})`);
      }
    }
  }

  if (hits.length > 0) {
    const sample = Array.from(new Set(hits)).slice(0, 3).join(', ');
    const more = hits.length > 3 ? ` and ${hits.length - 3} more` : '';
    throw new ConflictError(
      `Cannot delete this record because Custom Module records depend on it: ${sample}${more}. Archive or unlink those records first.`
    );
  }
}
