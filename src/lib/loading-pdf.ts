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

export function downloadDynamicModulePdf(params: {
  companyName: string;
  companyAddress?: string;
  companyGstin?: string | null;
  companyPhone?: string | null;
  refBadge: string;
  values: Record<string, string | number | null | undefined>;
  customFields?: Record<string, unknown>;
  printConfig: PrintLayoutConfig;
  fileName: string;
}) {
  const { printConfig, values, customFields = {} } = params;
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
  doc.setTextColor(255, 255, 255);
  doc.setFont(pdfFont, 'bold');
  doc.setFontSize(Math.min(16, baseFontPt + 4));
  doc.text(params.companyName.toUpperCase(), ml + 4, y + 7.5);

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
      .slice(0, 95),
    ml + 4,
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
      const useSingleFull = f1.colSpan >= 8 || idx + 1 >= secFields.length || secFields[idx + 1].colSpan >= 8;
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
        doc.setFont(pdfFont, f1.bold ? 'bold' : 'normal');
        doc.setFontSize(Math.max(8, baseFontPt - 1));
        doc.setTextColor(15, 23, 42);
        doc.text(String(raw1 ?? '-').slice(0, 90), ml + 3, y + 8);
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
        const raw2 = f2.isCustom ? customFields[f2.key] : values[f2.key] ?? customFields[f2.key];

        doc.setFont(pdfFont, f1.bold ? 'bold' : 'normal');
        doc.setFontSize(Math.max(8, baseFontPt - 1));
        doc.setTextColor(15, 23, 42);
        doc.text(String(raw1 ?? '-').slice(0, 44), ml + 3, y + 8);

        doc.setFont(pdfFont, f2.bold ? 'bold' : 'normal');
        doc.text(String(raw2 ?? '-').slice(0, 44), ml + half + 3, y + 8);
        idx += 2;
      }
      y += rowH;
    }
    y += 3.5;
  }

  // Footer note & signature block
  if (y + 18 > pageHeight - mb) {
    doc.addPage();
    y = mt;
  }
  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  if (printConfig.footerNote) {
    doc.text(doc.splitTextToSize(printConfig.footerNote, contentWidth * 0.58), ml, y + 4);
  }
  if (printConfig.showReceiverSign) {
    doc.text("Receiver's Sign. (With Seal)", ml + contentWidth * 0.65, y + 12);
  }
  if (printConfig.showSignature) {
    doc.setFont(pdfFont, 'bold');
    doc.setTextColor(...accentRgb);
    doc.text(`For, ${params.companyName.toUpperCase()}`, pageWidth - mr, y + 4, { align: 'right' });
    doc.setFont(pdfFont, 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text('Authorised Signatory', pageWidth - mr, y + 12, { align: 'right' });
  }

  doc.save(params.fileName);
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
      values: {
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
      },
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
