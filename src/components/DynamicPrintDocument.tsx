import React from 'react';
import { formatCustomFieldCellValue } from '../lib/api';
import { PrintLayoutConfig } from '../shared/form-config-types';
import { PhysicalLrCompanyInfo, PhysicalLrSheet, PhysicalLrSheetProps } from './PhysicalLrSheet';

const PRINT_SPAN_CLASS: Record<number, string> = {
  3: 'col-span-12 sm:col-span-3',
  4: 'col-span-12 sm:col-span-4',
  6: 'col-span-12 sm:col-span-6',
  8: 'col-span-12 sm:col-span-8',
  12: 'col-span-12',
};

const ALIGN_CLASS: Record<string, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

export interface DynamicPrintChildColumn {
  colKey: string;
  label: string;
  colType: string;
  align?: 'left' | 'center' | 'right';
  sumInFooter?: boolean;
}

export interface DynamicPrintChildTable {
  title: string;
  columns: DynamicPrintChildColumn[];
  rows: Array<{ data: Record<string, unknown> }>;
}

export interface DynamicPrintDocumentProps {
  printConfig: PrintLayoutConfig;
  company?: PhysicalLrCompanyInfo | null;
  logoUrl?: string;
  signatureUrl?: string;
  values: Record<string, string | number | null | undefined>;
  customFields?: Record<string, unknown>;
  childTables?: DynamicPrintChildTable[];
  copyTypeLabel?: string;
  physicalLrProps?: Omit<PhysicalLrSheetProps, 'mode' | 'printConfig'>;
}

function formatChildCellPrint(val: unknown, colType: string): string {
  if (val === null || val === undefined || val === '') return '-';
  if (colType === 'currency') {
    const n = Number(val);
    return Number.isFinite(n)
      ? `₹ ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : String(val);
  }
  if (colType === 'decimal') {
    const n = Number(val);
    return Number.isFinite(n)
      ? n.toLocaleString('en-IN', { maximumFractionDigits: 3 })
      : String(val);
  }
  if (colType === 'number') {
    const n = Number(val);
    return Number.isFinite(n)
      ? n.toLocaleString('en-IN', { maximumFractionDigits: 0 })
      : String(val);
  }
  return String(val);
}

export function DynamicPrintDocument({
  printConfig,
  company,
  logoUrl,
  signatureUrl,
  values,
  customFields = {},
  childTables = [],
  copyTypeLabel,
  physicalLrProps,
}: DynamicPrintDocumentProps) {
  const companyName = (company?.name || 'Transport Company').toUpperCase();
  const jurisdictionCity = (company?.city || 'GANDHIDHAM').toUpperCase();
  const addressLine = [company?.address, company?.city, company?.state, company?.pincode]
    .filter(Boolean)
    .join(', ');

  const widthMm =
    printConfig.paperSize === 'A5'
      ? printConfig.orientation === 'landscape'
        ? 210
        : 148
      : printConfig.paperSize === 'custom'
      ? printConfig.orientation === 'landscape'
        ? Math.max(printConfig.customWidthMm, printConfig.customHeightMm)
        : printConfig.customWidthMm
      : printConfig.orientation === 'landscape'
      ? 297
      : 210;

  const pageCssSize =
    printConfig.paperSize === 'custom'
      ? `${printConfig.customWidthMm}mm ${printConfig.customHeightMm}mm`
      : `${printConfig.paperSize} ${printConfig.orientation}`;

  const printPageRule = `@media print { @page { size: ${pageCssSize}; margin: ${printConfig.marginsMm.top}mm ${printConfig.marginsMm.right}mm ${printConfig.marginsMm.bottom}mm ${printConfig.marginsMm.left}mm; } }`;

  // Physical LR Variant delegates cleanly to PhysicalLrSheet while applying printConfig
  if (printConfig.variant === 'physical_lr' && physicalLrProps) {
    return (
      <div className="mx-auto bg-white" style={{ maxWidth: `${widthMm}mm` }}>
        <style>{printPageRule}</style>
        <PhysicalLrSheet
          {...physicalLrProps}
          mode="print"
          printConfig={printConfig}
          customFields={customFields}
        />
      </div>
    );
  }

  const fontClass =
    printConfig.fontFamily === 'serif'
      ? 'font-serif'
      : printConfig.fontFamily === 'mono'
      ? 'font-mono'
      : 'font-sans';

  const borderStyle =
    printConfig.borderStyle === 'none' ? 'none' : printConfig.borderStyle;

  const boxBorderStyle: React.CSSProperties =
    borderStyle === 'none'
      ? { border: 'none' }
      : {
          borderStyle,
          borderWidth: `${printConfig.borderWidthPx}px`,
          borderColor: printConfig.borderColor,
        };

  const visibleSections = [...printConfig.sections]
    .filter((s) => s.visible)
    .sort((a, b) => a.order - b.order);

  const isLegacyCompact = printConfig.variant === 'legacy_compact';

  const getVal = (key: string, isCustom?: boolean): string => {
    const labelFallback = isCustom ? customFields[`${key}__label`] : undefined;
    const raw = isCustom ? customFields[key] : values[key] ?? customFields[key];
    return formatCustomFieldCellValue(raw, undefined, labelFallback);
  };

  return (
    <div
      className={`mx-auto bg-white text-slate-900 ${fontClass} rounded-sm`}
      style={{
        maxWidth: `${widthMm}mm`,
        padding: `${printConfig.paddingPx}px`,
        fontSize: `${printConfig.fontSizePt}pt`,
        ...boxBorderStyle,
      }}
    >
      <style>{printPageRule}</style>

      {/* Header */}
      <div
        className="pb-2.5 mb-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
        style={{
          borderBottomStyle: borderStyle === 'none' ? 'solid' : borderStyle,
          borderBottomWidth: '2px',
          borderBottomColor: printConfig.accentColor,
        }}
      >
        <div className="flex items-center gap-3">
          {printConfig.showLogo &&
            (logoUrl ? (
              <img
                src={logoUrl}
                alt={companyName}
                referrerPolicy="no-referrer"
                className="h-12 w-auto max-w-[110px] object-contain"
              />
            ) : (
              <div
                className="px-2.5 py-1.5 border-2 rounded font-display font-black text-base"
                style={{ borderColor: printConfig.accentColor, color: printConfig.accentColor }}
              >
                {companyName.slice(0, 3)}
              </div>
            ))}
          <div>
            {printConfig.showJurisdictionHeader && (
              <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
                SUBJECT TO {jurisdictionCity} JURISDICTION
              </div>
            )}
            <h2
              className="font-display text-base sm:text-lg font-extrabold tracking-tight uppercase"
              style={{ color: printConfig.accentColor }}
            >
              {companyName}
            </h2>
            {addressLine && <div className="text-[10px] text-slate-600">{addressLine}</div>}
            <div className="text-[10px] text-slate-600 font-mono">
              {company?.gstin ? `GSTIN: ${company.gstin}` : ''}
              {company?.phone ? ` · Ph: ${company.phone}` : ''}
            </div>
          </div>
        </div>

        <div className="text-left sm:text-right shrink-0">
          {copyTypeLabel && (
            <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-0.5">
              {copyTypeLabel} Copy
            </div>
          )}
          <div
            className="inline-block px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-white rounded-xs"
            style={{ backgroundColor: printConfig.accentColor }}
          >
            {printConfig.documentTitle || 'DOCUMENT'}
          </div>
          {printConfig.headerSubtitle && (
            <div className="text-[10px] font-semibold text-slate-500 mt-0.5 uppercase">
              {printConfig.headerSubtitle}
            </div>
          )}
        </div>
      </div>

      {/* Sections & Fields */}
      <div className={isLegacyCompact ? 'space-y-2' : 'space-y-3'}>
        {visibleSections.map((section) => {
          const secFields = [...printConfig.fields]
            .filter((f) => f.visible && f.sectionId === section.id)
            .sort((a, b) => a.order - b.order);

          if (secFields.length === 0) return null;

          return (
            <div
              key={section.id}
              className="overflow-hidden"
              style={
                borderStyle === 'none'
                  ? undefined
                  : {
                      borderStyle,
                      borderWidth: `${printConfig.borderWidthPx}px`,
                      borderColor: printConfig.borderColor,
                    }
              }
            >
              <div
                className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider"
                style={{
                  backgroundColor: isLegacyCompact ? '#f8fafc' : printConfig.accentColor,
                  color: isLegacyCompact ? '#0f172a' : '#ffffff',
                  borderBottom: isLegacyCompact ? `1px solid ${printConfig.borderColor}` : 'none',
                }}
              >
                {section.title}
              </div>

              <div className="grid grid-cols-12">
                {secFields.map((field) => {
                  const spanCls = PRINT_SPAN_CLASS[field.colSpan] || 'col-span-12 sm:col-span-6';
                  const alignCls = ALIGN_CLASS[field.align] || 'text-left';
                  return (
                    <div
                      key={field.key}
                      className={`${spanCls} px-2.5 ${isLegacyCompact ? 'py-1' : 'py-1.5'} ${alignCls}`}
                      style={{
                        borderRight:
                          borderStyle === 'none' ? 'none' : `1px ${borderStyle} #cbd5e1`,
                        borderBottom:
                          borderStyle === 'none' ? 'none' : `1px ${borderStyle} #cbd5e1`,
                      }}
                    >
                      <div className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">
                        {field.label}
                      </div>
                      <div
                        className={`mt-0.5 text-xs ${
                          field.bold ? 'font-bold text-slate-950' : 'font-medium text-slate-800'
                        } tabular-nums break-words`}
                      >
                        {getVal(field.key, field.isCustom)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        {childTables
          .filter((ct) => ct.columns.length > 0)
          .map((ct, ctIdx) => {
            const hasSumCols = ct.columns.some((c) => c.sumInFooter);
            return (
              <div
                key={`${ct.title}_${ctIdx}`}
                className="overflow-hidden"
                style={
                  borderStyle === 'none'
                    ? undefined
                    : {
                        borderStyle,
                        borderWidth: `${printConfig.borderWidthPx}px`,
                        borderColor: printConfig.borderColor,
                      }
                }
              >
                <div
                  className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider"
                  style={{
                    backgroundColor: isLegacyCompact ? '#f8fafc' : printConfig.accentColor,
                    color: isLegacyCompact ? '#0f172a' : '#ffffff',
                    borderBottom: `1px solid ${printConfig.borderColor}`,
                  }}
                >
                  {ct.title}
                </div>
                <table className="w-full border-collapse text-[10px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-300">
                      <th className="px-2 py-1 text-left font-bold text-slate-600 w-8">#</th>
                      {ct.columns.map((c) => (
                        <th
                          key={c.colKey}
                          className={`px-2 py-1 font-bold text-slate-700 ${
                            ALIGN_CLASS[c.align || 'left'] || 'text-left'
                          }`}
                        >
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ct.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={ct.columns.length + 1}
                          className="px-2 py-2 text-center text-slate-400"
                        >
                          No line items recorded
                        </td>
                      </tr>
                    ) : (
                      ct.rows.map((r, rIdx) => (
                        <tr key={rIdx} className="border-b border-slate-200">
                          <td className="px-2 py-1 text-slate-500 font-mono tabular-nums">
                            {rIdx + 1}
                          </td>
                          {ct.columns.map((c) => (
                            <td
                              key={c.colKey}
                              className={`px-2 py-1 text-slate-900 tabular-nums ${
                                ALIGN_CLASS[c.align || 'left'] || 'text-left'
                              }`}
                            >
                              {formatChildCellPrint(r.data?.[c.colKey], c.colType)}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                  {hasSumCols && ct.rows.length > 0 && (
                    <tfoot>
                      <tr className="bg-slate-100 border-t border-slate-400 font-bold text-slate-900">
                        <td className="px-2 py-1 text-left uppercase text-[9px]">Total</td>
                        {ct.columns.map((c) => {
                          if (!c.sumInFooter) {
                            return <td key={c.colKey} className="px-2 py-1" />;
                          }
                          const total = ct.rows.reduce((sum, r) => {
                            const n = Number(r.data?.[c.colKey] ?? 0);
                            return Number.isFinite(n) ? sum + n : sum;
                          }, 0);
                          return (
                            <td
                              key={c.colKey}
                              className={`px-2 py-1 font-mono tabular-nums ${
                                ALIGN_CLASS[c.align || 'right'] || 'text-right'
                              }`}
                            >
                              {formatChildCellPrint(total, c.colType)}
                            </td>
                          );
                        })}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            );
          })}
      </div>

      {/* Footer Note & Signatures */}
      <div
        className="mt-3 pt-2.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
        style={{
          borderTop: borderStyle === 'none' ? 'none' : `1px ${borderStyle} ${printConfig.borderColor}`,
        }}
      >
        <div className="sm:col-span-6 text-[9px] text-slate-600 leading-snug">
          {printConfig.footerNote && (
            <>
              <span className="font-bold text-slate-800 uppercase">Declaration / Note: </span>
              <span>{printConfig.footerNote}</span>
            </>
          )}
        </div>

        <div className="sm:col-span-3 text-center">
          {printConfig.showReceiverSign && (
            <div className="border-t border-slate-400 pt-1 mt-8 text-[10px] font-semibold text-slate-700">
              Receiver&apos;s Signature (With Seal)
            </div>
          )}
        </div>

        <div className="sm:col-span-3 text-right">
          {printConfig.showSignature && (
            <div>
              <div className="text-[10px] font-bold text-slate-800">For, {companyName}</div>
              {signatureUrl ? (
                <img
                  src={signatureUrl}
                  alt="Authorised Signature"
                  referrerPolicy="no-referrer"
                  className="h-8 ml-auto my-1 object-contain"
                />
              ) : (
                <div className="h-6" />
              )}
              <div className="border-t border-slate-400 pt-1 text-[10px] font-semibold text-slate-700">
                Authorised Signatory
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
