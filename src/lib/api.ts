import { auth } from './firebase';

let activeCompanyIdMemory: number | null = null;

export function setApiCompanyId(companyId: number | null) {
  activeCompanyIdMemory = companyId;
}

export function getApiCompanyId(): number | null {
  return activeCompanyIdMemory;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    companyIdOverride?: number | null;
  } = {}
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to access VahanLedger ERP.');
  }
  const idToken = await user.getIdToken();

  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
  };

  const cid =
    options.companyIdOverride !== undefined
      ? options.companyIdOverride
      : activeCompanyIdMemory;
  if (cid !== null) {
    headers['X-Company-Id'] = String(cid);
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { error: text || 'Unexpected server response' };
  }

  if (!response.ok) {
    throw new Error(parsed?.error || `Request failed (${response.status})`);
  }

  return parsed as T;
}

export function formatINR(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '₹0';
  const sign = num < 0 ? '-' : '';
  return `${sign}₹${Math.abs(num).toLocaleString('en-IN', {
    maximumFractionDigits: 0,
  })}`;
}

export function formatINRDecimals(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '₹0.00';
  const sign = num < 0 ? '-' : '';
  return `${sign}₹${Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function daysUntilDate(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const target = new Date(dateStr);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  return Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

export interface CsvColumnDef<T = Record<string, unknown>> {
  key?: string;
  label: string;
  value: (row: T) => unknown;
}

const INTERNAL_CSV_KEYS = new Set([
  'companyId',
  'createdBy',
  'updatedAt',
  'ocrExtractedData',
  'attachmentDocId',
  'customFields',
  'changes',
  'isSystemPreset',
  'userId',
]);

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  let str: string;
  if (val instanceof Date) {
    str = val.toISOString().slice(0, 10);
  } else if (typeof val === 'object') {
    str = JSON.stringify(val);
  } else {
    str = String(val);
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatCamelCaseHeader(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function triggerCsvDownload(filename: string, csvContent: string) {
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatCustomFieldCellValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '-';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (Array.isArray(val)) return val.length ? val.join(', ') : '-';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function getCustomFieldCsvValue(
  customFields: Record<string, unknown> | null | undefined,
  key: string
): unknown {
  const val = customFields?.[key];
  if (val === null || val === undefined) return '';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (Array.isArray(val)) return val.join(', ');
  return val;
}

export function exportStructuredCsv<T extends object>(
  filename: string,
  rows: T[],
  columns: CsvColumnDef<T>[],
  customFieldColumns?: Array<{ key: string; label: string }>
) {
  if (!rows.length || !columns.length) return;
  const existingKeys = new Set(columns.map((c) => c.key).filter(Boolean) as string[]);
  const extraCustomCols = (customFieldColumns || [])
    .filter((cf) => !existingKeys.has(cf.key))
    .map((cf) => ({
      key: cf.key,
      label: cf.label,
      value: (row: T) => {
        const cfObj = (row as { customFields?: Record<string, unknown> | null }).customFields;
        return getCustomFieldCsvValue(cfObj, cf.key);
      },
    }));

  const allCols: CsvColumnDef<T>[] = [...columns, ...extraCustomCols];

  const headers = allCols.map((c) => escapeCsvCell(c.label)).join(',');
  const lines = rows.map((row) =>
    allCols.map((c) => escapeCsvCell(c.value(row))).join(',')
  );
  triggerCsvDownload(filename, [headers, ...lines].join('\n'));
}

export function exportToCsv(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const rawKeys = Object.keys(rows[0]).filter((k) => !INTERNAL_CSV_KEYS.has(k));
  const columns: CsvColumnDef<Record<string, unknown>>[] = rawKeys.map((k) => ({
    key: k,
    label: formatCamelCaseHeader(k),
    value: (row) => row[k],
  }));
  exportStructuredCsv(filename, rows, columns);
}
