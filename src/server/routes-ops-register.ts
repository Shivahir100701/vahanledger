import { Router } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { db } from '../db/index.ts';
import {
  companies,
  consignorsConsignees,
  customers,
  documents,
  driverVehicleAssignments,
  drivers,
  formConfigs,
  lrs,
  partyOrders,
  referenceMasters,
  suppliers,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { validateBuiltinCustomFields } from './builtin-custom-validator.ts';
import {
  normAlphaNumClient,
  normalizeEntityClient,
  resolveBillingCustomerFromConsignor,
} from '../lib/master-matcher.ts';
import {
  computeFinancialYearFromDate,
  computeLrAmounts,
  formatOwnershipLabel,
  LrAttachmentItem,
  LrBulkApplyResponse,
  LrBulkApplyRowResult,
  LrImportCommitResponse,
  LrImportPreviewResponse,
  LrImportPreviewRow,
  LrIntegrityIssue,
  LrRegisterFilters,
  LrRegisterKpis,
  LrRegisterResponse,
  LrRegisterRow,
  LrRegisterSortKey,
  normalizeOwnershipBucket,
} from '../shared/lr-register-types.ts';

export const opsRegisterRouter = Router();

const MAX_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_IMPORT_ROWS = 500;
const OPS_ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const OPS_MAX_DOC_BYTES = 4 * 1024 * 1024; // 4 MB

function neutralizeSpreadsheetFormula(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const raw = typeof val === 'number' ? String(val) : neutralizeSpreadsheetFormula(val);
  if (raw.includes(',') || raw.includes('"') || raw.includes('\n') || raw.includes('\r')) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function sanitizeZipSegment(name: string, fallback = 'file'): string {
  const cleaned = name
    .replace(/[\\/]+/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/[^\w.\-\s()]/g, '_')
    .trim();
  return cleaned || fallback;
}

function normalizeMatchKey(val?: string | null): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-_/.]+/g, '');
}

function normalizeDateCell(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  if (!s) return '';
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = dmy[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  // YYYY/MM/DD
  const ymd = s.match(/^(\d{4})[\/](\d{1,2})[\/](\d{1,2})$/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return s;
}

function parseCsvText(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

async function buildEnrichedLrRegister(companyId: number) {
  const [
    companyRows,
    lrRows,
    vehicleRows,
    driverRows,
    assignmentRows,
    customerRows,
    partyRows,
    docRows,
    orderRows,
    supplierRows,
  ] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
    db
      .select()
      .from(lrs)
      .where(eq(lrs.companyId, companyId))
      .orderBy(desc(lrs.lrDate), desc(lrs.id)),
    db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
    db.select().from(drivers).where(eq(drivers.companyId, companyId)),
    db
      .select()
      .from(driverVehicleAssignments)
      .where(eq(driverVehicleAssignments.companyId, companyId))
      .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id)),
    db.select().from(customers).where(eq(customers.companyId, companyId)),
    db
      .select()
      .from(consignorsConsignees)
      .where(eq(consignorsConsignees.companyId, companyId)),
    db
      .select({
        id: documents.id,
        entityType: documents.entityType,
        entityId: documents.entityId,
      })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.entityType, 'LR'))),
    db
      .select({ id: partyOrders.id, orderNumber: partyOrders.orderNumber })
      .from(partyOrders)
      .where(eq(partyOrders.companyId, companyId)),
    db
      .select({ id: suppliers.id, supplierName: suppliers.supplierName })
      .from(suppliers)
      .where(eq(suppliers.companyId, companyId)),
  ]);

  const activeCompany = companyRows[0] || null;
  const vehicleMap = new Map(vehicleRows.map((v) => [v.id, v]));
  const driverMap = new Map(driverRows.map((d) => [d.id, d]));
  const customerMap = new Map(customerRows.map((c) => [c.id, c]));
  const partyMap = new Map(partyRows.map((p) => [p.id, p]));
  const orderMap = new Map(orderRows.map((o) => [o.id, o]));
  const supplierMap = new Map(supplierRows.map((s) => [s.id, s]));

  // Map LR ID -> Set of document IDs
  const docsByLrId = new Map<number, Set<number>>();
  const docIdSet = new Set(docRows.map((d) => d.id));
  for (const d of docRows) {
    const numId = Number(d.entityId);
    if (Number.isInteger(numId) && numId > 0) {
      let set = docsByLrId.get(numId);
      if (!set) {
        set = new Set<number>();
        docsByLrId.set(numId, set);
      }
      set.add(d.id);
    }
  }

  // Group assignments by vehicleId
  const assignmentsByVehicle = new Map<number, typeof assignmentRows>();
  for (const a of assignmentRows) {
    const arr = assignmentsByVehicle.get(a.vehicleId) || [];
    arr.push(a);
    assignmentsByVehicle.set(a.vehicleId, arr);
  }

  // Count normalized (lrNumber + financialYear) occurrences for duplicate detection
  const lrNumberFyCounts = new Map<string, number>();
  for (const r of lrRows) {
    const fy = r.financialYear || computeFinancialYearFromDate(r.lrDate);
    const key = `${fy}::${r.lrNumber.trim().toUpperCase().replace(/\s+/g, '')}`;
    lrNumberFyCounts.set(key, (lrNumberFyCounts.get(key) || 0) + 1);
  }

  const enrichedRows: LrRegisterRow[] = lrRows.map((lr) => {
    const veh = vehicleMap.get(lr.vehicleId);
    const drv = driverMap.get(lr.driverId);
    const cust = customerMap.get(lr.customerId);
    const consignor = lr.consignorId ? partyMap.get(lr.consignorId) : undefined;
    const consignee = lr.consigneeId ? partyMap.get(lr.consigneeId) : undefined;
    const fy = lr.financialYear || computeFinancialYearFromDate(lr.lrDate);
    const branchName = lr.branchName || activeCompany?.city || null;

    const lrDocSet = new Set<number>(docsByLrId.get(lr.id) || []);
    if (lr.attachmentDocId && docIdSet.has(lr.attachmentDocId)) {
      lrDocSet.add(lr.attachmentDocId);
    } else if (lr.attachmentDocId) {
      lrDocSet.add(lr.attachmentDocId);
    }
    const attachmentCount = lrDocSet.size;

    const integrityIssues: LrIntegrityIssue[] = [];
    const netWt = Number(lr.netWeight || 0);
    const rate = Number(lr.freightRate || 0);

    if (!Number.isFinite(netWt) || netWt <= 0) {
      integrityIssues.push({
        code: 'MISSING_WEIGHT',
        severity: 'error',
        message: 'Net weight is missing or zero.',
      });
    }
    if (!Number.isFinite(rate) || rate <= 0) {
      integrityIssues.push({
        code: 'MISSING_RATE',
        severity: 'error',
        message: 'Freight rate is missing or zero.',
      });
    }
    if (!cust) {
      integrityIssues.push({
        code: 'MISSING_CUSTOMER',
        severity: 'error',
        message: 'Billing / payable customer is missing.',
      });
    }
    if (!consignor) {
      integrityIssues.push({
        code: 'MISSING_CONSIGNOR',
        severity: 'warning',
        message: 'Consignor party is not linked.',
      });
    }
    if (!consignee) {
      integrityIssues.push({
        code: 'MISSING_CONSIGNEE',
        severity: 'warning',
        message: 'Consignee party is not linked.',
      });
    }

    // Driver assignment on date check
    if (!drv) {
      integrityIssues.push({
        code: 'UNASSIGNED_DRIVER',
        severity: 'error',
        message: 'Driver record is missing.',
      });
    } else {
      const vehAssigns = assignmentsByVehicle.get(lr.vehicleId) || [];
      const matchedAssign = vehAssigns.find(
        (a) => a.assignedDate <= lr.lrDate && (!a.unassignedDate || lr.lrDate <= a.unassignedDate)
      );
      const fallbackMatch =
        drv.assignedVehicleId === lr.vehicleId &&
        (!drv.vehicleAssignedFrom || drv.vehicleAssignedFrom <= lr.lrDate) &&
        (!drv.vehicleAssignedTo || lr.lrDate <= drv.vehicleAssignedTo);
      if (matchedAssign && matchedAssign.driverId !== lr.driverId) {
        const expectedDrv = driverMap.get(matchedAssign.driverId);
        integrityIssues.push({
          code: 'UNASSIGNED_DRIVER',
          severity: 'warning',
          message: `Driver mismatch on ${lr.lrDate}${expectedDrv ? ` (assigned: ${expectedDrv.fullName})` : ''}.`,
        });
      } else if (!matchedAssign && !fallbackMatch) {
        integrityIssues.push({
          code: 'UNASSIGNED_DRIVER',
          severity: 'warning',
          message: `No active vehicle-driver assignment found for ${lr.lrDate}.`,
        });
      }
    }

    // Unloading checks
    if (lr.unloadingStatus === 'completed') {
      if (!lr.unloadingDate) {
        integrityIssues.push({
          code: 'MISSING_UNLOADING_DATE',
          severity: 'error',
          message: 'Unloading is completed but Unloading Date is missing.',
        });
      }
      const unloadedWt = Number(lr.unloadingNetWeight || 0);
      const shortage = Number(lr.shortageQty || 0);
      if (netWt > 0 && (shortage / netWt > 0.05 || unloadedWt > netWt * 1.05)) {
        const pct = ((Math.abs(netWt - unloadedWt) / netWt) * 100).toFixed(1);
        integrityIssues.push({
          code: 'ABNORMAL_SHORTAGE',
          severity: 'warning',
          message: `Abnormal unloading variance (${pct}% vs loaded net wt).`,
        });
      }
    }

    // Duplicate LR within company + FY
    const dupKey = `${fy}::${lr.lrNumber.trim().toUpperCase().replace(/\s+/g, '')}`;
    if ((lrNumberFyCounts.get(dupKey) || 0) > 1) {
      integrityIssues.push({
        code: 'DUPLICATE_LR',
        severity: 'error',
        message: `Duplicate LR number "${lr.lrNumber}" in FY ${fy}.`,
      });
    }

    // POD returned without uploaded attachment
    if (lr.podStatus === 'returned' && attachmentCount === 0) {
      integrityIssues.push({
        code: 'MISSING_POD_ATTACHMENT',
        severity: 'warning',
        message: 'POD marked Returned, but no POD/LR document is attached.',
      });
    }

    const ownershipType =
      lr.ownershipType === 'market' ? 'market_hired' : veh?.ownershipType || 'owned';
    const linkedOrder = lr.orderId ? orderMap.get(lr.orderId) : undefined;
    const marketVendor = lr.marketVendorId ? supplierMap.get(lr.marketVendorId) : undefined;

    return {
      id: lr.id,
      lrNumber: lr.lrNumber,
      lrDate: lr.lrDate,
      financialYear: fy,
      branchName,
      vehicleId: lr.vehicleId,
      vehicleNumber: veh?.registrationNumber || `Vehicle #${lr.vehicleId}`,
      vehicleType: veh?.vehicleType || '',
      ownershipType,
      ownershipBucket: normalizeOwnershipBucket(ownershipType),
      vehicleOwnerName: marketVendor?.supplierName || veh?.ownerName || '',
      orderId: lr.orderId ?? null,
      orderPlanId: lr.orderPlanId ?? null,
      orderNumber: linkedOrder?.orderNumber ?? null,
      marketVendorId: lr.marketVendorId ?? null,
      marketVendorName: marketVendor?.supplierName ?? null,
      loadingStatus: lr.loadingStatus || (lr.unloadingStatus === 'completed' ? 'unloaded' : 'loaded'),
      rateBasis: lr.rateBasis || 'loading_weight',
      additionalDocDetails: lr.additionalDocDetails ?? null,
      driverId: lr.driverId,
      driverName: drv ? `${drv.fullName} S/o ${drv.fatherName}` : `Driver #${lr.driverId}`,
      customerId: lr.customerId,
      customerName: cust?.customerName || `Customer #${lr.customerId}`,
      consignorId: lr.consignorId,
      consignorName: consignor?.name || '',
      consigneeId: lr.consigneeId,
      consigneeName: consignee?.name || '',
      productName: lr.productName,
      loadingStation: lr.loadingStation,
      destinationStation: lr.destinationStation,
      grossWeight: lr.grossWeight || '0.000',
      tareWeight: lr.tareWeight || '0.000',
      netWeight: lr.netWeight || '0.000',
      freightRate: lr.freightRate || '0.00',
      totalFreight: lr.totalFreight || '0.00',
      gstRate: lr.gstRate || '0.00',
      gstAmount: lr.gstAmount || '0.00',
      poNumber: lr.poNumber,
      freightOrderNumber: lr.freightOrderNumber,
      gatePassNumber: lr.gatePassNumber,
      vesselDetails: lr.vesselDetails,
      terminalJetty: lr.terminalJetty,
      tankNumber: lr.tankNumber,
      billOfEntry: lr.billOfEntry,
      returnStation: lr.returnStation,
      loadedKm: lr.loadedKm,
      returnKm: lr.returnKm,
      totalRoundTripKm: lr.totalRoundTripKm,
      estimatedTripHours: lr.estimatedTripHours,
      routeIntelCache: (lr.routeIntelCache as Record<string, any> | null) || null,
      consigneeAddress: consignee?.address || null,
      consigneeCity: consignee?.city || null,
      consigneeMapAddress: consignee?.mapAddress || null,
      unloadingDate: lr.unloadingDate,
      unloadingNetWeight: lr.unloadingNetWeight,
      shortageQty: lr.shortageQty,
      unloadingStatus: lr.unloadingStatus,
      billingStatus: lr.billingStatus,
      podStatus: lr.podStatus || 'unreturned',
      podReturnedDate: lr.podReturnedDate,
      ewayBillNumber: lr.ewayBillNumber ?? null,
      ewayBillDate: lr.ewayBillDate ?? null,
      ewayBillValidUntil: lr.ewayBillValidUntil ?? null,
      tripSettlementStatus: lr.tripSettlementStatus || 'pending',
      tripSettledDate: lr.tripSettledDate ?? null,
      approvalStatus: lr.approvalStatus || 'none',
      remarks: lr.remarks,
      attachmentDocId: lr.attachmentDocId,
      attachmentCount,
      ocrExtractedData: lr.ocrExtractedData || null,
      customFields: lr.customFields || {},
      integrityIssues,
      hasIntegrityErrors: integrityIssues.length > 0,
      createdAt: lr.createdAt ? lr.createdAt.toISOString() : null,
      updatedAt: lr.updatedAt ? lr.updatedAt.toISOString() : null,
    };
  });

  return {
    activeCompany,
    rows: enrichedRows,
    vehicleRows,
    driverRows,
    assignmentRows,
    customerRows,
    partyRows,
  };
}

function applyRegisterFilters(
  rows: LrRegisterRow[],
  filters: Partial<LrRegisterFilters>
): LrRegisterRow[] {
  const q = (filters.search || '').trim().toLowerCase();
  const vq = (filters.vesselSearch || '').trim().toLowerCase();
  const fy = (filters.financialYear || '').trim();
  const dateFrom = (filters.dateFrom || '').trim();
  const dateTo = (filters.dateTo || '').trim();
  const branch = (filters.branchName || '').trim().toLowerCase();
  const consignorId = filters.consignorId ? Number(filters.consignorId) : null;
  const consigneeId = filters.consigneeId ? Number(filters.consigneeId) : null;
  const customerId = filters.customerId ? Number(filters.customerId) : null;
  const vehicleId = filters.vehicleId ? Number(filters.vehicleId) : null;
  const ownershipType = (filters.ownershipType || '').trim();
  const driverId = filters.driverId ? Number(filters.driverId) : null;
  const vehicleOwner = (filters.vehicleOwner || '').trim().toLowerCase();
  const loadingStation = (filters.loadingStation || '').trim().toLowerCase();
  const destinationStation = (filters.destinationStation || '').trim().toLowerCase();
  const productName = (filters.productName || '').trim().toLowerCase();
  const unloadingStatus = (filters.unloadingStatus || '').trim();
  const billingStatus = (filters.billingStatus || '').trim();
  const podStatus = (filters.podStatus || '').trim();
  const hasAttachments = (filters.hasAttachments || '').trim();
  const hasIntegrityErrors = Boolean(filters.hasIntegrityErrors);

  return rows.filter((r) => {
    if (fy && r.financialYear !== fy) return false;
    if (dateFrom && r.lrDate < dateFrom) return false;
    if (dateTo && r.lrDate > dateTo) return false;
    if (branch && (r.branchName || '').toLowerCase() !== branch) return false;
    if (consignorId && r.consignorId !== consignorId) return false;
    if (consigneeId && r.consigneeId !== consigneeId) return false;
    if (customerId && r.customerId !== customerId) return false;
    if (vehicleId && r.vehicleId !== vehicleId) return false;
    if (ownershipType && r.ownershipBucket !== ownershipType) return false;
    if (driverId && r.driverId !== driverId) return false;
    if (vehicleOwner && r.vehicleOwnerName.toLowerCase() !== vehicleOwner) return false;
    if (loadingStation && r.loadingStation.toLowerCase() !== loadingStation) return false;
    if (destinationStation && r.destinationStation.toLowerCase() !== destinationStation) return false;
    if (productName && r.productName.toLowerCase() !== productName) return false;
    if (unloadingStatus && r.unloadingStatus !== unloadingStatus) return false;
    if (billingStatus && r.billingStatus !== billingStatus) return false;
    if (podStatus && r.podStatus !== podStatus) return false;
    if (hasAttachments === 'yes' && r.attachmentCount === 0) return false;
    if (hasAttachments === 'no' && r.attachmentCount > 0) return false;
    if (hasIntegrityErrors && !r.hasIntegrityErrors) return false;

    if (vq) {
      const portMeta = `${r.vesselDetails || ''} ${r.freightOrderNumber || ''} ${r.tankNumber || ''} ${r.billOfEntry || ''}`.toLowerCase();
      if (!portMeta.includes(vq)) return false;
    }

    if (q) {
      const hay = [
        r.lrNumber,
        r.lrDate,
        r.vehicleNumber,
        r.vehicleOwnerName,
        r.driverName,
        r.customerName,
        r.consignorName,
        r.consigneeName,
        r.productName,
        r.loadingStation,
        r.destinationStation,
        r.branchName || '',
        r.vesselDetails || '',
        r.freightOrderNumber || '',
        r.tankNumber || '',
        r.billOfEntry || '',
        r.poNumber || '',
        r.ewayBillNumber || '',
        r.remarks || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function sortRegisterRows(
  rows: LrRegisterRow[],
  sortBy: LrRegisterSortKey,
  sortDir: 'asc' | 'desc'
): LrRegisterRow[] {
  const mult = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case 'lrDate':
        cmp = a.lrDate.localeCompare(b.lrDate) || a.id - b.id;
        break;
      case 'lrNumber':
        cmp = a.lrNumber.localeCompare(b.lrNumber, undefined, { numeric: true });
        break;
      case 'vehicleNumber':
        cmp = a.vehicleNumber.localeCompare(b.vehicleNumber);
        break;
      case 'customerName':
        cmp = a.customerName.localeCompare(b.customerName);
        break;
      case 'consignorName':
        cmp = a.consignorName.localeCompare(b.consignorName);
        break;
      case 'productName':
        cmp = a.productName.localeCompare(b.productName);
        break;
      case 'netWeight':
        cmp = Number(a.netWeight || 0) - Number(b.netWeight || 0);
        break;
      case 'shortageQty':
        cmp = Number(a.shortageQty || 0) - Number(b.shortageQty || 0);
        break;
      case 'totalFreight':
        cmp = Number(a.totalFreight || 0) - Number(b.totalFreight || 0);
        break;
      case 'unloadingStatus':
        cmp = a.unloadingStatus.localeCompare(b.unloadingStatus);
        break;
      case 'billingStatus':
        cmp = a.billingStatus.localeCompare(b.billingStatus);
        break;
      case 'podStatus':
        cmp = a.podStatus.localeCompare(b.podStatus);
        break;
      default:
        cmp = a.lrDate.localeCompare(b.lrDate) || a.id - b.id;
    }
    return cmp * mult;
  });
}

function computeKpis(rows: LrRegisterRow[]): LrRegisterKpis {
  let totalNetWeightMt = 0;
  let pendingUnloadingCount = 0;
  let pendingUnloadingNetWeightMt = 0;
  let unbilledTotalCount = 0;
  let unbilledOwnCount = 0;
  let unbilledAttachedCount = 0;
  let unbilledMarketCount = 0;
  let unbilledFreightTotal = 0;
  let unreturnedPodCount = 0;
  let integrityErrorCount = 0;

  for (const r of rows) {
    const net = Number(r.netWeight || 0);
    totalNetWeightMt += net;

    if (r.unloadingStatus !== 'completed') {
      pendingUnloadingCount++;
      pendingUnloadingNetWeightMt += net;
    }

    if (r.billingStatus === 'unbilled') {
      unbilledTotalCount++;
      unbilledFreightTotal += Number(r.totalFreight || 0);
      if (r.ownershipBucket === 'owned') unbilledOwnCount++;
      else if (r.ownershipBucket === 'attached') unbilledAttachedCount++;
      else unbilledMarketCount++;
    }

    if (r.podStatus !== 'returned') {
      unreturnedPodCount++;
    }

    if (r.hasIntegrityErrors) {
      integrityErrorCount++;
    }
  }

  return {
    totalLrs: rows.length,
    totalNetWeightMt: Number(totalNetWeightMt.toFixed(3)),
    pendingUnloadingCount,
    pendingUnloadingNetWeightMt: Number(pendingUnloadingNetWeightMt.toFixed(3)),
    unbilledTotalCount,
    unbilledOwnCount,
    unbilledAttachedCount,
    unbilledMarketCount,
    unbilledFreightTotal: Number(unbilledFreightTotal.toFixed(2)),
    unreturnedPodCount,
    integrityErrorCount,
  };
}

// ============================================================================
// STEP 1: SERVER-SIDE LOADING REGISTER QUERY (KPIS, FILTERS, SORT, PAGINATION, INTEGRITY)
// ============================================================================
opsRegisterRouter.get(
  '/lrs/register',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const q = req.query as Record<string, string | undefined>;
      const page = Math.max(1, Number(q.page || 1) || 1);
      const rawPageSize = Number(q.pageSize || 25) || 25;
      const pageSize = [25, 50, 100].includes(rawPageSize) ? rawPageSize : 25;
      const sortBy = (q.sortBy || 'lrDate') as LrRegisterSortKey;
      const sortDir: 'asc' | 'desc' = q.sortDir === 'asc' ? 'asc' : 'desc';

      const filters: Partial<LrRegisterFilters> = {
        search: q.search || '',
        vesselSearch: q.vesselSearch || '',
        financialYear: q.financialYear || '',
        dateFrom: q.dateFrom || '',
        dateTo: q.dateTo || '',
        branchName: q.branchName || '',
        consignorId: q.consignorId || '',
        consigneeId: q.consigneeId || '',
        customerId: q.customerId || '',
        vehicleId: q.vehicleId || '',
        ownershipType: (q.ownershipType || '') as any,
        driverId: q.driverId || '',
        vehicleOwner: q.vehicleOwner || '',
        loadingStation: q.loadingStation || '',
        destinationStation: q.destinationStation || '',
        productName: q.productName || '',
        unloadingStatus: (q.unloadingStatus || '') as any,
        billingStatus: (q.billingStatus || '') as any,
        podStatus: (q.podStatus || '') as any,
        hasAttachments: (q.hasAttachments || '') as any,
        hasIntegrityErrors: q.hasIntegrityErrors === 'true' || q.hasIntegrityErrors === '1',
      };

      const { rows: allRows } = await buildEnrichedLrRegister(req.companyId!);

      // KPIs respect selected Financial Year if set, otherwise company-wide
      const kpiScopeRows = filters.financialYear
        ? allRows.filter((r) => r.financialYear === filters.financialYear)
        : allRows;
      const kpis = computeKpis(kpiScopeRows);

      const filterOptions = {
        financialYears: Array.from(new Set(allRows.map((r) => r.financialYear).filter(Boolean))).sort().reverse(),
        branches: Array.from(new Set(allRows.map((r) => r.branchName).filter(Boolean) as string[])).sort(),
        loadingStations: Array.from(new Set(allRows.map((r) => r.loadingStation).filter(Boolean))).sort(),
        destinationStations: Array.from(new Set(allRows.map((r) => r.destinationStation).filter(Boolean))).sort(),
        products: Array.from(new Set(allRows.map((r) => r.productName).filter(Boolean))).sort(),
        vehicleOwners: Array.from(new Set(allRows.map((r) => r.vehicleOwnerName).filter(Boolean))).sort(),
      };

      const filtered = applyRegisterFilters(allRows, filters);
      const sorted = sortRegisterRows(filtered, sortBy, sortDir);

      const totals = {
        filteredCount: sorted.length,
        totalNetWeightMt: Number(
          sorted.reduce((sum, r) => sum + Number(r.netWeight || 0), 0).toFixed(3)
        ),
        totalUnloadedWeightMt: Number(
          sorted.reduce((sum, r) => sum + Number(r.unloadingNetWeight || 0), 0).toFixed(3)
        ),
        totalShortageMt: Number(
          sorted.reduce((sum, r) => sum + Number(r.shortageQty || 0), 0).toFixed(3)
        ),
        totalFreight: Number(
          sorted.reduce((sum, r) => sum + Number(r.totalFreight || 0), 0).toFixed(2)
        ),
        totalGst: Number(
          sorted.reduce((sum, r) => sum + Number(r.gstAmount || 0), 0).toFixed(2)
        ),
      };

      const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * pageSize;
      const pagedRows = sorted.slice(start, start + pageSize);

      const payload: LrRegisterResponse = {
        rows: pagedRows,
        totalCount: sorted.length,
        page: safePage,
        pageSize,
        totalPages,
        kpis,
        totals,
        filterOptions,
      };
      res.json(payload);
    } catch (error) {
      console.error('[Ops Register API] GET /lrs/register failed:', error);
      res.status(500).json({ error: 'Failed to load enhanced Loading Register' });
    }
  }
);

// ============================================================================
// STEP 2: TRANSACTIONAL BULK APPLY ALL (WITH DRY-RUN PREVIEW & AUDIT LOG)
// ============================================================================
const bulkApplySchema = z.object({
  lrIds: z.array(z.coerce.number().int().positive()).min(1).max(200),
  previewOnly: z.boolean().default(false),
  skipBlocked: z.boolean().default(false),
  allowBilledOverride: z.boolean().default(false),
  updates: z.object({
    consignorId: z.coerce.number().int().positive().nullable().optional(),
    consigneeId: z.coerce.number().int().positive().nullable().optional(),
    customerId: z.coerce.number().int().positive().optional(),
    vehicleId: z.coerce.number().int().positive().optional(),
    loadingStation: z.string().trim().min(1).max(120).optional(),
    destinationStation: z.string().trim().min(1).max(120).optional(),
    productName: z.string().trim().min(1).max(120).optional(),
    lrDate: z.string().trim().min(8).max(20).optional(),
    branchName: z.string().trim().max(100).nullable().optional(),
    billingStatus: z.enum(['unbilled', 'billed', 'hold']).optional(),
    podStatus: z.enum(['unreturned', 'returned']).optional(),
    podReturnedDate: z.string().trim().max(20).nullable().optional(),
    freightRate: z.coerce.number().min(0).optional(),
  }),
});

opsRegisterRouter.post(
  '/lrs/bulk-apply',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = bulkApplySchema.parse(req.body);
      const companyId = req.companyId!;
      const updates = parsed.updates;
      const updateKeys = Object.keys(updates).filter(
        (k) => (updates as Record<string, unknown>)[k] !== undefined
      );

      if (updateKeys.length === 0) {
        return res.status(400).json({ error: 'Select at least one field to update in Bulk Apply.' });
      }

      // Verify master ownership within same companyId
      if (updates.vehicleId) {
        const [v] = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(and(eq(vehicles.id, updates.vehicleId), eq(vehicles.companyId, companyId)))
          .limit(1);
        if (!v) return res.status(403).json({ error: 'Selected vehicle does not belong to the active company.' });
      }
      if (updates.customerId) {
        const [c] = await db
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.id, updates.customerId), eq(customers.companyId, companyId)))
          .limit(1);
        if (!c) return res.status(403).json({ error: 'Selected billing customer does not belong to the active company.' });
      }
      if (updates.consignorId) {
        const [p] = await db
          .select({ id: consignorsConsignees.id })
          .from(consignorsConsignees)
          .where(and(eq(consignorsConsignees.id, updates.consignorId), eq(consignorsConsignees.companyId, companyId)))
          .limit(1);
        if (!p) return res.status(403).json({ error: 'Selected consignor does not belong to the active company.' });
      }
      if (updates.consigneeId) {
        const [p] = await db
          .select({ id: consignorsConsignees.id })
          .from(consignorsConsignees)
          .where(and(eq(consignorsConsignees.id, updates.consigneeId), eq(consignorsConsignees.companyId, companyId)))
          .limit(1);
        if (!p) return res.status(403).json({ error: 'Selected consignee does not belong to the active company.' });
      }

      const uniqueIds = Array.from(new Set(parsed.lrIds));
      const targetRows = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, companyId), inArray(lrs.id, uniqueIds)));

      if (targetRows.length === 0) {
        return res.status(404).json({ error: 'No matching LRs found in the active company.' });
      }
      if (targetRows.length !== uniqueIds.length) {
        return res.status(403).json({
          error: 'One or more selected LRs do not belong to the active company or no longer exist.',
        });
      }

      const canOverrideBilled =
        Boolean(parsed.allowBilledOverride) &&
        Boolean(
          req.permissions?.includes('finance.write') ||
            req.permissions?.includes('company.manage') ||
            req.dbUser?.isSuperAdmin
        );

      const protectedKeysOnBilled = new Set([
        'consignorId',
        'consigneeId',
        'customerId',
        'vehicleId',
        'loadingStation',
        'destinationStation',
        'productName',
        'lrDate',
        'billingStatus',
        'freightRate',
      ]);
      const touchesProtectedBilledField = updateKeys.some((k) => protectedKeysOnBilled.has(k));

      // Preload assignments if vehicleId or lrDate is changing
      let vehAssignments: Array<typeof driverVehicleAssignments.$inferSelect> = [];
      if (updates.vehicleId || updates.lrDate) {
        vehAssignments = await db
          .select()
          .from(driverVehicleAssignments)
          .where(eq(driverVehicleAssignments.companyId, companyId))
          .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id));
      }

      const todayStr = new Date().toISOString().slice(0, 10);
      const results: LrBulkApplyRowResult[] = [];
      const eligibleMutations: Array<{
        id: number;
        lrNumber: string;
        patch: Record<string, unknown>;
        beforeFreight: number;
        afterFreight: number;
      }> = [];

      for (const row of targetRows) {
        if (row.approvalStatus === 'pending') {
          results.push({
            lrId: row.id,
            lrNumber: row.lrNumber,
            status: 'blocked',
            reason: 'Locked: pending approval workflow decision.',
          });
          continue;
        }
        const isBilledOrPaid = row.billingStatus === 'billed' || row.billingStatus === 'paid';
        if (isBilledOrPaid && touchesProtectedBilledField && !canOverrideBilled) {
          results.push({
            lrId: row.id,
            lrNumber: row.lrNumber,
            status: 'blocked',
            reason: `Locked: LR is already ${row.billingStatus}. Only POD / Branch updates are allowed unless Finance override is permitted.`,
          });
          continue;
        }

        const patch: Record<string, unknown> = { updatedAt: new Date() };
        if (updates.consignorId !== undefined) patch.consignorId = updates.consignorId;
        if (updates.consigneeId !== undefined) patch.consigneeId = updates.consigneeId;
        if (updates.customerId !== undefined) patch.customerId = updates.customerId;
        if (updates.loadingStation !== undefined) patch.loadingStation = updates.loadingStation;
        if (updates.destinationStation !== undefined) patch.destinationStation = updates.destinationStation;
        if (updates.productName !== undefined) patch.productName = updates.productName;
        if (updates.branchName !== undefined) patch.branchName = updates.branchName || null;
        if (updates.billingStatus !== undefined) patch.billingStatus = updates.billingStatus;

        if (updates.podStatus !== undefined) {
          patch.podStatus = updates.podStatus;
          if (updates.podStatus === 'returned') {
            patch.podReturnedDate = updates.podReturnedDate || row.podReturnedDate || todayStr;
          } else {
            patch.podReturnedDate = null;
          }
        } else if (updates.podReturnedDate !== undefined) {
          patch.podReturnedDate = updates.podReturnedDate || null;
        }

        const nextDate = updates.lrDate ?? row.lrDate;
        const nextVehicleId = updates.vehicleId ?? row.vehicleId;
        if (updates.lrDate !== undefined) {
          patch.lrDate = updates.lrDate;
          patch.financialYear = computeFinancialYearFromDate(updates.lrDate);
        }
        if (updates.vehicleId !== undefined) {
          patch.vehicleId = updates.vehicleId;
        }
        if (updates.vehicleId !== undefined || updates.lrDate !== undefined) {
          const matchedAssign = vehAssignments.find(
            (a) =>
              a.vehicleId === nextVehicleId &&
              a.assignedDate <= nextDate &&
              (!a.unassignedDate || nextDate <= a.unassignedDate)
          );
          if (matchedAssign) {
            patch.driverId = matchedAssign.driverId;
          }
        }

        const beforeFreight = Number(row.totalFreight || 0);
        let afterFreight = beforeFreight;
        if (updates.freightRate !== undefined) {
          const amounts = computeLrAmounts({
            netWeight: Number(row.netWeight || 0),
            freightRate: Number(updates.freightRate),
            rateBasis: row.rateBasis,
            gstRate: 0,
            defaultGstRate: 0,
          });
          patch.freightRate = amounts.freightRate.toFixed(2);
          patch.totalFreight = amounts.totalFreight.toFixed(2);
          patch.gstRate = '0.00';
          patch.gstAmount = '0.00';
          afterFreight = amounts.totalFreight;
        }

        // Keep shortage quantity synchronized whenever unloading net weight is already recorded
        if (row.unloadingNetWeight !== null && row.unloadingNetWeight !== undefined) {
          const loadedNet = Number(row.netWeight || 0);
          const unloadedNet = Number(row.unloadingNetWeight || 0);
          const recomputedShortage = Math.max(0, loadedNet - unloadedNet).toFixed(3);
          if (recomputedShortage !== String(row.shortageQty ?? '0.000')) {
            patch.shortageQty = recomputedShortage;
          }
        }

        eligibleMutations.push({
          id: row.id,
          lrNumber: row.lrNumber,
          patch,
          beforeFreight,
          afterFreight,
        });
        results.push({
          lrId: row.id,
          lrNumber: row.lrNumber,
          status: parsed.previewOnly ? 'eligible' : 'updated',
          beforeFreight,
          afterFreight,
        });
      }

      const blockedCount = results.filter((r) => r.status === 'blocked').length;

      if (parsed.previewOnly) {
        const resp: LrBulkApplyResponse = {
          previewOnly: true,
          requestedCount: targetRows.length,
          eligibleCount: eligibleMutations.length,
          updatedCount: 0,
          blockedCount,
          results,
        };
        return res.json(resp);
      }

      if (blockedCount > 0 && !parsed.skipBlocked) {
        return res.status(409).json({
          error: `${blockedCount} selected LR(s) are protected/locked. Enable "Skip locked LRs" or review the blocked rows before applying.`,
          previewOnly: false,
          requestedCount: targetRows.length,
          eligibleCount: eligibleMutations.length,
          updatedCount: 0,
          blockedCount,
          results,
        });
      }

      if (eligibleMutations.length === 0) {
        return res.status(409).json({
          error: 'No selected LRs were eligible for bulk update.',
          previewOnly: false,
          requestedCount: targetRows.length,
          eligibleCount: 0,
          updatedCount: 0,
          blockedCount,
          results,
        });
      }

      // Atomic transaction across all eligible rows
      await db.transaction(async (tx) => {
        for (const item of eligibleMutations) {
          await tx
            .update(lrs)
            .set(item.patch as any)
            .where(and(eq(lrs.id, item.id), eq(lrs.companyId, companyId)));
        }
      });

      await logAudit({
        companyId,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'BULK_UPDATE',
        entityType: 'lr',
        entityId: eligibleMutations.map((m) => m.id).join(',').slice(0, 120),
        summary: `Bulk updated ${eligibleMutations.length} LR(s) [${updateKeys.join(', ')}]${blockedCount > 0 ? ` (${blockedCount} locked skipped)` : ''}`,
        changes: {
          fieldsUpdated: updateKeys,
          updates,
          updatedLrNumbers: eligibleMutations.map((m) => m.lrNumber),
          blockedCount,
        },
      });

      const resp: LrBulkApplyResponse = {
        previewOnly: false,
        requestedCount: targetRows.length,
        eligibleCount: eligibleMutations.length,
        updatedCount: eligibleMutations.length,
        blockedCount,
        results,
      };
      res.json(resp);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid bulk apply request' });
      }
      console.error('[Ops Register API] POST /lrs/bulk-apply failed:', error);
      res.status(500).json({ error: 'Bulk update failed. No partial changes were committed.' });
    }
  }
);

// ============================================================================
// STEP 3A: EXCEL (.XLSX) & CSV EXPORT OF LOADING REGISTER
// ============================================================================
const exportRegisterSchema = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  lrIds: z.array(z.coerce.number().int().positive()).optional(),
  filters: z.record(z.string(), z.unknown()).optional(),
  sortBy: z.string().optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
});

opsRegisterRouter.post(
  '/lrs/export',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = exportRegisterSchema.parse(req.body || {});
      const companyId = req.companyId!;

      const [{ activeCompany, rows: allRows }, cfgRows] = await Promise.all([
        buildEnrichedLrRegister(companyId),
        db
          .select()
          .from(formConfigs)
          .where(
            and(
              eq(formConfigs.companyId, companyId),
              inArray(formConfigs.moduleKey, ['loading', 'lr_entry']),
              eq(formConfigs.isActive, true)
            )
          ),
      ]);

      let targetRows: LrRegisterRow[];
      if (parsed.lrIds && parsed.lrIds.length > 0) {
        const idSet = new Set(parsed.lrIds);
        targetRows = allRows.filter((r) => idSet.has(r.id));
      } else {
        targetRows = applyRegisterFilters(allRows, (parsed.filters || {}) as Partial<LrRegisterFilters>);
      }
      targetRows = sortRegisterRows(
        targetRows,
        (parsed.sortBy as LrRegisterSortKey) || 'lrDate',
        parsed.sortDir || 'desc'
      );

      // Extract active visible custom fields (matching OperationsView effectiveLrTemplate logic)
      const loadingRow = cfgRows.find((c) => c.moduleKey === 'loading');
      const lrEntryRow = cfgRows.find((c) => c.moduleKey === 'lr_entry');
      const lt = loadingRow?.updatedAt ? new Date(loadingRow.updatedAt).getTime() : 0;
      const rt = lrEntryRow?.updatedAt ? new Date(lrEntryRow.updatedAt).getTime() : 0;
      const effectiveCfgRow =
        lrEntryRow && rt > lt && lrEntryRow.templateKey !== 'current'
          ? lrEntryRow
          : loadingRow || lrEntryRow;

      const customFieldCols: Array<{ key: string; label: string }> = [];
      const seenCustomKeys = new Set<string>();
      const activeCfg = effectiveCfgRow?.entryConfig as
        | {
            fields?: Array<{
              key: string;
              label: string;
              isCustom?: boolean;
              visible?: boolean;
              showInCsv?: boolean;
            }>;
          }
        | undefined;
      const listCfg = effectiveCfgRow?.listConfig as
        | { columns?: Array<{ key: string; label?: string; visible?: boolean }> }
        | undefined;
      const listColMap = new Map((listCfg?.columns || []).map((c) => [c.key, c]));

      if (activeCfg?.fields) {
        for (const f of activeCfg.fields) {
          const isCf = Boolean(f.isCustom || f.key.startsWith('cf_'));
          const listCol = listColMap.get(f.key);
          const isVisible = f.visible !== false && (listCol ? listCol.visible !== false : true);
          if (isCf && isVisible && f.showInCsv !== false && !seenCustomKeys.has(f.key)) {
            seenCustomKeys.add(f.key);
            customFieldCols.push({ key: f.key, label: listCol?.label || f.label });
          }
        }
      }

      const baseColumns: Array<{
        header: string;
        width: number;
        isNumeric?: boolean;
        numFmt?: string;
        value: (r: LrRegisterRow) => string | number;
      }> = [
        { header: 'LR No.', width: 16, value: (r) => r.lrNumber },
        { header: 'Loading Date', width: 14, value: (r) => r.lrDate },
        { header: 'Financial Year', width: 13, value: (r) => r.financialYear },
        { header: 'Branch', width: 15, value: (r) => r.branchName || '' },
        { header: 'Vehicle No.', width: 16, value: (r) => r.vehicleNumber },
        { header: 'Ownership Type', width: 14, value: (r) => formatOwnershipLabel(r.ownershipType) },
        { header: 'Vehicle Owner', width: 20, value: (r) => r.vehicleOwnerName },
        { header: 'Driver Name', width: 22, value: (r) => r.driverName },
        { header: 'Consignor', width: 22, value: (r) => r.consignorName },
        { header: 'Consignee', width: 22, value: (r) => r.consigneeName },
        { header: 'Billing / Payable Party', width: 24, value: (r) => r.customerName },
        { header: 'From Station', width: 16, value: (r) => r.loadingStation },
        { header: 'To Station', width: 16, value: (r) => r.destinationStation },
        { header: 'Product / Material', width: 20, value: (r) => r.productName },
        { header: 'Gross Wt (MT)', width: 14, isNumeric: true, numFmt: '0.000', value: (r) => Number(r.grossWeight || 0) },
        { header: 'Tare Wt (MT)', width: 14, isNumeric: true, numFmt: '0.000', value: (r) => Number(r.tareWeight || 0) },
        { header: 'Net Wt (MT)', width: 14, isNumeric: true, numFmt: '0.000', value: (r) => Number(r.netWeight || 0) },
        { header: 'Unloaded Wt (MT)', width: 15, isNumeric: true, numFmt: '0.000', value: (r) => (r.unloadingNetWeight ? Number(r.unloadingNetWeight) : 0) },
        { header: 'Shortage (MT)', width: 14, isNumeric: true, numFmt: '0.000', value: (r) => Number(r.shortageQty || 0) },
        { header: 'Freight Rate (Rs)', width: 15, isNumeric: true, numFmt: '#,##0.00', value: (r) => Number(r.freightRate || 0) },
        { header: 'Rate Basis', width: 16, value: (r) => r.rateBasis || 'loading_weight' },
        { header: 'Total Freight (Rs)', width: 16, isNumeric: true, numFmt: '#,##0.00', value: (r) => Number(r.totalFreight || 0) },
        { header: 'Order No.', width: 16, value: (r) => r.orderNumber || '' },
        { header: 'Loading Status', width: 15, value: (r) => r.loadingStatus || 'loaded' },
        { header: 'Unloading Status', width: 15, value: (r) => (r.unloadingStatus === 'completed' ? 'Unloaded' : 'In Transit / Pending') },
        { header: 'Unloading Date', width: 14, value: (r) => r.unloadingDate || '' },
        { header: 'POD / Return Status', width: 16, value: (r) => (r.podStatus === 'returned' ? 'Returned' : 'Unreturned') },
        { header: 'POD Returned Date', width: 15, value: (r) => r.podReturnedDate || '' },
        { header: 'Billing Status', width: 14, value: (r) => r.billingStatus.toUpperCase() },
        { header: 'Attachments', width: 12, isNumeric: true, numFmt: '0', value: (r) => r.attachmentCount },
        { header: 'Integrity Status', width: 24, value: (r) => (r.hasIntegrityErrors ? r.integrityIssues.map((i) => i.message).join(' | ') : 'OK') },
        { header: 'Vessel No.', width: 16, value: (r) => r.vesselDetails || '' },
        { header: 'FO No.', width: 14, value: (r) => r.freightOrderNumber || '' },
        { header: 'Tank No.', width: 14, value: (r) => r.tankNumber || '' },
        { header: 'BE No.', width: 14, value: (r) => r.billOfEntry || '' },
        { header: 'PO No.', width: 14, value: (r) => r.poNumber || '' },
        { header: 'Remarks', width: 24, value: (r) => r.remarks || '' },
        ...customFieldCols.map((cf) => ({
          header: cf.label,
          width: 18,
          value: (r: LrRegisterRow) => {
            const labelVal = r.customFields?.[`${cf.key}__label`];
            if (labelVal !== null && labelVal !== undefined && String(labelVal).trim() !== '') {
              return String(labelVal);
            }
            const v = r.customFields?.[cf.key];
            if (v === null || v === undefined) return '';
            if (typeof v === 'boolean') return v ? 'Yes' : 'No';
            if (Array.isArray(v)) return v.join(', ');
            if (typeof v === 'object') {
              const obj = v as Record<string, unknown>;
              if (typeof obj.fileName === 'string' && obj.fileName.trim()) return obj.fileName;
              if (obj.docId !== undefined && obj.docId !== null) return `Document #${obj.docId}`;
              return JSON.stringify(v);
            }
            return String(v);
          },
        })),
      ];

      const dateTag = new Date().toISOString().slice(0, 10);

      if (parsed.format === 'csv') {
        const headerLine = baseColumns.map((c) => escapeCsvCell(c.header)).join(',');
        const bodyLines = targetRows.map((r) =>
          baseColumns
            .map((c) => {
              const val = c.value(r);
              return escapeCsvCell(val);
            })
            .join(',')
        );
        const csvContent = '\uFEFF' + [headerLine, ...bodyLines].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="Loading_Register_${dateTag}.csv"`
        );
        return res.send(csvContent);
      }

      // ExcelJS workbook generation
      const wb = new ExcelJS.Workbook();
      wb.creator = activeCompany?.name || 'VahanLedger ERP';
      wb.created = new Date();

      const ws = wb.addWorksheet('Loading Register', {
        views: [{ state: 'frozen', ySplit: 1 }],
      });

      ws.columns = baseColumns.map((c, idx) => ({
        header: c.header,
        key: `col_${idx}`,
        width: c.width,
      }));

      const headerRow = ws.getRow(1);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF0F2942' },
      };
      headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
      headerRow.height = 24;

      for (const r of targetRows) {
        const rowData: Record<string, string | number> = {};
        baseColumns.forEach((c, idx) => {
          const val = c.value(r);
          rowData[`col_${idx}`] = c.isNumeric
            ? Number(val || 0)
            : neutralizeSpreadsheetFormula(val);
        });
        const addedRow = ws.addRow(rowData);
        baseColumns.forEach((c, idx) => {
          if (c.numFmt) {
            addedRow.getCell(idx + 1).numFmt = c.numFmt;
          }
        });
      }

      // Bold Totals footer row
      if (targetRows.length > 0) {
        const totalData: Record<string, string | number> = {
          col_0: `TOTAL (${targetRows.length} LRs)`,
        };
        const sumIndices = [14, 15, 16, 17, 18, 20, 22, 28];
        for (const idx of sumIndices) {
          if (baseColumns[idx]) {
            totalData[`col_${idx}`] = Number(
              targetRows
                .reduce((acc, r) => acc + Number(baseColumns[idx].value(r) || 0), 0)
                .toFixed(idx === 20 || idx === 22 ? 2 : idx === 28 ? 0 : 3)
            );
          }
        }
        const totalRow = ws.addRow(totalData);
        totalRow.font = { bold: true, size: 10 };
        totalRow.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF1F5F9' },
        };
        sumIndices.forEach((idx) => {
          if (baseColumns[idx]?.numFmt) {
            totalRow.getCell(idx + 1).numFmt = baseColumns[idx].numFmt!;
          }
        });
      }

      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: baseColumns.length },
      };

      const buffer = await wb.xlsx.writeBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Loading_Register_${dateTag}.xlsx"`
      );
      res.send(Buffer.from(buffer));
    } catch (error) {
      console.error('[Ops Register API] POST /lrs/export failed:', error);
      res.status(500).json({ error: 'Failed to export Loading Register' });
    }
  }
);

// ============================================================================
// STEP 3B: GUIDED IMPORT LRs (TEMPLATE DOWNLOAD, PREVIEW + MATCHING, COMMIT)
// ============================================================================
const IMPORT_TEMPLATE_HEADERS = [
  'LR No.',
  'Loading Date',
  'Vehicle No.',
  'Driver Name',
  'Consignor',
  'Consignee',
  'Billing Customer',
  'From Station',
  'To Station',
  'Product / Material',
  'Gross Wt (MT)',
  'Tare Wt (MT)',
  'Net Wt (MT)',
  'Freight Rate',
  'GST Rate (%)',
  'Billing Status',
  'POD Status',
  'Branch',
  'Vessel No.',
  'FO No.',
  'Tank No.',
  'BE No.',
  'PO No.',
  'Remarks',
];

opsRegisterRouter.get(
  '/lrs/import/template',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
      const companyId = req.companyId!;

      const [vehRows, drvRows, custRows, partyRows, compRows] = await Promise.all([
        db.select().from(vehicles).where(eq(vehicles.companyId, companyId)).limit(1),
        db.select().from(drivers).where(eq(drivers.companyId, companyId)).limit(1),
        db.select().from(customers).where(eq(customers.companyId, companyId)).limit(1),
        db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, companyId)).limit(2),
        db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
      ]);

      const sampleToday = new Date().toISOString().slice(0, 10);
      const sampleRow = [
        `${compRows[0]?.lrPrefix || 'LR'}-IMP-001`,
        sampleToday,
        vehRows[0]?.registrationNumber || 'GJ12BW1234',
        drvRows[0]?.fullName || 'Ramesh Kumar',
        partyRows[0]?.name || 'Adani Wilmar Ltd',
        partyRows[1]?.name || partyRows[0]?.name || 'Gokul Agro Depot',
        custRows[0]?.customerName || 'Adani Wilmar Ltd',
        'Kandla Port',
        'Ahmedabad',
        'Refined Palm Oil',
        '34.500',
        '11.200',
        '23.300',
        '1450.00',
        String(compRows[0]?.defaultGstRate || '5'),
        'unbilled',
        'unreturned',
        compRows[0]?.city || 'Gandhidham',
        'MV-OCEAN-12',
        'FO-8821',
        'T-104',
        'BE-99201',
        'PO-4451',
        'Sample row - replace with your LRs',
      ];

      if (format === 'csv') {
        const csv =
          '\uFEFF' +
          [
            IMPORT_TEMPLATE_HEADERS.map(escapeCsvCell).join(','),
            sampleRow.map(escapeCsvCell).join(','),
          ].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="VahanLedger_LR_Import_Template.csv"');
        return res.send(csv);
      }

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('LR Import');
      ws.addRow(IMPORT_TEMPLATE_HEADERS);
      ws.addRow(sampleRow);
      ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      ws.columns = IMPORT_TEMPLATE_HEADERS.map((h) => ({ header: h, width: Math.max(15, h.length + 3) }));

      const helpWs = wb.addWorksheet('Instructions');
      helpWs.addRow(['Field', 'Required?', 'Notes']);
      helpWs.getRow(1).font = { bold: true };
      helpWs.addRow(['LR No.', 'Yes', 'Unique LR / Bilty number within your company.']);
      helpWs.addRow(['Loading Date', 'Yes', 'YYYY-MM-DD or DD/MM/YYYY format.']);
      helpWs.addRow(['Vehicle No.', 'Yes', 'Must match an existing Vehicle in Vehicle Master (spaces/hyphens ignored).']);
      helpWs.addRow(['Driver Name', 'Optional', 'Auto-resolved from Driver-Vehicle Assignment on Loading Date if blank.']);
      helpWs.addRow(['Billing Customer', 'Yes', 'Must match an existing Customer in Customer Master (or linked via Consignor).']);
      helpWs.addRow(['Consignor / Consignee', 'Optional', 'Matched against Consignor & Consignee Master by name.']);
      helpWs.addRow(['From Station / To Station / Product', 'Yes', 'Text values for route and material.']);
      helpWs.addRow(['Net Wt (MT)', 'Yes', 'If blank, automatically computed as Gross Wt - Tare Wt.']);
      helpWs.addRow(['Freight Rate', 'Yes', 'Rate per MT (or fixed freight if Net Wt = 0). Total Freight & GST auto-calculated.']);
      helpWs.addRow(['Billing Status', 'Optional', 'unbilled (default), billed, or hold.']);
      helpWs.addRow(['POD Status', 'Optional', 'unreturned (default) or returned.']);
      helpWs.columns = [{ width: 28 }, { width: 12 }, { width: 70 }];

      const buf = await wb.xlsx.writeBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="VahanLedger_LR_Import_Template.xlsx"'
      );
      res.send(Buffer.from(buf));
    } catch (error) {
      console.error('[Ops Register API] GET /lrs/import/template failed:', error);
      res.status(500).json({ error: 'Failed to generate import template' });
    }
  }
);

const HEADER_ALIAS_MAP: Record<string, string> = {
  lrno: 'lrNumber',
  lrnumber: 'lrNumber',
  biltyno: 'lrNumber',
  cnno: 'lrNumber',
  loadingdate: 'lrDate',
  lrdate: 'lrDate',
  date: 'lrDate',
  vehicleno: 'vehicleNumber',
  vehiclenumber: 'vehicleNumber',
  truckno: 'vehicleNumber',
  tankerno: 'vehicleNumber',
  regno: 'vehicleNumber',
  drivername: 'driverName',
  driver: 'driverName',
  consignor: 'consignorName',
  consignorname: 'consignorName',
  sender: 'consignorName',
  consignee: 'consigneeName',
  consigneename: 'consigneeName',
  receiver: 'consigneeName',
  billingcustomer: 'customerName',
  billingparty: 'customerName',
  billingpayableparty: 'customerName',
  payableparty: 'customerName',
  customer: 'customerName',
  customername: 'customerName',
  fromstation: 'loadingStation',
  loadingstation: 'loadingStation',
  origin: 'loadingStation',
  from: 'loadingStation',
  tostation: 'destinationStation',
  destinationstation: 'destinationStation',
  destination: 'destinationStation',
  to: 'destinationStation',
  productmaterial: 'productName',
  product: 'productName',
  productname: 'productName',
  material: 'productName',
  grosswtmt: 'grossWeight',
  grossweight: 'grossWeight',
  grosswt: 'grossWeight',
  tarewtmt: 'tareWeight',
  tareweight: 'tareWeight',
  tarewt: 'tareWeight',
  netwtmt: 'netWeight',
  netweight: 'netWeight',
  netwt: 'netWeight',
  loadednetwtmt: 'netWeight',
  freightrate: 'freightRate',
  freightraters: 'freightRate',
  rate: 'freightRate',
  gstrate: 'gstRate',
  gst: 'gstRate',
  billingstatus: 'billingStatus',
  podstatus: 'podStatus',
  podreturnstatus: 'podStatus',
  lrreturnstatus: 'podStatus',
  branch: 'branchName',
  branchname: 'branchName',
  vesselno: 'vesselDetails',
  vessel: 'vesselDetails',
  vesseldetails: 'vesselDetails',
  fono: 'freightOrderNumber',
  freightorderno: 'freightOrderNumber',
  tankno: 'tankNumber',
  tanknumber: 'tankNumber',
  beno: 'billOfEntry',
  billofentry: 'billOfEntry',
  pono: 'poNumber',
  ponumber: 'poNumber',
  remarks: 'remarks',
  notes: 'remarks',
};

function mapHeaderToCanonicalKey(header: string): string {
  const norm = header
    .toLowerCase()
    .replace(/\(.*?\)/g, (m) => m.replace(/[^a-z0-9]/g, ''))
    .replace(/[^a-z0-9]/g, '');
  if (HEADER_ALIAS_MAP[norm]) return HEADER_ALIAS_MAP[norm];
  const noParens = header
    .replace(/\(.*?\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return HEADER_ALIAS_MAP[noParens] || header.trim();
}

opsRegisterRouter.post(
  '/lrs/import/preview',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        fileName: z.string().trim().min(1).max(200),
        dataBase64: z.string().min(4),
      });
      const { fileName, dataBase64 } = schema.parse(req.body);
      const lowerName = fileName.toLowerCase();
      if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.csv')) {
        return res.status(400).json({ error: 'Only .xlsx (Excel) and .csv files are supported for LR import.' });
      }

      const cleanBase64 = dataBase64.includes(',') ? dataBase64.split(',')[1] : dataBase64;
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.length > MAX_IMPORT_BYTES) {
        return res.status(400).json({ error: 'Import file exceeds the 5 MB size limit.' });
      }

      let rawHeaders: string[] = [];
      let rawMatrix: string[][] = [];

      if (lowerName.endsWith('.csv')) {
        const parsedCsv = parseCsvText(buf.toString('utf8'));
        if (parsedCsv.length < 2) {
          return res.status(400).json({ error: 'CSV file must contain a header row and at least one data row.' });
        }
        rawHeaders = parsedCsv[0];
        rawMatrix = parsedCsv.slice(1);
      } else {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buf as any);
        const ws = wb.worksheets[0];
        if (!ws || ws.rowCount < 2) {
          return res.status(400).json({ error: 'Excel sheet must contain a header row and at least one data row.' });
        }
        const headerRow = ws.getRow(1);
        const colCount = headerRow.cellCount;
        for (let c = 1; c <= colCount; c++) {
          const val = headerRow.getCell(c).text || '';
          rawHeaders.push(val.trim());
        }
        for (let rIdx = 2; rIdx <= ws.rowCount; rIdx++) {
          const row = ws.getRow(rIdx);
          const vals: string[] = [];
          let hasAny = false;
          for (let c = 1; c <= colCount; c++) {
            const cellVal = row.getCell(c).value;
            let strVal = '';
            if (cellVal instanceof Date) {
              strVal = cellVal.toISOString().slice(0, 10);
            } else if (cellVal && typeof cellVal === 'object' && 'result' in cellVal) {
              strVal = String((cellVal as any).result ?? '').trim();
            } else if (cellVal && typeof cellVal === 'object' && 'text' in cellVal) {
              strVal = String((cellVal as any).text ?? '').trim();
            } else if (cellVal !== null && cellVal !== undefined) {
              strVal = String(cellVal).trim();
            }
            if (strVal) hasAny = true;
            vals.push(strVal);
          }
          if (hasAny) rawMatrix.push(vals);
        }
      }

      if (rawMatrix.length === 0) {
        return res.status(400).json({ error: 'No data rows found in the uploaded file.' });
      }
      if (rawMatrix.length > MAX_IMPORT_ROWS) {
        return res.status(400).json({ error: `Import is limited to ${MAX_IMPORT_ROWS} rows per upload.` });
      }

      const canonicalKeys = rawHeaders.map(mapHeaderToCanonicalKey);
      const companyId = req.companyId!;

      const [existingLrs, vehRows, drvRows, assignRows, custRows, partyRows, refRows, compRows] =
        await Promise.all([
          db.select({ lrNumber: lrs.lrNumber }).from(lrs).where(eq(lrs.companyId, companyId)),
          db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
          db.select().from(drivers).where(eq(drivers.companyId, companyId)),
          db
            .select()
            .from(driverVehicleAssignments)
            .where(eq(driverVehicleAssignments.companyId, companyId))
            .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id)),
          db.select().from(customers).where(eq(customers.companyId, companyId)),
          db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, companyId)),
          db
            .select()
            .from(referenceMasters)
            .where(
              and(
                eq(referenceMasters.companyId, companyId),
                inArray(referenceMasters.masterType, ['station', 'product'])
              )
            ),
          db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
        ]);

      const existingLrSet = new Set(existingLrs.map((r) => r.lrNumber.trim().toUpperCase()));
      const seenInFile = new Set<string>();
      // GST is strictly handled during Freight Billing, never on Loading Register
      const defaultGst = 0;
      const defaultBranch = compRows[0]?.city || null;

      const vehByKey = new Map<string, (typeof vehRows)[number]>();
      for (const v of vehRows) {
        vehByKey.set(normalizeMatchKey(v.registrationNumber), v);
        vehByKey.set(normAlphaNumClient(v.registrationNumber), v);
      }
      const drvByKey = new Map<string, (typeof drvRows)[number]>();
      for (const d of drvRows) {
        drvByKey.set(normalizeMatchKey(d.fullName), d);
        drvByKey.set(normalizeMatchKey(`${d.fullName} S/o ${d.fatherName}`), d);
      }
      const custByKey = new Map<string, (typeof custRows)[number]>();
      const custByEntity = new Map<string, (typeof custRows)[number]>();
      for (const c of custRows) {
        custByKey.set(normalizeMatchKey(c.customerName), c);
        const normName = normalizeEntityClient(c.customerName);
        if (normName) custByEntity.set(normName, c);
        if (c.companyName) {
          custByKey.set(normalizeMatchKey(c.companyName), c);
          const normComp = normalizeEntityClient(c.companyName);
          if (normComp) custByEntity.set(normComp, c);
        }
      }
      const partyByKey = new Map<string, (typeof partyRows)[number]>();
      const partyByEntity = new Map<string, (typeof partyRows)[number]>();
      for (const p of partyRows) {
        partyByKey.set(normalizeMatchKey(p.name), p);
        const normParty = normalizeEntityClient(p.name);
        if (normParty) partyByEntity.set(normParty, p);
      }

      const activeStations = refRows.filter((r) => r.masterType === 'station' && r.status !== 'inactive');
      const stationByKey = new Map<string, string>();
      for (const s of activeStations) {
        stationByKey.set(normalizeMatchKey(s.name), s.name);
        if (s.code) stationByKey.set(normalizeMatchKey(s.code), s.name);
      }
      const activeProducts = refRows.filter((r) => r.masterType === 'product' && r.status !== 'inactive');
      const productByKey = new Map<string, string>();
      for (const p of activeProducts) {
        productByKey.set(normalizeMatchKey(p.name), p.name);
        if (p.code) productByKey.set(normalizeMatchKey(p.code), p.name);
      }

      const previewRows: LrImportPreviewRow[] = rawMatrix.map((cells, idx) => {
        const rawObj: Record<string, string> = {};
        const canonicalObj: Record<string, string> = {};
        rawHeaders.forEach((h, cIdx) => {
          const val = (cells[cIdx] || '').trim();
          rawObj[h || `Col ${cIdx + 1}`] = val;
          const ck = canonicalKeys[cIdx];
          if (ck && !canonicalObj[ck]) {
            canonicalObj[ck] = val;
          }
        });

        const errors: string[] = [];
        const warnings: string[] = [];

        const lrNumber = (canonicalObj.lrNumber || '').trim().toUpperCase();
        if (!lrNumber) {
          errors.push('LR No. is required.');
        } else {
          if (existingLrSet.has(lrNumber)) {
            errors.push(`Duplicate LR No. "${lrNumber}" already exists in ERP.`);
          } else if (seenInFile.has(lrNumber)) {
            errors.push(`Duplicate LR No. "${lrNumber}" appears multiple times in file.`);
          }
          seenInFile.add(lrNumber);
        }

        const lrDate = normalizeDateCell(canonicalObj.lrDate);
        if (!lrDate || !/^\d{4}-\d{2}-\d{2}$/.test(lrDate)) {
          errors.push(`Invalid Loading Date "${canonicalObj.lrDate || ''}" (use YYYY-MM-DD or DD/MM/YYYY).`);
        }

        const vehInput = canonicalObj.vehicleNumber || '';
        const matchedVeh =
          vehByKey.get(normalizeMatchKey(vehInput)) ||
          vehByKey.get(normAlphaNumClient(vehInput));
        if (!matchedVeh) {
          errors.push(`Vehicle "${vehInput || '(blank)'}" not found in Vehicle Master.`);
        }

        // Driver match: explicit name OR auto-resolved from vehicle assignment on date
        const drvInput = canonicalObj.driverName || '';
        let matchedDrv = drvInput ? drvByKey.get(normalizeMatchKey(drvInput)) : undefined;
        if (!matchedDrv && matchedVeh && lrDate) {
          const assign = assignRows.find(
            (a) =>
              a.vehicleId === matchedVeh.id &&
              a.assignedDate <= lrDate &&
              (!a.unassignedDate || lrDate <= a.unassignedDate)
          );
          if (assign) {
            matchedDrv = drvRows.find((d) => d.id === assign.driverId);
          } else {
            matchedDrv = drvRows.find((d) => d.assignedVehicleId === matchedVeh.id);
          }
        }
        if (!matchedDrv) {
          errors.push(
            drvInput
              ? `Driver "${drvInput}" not found in Driver Master.`
              : 'Driver is blank and no driver is assigned to this vehicle.'
          );
        }

        // Consignor & Consignee match (exact + normalized entity matching)
        const consignorInput = canonicalObj.consignorName || '';
        const matchedConsignor = consignorInput
          ? partyByKey.get(normalizeMatchKey(consignorInput)) ||
            partyByEntity.get(normalizeEntityClient(consignorInput))
          : undefined;
        if (consignorInput && !matchedConsignor) {
          warnings.push(`Consignor "${consignorInput}" not found in Party Master (will be left unlinked).`);
        }

        const consigneeInput = canonicalObj.consigneeName || '';
        const matchedConsignee = consigneeInput
          ? partyByKey.get(normalizeMatchKey(consigneeInput)) ||
            partyByEntity.get(normalizeEntityClient(consigneeInput))
          : undefined;
        if (consigneeInput && !matchedConsignee) {
          warnings.push(`Consignee "${consigneeInput}" not found in Party Master (will be left unlinked).`);
        }

        // Customer match (exact, normalized entity, or shared Consignor-to-Customer resolver)
        const custInput = canonicalObj.customerName || '';
        let matchedCust = custInput
          ? custByKey.get(normalizeMatchKey(custInput)) ||
            custByEntity.get(normalizeEntityClient(custInput))
          : undefined;
        if (!matchedCust && matchedConsignor) {
          const resolved = resolveBillingCustomerFromConsignor(matchedConsignor, custRows);
          if (resolved.customer) {
            matchedCust = resolved.customer;
          }
        }
        if (!matchedCust) {
          errors.push(
            `Billing Customer "${custInput || '(blank)'}" not found in Customer Master.`
          );
        }

        const rawLoadingStation = (canonicalObj.loadingStation || '').trim();
        const rawDestinationStation = (canonicalObj.destinationStation || '').trim();
        const rawProductName = (canonicalObj.productName || '').trim();
        if (!rawLoadingStation) errors.push('From Station is required.');
        if (!rawDestinationStation) errors.push('To Station is required.');
        if (!rawProductName) errors.push('Product / Material is required.');

        const matchedFromStation = rawLoadingStation
          ? stationByKey.get(normalizeMatchKey(rawLoadingStation))
          : undefined;
        const matchedToStation = rawDestinationStation
          ? stationByKey.get(normalizeMatchKey(rawDestinationStation))
          : undefined;
        const matchedProduct = rawProductName
          ? productByKey.get(normalizeMatchKey(rawProductName))
          : undefined;

        if (rawLoadingStation && activeStations.length > 0 && !matchedFromStation) {
          warnings.push(`From Station "${rawLoadingStation}" is not in Station Master (will save text as entered).`);
        }
        if (rawDestinationStation && activeStations.length > 0 && !matchedToStation) {
          warnings.push(`To Station "${rawDestinationStation}" is not in Station Master (will save text as entered).`);
        }
        if (rawProductName && activeProducts.length > 0 && !matchedProduct) {
          warnings.push(`Product "${rawProductName}" is not in Product Master (will save text as entered).`);
        }

        const loadingStation = matchedFromStation || rawLoadingStation;
        const destinationStation = matchedToStation || rawDestinationStation;
        const productName = matchedProduct || rawProductName;

        const {
          grossWeight,
          tareWeight,
          netWeight,
          freightRate,
          totalFreight,
          gstRate,
          gstAmount,
        } = computeLrAmounts({
          grossWeight: Number(canonicalObj.grossWeight || 0) || 0,
          tareWeight: Number(canonicalObj.tareWeight || 0) || 0,
          netWeight: Number(canonicalObj.netWeight || 0) || 0,
          freightRate: Number(canonicalObj.freightRate || 0) || 0,
          gstRate:
            canonicalObj.gstRate !== undefined && canonicalObj.gstRate !== ''
              ? Number(canonicalObj.gstRate)
              : null,
          defaultGstRate: defaultGst,
        });

        if (netWeight <= 0) {
          warnings.push('Net Weight is 0 MT.');
        }
        if (freightRate <= 0) {
          warnings.push('Freight Rate is ₹0.');
        }

        const billRaw = (canonicalObj.billingStatus || 'unbilled').trim().toLowerCase();
        const billingStatus: 'unbilled' | 'billed' | 'hold' =
          billRaw === 'billed' ? 'billed' : billRaw === 'hold' ? 'hold' : 'unbilled';

        const podRaw = (canonicalObj.podStatus || 'unreturned').trim().toLowerCase();
        const podStatus: 'unreturned' | 'returned' =
          podRaw === 'returned' || podRaw === 'yes' || podRaw === 'received'
            ? 'returned'
            : 'unreturned';

        const status: 'valid' | 'warning' | 'error' =
          errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'valid';

        return {
          rowNumber: idx + 2,
          status,
          errors,
          warnings,
          raw: rawObj,
          resolved: {
            lrNumber,
            lrDate,
            financialYear: computeFinancialYearFromDate(lrDate),
            branchName: canonicalObj.branchName?.trim() || defaultBranch,
            vehicleId: matchedVeh?.id ?? null,
            vehicleNumber: matchedVeh?.registrationNumber || vehInput,
            driverId: matchedDrv?.id ?? null,
            driverName: matchedDrv ? `${matchedDrv.fullName} S/o ${matchedDrv.fatherName}` : drvInput,
            customerId: matchedCust?.id ?? null,
            customerName: matchedCust?.customerName || custInput,
            consignorId: matchedConsignor?.id ?? null,
            consignorName: matchedConsignor?.name || consignorInput,
            consigneeId: matchedConsignee?.id ?? null,
            consigneeName: matchedConsignee?.name || consigneeInput,
            productName,
            loadingStation,
            destinationStation,
            grossWeight,
            tareWeight,
            netWeight,
            freightRate,
            totalFreight,
            gstRate,
            gstAmount,
            billingStatus,
            podStatus,
            vesselDetails: canonicalObj.vesselDetails?.trim() || null,
            freightOrderNumber: canonicalObj.freightOrderNumber?.trim() || null,
            tankNumber: canonicalObj.tankNumber?.trim() || null,
            billOfEntry: canonicalObj.billOfEntry?.trim() || null,
            poNumber: canonicalObj.poNumber?.trim() || null,
            remarks: canonicalObj.remarks?.trim() || null,
          },
        };
      });

      const resp: LrImportPreviewResponse = {
        fileName,
        totalRows: previewRows.length,
        validCount: previewRows.filter((r) => r.status === 'valid').length,
        warningCount: previewRows.filter((r) => r.status === 'warning').length,
        errorCount: previewRows.filter((r) => r.status === 'error').length,
        detectedColumns: rawHeaders,
        rows: previewRows,
      };
      res.json(resp);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid import file payload' });
      }
      console.error('[Ops Register API] POST /lrs/import/preview failed:', error);
      res.status(500).json({ error: 'Failed to parse import file. Ensure it is a valid .xlsx or .csv spreadsheet.' });
    }
  }
);

const importCommitRowSchema = z.object({
  rowNumber: z.number().int().positive(),
  lrNumber: z.string().trim().min(1).max(40),
  lrDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  branchName: z.string().trim().max(100).nullable().optional(),
  vehicleId: z.coerce.number().int().positive(),
  driverId: z.coerce.number().int().positive(),
  customerId: z.coerce.number().int().positive(),
  consignorId: z.coerce.number().int().positive().nullable().optional(),
  consigneeId: z.coerce.number().int().positive().nullable().optional(),
  productName: z.string().trim().min(1).max(120),
  loadingStation: z.string().trim().min(1).max(120),
  destinationStation: z.string().trim().min(1).max(120),
  grossWeight: z.coerce.number().min(0).default(0),
  tareWeight: z.coerce.number().min(0).default(0),
  netWeight: z.coerce.number().min(0).default(0),
  freightRate: z.coerce.number().min(0).default(0),
  gstRate: z.coerce.number().min(0).max(28).default(0),
  billingStatus: z.enum(['unbilled', 'billed', 'hold']).default('unbilled'),
  podStatus: z.enum(['unreturned', 'returned']).default('unreturned'),
  vesselDetails: z.string().trim().max(120).nullable().optional(),
  freightOrderNumber: z.string().trim().max(60).nullable().optional(),
  tankNumber: z.string().trim().max(60).nullable().optional(),
  billOfEntry: z.string().trim().max(60).nullable().optional(),
  poNumber: z.string().trim().max(60).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
});

opsRegisterRouter.post(
  '/lrs/import/commit',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        fileName: z.string().trim().max(200).default('import.xlsx'),
        rows: z.array(importCommitRowSchema).min(1).max(MAX_IMPORT_ROWS),
      });
      const { fileName, rows } = schema.parse(req.body);
      const companyId = req.companyId!;

      // Verify all FKs belong to companyId in bulk
      const [vehRows, drvRows, custRows, partyRows, existingLrs] = await Promise.all([
        db.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.companyId, companyId)),
        db.select({ id: drivers.id }).from(drivers).where(eq(drivers.companyId, companyId)),
        db.select({ id: customers.id }).from(customers).where(eq(customers.companyId, companyId)),
        db
          .select({ id: consignorsConsignees.id })
          .from(consignorsConsignees)
          .where(eq(consignorsConsignees.companyId, companyId)),
        db.select({ lrNumber: lrs.lrNumber }).from(lrs).where(eq(lrs.companyId, companyId)),
      ]);

      const vehIds = new Set(vehRows.map((v) => v.id));
      const drvIds = new Set(drvRows.map((d) => d.id));
      const custIds = new Set(custRows.map((c) => c.id));
      const partyIds = new Set(partyRows.map((p) => p.id));
      const existingSet = new Set(existingLrs.map((r) => r.lrNumber.trim().toUpperCase()));
      const seen = new Set<string>();

      const validToInsert: Array<typeof lrs.$inferInsert> = [];
      const rowErrors: Array<{ rowNumber: number; lrNumber: string; error: string }> = [];
      const todayStr = new Date().toISOString().slice(0, 10);

      const defaultCfCheck = await validateBuiltinCustomFields({
        companyId,
        moduleKey: 'loading',
        mode: 'entry',
        rawCustomFields: {},
      });
      const defaultCustomFields = defaultCfCheck.valid ? defaultCfCheck.customFields : {};

      for (const r of rows) {
        const lrNum = r.lrNumber.toUpperCase();
        if (existingSet.has(lrNum) || seen.has(lrNum)) {
          rowErrors.push({ rowNumber: r.rowNumber, lrNumber: lrNum, error: 'Duplicate LR Number' });
          continue;
        }
        if (!vehIds.has(r.vehicleId) || !drvIds.has(r.driverId) || !custIds.has(r.customerId)) {
          rowErrors.push({
            rowNumber: r.rowNumber,
            lrNumber: lrNum,
            error: 'Invalid vehicle, driver, or customer for active company',
          });
          continue;
        }
        if (
          (r.consignorId && !partyIds.has(r.consignorId)) ||
          (r.consigneeId && !partyIds.has(r.consigneeId))
        ) {
          rowErrors.push({
            rowNumber: r.rowNumber,
            lrNumber: lrNum,
            error: 'Invalid consignor or consignee for active company',
          });
          continue;
        }
        seen.add(lrNum);

        const amounts = computeLrAmounts({
          grossWeight: r.grossWeight,
          tareWeight: r.tareWeight,
          netWeight: r.netWeight,
          freightRate: r.freightRate,
          gstRate: r.gstRate,
        });

        validToInsert.push({
          companyId,
          lrNumber: lrNum,
          lrDate: r.lrDate,
          financialYear: computeFinancialYearFromDate(r.lrDate),
          branchName: r.branchName || null,
          vehicleId: r.vehicleId,
          driverId: r.driverId,
          customerId: r.customerId,
          consignorId: r.consignorId || null,
          consigneeId: r.consigneeId || null,
          productName: r.productName,
          loadingStation: r.loadingStation,
          destinationStation: r.destinationStation,
          grossWeight: amounts.grossWeight.toFixed(3),
          tareWeight: amounts.tareWeight.toFixed(3),
          netWeight: amounts.netWeight.toFixed(3),
          freightRate: amounts.freightRate.toFixed(2),
          totalFreight: amounts.totalFreight.toFixed(2),
          gstRate: amounts.gstRate.toFixed(2),
          gstAmount: amounts.gstAmount.toFixed(2),
          vesselDetails: r.vesselDetails || null,
          freightOrderNumber: r.freightOrderNumber || null,
          tankNumber: r.tankNumber || null,
          billOfEntry: r.billOfEntry || null,
          poNumber: r.poNumber || null,
          remarks: r.remarks || null,
          unloadingStatus: 'pending',
          billingStatus: r.billingStatus,
          podStatus: r.podStatus,
          podReturnedDate: r.podStatus === 'returned' ? todayStr : null,
          approvalStatus: 'none',
          customFields: defaultCustomFields,
          createdBy: req.dbUser!.id,
        });
      }

      if (validToInsert.length === 0) {
        return res.status(409).json({
          error: 'No valid rows were available to import.',
          importedCount: 0,
          skippedCount: rowErrors.length,
          importedLrNumbers: [],
          errors: rowErrors,
        });
      }

      const inserted = await db.transaction(async (tx) => {
        const created = await tx.insert(lrs).values(validToInsert).returning({
          id: lrs.id,
          lrNumber: lrs.lrNumber,
          vehicleId: lrs.vehicleId,
        });
        const vehsToMarkLoaded = Array.from(new Set(created.map((c) => c.vehicleId)));
        if (vehsToMarkLoaded.length > 0) {
          await tx
            .update(vehicles)
            .set({ status: 'loaded', updatedAt: new Date() })
            .where(and(eq(vehicles.companyId, companyId), inArray(vehicles.id, vehsToMarkLoaded)));
        }
        return created;
      });

      await logAudit({
        companyId,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'BULK_IMPORT',
        entityType: 'lr',
        entityId: inserted.map((i) => i.id).join(',').slice(0, 120),
        summary: `Imported ${inserted.length} LR(s) from "${fileName}"${rowErrors.length > 0 ? ` (${rowErrors.length} skipped)` : ''}`,
        changes: {
          fileName,
          importedCount: inserted.length,
          skippedCount: rowErrors.length,
          lrNumbers: inserted.map((i) => i.lrNumber),
        },
      });

      const resp: LrImportCommitResponse = {
        importedCount: inserted.length,
        skippedCount: rowErrors.length,
        importedLrNumbers: inserted.map((i) => i.lrNumber),
        errors: rowErrors,
      };
      res.status(201).json(resp);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid import rows payload' });
      }
      console.error('[Ops Register API] POST /lrs/import/commit failed:', error);
      res.status(500).json({ error: 'Import transaction failed. No partial LRs were saved.' });
    }
  }
);

// ============================================================================
// STEP 4: PER-LR ATTACHMENTS LIST / UPLOAD / DELETE & MULTI-LR ZIP DOWNLOAD
// ============================================================================
opsRegisterRouter.get(
  '/lrs/:id/attachments',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid LR ID' });
      }
      const companyId = req.companyId!;
      const [lr] = await db
        .select({ id: lrs.id, lrNumber: lrs.lrNumber, attachmentDocId: lrs.attachmentDocId })
        .from(lrs)
        .where(and(eq(lrs.id, id), eq(lrs.companyId, companyId)))
        .limit(1);
      if (!lr) return res.status(404).json({ error: 'LR not found' });

      const cond = lr.attachmentDocId
        ? and(
            eq(documents.companyId, companyId),
            or(
              and(eq(documents.entityType, 'LR'), eq(documents.entityId, String(id))),
              eq(documents.id, lr.attachmentDocId)
            )
          )
        : and(
            eq(documents.companyId, companyId),
            eq(documents.entityType, 'LR'),
            eq(documents.entityId, String(id))
          );

      const docs = await db
        .select({
          id: documents.id,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          sizeBytes: documents.sizeBytes,
          docCategory: documents.docCategory,
          createdAt: documents.createdAt,
        })
        .from(documents)
        .where(cond)
        .orderBy(desc(documents.createdAt));

      const items: LrAttachmentItem[] = docs.map((d) => ({
        id: d.id,
        fileName: d.fileName,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        docCategory: d.docCategory,
        isPrimary: d.id === lr.attachmentDocId,
        createdAt: d.createdAt.toISOString(),
      }));

      res.json({ lrId: lr.id, lrNumber: lr.lrNumber, attachments: items });
    } catch (error) {
      console.error('[Ops Register API] GET /lrs/:id/attachments failed:', error);
      res.status(500).json({ error: 'Failed to load LR attachments' });
    }
  }
);

opsRegisterRouter.post(
  '/lrs/:id/attachments',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid LR ID' });
      }
      const companyId = req.companyId!;
      const [lr] = await db
        .select({ id: lrs.id, lrNumber: lrs.lrNumber, attachmentDocId: lrs.attachmentDocId })
        .from(lrs)
        .where(and(eq(lrs.id, id), eq(lrs.companyId, companyId)))
        .limit(1);
      if (!lr) return res.status(404).json({ error: 'LR not found' });

      const schema = z.object({
        docCategory: z.string().trim().min(1).max(40).default('POD / LR Scan'),
        fileName: z.string().trim().min(1).max(160),
        mimeType: z.string().trim().min(3).max(80),
        dataBase64: z.string().min(8),
      });
      const data = schema.parse(req.body);
      if (!OPS_ALLOWED_MIME.has(data.mimeType)) {
        return res.status(400).json({ error: 'Only PNG, JPEG, WebP images and PDF files are permitted.' });
      }
      const cleanBase64 = data.dataBase64.includes(',') ? data.dataBase64.split(',')[1] : data.dataBase64;
      const sizeBytes = Math.floor((cleanBase64.length * 3) / 4);
      if (sizeBytes > OPS_MAX_DOC_BYTES) {
        return res.status(400).json({ error: 'File exceeds the 4 MB upload limit.' });
      }

      const [created] = await db
        .insert(documents)
        .values({
          companyId,
          entityType: 'LR',
          entityId: String(id),
          docCategory: data.docCategory,
          fileName: sanitizeZipSegment(data.fileName, 'attachment'),
          mimeType: data.mimeType,
          sizeBytes,
          dataBase64: cleanBase64,
          uploadedBy: req.dbUser!.id,
        })
        .returning({
          id: documents.id,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          sizeBytes: documents.sizeBytes,
          docCategory: documents.docCategory,
          createdAt: documents.createdAt,
        });

      if (!lr.attachmentDocId) {
        await db
          .update(lrs)
          .set({ attachmentDocId: created.id, updatedAt: new Date() })
          .where(and(eq(lrs.id, id), eq(lrs.companyId, companyId)));
      }

      await logAudit({
        companyId,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPLOAD',
        entityType: 'lr_attachment',
        entityId: `${id}:${created.id}`,
        summary: `Attached "${created.fileName}" (${created.docCategory}) to LR ${lr.lrNumber}`,
      });

      res.status(201).json({
        id: created.id,
        fileName: created.fileName,
        mimeType: created.mimeType,
        sizeBytes: created.sizeBytes,
        docCategory: created.docCategory,
        isPrimary: !lr.attachmentDocId,
        createdAt: created.createdAt.toISOString(),
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid attachment payload' });
      }
      console.error('[Ops Register API] POST /lrs/:id/attachments failed:', error);
      res.status(500).json({ error: 'Failed to upload attachment' });
    }
  }
);

opsRegisterRouter.delete(
  '/lrs/:id/attachments/:docId',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const docId = Number(req.params.docId);
      if (!Number.isInteger(id) || !Number.isInteger(docId)) {
        return res.status(400).json({ error: 'Invalid ID' });
      }
      const companyId = req.companyId!;
      const [lr] = await db
        .select({ id: lrs.id, lrNumber: lrs.lrNumber, attachmentDocId: lrs.attachmentDocId })
        .from(lrs)
        .where(and(eq(lrs.id, id), eq(lrs.companyId, companyId)))
        .limit(1);
      if (!lr) return res.status(404).json({ error: 'LR not found' });

      const [deleted] = await db
        .delete(documents)
        .where(
          and(
            eq(documents.id, docId),
            eq(documents.companyId, companyId),
            or(
              and(eq(documents.entityType, 'LR'), eq(documents.entityId, String(id))),
              eq(documents.id, lr.attachmentDocId || -1)
            )
          )
        )
        .returning({ id: documents.id, fileName: documents.fileName });

      if (!deleted) return res.status(404).json({ error: 'Attachment not found for this LR' });

      if (lr.attachmentDocId === docId) {
        const [nextDoc] = await db
          .select({ id: documents.id })
          .from(documents)
          .where(
            and(
              eq(documents.companyId, companyId),
              eq(documents.entityType, 'LR'),
              eq(documents.entityId, String(id))
            )
          )
          .orderBy(desc(documents.createdAt))
          .limit(1);

        await db
          .update(lrs)
          .set({ attachmentDocId: nextDoc?.id ?? null, updatedAt: new Date() })
          .where(and(eq(lrs.id, id), eq(lrs.companyId, companyId)));
      }

      await logAudit({
        companyId,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'lr_attachment',
        entityId: `${id}:${docId}`,
        summary: `Removed attachment "${deleted.fileName}" from LR ${lr.lrNumber}`,
      });

      res.json({ deletedDocId: docId });
    } catch (error) {
      console.error('[Ops Register API] DELETE /lrs/:id/attachments/:docId failed:', error);
      res.status(500).json({ error: 'Failed to delete attachment' });
    }
  }
);

opsRegisterRouter.post(
  '/lrs/attachments/zip',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        lrIds: z.array(z.coerce.number().int().positive()).min(1).max(100),
      });
      const { lrIds } = schema.parse(req.body);
      const companyId = req.companyId!;
      const uniqueIds = Array.from(new Set(lrIds));

      const targetLrs = await db
        .select({
          id: lrs.id,
          lrNumber: lrs.lrNumber,
          lrDate: lrs.lrDate,
          attachmentDocId: lrs.attachmentDocId,
        })
        .from(lrs)
        .where(and(eq(lrs.companyId, companyId), inArray(lrs.id, uniqueIds)));

      if (targetLrs.length === 0) {
        return res.status(404).json({ error: 'No matching LRs found in active company.' });
      }

      const entityIdStrs = targetLrs.map((r) => String(r.id));
      const primaryDocIds = targetLrs
        .map((r) => r.attachmentDocId)
        .filter((x): x is number => Number.isInteger(x));

      const docCondition =
        primaryDocIds.length > 0
          ? and(
              eq(documents.companyId, companyId),
              or(
                and(eq(documents.entityType, 'LR'), inArray(documents.entityId, entityIdStrs)),
                inArray(documents.id, primaryDocIds)
              )
            )
          : and(
              eq(documents.companyId, companyId),
              eq(documents.entityType, 'LR'),
              inArray(documents.entityId, entityIdStrs)
            );

      const allDocs = await db.select().from(documents).where(docCondition);
      const docById = new Map(allDocs.map((d) => [d.id, d]));

      const zip = new JSZip();
      const manifestLines: string[] = [
        `VahanLedger ERP — LR Attachments Bundle`,
        `Generated: ${new Date().toISOString()}`,
        `Selected LRs: ${targetLrs.length}`,
        `--------------------------------------------------`,
      ];
      let totalFilesAdded = 0;

      for (const lr of targetLrs) {
        const lrDocsMap = new Map<number, (typeof allDocs)[number]>();
        for (const d of allDocs) {
          if (d.entityType === 'LR' && d.entityId === String(lr.id)) {
            lrDocsMap.set(d.id, d);
          }
        }
        if (lr.attachmentDocId && docById.has(lr.attachmentDocId)) {
          lrDocsMap.set(lr.attachmentDocId, docById.get(lr.attachmentDocId)!);
        }

        const lrDocs = Array.from(lrDocsMap.values());
        const safeLrFolder = `LR_${sanitizeZipSegment(lr.lrNumber, String(lr.id))}`;

        if (lrDocs.length === 0) {
          manifestLines.push(`[NO ATTACHMENTS] ${lr.lrNumber} (${lr.lrDate})`);
          continue;
        }

        const folder = zip.folder(safeLrFolder);
        lrDocs.forEach((doc, idx) => {
          const safeFile = sanitizeZipSegment(doc.fileName, `doc_${doc.id}`);
          const entryName = `${String(idx + 1).padStart(2, '0')}_${safeFile}`;
          folder?.file(entryName, Buffer.from(doc.dataBase64, 'base64'));
          totalFilesAdded++;
          manifestLines.push(
            `[INCLUDED] ${lr.lrNumber} (${lr.lrDate}) -> ${safeLrFolder}/${entryName} (${doc.docCategory}, ${doc.sizeBytes} bytes)`
          );
        });
      }

      if (totalFilesAdded === 0) {
        return res.status(404).json({
          error: 'None of the selected LRs have uploaded attachments yet.',
        });
      }

      zip.file('manifest.txt', manifestLines.join('\n'));
      const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const dateTag = new Date().toISOString().slice(0, 10);

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="LR_Attachments_${dateTag}.zip"`
      );
      res.send(zipBuffer);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid ZIP request' });
      }
      console.error('[Ops Register API] POST /lrs/attachments/zip failed:', error);
      res.status(500).json({ error: 'Failed to generate attachments ZIP bundle' });
    }
  }
);
