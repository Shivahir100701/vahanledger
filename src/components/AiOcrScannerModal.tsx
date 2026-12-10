import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileImage,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  ScanLine,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SearchableSelect, SelectOption } from './SearchableSelect';
import { resolveBillingCustomerFromConsignor } from '../lib/master-matcher';

export type OcrModuleKey =
  | 'lr'
  | 'purchase_bill'
  | 'diesel'
  | 'expense'
  | 'vehicle'
  | 'driver'
  | 'customer'
  | 'supplier';

export interface OcrMasterCandidate {
  id?: number;
  value: string;
  label: string;
  subLabel?: string;
  score: number;
  matchType: 'exact' | 'history' | 'similar';
}

export interface OcrMasterMatch {
  id?: number;
  value: string;
  label: string;
  rawExtracted: string;
  score: number;
  matchType: 'exact' | 'history' | 'similar';
  status?: 'exact' | 'high_confidence' | 'ambiguous' | 'suggested' | 'unmatched';
  candidates?: OcrMasterCandidate[];
}

export interface OcrExtractedRecord {
  recordIndex: number;
  sourceFileIndex: number;
  sourceFileName: string;
  summary: string;
  fields: Record<string, any>;
  fieldConfidence: Record<string, 'high' | 'medium' | 'low' | 'unreadable'>;
  unreadableFields: string[];
  warnings: string[];
  needsConfirmation: boolean;
  matchedMasters: Record<string, OcrMasterMatch>;
}

export interface OcrSourceFilePayload {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

export interface OcrMasterCatalog {
  vehicles?: SelectOption[];
  consignors?: SelectOption[];
  consignees?: SelectOption[];
  customers?: SelectOption[];
  products?: SelectOption[];
  stations?: SelectOption[];
  rawCustomers?: Array<{
    id: number;
    customerName: string;
    companyName?: string | null;
    gstin?: string | null;
  }>;
  rawParties?: Array<{
    id: number;
    name: string;
    gstin?: string | null;
    linkedCustomerId?: number | null;
  }>;
}

interface LocalSelectedFile {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

interface FieldSpec {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date';
  masterKey?: 'vehicle' | 'consignor' | 'consignee' | 'customer' | 'product' | 'loadingStation' | 'destinationStation';
  masterIdKey?: string;
  allowCustom?: boolean;
}

const MODULE_FIELD_SPECS: Record<OcrModuleKey, FieldSpec[]> = {
  lr: [
    { key: 'lrNumber', label: 'LR Number' },
    { key: 'lrDate', label: 'LR Date', type: 'date' },
    { key: 'consignorName', label: 'Consignor (Sender)', masterKey: 'consignor', masterIdKey: 'consignorId' },
    { key: 'consigneeName', label: 'Consignee (Receiver)', masterKey: 'consignee', masterIdKey: 'consigneeId' },
    { key: 'customerName', label: 'Billing Customer', masterKey: 'customer', masterIdKey: 'customerId' },
    { key: 'vehicleNumber', label: 'Vehicle Reg. No', masterKey: 'vehicle', masterIdKey: 'vehicleId' },
    { key: 'driverName', label: 'Driver Name (from Master)' },
    { key: 'loadingStation', label: 'From Station', masterKey: 'loadingStation', allowCustom: true },
    { key: 'destinationStation', label: 'To Station', masterKey: 'destinationStation', allowCustom: true },
    { key: 'productName', label: 'Product / Material', masterKey: 'product', allowCustom: true },
    { key: 'grossWeight', label: 'Gross Weight (MT)', type: 'number' },
    { key: 'tareWeight', label: 'Tare Weight (MT)', type: 'number' },
    { key: 'netWeight', label: 'Net Weight (MT)', type: 'number' },
    { key: 'vesselDetails', label: 'Vessel No.' },
    { key: 'freightOrderNumber', label: 'FO No.' },
    { key: 'tankNumber', label: 'Tank No.' },
    { key: 'billOfEntry', label: 'BE No.' },
    { key: 'freightRate', label: 'Freight Rate (₹)', type: 'number' },
    { key: 'poNumber', label: 'PO Number' },
    { key: 'gatePassNumber', label: 'Gate Pass No' },
    { key: 'additionalDocDetails', label: 'Additional Doc Details' },
    { key: 'remarks', label: 'Remarks' },
  ],
  purchase_bill: [
    { key: 'supplierName', label: 'Supplier / Vendor' },
    { key: 'supplierGstin', label: 'Vendor GSTIN' },
    { key: 'vendorBillNo', label: 'Vendor Invoice No' },
    { key: 'billDate', label: 'Bill Date', type: 'date' },
    { key: 'dueDate', label: 'Due Date', type: 'date' },
    { key: 'vehicleNumber', label: 'Vehicle No (Optional)' },
    { key: 'gstMode', label: 'GST Mode (CGST_SGST / IGST / Exempt)' },
    { key: 'tdsRate', label: 'TDS %', type: 'number' },
    { key: 'otherCharges', label: 'Other Charges (₹)', type: 'number' },
    { key: 'remarks', label: 'Remarks' },
  ],
  diesel: [
    { key: 'entryDate', label: 'Entry Date', type: 'date' },
    { key: 'vehicleNumber', label: 'Vehicle Reg. No' },
    { key: 'driverName', label: 'Driver Name' },
    { key: 'pumpName', label: 'Fuel Pump / Station' },
    { key: 'quantityLitres', label: 'Quantity (Litres)', type: 'number' },
    { key: 'ratePerLitre', label: 'Rate / Litre (₹)', type: 'number' },
    { key: 'odometerReading', label: 'Odometer KM', type: 'number' },
    { key: 'paymentMode', label: 'Payment Mode (credit/cash/card/bank)' },
    { key: 'invoiceNumber', label: 'Slip / Invoice No' },
    { key: 'remarks', label: 'Remarks' },
  ],
  expense: [
    { key: 'expenseDate', label: 'Expense Date', type: 'date' },
    { key: 'vehicleNumber', label: 'Vehicle Reg. No' },
    { key: 'category', label: 'Expense Category' },
    { key: 'amount', label: 'Amount (₹)', type: 'number' },
    { key: 'paymentMode', label: 'Payment Mode (bank/cash/fastag/credit)' },
    { key: 'referenceNumber', label: 'Receipt / Ref No' },
    { key: 'remarks', label: 'Remarks' },
  ],
  vehicle: [
    { key: 'registrationNumber', label: 'Registration Number' },
    { key: 'vehicleType', label: 'Vehicle Type' },
    { key: 'ownerName', label: 'Owner Name' },
    { key: 'chassisNumber', label: 'Chassis Number' },
    { key: 'engineNumber', label: 'Engine Number' },
    { key: 'insuranceExpiry', label: 'Insurance Expiry', type: 'date' },
    { key: 'fitnessExpiry', label: 'Fitness Expiry', type: 'date' },
    { key: 'permitExpiry', label: 'Permit Expiry', type: 'date' },
    { key: 'pucExpiry', label: 'PUC Expiry', type: 'date' },
    { key: 'fastagId', label: 'FASTag ID' },
    { key: 'capacityMt', label: 'Capacity (MT)', type: 'number' },
  ],
  driver: [
    { key: 'fullName', label: 'Driver Full Name' },
    { key: 'fatherName', label: "Father's Name (S/o)" },
    { key: 'mobile', label: 'Mobile Number' },
    { key: 'licenceNumber', label: 'Driving Licence No' },
    { key: 'licenceExpiry', label: 'Licence Expiry', type: 'date' },
    { key: 'vehicleNumber', label: 'Vehicle No (Optional)' },
    { key: 'address', label: 'Address' },
    { key: 'documentNotes', label: 'Document Notes' },
  ],
  customer: [
    { key: 'customerName', label: 'Customer Name' },
    { key: 'companyName', label: 'Company Legal Name' },
    { key: 'gstin', label: 'GSTIN' },
    { key: 'pan', label: 'PAN' },
    { key: 'contactPerson', label: 'Contact Person' },
    { key: 'mobile', label: 'Mobile Number' },
    { key: 'email', label: 'Email' },
    { key: 'address', label: 'Address' },
  ],
  supplier: [
    { key: 'supplierName', label: 'Supplier / Pump Name' },
    { key: 'supplierType', label: 'Category (fuel_pump/workshop/tyre_vendor/spare_parts/other)' },
    { key: 'gstin', label: 'GSTIN' },
    { key: 'contactPerson', label: 'Contact Person' },
    { key: 'mobile', label: 'Mobile Number' },
    { key: 'email', label: 'Email' },
    { key: 'address', label: 'Address' },
  ],
};

export function AiOcrButton({
  onClick,
  label = 'AI OCR Scan',
  compact = false,
}: {
  onClick: () => void;
  label?: string;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 font-semibold rounded-lg border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/80 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3.5 py-2 text-xs'
      }`}
    >
      <ScanLine className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );
}

export function AiOcrScannerModal({
  open,
  module,
  title,
  subtitle,
  masterCatalog,
  onClose,
  onApplyRecord,
}: {
  open: boolean;
  module: OcrModuleKey;
  title: string;
  subtitle?: string;
  masterCatalog?: OcrMasterCatalog;
  onClose: () => void;
  onApplyRecord: (
    record: OcrExtractedRecord,
    sourceFile?: OcrSourceFilePayload
  ) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<LocalSelectedFile[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [records, setRecords] = useState<OcrExtractedRecord[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [confirmedMap, setConfirmedMap] = useState<Record<number, boolean>>({});
  const [appliedSet, setAppliedSet] = useState<Set<number>>(new Set());
  const [previewExpanded, setPreviewExpanded] = useState(false);

  const activeRecord = records[activeIdx] || null;
  const activeFile = activeRecord ? files[activeRecord.sourceFileIndex] || files[0] : null;
  const specs = useMemo(() => MODULE_FIELD_SPECS[module] || [], [module]);

  if (!open) return null;

  const getMasterOptionsForKey = (masterKey?: FieldSpec['masterKey']): SelectOption[] => {
    if (!masterCatalog || !masterKey) return [];
    switch (masterKey) {
      case 'vehicle':
        return masterCatalog.vehicles || [];
      case 'consignor':
        return masterCatalog.consignors || [];
      case 'consignee':
        return masterCatalog.consignees || [];
      case 'customer':
        return masterCatalog.customers || [];
      case 'product':
        return masterCatalog.products || [];
      case 'loadingStation':
      case 'destinationStation':
        return masterCatalog.stations || [];
      default:
        return [];
    }
  };

  const optimizeImageForOcr = async (
    file: File,
    rawDataUrl: string
  ): Promise<{ dataUrl: string; mimeType: string }> => {
    if (!file.type.startsWith('image/') || file.size < 450 * 1024) {
      return { dataUrl: rawDataUrl, mimeType: file.type || 'image/jpeg' };
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const MAX_DIM = 1600;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const scale = Math.min(MAX_DIM / width, MAX_DIM / height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: rawDataUrl, mimeType: file.type || 'image/jpeg' });
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.85);
        resolve({ dataUrl: compressed, mimeType: 'image/jpeg' });
      };
      img.onerror = () => resolve({ dataUrl: rawDataUrl, mimeType: file.type || 'image/jpeg' });
      img.src = rawDataUrl;
    });
  };

  const formatOcrError = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        const msg = parsed?.error?.message || parsed?.message;
        if (msg) return String(msg);
      } catch {
        // ignore
      }
    }
    return raw;
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const incoming = Array.from(fileList);
    if (files.length + incoming.length > 8) {
      setError('You can upload up to 8 images/PDFs in one OCR batch.');
      return;
    }

    const readPromises = incoming.map(
      (f) =>
        new Promise<LocalSelectedFile>((resolve, reject) => {
          if (f.size > 8 * 1024 * 1024) {
            reject(new Error(`"${f.name}" exceeds 8 MB limit.`));
            return;
          }
          const reader = new FileReader();
          reader.onload = async () => {
            const rawUrl = String(reader.result || '');
            const optimized = await optimizeImageForOcr(f, rawUrl);
            resolve({
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              fileName: f.name,
              mimeType: optimized.mimeType,
              sizeBytes: f.size,
              dataUrl: optimized.dataUrl,
            });
          };
          reader.onerror = () => reject(new Error(`Could not read "${f.name}"`));
          reader.readAsDataURL(f);
        })
    );

    try {
      const loaded = await Promise.all(readPromises);
      setFiles((prev) => [...prev, ...loaded]);
    } catch (err: any) {
      setError(err?.message || 'Failed to load selected files');
    }
  };

  const handleRunOcr = async () => {
    if (files.length === 0) {
      setError('Please add at least one photo or PDF document to scan.');
      return;
    }
    try {
      setScanning(true);
      setError(null);
      setRecords([]);
      setAppliedSet(new Set());
      setConfirmedMap({});

      const res = await apiRequest<{
        records: OcrExtractedRecord[];
        model: string;
        filesProcessed: number;
      }>('/api/ai/ocr', {
        method: 'POST',
        body: {
          module,
          files: files.map((f) => ({
            fileName: f.fileName,
            mimeType: f.mimeType,
            dataBase64: f.dataUrl,
          })),
        },
      });

      setRecords(res.records || []);
      setActiveIdx(0);
    } catch (err: any) {
      setError(
        formatOcrError(
          err?.message || 'AI OCR extraction failed. Please check image clarity and try again.'
        )
      );
    } finally {
      setScanning(false);
    }
  };

  const updateField = (key: string, value: any) => {
    setRecords((prev) =>
      prev.map((rec, idx) =>
        idx === activeIdx
          ? {
              ...rec,
              fields: {
                ...rec.fields,
                [key]: value,
              },
            }
          : rec
      )
    );
  };

  const handleSelectMasterInPreview = (sp: FieldSpec, selectedValue: string) => {
    if (!activeRecord || !sp.masterKey) return;
    const opts = getMasterOptionsForKey(sp.masterKey);
    const chosenOpt = opts.find((o) => o.value === selectedValue);
    const existingMatch = activeRecord.matchedMasters[sp.masterKey];
    const rawExtracted = existingMatch?.rawExtracted || String(activeRecord.fields[sp.key] || '');

    setRecords((prev) =>
      prev.map((rec, idx) => {
        if (idx !== activeIdx) return rec;
        const nextFields = { ...rec.fields };
        const nextMatched = { ...rec.matchedMasters };

        if (!selectedValue) {
          if (sp.masterIdKey) delete nextFields[sp.masterIdKey];
          if (!sp.allowCustom) delete nextMatched[sp.masterKey!];
          return { ...rec, fields: nextFields, matchedMasters: nextMatched };
        }

        const label = chosenOpt?.label || selectedValue;
        if (sp.masterIdKey) {
          nextFields[sp.masterIdKey] = selectedValue;
        }
        nextFields[sp.key] = sp.allowCustom ? label : rawExtracted || label;

        nextMatched[sp.masterKey!] = {
          id: sp.masterIdKey && /^\d+$/.test(selectedValue) ? Number(selectedValue) : undefined,
          value: selectedValue,
          label,
          rawExtracted: rawExtracted || label,
          score: 1,
          matchType: 'exact',
          status: 'exact',
          candidates: existingMatch?.candidates || [],
        };

        // If Consignor was picked, auto-cascade Billing Customer from Consignor -> Customer Master
        if (
          sp.masterKey === 'consignor' &&
          masterCatalog?.rawParties &&
          masterCatalog?.rawCustomers
        ) {
          const consignorObj = masterCatalog.rawParties.find(
            (p) => String(p.id) === selectedValue
          );
          const resolved = resolveBillingCustomerFromConsignor(
            consignorObj,
            masterCatalog.rawCustomers
          );
          if (resolved.customer) {
            nextFields.customerId = String(resolved.customer.id);
            nextFields.customerName = resolved.customer.customerName;
            nextMatched.customer = {
              id: resolved.customer.id,
              value: String(resolved.customer.id),
              label: resolved.customer.customerName,
              rawExtracted: resolved.reason,
              score: 1,
              matchType: 'exact',
              status: 'exact',
              candidates: [],
            };
          }
        }

        return {
          ...rec,
          fields: nextFields,
          matchedMasters: nextMatched,
        };
      })
    );
  };

  const updatePurchaseItem = (itemIdx: number, patch: Record<string, any>) => {
    setRecords((prev) =>
      prev.map((rec, idx) => {
        if (idx !== activeIdx) return rec;
        const curr = Array.isArray(rec.fields.items) ? rec.fields.items : [];
        return {
          ...rec,
          fields: {
            ...rec.fields,
            items: curr.map((it: any, i: number) => (i === itemIdx ? { ...it, ...patch } : it)),
          },
        };
      })
    );
  };

  const handleApplyCurrent = (closeAfter: boolean) => {
    if (!activeRecord) return;
    if (activeRecord.needsConfirmation && !confirmedMap[activeIdx]) {
      setError('Please verify highlighted/uncertain fields or master matches and check the confirmation box first.');
      return;
    }
    setError(null);

    // Non-blocking: persist user-confirmed master mappings for future OCR memory
    const learnPayload = Object.entries(activeRecord.matchedMasters || {})
      .filter(([, m]) => m.rawExtracted && m.label && (m.status === 'exact' || m.status === 'high_confidence'))
      .map(([masterType, m]) => ({
        masterType,
        rawText: m.rawExtracted,
        masterId: m.id ?? null,
        masterLabel: m.label,
      }));
    if (learnPayload.length > 0) {
      apiRequest('/api/ai/ocr/learn-mapping', {
        method: 'POST',
        body: { mappings: learnPayload },
      }).catch(() => {});
    }

    const srcFile = files[activeRecord.sourceFileIndex] || files[0];
    onApplyRecord(
      activeRecord,
      srcFile
        ? {
            fileName: srcFile.fileName,
            mimeType: srcFile.mimeType,
            dataBase64: srcFile.dataUrl,
          }
        : undefined
    );
    const nextApplied = new Set(appliedSet);
    nextApplied.add(activeIdx);
    setAppliedSet(nextApplied);

    if (closeAfter || activeIdx >= records.length - 1) {
      onClose();
    } else {
      setActiveIdx(activeIdx + 1);
    }
  };

  const resetAll = () => {
    setFiles([]);
    setRecords([]);
    setActiveIdx(0);
    setConfirmedMap({});
    setAppliedSet(new Set());
    setError(null);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5">
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                {subtitle ||
                  'Smart title-based extraction · Automatic Master matching & fuzzy mapping memory · Review & confirm before saving'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {files.length > 0 && !scanning && records.length === 0 && (
                <button
                  type="button"
                  onClick={() => void handleRunOcr()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-red-600 text-white hover:bg-red-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry Scan</span>
                </button>
              )}
            </div>
          )}

          {/* Step 1: Multi-File Upload */}
          {records.length === 0 ? (
            <div className="space-y-4">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFilesSelected(e.dataTransfer.files);
                }}
                className="border-2 border-dashed border-indigo-200 dark:border-indigo-800/70 hover:border-indigo-400 dark:hover:border-indigo-600 bg-indigo-50/30 dark:bg-indigo-950/20 rounded-xl p-8 text-center cursor-pointer transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    void handleFilesSelected(e.target.files);
                    e.target.value = '';
                  }}
                />
                <div className="w-12 h-12 rounded-xl bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-400 flex items-center justify-center mx-auto mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Drop or Select Transport Documents (Bilty, Loading Memo, Weighbridge Slip, Invoice, PDF)
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Up to 8 files per batch (PNG, JPEG, WebP, PDF · max 4 MB each). OCR reads labels semantically across any document layout and previews before saving.
                </p>
              </div>

              {files.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Selected Documents ({files.length}/8)
                    </span>
                    <button
                      type="button"
                      onClick={() => setFiles([])}
                      className="text-xs text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {files.map((f) => (
                      <div
                        key={f.id}
                        className="relative group rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 overflow-hidden"
                      >
                        <div className="h-24 flex items-center justify-center bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 overflow-hidden">
                          {f.mimeType.startsWith('image/') ? (
                            <img
                              src={f.dataUrl}
                              alt={f.fileName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="flex flex-col items-center gap-1 text-rose-600 dark:text-rose-400">
                              <FileText className="w-7 h-7" />
                              <span className="text-[10px] font-semibold">PDF</span>
                            </div>
                          )}
                        </div>
                        <div className="p-2 flex items-center justify-between gap-1">
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate" title={f.fileName}>
                            {f.fileName}
                          </span>
                          <button
                            type="button"
                            onClick={() => setFiles((prev) => prev.filter((x) => x.id !== f.id))}
                            className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                            title="Remove file"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={scanning || files.length === 0}
                  onClick={() => void handleRunOcr()}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {scanning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Extracting &amp; Matching Masters...</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="w-4 h-4" />
                      <span>Run Smart OCR Preview ({files.length || 0} Document{files.length === 1 ? '' : 's'})</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            /* Step 2: Side-by-Side Document Preview + Master Recognition Verification */
            <div className="space-y-4">
              {/* Record Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    OCR Preview Queue ({records.length}):
                  </span>
                  {records.map((rec, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setActiveIdx(idx);
                        setError(null);
                      }}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer inline-flex items-center gap-1 ${
                        idx === activeIdx
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : appliedSet.has(idx)
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                          : rec.needsConfirmation
                          ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>#{idx + 1}</span>
                      {appliedSet.has(idx) ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : rec.needsConfirmation ? (
                        <AlertTriangle className="w-3 h-3" />
                      ) : null}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={resetAll}
                  className="text-xs font-medium text-indigo-700 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Scan Different Files
                </button>
              </div>

              {activeRecord && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Left: Uploaded Document Preview + Master Recognition Summary */}
                  <div className="lg:col-span-5 space-y-3 lg:sticky lg:top-0">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-950/60">
                      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate flex items-center gap-1.5">
                          <FileImage className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          <span className="truncate">{activeRecord.sourceFileName}</span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {activeIdx + 1}/{records.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => setPreviewExpanded((v) => !v)}
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                            title={previewExpanded ? 'Compact preview' : 'Enlarge document'}
                          >
                            {previewExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                          </button>
                        </div>
                      </div>
                      <div
                        className={`${previewExpanded ? 'h-[28rem]' : 'h-64'} bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-auto transition-all`}
                      >
                        {activeFile?.mimeType.startsWith('image/') ? (
                          <img
                            src={activeFile.dataUrl}
                            alt={activeFile.fileName}
                            className="w-full h-full object-contain"
                          />
                        ) : activeFile?.mimeType === 'application/pdf' ? (
                          <iframe
                            src={activeFile.dataUrl}
                            title={activeFile.fileName}
                            className="w-full h-full bg-white"
                          />
                        ) : (
                          <div className="text-center p-4 text-slate-600 dark:text-slate-400">
                            <FileText className="w-10 h-10 mx-auto text-rose-600 dark:text-rose-400 mb-2" />
                            <div className="text-xs font-semibold">{activeRecord.sourceFileName}</div>
                          </div>
                        )}
                      </div>
                      <div className="px-3 py-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                        {activeRecord.summary}
                      </div>
                    </div>

                    {/* Master Matching Breakdown */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
                      <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Master Recognition Status (Preview Only — Not Saved Yet)
                      </div>
                      {Object.keys(activeRecord.matchedMasters || {}).length === 0 ? (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Extracted values are shown directly on the right. Select any Master record manually if needed.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {Object.entries(activeRecord.matchedMasters).map(([k, m]) => {
                            const isGood = m.status === 'exact' || m.status === 'high_confidence' || (!m.status && m.id !== undefined);
                            return (
                              <div
                                key={k}
                                className={`flex items-start justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded border ${
                                  isGood
                                    ? 'bg-emerald-50/70 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70'
                                    : 'bg-amber-50/70 dark:bg-amber-950/35 border-amber-300 dark:border-amber-800/70'
                                }`}
                              >
                                <div className="min-w-0">
                                  <span className="capitalize font-semibold text-slate-700 dark:text-slate-300">{k}: </span>
                                  {isGood ? (
                                    <span className="font-semibold text-emerald-900 dark:text-emerald-300">{m.label}</span>
                                  ) : (
                                    <span className="font-semibold text-amber-900 dark:text-amber-300">
                                      Verify &ldquo;{m.rawExtracted}&rdquo;
                                    </span>
                                  )}
                                  {m.rawExtracted && m.rawExtracted !== m.label && isGood && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                      Read as &ldquo;{m.rawExtracted}&rdquo;
                                    </div>
                                  )}
                                </div>
                                <span
                                  className={`font-mono text-[10px] font-semibold shrink-0 ${
                                    isGood ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-400'
                                  }`}
                                >
                                  {m.matchType === 'history'
                                    ? 'Learned'
                                    : m.status === 'exact'
                                    ? '100% Exact'
                                    : m.status === 'high_confidence'
                                    ? `${Math.round(m.score * 100)}% Auto`
                                    : m.status === 'ambiguous'
                                    ? 'Ambiguous'
                                    : m.status === 'suggested'
                                    ? `${Math.round(m.score * 100)}% Guess`
                                    : 'Unmatched'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: Editable Extracted Fields + Master Pickers + Candidate Pills */}
                  <div className="lg:col-span-7 space-y-3">
                    {activeRecord.needsConfirmation && (
                      <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>Verification Required — Check Highlighted Fields or Ambiguous Masters</span>
                        </div>
                        {activeRecord.warnings.length > 0 && (
                          <ul className="list-disc pl-4 text-[11px] text-amber-900 dark:text-amber-300 space-y-0.5">
                            {activeRecord.warnings.map((w, i) => (
                              <li key={i}>{w}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {specs.map((sp) => {
                        const val = activeRecord.fields[sp.key] ?? '';
                        const conf = activeRecord.fieldConfidence[sp.key];
                        const masterMatch = sp.masterKey
                          ? activeRecord.matchedMasters[sp.masterKey]
                          : undefined;
                        const masterUncertain =
                          Boolean(masterMatch) &&
                          (masterMatch?.status === 'ambiguous' ||
                            masterMatch?.status === 'suggested' ||
                            masterMatch?.status === 'unmatched');
                        const masterMatched =
                          Boolean(masterMatch) &&
                          (masterMatch?.status === 'exact' ||
                            masterMatch?.status === 'high_confidence');
                        const isFlagged =
                          masterUncertain ||
                          activeRecord.unreadableFields.includes(sp.key) ||
                          conf === 'unreadable' ||
                          conf === 'low';

                        const masterOpts = getMasterOptionsForKey(sp.masterKey);
                        const masterVal = sp.masterIdKey
                          ? String(activeRecord.fields[sp.masterIdKey] || '')
                          : String(activeRecord.fields[sp.key] || '');

                        return (
                          <div
                            key={sp.key}
                            className={`p-2.5 rounded-lg border ${
                              isFlagged
                                ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800/70'
                                : masterMatched
                                ? 'bg-emerald-50/35 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                {sp.label}
                              </label>
                              {masterMatched ? (
                                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  Auto-Matched Master
                                </span>
                              ) : masterUncertain ? (
                                <span className="text-[10px] font-semibold text-amber-800 dark:text-amber-400">
                                  Select Master
                                </span>
                              ) : isFlagged ? (
                                <span className="text-[10px] font-semibold text-amber-800 dark:text-amber-400">
                                  Verify / Enter
                                </span>
                              ) : val ? (
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                                  Extracted
                                </span>
                              ) : null}
                            </div>

                            {sp.masterKey && masterOpts.length > 0 ? (
                              <div className="space-y-1.5">
                                <SearchableSelect
                                  compact
                                  allowCustom={Boolean(sp.allowCustom)}
                                  options={masterOpts}
                                  value={masterVal}
                                  onChange={(nextVal) => handleSelectMasterInPreview(sp, nextVal)}
                                  placeholder={
                                    val
                                      ? `OCR read: "${val}" — pick Master...`
                                      : `Select ${sp.label}...`
                                  }
                                />
                                {val && (!masterVal || (masterMatch && masterMatch.label !== val)) && (
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate">
                                    OCR text: &ldquo;{val}&rdquo;
                                  </div>
                                )}
                                {masterMatch?.candidates &&
                                  masterMatch.candidates.length > 0 &&
                                  !masterMatched && (
                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                      {masterMatch.candidates.map((cand, cIdx) => (
                                        <button
                                          key={`${cand.value}-${cIdx}`}
                                          type="button"
                                          onClick={() => handleSelectMasterInPreview(sp, cand.value)}
                                          className="px-2 py-0.5 text-[10px] font-medium rounded border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/80 cursor-pointer truncate max-w-full"
                                          title={`Click to map to ${cand.label}`}
                                        >
                                          Use: {cand.label} ({Math.round(cand.score * 100)}%)
                                        </button>
                                      ))}
                                    </div>
                                  )}
                              </div>
                            ) : (
                              <input
                                type={sp.type || 'text'}
                                step={sp.type === 'number' ? 'any' : undefined}
                                value={val}
                                onChange={(e) => updateField(sp.key, e.target.value)}
                                placeholder={isFlagged ? 'Enter manually...' : ''}
                                className={`w-full px-2.5 py-1.5 text-xs rounded border bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-600 ${
                                  isFlagged ? 'border-amber-400 dark:border-amber-600' : 'border-slate-300 dark:border-slate-700'
                                }`}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Purchase Bill Multi-Line Items Preview/Edit */}
                    {module === 'purchase_bill' && Array.isArray(activeRecord.fields.items) && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Extracted Line Items ({activeRecord.fields.items.length})
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-slate-50/60 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                              <tr>
                                <th className="py-1.5 px-2">Item</th>
                                <th className="py-1.5 px-2 w-20">HSN</th>
                                <th className="py-1.5 px-2 w-16 text-right">Qty</th>
                                <th className="py-1.5 px-2 w-24 text-right">Rate (₹)</th>
                                <th className="py-1.5 px-2 w-16 text-right">GST %</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 [&_input]:bg-white [&_input]:dark:bg-slate-950 [&_input]:text-slate-900 [&_input]:dark:text-slate-100 [&_input]:border-slate-300 [&_input]:dark:border-slate-700">
                              {activeRecord.fields.items.map((it: any, idx: number) => (
                                <tr key={idx}>
                                  <td className="p-1">
                                    <input
                                      value={it.itemDescription || ''}
                                      onChange={(e) =>
                                        updatePurchaseItem(idx, { itemDescription: e.target.value })
                                      }
                                      className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                                    />
                                  </td>
                                  <td className="p-1">
                                    <input
                                      value={it.hsnCode || ''}
                                      onChange={(e) =>
                                        updatePurchaseItem(idx, { hsnCode: e.target.value })
                                      }
                                      className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                                    />
                                  </td>
                                  <td className="p-1">
                                    <input
                                      type="number"
                                      step="any"
                                      value={it.quantity ?? 1}
                                      onChange={(e) =>
                                        updatePurchaseItem(idx, { quantity: e.target.value })
                                      }
                                      className="w-full px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded"
                                    />
                                  </td>
                                  <td className="p-1">
                                    <input
                                      type="number"
                                      step="any"
                                      value={it.rate ?? 0}
                                      onChange={(e) =>
                                        updatePurchaseItem(idx, { rate: e.target.value })
                                      }
                                      className="w-full px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded"
                                    />
                                  </td>
                                  <td className="p-1">
                                    <input
                                      type="number"
                                      step="any"
                                      value={it.gstRate ?? 18}
                                      onChange={(e) =>
                                        updatePurchaseItem(idx, { gstRate: e.target.value })
                                      }
                                      className="w-full px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded"
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Explicit confirmation checkbox when warnings or uncertain items exist */}
                    {activeRecord.needsConfirmation && (
                      <label className="flex items-center gap-2 p-2.5 rounded-lg border border-amber-300 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/30 text-xs font-medium text-amber-950 dark:text-amber-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(confirmedMap[activeIdx])}
                          onChange={(e) =>
                            setConfirmedMap((prev) => ({ ...prev, [activeIdx]: e.target.checked }))
                          }
                          className="w-4 h-4 accent-indigo-600"
                        />
                        <span>
                          I have verified the highlighted fields and Master selections for Record #{activeIdx + 1}.
                        </span>
                      </label>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer actions when reviewing records */}
        {records.length > 0 && activeRecord && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {records.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={activeIdx === 0}
                    onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={activeIdx >= records.length - 1}
                    onClick={() => setActiveIdx((i) => Math.min(records.length - 1, i + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleApplyCurrent(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 whitespace-nowrap cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Confirm &amp; Populate Entry</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
