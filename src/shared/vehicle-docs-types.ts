export interface DefaultVehicleDocTypeDef {
  code: string;
  name: string;
  sortOrder: number;
}

export const DEFAULT_VEHICLE_DOCUMENT_TYPES: DefaultVehicleDocTypeDef[] = [
  { code: 'puc', name: 'PUC', sortOrder: 1 },
  { code: 'national_permit', name: 'National Permit', sortOrder: 2 },
  { code: 'gujarat_permit', name: 'Gujarat Permit', sortOrder: 3 },
  { code: 'insurance', name: 'Insurance', sortOrder: 4 },
  { code: 'fitness', name: 'Fitness', sortOrder: 5 },
  { code: 'fire_certificate', name: 'Fire Certificate', sortOrder: 6 },
  { code: 'form_9_explosive', name: 'Form 9 Explosive', sortOrder: 7 },
  { code: 'rule_18', name: 'Rule 18', sortOrder: 8 },
  { code: 'rule_19', name: 'Rule 19', sortOrder: 9 },
  { code: 'deepak_suraksha', name: 'Deepak Suraksha', sortOrder: 10 },
  { code: 'calibration', name: 'Calibration', sortOrder: 11 },
];

export const INSURANCE_TYPE_OPTIONS = [
  'Comprehensive',
  'Third Party',
  'Self',
  'Zero Depreciation',
  'Commercial Tanker Package',
] as const;

export const GENERAL_VEHICLE_DOC_CATEGORIES = [
  'RC Book',
  'Tanker Calibration Chart',
  'Chassis / Invoice Copy',
  'FASTag Document',
  'Hypothecation / Finance NOC',
  'Other Vehicle Document',
] as const;

export type DocExpiryStatus = 'expired' | 'expiring_soon' | 'valid' | 'not_set';

export interface VehicleDocumentTypeItem {
  id: number;
  code: string;
  name: string;
  sortOrder: number;
  isDefault: boolean;
  isActive: boolean;
}

export interface VehicleAttachmentMeta {
  id: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  docCategory: string;
  createdAt: string;
}

export interface VehicleDocExpiryRow {
  id: number | null; // null if not yet saved in vehicle_documents
  documentTypeId: number;
  documentType: string; // code slug
  documentName: string;
  agency: string;
  renewalAmount: string;
  startDate: string;
  expiryDate: string;
  expiryKm: string;
  expiryHours: string;
  description: string;
  attachmentDocId: number | null;
  attachment: VehicleAttachmentMeta | null;
  daysRemaining: number | null;
  status: DocExpiryStatus;
}

export interface VehicleInsuranceDetails {
  insuranceType: string;
  idvInsurance: string;
  insurancePolicyNumber: string;
  insuranceCompany: string;
}

export interface VehicleDocsWorkspaceResponse {
  vehicle: {
    id: number;
    registrationNumber: string;
    vehicleType: string;
    ownerName: string;
  };
  insurance: VehicleInsuranceDetails;
  rows: VehicleDocExpiryRow[];
  generalFiles: VehicleAttachmentMeta[];
  allTypes: VehicleDocumentTypeItem[];
}

export interface VehicleDocExpiryAlertItem {
  vehicleId: number;
  registrationNumber: string;
  vehicleType: string;
  documentId: number | null;
  documentTypeId: number | null;
  documentName: string;
  agency: string;
  expiryDate: string;
  daysRemaining: number;
  renewalAmount: number;
  severity: 'expired' | 'urgent_15' | 'warning_30';
  attachmentDocId: number | null;
}

export interface VehicleDocExpiryAlertsResponse {
  expiredCount: number;
  expiring15Count: number; // 0 to 15 days
  expiring30Count: number; // 16 to 30 days
  totalUrgentCount: number;
  alerts: VehicleDocExpiryAlertItem[];
}

export interface VehicleDocExpiryReportRow {
  rowKey: string;
  vehicleId: number;
  registrationNumber: string;
  vehicleType: string;
  ownershipType: string;
  documentId: number | null;
  documentTypeId: number | null;
  documentType: string;
  documentName: string;
  agency: string;
  startDate: string;
  expiryDate: string;
  expiryKm: string;
  expiryHours: string;
  renewalAmount: number;
  description: string;
  daysRemaining: number | null;
  status: DocExpiryStatus;
  attachmentDocId: number | null;
  attachmentFileName: string | null;
  attachmentMimeType: string | null;
}

export interface VehicleDocExpiryReportResponse {
  summary: {
    totalTracked: number;
    expiredCount: number;
    expiring15Count: number;
    expiring30Count: number;
    expiringSoonCount: number;
    validCount: number;
    totalRenewalAmount: number;
    withPdfCount: number;
  };
  vehicles: Array<{ id: number; registrationNumber: string; vehicleType: string }>;
  documentTypes: VehicleDocumentTypeItem[];
  rows: VehicleDocExpiryReportRow[];
}

export function computeDocExpiryInfo(expiryDate: string | null | undefined): {
  daysRemaining: number | null;
  status: DocExpiryStatus;
} {
  const clean = (expiryDate || '').trim();
  if (!clean) return { daysRemaining: null, status: 'not_set' };
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return { daysRemaining: null, status: 'not_set' };
  const target = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(target.getTime())) return { daysRemaining: null, status: 'not_set' };

  const now = new Date();
  const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - todayLocal.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return { daysRemaining: diffDays, status: 'expired' };
  if (diffDays <= 30) return { daysRemaining: diffDays, status: 'expiring_soon' };
  return { daysRemaining: diffDays, status: 'valid' };
}

export function slugifyDocTypeCode(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}
