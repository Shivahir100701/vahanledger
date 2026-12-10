import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Loader2,
  Paperclip,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  computeDocExpiryInfo,
  GENERAL_VEHICLE_DOC_CATEGORIES,
  INSURANCE_TYPE_OPTIONS,
  VehicleAttachmentMeta,
  VehicleDocExpiryRow,
  VehicleDocsWorkspaceResponse,
  VehicleInsuranceDetails,
} from '../../shared/vehicle-docs-types';
import {
  downloadVehicleDocFile,
  formatFileSize,
  VehicleDocPreviewModal,
} from './VehicleDocPreviewModal';
import { VehicleDocTypesModal } from './VehicleDocTypesModal';

const ALLOWED_ACCEPT = '.pdf,application/pdf,image/png,image/jpeg,image/webp';
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function VehicleDocsExpiryTab({
  vehicleId,
  canWrite,
  onSaved,
}: {
  vehicleId: number;
  canWrite: boolean;
  onSaved?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<VehicleDocExpiryRow[]>([]);
  const [insurance, setInsurance] = useState<VehicleInsuranceDetails>({
    insuranceType: '',
    idvInsurance: '',
    insurancePolicyNumber: '',
    insuranceCompany: '',
  });
  const [generalFiles, setGeneralFiles] = useState<VehicleAttachmentMeta[]>([]);
  const [generalCategory, setGeneralCategory] = useState<string>(GENERAL_VEHICLE_DOC_CATEGORIES[0]);

  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<number | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ id: number; title: string } | null>(null);
  const [manageTypesOpen, setManageTypesOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const generalFileInputRef = useRef<HTMLInputElement | null>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiRequest<VehicleDocsWorkspaceResponse>(
        `/api/vehicle-docs/vehicles/${vehicleId}`
      );
      setRows(res.rows);
      setInsurance(res.insurance);
      setGeneralFiles(res.generalFiles);
    } catch (err: any) {
      setError(err?.message || 'Failed to load vehicle document expiry details');
    } finally {
      setLoading(false);
    }
  }, [vehicleId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Live computed summary counts as user edits dates
  const liveSummary = useMemo(() => {
    let expired = 0;
    let expiringSoon = 0;
    let valid = 0;
    let attached = 0;
    for (const r of rows) {
      const info = computeDocExpiryInfo(r.expiryDate);
      if (info.status === 'expired') expired++;
      else if (info.status === 'expiring_soon') expiringSoon++;
      else if (info.status === 'valid') valid++;
      if (r.attachmentDocId) attached++;
    }
    return { expired, expiringSoon, valid, attached };
  }, [rows]);

  const updateRowField = (
    docTypeId: number,
    field: keyof VehicleDocExpiryRow,
    value: string
  ) => {
    setNotice(null);
    setRows((prev) =>
      prev.map((row) => {
        if (row.documentTypeId !== docTypeId) return row;
        const next = { ...row, [field]: value };
        if (field === 'expiryDate') {
          const info = computeDocExpiryInfo(value);
          next.daysRemaining = info.daysRemaining;
          next.status = info.status;
        }
        return next;
      })
    );
  };

  const handleUploadRowFile = async (row: VehicleDocExpiryRow, file: File) => {
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('File exceeds the 8 MB limit. Please upload a smaller PDF or image.');
      return;
    }
    const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : '');
    if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
      setError('Only PDF, PNG, JPEG, and WebP files are supported.');
      return;
    }

    const key = `row-${row.documentTypeId}`;
    try {
      setUploadingKey(key);
      setError(null);
      setNotice(null);
      const dataBase64 = await readFileAsDataUrl(file);
      const res = await apiRequest<{
        vehicleDocId: number | null;
        attachment: VehicleAttachmentMeta;
      }>(`/api/vehicle-docs/vehicles/${vehicleId}/files`, {
        method: 'POST',
        body: {
          scope: 'doc_expiry',
          documentTypeId: row.documentTypeId,
          docCategory: row.documentName,
          fileName: file.name,
          mimeType: mime,
          dataBase64,
        },
      });

      setRows((prev) =>
        prev.map((r) =>
          r.documentTypeId === row.documentTypeId
            ? {
                ...r,
                id: res.vehicleDocId ?? r.id,
                attachmentDocId: res.attachment.id,
                attachment: res.attachment,
              }
            : r
        )
      );
      setNotice(`Uploaded "${res.attachment.fileName}" for ${row.documentName} and saved permanently.`);
    } catch (err: any) {
      setError(err?.message || 'File upload failed');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleUploadGeneralFile = async (file: File) => {
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('File exceeds the 8 MB limit.');
      return;
    }
    const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : '');
    if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
      setError('Only PDF, PNG, JPEG, and WebP files are supported.');
      return;
    }
    try {
      setUploadingKey('general');
      setError(null);
      setNotice(null);
      const dataBase64 = await readFileAsDataUrl(file);
      const res = await apiRequest<{ attachment: VehicleAttachmentMeta }>(
        `/api/vehicle-docs/vehicles/${vehicleId}/files`,
        {
          method: 'POST',
          body: {
            scope: 'general',
            docCategory: generalCategory,
            fileName: file.name,
            mimeType: mime,
            dataBase64,
          },
        }
      );
      setGeneralFiles((prev) => [res.attachment, ...prev]);
      setNotice(`Uploaded "${res.attachment.fileName}" (${generalCategory}) permanently.`);
    } catch (err: any) {
      setError(err?.message || 'General document upload failed');
    } finally {
      setUploadingKey(null);
      if (generalFileInputRef.current) generalFileInputRef.current.value = '';
    }
  };

  const handleDeleteAttachment = async (docId: number, rowDocTypeId?: number) => {
    try {
      setDeletingDocId(docId);
      setError(null);
      setNotice(null);
      await apiRequest(`/api/vehicle-docs/files/${docId}`, { method: 'DELETE' });
      if (rowDocTypeId !== undefined) {
        setRows((prev) =>
          prev.map((r) =>
            r.documentTypeId === rowDocTypeId
              ? { ...r, attachmentDocId: null, attachment: null }
              : r
          )
        );
      } else {
        setGeneralFiles((prev) => prev.filter((f) => f.id !== docId));
      }
      setNotice('Attachment removed permanently.');
    } catch (err: any) {
      setError(err?.message || 'Could not remove attachment');
    } finally {
      setDeletingDocId(null);
    }
  };

  const handleSaveAll = async () => {
    try {
      setSaving(true);
      setError(null);
      setNotice(null);
      await apiRequest(`/api/vehicle-docs/vehicles/${vehicleId}`, {
        method: 'PUT',
        body: {
          rows: rows.map((r) => ({
            id: r.id,
            documentTypeId: r.documentTypeId,
            documentType: r.documentType,
            documentName: r.documentName,
            agency: r.agency,
            renewalAmount: r.renewalAmount,
            startDate: r.startDate,
            expiryDate: r.expiryDate,
            expiryKm: r.expiryKm,
            expiryHours: r.expiryHours,
            description: r.description,
            attachmentDocId: r.attachmentDocId,
          })),
          insurance,
        },
      });
      await loadWorkspace();
      onSaved?.();
      setNotice('All Docs. Expiry records and Insurance details saved permanently to the database.');
    } catch (err: any) {
      setError(err?.message || 'Could not save Docs. Expiry details');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading vehicle document expiry register...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Status Strip + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70">
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-red-500 inline-block" />
            <span className="font-sans text-slate-600 dark:text-slate-400">Expired:</span>
            <span className="font-bold text-red-700 dark:text-red-400">{liveSummary.expired}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
            <span className="font-sans text-slate-600 dark:text-slate-400">Expiring ≤ 30d:</span>
            <span className="font-bold text-amber-700 dark:text-amber-400">{liveSummary.expiringSoon}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
            <span className="font-sans text-slate-600 dark:text-slate-400">Valid:</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400">{liveSummary.valid}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Paperclip className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="font-sans text-slate-600 dark:text-slate-400">PDFs/Files:</span>
            <span className="font-bold text-slate-900 dark:text-slate-100">{liveSummary.attached}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={() => setManageTypesOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Manage Document Types</span>
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveAll()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: 'var(--vl-accent)' }}
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{saving ? 'Saving...' : 'Update / Save'}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* EDITABLE DOCS. EXPIRY TABLE */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-3 min-w-[155px]">Document Name</th>
                <th className="py-2.5 px-2 min-w-[135px]">Agency</th>
                <th className="py-2.5 px-2 min-w-[100px] text-right">Renewal (₹)</th>
                <th className="py-2.5 px-2 min-w-[125px]">Start Date</th>
                <th className="py-2.5 px-2 min-w-[125px]">Expiry Date</th>
                <th className="py-2.5 px-2 min-w-[92px] text-right">Expiry KM</th>
                <th className="py-2.5 px-2 min-w-[88px] text-right">Expiry Hrs</th>
                <th className="py-2.5 px-2 min-w-[155px]">Document Description</th>
                <th className="py-2.5 px-3 min-w-[185px]">Attached File (PDF / Image)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.map((row) => {
                const info = computeDocExpiryInfo(row.expiryDate);
                const rowHighlight =
                  info.status === 'expired'
                    ? 'bg-red-50/90 dark:bg-red-950/35 border-l-4 border-l-red-500'
                    : info.status === 'expiring_soon'
                    ? 'bg-amber-50/90 dark:bg-amber-950/35 border-l-4 border-l-amber-500'
                    : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40';
                const isUploading = uploadingKey === `row-${row.documentTypeId}`;
                const inputCls =
                  'w-full px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-65';

                return (
                  <tr key={row.documentTypeId} className={`transition-colors ${rowHighlight}`}>
                    <td className="py-2 px-3 align-middle">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {row.documentName}
                      </div>
                      {info.status === 'expired' && info.daysRemaining !== null && (
                        <div className="text-[10px] font-mono font-bold text-red-700 dark:text-red-400">
                          Expired {Math.abs(info.daysRemaining)}d ago
                        </div>
                      )}
                      {info.status === 'expiring_soon' && info.daysRemaining !== null && (
                        <div className="text-[10px] font-mono font-bold text-amber-800 dark:text-amber-400">
                          {info.daysRemaining === 0
                            ? 'Expires Today'
                            : `Expiring in ${info.daysRemaining}d`}
                        </div>
                      )}
                      {info.status === 'valid' && info.daysRemaining !== null && (
                        <div className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                          Valid ({info.daysRemaining}d left)
                        </div>
                      )}
                    </td>

                    <td className="py-2 px-2 align-middle">
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={row.agency}
                        onChange={(e) => updateRowField(row.documentTypeId, 'agency', e.target.value)}
                        placeholder="RTO / Insurer / Lab"
                        className={inputCls}
                      />
                    </td>

                    <td className="py-2 px-2 align-middle">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        disabled={!canWrite}
                        value={row.renewalAmount}
                        onChange={(e) =>
                          updateRowField(row.documentTypeId, 'renewalAmount', e.target.value)
                        }
                        placeholder="0.00"
                        className={`${inputCls} text-right font-mono tabular-nums`}
                      />
                    </td>

                    <td className="py-2 px-2 align-middle">
                      <input
                        type="date"
                        disabled={!canWrite}
                        value={row.startDate}
                        onChange={(e) =>
                          updateRowField(row.documentTypeId, 'startDate', e.target.value)
                        }
                        className={`${inputCls} font-mono`}
                      />
                    </td>

                    <td className="py-2 px-2 align-middle">
                      <input
                        type="date"
                        disabled={!canWrite}
                        value={row.expiryDate}
                        onChange={(e) =>
                          updateRowField(row.documentTypeId, 'expiryDate', e.target.value)
                        }
                        className={`${inputCls} font-mono ${
                          info.status === 'expired'
                            ? 'border-red-400 dark:border-red-700 font-bold text-red-800 dark:text-red-300'
                            : info.status === 'expiring_soon'
                            ? 'border-amber-400 dark:border-amber-700 font-bold text-amber-900 dark:text-amber-300'
                            : ''
                        }`}
                      />
                    </td>

                    <td className="py-2 px-2 align-middle">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        disabled={!canWrite}
                        value={row.expiryKm}
                        onChange={(e) =>
                          updateRowField(row.documentTypeId, 'expiryKm', e.target.value)
                        }
                        placeholder="KM"
                        className={`${inputCls} text-right font-mono tabular-nums`}
                      />
                    </td>

                    <td className="py-2 px-2 align-middle">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        disabled={!canWrite}
                        value={row.expiryHours}
                        onChange={(e) =>
                          updateRowField(row.documentTypeId, 'expiryHours', e.target.value)
                        }
                        placeholder="Hrs"
                        className={`${inputCls} text-right font-mono tabular-nums`}
                      />
                    </td>

                    <td className="py-2 px-2 align-middle">
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={row.description}
                        onChange={(e) =>
                          updateRowField(row.documentTypeId, 'description', e.target.value)
                        }
                        placeholder="Cert no. / notes"
                        className={inputCls}
                      />
                    </td>

                    <td className="py-2 px-3 align-middle">
                      {isUploading ? (
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-blue-700 dark:text-blue-400">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Uploading...</span>
                        </div>
                      ) : row.attachment && row.attachmentDocId ? (
                        <div className="space-y-1">
                          <div
                            className="text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate max-w-[165px]"
                            title={`${row.attachment.fileName} (${formatFileSize(row.attachment.sizeBytes)})`}
                          >
                            {row.attachment.fileName}
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewDoc({
                                  id: row.attachmentDocId!,
                                  title: `${row.documentName} — ${row.attachment!.fileName}`,
                                })
                              }
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                              title="Preview PDF / Image"
                            >
                              <Eye className="w-3 h-3" />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void downloadVehicleDocFile(row.attachmentDocId!).catch((err) =>
                                  setError(err?.message || 'Download failed')
                                );
                              }}
                              className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="Download file"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                            {canWrite && (
                              <>
                                <label
                                  className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  title="Replace with renewed PDF / Image"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <input
                                    type="file"
                                    accept={ALLOWED_ACCEPT}
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (f) void handleUploadRowFile(row, f);
                                    }}
                                  />
                                </label>
                                <button
                                  type="button"
                                  disabled={deletingDocId === row.attachmentDocId}
                                  onClick={() =>
                                    void handleDeleteAttachment(
                                      row.attachmentDocId!,
                                      row.documentTypeId
                                    )
                                  }
                                  className="p-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
                                  title="Remove attached file"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ) : canWrite ? (
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer whitespace-nowrap">
                          <Upload className="w-3.5 h-3.5" />
                          <span>Upload PDF/Img</span>
                          <input
                            type="file"
                            accept={ALLOWED_ACCEPT}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) void handleUploadRowFile(row, f);
                            }}
                          />
                        </label>
                      ) : (
                        <span className="text-[11px] text-slate-400">No file</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* INSURANCE DETAILS SECTION (BELOW THE TABLE) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
          <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Insurance Details
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Insurance Type
            </label>
            <select
              disabled={!canWrite}
              value={insurance.insuranceType}
              onChange={(e) => {
                setNotice(null);
                setInsurance((prev) => ({ ...prev, insuranceType: e.target.value }));
              }}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="">-- Select Type --</option>
              {INSURANCE_TYPE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
              {insurance.insuranceType &&
                !INSURANCE_TYPE_OPTIONS.includes(insurance.insuranceType as any) && (
                  <option value={insurance.insuranceType}>{insurance.insuranceType}</option>
                )}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              IDV Insurance (₹)
            </label>
            <input
              type="number"
              min={0}
              step="1000"
              disabled={!canWrite}
              value={insurance.idvInsurance}
              onChange={(e) => {
                setNotice(null);
                setInsurance((prev) => ({ ...prev, idvInsurance: e.target.value }));
              }}
              placeholder="e.g. 2850000"
              className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Insurance Policy No.
            </label>
            <input
              type="text"
              disabled={!canWrite}
              value={insurance.insurancePolicyNumber}
              onChange={(e) => {
                setNotice(null);
                setInsurance((prev) => ({
                  ...prev,
                  insurancePolicyNumber: e.target.value.toUpperCase(),
                }));
              }}
              placeholder="e.g. OG-26-2201-1803-000142"
              className="w-full px-3 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Insurance Company
            </label>
            <input
              type="text"
              disabled={!canWrite}
              value={insurance.insuranceCompany}
              onChange={(e) => {
                setNotice(null);
                setInsurance((prev) => ({ ...prev, insuranceCompany: e.target.value }));
              }}
              placeholder="e.g. New India Assurance / HDFC ERGO"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* GENERAL VEHICLE DOCUMENTS (RC BOOK, CALIBRATION CHART, INVOICE, ETC.) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                General Vehicle Documents (RC Book &amp; Permanent Files)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Upload RC Book, Calibration Charts, Chassis Invoice, or Finance NOC for instant access.
              </p>
            </div>
          </div>

          {canWrite && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={generalCategory}
                onChange={(e) => setGeneralCategory(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {GENERAL_VEHICLE_DOC_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 hover:bg-blue-100 cursor-pointer whitespace-nowrap">
                {uploadingKey === 'general' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Upload File</span>
                <input
                  ref={generalFileInputRef}
                  type="file"
                  accept={ALLOWED_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadGeneralFile(f);
                  }}
                />
              </label>
            </div>
          )}
        </div>

        {generalFiles.length === 0 ? (
          <div className="py-4 text-center text-xs text-slate-400 dark:text-slate-500">
            No general vehicle files (like RC Book) uploaded yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {generalFiles.map((gf) => (
              <div
                key={gf.id}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {gf.docCategory}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate" title={gf.fileName}>
                      {gf.fileName} · {formatFileSize(gf.sizeBytes)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewDoc({ id: gf.id, title: `${gf.docCategory} — ${gf.fileName}` })}
                    className="p-1.5 rounded border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-400 hover:bg-blue-50 cursor-pointer"
                    title="View / Preview"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void downloadVehicleDocFile(gf.id).catch((err) =>
                        setError(err?.message || 'Download failed')
                      );
                    }}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
                    title="Download"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {canWrite && (
                    <button
                      type="button"
                      disabled={deletingDocId === gf.id}
                      onClick={() => void handleDeleteAttachment(gf.id)}
                      className="p-1.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                      title="Delete file"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom Save Bar */}
      {canWrite && (
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveAll()}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: 'var(--vl-accent)' }}
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>{saving ? 'Saving Docs. Expiry...' : 'Update / Save Docs. Expiry'}</span>
          </button>
        </div>
      )}

      {previewDoc && (
        <VehicleDocPreviewModal
          docId={previewDoc.id}
          title={previewDoc.title}
          onClose={() => setPreviewDoc(null)}
        />
      )}

      {manageTypesOpen && (
        <VehicleDocTypesModal
          onClose={() => setManageTypesOpen(false)}
          onChanged={() => void loadWorkspace()}
        />
      )}
    </div>
  );
}
