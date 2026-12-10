import { jsPDF } from 'jspdf';
import { PrintLayoutConfig } from '../shared/form-config-types';

export interface LoadingPdfPayload {
  entryCode: string;
  companyName: string;
  companyLegalName?: string;
  companyAddress?: string;
  companyGstin?: string | null;
  companyPhone?: string | null;
  lrNumber: string;
  lrDate: string;
  vehicleNumber: string;
  driverName: string;
  consignorName: string;
  consigneeName: string;
  billingCustomerName: string;
  productName: string;
  loadingStation: string;
  destinationStation: string;
  grossWeight: string;
  tareWeight: string;
  netWeight: string;
  freightRate: string;
  totalFreight: string;
  unloadingStatus: string;
  unloadingDate?: string | null;
  unloadingNetWeight?: string | null;
  shortageQty?: string | null;
  vesselDetails?: string | null;
  freightOrderNumber?: string | null;
  tankNumber?: string | null;
  billOfEntry?: string | null;
  poNumber?: string | null;
  gatePassNumber?: string | null;
  remarks?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  hasAttachment?: boolean;
  ocrSummary?: string | null;
  customFields?: Record<string, unknown>;
}

function hexToRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return fallback;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : fallback;
}

export interface DynamicPdfChildTable {
  title: string;
  columns: Array<{
    colKey: string;
    label: string;
    colType: string;
    align?: 'left' | 'center' | 'right';
    sumInFooter?: boolean;
  }>;
  rows: Array<{ data: Record<string, unknown> }>;
}

function formatChildPdfVal(val: unknown, colType: string): string {
  if (val === null || val === undefined || val === '') return '-';
  if (colType === 'currency') {
    const n = Number(val);
    return Number.isFinite(n) ? `Rs. ${n.toFixed(2)}` : String(val);
  }
  if (colType === 'decimal') {
    const n = Number(val);
    return Number.isFinite(n) ? n.toFixed(3) : String(val);
  }
  if (colType === 'number') {
    const n = Number(val);
    return Number.isFinite(n) ? String(Math.round(n)) : String(val);
  }
  return String(val);
}

function formatCustomPdfVal(
  raw: unknown,
  labelFallback?: unknown
): string {
  if (labelFallback !== null && labelFallback !== undefined && String(labelFallback).trim() !== '') {
    return String(labelFallback);
  }
  if (raw === null || raw === undefined || raw === '') return '-';
  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
  if (Array.isArray(raw)) return raw.length ? raw.join(', ') : '-';
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.fileName === 'string' && obj.fileName.trim()) {
      return obj.fileName;
    }
    if (obj.docId !== undefined && obj.docId !== null) {
      return `Document #${obj.docId}`;
    }
    return JSON.stringify(raw);
  }
  return String(raw);
}

function tryAddPdfImage(
  doc: jsPDF,
  dataUrl: string | undefined,
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return false;
  try {
    const fmt = dataUrl.startsWith('data:image/png')
      ? 'PNG'
      : dataUrl.startsWith('data:image/webp')
      ? 'WEBP'
      : 'JPEG';
    doc.addImage(dataUrl, fmt, x, y, w, h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

function renderDynamicModulePdfPage(
  doc: jsPDF,
  params: {
    companyName: string;
    companyAddress?: string;
    companyGstin?: string | null;
    companyPhone?: string | null;
    logoUrl?: string;
    signatureUrl?: string;
    refBadge: string;
    values: Record<string, string | number | null | undefined>;
    customFields?: Record<string, unknown>;
    childTables?: DynamicPdfChildTable[];
    printConfig: PrintLayoutConfig;
  }
) {
  const { printConfig, values, customFields = {}, childTables = [] } = params;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const ml = Math.max(6, printConfig.marginsMm?.left ?? 10);
  const mr = Math.max(6, printConfig.marginsMm?.right ?? 10);
  const mt = Math.max(6, printConfig.marginsMm?.top ?? 10);
  const mb = Math.max(8, printConfig.marginsMm?.bottom ?? 10);
  const contentWidth = pageWidth - ml - mr;
  const baseFontPt = printConfig.fontSizePt || 10;
  const pdfFont =
    printConfig.fontFamily === 'serif'
      ? 'times'
      : printConfig.fontFamily === 'mono'
      ? 'courier'
      : 'helvetica';

  const accentRgb = hexToRgb(printConfig.accentColor || '#1e3a8a', [30, 58, 138]);
  let y = mt;

  // Header band
  doc.setFillColor(...accentRgb);
  doc.rect(ml, y, contentWidth, 21, 'F');

  const hasLogo = Boolean(printConfig.showLogo && params.logoUrl);
  const logoPlaced = hasLogo
    ? tryAddPdfImage(doc, params.logoUrl, ml + 2.5, y + 2.5, 16, 16)
    : false;
  const textOffset = logoPlaced ? ml + 21 : ml + 4;

  doc.setTextColor(255, 255, 255);
  doc.setFont(pdfFont, 'bold');
  doc.setFontSize(Math.min(16, baseFontPt + 4));
  doc.text(params.companyName.toUpperCase(), textOffset, y + 7.5);

  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(Math.max(7.5, baseFontPt - 1.5));
  doc.text(
    [
      params.companyAddress,
      params.companyGstin ? `GSTIN: ${params.companyGstin}` : '',
      params.companyPhone ? `Ph: ${params.companyPhone}` : '',
    ]
      .filter(Boolean)
      .join('  |  ')
      .slice(0, 88),
    textOffset,
    y + 13.5
  );

  doc.setFont(pdfFont, 'bold');
  doc.setFontSize(baseFontPt);
  doc.text((printConfig.documentTitle || 'ERP DOCUMENT').slice(0, 36), pageWidth - mr - 4, y + 8.5, {
    align: 'right',
  });
  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(Math.max(7.5, baseFontPt - 1.5));
  doc.text(params.refBadge.slice(0, 42), pageWidth - mr - 4, y + 14.5, { align: 'right' });

  y += 26;
  doc.setTextColor(15, 23, 42);

  const visibleSections = [...printConfig.sections]
    .filter((s) => s.visible)
    .sort((a, b) => a.order - b.order);

  for (const section of visibleSections) {
    const secFields = [...printConfig.fields]
      .filter((f) => f.visible && f.sectionId === section.id)
      .sort((a, b) => a.order - b.order);

    if (secFields.length === 0) continue;

    if (y > pageHeight - mb - 22) {
      doc.addPage();
      y = mt;
    }

    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(ml, y, contentWidth, 6.8, 'FD');
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(Math.max(8, baseFontPt - 1));
    doc.setTextColor(...accentRgb);
    doc.text(section.title.toUpperCase(), ml + 3, y + 4.6);
    y += 6.8;

    // Pair fields cleanly into 12-col visual rows
    let idx = 0;
    while (idx < secFields.length) {
      const f1 = secFields[idx];
      const useSingleFull =
        f1.colSpan >= 8 || idx + 1 >= secFields.length || secFields[idx + 1].colSpan >= 8;
      const rowH = 10;

      if (y + rowH > pageHeight - mb - 12) {
        doc.addPage();
        y = mt;
      }

      if (useSingleFull) {
        doc.setDrawColor(226, 232, 240);
        doc.rect(ml, y, contentWidth, rowH);
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(Math.max(7, baseFontPt - 2.5));
        doc.setTextColor(100, 116, 139);
        doc.text(f1.label, ml + 3, y + 3.6);

        const raw1 = f1.isCustom ? customFields[f1.key] : values[f1.key] ?? customFields[f1.key];
        const lbl1 = f1.isCustom ? customFields[`${f1.key}__label`] : undefined;
        doc.setFont(pdfFont, f1.bold ? 'bold' : 'normal');
        doc.setFontSize(Math.max(8, baseFontPt - 1));
        doc.setTextColor(15, 23, 42);
        doc.text(formatCustomPdfVal(raw1, lbl1).slice(0, 90), ml + 3, y + 8);
        idx += 1;
      } else {
        const f2 = secFields[idx + 1];
        const half = contentWidth / 2;
        doc.setDrawColor(226, 232, 240);
        doc.rect(ml, y, half, rowH);
        doc.rect(ml + half, y, half, rowH);

        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(Math.max(7, baseFontPt - 2.5));
        doc.setTextColor(100, 116, 139);
        doc.text(f1.label, ml + 3, y + 3.6);
        doc.text(f2.label, ml + half + 3, y + 3.6);

        const raw1 = f1.isCustom ? customFields[f1.key] : values[f1.key] ?? customFields[f1.key];
        const lbl1 = f1.isCustom ? customFields[`${f1.key}__label`] : undefined;
        const raw2 = f2.isCustom ? customFields[f2.key] : values[f2.key] ?? customFields[f2.key];
        const lbl2 = f2.isCustom ? customFields[`${f2.key}__label`] : undefined;

        doc.setFont(pdfFont, f1.bold ? 'bold' : 'normal');
        doc.setFontSize(Math.max(8, baseFontPt - 1));
        doc.setTextColor(15, 23, 42);
        doc.text(formatCustomPdfVal(raw1, lbl1).slice(0, 44), ml + 3, y + 8);

        doc.setFont(pdfFont, f2.bold ? 'bold' : 'normal');
        doc.text(formatCustomPdfVal(raw2, lbl2).slice(0, 44), ml + half + 3, y + 8);
        idx += 2;
      }
      y += rowH;
    }
    y += 3.5;
  }

  for (const ct of childTables) {
    if (!ct.columns || ct.columns.length === 0) continue;
    if (y > pageHeight - mb - 28) {
      doc.addPage();
      y = mt;
    }

    doc.setFillColor(...accentRgb);
    doc.rect(ml, y, contentWidth, 6.8, 'F');
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(Math.max(8, baseFontPt - 1));
    doc.setTextColor(255, 255, 255);
    doc.text(ct.title.toUpperCase(), ml + 3, y + 4.6);
    y += 6.8;

    const colW = contentWidth / ct.columns.length;
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(ml, y, contentWidth, 6.5, 'FD');
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    ct.columns.forEach((c, cIdx) => {
      const tx = c.align === 'right' ? ml + (cIdx + 1) * colW - 2 : ml + cIdx * colW + 2;
      doc.text(c.label.slice(0, 18), tx, y + 4.5, {
        align: c.align === 'right' ? 'right' : 'left',
      });
    });
    y += 6.5;

    for (const row of ct.rows) {
      if (y + 7 > pageHeight - mb - 12) {
        doc.addPage();
        y = mt;
      }
      doc.setDrawColor(226, 232, 240);
      doc.rect(ml, y, contentWidth, 6.8);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(15, 23, 42);
      ct.columns.forEach((c, cIdx) => {
        const valStr = formatChildPdfVal(row.data?.[c.colKey], c.colType).slice(0, 22);
        const tx = c.align === 'right' ? ml + (cIdx + 1) * colW - 2 : ml + cIdx * colW + 2;
        doc.text(valStr, tx, y + 4.7, {
          align: c.align === 'right' ? 'right' : 'left',
        });
      });
      y += 6.8;
    }

    if (ct.columns.some((c) => c.sumInFooter) && ct.rows.length > 0) {
      if (y + 7 > pageHeight - mb - 10) {
        doc.addPage();
        y = mt;
      }
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.rect(ml, y, contentWidth, 7, 'FD');
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      ct.columns.forEach((c, cIdx) => {
        if (!c.sumInFooter) {
          if (cIdx === 0) doc.text('TOTAL', ml + 2, y + 4.8);
          return;
        }
        const total = ct.rows.reduce((sum, r) => {
          const n = Number(r.data?.[c.colKey] ?? 0);
          return Number.isFinite(n) ? sum + n : sum;
        }, 0);
        const valStr = formatChildPdfVal(total, c.colType);
        const tx = c.align === 'right' ? ml + (cIdx + 1) * colW - 2 : ml + cIdx * colW + 2;
        doc.text(valStr, tx, y + 4.8, { align: c.align === 'right' ? 'right' : 'left' });
      });
      y += 7;
    }
    y += 4;
  }

  // Footer note & signature block
  if (y + 20 > pageHeight - mb) {
    doc.addPage();
    y = mt;
  }
  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  if (printConfig.footerNote) {
    doc.text(doc.splitTextToSize(printConfig.footerNote, contentWidth * 0.56), ml, y + 4);
  }
  if (printConfig.showReceiverSign) {
    doc.text("Receiver's Sign. (With Seal)", ml + contentWidth * 0.62, y + 14);
  }
  if (printConfig.showSignature) {
    doc.setFont(pdfFont, 'bold');
    doc.setTextColor(...accentRgb);
    doc.text(`For, ${params.companyName.toUpperCase()}`, pageWidth - mr, y + 4, { align: 'right' });
    if (params.signatureUrl) {
      tryAddPdfImage(doc, params.signatureUrl, pageWidth - mr - 28, y + 5, 26, 8);
    }
    doc.setFont(pdfFont, 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text('Authorised Signatory', pageWidth - mr, y + 15.5, { align: 'right' });
  }
}

export function downloadDynamicModulePdf(params: {
  companyName: string;
  companyAddress?: string;
  companyGstin?: string | null;
  companyPhone?: string | null;
  logoUrl?: string;
  signatureUrl?: string;
  refBadge: string;
  values: Record<string, string | number | null | undefined>;
  customFields?: Record<string, unknown>;
  childTables?: DynamicPdfChildTable[];
  printConfig: PrintLayoutConfig;
  fileName: string;
}) {
  const { printConfig } = params;
  const format: 'a4' | 'a5' | [number, number] =
    printConfig.paperSize === 'A5'
      ? 'a5'
      : printConfig.paperSize === 'custom'
      ? [printConfig.customWidthMm || 210, printConfig.customHeightMm || 297]
      : 'a4';

  const doc = new jsPDF({
    orientation: printConfig.orientation || 'portrait',
    unit: 'mm',
    format,
  });

  renderDynamicModulePdfPage(doc, params);
  doc.save(params.fileName);
}

function buildLrPdfValues(data: LoadingPdfPayload): Record<string, string | number> {
  return {
    lrNumber: data.lrNumber,
    lrDate: data.lrDate,
    consignorName: data.consignorName,
    consigneeName: data.consigneeName,
    loadingStation: data.loadingStation,
    destinationStation: data.destinationStation,
    route: `${data.loadingStation} -> ${data.destinationStation}`,
    productName: data.productName,
    vehicleNumber: data.vehicleNumber,
    driverName: data.driverName,
    tankNumber: data.tankNumber || '-',
    vesselDetails: data.vesselDetails || '-',
    billOfEntry: data.billOfEntry || '-',
    freightOrderNumber: data.freightOrderNumber || '-',
    poNumber: data.poNumber || '-',
    grossWeight: `${Number(data.grossWeight || 0).toFixed(3)} MT`,
    tareWeight: `${Number(data.tareWeight || 0).toFixed(3)} MT`,
    netWeight: `${Number(data.netWeight || 0).toFixed(3)} MT`,
    totalFreight: `Rs. ${Number(data.totalFreight || 0).toFixed(2)}`,
    billingCustomerName: data.billingCustomerName,
    gatePassNumber: data.gatePassNumber || '-',
    remarks: data.remarks || '-',
    loadedNetWeight: `${Number(data.netWeight || 0).toFixed(3)} MT`,
    unloadingDate: data.unloadingDate || '-',
    unloadingNetWeight: data.unloadingNetWeight
      ? `${Number(data.unloadingNetWeight).toFixed(3)} MT`
      : 'Pending',
    shortageQty: `${Number(data.shortageQty || 0).toFixed(3)} MT`,
  };
}

export function downloadLoadingEntryPdf(data: LoadingPdfPayload, printConfig?: PrintLayoutConfig) {
  if (printConfig) {
    const safeLr = (data.lrNumber || data.entryCode).replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadDynamicModulePdf({
      companyName: data.companyName,
      companyAddress: data.companyAddress,
      companyGstin: data.companyGstin,
      companyPhone: data.companyPhone,
      refBadge: `${data.entryCode}  |  LR ${data.lrNumber}`,
      printConfig,
      customFields: data.customFields,
      fileName: `Loading_Entry_${safeLr}.pdf`,
      values: buildLrPdfValues(data),
    });
    return;
  }

  // Fallback legacy static PDF
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  doc.setFillColor(15, 23, 42);
  doc.rect(12, y, pageWidth - 24, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(data.companyName.toUpperCase(), 16, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    [data.companyAddress, data.companyGstin ? `GSTIN: ${data.companyGstin}` : '', data.companyPhone ? `Ph: ${data.companyPhone}` : '']
      .filter(Boolean)
      .join('  |  '),
    16,
    y + 14
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('LOADING ENTRY DETAILS', pageWidth - 16, y + 9, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${data.entryCode}  |  LR ${data.lrNumber}`, pageWidth - 16, y + 15, { align: 'right' });

  y += 28;
  doc.setTextColor(15, 23, 42);

  const drawSection = (title: string, rows: Array<[string, string, string, string]>) => {
    if (y > 255) {
      doc.addPage();
      y = 14;
    }
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(12, y, pageWidth - 24, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(title.toUpperCase(), 15, y + 4.8);
    y += 7;

    for (const [k1, v1, k2, v2] of rows) {
      const rowH = 10.5;
      if (y + rowH > 282) {
        doc.addPage();
        y = 14;
      }
      doc.setDrawColor(226, 232, 240);
      doc.rect(12, y, (pageWidth - 24) / 2, rowH);
      doc.rect(12 + (pageWidth - 24) / 2, y, (pageWidth - 24) / 2, rowH);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(k1, 15, y + 3.8);
      if (k2) doc.text(k2, 15 + (pageWidth - 24) / 2, y + 3.8);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(String(v1 || '-').slice(0, 44), 15, y + 8.3);
      if (k2) doc.text(String(v2 || '-').slice(0, 44), 15 + (pageWidth - 24) / 2, y + 8.3);

      y += rowH;
    }
    y += 4;
  };

  drawSection('Basic Info', [
    ['Loading Entry No.', data.entryCode, 'Loading Date', data.lrDate],
    ['LR Number', data.lrNumber, 'Vehicle Number', data.vehicleNumber],
    ['Driver Name', data.driverName, 'Route', `${data.loadingStation} -> ${data.destinationStation}`],
  ]);

  drawSection('Party Info', [
    ['Consignor (Sender)', data.consignorName, 'Consignee (Receiver)', data.consigneeName],
    ['Billing Customer', data.billingCustomerName, 'Unloading Status', data.unloadingStatus],
  ]);

  drawSection('Loading & Weight Details', [
    ['Material / Product', data.productName, 'Loading Rate', `Rs. ${Number(data.freightRate || 0).toFixed(2)} / MT`],
    ['Gross Weight', `${Number(data.grossWeight || 0).toFixed(3)} MT`, 'Tare Weight', `${Number(data.tareWeight || 0).toFixed(3)} MT`],
    ['Net / Loading Weight', `${Number(data.netWeight || 0).toFixed(3)} MT`, 'Total Amount', `Rs. ${Number(data.totalFreight || 0).toFixed(2)}`],
    [
      'Unloaded Net Weight',
      data.unloadingNetWeight ? `${Number(data.unloadingNetWeight).toFixed(3)} MT` : 'Pending',
      'Shortage Quantity',
      `${Number(data.shortageQty || 0).toFixed(3)} MT`,
    ],
  ]);

  drawSection('Additional Port / Dispatch Info', [
    ['Vessel No.', data.vesselDetails || '-', 'FO No.', data.freightOrderNumber || '-'],
    ['Tank No.', data.tankNumber || '-', 'BE No.', data.billOfEntry || '-'],
    ['PO / D.O. No.', data.poNumber || '-', 'Gate Pass / Jetty', data.gatePassNumber || '-'],
    ['Remarks', data.remarks || '-', 'Unloading Date', data.unloadingDate || '-'],
  ]);

  const safeLr = (data.lrNumber || data.entryCode).replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`Loading_Entry_${safeLr}.pdf`);
}

export function downloadBatchLrsPdf(
  items: LoadingPdfPayload[],
  printConfig?: PrintLayoutConfig,
  branding?: { logoUrl?: string; signatureUrl?: string }
) {
  if (!items.length) return;
  const format: 'a4' | 'a5' | [number, number] =
    printConfig?.paperSize === 'A5'
      ? 'a5'
      : printConfig?.paperSize === 'custom'
      ? [printConfig.customWidthMm || 210, printConfig.customHeightMm || 297]
      : 'a4';

  const doc = new jsPDF({
    orientation: printConfig?.orientation || 'portrait',
    unit: 'mm',
    format,
  });

  if (printConfig) {
    items.forEach((data, pageIdx) => {
      if (pageIdx > 0) doc.addPage();
      renderDynamicModulePdfPage(doc, {
        companyName: data.companyName,
        companyAddress: data.companyAddress,
        companyGstin: data.companyGstin,
        companyPhone: data.companyPhone,
        logoUrl: branding?.logoUrl,
        signatureUrl: branding?.signatureUrl,
        refBadge: `${data.entryCode}  |  LR ${data.lrNumber}  |  ${data.lrDate}`,
        values: buildLrPdfValues(data),
        customFields: data.customFields || {},
        printConfig,
      });
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    doc.save(`Batch_LRs_${items.length}_${dateTag}.pdf`);
    return;
  }

  const accentRgb = hexToRgb('#1e3a8a', [30, 58, 138]);
  const pageWidth = doc.internal.pageSize.getWidth();
  const ml = 10;
  const mr = 10;
  const mt = 10;
  const contentWidth = pageWidth - ml - mr;

  items.forEach((data, pageIdx) => {
    if (pageIdx > 0) doc.addPage();
    let y = mt;

    doc.setFillColor(...accentRgb);
    doc.rect(ml, y, contentWidth, 21, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(data.companyName.toUpperCase(), ml + 4, y + 8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(
      [
        data.companyAddress,
        data.companyGstin ? `GSTIN: ${data.companyGstin}` : '',
        data.companyPhone ? `Ph: ${data.companyPhone}` : '',
      ]
        .filter(Boolean)
        .join('  |  ')
        .slice(0, 95),
      ml + 4,
      y + 14.5
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('CONSIGNMENT NOTE / LR', pageWidth - mr - 4, y + 8.5, {
      align: 'right',
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`LR ${data.lrNumber}  |  ${data.lrDate}`, pageWidth - mr - 4, y + 14.5, {
      align: 'right',
    });

    y += 25;
    doc.setTextColor(15, 23, 42);

    const drawSection = (title: string, rows: Array<[string, string, string, string]>) => {
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.rect(ml, y, contentWidth, 6.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...accentRgb);
      doc.text(title.toUpperCase(), ml + 3, y + 4.4);
      y += 6.5;

      const half = contentWidth / 2;
      for (const [k1, v1, k2, v2] of rows) {
        const rowH = 10;
        doc.setDrawColor(226, 232, 240);
        doc.rect(ml, y, half, rowH);
        doc.rect(ml + half, y, half, rowH);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(100, 116, 139);
        doc.text(k1, ml + 3, y + 3.6);
        if (k2) doc.text(k2, ml + half + 3, y + 3.6);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(15, 23, 42);
        doc.text(String(v1 || '-').slice(0, 44), ml + 3, y + 8);
        if (k2) doc.text(String(v2 || '-').slice(0, 44), ml + half + 3, y + 8);
        y += rowH;
      }
      y += 3.5;
    };

    drawSection('Consignment & Vehicle Details', [
      ['LR Number', data.lrNumber, 'Loading Date', data.lrDate],
      ['Vehicle Number', data.vehicleNumber, 'Driver Name', data.driverName],
      ['Loading Station', data.loadingStation, 'Destination Station', data.destinationStation],
    ]);

    drawSection('Party Information', [
      ['Consignor (Sender)', data.consignorName, 'Consignee (Receiver)', data.consigneeName],
      ['Billing Customer', data.billingCustomerName, 'Unloading Status', data.unloadingStatus.toUpperCase()],
    ]);

    drawSection('Weight & Freight Details', [
      ['Product / Material', data.productName, 'Freight Rate', `Rs. ${Number(data.freightRate || 0).toFixed(2)} / MT`],
      ['Gross Weight', `${Number(data.grossWeight || 0).toFixed(3)} MT`, 'Tare Weight', `${Number(data.tareWeight || 0).toFixed(3)} MT`],
      ['Loaded Net Weight', `${Number(data.netWeight || 0).toFixed(3)} MT`, 'Total Freight', `Rs. ${Number(data.totalFreight || 0).toFixed(2)}`],
      [
        'Unloaded Weight',
        data.unloadingNetWeight ? `${Number(data.unloadingNetWeight).toFixed(3)} MT` : 'Pending',
        'Shortage Qty',
        `${Number(data.shortageQty || 0).toFixed(3)} MT`,
      ],
    ]);

    drawSection('Port & Dispatch References', [
      ['Vessel No.', data.vesselDetails || '-', 'FO No.', data.freightOrderNumber || '-'],
      ['Tank No.', data.tankNumber || '-', 'BE No.', data.billOfEntry || '-'],
      ['PO / D.O. No.', data.poNumber || '-', 'Remarks', data.remarks || '-'],
    ]);

    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Receiver's Signature (With Seal)", ml, y + 10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...accentRgb);
    doc.text(`For, ${data.companyName.toUpperCase()}`, pageWidth - mr, y + 2, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text('Authorised Signatory', pageWidth - mr, y + 10, { align: 'right' });
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`Batch_LRs_${items.length}_${dateTag}.pdf`);
}


