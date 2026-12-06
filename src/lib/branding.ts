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

export function getCompanyBranding(companyId: number): CompanyBrandingAssets {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${companyId}`);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function saveCompanyBranding(companyId: number, assets: CompanyBrandingAssets): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${companyId}`, JSON.stringify(assets));
    // Dispatch custom event so listeners can update in real-time
    window.dispatchEvent(new CustomEvent('company_branding_updated', { detail: { companyId } }));
  } catch (err) {
    console.error('Failed to save company branding assets to localStorage:', err);
  }
}
