import React, { useEffect, useMemo } from 'react';
import { formatCustomFieldCellValue } from '../lib/api';
import {
  EntryLayoutConfig,
  isVisualHelperFieldType,
  PrintLayoutConfig,
} from '../shared/form-config-types';
import { resolveFieldDefaultValue } from '../shared/builtin-autofill';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { SearchableSelect, SelectOption } from './SearchableSelect';

export interface PhysicalLrSheetData {
  lrNumber: string;
  lrDate: string;
  consignorId: string;
  consigneeId: string;
  loadingStation: string;
  destinationStation: string;
  productName: string;
  tankNumber: string;
  vesselDetails: string;
  billOfEntry: string;
  freightOrderNumber: string;
  poNumber: string;
  vehicleId: string;
  driverDisplayText: string;
  driverAssignedNote?: string;
  driverWarningNote?: string;
  hasDriverMatch?: boolean;
  grossWeight: string;
  tareWeight: string;
  netWeight: string;
  effectiveNetWeight: number;
  totalFreight: number;
  unloadingStatus?: string;
  unloadingNetWeight?: string | null;
}

export interface PhysicalLrCompanyInfo {
  name: string;
  legalName?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  pan?: string | null;
}

export interface PhysicalLrSheetProps {
  mode: 'edit' | 'print';
  data: PhysicalLrSheetData;
  company?: PhysicalLrCompanyInfo | null;
  logoUrl?: string;
  signatureUrl?: string;
  copyTypeLabel?: string;
  consignorDisplayName?: string;
  consigneeDisplayName?: string;
  vehicleDisplayName?: string;
  consignorOptions?: SelectOption[];
  consigneeOptions?: SelectOption[];
  stationOptions?: SelectOption[];
  productOptions?: SelectOption[];
  vehicleOptions?: SelectOption[];
  onChange?: (patch: Partial<PhysicalLrSheetData>) => void;
  onConsignorChange?: (consignorId: string) => void;
  onVehicleChange?: (vehicleId: string) => void;
  entryConfig?: EntryLayoutConfig;
  printConfig?: PrintLayoutConfig;
  customFields?: Record<string, unknown>;
  onCustomFieldChange?: (key: string, value: unknown) => void;
  onBatchValuesChange?: (patch: {
    standardPatch?: Record<string, string>;
    customPatch?: Record<string, unknown>;
  }) => void;
  onValidationStateChange?: (state: { warnings: string[]; blockErrors: string[] }) => void;
  canQuickAdd?: boolean;
  onQuickAddConsignor?: (searchText?: string) => void;
  onQuickAddConsignee?: (searchText?: string) => void;
  onQuickAddStation?: (targetField: 'loadingStation' | 'destinationStation', searchText?: string) => void;
  onQuickAddProduct?: (searchText?: string) => void;
  onQuickAddVehicle?: (searchText?: string) => void;
}

function formatPhysicalDate(isoDate: string): string {
  if (!isoDate) return '-';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0].slice(-2)}`;
}

function formatWeight3(val: string | number | null | undefined): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num) || num === 0) return '-';
  return num.toFixed(3);
}

const LABEL_CELL_CLS =
  'col-span-4 px-2.5 py-2 bg-[#f4f7fb] border-r border-slate-200/90 h-full flex items-center text-[10.5px] font-medium uppercase tracking-wider text-slate-500 leading-tight';

const DATA_CELL_CLS = 'col-span-8 px-2 py-1.5 bg-white';

const EDIT_TEXT_INPUT_CLS =
  'w-full px-2.5 py-1 text-[13px] font-semibold text-slate-950 placeholder:text-slate-300 placeholder:font-normal rounded-[5px] border border-slate-200/90 hover:border-slate-300 bg-white transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15';

const EDIT_MONO_INPUT_CLS =
  'w-full px-2.5 py-1 text-[13px] font-mono font-semibold text-slate-950 placeholder:text-slate-300 placeholder:font-normal rounded-[5px] border border-slate-200/90 hover:border-slate-300 bg-white transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15';

const EDIT_WEIGHT_INPUT_CLS =
  'w-full px-2.5 py-1 text-[13px] font-mono font-semibold tabular-nums text-right text-slate-950 placeholder:text-slate-300 placeholder:font-normal rounded-[5px] border border-slate-200/90 hover:border-slate-300 bg-white transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15';

const PRINT_VALUE_CLS =
  'text-[13px] font-semibold text-slate-950 tracking-[-0.005em] block leading-snug';

const PRINT_MONO_VALUE_CLS =
  'text-[13px] font-mono font-semibold text-slate-950 block leading-snug';

export function PhysicalLrSheet({
  mode,
  data,
  company,
  logoUrl,
  signatureUrl,
  copyTypeLabel,
  consignorDisplayName,
  consigneeDisplayName,
  vehicleDisplayName,
  consignorOptions = [],
  consigneeOptions = [],
  stationOptions = [],
  productOptions = [],
  vehicleOptions = [],
  onChange,
  onConsignorChange,
  onVehicleChange,
  entryConfig,
  printConfig,
  customFields = {},
  onCustomFieldChange,
  onBatchValuesChange,
  onValidationStateChange,
  canQuickAdd = false,
  onQuickAddConsignor,
  onQuickAddConsignee,
  onQuickAddStation,
  onQuickAddProduct,
  onQuickAddVehicle,
}: PhysicalLrSheetProps) {
  const isEdit = mode === 'edit';
  const companyName = (company?.name || 'Transport Company').toUpperCase();
  const jurisdictionCity = (company?.city || 'GANDHIDHAM').toUpperCase();
  const addressLine = [company?.address, company?.city, company?.state, company?.pincode]
    .filter(Boolean)
    .join(', ');

  const entryFieldMap = new Map(entryConfig?.fields.map((f) => [f.key, f]));
  const printFieldMap = new Map(printConfig?.fields.map((f) => [f.key, f]));

  const isVisible = (entryKey: string, printKey = entryKey): boolean => {
    if (isEdit) {
      return entryFieldMap.get(entryKey)?.visible ?? true;
    }
    return printFieldMap.get(printKey)?.visible ?? true;
  };

  const getLabel = (entryKey: string, fallback: string, printKey = entryKey): string => {
    if (isEdit) {
      return entryFieldMap.get(entryKey)?.label || fallback;
    }
    return printFieldMap.get(printKey)?.label || fallback;
  };

  const isReq = (entryKey: string, fallback: boolean): boolean => {
    return entryFieldMap.get(entryKey)?.required ?? fallback;
  };

  const frameColor = !isEdit && printConfig?.borderColor ? printConfig.borderColor : '#1e3a6e';
  const accentColor = !isEdit && printConfig?.accentColor ? printConfig.accentColor : '#162d66';
  const showLogo = isEdit ? true : printConfig?.showLogo ?? true;
  const showJurisdiction = isEdit ? true : printConfig?.showJurisdictionHeader ?? true;
  const showReceiverSign = isEdit ? true : printConfig?.showReceiverSign ?? true;
  const showSignature = isEdit ? true : printConfig?.showSignature ?? true;
  const headerSubtitle =
    !isEdit && printConfig?.headerSubtitle
      ? printConfig.headerSubtitle
      : 'FLEET OWNERS & TRANSPORT CONTRACTOR';
  const footerNoteText =
    !isEdit && printConfig?.footerNote
      ? printConfig.footerNote
      : 'Material despatched through this tanker Please check Quality and Quantity before starting the unloading form our tanker if you have any complaint please inform us before unloading. Otherwise we will not be responsible for any complaint, Give correct receipt on Lorry receipt with Signature, Stamp, Date and Time of reporting & unloading.';

  const fontClass =
    !isEdit && printConfig?.fontFamily === 'serif'
      ? 'font-serif'
      : !isEdit && printConfig?.fontFamily === 'mono'
      ? 'font-mono'
      : 'font-sans';

  const customEntryFields = useMemo(
    () =>
      (entryConfig?.fields || []).filter(
        (f) => (f.isCustom || f.key.startsWith('cf_')) && f.visible
      ),
    [entryConfig?.fields]
  );
  const customPrintFields = useMemo(
    () =>
      (printConfig?.fields || []).filter(
        (f) =>
          (f.isCustom || f.key.startsWith('cf_')) &&
          f.visible &&
          !isVisualHelperFieldType(f.fieldType)
      ),
    [printConfig?.fields]
  );

  const customEntrySubConfig = useMemo<EntryLayoutConfig | null>(() => {
    if (!entryConfig || customEntryFields.length === 0) return null;
    return {
      ...entryConfig,
      formStyleVariant: 'standard',
      sections: [
        {
          id: 'custom_fields',
          title: 'Additional Custom Fields',
          order: 1,
          columns: 2,
          spacing: 'compact',
          visible: true,
        },
      ],
      fields: customEntryFields.map((cf) => ({
        ...cf,
        sectionId: 'custom_fields',
      })),
    };
  }, [entryConfig, customEntryFields]);

  useEffect(() => {
    if (!isEdit || !onCustomFieldChange) return;
    for (const cf of customEntryFields) {
      if (isVisualHelperFieldType(cf.fieldType) || cf.fieldType === 'formula' || cf.fieldType === 'autonumber') {
        continue;
      }
      if (customFields[cf.key] !== undefined) continue;
      const resolved = resolveFieldDefaultValue(cf.defaultValue, cf.fieldType);
      if (resolved !== undefined) {
        onCustomFieldChange(cf.key, resolved);
      }
    }
  }, [isEdit, customEntryFields, customFields, onCustomFieldChange]);

  return (
    <div
      className={`bg-white text-slate-950 ${fontClass} select-none sm:select-text p-3 sm:p-4 border-[1.5px] rounded-lg shadow-[0_6px_28px_-6px_rgba(15,23,42,0.10)] print:shadow-none print:border print:p-2.5 print:rounded-none`}
      style={{
        borderColor: frameColor,
        borderTopWidth: '3px',
        ...(!isEdit && printConfig
          ? {
              fontSize: `${printConfig.fontSizePt || 10}pt`,
              padding: `${printConfig.paddingPx || 14}px`,
            }
          : {}),
      }}
    >
      {/* Top Executive Letterhead Band */}
      <div
        className="bg-gradient-to-b from-[#f3f6fc] via-[#f8fafe] to-white border-b-[1.5px] -mx-3 sm:-mx-4 -mt-3 sm:-mt-4 px-3.5 sm:px-5 pt-3 pb-3 mb-2.5 rounded-t-[6px] print:rounded-none print:-mx-2.5 print:-mt-2.5 print:px-3"
        style={{ borderBottomColor: frameColor }}
      >
        <div className="text-center mb-2">
          {showJurisdiction && (
            <div className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-slate-500 underline decoration-slate-300 underline-offset-4">
              SUBJECT TO {jurisdictionCity} JURISDICTION
            </div>
          )}
          <h2
            className="font-display text-lg sm:text-[24px] font-extrabold italic tracking-tight uppercase mt-1 leading-tight"
            style={{ color: accentColor }}
          >
            {companyName}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          {/* Left: Company Logo / Framed Monogram Emblem */}
          <div className="md:col-span-3 flex items-center justify-center md:justify-start">
            {showLogo &&
              (logoUrl ? (
                <img
                  src={logoUrl}
                  alt={`${companyName} Logo`}
                  referrerPolicy="no-referrer"
                  className="h-14 w-auto max-w-[140px] object-contain"
                />
              ) : (
                <div
                  className="inline-flex items-center p-[2px] border-[1.5px] rounded-md bg-white shadow-xs print:shadow-none"
                  style={{ borderColor: accentColor }}
                >
                  <div
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] text-white font-display font-black italic text-lg tracking-wider"
                    style={{ backgroundColor: accentColor }}
                  >
                    <span>{companyName.slice(0, 3)}</span>
                    <span className="text-sky-300 font-normal not-italic text-base">&rsaquo;&rsaquo;</span>
                  </div>
                </div>
              ))}
          </div>

          {/* Center: Transport Contractor Banner, Address, Contact & GST/PAN Strip */}
          <div className="md:col-span-6 text-center space-y-1">
            <div className="flex items-center justify-center gap-2.5">
              <div
                className="hidden sm:block flex-1 max-w-[68px] h-[4px] border-y opacity-65"
                style={{ borderColor: accentColor }}
              />
              <span
                className="text-[10.5px] sm:text-[11px] font-bold italic uppercase tracking-[0.14em] whitespace-nowrap"
                style={{ color: accentColor }}
              >
                {headerSubtitle}
              </span>
              <div
                className="hidden sm:block flex-1 max-w-[68px] h-[4px] border-y opacity-65"
                style={{ borderColor: accentColor }}
              />
            </div>

            <div className="text-[11px] font-normal text-slate-600 leading-snug">
              {addressLine || 'Registered Transport Office'}
            </div>
            <div className="text-[11px] font-medium text-slate-700 leading-snug">
              {company?.phone ? `Mob.: ${company.phone}` : 'Mob.: -'}
              {company?.email ? `, E-mail : ${company.email}` : ''}
            </div>
            <div className="inline-flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 border border-slate-300/90 rounded bg-white/95 px-3 py-0.5 text-[10.5px] font-mono text-slate-500">
              <span>
                GST No.:{' '}
                <strong className="font-semibold text-slate-800">
                  {company?.gstin || 'UNREGISTERED'}
                </strong>
              </span>
              {company?.pan && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>
                    Pan No.: <strong className="font-semibold text-slate-800">{company.pan}</strong>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right: 1. L.R. No. Reference Badge & 2. Date */}
          <div className="md:col-span-3 space-y-1.5">
            {!isEdit && copyTypeLabel && (
              <div className="text-right text-[9.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                {copyTypeLabel} Copy
              </div>
            )}
            {isVisible('lrNumber') && (
              <div className="flex items-center justify-end gap-2">
                <label className="text-[10.5px] font-medium uppercase tracking-wider text-slate-500 whitespace-nowrap shrink-0">
                  {getLabel('lrNumber', 'L.R. No.')}
                  {isEdit && isReq('lrNumber', true) ? ' *' : ''}
                </label>
                {isEdit ? (
                  <input
                    required={isReq('lrNumber', true)}
                    value={data.lrNumber}
                    onChange={(e) => onChange?.({ lrNumber: e.target.value.toUpperCase() })}
                    placeholder="LR No."
                    className="w-36 px-2.5 py-1 text-[15px] font-mono font-bold uppercase tracking-wider text-rose-700 placeholder:text-rose-200 placeholder:font-normal border-[1.5px] border-rose-300/90 rounded-md bg-rose-50/45 text-right transition-all duration-150 focus:outline-none focus:bg-white focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20"
                  />
                ) : (
                  <span className="inline-block min-w-[112px] px-2.5 py-0.5 text-right font-mono text-[15px] font-bold text-rose-700 tracking-wider bg-rose-50/50 border-[1.5px] border-rose-300/85 rounded">
                    {data.lrNumber || '-'}
                  </span>
                )}
              </div>
            )}

            {isVisible('lrDate') && (
              <div className="flex items-center justify-end gap-2">
                <label className="text-[10.5px] font-medium uppercase tracking-wider text-slate-500 whitespace-nowrap shrink-0">
                  {getLabel('lrDate', 'Date :')}
                  {isEdit && isReq('lrDate', true) ? ' *' : ''}
                </label>
                {isEdit ? (
                  <input
                    type="date"
                    required={isReq('lrDate', true)}
                    value={data.lrDate}
                    onChange={(e) => onChange?.({ lrDate: e.target.value })}
                    className="w-36 px-2.5 py-1 text-xs font-mono font-semibold text-slate-950 border border-slate-300/90 rounded-md bg-white transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15"
                  />
                ) : (
                  <span className="inline-block min-w-[112px] px-2.5 py-0.5 text-right font-mono text-[12.5px] font-semibold text-slate-950 border border-slate-300/80 rounded bg-white">
                    {formatPhysicalDate(data.lrDate)}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Consignor & Consignee Full-Width Physical Box */}
      {(isVisible('consignorId', 'consignorName') || isVisible('consigneeId', 'consigneeName')) && (
        <div
          className="border-[1.5px] rounded-md overflow-visible bg-white mb-1.5 divide-y divide-slate-200/90"
          style={{ borderColor: frameColor }}
        >
          {isVisible('consignorId', 'consignorName') && (
            <div className="grid grid-cols-1 sm:grid-cols-12 items-stretch">
              <label className="sm:col-span-2 px-3 py-2 bg-[#f4f7fb] sm:border-r border-slate-200/90 flex items-center text-[10.5px] font-medium uppercase tracking-wider text-slate-500 rounded-tl-[4px]">
                {getLabel('consignorId', 'CONSIGNOR', 'consignorName')}
              </label>
              <div className="sm:col-span-10 px-2.5 py-1.5 bg-white flex items-center rounded-tr-[4px]">
                {isEdit ? (
                  <SearchableSelect
                    compact
                    variant="bilty"
                    options={consignorOptions}
                    value={data.consignorId}
                    onChange={(val) => onConsignorChange?.(val)}
                    placeholder="Select Consignor (Sender) · Type 2+ chars..."
                    canQuickAdd={canQuickAdd}
                    onQuickAdd={onQuickAddConsignor}
                    quickAddTitle="Quick Add Consignor"
                  />
                ) : (
                  <div className="text-[13px] font-semibold text-slate-950 tracking-[-0.005em] min-h-[22px] flex items-center">
                    {consignorDisplayName || '-'}
                  </div>
                )}
              </div>
            </div>
          )}

          {isVisible('consigneeId', 'consigneeName') && (
            <div className="grid grid-cols-1 sm:grid-cols-12 items-stretch">
              <label className="sm:col-span-2 px-3 py-2 bg-[#f4f7fb] sm:border-r border-slate-200/90 flex items-center text-[10.5px] font-medium uppercase tracking-wider text-slate-500 rounded-bl-[4px]">
                {getLabel('consigneeId', 'CONSIGNEE', 'consigneeName')}
              </label>
              <div className="sm:col-span-10 px-2.5 py-1.5 bg-white flex items-center rounded-br-[4px]">
                {isEdit ? (
                  <SearchableSelect
                    compact
                    variant="bilty"
                    options={consigneeOptions}
                    value={data.consigneeId}
                    onChange={(val) => onChange?.({ consigneeId: val })}
                    placeholder="Select Consignee (Receiver) · Type 2+ chars..."
                    canQuickAdd={canQuickAdd}
                    onQuickAdd={onQuickAddConsignee}
                    quickAddTitle="Quick Add Consignee"
                  />
                ) : (
                  <div className="text-[13px] font-semibold text-slate-950 tracking-[-0.005em] min-h-[22px] flex items-center">
                    {consigneeDisplayName || '-'}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* FROM & TO Row */}
      <div
        className="grid grid-cols-1 md:grid-cols-2 border-[1.5px] rounded-t-md overflow-visible bg-white"
        style={{ borderColor: frameColor }}
      >
        {isVisible('loadingStation') && (
          <div
            className="grid grid-cols-12 items-center border-b md:border-b-0 md:border-r-[1.5px] border-slate-200/90"
            style={{ borderRightColor: frameColor }}
          >
            <label className={`${LABEL_CELL_CLS} rounded-tl-[4px]`}>
              {getLabel('loadingStation', 'FROM')}
              {isEdit && isReq('loadingStation', true) ? ' *' : ''}
            </label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <SearchableSelect
                  required={isReq('loadingStation', true)}
                  compact
                  variant="bilty"
                  allowCustom
                  options={stationOptions}
                  value={data.loadingStation}
                  onChange={(val) => onChange?.({ loadingStation: val })}
                  placeholder="From Station..."
                  canQuickAdd={canQuickAdd}
                  onQuickAdd={(q) => onQuickAddStation?.('loadingStation', q)}
                  quickAddTitle="Quick Add Station"
                />
              ) : (
                <span className={PRINT_VALUE_CLS}>{data.loadingStation || '-'}</span>
              )}
            </div>
          </div>
        )}

        {isVisible('destinationStation') && (
          <div className="grid grid-cols-12 items-center">
            <label className={LABEL_CELL_CLS}>
              {getLabel('destinationStation', 'TO')}
              {isEdit && isReq('destinationStation', true) ? ' *' : ''}
            </label>
            <div className={`${DATA_CELL_CLS} rounded-tr-[4px]`}>
              {isEdit ? (
                <SearchableSelect
                  required={isReq('destinationStation', true)}
                  compact
                  variant="bilty"
                  allowCustom
                  options={stationOptions}
                  value={data.destinationStation}
                  onChange={(val) => onChange?.({ destinationStation: val })}
                  placeholder="To Station..."
                  canQuickAdd={canQuickAdd}
                  onQuickAdd={(q) => onQuickAddStation?.('destinationStation', q)}
                  quickAddTitle="Quick Add Station"
                />
              ) : (
                <span className={PRINT_VALUE_CLS}>{data.destinationStation || '-'}</span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main 6x2 Physical Grid */}
      <div
        className="grid grid-cols-1 md:grid-cols-2 border-x-[1.5px] border-b-[1.5px] rounded-b-md overflow-visible bg-white"
        style={{ borderColor: frameColor }}
      >
        {/* PRODUCT */}
        {isVisible('productName') && (
          <div
            className="md:col-start-1 md:row-start-1 grid grid-cols-12 items-center border-b border-slate-200/90 md:border-r-[1.5px]"
            style={{ borderRightColor: frameColor }}
          >
            <label className={LABEL_CELL_CLS}>
              {getLabel('productName', 'PRODUCT')}
              {isEdit && isReq('productName', true) ? ' *' : ''}
            </label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <SearchableSelect
                  required={isReq('productName', true)}
                  compact
                  variant="bilty"
                  allowCustom
                  options={productOptions}
                  value={data.productName}
                  onChange={(val) => onChange?.({ productName: val })}
                  placeholder="Product / Material..."
                  canQuickAdd={canQuickAdd}
                  onQuickAdd={onQuickAddProduct}
                  quickAddTitle="Quick Add Product"
                />
              ) : (
                <span className={PRINT_VALUE_CLS}>{data.productName || '-'}</span>
              )}
            </div>
          </div>
        )}

        {/* TANKER NO. / VEHICLE */}
        {isVisible('vehicleId', 'vehicleNumber') && (
          <div className="md:col-start-2 md:row-start-1 grid grid-cols-12 items-center border-b border-slate-200/90">
            <label className={LABEL_CELL_CLS}>
              {getLabel('vehicleId', 'TANKER NO.', 'vehicleNumber')}
              {isEdit && isReq('vehicleId', true) ? ' *' : ''}
            </label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <SearchableSelect
                  required={isReq('vehicleId', true)}
                  compact
                  variant="bilty"
                  options={vehicleOptions}
                  value={data.vehicleId}
                  onChange={(val) => onVehicleChange?.(val)}
                  placeholder="Select Tanker / Vehicle..."
                  canQuickAdd={canQuickAdd}
                  onQuickAdd={onQuickAddVehicle}
                  quickAddTitle="Quick Add Vehicle"
                />
              ) : (
                <span className="text-[13.5px] font-mono font-bold text-slate-950 tracking-wide block">
                  {vehicleDisplayName || '-'}
                </span>
              )}
            </div>
          </div>
        )}

        {/* DRIVER NAME */}
        {isVisible('driverDisplayText', 'driverName') && (
          <div className="md:col-start-2 md:row-start-2 grid grid-cols-12 items-center border-b border-slate-200/90">
            <label className={LABEL_CELL_CLS}>
              {getLabel('driverDisplayText', 'DRIVER NAME', 'driverName')}
              {isEdit ? ' *' : ''}
            </label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <div>
                  <input
                    readOnly
                    value={data.driverDisplayText}
                    className={`w-full px-2.5 py-1 rounded-[5px] border cursor-not-allowed ${
                      data.hasDriverMatch
                        ? 'bg-emerald-50/35 border-emerald-200/90 text-[12.5px] font-semibold text-slate-950'
                        : data.vehicleId
                        ? 'bg-amber-50/70 border-amber-200 text-xs font-medium text-amber-800'
                        : 'bg-slate-50/60 border-slate-200/80 text-xs font-normal text-slate-400'
                    }`}
                  />
                  {data.driverAssignedNote && (
                    <p className="text-[10px] text-emerald-700 mt-0.5 font-mono font-medium leading-tight">
                      {data.driverAssignedNote}
                    </p>
                  )}
                  {data.driverWarningNote && (
                    <p className="text-[10px] text-amber-700 mt-0.5 leading-tight">
                      {data.driverWarningNote}
                    </p>
                  )}
                </div>
              ) : (
                <span className={PRINT_VALUE_CLS}>{data.driverDisplayText || '-'}</span>
              )}
            </div>
          </div>
        )}

        {/* GROSS WT. */}
        {isVisible('grossWeight') && (
          <div className="md:col-start-2 md:row-start-3 grid grid-cols-12 items-center border-b border-slate-200/90">
            <label className={LABEL_CELL_CLS}>{getLabel('grossWeight', 'GROSS WT.')}</label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  type="number"
                  step="0.001"
                  value={data.grossWeight}
                  onChange={(e) => onChange?.({ grossWeight: e.target.value })}
                  placeholder="0.000"
                  className={EDIT_WEIGHT_INPUT_CLS}
                />
              ) : (
                <span className="text-[13px] font-mono font-semibold tabular-nums text-slate-950 block text-right pr-2">
                  {formatWeight3(data.grossWeight)}
                </span>
              )}
            </div>
          </div>
        )}

        {/* TARE WT. */}
        {isVisible('tareWeight') && (
          <div className="md:col-start-2 md:row-start-4 grid grid-cols-12 items-center border-b border-slate-200/90">
            <label className={LABEL_CELL_CLS}>{getLabel('tareWeight', 'TARE WT.')}</label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  type="number"
                  step="0.001"
                  value={data.tareWeight}
                  onChange={(e) => onChange?.({ tareWeight: e.target.value })}
                  placeholder="0.000"
                  className={EDIT_WEIGHT_INPUT_CLS}
                />
              ) : (
                <span className="text-[13px] font-mono font-semibold tabular-nums text-slate-950 block text-right pr-2">
                  {formatWeight3(data.tareWeight)}
                </span>
              )}
            </div>
          </div>
        )}

        {/* NET WT. */}
        {isVisible('netWeight') && (
          <div className="md:col-start-2 md:row-start-5 grid grid-cols-12 items-center border-b border-slate-200/90">
            <label className={LABEL_CELL_CLS}>{getLabel('netWeight', 'NET WT.')}</label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  type="number"
                  step="0.001"
                  value={data.netWeight}
                  placeholder={data.effectiveNetWeight.toFixed(3)}
                  onChange={(e) => onChange?.({ netWeight: e.target.value })}
                  className={`w-full px-2.5 py-1 text-[13.5px] font-mono font-bold tabular-nums text-right text-slate-950 rounded-[5px] border border-slate-200/90 hover:border-slate-300 bg-slate-50/40 transition-all duration-150 focus:outline-none focus:border-blue-600 focus:bg-blue-50/15 focus:ring-2 focus:ring-blue-600/15 ${
                    data.effectiveNetWeight > 0
                      ? 'placeholder:text-slate-700 placeholder:font-semibold'
                      : 'placeholder:text-slate-300 placeholder:font-normal'
                  }`}
                />
              ) : (
                <span className="text-[13.5px] font-mono font-bold tabular-nums text-slate-950 block text-right pr-2">
                  {formatWeight3(data.effectiveNetWeight)}
                </span>
              )}
            </div>
          </div>
        )}

        {/* TANK No. */}
        {isVisible('tankNumber') && (
          <div
            className="md:col-start-1 md:row-start-2 grid grid-cols-12 items-center border-b border-slate-200/90 md:border-r-[1.5px]"
            style={{ borderRightColor: frameColor }}
          >
            <label className={LABEL_CELL_CLS}>{getLabel('tankNumber', 'TANK No.')}</label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  value={data.tankNumber}
                  onChange={(e) => onChange?.({ tankNumber: e.target.value })}
                  placeholder="Tank / Container No."
                  className={EDIT_MONO_INPUT_CLS}
                />
              ) : data.tankNumber ? (
                <span className={PRINT_MONO_VALUE_CLS}>{data.tankNumber}</span>
              ) : (
                <span className="text-xs text-slate-300 block">-</span>
              )}
            </div>
          </div>
        )}

        {/* VESSEL NAME */}
        {isVisible('vesselDetails') && (
          <div
            className="md:col-start-1 md:row-start-3 grid grid-cols-12 items-center border-b border-slate-200/90 md:border-r-[1.5px]"
            style={{ borderRightColor: frameColor }}
          >
            <label className={LABEL_CELL_CLS}>{getLabel('vesselDetails', 'VESSEL NAME')}</label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  value={data.vesselDetails}
                  onChange={(e) => onChange?.({ vesselDetails: e.target.value })}
                  placeholder="Vessel No. / Name"
                  className={EDIT_TEXT_INPUT_CLS}
                />
              ) : data.vesselDetails ? (
                <span className={PRINT_VALUE_CLS}>{data.vesselDetails}</span>
              ) : (
                <span className="text-xs text-slate-300 block">-</span>
              )}
            </div>
          </div>
        )}

        {/* B/E. NO. */}
        {isVisible('billOfEntry') && (
          <div
            className="md:col-start-1 md:row-start-4 grid grid-cols-12 items-center border-b border-slate-200/90 md:border-r-[1.5px]"
            style={{ borderRightColor: frameColor }}
          >
            <label className={LABEL_CELL_CLS}>{getLabel('billOfEntry', 'B/E. NO.')}</label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  value={data.billOfEntry}
                  onChange={(e) => onChange?.({ billOfEntry: e.target.value })}
                  placeholder="Bill of Entry No."
                  className={EDIT_MONO_INPUT_CLS}
                />
              ) : data.billOfEntry ? (
                <span className={PRINT_MONO_VALUE_CLS}>{data.billOfEntry}</span>
              ) : (
                <span className="text-xs text-slate-300 block">-</span>
              )}
            </div>
          </div>
        )}

        {/* F.O. NO. */}
        {isVisible('freightOrderNumber') && (
          <div
            className="md:col-start-1 md:row-start-5 grid grid-cols-12 items-center border-b border-slate-200/90 md:border-r-[1.5px]"
            style={{ borderRightColor: frameColor }}
          >
            <label className={LABEL_CELL_CLS}>{getLabel('freightOrderNumber', 'F.O. NO.')}</label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  value={data.freightOrderNumber}
                  onChange={(e) => onChange?.({ freightOrderNumber: e.target.value })}
                  placeholder="Freight Order No."
                  className={EDIT_MONO_INPUT_CLS}
                />
              ) : data.freightOrderNumber ? (
                <span className={PRINT_MONO_VALUE_CLS}>{data.freightOrderNumber}</span>
              ) : (
                <span className="text-xs text-slate-300 block">-</span>
              )}
            </div>
          </div>
        )}

        {/* D.O. NO. */}
        {isVisible('poNumber') && (
          <div
            className="md:col-start-1 md:row-start-6 grid grid-cols-12 items-center border-b md:border-b-0 border-slate-200/90 md:border-r-[1.5px]"
            style={{ borderRightColor: frameColor }}
          >
            <label className={`${LABEL_CELL_CLS} rounded-bl-[4px]`}>
              {getLabel('poNumber', 'D.O. NO.')}
            </label>
            <div className={DATA_CELL_CLS}>
              {isEdit ? (
                <input
                  value={data.poNumber}
                  onChange={(e) => onChange?.({ poNumber: e.target.value })}
                  placeholder="D.O. / P.O. No."
                  className={EDIT_MONO_INPUT_CLS}
                />
              ) : data.poNumber ? (
                <span className={PRINT_MONO_VALUE_CLS}>{data.poNumber}</span>
              ) : (
                <span className="text-xs text-slate-300 block">-</span>
              )}
            </div>
          </div>
        )}

        {/* VALUE OF GOODS / FREIGHT */}
        {isVisible('totalFreight', 'totalFreight') && (
          <div className="md:col-start-2 md:row-start-6 grid grid-cols-12 items-center">
            <label className={LABEL_CELL_CLS}>{getLabel('totalFreight', 'VALUE OF GOODS')}</label>
            <div className={`${DATA_CELL_CLS} flex items-center justify-between rounded-br-[4px] px-2.5`}>
              <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                Freight
              </span>
              <span className="text-[13.5px] font-mono font-bold tabular-nums text-slate-950 pr-1">
                {data.totalFreight > 0
                  ? `₹ ${data.totalFreight.toLocaleString('en-IN', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}`
                  : '-'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Custom User-Added Fields Box (When configured in Developer Tools / Form Configuration) */}
      {((isEdit && customEntrySubConfig) || (!isEdit && customPrintFields.length > 0)) && (
        <div
          className="mt-1.5 border-[1.5px] rounded-md p-2.5 bg-white"
          style={{ borderColor: frameColor }}
        >
          {isEdit && customEntrySubConfig ? (
            <DynamicFieldsGrid
              config={customEntrySubConfig}
              moduleKey="loading"
              customFields={customFields}
              standardValues={data as unknown as Record<string, unknown>}
              onCustomFieldChange={onCustomFieldChange}
              onStandardFieldChange={(key, val) =>
                onChange?.({ [key]: val } as Partial<PhysicalLrSheetData>)
              }
              onBatchValuesChange={onBatchValuesChange}
              onValidationStateChange={onValidationStateChange}
              renderField={() => null}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {customPrintFields.map((cf) => (
                <div key={cf.key} className="grid grid-cols-12 items-center gap-2">
                  <span className="col-span-5 text-[10.5px] font-medium uppercase tracking-wider text-slate-500">
                    {cf.label}:
                  </span>
                  <span className="col-span-7 text-[13px] font-semibold text-slate-950">
                    {formatCustomFieldCellValue(
                      customFields[cf.key],
                      cf.fieldType,
                      customFields[`${cf.key}__label`]
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bottom Note, Unloading Quality & Quantity, Receiver's Sign & Authorised Signature */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-1.5 mt-1.5">
        <div
          className="md:col-span-7 border-[1.5px] rounded-md p-3 grid grid-cols-1 sm:grid-cols-12 gap-3 bg-white"
          style={{ borderColor: frameColor }}
        >
          <div className="sm:col-span-7 text-[10px] leading-relaxed text-slate-500 sm:border-r border-slate-200/90 sm:pr-3">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-700 mb-1">
              Note :
            </div>
            <p>{footerNoteText}</p>
          </div>

          <div className="sm:col-span-5 flex flex-col justify-between text-[11px] text-slate-600">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-700 underline decoration-slate-300 underline-offset-4 mb-2">
              Unloading Quality &amp; Quantity
            </div>
            <div className="space-y-2 font-mono text-[11px] tabular-nums">
              <div className="flex items-end justify-between gap-1.5">
                <span className="font-sans text-[10.5px] font-medium text-slate-500 whitespace-nowrap">
                  Gross Wt.
                </span>
                <span className="flex-1 border-b border-dotted border-slate-400 text-center" />
                <span className="font-sans text-[10px] font-medium text-slate-400">M.T.</span>
              </div>
              <div className="flex items-end justify-between gap-1.5">
                <span className="font-sans text-[10.5px] font-medium text-slate-500 whitespace-nowrap">
                  Tare Wt.
                </span>
                <span className="flex-1 border-b border-dotted border-slate-400 text-center" />
                <span className="font-sans text-[10px] font-medium text-slate-400">M.T.</span>
              </div>
              <div className="flex items-end justify-between gap-1.5">
                <span className="font-sans text-[10.5px] font-medium text-slate-500 whitespace-nowrap">
                  Net Wt.
                </span>
                <span className="flex-1 border-b border-dotted border-slate-400 text-center font-bold text-xs text-slate-950">
                  {data.unloadingStatus === 'completed' && data.unloadingNetWeight
                    ? Number(data.unloadingNetWeight).toFixed(3)
                    : ''}
                </span>
                <span className="font-sans text-[10px] font-medium text-slate-400">M.T.</span>
              </div>
            </div>
          </div>
        </div>

        <div
          className="md:col-span-5 border-[1.5px] rounded-md flex flex-col justify-between overflow-hidden bg-white"
          style={{ borderColor: frameColor }}
        >
          {showReceiverSign && (
            <div className="p-2.5 text-center border-b border-slate-200/90 min-h-[58px] flex flex-col justify-between bg-[#fafbfd]">
              <div className="text-[10.5px] font-medium uppercase tracking-wider text-slate-500">
                Receiver&apos;s Sign. (With Seal)
              </div>
              <div className="h-5" />
            </div>
          )}
          <div className="p-2.5 flex flex-col justify-between min-h-[70px]">
            <div className="text-[11px] font-bold italic leading-snug" style={{ color: accentColor }}>
              For, {companyName}
            </div>
            {showSignature && (
              <div className="flex items-end justify-end gap-2 mt-1">
                {signatureUrl && (
                  <img
                    src={signatureUrl}
                    alt="Authorised Signature"
                    referrerPolicy="no-referrer"
                    className="h-8 w-auto object-contain"
                  />
                )}
                <span className="text-[10.5px] font-medium tracking-wide text-slate-500">
                  Authorised Signature
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
