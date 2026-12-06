import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  consignorsConsignees,
  customModuleFields,
  customModulePermissions,
  customModuleRecords,
  customModules,
  customers,
  dieselEntries,
  drivers,
  lrs,
  suppliers,
  vehicles,
} from '../db/schema.ts';
import { ConflictError } from '../db/erp-repo.ts';
import { AuthRequest } from '../middleware/auth.ts';
import { isCompanyOwnerRole } from '../shared/erp-types.ts';
import {
  BUILTIN_LOOKUP_SOURCES,
  CustomFieldType,
  CustomModuleListConfig,
  CustomModulePermissionSet,
  LookupFieldConfig,
  LookupOptionItem,
  LookupSourceOptionMeta,
  LookupTargetSource,
} from '../shared/dev-tools-types.ts';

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

export async function getLookupSourcesForCompany(
  companyId: number,
  excludeModuleId?: number
): Promise<LookupSourceOptionMeta[]> {
  const customMods = await db
    .select()
    .from(customModules)
    .where(eq(customModules.companyId, companyId))
    .orderBy(asc(customModules.name));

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
          .filter((f) => f.fieldType !== 'textarea' && f.fieldType !== 'lookup')
          .map((f) => ({ key: f.fieldKey, label: f.label })),
      ];
      const autoFillSourceFields = [
        { key: 'recordNumber', label: 'Record Number' },
        { key: 'status', label: 'Status' },
        ...mFields.map((f) => ({ key: f.fieldKey, label: f.label })),
      ];
      return {
        sourceKey: `custom:${m.moduleKey}` as LookupTargetSource,
        label: `${m.name} (Custom Module)`,
        category: 'Custom Module',
        displayFields,
        autoFillSourceFields,
      };
    });

  return [...BUILTIN_LOOKUP_SOURCES, ...customMetas];
}

export async function getLookupOptionsForSource(
  companyId: number,
  sourceKey: LookupTargetSource,
  displayField?: string
): Promise<LookupOptionItem[]> {
  if (sourceKey === 'vehicles') {
    const [vehRows, drvRows] = await Promise.all([
      db
        .select()
        .from(vehicles)
        .where(eq(vehicles.companyId, companyId))
        .orderBy(asc(vehicles.registrationNumber)),
      db.select().from(drivers).where(eq(drivers.companyId, companyId)),
    ]);
    const drvByVehicle = new Map<number, typeof drivers.$inferSelect>();
    for (const d of drvRows) {
      if (d.assignedVehicleId && !drvByVehicle.has(d.assignedVehicleId)) {
        drvByVehicle.set(d.assignedVehicleId, d);
      }
    }
    return vehRows.map((v) => {
      const drv = drvByVehicle.get(v.id);
      const fields: Record<string, string> = {
        registrationNumber: v.registrationNumber,
        vehicleType: v.vehicleType,
        ownershipType: v.ownershipType,
        ownerName: v.ownerName,
        capacityMt: String(v.capacityMt ?? '0'),
        fastagId: v.fastagId || '',
        fuelType: v.fuelType,
        status: v.status,
        assignedDriverId: drv ? String(drv.id) : '',
        assignedDriverName: drv ? drv.fullName : '',
      };
      const primary =
        (displayField && fields[displayField]) || v.registrationNumber;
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
        salaryType: d.salaryType,
        assignedVehicleId: d.assignedVehicleId ? String(d.assignedVehicleId) : '',
        assignedVehicleNumber: veh?.registrationNumber || '',
        status: d.status,
      };
      const primary =
        displayField === 'licenceNumber'
          ? d.licenceNumber
          : displayField === 'mobile'
          ? d.mobile
          : fullWithFather;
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
        mobile: c.mobile,
        contactPerson: c.contactPerson || '',
        paymentTermsDays: String(c.paymentTermsDays ?? 30),
      };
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
    const rows = await db
      .select()
      .from(consignorsConsignees)
      .where(eq(consignorsConsignees.companyId, companyId))
      .orderBy(asc(consignorsConsignees.name));
    return rows.map((p) => {
      const fields: Record<string, string> = {
        name: p.name,
        partyType: p.partyType,
        city: p.city || '',
        gstin: p.gstin || '',
        mobile: p.mobile || '',
        address: p.address || '',
      };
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
        gstin: s.gstin || '',
        address: s.address || '',
      };
      const primary = (displayField && fields[displayField]) || s.supplierName;
      return {
        value: String(s.id),
        label: primary,
        subLabel: [s.supplierType.replace('_', ' '), s.mobile, s.gstin].filter(Boolean).join(' · '),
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
      const primary =
        displayField === 'productName'
          ? `${r.lrNumber} · ${r.productName}`
          : displayField === 'routeLabel'
          ? routeLabel
          : r.lrNumber;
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
  fields: Array<{
    fieldKey: string;
    label: string;
    fieldType: CustomFieldType | string;
    required: boolean;
    options: string[];
    lookupConfig: Record<string, unknown> | null;
    status: string;
    showInEntry: boolean;
  }>;
  rawInput: Record<string, unknown>;
  existingData?: Record<string, unknown>;
}): Promise<{ data: Record<string, unknown>; error?: string; statusCode?: number }> {
  const { companyId, fields, rawInput, existingData = {} } = params;
  const normalized: Record<string, unknown> = { ...existingData };
  const activeFields = fields.filter((f) => f.status === 'active');

  const sourceOptionsCache = new Map<string, Set<string>>();

  for (const field of activeFields) {
    const hasProp = Object.prototype.hasOwnProperty.call(rawInput, field.fieldKey);
    const val = hasProp ? rawInput[field.fieldKey] : normalized[field.fieldKey];

    if (field.fieldType === 'checkbox') {
      const boolVal =
        val === true || val === 'true' || val === '1' || val === 1 || val === 'yes';
      if (field.required && !boolVal) {
        return { error: `"${field.label}" must be checked.`, statusCode: 400, data: {} };
      }
      normalized[field.fieldKey] = boolVal;
      continue;
    }

    const strVal = val === null || val === undefined ? '' : String(val).trim();
    if (field.required && field.showInEntry && !strVal) {
      return { error: `"${field.label}" is required.`, statusCode: 400, data: {} };
    }

    if (!strVal) {
      normalized[field.fieldKey] = '';
      continue;
    }

    if (field.fieldType === 'number') {
      const parsed = Number(strVal);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        return {
          error: `"${field.label}" must be a valid whole number.`,
          statusCode: 400,
          data: {},
        };
      }
      normalized[field.fieldKey] = parsed;
    } else if (field.fieldType === 'decimal' || field.fieldType === 'currency') {
      const parsed = Number(strVal);
      if (!Number.isFinite(parsed)) {
        return {
          error: `"${field.label}" must be a valid numeric amount.`,
          statusCode: 400,
          data: {},
        };
      }
      normalized[field.fieldKey] = Number(parsed.toFixed(2));
    } else if (field.fieldType === 'select') {
      if (field.options.length > 0 && !field.options.includes(strVal)) {
        return {
          error: `Invalid choice "${strVal}" for "${field.label}".`,
          statusCode: 400,
          data: {},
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
        };
      }
      normalized[field.fieldKey] = strVal;
    } else {
      normalized[field.fieldKey] = strVal;
    }
  }

  return { data: normalized };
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
    };
  }

  return {
    canView: perm.canView,
    canCreate: perm.canCreate,
    canEdit: perm.canEdit,
    canDelete: perm.canDelete,
    canPrint: perm.canPrint,
    canExport: perm.canExport,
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
