import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  companies,
  consignorsConsignees,
  customModuleFields,
  customModulePermissions,
  customModuleRecords,
  customModules,
  customers,
  dieselEntries,
  drivers,
  lrs,
  purchaseBills,
  routeBenchmarks,
  savedReports,
  suppliers,
  vehicleExpenses,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest } from '../middleware/auth.ts';
import { PermissionKey } from '../shared/erp-types.ts';
import { LookupFieldConfig } from '../shared/dev-tools-types.ts';
import { evaluateFormula } from '../shared/formula-engine.ts';
import {
  evaluateRuleCondition,
  ReportCellHighlightMatch,
  ReportColumnSpec,
  ReportConfigSpec,
  ReportDashboardConfig,
  ReportDateWindow,
  ReportExecutionResult,
  ReportFieldMeta,
  ReportHighlightRule,
  ReportHighlightTone,
  ReportJoinableRelation,
  ReportKpiCard,
  ReportModuleCatalogItem,
  ReportModuleSourceKey,
  ReportRowDrilldownLinks,
} from '../shared/phase3-types.ts';
import {
  formatReportValue,
  REPORT_ENRICHMENT_CATALOG,
  resolveReportColumnId,
} from '../shared/report-templates.ts';
import {
  getEffectiveCustomModulePermissions,
  isCompanyOwnerRequest,
  resolveLookupMapsForRecords,
} from './custom-module-service.ts';
import { generateAiReportConfiguration } from './ai-report-generator.ts';

export const reportsRouter = Router();

interface BuiltInReportDef {
  moduleKey: ReportModuleSourceKey;
  label: string;
  category: 'Built-in Operations' | 'Built-in Masters' | 'Built-in Finance';
  requiredPermission: PermissionKey;
  primaryDateField?: string;
  fields: ReportFieldMeta[];
  manyToOne: Array<{
    localFieldKey: string;
    targetModuleKey: ReportModuleSourceKey;
    label: string;
  }>;
}

const BUILTIN_REPORT_DEFS: BuiltInReportDef[] = [
  {
    moduleKey: 'lrs',
    label: 'Lorry Receipts (LRs / Loading)',
    category: 'Built-in Operations',
    requiredPermission: 'operations.view',
    primaryDateField: 'lrDate',
    fields: [
      { key: 'lrNumber', label: 'LR Number', dataType: 'text' },
      { key: 'lrDate', label: 'Loading Date', dataType: 'date' },
      { key: 'vehicleNumber', label: 'Vehicle No.', dataType: 'text' },
      { key: 'vehicleType', label: 'Vehicle Type', dataType: 'text' },
      { key: 'driverName', label: 'Driver Name', dataType: 'text' },
      { key: 'driverMobile', label: 'Driver Mobile No.', dataType: 'text' },
      { key: 'customerName', label: 'Billing Customer', dataType: 'text' },
      { key: 'consignorName', label: 'Consignor', dataType: 'text' },
      { key: 'consigneeName', label: 'Consignee', dataType: 'text' },
      { key: 'productName', label: 'Product / Material', dataType: 'text' },
      { key: 'loadingStation', label: 'From Station', dataType: 'text' },
      { key: 'destinationStation', label: 'To Station', dataType: 'text' },
      { key: 'grossWeight', label: 'Gross Wt (MT)', dataType: 'number' },
      { key: 'tareWeight', label: 'Tare Wt (MT)', dataType: 'number' },
      { key: 'netWeight', label: 'Net Wt (MT)', dataType: 'number' },
      { key: 'freightRate', label: 'Freight Rate (₹)', dataType: 'currency' },
      { key: 'totalFreight', label: 'Total Freight (₹)', dataType: 'currency' },
      { key: 'gstAmount', label: 'GST Amount (₹)', dataType: 'currency' },
      { key: 'unloadingDate', label: 'Unloading Date', dataType: 'date' },
      { key: 'shortageQty', label: 'Shortage (MT)', dataType: 'number' },
      { key: 'unloadingStatus', label: 'Unloading Status', dataType: 'text' },
      { key: 'podStatus', label: 'POD Status', dataType: 'text' },
      { key: 'podReturnedDate', label: 'POD Returned Date', dataType: 'date' },
      { key: 'billingStatus', label: 'Billing Status', dataType: 'text' },
      { key: 'branchName', label: 'Branch', dataType: 'text' },
      { key: 'financialYear', label: 'Financial Year', dataType: 'text' },
      { key: 'approvalStatus', label: 'Approval Status', dataType: 'text' },
    ],
    manyToOne: [
      { localFieldKey: 'vehicleId', targetModuleKey: 'vehicles', label: 'Vehicle (LR Vehicle)' },
      { localFieldKey: 'driverId', targetModuleKey: 'drivers', label: 'Driver (LR Driver)' },
      { localFieldKey: 'customerId', targetModuleKey: 'customers', label: 'Customer (Billing Party)' },
      { localFieldKey: 'consignorId', targetModuleKey: 'consignors_consignees', label: 'Consignor Party' },
      { localFieldKey: 'consigneeId', targetModuleKey: 'consignors_consignees', label: 'Consignee Party' },
    ],
  },
  {
    moduleKey: 'vehicles',
    label: 'Vehicles (Fleet Master)',
    category: 'Built-in Masters',
    requiredPermission: 'masters.view',
    fields: [
      { key: 'registrationNumber', label: 'Vehicle Registration No.', dataType: 'text' },
      { key: 'vehicleType', label: 'Vehicle Type', dataType: 'text' },
      { key: 'ownerName', label: 'Owner Name', dataType: 'text' },
      { key: 'ownershipType', label: 'Ownership Type', dataType: 'text' },
      { key: 'capacityMt', label: 'Capacity (MT)', dataType: 'number' },
      { key: 'fuelType', label: 'Fuel Type', dataType: 'text' },
      { key: 'fastagId', label: 'FASTag ID', dataType: 'text' },
      { key: 'insuranceExpiry', label: 'Insurance Expiry', dataType: 'date' },
      { key: 'fitnessExpiry', label: 'Fitness Expiry', dataType: 'date' },
      { key: 'status', label: 'Vehicle Status', dataType: 'text' },
    ],
    manyToOne: [],
  },
  {
    moduleKey: 'drivers',
    label: 'Drivers (Driver Master)',
    category: 'Built-in Masters',
    requiredPermission: 'masters.view',
    fields: [
      { key: 'fullName', label: 'Driver Name', dataType: 'text' },
      { key: 'fatherName', label: "Father's Name", dataType: 'text' },
      { key: 'mobile', label: 'Mobile No.', dataType: 'text' },
      { key: 'licenceNumber', label: 'Driving Licence No.', dataType: 'text' },
      { key: 'licenceExpiry', label: 'Licence Expiry', dataType: 'date' },
      { key: 'salaryType', label: 'Salary Type', dataType: 'text' },
      { key: 'salaryRate', label: 'Salary Rate (₹)', dataType: 'currency' },
      { key: 'assignedVehicleNumber', label: 'Assigned Vehicle', dataType: 'text' },
      { key: 'status', label: 'Driver Status', dataType: 'text' },
    ],
    manyToOne: [
      { localFieldKey: 'assignedVehicleId', targetModuleKey: 'vehicles', label: 'Assigned Vehicle' },
    ],
  },
  {
    moduleKey: 'customers',
    label: 'Customers (Billing Parties)',
    category: 'Built-in Masters',
    requiredPermission: 'masters.view',
    fields: [
      { key: 'customerName', label: 'Customer Name', dataType: 'text' },
      { key: 'companyName', label: 'Company Legal Name', dataType: 'text' },
      { key: 'gstin', label: 'GSTIN', dataType: 'text' },
      { key: 'mobile', label: 'Mobile', dataType: 'text' },
      { key: 'contactPerson', label: 'Contact Person', dataType: 'text' },
      { key: 'paymentTermsDays', label: 'Payment Terms (Days)', dataType: 'number' },
      { key: 'creditLimit', label: 'Credit Limit (₹)', dataType: 'currency' },
      { key: 'status', label: 'Status', dataType: 'text' },
    ],
    manyToOne: [],
  },
  {
    moduleKey: 'consignors_consignees',
    label: 'Consignors & Consignees',
    category: 'Built-in Masters',
    requiredPermission: 'masters.view',
    fields: [
      { key: 'name', label: 'Party Name', dataType: 'text' },
      { key: 'partyType', label: 'Party Type', dataType: 'text' },
      { key: 'gstin', label: 'GSTIN', dataType: 'text' },
      { key: 'city', label: 'City', dataType: 'text' },
      { key: 'mobile', label: 'Mobile', dataType: 'text' },
      { key: 'status', label: 'Status', dataType: 'text' },
    ],
    manyToOne: [],
  },
  {
    moduleKey: 'suppliers',
    label: 'Suppliers, Pumps & Workshops',
    category: 'Built-in Masters',
    requiredPermission: 'masters.view',
    fields: [
      { key: 'supplierName', label: 'Supplier Name', dataType: 'text' },
      { key: 'supplierType', label: 'Supplier Type', dataType: 'text' },
      { key: 'gstin', label: 'GSTIN', dataType: 'text' },
      { key: 'mobile', label: 'Mobile', dataType: 'text' },
      { key: 'paymentTermsDays', label: 'Payment Terms (Days)', dataType: 'number' },
      { key: 'status', label: 'Status', dataType: 'text' },
    ],
    manyToOne: [],
  },
  {
    moduleKey: 'route_benchmarks',
    label: 'Route Benchmarks (Ideal Fuel & Fastag)',
    category: 'Built-in Masters',
    requiredPermission: 'masters.view',
    fields: [
      { key: 'fromStation', label: 'From Station', dataType: 'text' },
      { key: 'toStation', label: 'To Station', dataType: 'text' },
      { key: 'vehicleType', label: 'Vehicle Type', dataType: 'text' },
      { key: 'idealFuelQty', label: 'Ideal Fuel Qty (L)', dataType: 'number' },
      { key: 'idealFastagAmount', label: 'Ideal Fastag (₹)', dataType: 'currency' },
      { key: 'distanceKm', label: 'Distance (KM)', dataType: 'number' },
      { key: 'remarks', label: 'Remarks', dataType: 'text' },
      { key: 'status', label: 'Status', dataType: 'text' },
    ],
    manyToOne: [],
  },
  {
    moduleKey: 'diesel_entries',
    label: 'Diesel Register',
    category: 'Built-in Operations',
    requiredPermission: 'operations.view',
    primaryDateField: 'entryDate',
    fields: [
      { key: 'entryDate', label: 'Diesel Date', dataType: 'date' },
      { key: 'vehicleNumber', label: 'Vehicle No.', dataType: 'text' },
      { key: 'driverName', label: 'Driver Name', dataType: 'text' },
      { key: 'pumpName', label: 'Pump / Supplier', dataType: 'text' },
      { key: 'quantityLitres', label: 'Litres', dataType: 'number' },
      { key: 'ratePerLitre', label: 'Rate / Litre (₹)', dataType: 'currency' },
      { key: 'totalAmount', label: 'Total Amount (₹)', dataType: 'currency' },
      { key: 'odometerReading', label: 'Odometer KM', dataType: 'number' },
      { key: 'paymentMode', label: 'Payment Mode', dataType: 'text' },
      { key: 'invoiceNumber', label: 'Slip / Invoice No.', dataType: 'text' },
    ],
    manyToOne: [
      { localFieldKey: 'vehicleId', targetModuleKey: 'vehicles', label: 'Vehicle' },
      { localFieldKey: 'driverId', targetModuleKey: 'drivers', label: 'Driver' },
      { localFieldKey: 'supplierId', targetModuleKey: 'suppliers', label: 'Fuel Supplier' },
    ],
  },
  {
    moduleKey: 'vehicle_expenses',
    label: 'Vehicle Expenses (Fastag, Tolls & Misc)',
    category: 'Built-in Operations',
    requiredPermission: 'operations.view',
    primaryDateField: 'expenseDate',
    fields: [
      { key: 'expenseDate', label: 'Expense Date', dataType: 'date' },
      { key: 'vehicleNumber', label: 'Vehicle No.', dataType: 'text' },
      { key: 'category', label: 'Category', dataType: 'text' },
      { key: 'amount', label: 'Amount (₹)', dataType: 'currency' },
      { key: 'paymentMode', label: 'Payment Mode', dataType: 'text' },
      { key: 'accountName', label: 'Account', dataType: 'text' },
      { key: 'referenceNumber', label: 'Reference No.', dataType: 'text' },
      { key: 'approvalStatus', label: 'Approval Status', dataType: 'text' },
    ],
    manyToOne: [
      { localFieldKey: 'vehicleId', targetModuleKey: 'vehicles', label: 'Vehicle' },
    ],
  },
  {
    moduleKey: 'purchase_bills',
    label: 'Vendor Purchase Bills',
    category: 'Built-in Finance',
    requiredPermission: 'finance.view',
    primaryDateField: 'billDate',
    fields: [
      { key: 'billNumber', label: 'Internal Bill No.', dataType: 'text' },
      { key: 'vendorBillNo', label: 'Vendor Invoice No.', dataType: 'text' },
      { key: 'billDate', label: 'Bill Date', dataType: 'date' },
      { key: 'dueDate', label: 'Due Date', dataType: 'date' },
      { key: 'supplierName', label: 'Supplier Name', dataType: 'text' },
      { key: 'vehicleNumber', label: 'Vehicle No.', dataType: 'text' },
      { key: 'subtotal', label: 'Taxable Subtotal (₹)', dataType: 'currency' },
      { key: 'totalAmount', label: 'Total Amount (₹)', dataType: 'currency' },
      { key: 'tdsAmount', label: 'TDS Amount (₹)', dataType: 'currency' },
      { key: 'netPayable', label: 'Net Payable (₹)', dataType: 'currency' },
      { key: 'paidAmount', label: 'Paid Amount (₹)', dataType: 'currency' },
      { key: 'paymentStatus', label: 'Payment Status', dataType: 'text' },
    ],
    manyToOne: [
      { localFieldKey: 'supplierId', targetModuleKey: 'suppliers', label: 'Supplier' },
      { localFieldKey: 'vehicleId', targetModuleKey: 'vehicles', label: 'Vehicle' },
    ],
  },
];

const BUILTIN_DEF_MAP = new Map(BUILTIN_REPORT_DEFS.map((d) => [d.moduleKey, d]));

function getTodayIsoIST(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return new Date().toISOString().slice(0, 10);
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function resolveDateRange(dw?: ReportDateWindow | null): { fromDate?: string; toDate?: string } | null {
  if (!dw || !dw.preset || dw.preset === 'all') return null;
  const today = getTodayIsoIST();
  switch (dw.preset) {
    case 'today':
      return { fromDate: today, toDate: today };
    case 'yesterday': {
      const y = shiftIsoDate(today, -1);
      return { fromDate: y, toDate: y };
    }
    case 'last_7_days':
      return { fromDate: shiftIsoDate(today, -6), toDate: today };
    case 'last_30_days':
      return { fromDate: shiftIsoDate(today, -29), toDate: today };
    case 'this_month':
      return { fromDate: `${today.slice(0, 7)}-01`, toDate: today };
    case 'custom':
      return {
        fromDate: dw.fromDate?.trim() || undefined,
        toDate: dw.toDate?.trim() || undefined,
      };
    default:
      return null;
  }
}

function mapCustomFieldTypeToReportType(
  fieldType: string
): 'text' | 'number' | 'currency' | 'date' | 'boolean' {
  switch (fieldType) {
    case 'currency':
      return 'currency';
    case 'number':
    case 'decimal':
    case 'percentage':
    case 'formula':
      return 'number';
    case 'date':
    case 'datetime':
      return 'date';
    case 'checkbox':
      return 'boolean';
    default:
      return 'text';
  }
}

function userHasBuiltinPerm(req: AuthRequest, perm: PermissionKey): boolean {
  if (req.dbUser?.isSuperAdmin) return true;
  return Boolean(req.permissions?.includes(perm));
}

export async function verifyUserCanAccessReportModules(
  req: AuthRequest,
  moduleKeys: string[]
): Promise<{ allowed: true } | { allowed: false; blockedModule: string; reason: string }> {
  const cid = req.companyId!;
  const isOwner = isCompanyOwnerRequest(req);
  const uniqueKeys = Array.from(new Set(moduleKeys));

  for (const key of uniqueKeys) {
    const builtin = BUILTIN_DEF_MAP.get(key as ReportModuleSourceKey);
    if (builtin) {
      if (!userHasBuiltinPerm(req, builtin.requiredPermission)) {
        return {
          allowed: false,
          blockedModule: builtin.label,
          reason: `Access denied: you do not have View permission (${builtin.requiredPermission}) for "${builtin.label}" included in this report.`,
        };
      }
      continue;
    }

    if (key.startsWith('custom:')) {
      const modKey = key.slice('custom:'.length);
      const [mod] = await db
        .select({ id: customModules.id, name: customModules.name, status: customModules.status })
        .from(customModules)
        .where(and(eq(customModules.companyId, cid), eq(customModules.moduleKey, modKey)))
        .limit(1);
      if (!mod || mod.status !== 'active') {
        return {
          allowed: false,
          blockedModule: modKey,
          reason: `Custom module "${modKey}" is unavailable or does not belong to this company.`,
        };
      }
      const perms = await getEffectiveCustomModulePermissions({
        companyId: cid,
        moduleId: mod.id,
        userId: req.dbUser!.id,
        isOwner,
      });
      if (!perms.canView) {
        return {
          allowed: false,
          blockedModule: mod.name,
          reason: `Access denied: you do not have View permission for custom module "${mod.name}" included in this report.`,
        };
      }
      continue;
    }

    return {
      allowed: false,
      blockedModule: key,
      reason: `Unsupported report module "${key}".`,
    };
  }

  return { allowed: true };
}

function collectInvolvedModulesForConfig(
  primaryModule: string,
  config?: ReportConfigSpec | null
): string[] {
  const involved = new Set<string>([primaryModule]);
  for (const j of config?.joins || []) {
    if (j.targetModuleKey) involved.add(j.targetModuleKey);
  }
  for (const enr of config?.enrichments || []) {
    if (enr.type === 'previous_lr_for_vehicle') involved.add('lrs');
    if (enr.type === 'trip_fuel_and_fastag') {
      involved.add('diesel_entries');
      involved.add('vehicle_expenses');
    }
    if (enr.type === 'route_benchmark_lookup') {
      involved.add('route_benchmarks');
    }
  }
  return Array.from(involved);
}

async function buildReportCatalogForUser(req: AuthRequest): Promise<ReportModuleCatalogItem[]> {
  const cid = req.companyId!;
  const isOwner = isCompanyOwnerRequest(req);

  const [cMods, cFields, cPerms] = await Promise.all([
    db
      .select()
      .from(customModules)
      .where(and(eq(customModules.companyId, cid), eq(customModules.status, 'active')))
      .orderBy(asc(customModules.name)),
    db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, cid), eq(customModuleFields.status, 'active')))
      .orderBy(asc(customModuleFields.sortOrder)),
    isOwner
      ? Promise.resolve([])
      : db
          .select()
          .from(customModulePermissions)
          .where(
            and(
              eq(customModulePermissions.companyId, cid),
              eq(customModulePermissions.userId, req.dbUser!.id)
            )
          ),
  ]);

  const permMap = new Map(cPerms.map((p) => [p.moduleId, p]));
  const allowedCustomMods = cMods.filter((m) => isOwner || Boolean(permMap.get(m.id)?.canView));
  const allowedCustomKeys = new Set(allowedCustomMods.map((m) => `custom:${m.moduleKey}`));
  const allowedBuiltinKeys = new Set(
    BUILTIN_REPORT_DEFS.filter((b) => userHasBuiltinPerm(req, b.requiredPermission)).map(
      (b) => b.moduleKey
    )
  );
  const allAllowedKeys = new Set<string>([...allowedBuiltinKeys, ...allowedCustomKeys]);
  const labelByKey = new Map<string, string>();
  for (const b of BUILTIN_REPORT_DEFS) labelByKey.set(b.moduleKey, b.label);
  for (const m of allowedCustomMods) labelByKey.set(`custom:${m.moduleKey}`, m.name);

  const items: ReportModuleCatalogItem[] = [];
  const reverseRelationsMap = new Map<string, ReportJoinableRelation[]>();

  const pushReverse = (targetKey: string, rel: ReportJoinableRelation) => {
    const arr = reverseRelationsMap.get(targetKey) || [];
    arr.push(rel);
    reverseRelationsMap.set(targetKey, arr);
  };

  for (const b of BUILTIN_REPORT_DEFS) {
    if (!allowedBuiltinKeys.has(b.moduleKey)) continue;
    const relations: ReportJoinableRelation[] = [];
    for (const rel of b.manyToOne) {
      if (!allAllowedKeys.has(rel.targetModuleKey)) continue;
      relations.push({
        joinId: `m2o:${b.moduleKey}.${rel.localFieldKey}->${rel.targetModuleKey}`,
        direction: 'many_to_one',
        targetModuleKey: rel.targetModuleKey,
        targetModuleLabel: labelByKey.get(rel.targetModuleKey) || rel.targetModuleKey,
        localFieldKey: rel.localFieldKey,
        foreignFieldKey: 'id',
        label: rel.label,
      });
      pushReverse(rel.targetModuleKey, {
        joinId: `o2m:${rel.targetModuleKey}.id<-${b.moduleKey}.${rel.localFieldKey}`,
        direction: 'one_to_many',
        targetModuleKey: b.moduleKey,
        targetModuleLabel: b.label,
        localFieldKey: 'id',
        foreignFieldKey: rel.localFieldKey,
        label: `${b.label} (linked via ${rel.label})`,
      });
    }
    items.push({
      moduleKey: b.moduleKey,
      label: b.label,
      category: b.category,
      requiredPermission: b.requiredPermission,
      fields: b.fields,
      relations,
    });
  }

  for (const m of allowedCustomMods) {
    const modSourceKey = `custom:${m.moduleKey}` as ReportModuleSourceKey;
    const modFields = cFields.filter((f) => f.moduleId === m.id);
    const fields: ReportFieldMeta[] = [
      { key: 'recordNumber', label: `${m.name} No.`, dataType: 'text' },
      { key: 'approvalStatus', label: 'Approval Status', dataType: 'text' },
      ...modFields
        .filter((f) => f.fieldType !== 'attachment')
        .map((f) => {
          const lcfg = f.lookupConfig as LookupFieldConfig | null;
          return {
            key: f.fieldKey,
            label: f.label,
            dataType: mapCustomFieldTypeToReportType(f.fieldType),
            isLookup: f.fieldType === 'lookup',
            lookupTarget: lcfg?.targetSource as ReportModuleSourceKey | undefined,
          };
        }),
    ];

    const relations: ReportJoinableRelation[] = [];
    for (const f of modFields) {
      if (f.fieldType !== 'lookup') continue;
      const lcfg = f.lookupConfig as LookupFieldConfig | null;
      if (!lcfg?.targetSource || !allAllowedKeys.has(lcfg.targetSource)) continue;
      relations.push({
        joinId: `m2o:${modSourceKey}.${f.fieldKey}->${lcfg.targetSource}`,
        direction: 'many_to_one',
        targetModuleKey: lcfg.targetSource as ReportModuleSourceKey,
        targetModuleLabel: labelByKey.get(lcfg.targetSource) || lcfg.targetSource,
        localFieldKey: f.fieldKey,
        foreignFieldKey: 'id',
        label: `${f.label} (${labelByKey.get(lcfg.targetSource) || lcfg.targetSource})`,
      });
      pushReverse(lcfg.targetSource, {
        joinId: `o2m:${lcfg.targetSource}.id<-${modSourceKey}.${f.fieldKey}`,
        direction: 'one_to_many',
        targetModuleKey: modSourceKey,
        targetModuleLabel: m.name,
        localFieldKey: 'id',
        foreignFieldKey: f.fieldKey,
        label: `${m.pluralName} (linked via ${f.label})`,
      });
    }

    items.push({
      moduleKey: modSourceKey,
      label: m.name,
      category: 'Custom Module',
      requiredPermission: `custom:${m.moduleKey}:view`,
      fields,
      relations,
    });
  }

  for (const item of items) {
    const rev = reverseRelationsMap.get(item.moduleKey) || [];
    item.relations = [...item.relations, ...rev];
  }

  return items;
}

interface HydratedModuleRow {
  __id: number;
  __rawKeys: Record<string, string>;
  display: Record<string, unknown>;
}

interface SharedReportCaches {
  vehMap?: Map<number, { reg: string; vehicleType: string }>;
  drvMap?: Map<number, string>;
  drvMobileMap?: Map<number, string>;
  custMap?: Map<number, string>;
  partyMap?: Map<number, string>;
  supMap?: Map<number, string>;
  allLrs?: Array<typeof lrs.$inferSelect>;
  allDiesel?: Array<typeof dieselEntries.$inferSelect>;
  allExpenses?: Array<typeof vehicleExpenses.$inferSelect>;
  allBenchmarks?: Array<typeof routeBenchmarks.$inferSelect>;
  customFastagEntries?: Array<{
    vehicleId?: number;
    lrId?: number;
    lrNumber?: string;
    entryDate?: string;
    amount: number;
  }>;
}

async function ensureSharedCaches(companyId: number, caches: SharedReportCaches) {
  if (!caches.vehMap) {
    const [vRows, dRows, cRows, pRows, sRows] = await Promise.all([
      db
        .select({
          id: vehicles.id,
          reg: vehicles.registrationNumber,
          vehicleType: vehicles.vehicleType,
        })
        .from(vehicles)
        .where(eq(vehicles.companyId, companyId)),
      db
        .select({
          id: drivers.id,
          name: drivers.fullName,
          father: drivers.fatherName,
          mobile: drivers.mobile,
        })
        .from(drivers)
        .where(eq(drivers.companyId, companyId)),
      db
        .select({ id: customers.id, name: customers.customerName })
        .from(customers)
        .where(eq(customers.companyId, companyId)),
      db
        .select({ id: consignorsConsignees.id, name: consignorsConsignees.name })
        .from(consignorsConsignees)
        .where(eq(consignorsConsignees.companyId, companyId)),
      db
        .select({ id: suppliers.id, name: suppliers.supplierName })
        .from(suppliers)
        .where(eq(suppliers.companyId, companyId)),
    ]);
    caches.vehMap = new Map(vRows.map((v) => [v.id, { reg: v.reg, vehicleType: v.vehicleType }]));
    caches.drvMap = new Map(dRows.map((d) => [d.id, `${d.name} S/o ${d.father}`]));
    caches.drvMobileMap = new Map(dRows.map((d) => [d.id, d.mobile || '']));
    caches.custMap = new Map(cRows.map((c) => [c.id, c.name]));
    caches.partyMap = new Map(pRows.map((p) => [p.id, p.name]));
    caches.supMap = new Map(sRows.map((s) => [s.id, s.name]));
  }
}

async function loadAllLrsCached(companyId: number, caches: SharedReportCaches) {
  if (!caches.allLrs) {
    caches.allLrs = await db
      .select()
      .from(lrs)
      .where(eq(lrs.companyId, companyId))
      .orderBy(desc(lrs.lrDate), desc(lrs.id))
      .limit(3000);
  }
  return caches.allLrs;
}

async function loadTripCostSourcesCached(companyId: number, caches: SharedReportCaches) {
  if (!caches.allDiesel || !caches.allExpenses || !caches.customFastagEntries) {
    const [dRows, eRows, cMods] = await Promise.all([
      db
        .select()
        .from(dieselEntries)
        .where(eq(dieselEntries.companyId, companyId))
        .orderBy(desc(dieselEntries.entryDate), desc(dieselEntries.id))
        .limit(4000),
      db
        .select()
        .from(vehicleExpenses)
        .where(eq(vehicleExpenses.companyId, companyId))
        .orderBy(desc(vehicleExpenses.expenseDate), desc(vehicleExpenses.id))
        .limit(4000),
      db
        .select({ id: customModules.id, moduleKey: customModules.moduleKey, name: customModules.name })
        .from(customModules)
        .where(and(eq(customModules.companyId, companyId), eq(customModules.status, 'active'))),
    ]);
    caches.allDiesel = dRows;
    caches.allExpenses = eRows;

    // Also pull entries from any active Custom Module whose key/name looks like FASTag Log
    const fastagMods = cMods.filter(
      (m) => /fastag|toll/i.test(m.moduleKey) || /fastag|toll/i.test(m.name)
    );
    const customFastag: NonNullable<SharedReportCaches['customFastagEntries']> = [];
    for (const fm of fastagMods) {
      const [fields, recs] = await Promise.all([
        db
          .select()
          .from(customModuleFields)
          .where(and(eq(customModuleFields.companyId, companyId), eq(customModuleFields.moduleId, fm.id))),
        db
          .select()
          .from(customModuleRecords)
          .where(
            and(
              eq(customModuleRecords.companyId, companyId),
              eq(customModuleRecords.moduleId, fm.id),
              eq(customModuleRecords.status, 'active')
            )
          )
          .limit(2000),
      ]);
      const vehField = fields.find(
        (f) =>
          (f.fieldType === 'lookup' && (f.lookupConfig as any)?.targetSource === 'vehicles') ||
          /vehicle/i.test(f.fieldKey)
      );
      const lrField = fields.find(
        (f) =>
          (f.fieldType === 'lookup' && (f.lookupConfig as any)?.targetSource === 'lrs') ||
          /^lr/i.test(f.fieldKey)
      );
      const amtField = fields.find(
        (f) => ['currency', 'decimal', 'number'].includes(f.fieldType) && /amount|toll|charge|fee/i.test(f.fieldKey + f.label)
      );
      const dateField = fields.find((f) => f.fieldType === 'date' || /date/i.test(f.fieldKey));
      if (!amtField) continue;
      for (const r of recs) {
        const d = r.data || {};
        const amt = Number(d[amtField.fieldKey]);
        if (!Number.isFinite(amt) || amt <= 0) continue;
        customFastag.push({
          vehicleId: vehField && d[vehField.fieldKey] ? Number(d[vehField.fieldKey]) || undefined : undefined,
          lrId: lrField && d[lrField.fieldKey] ? Number(d[lrField.fieldKey]) || undefined : undefined,
          entryDate: dateField && d[dateField.fieldKey] ? String(d[dateField.fieldKey]).slice(0, 10) : undefined,
          amount: amt,
        });
      }
    }
    caches.customFastagEntries = customFastag;
  }
}

async function loadBenchmarksCached(companyId: number, caches: SharedReportCaches) {
  if (!caches.allBenchmarks) {
    caches.allBenchmarks = await db
      .select()
      .from(routeBenchmarks)
      .where(and(eq(routeBenchmarks.companyId, companyId), eq(routeBenchmarks.status, 'active')));
  }
  return caches.allBenchmarks;
}

function hydrateLrDisplay(
  r: typeof lrs.$inferSelect,
  caches: SharedReportCaches
): Record<string, unknown> {
  const vInfo = caches.vehMap?.get(r.vehicleId);
  return {
    lrNumber: r.lrNumber,
    lrDate: r.lrDate,
    vehicleNumber: vInfo?.reg || '',
    vehicleType: vInfo?.vehicleType || '',
    driverName: caches.drvMap?.get(r.driverId) || '',
    driverMobile: caches.drvMobileMap?.get(r.driverId) || '',
    customerName: caches.custMap?.get(r.customerId) || '',
    consignorName: r.consignorId ? caches.partyMap?.get(r.consignorId) || '' : '',
    consigneeName: r.consigneeId ? caches.partyMap?.get(r.consigneeId) || '' : '',
    productName: r.productName,
    loadingStation: r.loadingStation,
    destinationStation: r.destinationStation,
    grossWeight: Number(r.grossWeight || 0),
    tareWeight: Number(r.tareWeight || 0),
    netWeight: Number(r.netWeight || 0),
    freightRate: Number(r.freightRate || 0),
    totalFreight: Number(r.totalFreight || 0),
    gstAmount: Number(r.gstAmount || 0),
    unloadingDate: r.unloadingDate || '',
    shortageQty: Number(r.shortageQty || 0),
    unloadingStatus: r.unloadingStatus,
    podStatus: r.podStatus || 'unreturned',
    podReturnedDate: r.podReturnedDate || '',
    billingStatus: r.billingStatus,
    branchName: r.branchName || '',
    financialYear: r.financialYear || '',
    approvalStatus: r.approvalStatus,
  };
}

async function loadModuleDataset(
  companyId: number,
  moduleKey: string,
  sharedCaches: SharedReportCaches
): Promise<{ rows: HydratedModuleRow[]; fieldsMeta: Map<string, ReportFieldMeta> }> {
  const builtin = BUILTIN_DEF_MAP.get(moduleKey as ReportModuleSourceKey);
  if (builtin) {
    await ensureSharedCaches(companyId, sharedCaches);
    const fieldsMeta = new Map(builtin.fields.map((f) => [f.key, f]));

    if (moduleKey === 'lrs') {
      const data = await loadAllLrsCached(companyId, sharedCaches);
      return {
        fieldsMeta,
        rows: data.map((r) => ({
          __id: r.id,
          __rawKeys: {
            id: String(r.id),
            vehicleId: String(r.vehicleId),
            driverId: String(r.driverId),
            customerId: String(r.customerId),
            consignorId: r.consignorId ? String(r.consignorId) : '',
            consigneeId: r.consigneeId ? String(r.consigneeId) : '',
          },
          display: hydrateLrDisplay(r, sharedCaches),
        })),
      };
    }

    if (moduleKey === 'vehicles') {
      const data = await db
        .select()
        .from(vehicles)
        .where(eq(vehicles.companyId, companyId))
        .orderBy(asc(vehicles.registrationNumber));
      return {
        fieldsMeta,
        rows: data.map((v) => ({
          __id: v.id,
          __rawKeys: { id: String(v.id), vehicleId: String(v.id) },
          display: {
            registrationNumber: v.registrationNumber,
            vehicleType: v.vehicleType,
            ownerName: v.ownerName,
            ownershipType: v.ownershipType,
            capacityMt: Number(v.capacityMt || 0),
            fuelType: v.fuelType,
            fastagId: v.fastagId || '',
            insuranceExpiry: v.insuranceExpiry || '',
            fitnessExpiry: v.fitnessExpiry || '',
            status: v.status,
          },
        })),
      };
    }

    if (moduleKey === 'drivers') {
      const data = await db
        .select()
        .from(drivers)
        .where(eq(drivers.companyId, companyId))
        .orderBy(asc(drivers.fullName));
      return {
        fieldsMeta,
        rows: data.map((d) => ({
          __id: d.id,
          __rawKeys: {
            id: String(d.id),
            driverId: String(d.id),
            assignedVehicleId: d.assignedVehicleId ? String(d.assignedVehicleId) : '',
          },
          display: {
            fullName: d.fullName,
            fatherName: d.fatherName,
            mobile: d.mobile,
            licenceNumber: d.licenceNumber,
            licenceExpiry: d.licenceExpiry || '',
            salaryType: d.salaryType,
            salaryRate: Number(d.salaryRate || 0),
            assignedVehicleNumber: d.assignedVehicleId
              ? sharedCaches.vehMap?.get(d.assignedVehicleId)?.reg || ''
              : '',
            status: d.status,
          },
        })),
      };
    }

    if (moduleKey === 'customers') {
      const data = await db
        .select()
        .from(customers)
        .where(eq(customers.companyId, companyId))
        .orderBy(asc(customers.customerName));
      return {
        fieldsMeta,
        rows: data.map((c) => ({
          __id: c.id,
          __rawKeys: { id: String(c.id), customerId: String(c.id) },
          display: {
            customerName: c.customerName,
            companyName: c.companyName,
            gstin: c.gstin || '',
            mobile: c.mobile,
            contactPerson: c.contactPerson || '',
            paymentTermsDays: c.paymentTermsDays,
            creditLimit: Number(c.creditLimit || 0),
            status: c.status,
          },
        })),
      };
    }

    if (moduleKey === 'consignors_consignees') {
      const data = await db
        .select()
        .from(consignorsConsignees)
        .where(eq(consignorsConsignees.companyId, companyId))
        .orderBy(asc(consignorsConsignees.name));
      return {
        fieldsMeta,
        rows: data.map((p) => ({
          __id: p.id,
          __rawKeys: { id: String(p.id) },
          display: {
            name: p.name,
            partyType: p.partyType,
            gstin: p.gstin || '',
            city: p.city || '',
            mobile: p.mobile || '',
            status: p.status,
          },
        })),
      };
    }

    if (moduleKey === 'suppliers') {
      const data = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.companyId, companyId))
        .orderBy(asc(suppliers.supplierName));
      return {
        fieldsMeta,
        rows: data.map((s) => ({
          __id: s.id,
          __rawKeys: { id: String(s.id) },
          display: {
            supplierName: s.supplierName,
            supplierType: s.supplierType,
            gstin: s.gstin || '',
            mobile: s.mobile,
            paymentTermsDays: s.paymentTermsDays,
            status: s.status,
          },
        })),
      };
    }

    if (moduleKey === 'route_benchmarks') {
      const data = await db
        .select()
        .from(routeBenchmarks)
        .where(eq(routeBenchmarks.companyId, companyId))
        .orderBy(asc(routeBenchmarks.fromStation), asc(routeBenchmarks.toStation));
      return {
        fieldsMeta,
        rows: data.map((b) => ({
          __id: b.id,
          __rawKeys: { id: String(b.id) },
          display: {
            fromStation: b.fromStation,
            toStation: b.toStation,
            vehicleType: b.vehicleType || 'All Vehicle Types',
            idealFuelQty: Number(b.idealFuelQty || 0),
            idealFastagAmount: Number(b.idealFastagAmount || 0),
            distanceKm: b.distanceKm ? Number(b.distanceKm) : '',
            remarks: b.remarks || '',
            status: b.status,
          },
        })),
      };
    }

    if (moduleKey === 'diesel_entries') {
      await loadTripCostSourcesCached(companyId, sharedCaches);
      const data = sharedCaches.allDiesel || [];
      return {
        fieldsMeta,
        rows: data.map((d) => ({
          __id: d.id,
          __rawKeys: {
            id: String(d.id),
            vehicleId: String(d.vehicleId),
            driverId: d.driverId ? String(d.driverId) : '',
            supplierId: d.supplierId ? String(d.supplierId) : '',
          },
          display: {
            entryDate: d.entryDate,
            vehicleNumber: sharedCaches.vehMap?.get(d.vehicleId)?.reg || '',
            driverName: d.driverId ? sharedCaches.drvMap?.get(d.driverId) || '' : '',
            pumpName: d.pumpName,
            quantityLitres: Number(d.quantityLitres || 0),
            ratePerLitre: Number(d.ratePerLitre || 0),
            totalAmount: Number(d.totalAmount || 0),
            odometerReading: d.odometerReading ?? '',
            paymentMode: d.paymentMode,
            invoiceNumber: d.invoiceNumber || '',
          },
        })),
      };
    }

    if (moduleKey === 'vehicle_expenses') {
      await loadTripCostSourcesCached(companyId, sharedCaches);
      const data = sharedCaches.allExpenses || [];
      return {
        fieldsMeta,
        rows: data.map((e) => ({
          __id: e.id,
          __rawKeys: { id: String(e.id), vehicleId: String(e.vehicleId) },
          display: {
            expenseDate: e.expenseDate,
            vehicleNumber: sharedCaches.vehMap?.get(e.vehicleId)?.reg || '',
            category: e.category,
            amount: Number(e.amount || 0),
            paymentMode: e.paymentMode,
            accountName: e.accountName,
            referenceNumber: e.referenceNumber || '',
            approvalStatus: e.approvalStatus,
          },
        })),
      };
    }

    if (moduleKey === 'purchase_bills') {
      const data = await db
        .select()
        .from(purchaseBills)
        .where(eq(purchaseBills.companyId, companyId))
        .orderBy(desc(purchaseBills.billDate), desc(purchaseBills.id))
        .limit(2000);
      return {
        fieldsMeta,
        rows: data.map((p) => ({
          __id: p.id,
          __rawKeys: {
            id: String(p.id),
            supplierId: String(p.supplierId),
            vehicleId: p.vehicleId ? String(p.vehicleId) : '',
          },
          display: {
            billNumber: p.billNumber,
            vendorBillNo: p.vendorBillNo,
            billDate: p.billDate,
            dueDate: p.dueDate,
            supplierName: sharedCaches.supMap?.get(p.supplierId) || '',
            vehicleNumber: p.vehicleId ? sharedCaches.vehMap?.get(p.vehicleId)?.reg || '' : '',
            subtotal: Number(p.subtotal || 0),
            totalAmount: Number(p.totalAmount || 0),
            tdsAmount: Number(p.tdsAmount || 0),
            netPayable: Number(p.netPayable || 0),
            paidAmount: Number(p.paidAmount || 0),
            paymentStatus: p.paymentStatus,
          },
        })),
      };
    }
  }

  // Custom module loader
  const modKey = moduleKey.slice('custom:'.length);
  const [mod] = await db
    .select()
    .from(customModules)
    .where(and(eq(customModules.companyId, companyId), eq(customModules.moduleKey, modKey)))
    .limit(1);
  if (!mod) {
    return { rows: [], fieldsMeta: new Map() };
  }
  const [fields, recs] = await Promise.all([
    db
      .select()
      .from(customModuleFields)
      .where(and(eq(customModuleFields.companyId, companyId), eq(customModuleFields.moduleId, mod.id)))
      .orderBy(asc(customModuleFields.sortOrder)),
    db
      .select()
      .from(customModuleRecords)
      .where(
        and(
          eq(customModuleRecords.companyId, companyId),
          eq(customModuleRecords.moduleId, mod.id),
          eq(customModuleRecords.status, 'active')
        )
      )
      .orderBy(desc(customModuleRecords.id))
      .limit(2000),
  ]);

  const resolvedLookups = await resolveLookupMapsForRecords(companyId, fields, recs);

  const fieldsMeta = new Map<string, ReportFieldMeta>([
    ['recordNumber', { key: 'recordNumber', label: `${mod.name} No.`, dataType: 'text' }],
    ['approvalStatus', { key: 'approvalStatus', label: 'Approval Status', dataType: 'text' }],
  ]);
  for (const f of fields) {
    fieldsMeta.set(f.fieldKey, {
      key: f.fieldKey,
      label: f.label,
      dataType: mapCustomFieldTypeToReportType(f.fieldType),
      isLookup: f.fieldType === 'lookup',
    });
  }

  const rows: HydratedModuleRow[] = recs.map((rec) => {
    const rawKeys: Record<string, string> = { id: String(rec.id) };
    const display: Record<string, unknown> = {
      recordNumber: rec.recordNumber,
      approvalStatus: rec.approvalStatus,
    };
    const rLookups = resolvedLookups.get(rec.id) || {};
    for (const f of fields) {
      const rawVal = rec.data?.[f.fieldKey];
      if (f.fieldType === 'lookup') {
        rawKeys[f.fieldKey] = rawVal !== undefined && rawVal !== null ? String(rawVal) : '';
        display[f.fieldKey] = rLookups[f.fieldKey]?.label || '';
      } else if (['number', 'decimal', 'currency', 'percentage', 'formula'].includes(f.fieldType)) {
        const n = Number(rawVal);
        display[f.fieldKey] =
          rawVal !== '' && rawVal !== null && rawVal !== undefined && Number.isFinite(n) ? n : 0;
      } else if (f.fieldType === 'checkbox') {
        display[f.fieldKey] = rawVal === true || rawVal === 'true' ? 'Yes' : 'No';
      } else {
        display[f.fieldKey] = rawVal ?? '';
      }
    }
    return { __id: rec.id, __rawKeys: rawKeys, display };
  });

  return { rows, fieldsMeta };
}

function normRouteText(v?: string | null): string {
  return String(v || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function matchBenchmark(
  benchmarks: Array<typeof routeBenchmarks.$inferSelect>,
  fromStation: string,
  toStation: string,
  vehicleType?: string | null
): typeof routeBenchmarks.$inferSelect | null {
  const fNorm = normRouteText(fromStation);
  const tNorm = normRouteText(toStation);
  if (!fNorm || !tNorm) return null;
  const vNorm = normRouteText(vehicleType);

  let genericMatch: typeof routeBenchmarks.$inferSelect | null = null;
  for (const b of benchmarks) {
    if (normRouteText(b.fromStation) !== fNorm || normRouteText(b.toStation) !== tNorm) continue;
    const bType = normRouteText(b.vehicleType);
    if (vNorm && bType === vNorm) {
      return b; // exact vehicleType match wins immediately
    }
    if (!bType && !genericMatch) {
      genericMatch = b;
    }
  }
  return genericMatch;
}

function entryMentionsLr(textFields: Array<string | null | undefined>, lrNumber: string): boolean {
  const needle = lrNumber.trim().toLowerCase();
  if (!needle || needle.length < 2) return false;
  return textFields.some((t) => (t || '').toLowerCase().includes(needle));
}

function computeTripMetricsForLr(params: {
  targetLr: typeof lrs.$inferSelect;
  nextLrDate?: string | null;
  caches: SharedReportCaches;
}): {
  totalFuelLitres: number;
  totalFuelCost: number;
  totalFastagAmount: number;
  totalOtherExpenses: number;
  totalTripCost: number;
  tripBachat: number;
  fuelEntryCount: number;
  fastagEntryCount: number;
} {
  const { targetLr, nextLrDate, caches } = params;
  const vid = targetLr.vehicleId;
  const startDate = targetLr.lrDate;
  const endDate = nextLrDate || targetLr.unloadingDate || getTodayIsoIST();
  const lrNum = targetLr.lrNumber;

  const vehicleDiesel = (caches.allDiesel || []).filter((d) => d.vehicleId === vid || d.lrId === targetLr.id);
  // Priority A: explicitly linked to this LR via lrId / lrNumber / customFields / remarks / invoiceNumber
  let matchedDiesel = vehicleDiesel.filter((d) => {
    if (d.lrId && d.lrId === targetLr.id) return true;
    if (d.lrNumber && d.lrNumber.trim().toLowerCase() === lrNum.toLowerCase()) return true;
    const cf = (d.customFields || {}) as Record<string, unknown>;
    const cfStrs = Object.values(cf).map((v) => String(v ?? ''));
    return (
      cfStrs.some((s) => s === String(targetLr.id) || s.toLowerCase() === lrNum.toLowerCase()) ||
      entryMentionsLr([d.remarks, d.invoiceNumber], lrNum)
    );
  });

  // Priority B: trip date window [targetLr.lrDate, nextLrDate) (inclusive if same day or no nextLr)
  if (matchedDiesel.length === 0) {
    matchedDiesel = vehicleDiesel.filter((d) => {
      if (d.lrId && d.lrId !== targetLr.id) return false;
      if (!d.entryDate) return false;
      if (d.entryDate < startDate) return false;
      if (nextLrDate && nextLrDate > startDate) {
        return d.entryDate < nextLrDate;
      }
      return d.entryDate <= endDate;
    });
  }

  const totalFuelLitres = Number(
    matchedDiesel.reduce((s, d) => s + Number(d.quantityLitres || 0), 0).toFixed(2)
  );
  const totalFuelCost = Number(
    matchedDiesel.reduce((s, d) => s + Number(d.totalAmount || 0), 0).toFixed(2)
  );

  const vehicleExp = (caches.allExpenses || []).filter((e) => e.vehicleId === vid || e.lrId === targetLr.id);
  let matchedExpenses = vehicleExp.filter((e) => {
    if (e.lrId && e.lrId === targetLr.id) return true;
    if (e.lrNumber && e.lrNumber.trim().toLowerCase() === lrNum.toLowerCase()) return true;
    const cf = (e.customFields || {}) as Record<string, unknown>;
    const cfStrs = Object.values(cf).map((v) => String(v ?? ''));
    return (
      cfStrs.some((s) => s === String(targetLr.id) || s.toLowerCase() === lrNum.toLowerCase()) ||
      entryMentionsLr([e.remarks, e.referenceNumber], lrNum)
    );
  });

  if (matchedExpenses.length === 0) {
    matchedExpenses = vehicleExp.filter((e) => {
      if (e.lrId && e.lrId !== targetLr.id) return false;
      if (!e.expenseDate) return false;
      if (e.expenseDate < startDate) return false;
      if (nextLrDate && nextLrDate > startDate) {
        return e.expenseDate < nextLrDate;
      }
      return e.expenseDate <= endDate;
    });
  }

  const isFastagCategory = (cat: string, remarks?: string | null) =>
    /fastag|fas\s*tag|toll|nhai/i.test(`${cat} ${remarks || ''}`);

  let totalFastagAmount = 0;
  let fastagEntryCount = 0;
  let totalOtherExpenses = 0;

  for (const e of matchedExpenses) {
    const amt = Number(e.amount || 0);
    if (isFastagCategory(e.category, e.remarks)) {
      totalFastagAmount += amt;
      fastagEntryCount += 1;
    } else {
      totalOtherExpenses += amt;
    }
  }

  // Also include matching entries from any Custom Module FASTag Log
  const customFastags = (caches.customFastagEntries || []).filter((cf) => {
    if (cf.lrId && cf.lrId === targetLr.id) return true;
    if (cf.vehicleId === vid && cf.entryDate) {
      if (cf.entryDate < startDate) return false;
      if (nextLrDate && nextLrDate > startDate) return cf.entryDate < nextLrDate;
      return cf.entryDate <= endDate;
    }
    return false;
  });
  for (const cf of customFastags) {
    totalFastagAmount += cf.amount;
    fastagEntryCount += 1;
  }

  totalFastagAmount = Number(totalFastagAmount.toFixed(2));
  totalOtherExpenses = Number(totalOtherExpenses.toFixed(2));
  const totalTripCost = Number((totalFuelCost + totalFastagAmount + totalOtherExpenses).toFixed(2));
  const tripBachat = Number((Number(targetLr.totalFreight || 0) - totalTripCost).toFixed(2));

  return {
    totalFuelLitres,
    totalFuelCost,
    totalFastagAmount,
    totalOtherExpenses,
    totalTripCost,
    tripBachat,
    fuelEntryCount: matchedDiesel.length,
    fastagEntryCount,
  };
}

function evaluateHighlightRule(
  rule: ReportHighlightRule,
  rowObj: Record<string, unknown>
): boolean {
  const leftVal = rowObj[rule.leftColumnId];
  if (rule.compareMode === 'column') {
    const rightVal = rule.rightColumnId ? rowObj[rule.rightColumnId] : undefined;
    const ls = leftVal === null || leftVal === undefined ? '' : String(leftVal).trim();
    const rs = rightVal === null || rightVal === undefined ? '' : String(rightVal).trim();
    // Never trigger false numeric alerts when a benchmark or value is "Not Set" or empty
    if (ls === 'Not Set' || rs === 'Not Set' || ls === '' || rs === '') {
      return false;
    }
    return evaluateRuleCondition(
      { fieldKey: '__left', operator: rule.operator, value: rs },
      { __left: leftVal }
    );
  }
  const ls = leftVal === null || leftVal === undefined ? '' : String(leftVal).trim();
  if (ls === 'Not Set' && !['equals', 'not_equals', 'contains', 'is_empty', 'is_not_empty'].includes(rule.operator)) {
    return false;
  }
  return evaluateRuleCondition(
    { fieldKey: '__left', operator: rule.operator, value: rule.value ?? '' },
    { __left: leftVal }
  );
}

function detectDrilldownType(col: ReportColumnSpec): 'lr' | 'prev_lr' | 'vehicle' | undefined {
  if (col.kind === 'serial' || col.kind === 'formula') return undefined;
  const fk = col.fieldKey;
  const sa = col.sourceAlias;
  if (fk === 'lrNumber') return sa === 'prev_lr' ? 'prev_lr' : 'lr';
  if (fk === 'vehicleNumber' || fk === 'registrationNumber') return 'vehicle';
  if (col.kind === 'combined') {
    if (col.fieldKey === 'lrNumber' || col.secondaryFieldKey === 'lrNumber') {
      return sa === 'prev_lr' ? 'prev_lr' : 'lr';
    }
    if (col.fieldKey === 'vehicleNumber' || col.secondaryFieldKey === 'vehicleNumber') {
      return 'vehicle';
    }
  }
  return undefined;
}

export async function executeVisualReport(
  companyId: number,
  primaryModule: string,
  config: ReportConfigSpec
): Promise<ReportExecutionResult> {
  const sharedCaches: SharedReportCaches = {};
  const primaryData = await loadModuleDataset(companyId, primaryModule, sharedCaches);

  // Build joined row bundles
  let bundles: Array<Record<string, HydratedModuleRow | null>> = primaryData.rows.map((r) => ({
    primary: r,
  }));

  // Apply dateWindow filter on primary rows BEFORE enrichments so "Today's Loading entries" is super fast & exact!
  const activeRange = resolveDateRange(config.dateWindow);
  if (activeRange) {
    const primaryBuiltin = BUILTIN_DEF_MAP.get(primaryModule as ReportModuleSourceKey);
    const dateKey =
      config.dateWindow?.dateFieldKey ||
      primaryBuiltin?.primaryDateField ||
      Array.from(primaryData.fieldsMeta.values()).find((f) => f.dataType === 'date')?.key;

    if (dateKey) {
      bundles = bundles.filter((b) => {
        const raw = String(b.primary?.display[dateKey] || '').slice(0, 10);
        if (!raw) return false;
        if (activeRange.fromDate && raw < activeRange.fromDate) return false;
        if (activeRange.toDate && raw > activeRange.toDate) return false;
        return true;
      });
    }
  }

  const aliasFieldsMeta = new Map<string, Map<string, ReportFieldMeta>>([
    ['primary', primaryData.fieldsMeta],
  ]);

  // Register enrichment metadata maps
  for (const grp of REPORT_ENRICHMENT_CATALOG) {
    aliasFieldsMeta.set(grp.alias, new Map(grp.fields.map((f) => [f.key, f])));
  }

  // Standard Joins
  for (const join of config.joins || []) {
    const targetData = await loadModuleDataset(companyId, join.targetModuleKey, sharedCaches);
    aliasFieldsMeta.set(join.alias, targetData.fieldsMeta);

    if (join.direction === 'many_to_one') {
      const byId = new Map<string, HydratedModuleRow>();
      for (const tr of targetData.rows) {
        byId.set(String(tr.__id), tr);
      }
      bundles = bundles.map((b) => {
        const prim = b.primary;
        const fkVal = prim?.__rawKeys[join.localFieldKey] || '';
        return {
          ...b,
          [join.alias]: fkVal ? byId.get(fkVal) || null : null,
        };
      });
    } else {
      const byFk = new Map<string, HydratedModuleRow[]>();
      for (const tr of targetData.rows) {
        const fkVal = tr.__rawKeys[join.foreignFieldKey] || '';
        if (!fkVal) continue;
        const list = byFk.get(fkVal) || [];
        list.push(tr);
        byFk.set(fkVal, list);
      }
      const nextBundles: Array<Record<string, HydratedModuleRow | null>> = [];
      for (const b of bundles) {
        const primId = b.primary ? String(b.primary.__id) : '';
        const matches = primId ? byFk.get(primId) || [] : [];
        if (matches.length === 0) {
          nextBundles.push({ ...b, [join.alias]: null });
        } else {
          for (const m of matches) {
            nextBundles.push({ ...b, [join.alias]: m });
          }
        }
      }
      bundles = nextBundles.slice(0, 5000);
    }
  }

  // Smart Multi-Step Transport Enrichments
  const enrichments = config.enrichments || [];
  const hasPrevLrEnr = enrichments.some((e) => e.type === 'previous_lr_for_vehicle');
  const fuelEnr = enrichments.find((e) => e.type === 'trip_fuel_and_fastag');
  const benchEnr = enrichments.find((e) => e.type === 'route_benchmark_lookup');

  const missingBenchmarksMap = new Map<
    string,
    { fromStation: string; toStation: string; vehicleType?: string | null }
  >();
  const warnings: string[] = [];

  if (hasPrevLrEnr || fuelEnr || benchEnr) {
    await ensureSharedCaches(companyId, sharedCaches);
    const allLrs = await loadAllLrsCached(companyId, sharedCaches);
    if (fuelEnr) await loadTripCostSourcesCached(companyId, sharedCaches);
    if (benchEnr) await loadBenchmarksCached(companyId, sharedCaches);

    // Group LRs per vehicle sorted ascending by (lrDate, id) for exact previous/next LR traversal
    const lrsByVehicle = new Map<number, Array<typeof lrs.$inferSelect>>();
    const lrById = new Map<number, typeof lrs.$inferSelect>();
    for (const lr of allLrs) {
      lrById.set(lr.id, lr);
      const list = lrsByVehicle.get(lr.vehicleId) || [];
      list.push(lr);
      lrsByVehicle.set(lr.vehicleId, list);
    }
    for (const list of lrsByVehicle.values()) {
      list.sort((a, b) => {
        if (a.lrDate !== b.lrDate) return a.lrDate.localeCompare(b.lrDate);
        return a.id - b.id;
      });
    }

    bundles = bundles.map((b) => {
      const nextB = { ...b };
      const prim = b.primary;
      const vid = Number(
        prim?.__rawKeys.vehicleId || (primaryModule === 'vehicles' ? prim?.__id : 0) || 0
      );
      const currentLrObj = primaryModule === 'lrs' && prim ? lrById.get(prim.__id) || null : null;
      const vehLrs = vid ? lrsByVehicle.get(vid) || [] : [];

      let prevLrObj: typeof lrs.$inferSelect | null = null;
      let nextDateAfterCurrent: string | null = null;

      if (currentLrObj && vehLrs.length > 0) {
        const curIdx = vehLrs.findIndex((x) => x.id === currentLrObj.id);
        if (curIdx > 0) prevLrObj = vehLrs[curIdx - 1];
        if (curIdx >= 0 && curIdx + 1 < vehLrs.length) {
          nextDateAfterCurrent = vehLrs[curIdx + 1].lrDate;
        }
      } else if (vehLrs.length > 0) {
        // Primary is vehicles or another module: previous_lr resolves latest LR for that vehicle
        prevLrObj = vehLrs[vehLrs.length - 1];
      }

      if (hasPrevLrEnr) {
        if (prevLrObj) {
          nextB.prev_lr = {
            __id: prevLrObj.id,
            __rawKeys: {
              id: String(prevLrObj.id),
              vehicleId: String(prevLrObj.vehicleId),
              driverId: String(prevLrObj.driverId),
            },
            display: hydrateLrDisplay(prevLrObj, sharedCaches),
          };
        } else {
          nextB.prev_lr = {
            __id: 0,
            __rawKeys: {},
            display: {
              lrNumber: 'No Previous LR',
              lrDate: '',
              loadingStation: '',
              destinationStation: '',
              driverName: '',
              driverMobile: '',
              customerName: '',
              consignorName: '',
              consigneeName: '',
              productName: '',
              netWeight: 0,
              totalFreight: 0,
              unloadingStatus: '',
              podStatus: '',
            },
          };
        }
      }

      // Compute Trip Fuel & Fastag
      let computedMetrics: ReturnType<typeof computeTripMetricsForLr> | null = null;
      if (fuelEnr) {
        const usePrev = fuelEnr.targetScope === 'previous_lr';
        const targetLr = usePrev ? prevLrObj : currentLrObj || prevLrObj;
        const windowEndDate = usePrev ? currentLrObj?.lrDate || null : nextDateAfterCurrent;
        if (targetLr) {
          computedMetrics = computeTripMetricsForLr({
            targetLr,
            nextLrDate: windowEndDate,
            caches: sharedCaches,
          });
          nextB.trip_metrics = {
            __id: targetLr.id,
            __rawKeys: { id: String(targetLr.id) },
            display: { ...computedMetrics },
          };
        } else {
          nextB.trip_metrics = {
            __id: 0,
            __rawKeys: {},
            display: {
              totalFuelLitres: 0,
              totalFuelCost: 0,
              totalFastagAmount: 0,
              totalOtherExpenses: 0,
              totalTripCost: 0,
              tripBachat: 0,
              fuelEntryCount: 0,
              fastagEntryCount: 0,
            },
          };
        }
      }

      // Route Benchmark Lookup
      if (benchEnr) {
        const usePrev = benchEnr.targetScope === 'previous_lr';
        const routeLr = usePrev ? prevLrObj : currentLrObj || prevLrObj;
        const fromSt = routeLr?.loadingStation || String(prim?.display.loadingStation || '');
        const toSt = routeLr?.destinationStation || String(prim?.display.destinationStation || '');
        const vType = vid ? sharedCaches.vehMap?.get(vid)?.vehicleType || null : null;

        const bm = matchBenchmark(sharedCaches.allBenchmarks || [], fromSt, toSt, vType);
        if (bm) {
          const idealFuel = Number(bm.idealFuelQty || 0);
          const idealFastag = Number(bm.idealFastagAmount || 0);
          const actualFuel = computedMetrics ? computedMetrics.totalFuelLitres : null;
          const actualFastag = computedMetrics ? computedMetrics.totalFastagAmount : null;
          const fuelVar =
            actualFuel !== null ? Number((actualFuel - idealFuel).toFixed(2)) : null;
          const fastagVar =
            actualFastag !== null ? Number((actualFastag - idealFastag).toFixed(2)) : null;

          const fuelAuditStatus =
            fuelVar === null
              ? 'Set'
              : fuelVar > 0
              ? `Higher (+${fuelVar} L)`
              : fuelVar < 0
              ? `Saved (${Math.abs(fuelVar)} L)`
              : 'Exact Ideal';
          const fastagAuditStatus =
            fastagVar === null
              ? 'Set'
              : fastagVar > 0
              ? `Higher (+₹${fastagVar})`
              : 'Within Ideal';

          nextB.benchmark = {
            __id: bm.id,
            __rawKeys: { id: String(bm.id) },
            display: {
              idealFuelQty: idealFuel,
              idealFastagAmount: idealFastag,
              distanceKm: bm.distanceKm ? Number(bm.distanceKm) : '',
              fuelVariance: fuelVar ?? '',
              fastagVariance: fastagVar ?? '',
              fuelAuditStatus,
              fastagAuditStatus,
              benchmarkStatus: 'Set',
            },
          };
        } else {
          if (fromSt && toSt) {
            const key = `${normRouteText(fromSt)}::${normRouteText(toSt)}::${normRouteText(vType)}`;
            if (!missingBenchmarksMap.has(key)) {
              missingBenchmarksMap.set(key, {
                fromStation: fromSt,
                toStation: toSt,
                vehicleType: vType,
              });
            }
          }
          nextB.benchmark = {
            __id: 0,
            __rawKeys: {},
            display: {
              idealFuelQty: 'Not Set',
              idealFastagAmount: 'Not Set',
              distanceKm: '',
              fuelVariance: 'Not Set',
              fastagVariance: 'Not Set',
              fuelAuditStatus: 'Not Set',
              fastagAuditStatus: 'Not Set',
              benchmarkStatus: 'Not Set',
            },
          };
        }
      }

      return nextB;
    });
  }

  const missingBenchmarks = Array.from(missingBenchmarksMap.values());
  if (missingBenchmarks.length > 0) {
    const sampleRoutes = missingBenchmarks
      .slice(0, 3)
      .map((m) => `${m.fromStation} → ${m.toStation}`)
      .join(', ');
    warnings.push(
      `Route Benchmark not set for ${missingBenchmarks.length} route(s) (${sampleRoutes}${
        missingBenchmarks.length > 3 ? '…' : ''
      }). Add Ideal Fuel & Fastag under Masters → Other Masters → Route Benchmarks.`
    );
  }

  // Filter bundles safely
  const filteredBundles = bundles.filter((b) => {
    for (const flt of config.filters || []) {
      const row = b[flt.sourceAlias];
      const val = row ? row.display[flt.fieldKey] : '';
      const ok = evaluateRuleCondition(
        { fieldKey: flt.fieldKey, operator: flt.operator, value: flt.value },
        { [flt.fieldKey]: val }
      );
      if (!ok) return false;
    }
    return true;
  });

  // Effective columns
  const effectiveCols: ReportColumnSpec[] =
    config.columns && config.columns.length > 0
      ? config.columns
      : Array.from(primaryData.fieldsMeta.values())
          .slice(0, 8)
          .map((f) => ({
            id: `primary.${f.key}`,
            kind: 'field' as const,
            sourceAlias: 'primary',
            fieldKey: f.key,
            label: f.label,
            printable: true,
          }));

  const colDefs = effectiveCols.map((c, idx) => {
    const id = resolveReportColumnId(c, idx);
    const kind = c.kind || 'field';
    const meta = aliasFieldsMeta.get(c.sourceAlias)?.get(c.fieldKey);
    const dataType =
      kind === 'serial'
        ? ('number' as const)
        : kind === 'combined'
        ? ('text' as const)
        : c.dataType || meta?.dataType || ('text' as const);
    return {
      id,
      spec: c,
      kind,
      label: c.label || meta?.label || c.fieldKey,
      dataType,
      printWidthPct: c.printWidthPct,
      printable: c.printable !== false,
      align: c.align,
      drilldownType: detectDrilldownType(c),
    };
  });

  // Project flat rows + drilldown links
  const projectedEntries = filteredBundles.map((b, rowIndex) => {
    const obj: Record<string, unknown> = {};
    // Collect a flat context map for formula evaluation (both short fieldKey and alias.fieldKey)
    const formulaValues: Record<string, unknown> = {};
    for (const [alias, hRow] of Object.entries(b)) {
      if (!hRow) continue;
      for (const [k, v] of Object.entries(hRow.display)) {
        formulaValues[`${alias}.${k}`] = v;
        if (formulaValues[k] === undefined || alias === 'trip_metrics' || alias === 'benchmark') {
          formulaValues[k] = v;
        }
      }
    }

    // Pass 1: serial, field, combined
    for (const c of colDefs) {
      if (c.kind === 'serial') {
        obj[c.id] = rowIndex + 1;
      } else if (c.kind === 'combined') {
        const r1 = b[c.spec.sourceAlias];
        const r2 = b[c.spec.secondarySourceAlias || c.spec.sourceAlias];
        const v1 = r1 ? String(r1.display[c.spec.fieldKey] ?? '').trim() : '';
        const v2 = r2 && c.spec.secondaryFieldKey
          ? String(r2.display[c.spec.secondaryFieldKey] ?? '').trim()
          : '';
        const sep = c.spec.separator ?? ' / ';
        obj[c.id] = [v1, v2].filter(Boolean).join(sep);
      } else if (c.kind !== 'formula') {
        const row = b[c.spec.sourceAlias];
        const val = row ? row.display[c.spec.fieldKey] ?? '' : '';
        obj[c.id] = val;
        formulaValues[c.id] = val;
        formulaValues[c.spec.fieldKey] = val;
      }
    }

    // Pass 2: formula columns (handles "Not Set" safely)
    for (const c of colDefs) {
      if (c.kind !== 'formula') continue;
      const expr = (c.spec.formulaExpression || '').trim();
      if (!expr) {
        obj[c.id] = '';
        continue;
      }
      // If expression references any key whose value is literally "Not Set", display "Not Set" cleanly
      const mentionsNotSet = Object.entries(formulaValues).some(
        ([k, v]) => v === 'Not Set' && expr.includes(k)
      );
      if (mentionsNotSet) {
        obj[c.id] = 'Not Set';
        formulaValues[c.id] = 'Not Set';
        continue;
      }
      const res = evaluateFormula(expr, { values: formulaValues });
      const computed = res.ok ? res.value : 'Err';
      obj[c.id] = computed;
      formulaValues[c.id] = computed;
      formulaValues[c.spec.fieldKey] = computed;
    }

    // Drill-down links
    const prim = b.primary;
    const links: ReportRowDrilldownLinks = {};
    if (primaryModule === 'lrs' && prim) {
      links.lrId = prim.__id;
      links.lrNumber = String(prim.display.lrNumber || '');
      const vid = Number(prim.__rawKeys.vehicleId || 0);
      if (vid) {
        links.vehicleId = vid;
        links.vehicleNumber = String(prim.display.vehicleNumber || '');
      }
      const did = Number(prim.__rawKeys.driverId || 0);
      if (did) links.driverId = did;
      const cid = Number(prim.__rawKeys.customerId || 0);
      if (cid) links.customerId = cid;
    } else if (primaryModule === 'vehicles' && prim) {
      links.vehicleId = prim.__id;
      links.vehicleNumber = String(prim.display.registrationNumber || '');
    } else if (prim) {
      const vid = Number(prim.__rawKeys.vehicleId || 0);
      if (vid) {
        links.vehicleId = vid;
        links.vehicleNumber = String(prim.display.vehicleNumber || '');
      }
    }
    if (b.prev_lr && b.prev_lr.__id > 0) {
      links.prevLrId = b.prev_lr.__id;
      links.prevLrNumber = String(b.prev_lr.display.lrNumber || '');
    }

    return { row: obj, links };
  });

  // Optional Group By + Aggregations
  let outputCols = colDefs.map((c) => ({
    id: c.id,
    label: c.label,
    dataType: c.dataType,
    kind: c.kind,
    printWidthPct: c.printWidthPct,
    printable: c.printable,
    align: c.align,
    drilldownType: c.drilldownType,
  }));
  let outputEntries = projectedEntries;
  let grouped = false;

  if (config.groupByColumnId) {
    const groupCol = outputCols.find((c) => c.id === config.groupByColumnId);
    if (groupCol) {
      grouped = true;
      const groups = new Map<string, Array<{ row: Record<string, unknown>; links: ReportRowDrilldownLinks }>>();
      for (const entry of projectedEntries) {
        const key = String(entry.row[groupCol.id] ?? '(Unassigned)') || '(Unassigned)';
        const arr = groups.get(key) || [];
        arr.push(entry);
        groups.set(key, arr);
      }

      const aggs =
        config.aggregations && config.aggregations.length > 0
          ? config.aggregations
          : outputCols
              .filter((c) => c.kind !== 'serial' && (c.dataType === 'currency' || c.dataType === 'number'))
              .slice(0, 4)
              .map((c) => ({ columnId: c.id, fn: 'sum' as const, label: `Total ${c.label}` }));

      outputCols = [
        groupCol,
        {
          id: '__count',
          label: 'Record Count',
          dataType: 'number',
          kind: 'field',
          printable: true,
          align: 'right',
          printWidthPct: undefined,
          drilldownType: undefined,
        },
        ...aggs.map((a, idx) => {
          const base = outputCols.find((c) => c.id === a.columnId);
          return {
            id: `agg_${idx}_${a.fn}_${a.columnId}`,
            label: a.label || `${a.fn.toUpperCase()} (${base?.label || a.columnId})`,
            dataType:
              a.fn === 'count'
                ? ('number' as const)
                : base?.dataType === 'currency'
                ? ('currency' as const)
                : ('number' as const),
            kind: 'field' as const,
            printable: true,
            align: 'right' as const,
            printWidthPct: undefined,
            drilldownType: undefined,
          };
        }),
      ];

      outputEntries = Array.from(groups.entries()).map(([groupKey, items]) => {
        const row: Record<string, unknown> = {
          [groupCol.id]: groupKey,
          __count: items.length,
        };
        aggs.forEach((a, idx) => {
          const outKey = `agg_${idx}_${a.fn}_${a.columnId}`;
          const nums = items
            .map((it) => Number(it.row[a.columnId]))
            .filter((n) => Number.isFinite(n));
          if (a.fn === 'count') row[outKey] = items.length;
          else if (a.fn === 'sum') row[outKey] = Number(nums.reduce((s, n) => s + n, 0).toFixed(2));
          else if (a.fn === 'avg')
            row[outKey] = nums.length
              ? Number((nums.reduce((s, n) => s + n, 0) / nums.length).toFixed(2))
              : 0;
          else if (a.fn === 'min') row[outKey] = nums.length ? Math.min(...nums) : 0;
          else if (a.fn === 'max') row[outKey] = nums.length ? Math.max(...nums) : 0;
        });
        return { row, links: items[0]?.links || {} };
      });
    }
  }

  // Sorting
  if (config.sortByColumnId) {
    const sortId =
      outputCols.find((c) => c.id === config.sortByColumnId)?.id ||
      (grouped && config.sortByColumnId === '__count' ? '__count' : null);
    if (sortId) {
      const dir = config.sortDir === 'asc' ? 1 : -1;
      outputEntries = [...outputEntries].sort((a, b) => {
        const va = a.row[sortId];
        const vb = b.row[sortId];
        const na = Number(va);
        const nb = Number(vb);
        if (va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)) {
          return (na - nb) * dir;
        }
        return String(va ?? '').localeCompare(String(vb ?? '')) * dir;
      });
    }
  }

  // Re-number serial columns after sorting
  const serialCols = outputCols.filter((c) => c.kind === 'serial');
  if (serialCols.length > 0) {
    outputEntries.forEach((e, idx) => {
      for (const sc of serialCols) {
        e.row[sc.id] = idx + 1;
      }
    });
  }

  // Evaluate Conditional Highlighting + Alert Flags
  const highlightRules = config.highlightRules || [];
  let alertRowCount = 0;
  const slicedEntries = outputEntries.slice(0, 1000);
  const rowMeta = slicedEntries.map(({ row, links }) => {
    const cellHighlights: Record<string, ReportCellHighlightMatch> = {};
    let rowTone: ReportHighlightTone | undefined;
    let isAlert = false;

    for (const rule of highlightRules) {
      if (!evaluateHighlightRule(rule, row)) continue;
      const ruleAlert =
        typeof rule.isAlert === 'boolean'
          ? rule.isAlert
          : rule.tone === 'red' || rule.tone === 'amber';
      if (ruleAlert) isAlert = true;

      if (rule.target === 'row') {
        if (!rowTone || rule.tone === 'red') rowTone = rule.tone;
      } else {
        const targetId = rule.targetColumnId || rule.leftColumnId;
        if (!cellHighlights[targetId] || rule.tone === 'red') {
          cellHighlights[targetId] = {
            tone: rule.tone,
            label: rule.label,
            badgeText: rule.badgeText,
            isAlert: ruleAlert,
          };
        }
      }
    }

    if (isAlert) alertRowCount += 1;
    return { isAlert, rowTone, cellHighlights, links };
  });

  const outputRows = slicedEntries.map((e) => e.row);

  // Summary Totals for numeric & currency columns (excluding serial)
  const summaryTotals: Record<string, { sum?: number; avg?: number; count: number }> = {};
  for (const col of outputCols) {
    if (col.kind === 'serial') continue;
    if (col.dataType === 'currency' || col.dataType === 'number') {
      const nums = outputEntries
        .map((e) => Number(e.row[col.id]))
        .filter((n) => Number.isFinite(n));
      const sum = Number(nums.reduce((s, n) => s + n, 0).toFixed(2));
      const avg = nums.length ? Number((sum / nums.length).toFixed(2)) : 0;
      summaryTotals[col.id] = { sum, avg, count: nums.length };
    } else {
      summaryTotals[col.id] = {
        count: outputEntries.filter(
          (e) =>
            e.row[col.id] !== '' &&
            e.row[col.id] !== null &&
            e.row[col.id] !== undefined &&
            e.row[col.id] !== 'Not Set'
        ).length,
      };
    }
  }

  // Build 4 smart KPI Summary Cards
  const kpiCards: ReportKpiCard[] = [];
  kpiCards.push({
    id: 'kpi_total_rows',
    label: primaryModule === 'lrs' ? 'Vehicles / LRs Loaded' : 'Total Records',
    value: outputEntries.length.toLocaleString('en-IN'),
    subLabel:
      activeRange && config.dateWindow?.preset
        ? `Scope: ${config.dateWindow.preset.replace(/_/g, ' ')}`
        : grouped
        ? 'Grouped summary'
        : 'Matching records',
    tone: 'blue',
  });

  if (highlightRules.length > 0) {
    kpiCards.push({
      id: 'kpi_alerts',
      label: 'Flagged Alerts',
      value: alertRowCount.toLocaleString('en-IN'),
      subLabel:
        alertRowCount > 0
          ? `${Math.round((alertRowCount / Math.max(1, slicedEntries.length)) * 100)}% of rows flagged`
          : 'All rows within target',
      tone: alertRowCount > 0 ? 'rose' : 'emerald',
    });
  }

  const numericKpiCols = outputCols.filter(
    (c) =>
      c.kind !== 'serial' &&
      (c.dataType === 'currency' || c.dataType === 'number') &&
      summaryTotals[c.id]?.sum !== undefined
  );
  // Prioritize Fuel, Excess/Variance, Fastag, Bachat, Freight
  const priorityScore = (label: string) => {
    const l = label.toLowerCase();
    if (l.includes('actual fuel') || l.includes('total fuel')) return 1;
    if (l.includes('variance') || l.includes('excess')) return 2;
    if (l.includes('fastag')) return 3;
    if (l.includes('bachat') || l.includes('profit')) return 4;
    if (l.includes('freight') || l.includes('amount')) return 5;
    return 10;
  };
  const rankedKpiCols = [...numericKpiCols].sort(
    (a, b) => priorityScore(a.label) - priorityScore(b.label)
  );
  for (const col of rankedKpiCols) {
    if (kpiCards.length >= 4) break;
    const stats = summaryTotals[col.id];
    const isVariance = /variance|excess/i.test(col.label);
    let displayVal = formatReportValue(stats.sum, col.dataType);
    let tone: ReportKpiCard['tone'] = 'slate';
    if (isVariance) {
      // Compute total positive excess only when variance column
      const excessTotal = Number(
        outputEntries
          .map((e) => Number(e.row[col.id]))
          .filter((n) => Number.isFinite(n) && n > 0)
          .reduce((s, n) => s + n, 0)
          .toFixed(2)
      );
      displayVal =
        col.dataType === 'currency'
          ? formatReportValue(excessTotal, 'currency')
          : `${excessTotal.toLocaleString('en-IN')} L`;
      tone = excessTotal > 0 ? 'rose' : 'emerald';
    } else if (/bachat|profit/i.test(col.label)) {
      tone = (stats.sum || 0) >= 0 ? 'emerald' : 'rose';
    }
    kpiCards.push({
      id: `kpi_${col.id}`,
      label: isVariance ? `Total Excess (${col.label.replace(/variance/i, '').trim() || 'Fuel'})` : `Total ${col.label}`,
      value: displayVal,
      subLabel: stats.avg !== undefined ? `Avg: ${formatReportValue(stats.avg, col.dataType)}` : undefined,
      tone,
    });
  }

  // Chart data extraction
  let chartData: Array<{ label: string; value: number }> = [];
  if (config.chartType && config.chartType !== 'none') {
    const labelColId =
      config.chartLabelColumnId && outputCols.some((c) => c.id === config.chartLabelColumnId)
        ? config.chartLabelColumnId
        : outputCols.find((c) => c.kind !== 'serial')?.id;
    const valueColId =
      config.chartValueColumnId && outputCols.some((c) => c.id === config.chartValueColumnId)
        ? config.chartValueColumnId
        : outputCols.find((c) => c.kind !== 'serial' && (c.dataType === 'currency' || c.dataType === 'number'))?.id;

    if (labelColId && valueColId) {
      const aggMap = new Map<string, number>();
      for (const r of outputRows) {
        const lbl = String(r[labelColId] ?? 'Other').trim() || 'Other';
        const val = Number(r[valueColId]);
        if (!Number.isFinite(val)) continue;
        aggMap.set(lbl, Number(((aggMap.get(lbl) || 0) + val).toFixed(2)));
      }
      chartData = Array.from(aggMap.entries())
        .map(([label, value]) => ({ label, value }))
        .slice(0, 20);
    }
  }

  return {
    columns: outputCols,
    rows: outputRows,
    rowMeta,
    kpiCards,
    alertRowCount,
    missingBenchmarks,
    warnings,
    summaryTotals,
    chartData,
    totalRows: outputEntries.length,
    grouped,
    appliedDateWindow: config.dateWindow || null,
  };
}

// ==================== VALIDATION SCHEMAS ====================
const operatorEnum = z.enum([
  'equals',
  'not_equals',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'is_empty',
  'is_not_empty',
]);

const reportConfigSchema = z.object({
  joins: z
    .array(
      z.object({
        joinId: z.string().min(1),
        alias: z.string().regex(/^[a-zA-Z0-9_]{1,20}$/),
        targetModuleKey: z.string().min(1).max(100),
        direction: z.enum(['many_to_one', 'one_to_many']),
        localFieldKey: z.string().min(1).max(80),
        foreignFieldKey: z.string().min(1).max(80),
      })
    )
    .max(5)
    .default([]),
  enrichments: z
    .array(
      z.object({
        type: z.enum([
          'previous_lr_for_vehicle',
          'trip_fuel_and_fastag',
          'route_benchmark_lookup',
        ]),
        targetScope: z.enum(['current_lr', 'previous_lr']).optional(),
      })
    )
    .max(5)
    .optional()
    .default([]),
  dateWindow: z
    .object({
      preset: z.enum(['all', 'today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'custom']),
      dateFieldKey: z.string().max(80).optional(),
      fromDate: z.string().max(20).optional(),
      toDate: z.string().max(20).optional(),
    })
    .optional()
    .nullable(),
  columns: z
    .array(
      z.object({
        id: z.string().max(120).optional(),
        kind: z.enum(['field', 'combined', 'formula', 'serial']).optional(),
        sourceAlias: z.string().min(1).max(30),
        fieldKey: z.string().min(1).max(100),
        label: z.string().min(1).max(120),
        secondarySourceAlias: z.string().max(30).optional(),
        secondaryFieldKey: z.string().max(100).optional(),
        separator: z.string().max(16).optional(),
        formulaExpression: z.string().max(260).optional(),
        dataType: z.enum(['text', 'number', 'currency', 'date', 'boolean']).optional(),
        printWidthPct: z.coerce.number().min(2).max(100).optional(),
        printable: z.boolean().optional(),
        align: z.enum(['left', 'center', 'right']).optional(),
      })
    )
    .max(30)
    .default([]),
  filters: z
    .array(
      z.object({
        sourceAlias: z.string().min(1).max(30),
        fieldKey: z.string().min(1).max(80),
        operator: operatorEnum,
        value: z.string().max(200).optional(),
      })
    )
    .max(15)
    .default([]),
  highlightRules: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        label: z.string().max(120).optional(),
        target: z.enum(['cell', 'row']),
        targetColumnId: z.string().max(120).optional(),
        leftColumnId: z.string().min(1).max(120),
        operator: operatorEnum,
        compareMode: z.enum(['value', 'column']),
        value: z.string().max(160).optional(),
        rightColumnId: z.string().max(120).optional(),
        tone: z.enum(['red', 'green', 'amber', 'blue']),
        isAlert: z.boolean().optional(),
        badgeText: z.string().max(50).optional(),
      })
    )
    .max(16)
    .optional()
    .default([]),
  groupByColumnId: z.string().max(120).optional().nullable(),
  aggregations: z
    .array(
      z.object({
        columnId: z.string().min(1).max(120),
        fn: z.enum(['sum', 'avg', 'count', 'min', 'max']),
        label: z.string().min(1).max(120),
      })
    )
    .max(10)
    .optional(),
  sortByColumnId: z.string().max(120).optional().nullable(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  chartType: z.enum(['none', 'bar', 'line', 'pie']).optional(),
  chartLabelColumnId: z.string().max(120).optional().nullable(),
  chartValueColumnId: z.string().max(120).optional().nullable(),
  printOrientation: z.enum(['portrait', 'landscape']).optional(),
});

const dashboardConfigSchema = z
  .object({
    defaultAlertsOnly: z.boolean().optional(),
    maxRows: z.coerce.number().int().min(3).max(100).optional(),
    autoRefreshSec: z.coerce.number().int().min(0).max(3600).optional(),
  })
  .optional()
  .default({});

const savedReportSchema = z.object({
  name: z.string().trim().min(2, 'Report name is required').max(140),
  description: z.string().trim().max(400).optional().nullable(),
  primaryModule: z.string().trim().min(1).max(100),
  config: reportConfigSchema,
  isSharedWithCompany: z.boolean().default(true),
  showOnDashboard: z.boolean().optional().default(false),
  dashboardOrder: z.coerce.number().int().min(0).max(999).optional().default(0),
  dashboardConfig: dashboardConfigSchema,
});

// ==================== REPORT ROUTES ====================
reportsRouter.get('/catalog', async (req: AuthRequest, res) => {
  try {
    const catalog = await buildReportCatalogForUser(req);
    res.json(catalog);
  } catch (error) {
    console.error('[Reports API] GET /catalog error:', error);
    res.status(500).json({ error: 'Failed to load report module catalog' });
  }
});

reportsRouter.get('/saved', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const isOwner = isCompanyOwnerRequest(req);
    const rows = await db
      .select()
      .from(savedReports)
      .where(
        isOwner
          ? eq(savedReports.companyId, cid)
          : and(eq(savedReports.companyId, cid), eq(savedReports.isSharedWithCompany, true))
      )
      .orderBy(desc(savedReports.showOnDashboard), asc(savedReports.dashboardOrder), desc(savedReports.updatedAt));

    const enriched = await Promise.all(
      rows.map(async (r) => {
        const cfg = (r.config || {}) as unknown as ReportConfigSpec;
        const involved = collectInvolvedModulesForConfig(r.primaryModule, cfg);
        const perm = await verifyUserCanAccessReportModules(req, involved);
        return {
          ...r,
          canRun: perm.allowed,
          blockedReason: perm.allowed ? null : perm.reason,
        };
      })
    );

    res.json(enriched);
  } catch (error) {
    console.error('[Reports API] GET /saved error:', error);
    res.status(500).json({ error: 'Failed to load saved reports' });
  }
});

reportsRouter.post('/saved', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can save custom report templates.' });
    }
    const parsed = savedReportSchema.parse(req.body);
    const involved = collectInvolvedModulesForConfig(
      parsed.primaryModule,
      parsed.config as unknown as ReportConfigSpec
    );
    const permCheck = await verifyUserCanAccessReportModules(req, involved);
    if (!permCheck.allowed) {
      return res.status(403).json({ error: permCheck.reason });
    }

    const [created] = await db
      .insert(savedReports)
      .values({
        companyId: req.companyId!,
        name: parsed.name,
        description: parsed.description || null,
        primaryModule: parsed.primaryModule,
        config: parsed.config as unknown as Record<string, unknown>,
        isSharedWithCompany: parsed.isSharedWithCompany,
        showOnDashboard: parsed.showOnDashboard,
        dashboardOrder: parsed.dashboardOrder,
        dashboardConfig: parsed.dashboardConfig as unknown as Record<string, unknown>,
        createdBy: req.dbUser!.id,
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'saved_report',
      entityId: created.id,
      summary: `Created report "${created.name}" on ${created.primaryModule}${
        created.showOnDashboard ? ' (Pinned to Dashboard)' : ''
      }`,
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid report configuration' });
    }
    console.error('[Reports API] POST /saved error:', error);
    res.status(500).json({ error: 'Failed to save report' });
  }
});

reportsRouter.put('/saved/:id', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can modify saved reports.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid report ID' });
    const parsed = savedReportSchema.parse(req.body);

    const involved = collectInvolvedModulesForConfig(
      parsed.primaryModule,
      parsed.config as unknown as ReportConfigSpec
    );
    const permCheck = await verifyUserCanAccessReportModules(req, involved);
    if (!permCheck.allowed) {
      return res.status(403).json({ error: permCheck.reason });
    }

    const [existing] = await db
      .select({ id: savedReports.id, dashboardOrder: savedReports.dashboardOrder })
      .from(savedReports)
      .where(and(eq(savedReports.id, id), eq(savedReports.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Saved report not found' });

    const effectiveDashboardOrder =
      req.body?.dashboardOrder !== undefined ? parsed.dashboardOrder : existing.dashboardOrder;

    const [updated] = await db
      .update(savedReports)
      .set({
        name: parsed.name,
        description: parsed.description || null,
        primaryModule: parsed.primaryModule,
        config: parsed.config as unknown as Record<string, unknown>,
        isSharedWithCompany: parsed.isSharedWithCompany,
        showOnDashboard: parsed.showOnDashboard,
        dashboardOrder: effectiveDashboardOrder,
        dashboardConfig: parsed.dashboardConfig as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(and(eq(savedReports.id, id), eq(savedReports.companyId, req.companyId!)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Saved report not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'saved_report',
      entityId: updated.id,
      summary: `Updated saved report "${updated.name}" on ${updated.primaryModule}${
        updated.showOnDashboard ? ' (Pinned to Dashboard)' : ''
      }`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid report configuration' });
    }
    res.status(500).json({ error: 'Failed to update saved report' });
  }
});

reportsRouter.patch('/saved/:id/dashboard-pin', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can pin/unpin Dashboard reports.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid report ID' });

    const body = z
      .object({
        showOnDashboard: z.boolean(),
        dashboardConfig: dashboardConfigSchema.optional(),
      })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(savedReports)
      .where(and(eq(savedReports.id, id), eq(savedReports.companyId, req.companyId!)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Saved report not found' });

    const mergedDashCfg = {
      ...((existing.dashboardConfig || {}) as Record<string, unknown>),
      ...(body.dashboardConfig || {}),
    };

    const [updated] = await db
      .update(savedReports)
      .set({
        showOnDashboard: body.showOnDashboard,
        dashboardConfig: mergedDashCfg,
        updatedAt: new Date(),
      })
      .where(and(eq(savedReports.id, id), eq(savedReports.companyId, req.companyId!)))
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'saved_report',
      entityId: id,
      summary: `${body.showOnDashboard ? 'Pinned' : 'Unpinned'} report "${updated.name}" on Dashboard`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid pin settings' });
    }
    res.status(500).json({ error: 'Failed to update Dashboard pin' });
  }
});

reportsRouter.post('/saved/:id/duplicate', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can duplicate report templates.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid report ID' });

    const [orig] = await db
      .select()
      .from(savedReports)
      .where(and(eq(savedReports.id, id), eq(savedReports.companyId, req.companyId!)))
      .limit(1);
    if (!orig) return res.status(404).json({ error: 'Saved report not found' });

    const [copy] = await db
      .insert(savedReports)
      .values({
        companyId: req.companyId!,
        name: `${orig.name} (Copy)`.slice(0, 140),
        description: orig.description,
        primaryModule: orig.primaryModule,
        config: orig.config,
        isSharedWithCompany: orig.isSharedWithCompany,
        showOnDashboard: false,
        dashboardOrder: orig.dashboardOrder,
        dashboardConfig: orig.dashboardConfig,
        createdBy: req.dbUser!.id,
      })
      .returning();

    res.status(201).json(copy);
  } catch (error) {
    console.error('[Reports API] POST /saved/:id/duplicate error:', error);
    res.status(500).json({ error: 'Failed to duplicate saved report' });
  }
});

reportsRouter.delete('/saved/:id', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can delete saved reports.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid report ID' });
    const [deleted] = await db
      .delete(savedReports)
      .where(and(eq(savedReports.id, id), eq(savedReports.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Saved report not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'saved_report',
      entityId: id,
      summary: `Deleted saved report "${deleted.name}"`,
    });

    res.json({ deletedId: id });
  } catch {
    res.status(500).json({ error: 'Failed to delete saved report' });
  }
});

reportsRouter.post('/run', async (req: AuthRequest, res) => {
  try {
    const body = z
      .object({
        primaryModule: z.string().trim().min(1).max(100),
        config: reportConfigSchema,
      })
      .parse(req.body);

    const involved = collectInvolvedModulesForConfig(
      body.primaryModule,
      body.config as unknown as ReportConfigSpec
    );
    const permCheck = await verifyUserCanAccessReportModules(req, involved);
    if (!permCheck.allowed) {
      return res.status(403).json({ error: permCheck.reason });
    }

    const result = await executeVisualReport(
      req.companyId!,
      body.primaryModule,
      body.config as unknown as ReportConfigSpec
    );
    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid report query' });
    }
    console.error('[Reports API] POST /run error:', error);
    res.status(500).json({ error: 'Failed to execute custom report' });
  }
});

reportsRouter.post('/saved/:id/run', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid report ID' });

    const [rep] = await db
      .select()
      .from(savedReports)
      .where(and(eq(savedReports.id, id), eq(savedReports.companyId, req.companyId!)))
      .limit(1);
    if (!rep) return res.status(404).json({ error: 'Saved report not found' });
    if (!isCompanyOwnerRequest(req) && !rep.isSharedWithCompany) {
      return res.status(403).json({ error: 'This saved report is private to the Company Owner.' });
    }

    const cfg = (rep.config || {}) as unknown as ReportConfigSpec;
    const involved = collectInvolvedModulesForConfig(rep.primaryModule, cfg);
    const permCheck = await verifyUserCanAccessReportModules(req, involved);
    if (!permCheck.allowed) {
      return res.status(403).json({ error: permCheck.reason });
    }

    const result = await executeVisualReport(req.companyId!, rep.primaryModule, cfg);
    res.json({ report: rep, result });
  } catch (error) {
    console.error('[Reports API] POST /saved/:id/run error:', error);
    res.status(500).json({ error: 'Failed to run saved report' });
  }
});

// ==================== DASHBOARD PINNED REPORTS ====================
reportsRouter.get('/dashboard-pinned', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const isOwner = isCompanyOwnerRequest(req);
    const pinned = await db
      .select()
      .from(savedReports)
      .where(
        isOwner
          ? and(eq(savedReports.companyId, cid), eq(savedReports.showOnDashboard, true))
          : and(
              eq(savedReports.companyId, cid),
              eq(savedReports.showOnDashboard, true),
              eq(savedReports.isSharedWithCompany, true)
            )
      )
      .orderBy(asc(savedReports.dashboardOrder), desc(savedReports.updatedAt))
      .limit(8);

    const widgets: Array<{
      report: typeof savedReports.$inferSelect;
      result: ReportExecutionResult;
    }> = [];

    for (const rep of pinned) {
      const cfg = (rep.config || {}) as unknown as ReportConfigSpec;
      const involved = collectInvolvedModulesForConfig(rep.primaryModule, cfg);
      const perm = await verifyUserCanAccessReportModules(req, involved);
      if (!perm.allowed) continue; // Strictly hide reports the user doesn't have permission for
      const result = await executeVisualReport(cid, rep.primaryModule, cfg);
      widgets.push({ report: rep, result });
    }

    res.json(widgets);
  } catch (error) {
    console.error('[Reports API] GET /dashboard-pinned error:', error);
    res.status(500).json({ error: 'Failed to load pinned dashboard reports' });
  }
});

// ==================== AI REPORT GENERATOR ====================
reportsRouter.post('/ai-generate', async (req: AuthRequest, res) => {
  try {
    const body = z
      .object({
        prompt: z.string().trim().min(3, 'Describe the report or edit you want to apply.').max(2000),
        conversationHistory: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant']),
              content: z.string().max(2000),
            })
          )
          .max(12)
          .optional(),
        currentDraft: z.any().optional(),
        editingReportId: z.coerce.number().int().positive().optional().nullable(),
      })
      .parse(req.body);

    const catalog = await buildReportCatalogForUser(req);
    if (catalog.length === 0) {
      return res.status(403).json({
        error: 'You do not have view permission for any ERP reporting modules.',
      });
    }

    let resolvedCurrentDraft = body.currentDraft || null;
    let isEditingSavedReport = false;

    if (body.editingReportId) {
      if (!isCompanyOwnerRequest(req)) {
        return res.status(403).json({
          error: 'Only the Company Owner can edit saved reports with AI.',
        });
      }
      const [existingReport] = await db
        .select()
        .from(savedReports)
        .where(and(eq(savedReports.id, body.editingReportId), eq(savedReports.companyId, req.companyId!)))
        .limit(1);
      if (!existingReport) {
        return res.status(404).json({ error: 'Saved report not found in this company.' });
      }
      isEditingSavedReport = true;
      if (!resolvedCurrentDraft) {
        resolvedCurrentDraft = {
          name: existingReport.name,
          description: existingReport.description || '',
          primaryModule: existingReport.primaryModule,
          config: existingReport.config as unknown as ReportConfigSpec,
          showOnDashboard: Boolean(existingReport.showOnDashboard),
          dashboardConfig: (existingReport.dashboardConfig || {}) as ReportDashboardConfig,
        };
      }
    }

    const [activeCompany] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, req.companyId!))
      .limit(1);

    const plan = await generateAiReportConfiguration({
      companyName: activeCompany?.name || 'VahanLedger Company',
      prompt: body.prompt,
      catalog,
      conversationHistory: body.conversationHistory,
      currentDraft: resolvedCurrentDraft,
      isEditingSavedReport,
    });

    // Double-check RBAC across every module referenced by the generated draft
    const involved = collectInvolvedModulesForConfig(
      plan.reportDraft.primaryModule,
      plan.reportDraft.config
    );
    const permCheck = await verifyUserCanAccessReportModules(req, involved);
    if (!permCheck.allowed) {
      return res.status(403).json({ error: permCheck.reason });
    }

    // Run live preview immediately
    const previewResult = await executeVisualReport(
      req.companyId!,
      plan.reportDraft.primaryModule,
      plan.reportDraft.config
    );

    res.json({
      ...plan,
      previewResult,
    });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid AI report request' });
    }
    console.error('[Reports API] POST /ai-generate error:', error);
    res.status(500).json({ error: error?.message || 'AI Report Generator failed' });
  }
});

// ==================== EXCEL (.XLSX) EXPORT ====================
function neutralizeExcelCell(v: unknown): string | number {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v);
  if (/^[=+\-@]/.test(s)) return `'${s}`;
  return s;
}

reportsRouter.post('/export-xlsx', async (req: AuthRequest, res) => {
  try {
    const body = z
      .object({
        reportName: z.string().trim().max(140).optional().default('Custom Report'),
        primaryModule: z.string().trim().min(1).max(100),
        config: reportConfigSchema,
        alertsOnly: z.boolean().optional().default(false),
      })
      .parse(req.body);

    const involved = collectInvolvedModulesForConfig(
      body.primaryModule,
      body.config as unknown as ReportConfigSpec
    );
    const permCheck = await verifyUserCanAccessReportModules(req, involved);
    if (!permCheck.allowed) {
      return res.status(403).json({ error: permCheck.reason });
    }

    const result = await executeVisualReport(
      req.companyId!,
      body.primaryModule,
      body.config as unknown as ReportConfigSpec
    );

    const wb = new ExcelJS.Workbook();
    wb.creator = 'VahanLedger ERP';
    wb.created = new Date();
    const ws = wb.addWorksheet(body.reportName.slice(0, 28).replace(/[*?:\\/[\]]/g, '') || 'Report');

    const cols = result.columns;
    ws.columns = cols.map((c) => ({
      header: c.label,
      key: c.id,
      width: Math.max(12, Math.min(34, Math.round((c.printWidthPct || 12) * 1.4))),
    }));

    const headerRow = ws.getRow(1);
    headerRow.height = 24;
    headerRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    const filteredRows = result.rows
      .map((row, idx) => ({ row, meta: result.rowMeta?.[idx] }))
      .filter((entry) => (!body.alertsOnly ? true : Boolean(entry.meta?.isAlert)));

    for (const { row, meta } of filteredRows) {
      const rowData: Record<string, unknown> = {};
      for (const c of cols) {
        rowData[c.id] = neutralizeExcelCell(row[c.id]);
      }
      const added = ws.addRow(rowData);
      cols.forEach((c, cIdx) => {
        const cell = added.getCell(cIdx + 1);
        if (c.dataType === 'currency') cell.numFmt = '₹#,##0.00';
        else if (c.dataType === 'number' && c.kind !== 'serial') cell.numFmt = '#,##0.00';

        const hl = meta?.cellHighlights?.[c.id];
        const tone = hl?.tone || meta?.rowTone;
        if (tone === 'red') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { color: { argb: 'FFB91C1C' }, bold: true };
        } else if (tone === 'green') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
          cell.font = { color: { argb: 'FF15803D' }, bold: true };
        } else if (tone === 'amber') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          cell.font = { color: { argb: 'FFB45309' }, bold: true };
        }
      });
    }

    // Totals footer row
    if (filteredRows.length > 0) {
      const totalsObj: Record<string, unknown> = {};
      cols.forEach((c, idx) => {
        if (idx === 0) {
          totalsObj[c.id] = 'TOTAL';
        } else if (c.kind !== 'serial' && (c.dataType === 'currency' || c.dataType === 'number')) {
          const sum = filteredRows
            .map((r) => Number(r.row[c.id]))
            .filter((n) => Number.isFinite(n))
            .reduce((s, n) => s + n, 0);
          totalsObj[c.id] = Number(sum.toFixed(2));
        } else {
          totalsObj[c.id] = '';
        }
      });
      const foot = ws.addRow(totalsObj);
      foot.font = { bold: true };
      foot.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      });
    }

    if (cols.length > 0) {
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: Math.max(1, filteredRows.length + 1), column: cols.length },
      };
    }

    const buf = await wb.xlsx.writeBuffer();
    const slug = body.reportName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 40);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="vahanledger_${slug}_${new Date().toISOString().slice(0, 10)}.xlsx"`
    );
    res.send(Buffer.from(buf));
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid Excel export query' });
    }
    console.error('[Reports API] POST /export-xlsx error:', error);
    res.status(500).json({ error: 'Failed to export Excel workbook' });
  }
});

// ==================== CLICK-TO-OPEN RECORD DRILL-DOWN ====================
reportsRouter.get('/drilldown/:entityType/:id', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const entityType = req.params.entityType;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid record ID' });
    }

    if (entityType === 'lr') {
      if (!userHasBuiltinPerm(req, 'operations.view')) {
        return res.status(403).json({ error: 'Access denied: Operations view permission required.' });
      }
      const [lr] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.id, id), eq(lrs.companyId, cid)))
        .limit(1);
      if (!lr) return res.status(404).json({ error: 'LR record not found' });

      const caches: SharedReportCaches = {};
      await ensureSharedCaches(cid, caches);
      await loadTripCostSourcesCached(cid, caches);
      const benchmarks = await loadBenchmarksCached(cid, caches);

      // Find next LR for trip window boundary
      const vehLrs = await db
        .select({ id: lrs.id, lrDate: lrs.lrDate })
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), eq(lrs.vehicleId, lr.vehicleId)))
        .orderBy(asc(lrs.lrDate), asc(lrs.id));
      const idx = vehLrs.findIndex((x) => x.id === lr.id);
      const nextLrDate = idx >= 0 && idx + 1 < vehLrs.length ? vehLrs[idx + 1].lrDate : null;

      const metrics = computeTripMetricsForLr({ targetLr: lr, nextLrDate, caches });
      const vInfo = caches.vehMap?.get(lr.vehicleId);
      const benchmark = matchBenchmark(
        benchmarks,
        lr.loadingStation,
        lr.destinationStation,
        vInfo?.vehicleType || null
      );

      const startDate = lr.lrDate;
      const endDate = nextLrDate || lr.unloadingDate || getTodayIsoIST();
      const linkedDiesel = (caches.allDiesel || [])
        .filter((d) => {
          if (d.vehicleId !== lr.vehicleId) return false;
          if (entryMentionsLr([d.remarks, d.invoiceNumber], lr.lrNumber)) return true;
          if (!d.entryDate || d.entryDate < startDate) return false;
          return nextLrDate && nextLrDate > startDate
            ? d.entryDate < nextLrDate
            : d.entryDate <= endDate;
        })
        .slice(0, 15);

      const linkedExpenses = (caches.allExpenses || [])
        .filter((e) => {
          if (e.vehicleId !== lr.vehicleId) return false;
          if (entryMentionsLr([e.remarks, e.referenceNumber], lr.lrNumber)) return true;
          if (!e.expenseDate || e.expenseDate < startDate) return false;
          return nextLrDate && nextLrDate > startDate
            ? e.expenseDate < nextLrDate
            : e.expenseDate <= endDate;
        })
        .slice(0, 15);

      return res.json({
        entityType: 'lr',
        lr: {
          id: lr.id,
          ...hydrateLrDisplay(lr, caches),
          remarks: lr.remarks,
        },
        metrics,
        benchmark: benchmark
          ? {
              fromStation: benchmark.fromStation,
              toStation: benchmark.toStation,
              vehicleType: benchmark.vehicleType,
              idealFuelQty: Number(benchmark.idealFuelQty || 0),
              idealFastagAmount: Number(benchmark.idealFastagAmount || 0),
            }
          : null,
        dieselEntries: linkedDiesel.map((d) => ({
          id: d.id,
          entryDate: d.entryDate,
          pumpName: d.pumpName,
          quantityLitres: Number(d.quantityLitres || 0),
          ratePerLitre: Number(d.ratePerLitre || 0),
          totalAmount: Number(d.totalAmount || 0),
          invoiceNumber: d.invoiceNumber || '',
        })),
        expenses: linkedExpenses.map((e) => ({
          id: e.id,
          expenseDate: e.expenseDate,
          category: e.category,
          amount: Number(e.amount || 0),
          paymentMode: e.paymentMode,
          referenceNumber: e.referenceNumber || '',
          remarks: e.remarks || '',
        })),
      });
    }

    if (entityType === 'vehicle') {
      if (!userHasBuiltinPerm(req, 'masters.view') && !userHasBuiltinPerm(req, 'operations.view')) {
        return res.status(403).json({ error: 'Access denied: Fleet view permission required.' });
      }
      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, id), eq(vehicles.companyId, cid)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Vehicle not found' });

      const [recentLrs, recentDiesel, recentExpenses] = await Promise.all([
        db
          .select()
          .from(lrs)
          .where(and(eq(lrs.companyId, cid), eq(lrs.vehicleId, veh.id)))
          .orderBy(desc(lrs.lrDate), desc(lrs.id))
          .limit(10),
        db
          .select()
          .from(dieselEntries)
          .where(and(eq(dieselEntries.companyId, cid), eq(dieselEntries.vehicleId, veh.id)))
          .orderBy(desc(dieselEntries.entryDate), desc(dieselEntries.id))
          .limit(10),
        db
          .select()
          .from(vehicleExpenses)
          .where(and(eq(vehicleExpenses.companyId, cid), eq(vehicleExpenses.vehicleId, veh.id)))
          .orderBy(desc(vehicleExpenses.expenseDate), desc(vehicleExpenses.id))
          .limit(10),
      ]);

      return res.json({
        entityType: 'vehicle',
        vehicle: {
          id: veh.id,
          registrationNumber: veh.registrationNumber,
          vehicleType: veh.vehicleType,
          ownerName: veh.ownerName,
          ownershipType: veh.ownershipType,
          capacityMt: Number(veh.capacityMt || 0),
          fastagId: veh.fastagId,
          status: veh.status,
          insuranceExpiry: veh.insuranceExpiry,
          fitnessExpiry: veh.fitnessExpiry,
        },
        recentLrs: recentLrs.map((r) => ({
          id: r.id,
          lrNumber: r.lrNumber,
          lrDate: r.lrDate,
          loadingStation: r.loadingStation,
          destinationStation: r.destinationStation,
          netWeight: Number(r.netWeight || 0),
          totalFreight: Number(r.totalFreight || 0),
          unloadingStatus: r.unloadingStatus,
          podStatus: r.podStatus,
        })),
        dieselEntries: recentDiesel.map((d) => ({
          id: d.id,
          entryDate: d.entryDate,
          pumpName: d.pumpName,
          quantityLitres: Number(d.quantityLitres || 0),
          totalAmount: Number(d.totalAmount || 0),
        })),
        expenses: recentExpenses.map((e) => ({
          id: e.id,
          expenseDate: e.expenseDate,
          category: e.category,
          amount: Number(e.amount || 0),
          remarks: e.remarks || '',
        })),
      });
    }

    return res.status(400).json({ error: `Unsupported drilldown entity "${entityType}".` });
  } catch (error) {
    console.error('[Reports API] GET /drilldown error:', error);
    res.status(500).json({ error: 'Failed to load record details' });
  }
});
