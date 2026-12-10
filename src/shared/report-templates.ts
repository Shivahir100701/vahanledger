import { jsPDF } from 'jspdf';
import {
  ReportColumnSpec,
  ReportConfigSpec,
  ReportEnrichmentType,
  ReportExecutionResult,
  ReportFieldMeta,
  ReportModuleSourceKey,
} from './phase3-types.ts';

export interface EnrichmentFieldCatalogGroup {
  enrichmentType: ReportEnrichmentType;
  alias: 'prev_lr' | 'trip_metrics' | 'benchmark';
  groupLabel: string;
  description: string;
  fields: ReportFieldMeta[];
}

export const REPORT_ENRICHMENT_CATALOG: EnrichmentFieldCatalogGroup[] = [
  {
    enrichmentType: 'previous_lr_for_vehicle',
    alias: 'prev_lr',
    groupLabel: 'Previous LR (Same Vehicle)',
    description:
      'Automatically finds each vehicle’s immediately preceding LR (chronologically before the current Loading entry) for trip-to-trip audit.',
    fields: [
      { key: 'lrNumber', label: 'Prev LR No.', dataType: 'text' },
      { key: 'lrDate', label: 'Prev LR Date', dataType: 'date' },
      { key: 'loadingStation', label: 'Prev From Station', dataType: 'text' },
      { key: 'destinationStation', label: 'Prev To Station', dataType: 'text' },
      { key: 'driverName', label: 'Prev Driver Name', dataType: 'text' },
      { key: 'driverMobile', label: 'Prev Driver Mobile No.', dataType: 'text' },
      { key: 'customerName', label: 'Prev Customer', dataType: 'text' },
      { key: 'consignorName', label: 'Prev Consignor', dataType: 'text' },
      { key: 'consigneeName', label: 'Prev Consignee', dataType: 'text' },
      { key: 'productName', label: 'Prev Product', dataType: 'text' },
      { key: 'netWeight', label: 'Prev Net Wt (MT)', dataType: 'number' },
      { key: 'totalFreight', label: 'Prev Freight (₹)', dataType: 'currency' },
      { key: 'unloadingStatus', label: 'Prev Unloading Status', dataType: 'text' },
      { key: 'podStatus', label: 'Prev POD Status', dataType: 'text' },
    ],
  },
  {
    enrichmentType: 'trip_fuel_and_fastag',
    alias: 'trip_metrics',
    groupLabel: 'Linked Trip Fuel, Fastag & Expenses',
    description:
      'Sums diesel slips (litres & cost), Fastag/toll expenses, and total trip expenses for the target LR (current or previous LR).',
    fields: [
      { key: 'totalFuelLitres', label: 'Total Fuel Consumption (L)', dataType: 'number' },
      { key: 'totalFuelCost', label: 'Total Fuel Cost (₹)', dataType: 'currency' },
      { key: 'totalFastagAmount', label: 'Total Fastag (₹)', dataType: 'currency' },
      { key: 'totalOtherExpenses', label: 'Other Trip Expenses (₹)', dataType: 'currency' },
      { key: 'totalTripCost', label: 'Total Trip Cost (₹)', dataType: 'currency' },
      { key: 'tripBachat', label: 'Trip Bachat / Margin (₹)', dataType: 'currency' },
      { key: 'fuelEntryCount', label: 'Fuel Slips Count', dataType: 'number' },
      { key: 'fastagEntryCount', label: 'Fastag Entries Count', dataType: 'number' },
    ],
  },
  {
    enrichmentType: 'route_benchmark_lookup',
    alias: 'benchmark',
    groupLabel: 'Route Benchmark Master (Ideal Fuel & Fastag)',
    description:
      'Matches From Station, To Station & Vehicle Type against Route Benchmark Master to fetch Ideal Fuel Qty (Ltrs) and Ideal Fastag (₹).',
    fields: [
      { key: 'idealFuelQty', label: 'Ideal Fuel Qty (L)', dataType: 'number' },
      { key: 'idealFastagAmount', label: 'Ideal Fastag (₹)', dataType: 'currency' },
      { key: 'distanceKm', label: 'Route Distance (KM)', dataType: 'number' },
      { key: 'fuelVariance', label: 'Fuel Variance (L)', dataType: 'number' },
      { key: 'fastagVariance', label: 'Fastag Variance (₹)', dataType: 'currency' },
      { key: 'fuelAuditStatus', label: 'Fuel Audit Status', dataType: 'text' },
      { key: 'fastagAuditStatus', label: 'Fastag Audit Status', dataType: 'text' },
      { key: 'benchmarkStatus', label: 'Benchmark Status', dataType: 'text' },
    ],
  },
];

export function resolveReportColumnId(col: ReportColumnSpec, fallbackIndex = 0): string {
  if (col.id && col.id.trim()) return col.id.trim();
  if (col.kind === 'serial') return '__sr_no';
  if (col.kind === 'formula') return `formula_${fallbackIndex}`;
  if (col.kind === 'combined') {
    return `comb_${col.sourceAlias}.${col.fieldKey}__${col.secondarySourceAlias || 'primary'}.${col.secondaryFieldKey || ''}`;
  }
  return `${col.sourceAlias}.${col.fieldKey}`;
}

export interface TransportStarterReportTemplate {
  key: string;
  name: string;
  badge: string;
  description: string;
  primaryModule: ReportModuleSourceKey;
  recommendedDashboardPin: boolean;
  defaultAlertsOnly?: boolean;
  config: ReportConfigSpec;
}

export const TRANSPORT_REPORT_STARTER_TEMPLATES: TransportStarterReportTemplate[] = [
  {
    key: 'daily_fuel_fastag_audit',
    name: 'Daily Fuel & Fastag Audit',
    badge: 'Fuel Audit',
    description:
      'Compares each loaded vehicle’s previous trip actual fuel & Fastag spend against Route Benchmark Master ideals, highlighting excess fuel in Red and within-ideal trips in Green.',
    primaryModule: 'lrs',
    recommendedDashboardPin: true,
    defaultAlertsOnly: false,
    config: {
      joins: [],
      enrichments: [
        { type: 'previous_lr_for_vehicle' },
        { type: 'trip_fuel_and_fastag', targetScope: 'previous_lr' },
        { type: 'route_benchmark_lookup', targetScope: 'previous_lr' },
      ],
      dateWindow: { preset: 'last_30_days', dateFieldKey: 'lrDate' },
      columns: [
        { id: '__sr_no', kind: 'serial', sourceAlias: 'primary', fieldKey: '__sr_no', label: 'Sr No', printWidthPct: 5, printable: true, align: 'center' },
        { id: 'primary.vehicleNumber', kind: 'field', sourceAlias: 'primary', fieldKey: 'vehicleNumber', label: 'Vehicle No.', printWidthPct: 12, printable: true, align: 'left' },
        { id: 'primary.lrDate', kind: 'field', sourceAlias: 'primary', fieldKey: 'lrDate', label: 'Loading Date', printWidthPct: 9, printable: true, align: 'left' },
        { id: 'prev_lr.lrNumber', kind: 'field', sourceAlias: 'prev_lr', fieldKey: 'lrNumber', label: 'Prev LR No.', printWidthPct: 10, printable: true, align: 'left' },
        { id: 'prev_route', kind: 'combined', sourceAlias: 'prev_lr', fieldKey: 'loadingStation', secondarySourceAlias: 'prev_lr', secondaryFieldKey: 'destinationStation', separator: ' → ', label: 'Prev Route', printWidthPct: 15, printable: true, align: 'left' },
        { id: 'prev_lr.driverName', kind: 'field', sourceAlias: 'prev_lr', fieldKey: 'driverName', label: 'Driver Name', printWidthPct: 11, printable: true, align: 'left' },
        { id: 'trip_metrics.totalFuelLitres', kind: 'field', sourceAlias: 'trip_metrics', fieldKey: 'totalFuelLitres', label: 'Actual Fuel (L)', printWidthPct: 8, printable: true, align: 'right' },
        { id: 'benchmark.idealFuelQty', kind: 'field', sourceAlias: 'benchmark', fieldKey: 'idealFuelQty', label: 'Ideal Fuel (L)', printWidthPct: 8, printable: true, align: 'right' },
        { id: 'fuel_variance_calc', kind: 'formula', sourceAlias: 'formula', fieldKey: 'fuel_variance_calc', label: 'Fuel Variance (L)', formulaExpression: 'ROUND(totalFuelLitres - idealFuelQty, 2)', dataType: 'number', printWidthPct: 8, printable: true, align: 'right' },
        { id: 'trip_metrics.totalFastagAmount', kind: 'field', sourceAlias: 'trip_metrics', fieldKey: 'totalFastagAmount', label: 'Actual Fastag (₹)', printWidthPct: 7, printable: true, align: 'right' },
        { id: 'benchmark.fuelAuditStatus', kind: 'field', sourceAlias: 'benchmark', fieldKey: 'fuelAuditStatus', label: 'Audit Status', printWidthPct: 7, printable: true, align: 'center' },
      ],
      filters: [],
      highlightRules: [
        {
          id: 'hr_excess_fuel',
          label: 'Excess Fuel Consumption',
          target: 'cell',
          targetColumnId: 'trip_metrics.totalFuelLitres',
          leftColumnId: 'trip_metrics.totalFuelLitres',
          operator: 'gt',
          compareMode: 'column',
          rightColumnId: 'benchmark.idealFuelQty',
          tone: 'red',
          isAlert: true,
          badgeText: 'Excess Fuel',
        },
        {
          id: 'hr_ideal_fuel',
          label: 'Within Ideal Fuel',
          target: 'cell',
          targetColumnId: 'trip_metrics.totalFuelLitres',
          leftColumnId: 'trip_metrics.totalFuelLitres',
          operator: 'lte',
          compareMode: 'column',
          rightColumnId: 'benchmark.idealFuelQty',
          tone: 'green',
          isAlert: false,
          badgeText: 'Within Ideal',
        },
        {
          id: 'hr_fuel_var_red',
          label: 'Positive Fuel Variance Alert',
          target: 'cell',
          targetColumnId: 'fuel_variance_calc',
          leftColumnId: 'fuel_variance_calc',
          operator: 'gt',
          compareMode: 'value',
          value: '0',
          tone: 'red',
          isAlert: true,
        },
      ],
      sortByColumnId: 'primary.lrDate',
      sortDir: 'desc',
      chartType: 'bar',
      chartLabelColumnId: 'primary.vehicleNumber',
      chartValueColumnId: 'trip_metrics.totalFuelLitres',
      printOrientation: 'landscape',
    },
  },
  {
    key: 'vehicle_trip_bachat',
    name: 'Vehicle-Wise Trip Bachat Summary',
    badge: 'Profitability',
    description:
      'Calculates per-trip profitability (Freight − Fuel Cost − Trip Expenses = Trip Bachat) across LRs with Red/Green margin highlights.',
    primaryModule: 'lrs',
    recommendedDashboardPin: true,
    defaultAlertsOnly: false,
    config: {
      joins: [],
      enrichments: [{ type: 'trip_fuel_and_fastag', targetScope: 'current_lr' }],
      dateWindow: { preset: 'all', dateFieldKey: 'lrDate' },
      columns: [
        { id: '__sr_no', kind: 'serial', sourceAlias: 'primary', fieldKey: '__sr_no', label: 'Sr No', printWidthPct: 5, printable: true, align: 'center' },
        { id: 'primary.vehicleNumber', kind: 'field', sourceAlias: 'primary', fieldKey: 'vehicleNumber', label: 'Vehicle No.', printWidthPct: 12, printable: true, align: 'left' },
        { id: 'lr_consignee', kind: 'combined', sourceAlias: 'primary', fieldKey: 'lrNumber', secondarySourceAlias: 'primary', secondaryFieldKey: 'consigneeName', separator: ' / ', label: 'LR No. / Consignee', printWidthPct: 18, printable: true, align: 'left' },
        { id: 'route_pair', kind: 'combined', sourceAlias: 'primary', fieldKey: 'loadingStation', secondarySourceAlias: 'primary', secondaryFieldKey: 'destinationStation', separator: ' → ', label: 'Route', printWidthPct: 15, printable: true, align: 'left' },
        { id: 'primary.netWeight', kind: 'field', sourceAlias: 'primary', fieldKey: 'netWeight', label: 'Net Wt (MT)', printWidthPct: 9, printable: true, align: 'right' },
        { id: 'primary.totalFreight', kind: 'field', sourceAlias: 'primary', fieldKey: 'totalFreight', label: 'Freight (₹)', printWidthPct: 10, printable: true, align: 'right' },
        { id: 'trip_metrics.totalFuelCost', kind: 'field', sourceAlias: 'trip_metrics', fieldKey: 'totalFuelCost', label: 'Fuel Cost (₹)', printWidthPct: 10, printable: true, align: 'right' },
        { id: 'trip_metrics.totalFastagAmount', kind: 'field', sourceAlias: 'trip_metrics', fieldKey: 'totalFastagAmount', label: 'Fastag (₹)', printWidthPct: 9, printable: true, align: 'right' },
        { id: 'calc_bachat', kind: 'formula', sourceAlias: 'formula', fieldKey: 'calc_bachat', label: 'Trip Bachat (₹)', formulaExpression: 'ROUND(totalFreight - totalTripCost, 2)', dataType: 'currency', printWidthPct: 12, printable: true, align: 'right' },
      ],
      filters: [],
      highlightRules: [
        {
          id: 'hr_loss_trip',
          label: 'Loss-Making Trip',
          target: 'cell',
          targetColumnId: 'calc_bachat',
          leftColumnId: 'calc_bachat',
          operator: 'lt',
          compareMode: 'value',
          value: '0',
          tone: 'red',
          isAlert: true,
          badgeText: 'Loss',
        },
        {
          id: 'hr_profit_trip',
          label: 'Profitable Trip',
          target: 'cell',
          targetColumnId: 'calc_bachat',
          leftColumnId: 'calc_bachat',
          operator: 'gte',
          compareMode: 'value',
          value: '0',
          tone: 'green',
          isAlert: false,
        },
      ],
      sortByColumnId: 'calc_bachat',
      sortDir: 'desc',
      chartType: 'bar',
      chartLabelColumnId: 'primary.vehicleNumber',
      chartValueColumnId: 'calc_bachat',
      printOrientation: 'landscape',
    },
  },
  {
    key: 'pending_unloading_pod',
    name: 'Pending Unloading / POD Register',
    badge: 'Operations',
    description:
      'Tracks all LRs awaiting unloading or physical POD return so dispatchers can follow up immediately before billing.',
    primaryModule: 'lrs',
    recommendedDashboardPin: true,
    defaultAlertsOnly: false,
    config: {
      joins: [],
      enrichments: [],
      dateWindow: { preset: 'all', dateFieldKey: 'lrDate' },
      columns: [
        { id: '__sr_no', kind: 'serial', sourceAlias: 'primary', fieldKey: '__sr_no', label: 'Sr No', printWidthPct: 6, printable: true, align: 'center' },
        { id: 'primary.lrNumber', kind: 'field', sourceAlias: 'primary', fieldKey: 'lrNumber', label: 'LR No.', printWidthPct: 11, printable: true, align: 'left' },
        { id: 'primary.lrDate', kind: 'field', sourceAlias: 'primary', fieldKey: 'lrDate', label: 'Loading Date', printWidthPct: 10, printable: true, align: 'left' },
        { id: 'primary.vehicleNumber', kind: 'field', sourceAlias: 'primary', fieldKey: 'vehicleNumber', label: 'Vehicle No.', printWidthPct: 12, printable: true, align: 'left' },
        { id: 'primary.driverName', kind: 'field', sourceAlias: 'primary', fieldKey: 'driverName', label: 'Driver Name', printWidthPct: 13, printable: true, align: 'left' },
        { id: 'lr_party', kind: 'combined', sourceAlias: 'primary', fieldKey: 'consignorName', secondarySourceAlias: 'primary', secondaryFieldKey: 'consigneeName', separator: ' → ', label: 'Consignor / Consignee', printWidthPct: 18, printable: true, align: 'left' },
        { id: 'route_pair', kind: 'combined', sourceAlias: 'primary', fieldKey: 'loadingStation', secondarySourceAlias: 'primary', secondaryFieldKey: 'destinationStation', separator: ' → ', label: 'Route', printWidthPct: 14, printable: true, align: 'left' },
        { id: 'primary.netWeight', kind: 'field', sourceAlias: 'primary', fieldKey: 'netWeight', label: 'Net Wt (MT)', printWidthPct: 8, printable: true, align: 'right' },
        { id: 'primary.unloadingStatus', kind: 'field', sourceAlias: 'primary', fieldKey: 'unloadingStatus', label: 'Unloading', printWidthPct: 8, printable: true, align: 'center' },
        { id: 'primary.podStatus', kind: 'field', sourceAlias: 'primary', fieldKey: 'podStatus', label: 'POD Status', printWidthPct: 8, printable: true, align: 'center' },
      ],
      filters: [
        { sourceAlias: 'primary', fieldKey: 'podStatus', operator: 'equals', value: 'unreturned' },
      ],
      highlightRules: [
        {
          id: 'hr_pending_unload',
          label: 'Pending Unloading',
          target: 'cell',
          targetColumnId: 'primary.unloadingStatus',
          leftColumnId: 'primary.unloadingStatus',
          operator: 'equals',
          compareMode: 'value',
          value: 'pending',
          tone: 'red',
          isAlert: true,
          badgeText: 'In Transit',
        },
        {
          id: 'hr_unreturned_pod',
          label: 'POD Unreturned',
          target: 'cell',
          targetColumnId: 'primary.podStatus',
          leftColumnId: 'primary.podStatus',
          operator: 'equals',
          compareMode: 'value',
          value: 'unreturned',
          tone: 'amber',
          isAlert: true,
          badgeText: 'POD Pending',
        },
      ],
      sortByColumnId: 'primary.lrDate',
      sortDir: 'desc',
      chartType: 'none',
      printOrientation: 'landscape',
    },
  },
  {
    key: 'party_wise_billing_summary',
    name: 'Party-Wise Billing Summary',
    badge: 'Billing',
    description:
      'Summarizes total LRs, loaded tonnage, freight revenue, and GST grouped cleanly by Billing Customer with a comparison bar chart.',
    primaryModule: 'lrs',
    recommendedDashboardPin: false,
    config: {
      joins: [],
      enrichments: [],
      dateWindow: { preset: 'all', dateFieldKey: 'lrDate' },
      columns: [
        { id: 'primary.customerName', kind: 'field', sourceAlias: 'primary', fieldKey: 'customerName', label: 'Billing Party', printWidthPct: 32, printable: true, align: 'left' },
        { id: 'primary.netWeight', kind: 'field', sourceAlias: 'primary', fieldKey: 'netWeight', label: 'Net Wt (MT)', printWidthPct: 16, printable: true, align: 'right' },
        { id: 'primary.totalFreight', kind: 'field', sourceAlias: 'primary', fieldKey: 'totalFreight', label: 'Total Freight (₹)', printWidthPct: 26, printable: true, align: 'right' },
        { id: 'primary.gstAmount', kind: 'field', sourceAlias: 'primary', fieldKey: 'gstAmount', label: 'GST Amount (₹)', printWidthPct: 26, printable: true, align: 'right' },
      ],
      filters: [],
      highlightRules: [],
      groupByColumnId: 'primary.customerName',
      aggregations: [
        { columnId: 'primary.netWeight', fn: 'sum', label: 'Total Net Wt (MT)' },
        { columnId: 'primary.totalFreight', fn: 'sum', label: 'Total Freight (₹)' },
        { columnId: 'primary.gstAmount', fn: 'sum', label: 'Total GST (₹)' },
      ],
      sortByColumnId: 'agg_1_sum_primary.totalFreight',
      sortDir: 'desc',
      chartType: 'bar',
      chartLabelColumnId: 'primary.customerName',
      chartValueColumnId: 'agg_1_sum_primary.totalFreight',
      printOrientation: 'portrait',
    },
  },
];

export function formatReportValue(val: unknown, dataType?: string): string {
  if (val === null || val === undefined || val === '') return '—';
  if (String(val) === 'Not Set') return 'Not Set';
  if (dataType === 'currency') {
    const n = Number(val);
    return Number.isFinite(n)
      ? `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : String(val);
  }
  if (dataType === 'number') {
    const n = Number(val);
    return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(val);
  }
  return String(val);
}

export function buildWhatsAppReportSummary(params: {
  reportName: string;
  companyName?: string;
  result: ReportExecutionResult;
  alertsOnly?: boolean;
}): string {
  const { reportName, companyName, result, alertsOnly } = params;
  const dateStr = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const lines: string[] = [];
  lines.push(`*${companyName || 'VahanLedger ERP'} — ${reportName || 'Custom Report'}*`);
  lines.push(`Date: ${dateStr}${alertsOnly ? ' (Alerts Only)' : ''}`);
  lines.push('');

  if (result.kpiCards && result.kpiCards.length > 0) {
    lines.push('*Summary KPIs:*');
    for (const kpi of result.kpiCards.slice(0, 4)) {
      lines.push(`• ${kpi.label}: *${kpi.value}*${kpi.subLabel ? ` (${kpi.subLabel})` : ''}`);
    }
    lines.push('');
  } else {
    lines.push(`Total Records: *${result.totalRows}*`);
  }

  const alertIndices: number[] = [];
  if (result.rowMeta) {
    result.rowMeta.forEach((m, idx) => {
      if (m.isAlert) alertIndices.push(idx);
    });
  }

  if (alertIndices.length > 0) {
    lines.push(`*Key Alerts (${alertIndices.length}):*`);
    const vehCol = result.columns.find((c) => /vehicle/i.test(c.label));
    const lrCol = result.columns.find((c) => /\blr\b/i.test(c.label));
    const fuelCol = result.columns.find((c) => /actual fuel|fuel consumption|total fuel/i.test(c.label));
    const idealCol = result.columns.find((c) => /ideal fuel/i.test(c.label));
    const varCol = result.columns.find((c) => /variance|bachat|status/i.test(c.label));

    for (const idx of alertIndices.slice(0, 10)) {
      const row = result.rows[idx];
      const parts: string[] = [];
      if (vehCol && row[vehCol.id]) parts.push(String(row[vehCol.id]));
      if (lrCol && row[lrCol.id]) parts.push(`LR ${row[lrCol.id]}`);
      if (fuelCol && row[fuelCol.id] !== undefined && row[fuelCol.id] !== '') {
        parts.push(`Fuel: ${formatReportValue(row[fuelCol.id], fuelCol.dataType)}`);
      }
      if (idealCol && row[idealCol.id] !== undefined && row[idealCol.id] !== '') {
        parts.push(`Ideal: ${formatReportValue(row[idealCol.id], idealCol.dataType)}`);
      }
      if (varCol && row[varCol.id] !== undefined && row[varCol.id] !== '') {
        parts.push(`${varCol.label}: ${formatReportValue(row[varCol.id], varCol.dataType)}`);
      }
      if (parts.length === 0) {
        const firstTwo = result.columns
          .filter((c) => c.kind !== 'serial')
          .slice(0, 3)
          .map((c) => `${c.label}: ${formatReportValue(row[c.id], c.dataType)}`);
        parts.push(...firstTwo);
      }
      lines.push(`⚠️ ${parts.join(' | ')}`);
    }
    if (alertIndices.length > 10) {
      lines.push(`...and ${alertIndices.length - 10} more alert rows.`);
    }
  } else {
    lines.push('✅ No alert rows flagged in this report.');
  }

  if (result.missingBenchmarks && result.missingBenchmarks.length > 0) {
    lines.push('');
    lines.push(
      `Note: ${result.missingBenchmarks.length} route(s) do not have benchmarks configured yet.`
    );
  }

  return lines.join('\n');
}

export function downloadReportPdf(params: {
  reportName: string;
  companyName?: string;
  companySubline?: string;
  result: ReportExecutionResult;
  orientation?: 'portrait' | 'landscape';
  alertsOnly?: boolean;
}) {
  const { reportName, companyName, companySubline, result, alertsOnly } = params;
  const printableCols = result.columns.filter((c) => c.printable !== false);
  if (printableCols.length === 0) return;

  const orientation =
    params.orientation || (printableCols.length > 6 ? 'landscape' : 'portrait');
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 10;
  const usableWidth = pageWidth - margin * 2;

  // Header band
  doc.setFillColor(15, 23, 42);
  doc.rect(margin, 8, usableWidth, 16, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(companyName || 'VahanLedger ERP', margin + 4, 14.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `${reportName || 'Custom Report'}${alertsOnly ? ' — ALERTS ONLY' : ''}`,
    margin + 4,
    20.5
  );
  doc.setFontSize(8);
  const dateLabel = `Generated: ${new Date().toLocaleDateString('en-IN')}`;
  doc.text(dateLabel, pageWidth - margin - 4, 14.5, { align: 'right' });
  if (companySubline) {
    doc.text(companySubline.slice(0, 60), pageWidth - margin - 4, 20.5, { align: 'right' });
  }

  let y = 28;

  // KPI strip
  const kpis = (result.kpiCards || []).slice(0, 4);
  if (kpis.length > 0) {
    const gap = 3;
    const cardW = (usableWidth - gap * (kpis.length - 1)) / kpis.length;
    kpis.forEach((kpi, idx) => {
      const cx = margin + idx * (cardW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(cx, y, cardW, 13, 1.5, 1.5, 'FD');
      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.text(kpi.label.toUpperCase().slice(0, 28), cx + 2.5, y + 4.5);
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(9.5);
      doc.text(String(kpi.value).slice(0, 24), cx + 2.5, y + 10.5);
    });
    y += 17;
  }

  // Compute column widths respecting printWidthPct
  const rawWeights = printableCols.map((c) =>
    c.printWidthPct && c.printWidthPct > 0 ? c.printWidthPct : Math.round(100 / printableCols.length)
  );
  const totalWeight = rawWeights.reduce((s, w) => s + w, 0) || 100;
  const colWidths = rawWeights.map((w) => (w / totalWeight) * usableWidth);

  const drawTableHeader = (startY: number) => {
    doc.setFillColor(30, 58, 138);
    doc.rect(margin, startY, usableWidth, 7.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    let x = margin;
    printableCols.forEach((c, idx) => {
      const w = colWidths[idx];
      const align =
        c.align || (c.dataType === 'number' || c.dataType === 'currency' ? 'right' : 'left');
      const tx = align === 'right' ? x + w - 1.5 : align === 'center' ? x + w / 2 : x + 1.5;
      doc.text(c.label.slice(0, 26), tx, startY + 5, { align });
      x += w;
    });
    return startY + 7.5;
  };

  y = drawTableHeader(y);

  const rowsToRender = result.rows
    .map((row, idx) => ({ row, meta: result.rowMeta?.[idx] }))
    .filter((entry) => (!alertsOnly ? true : Boolean(entry.meta?.isAlert)));

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);

  rowsToRender.forEach(({ row, meta }, rIdx) => {
    if (y > pageHeight - 16) {
      doc.addPage();
      y = drawTableHeader(12);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
    }

    const rowH = 6.5;
    if (meta?.rowTone === 'red') {
      doc.setFillColor(254, 226, 226);
      doc.rect(margin, y, usableWidth, rowH, 'F');
    } else if (meta?.rowTone === 'green') {
      doc.setFillColor(220, 252, 231);
      doc.rect(margin, y, usableWidth, rowH, 'F');
    } else if (meta?.rowTone === 'amber') {
      doc.setFillColor(254, 243, 199);
      doc.rect(margin, y, usableWidth, rowH, 'F');
    } else if (rIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, usableWidth, rowH, 'F');
    }

    let x = margin;
    printableCols.forEach((c, idx) => {
      const w = colWidths[idx];
      const hl = meta?.cellHighlights?.[c.id];
      if (hl) {
        if (hl.tone === 'red') doc.setFillColor(254, 226, 226);
        else if (hl.tone === 'green') doc.setFillColor(220, 252, 231);
        else if (hl.tone === 'amber') doc.setFillColor(254, 243, 199);
        else doc.setFillColor(219, 234, 254);
        doc.rect(x, y, w, rowH, 'F');
      }

      if (hl?.tone === 'red') doc.setTextColor(185, 28, 28);
      else if (hl?.tone === 'green') doc.setTextColor(21, 128, 61);
      else if (hl?.tone === 'amber') doc.setTextColor(180, 83, 9);
      else doc.setTextColor(30, 41, 59);

      const textVal = formatReportValue(row[c.id], c.dataType);
      const maxChars = Math.max(5, Math.floor(w / 1.8));
      const clipped = textVal.length > maxChars ? `${textVal.slice(0, maxChars - 1)}…` : textVal;
      const align =
        c.align || (c.dataType === 'number' || c.dataType === 'currency' ? 'right' : 'left');
      const tx = align === 'right' ? x + w - 1.5 : align === 'center' ? x + w / 2 : x + 1.5;
      doc.text(clipped, tx, y + 4.4, { align });
      x += w;
    });

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + rowH, margin + usableWidth, y + rowH);
    y += rowH;
  });

  const slug = (reportName || 'custom_report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 40);
  doc.save(`vahanledger_${slug}_${new Date().toISOString().slice(0, 10)}.pdf`);
}
