import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Eye,
  FileText,
  Loader2,
  Paperclip,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { LrAttachmentItem, LrRegisterRow } from '../../shared/lr-register-types';

interface LrAttachmentsDrawerProps {
  lr: LrRegisterRow;
  canWrite: boolean;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}

const DOC_CATEGORIES = [
  'POD / Signed LR',
  'Loading Weighment Slip',
  'Unloading Weighment Slip',
  'LR Copy / Bilty Scan',
  'Gate Pass / Invoice',
  'Other Document',
];

export function LrAttachmentsDrawer({
  lr,
  canWrite,
  onClose,
  onChanged,
}: LrAttachmentsDrawerProps) {
  const [items, setItems] = useState<LrAttachmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [docCategory, setDocCategory] = useState(DOC_CATEGORIES[0]);
  const [error, setError] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{
    id: number;
    fileName: string;
    mimeType: string;
    dataUrl: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const fetchAttachments = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiRequest<{ attachments: LrAttachmentItem[] }>(
        `/api/operations/lrs/${lr.id}/attachments`
      );
      setItems(res.attachments || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load attachments');
    } finally {
      setLoading(false);
    }
  }, [lr.id]);

  useEffect(() => {
    void fetchAttachments();
  }, [fetchAttachments]);

  const handleOpenPreview = async (docId: number) => {
    try {
      setPreviewLoading(true);
      setError(null);
      const doc = await apiRequest<{
        id: number;
        fileName: string;
        mimeType: string;
        dataUrl: string;
      }>(`/api/operations/documents/${docId}`);
      setPreviewDoc(doc);
    } catch (err: any) {
      setError(err?.message || 'Failed to load document preview');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > 4 * 1024 * 1024) {
          setError(`"${file.name}" exceeds the 4 MB file limit.`);
          continue;
        }
        const dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Failed to read file'));
          reader.readAsDataURL(file);
        });
        await apiRequest(`/api/operations/lrs/${lr.id}/attachments`, {
          method: 'POST',
          body: {
            docCategory,
            fileName: file.name,
            mimeType: file.type || 'image/jpeg',
            dataBase64,
          },
        });
      }
      await fetchAttachments();
      await onChanged();
    } catch (err: any) {
      setError(err?.message || 'Upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleDelete = async (docId: number) => {
    try {
      setError(null);
      await apiRequest(`/api/operations/lrs/${lr.id}/attachments/${docId}`, {
        method: 'DELETE',
      });
      if (previewDoc?.id === docId) setPreviewDoc(null);
      await fetchAttachments();
      await onChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete attachment');
    }
  };

  const formatBytes = (b: number) => {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-slate-950/75 backdrop-blur-xs flex justify-end"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 w-full max-w-xl h-full shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Paperclip className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                Attachments — LR {lr.lrNumber}
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {lr.lrDate} · {lr.vehicleNumber} · {lr.loadingStation} → {lr.destinationStation}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {canWrite && (
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-2.5">
              <div className="font-semibold text-slate-800 dark:text-slate-100">Upload POD, Weighment Slip, or LR Scan</div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={docCategory}
                  onChange={(e) => setDocCategory(e.target.value)}
                  className="flex-1 min-w-[160px] px-2.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                >
                  {DOC_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white font-semibold cursor-pointer whitespace-nowrap">
                  {uploading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{uploading ? 'Uploading...' : 'Attach File(s)'}</span>
                  <input
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp,application/pdf"
                    onChange={(e) => void handleUpload(e)}
                    disabled={uploading}
                    className="hidden"
                  />
                </label>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Supports PNG, JPEG, WebP, and PDF up to 4 MB per file.
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-slate-400">Loading attachments...</div>
          ) : items.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-lg border border-dashed border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
              No attachments uploaded for LR {lr.lrNumber} yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {items.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 flex items-center justify-between gap-3 ${
                    previewDoc?.id === item.id
                      ? 'bg-blue-50/60 dark:bg-blue-950/35'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{item.fileName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 font-mono">
                      <span>{item.docCategory}</span>
                      <span>·</span>
                      <span>{formatBytes(item.sizeBytes)}</span>
                      <span>·</span>
                      <span>{item.createdAt.slice(0, 10)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleOpenPreview(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Preview</span>
                    </button>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(item.id)}
                        className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded-md cursor-pointer"
                        title="Remove attachment"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Inline Document Viewer */}
          {previewLoading && (
            <div className="py-8 text-center text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading preview...</span>
            </div>
          )}
          {previewDoc && !previewLoading && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50 dark:bg-slate-950">
              <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {previewDoc.fileName}
                </span>
                <a
                  href={previewDoc.dataUrl}
                  download={previewDoc.fileName}
                  className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-semibold hover:underline shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
              </div>
              <div className="p-3">
                {previewDoc.mimeType === 'application/pdf' ? (
                  <iframe
                    src={previewDoc.dataUrl}
                    title={previewDoc.fileName}
                    className="w-full h-96 rounded border border-slate-200 dark:border-slate-700 bg-white"
                  />
                ) : (
                  <img
                    src={previewDoc.dataUrl}
                    alt={previewDoc.fileName}
                    className="w-full max-h-96 object-contain rounded border border-slate-200 dark:border-slate-700 bg-white"
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
