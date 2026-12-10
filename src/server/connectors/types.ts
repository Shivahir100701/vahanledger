import crypto from 'crypto';
import ExcelJS from 'exceljs';

export type ConnectorMode = 'MOCK' | 'LIVE' | 'CSV_ONLY';
export type ProviderType = 'gps' | 'hdfc_fastag' | 'bpcl_smartfleet';

export interface ConnectorEnvReadiness {
  providerType: ProviderType;
  liveReady: boolean;
  configuredEnvVars: string[];
  missingEnvVars: string[];
  securityNotes: string;
}

export interface GpsPositionInput {
  vehicleId: number;
  lrId?: number | null;
  externalEventId: string;
  latitude: number;
  longitude: number;
  speedKmph: number;
  ignitionOn: boolean;
  heading?: number;
  odometerKm?: number | null;
  eventType: 'ping' | 'start' | 'stop' | 'geofence_enter' | 'geofence_exit';
  geofenceName?: string | null;
  geofenceType?: 'loading' | 'unloading' | 'hub' | null;
  waitingMinutes?: number;
  recordedAt: Date;
  sourceMode: 'MOCK' | 'LIVE';
  rawPayload?: Record<string, unknown>;
}

export interface GpsProviderAdapter {
  readonly providerName: string;
  readonly mode: 'MOCK' | 'LIVE';
  getReadiness(): ConnectorEnvReadiness;
  fetchPositionsForCompany(params: {
    companyId: number;
    vehicleId?: number;
    lrId?: number;
    since?: Date;
    until?: Date;
    injectDeviationKm?: number;
    extraDistanceFactor?: number;
  }): Promise<GpsPositionInput[]>;
}

export interface FastagTransactionInput {
  vehicleRegRaw: string;
  tagId?: string | null;
  tollPlazaName: string;
  tollPlazaLat?: number | null;
  tollPlazaLng?: number | null;
  laneDirection?: string | null;
  txnTimestamp: Date;
  amount: number;
  externalTxnId: string;
  sourceMode: 'MOCK' | 'CSV_IMPORT' | 'LIVE';
  rawPayload?: Record<string, unknown>;
}

export interface HdfcFastagAdapter {
  readonly providerName: string;
  readonly mode: ConnectorMode;
  getReadiness(): ConnectorEnvReadiness;
  fetchTransactions(params: {
    companyId: number;
    fromDate: string;
    toDate: string;
  }): Promise<FastagTransactionInput[]>;
}

export interface BpclTransactionInput {
  vehicleRegRaw: string;
  driverNameRaw?: string | null;
  cardNumber?: string | null;
  fuelStationName: string;
  stationCity?: string | null;
  stationLat?: number | null;
  stationLng?: number | null;
  txnTimestamp: Date;
  quantityLitres: number;
  ratePerLitre: number;
  totalAmount: number;
  externalTxnId: string;
  sourceMode: 'MOCK' | 'CSV_IMPORT' | 'LIVE';
  rawPayload?: Record<string, unknown>;
}

export interface BpclSmartFleetAdapter {
  readonly providerName: string;
  readonly mode: ConnectorMode;
  getReadiness(): ConnectorEnvReadiness;
  fetchTransactions(params: {
    companyId: number;
    fromDate: string;
    toDate: string;
  }): Promise<BpclTransactionInput[]>;
}

// ==================== SHARED HELPERS ====================

export function normalizeVehicleReg(raw: string | null | undefined): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function sanitizeCsvValue(raw: unknown): string {
  const str = String(raw ?? '').trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function parseNumericCell(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw ?? '')
    .replace(/[₹,\s]/g, '')
    .replace(/INR/gi, '')
    .trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseFlexibleTimestamp(raw: unknown): Date | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 25000 && raw < 80000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const fracDay = raw - Math.floor(raw);
    return new Date(Math.round((utcDays * 86400 + fracDay * 86400) * 1000));
  }
  const str = String(raw ?? '').trim();
  if (!str) return null;

  // ISO-like YYYY-MM-DD[ T]HH:mm[:ss]
  const isoMatch = str.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (isoMatch) {
    const [, y, m, d, hh = '12', mm = '00', ss = '00'] = isoMatch;
    const dt = new Date(
      `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:${ss}+05:30`
    );
    if (!Number.isNaN(dt.getTime())) return dt;
  }

  // Indian DD-MM-YYYY or DD/MM/YYYY [HH:mm[:ss]] [AM/PM]
  const dmyMatch = str.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i
  );
  if (dmyMatch) {
    const [, d, m, y, rawHh = '12', mm = '00', ss = '00', ampm] = dmyMatch;
    let hh = Number(rawHh);
    if (ampm) {
      const upper = ampm.toUpperCase();
      if (upper === 'PM' && hh < 12) hh += 12;
      if (upper === 'AM' && hh === 12) hh = 0;
    }
    const dt = new Date(
      `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${String(hh).padStart(2, '0')}:${mm}:${ss}+05:30`
    );
    if (!Number.isNaN(dt.getTime())) return dt;
  }

  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

// RFC-4180 compliant CSV line parser
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

export async function parseTabularFile(params: {
  fileName: string;
  fileBase64?: string;
  csvText?: string;
}): Promise<Array<Record<string, unknown>>> {
  const lower = (params.fileName || '').toLowerCase();
  if (params.csvText && !lower.endsWith('.xlsx')) {
    const matrix = parseCsvRows(params.csvText);
    if (matrix.length < 2) return [];
    const headers = matrix[0].map((h) => h.trim());
    return matrix.slice(1).map((cols) => {
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = cols[idx] ?? '';
      });
      return obj;
    });
  }

  if (!params.fileBase64) return [];
  const cleanB64 = params.fileBase64.includes(',')
    ? params.fileBase64.split(',')[1]
    : params.fileBase64;
  const buf = Buffer.from(cleanB64, 'base64');

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const matrix = parseCsvRows(buf.toString('utf8'));
    if (matrix.length < 2) return [];
    const headers = matrix[0].map((h) => h.trim());
    return matrix.slice(1).map((cols) => {
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = cols[idx] ?? '';
      });
      return obj;
    });
  }

  // Parse .xlsx via ExcelJS
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buf as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  let headerRowIdx = 1;
  let headers: string[] = [];
  for (let r = 1; r <= Math.min(10, sheet.rowCount); r++) {
    const values = sheet.getRow(r).values as unknown[];
    const nonEmpty = values.slice(1).map((v) => String(v ?? '').trim());
    if (nonEmpty.filter(Boolean).length >= 3) {
      headerRowIdx = r;
      headers = nonEmpty;
      break;
    }
  }
  if (headers.length === 0) return [];

  const records: Array<Record<string, unknown>> = [];
  for (let r = headerRowIdx + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const cellVal = row.getCell(idx + 1).value;
      const unwrapped =
        cellVal && typeof cellVal === 'object' && 'result' in cellVal
          ? (cellVal as { result: unknown }).result
          : cellVal && typeof cellVal === 'object' && 'text' in cellVal
            ? (cellVal as { text: unknown }).text
            : cellVal;
      if (unwrapped !== null && unwrapped !== undefined && String(unwrapped).trim() !== '') {
        hasValue = true;
      }
      obj[h] = unwrapped ?? '';
    });
    if (hasValue) records.push(obj);
  }
  return records;
}

// ==================== BACKEND-ONLY CREDENTIAL ENCRYPTION ====================

function deriveEncryptionKey(): Buffer | null {
  const raw = (process.env.INTEGRATION_ENCRYPTION_KEY || '').trim();
  if (!raw || raw.length < 16) return null;
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptConnectorCredentials(payload: Record<string, unknown>): string {
  const key = deriveEncryptionKey();
  if (!key) {
    throw new Error(
      'INTEGRATION_ENCRYPTION_KEY (min 16 chars) must be configured in backend environment variables to store encrypted credentials.'
    );
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${ciphertext.toString('base64')}`;
}

export function decryptConnectorCredentials(encoded: string): Record<string, unknown> | null {
  const key = deriveEncryptionKey();
  if (!key || !encoded) return null;
  const parts = encoded.split('.');
  if (parts.length !== 3) return null;
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plain) as Record<string, unknown>;
}
