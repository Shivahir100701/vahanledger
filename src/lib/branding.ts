import { apiRequest } from './api';

export interface CompanyBrandingAssets {
  logoUrl?: string;
  letterheadHeaderUrl?: string;
  letterheadLrUrl?: string;
  letterheadFooterUrl?: string;
  signatureUrl?: string;
  signatureLrUrl?: string;
  watermarkUrl?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  bankBranch?: string;
}

const STORAGE_PREFIX = 'vahanledger_company_branding_';
const dbBrandingCache = new Map<number, CompanyBrandingAssets>();

function normalizeAssets(raw: unknown): CompanyBrandingAssets {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const out: CompanyBrandingAssets = {};
  const keys: Array<keyof CompanyBrandingAssets> = [
    'logoUrl',
    'letterheadHeaderUrl',
    'letterheadLrUrl',
    'letterheadFooterUrl',
    'signatureUrl',
    'signatureLrUrl',
    'watermarkUrl',
    'bankName',
    'bankAccountNo',
    'bankIfsc',
    'bankBranch',
  ];
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim().length > 0) {
      out[k] = v.trim();
    }
  }
  return out;
}

/**
 * Hydrate the in-memory branding store directly from PostgreSQL (companies.branding_assets)
 * so all print views, PDFs, headers, and custom modules show identical multi-device branding.
 */
export function hydrateCompanyBrandingCache(
  companyId: number,
  serverAssets: Record<string, unknown> | CompanyBrandingAssets | null | undefined
): CompanyBrandingAssets {
  const normalized = normalizeAssets(serverAssets);
  dbBrandingCache.set(companyId, normalized);
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${companyId}`, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota issues; DB cache is authoritative
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('company_branding_updated', { detail: { companyId } }));
  }
  return normalized;
}

export function getCompanyBranding(companyId: number): CompanyBrandingAssets {
  if (dbBrandingCache.has(companyId)) {
    return dbBrandingCache.get(companyId) || {};
  }
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${companyId}`);
    if (!raw) return {};
    return normalizeAssets(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveCompanyBranding(companyId: number, assets: CompanyBrandingAssets): void {
  const normalized = normalizeAssets(assets);
  dbBrandingCache.set(companyId, normalized);
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${companyId}`, JSON.stringify(normalized));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('company_branding_updated', { detail: { companyId } }));
    }
  } catch (err) {
    console.error('Failed to update local branding cache:', err);
  }
}

/**
 * Persist company branding assets to PostgreSQL (multi-device cloud persistence)
 * and immediately refresh local listeners.
 */
export async function saveCompanyBrandingToServer(
  companyId: number,
  assets: CompanyBrandingAssets
): Promise<CompanyBrandingAssets> {
  const normalized = normalizeAssets(assets);
  const res = await apiRequest<{ id: number; brandingAssets: CompanyBrandingAssets }>(
    `/api/companies/${companyId}/branding`,
    {
      method: 'PUT',
      body: { brandingAssets: normalized },
      companyIdOverride: companyId,
    }
  );
  return hydrateCompanyBrandingCache(companyId, res.brandingAssets || normalized);
}
