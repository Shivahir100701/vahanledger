import React, { useEffect, useState } from 'react';
import { Download, FileText, Printer, QrCode, X } from 'lucide-react';
import { formatINR } from '../../lib/api';
import { downloadBatchLrsPdf, LoadingPdfPayload } from '../../lib/loading-pdf';
import { encodeCode128B, generateQrDataUrl } from '../../lib/lr-barcode';
import { PrintLayoutConfig } from '../../shared/form-config-types';
import { LrRegisterRow } from '../../shared/lr-register-types';
import { DynamicPrintDocument } from '../DynamicPrintDocument';
import { PhysicalLrCompanyInfo } from '../PhysicalLrSheet';

interface LrBatchPrintAndQrModalProps {
  mode: 'batch_lr' | 'barcode_qr';
  selectedLrs: LrRegisterRow[];
  company?: PhysicalLrCompanyInfo | null;
  logoUrl?: string;
  signatureUrl?: string;
  printConfig: PrintLayoutConfig;
  templateName: string;
  onClose: () => void;
}

export function LrBatchPrintAndQrModal({
  mode,
  selectedLrs,
  company,
  logoUrl,
  signatureUrl,
  printConfig,
  templateName,
  onClose,
}: LrBatchPrintAndQrModalProps) {
  const [copyType, setCopyType] = useState<'consignor' | 'consignee' | 'driver' | 'transporter'>('consignor');
  const [qrMap, setQrMap] = useState<Record<number, string>>({});

  useEffect(() => {
    if (mode !== 'barcode_qr') return;
    let cancelled = false;
    (async () => {
      const entries: Record<number, string> = {};
      for (const lr of selectedLrs) {
        const qrText = [
          `LR:${lr.lrNumber}`,
          `DATE:${lr.lrDate}`,
          `VEH:${lr.vehicleNumber}`,
          `ROUTE:${lr.loadingStation}->${lr.destinationStation}`,
          `NET:${Number(lr.netWeight || 0).toFixed(3)}MT`,
          `PARTY:${lr.customerName}`,
        ].join('|');
        try {
          entries[lr.id] = await generateQrDataUrl(qrText, 112);
        } catch {
          entries[lr.id] = '';
        }
      }
      if (!cancelled) setQrMap(entries);
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, selectedLrs]);

  const handleDownloadBatchPdf = () => {
    const payloads: LoadingPdfPayload[] = selectedLrs.map((lr) => ({
      entryCode: `LDG-${String(lr.id).padStart(4, '0')}`,
      companyName: company?.name || 'Transport Company',
      companyAddress: [company?.address, company?.city, company?.state].filter(Boolean).join(', '),
      companyGstin: company?.gstin,
      companyPhone: company?.phone,
      lrNumber: lr.lrNumber,
      lrDate: lr.lrDate,
      vehicleNumber: lr.vehicleNumber,
      driverName: lr.driverName,
      consignorName: lr.consignorName || lr.customerName || '-',
      consigneeName: lr.consigneeName || lr.customerName || '-',
      billingCustomerName: lr.customerName,
      productName: lr.productName,
      loadingStation: lr.loadingStation,
      destinationStation: lr.destinationStation,
      grossWeight: lr.grossWeight,
      tareWeight: lr.tareWeight,
      netWeight: lr.netWeight,
      freightRate: lr.freightRate,
      totalFreight: lr.totalFreight,
      unloadingStatus: lr.unloadingStatus,
      unloadingDate: lr.unloadingDate,
      unloadingNetWeight: lr.unloadingNetWeight,
      shortageQty: lr.shortageQty,
      vesselDetails: lr.vesselDetails,
      freightOrderNumber: lr.freightOrderNumber,
      tankNumber: lr.tankNumber,
      billOfEntry: lr.billOfEntry,
      poNumber: lr.poNumber,
      gatePassNumber: lr.gatePassNumber,
      remarks: lr.remarks,
      customFields: lr.customFields || {},
    }));
    downloadBatchLrsPdf(payloads, printConfig, { logoUrl, signatureUrl });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/85 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0 print:block"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl max-w-5xl w-full my-auto shadow-2xl overflow-hidden text-xs print:border-0 print:rounded-none print:shadow-none print:max-w-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Controls Bar (hidden on print) */}
        <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print sticky top-0 z-10">
          <div className="flex items-center gap-2">
            {mode === 'batch_lr' ? (
              <FileText className="w-4 h-4 text-blue-400" />
            ) : (
              <QrCode className="w-4 h-4 text-emerald-400" />
            )}
            <span className="font-semibold text-sm">
              {mode === 'batch_lr'
                ? `Batch LR Print — ${selectedLrs.length} Selected LR${selectedLrs.length === 1 ? '' : 's'}`
                : `Barcode & QR Tracking Sheet — ${selectedLrs.length} LR${selectedLrs.length === 1 ? '' : 's'}`}
            </span>
            {mode === 'batch_lr' && (
              <span className="text-[11px] font-mono text-slate-400">({templateName})</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode === 'batch_lr' && (
              <>
                <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-lg">
                  {(['consignor', 'consignee', 'driver', 'transporter'] as const).map((ct) => (
                    <button
                      key={ct}
                      type="button"
                      onClick={() => setCopyType(ct)}
                      className={`px-2 py-1 text-[11px] rounded capitalize cursor-pointer ${
                        copyType === ct ? 'bg-blue-600 text-white font-semibold' : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {ct}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleDownloadBatchPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-semibold rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Batch PDF ({selectedLrs.length})</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print {mode === 'batch_lr' ? 'All Pages' : 'Sheet'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Body */}
        {mode === 'batch_lr' ? (
          <div className="p-4 sm:p-6 bg-slate-100 dark:bg-slate-950 print:bg-white print:p-0 space-y-6 print:space-y-0">
            {selectedLrs.map((lr, idx) => (
              <div
                key={lr.id}
                className={idx < selectedLrs.length - 1 ? 'print:break-after-page' : ''}
                style={{ pageBreakAfter: idx < selectedLrs.length - 1 ? 'always' : 'auto' }}
              >
                <DynamicPrintDocument
                  printConfig={printConfig}
                  company={company}
                  logoUrl={logoUrl}
                  signatureUrl={signatureUrl}
                  copyTypeLabel={copyType}
                  customFields={lr.customFields || {}}
                  values={{
                    lrNumber: lr.lrNumber,
                    lrDate: lr.lrDate,
                    consignorName: lr.consignorName || lr.customerName || '-',
                    consigneeName: lr.consigneeName || lr.customerName || '-',
                    loadingStation: lr.loadingStation,
                    destinationStation: lr.destinationStation,
                    productName: lr.productName,
                    vehicleNumber: lr.vehicleNumber,
                    driverName: lr.driverName,
                    tankNumber: lr.tankNumber || '-',
                    vesselDetails: lr.vesselDetails || '-',
                    billOfEntry: lr.billOfEntry || '-',
                    freightOrderNumber: lr.freightOrderNumber || '-',
                    poNumber: lr.poNumber || '-',
                    grossWeight: Number(lr.grossWeight || 0).toFixed(3),
                    tareWeight: Number(lr.tareWeight || 0).toFixed(3),
                    netWeight: Number(lr.netWeight || 0).toFixed(3),
                    totalFreight: formatINR(lr.totalFreight),
                    billingCustomerName: lr.customerName,
                    gatePassNumber: lr.gatePassNumber || '-',
                    remarks: lr.remarks || '-',
                  }}
                  physicalLrProps={{
                    company,
                    logoUrl,
                    signatureUrl,
                    copyTypeLabel: copyType,
                    consignorDisplayName: lr.consignorName || lr.customerName || '-',
                    consigneeDisplayName: lr.consigneeName || lr.customerName || '-',
                    vehicleDisplayName: lr.vehicleNumber,
                    data: {
                      lrNumber: lr.lrNumber,
                      lrDate: lr.lrDate,
                      consignorId: lr.consignorId ? String(lr.consignorId) : '',
                      consigneeId: lr.consigneeId ? String(lr.consigneeId) : '',
                      loadingStation: lr.loadingStation,
                      destinationStation: lr.destinationStation,
                      productName: lr.productName,
                      tankNumber: lr.tankNumber || '',
                      vesselDetails: lr.vesselDetails || '',
                      billOfEntry: lr.billOfEntry || '',
                      freightOrderNumber: lr.freightOrderNumber || '',
                      poNumber: lr.poNumber || '',
                      vehicleId: String(lr.vehicleId),
                      driverDisplayText: lr.driverName,
                      grossWeight: lr.grossWeight || '',
                      tareWeight: lr.tareWeight || '',
                      netWeight: lr.netWeight || '',
                      effectiveNetWeight: Number(lr.netWeight || 0),
                      totalFreight: Number(lr.totalFreight || 0),
                      unloadingStatus: lr.unloadingStatus,
                      unloadingNetWeight: lr.unloadingNetWeight,
                    },
                  }}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="p-6 bg-white space-y-4">
            {/* Sheet Header */}
            <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
              <div className="flex items-center gap-3">
                {logoUrl && (
                  <img
                    src={logoUrl}
                    alt={company?.name || 'Company Logo'}
                    referrerPolicy="no-referrer"
                    className="h-10 w-auto max-w-[90px] object-contain"
                  />
                )}
                <div>
                  <h2 className="font-display text-lg font-extrabold text-slate-900 uppercase">
                    {company?.name || 'VahanLedger Transport'}
                  </h2>
                  <div className="text-xs text-slate-600 mt-0.5">
                    LR Barcode &amp; QR Physical File / POD Tracking Checklist
                    {company?.gstin ? ` · GSTIN: ${company.gstin}` : ''}
                  </div>
                </div>
              </div>
              <div className="text-right font-mono text-[11px] text-slate-600">
                <div>Generated: {new Date().toISOString().slice(0, 10)}</div>
                <div>Total LRs: {selectedLrs.length}</div>
              </div>
            </div>

            {/* Grid of Scannable Barcode + QR Labels */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 print:grid-cols-2">
              {selectedLrs.map((lr) => {
                const barcode = encodeCode128B(lr.lrNumber);
                const qrSrc = qrMap[lr.id];
                const partyPair = [
                  lr.consignorName ? `Cnor: ${lr.consignorName}` : '',
                  lr.consigneeName ? `Cnee: ${lr.consigneeName}` : '',
                ]
                  .filter(Boolean)
                  .join(' → ');
                return (
                  <div
                    key={lr.id}
                    className="border border-slate-300 rounded-lg p-3 flex items-center justify-between gap-3 break-inside-avoid"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-extrabold text-sm text-slate-950">
                          {lr.lrNumber}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600">
                          {lr.lrDate}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-800 font-semibold truncate">
                        {lr.vehicleNumber} · {lr.loadingStation} → {lr.destinationStation}
                      </div>
                      <div className="text-[10px] text-slate-700 truncate">
                        {partyPair || lr.customerName}
                      </div>
                      <div className="text-[10px] text-slate-600 truncate">
                        {lr.customerName} · {lr.productName} ·{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {Number(lr.netWeight || 0).toFixed(3)} MT
                        </span>
                      </div>
                      {/* Code 128B SVG Barcode */}
                      <div className="pt-1">
                        <svg
                          viewBox={`0 0 ${barcode.width} 38`}
                          className="w-full max-w-[220px] h-9"
                          role="img"
                          aria-label={`Code 128 barcode for ${lr.lrNumber}`}
                        >
                          <rect x={0} y={0} width={barcode.width} height={38} fill="#ffffff" />
                          {barcode.bars.map((b, i) => (
                            <rect
                              key={i}
                              x={b.x}
                              y={2}
                              width={b.w}
                              height={34}
                              fill="#0f172a"
                            />
                          ))}
                        </svg>
                        <div className="text-[9px] font-mono tracking-widest text-slate-500">
                          *{lr.lrNumber}* · POD: {lr.podStatus === 'returned' ? 'RETURNED' : 'PENDING'}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-center">
                      {qrSrc ? (
                        <img
                          src={qrSrc}
                          alt={`QR code for ${lr.lrNumber}`}
                          className="w-20 h-20 border border-slate-200 rounded p-0.5 bg-white"
                        />
                      ) : (
                        <div className="w-20 h-20 border border-slate-200 rounded bg-slate-50 flex items-center justify-center text-[10px] text-slate-400">
                          QR
                        </div>
                      )}
                      <span className="text-[9px] font-mono text-slate-500 mt-0.5">SCAN POD</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
