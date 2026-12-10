import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';

interface LoadedFilePayload {
  id: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  docCategory: string;
  dataBase64: string;
  createdAt: string;
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const binary = window.atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function downloadVehicleDocFile(
  docId: number,
  endpointPrefix = '/api/vehicle-docs/files'
): Promise<void> {
  const file = await apiRequest<LoadedFilePayload>(`${endpointPrefix}/${docId}`);
  const blob = base64ToBlob(file.dataBase64, file.mimeType);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.fileName || 'vehicle-document';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VehicleDocPreviewModal({
  docId,
  title,
  endpointPrefix = '/api/vehicle-docs/files',
  onClose,
}: {
  docId: number;
  title?: string;
  endpointPrefix?: string;
  onClose: () => void;
}) {
  const [file, setFile] = useState<LoadedFilePayload | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    const loadFile = async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await apiRequest<LoadedFilePayload>(`${endpointPrefix}/${docId}`);
        if (!active) return;
        const blob = base64ToBlob(res.dataBase64, res.mimeType);
        createdUrl = URL.createObjectURL(blob);
        setFile(res);
        setBlobUrl(createdUrl);
      } catch (err: any) {
        if (active) {
          setError(err?.message || 'Failed to load uploaded document.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadFile();

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [docId, endpointPrefix]);

  const handleDownload = () => {
    if (!blobUrl || !file) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = file.fileName || 'document';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const isPdf = file?.mimeType === 'application/pdf';
  const isImage = Boolean(file?.mimeType.startsWith('image/'));

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl h-[86vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {file?.fileName || title || 'Document Preview'}
              </div>
              {file && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  {file.docCategory} · {formatFileSize(file.sizeBytes)} · Uploaded{' '}
                  {new Date(file.createdAt).toLocaleDateString('en-IN')}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {file && blobUrl && (
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              title="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-auto p-3">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading document from secure database storage...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          ) : blobUrl && isPdf ? (
            <iframe
              src={blobUrl}
              title={file?.fileName || 'PDF Document Preview'}
              className="w-full h-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
            />
          ) : blobUrl && isImage ? (
            <img
              src={blobUrl}
              alt={file?.fileName || 'Vehicle document'}
              className="max-w-full max-h-full object-contain rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
            />
          ) : (
            <div className="text-xs text-slate-500">
              Preview unavailable for this file type. Click Download above.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
