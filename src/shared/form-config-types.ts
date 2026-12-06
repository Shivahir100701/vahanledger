export type ErpFormModuleKey =
  | 'loading'
  | 'unloading'
  | 'lr_entry'
  | 'billing'
  | 'vehicle_master'
  | 'driver_master'
  | 'customer_master'
  | 'supplier_master'
  | 'consignor_consignee'
  | 'freight_rates'
  | 'reference_masters'
  | 'diesel_entry'
  | 'vehicle_expense'
  | 'purchase_bill'
  | 'voucher_entry'
  | 'chart_of_accounts';

export type FieldInputType =
  | 'text'
  | 'number'
  | 'date'
  | 'select'
  | 'searchable_select'
  | 'textarea'
  | 'readonly';

export type FieldAlignment = 'left' | 'center' | 'right';
export type SectionSpacing = 'compact' | 'normal' | 'relaxed';
export type PrintPaperSize = 'A4' | 'A5' | 'custom';
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintBorderStyle = 'solid' | 'dashed' | 'none';
export type PrintFontFamily = 'sans' | 'serif' | 'mono';
export type PrintVariant = 'physical_lr' | 'sectioned_docket' | 'legacy_compact' | 'custom';

export interface FormSectionConfig {
  id: string;
  title: string;
  order: number;
  columns: 1 | 2 | 3 | 4;
  spacing: SectionSpacing;
  visible: boolean;
}

export interface FormFieldConfig {
  key: string;
  label: string;
  defaultLabel: string;
  fieldType: FieldInputType;
  sectionId: string;
  order: number;
  colSpan: 2 | 3 | 4 | 6 | 8 | 9 | 12;
  minHeightPx?: number;
  align: FieldAlignment;
  visible: boolean;
  required: boolean;
  readOnly?: boolean;
  lockedVisible?: boolean;
  lockedRequired?: boolean;
  placeholder?: string;
  options?: string[];
  isCustom?: boolean;
}

export interface EntryLayoutConfig {
  formStyleVariant: 'physical_lr' | 'sectioned_modal' | 'legacy_matrix' | 'standard';
  sections: FormSectionConfig[];
  fields: FormFieldConfig[];
}

export interface ListColumnConfig {
  key: string;
  label: string;
  defaultLabel: string;
  visible: boolean;
  order: number;
  align?: FieldAlignment;
  lockedVisible?: boolean;
  isCustom?: boolean;
}

export interface ListLayoutConfig {
  columns: ListColumnConfig[];
}

export interface PrintFieldConfig {
  key: string;
  label: string;
  sectionId: string;
  order: number;
  colSpan: 3 | 4 | 6 | 8 | 12;
  align: FieldAlignment;
  visible: boolean;
  bold?: boolean;
  lockedVisible?: boolean;
  isCustom?: boolean;
}

export interface PrintSectionConfig {
  id: string;
  title: string;
  order: number;
  columns: 1 | 2 | 3;
  visible: boolean;
}

export interface PrintLayoutConfig {
  variant: PrintVariant;
  paperSize: PrintPaperSize;
  customWidthMm: number;
  customHeightMm: number;
  orientation: PrintOrientation;
  marginsMm: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  paddingPx: number;
  fontSizePt: number;
  fontFamily: PrintFontFamily;
  borderStyle: PrintBorderStyle;
  borderWidthPx: 1 | 2;
  borderColor: string;
  accentColor: string;
  showLogo: boolean;
  showSignature: boolean;
  showReceiverSign: boolean;
  showJurisdictionHeader: boolean;
  documentTitle: string;
  headerSubtitle: string;
  footerNote: string;
  sections: PrintSectionConfig[];
  fields: PrintFieldConfig[];
}

export interface FormLayoutTemplate {
  id: number;
  companyId: number;
  moduleKey: ErpFormModuleKey;
  templateKey: string;
  name: string;
  description: string | null;
  isSystemPreset: boolean;
  isActive: boolean;
  syncEditWithEntry: boolean;
  entryConfig: EntryLayoutConfig;
  editConfig: EntryLayoutConfig;
  printConfig: PrintLayoutConfig;
  listConfig?: ListLayoutConfig;
  createdAt?: string;
  updatedAt?: string;
}

export interface ErpModuleMeta {
  key: ErpFormModuleKey;
  label: string;
  category: 'Operations' | 'Finance' | 'Masters';
  description: string;
  supportsPrintPdf: boolean;
  hasMultiplePresets: boolean;
}

export const ERP_FORM_MODULES: ErpModuleMeta[] = [
  {
    key: 'loading',
    label: 'Loading Register',
    category: 'Operations',
    description: 'Loading Entry, Edit Form, Complete Details View, List Columns, Physical LR Print & PDF Export',
    supportsPrintPdf: true,
    hasMultiplePresets: true,
  },
  {
    key: 'unloading',
    label: 'Unloading Register',
    category: 'Operations',
    description: 'Record Unloading, Shortage Reconciliation Form, List Columns, Unloading Receipt Print & PDF',
    supportsPrintPdf: true,
    hasMultiplePresets: true,
  },
  {
    key: 'lr_entry',
    label: 'LR Entry (Bilty)',
    category: 'Operations',
    description: 'Consignment Note field order, Physical LR layout, Weighbridge fields & Bilty Print',
    supportsPrintPdf: true,
    hasMultiplePresets: true,
  },
  {
    key: 'diesel_entry',
    label: 'Diesel & Fuel Entry',
    category: 'Operations',
    description: 'Fuel Issue Entry Form, Diesel Register Columns & Diesel Slip Print Format',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'vehicle_expense',
    label: 'Vehicle Expense',
    category: 'Operations',
    description: 'Trip & Maintenance Expense Form, Expense List Columns & Voucher Print Format',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'billing',
    label: 'Billing & Freight Invoices',
    category: 'Finance',
    description: 'Generate Tax Invoice Form, Invoice Register Columns & GST Freight Invoice Print Layout',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'purchase_bill',
    label: 'Purchase Bills (Vendor)',
    category: 'Finance',
    description: 'Vendor Purchase Bill Form, GST ITC / TDS Fields & Purchase Register Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'voucher_entry',
    label: 'Double-Entry Vouchers & Day Book',
    category: 'Finance',
    description: 'Payment / Receipt / Journal / Contra Voucher Header Form & Day Book Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'chart_of_accounts',
    label: 'Chart of Accounts & Ledgers',
    category: 'Finance',
    description: 'Create / Edit Ledger Account Modal Fields & Trial Balance / Ledger Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'vehicle_master',
    label: 'Vehicle Master',
    category: 'Masters',
    description: 'Fleet Registration, Compliance Expiries, Capacity, FASTag Form & Fleet Table Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'driver_master',
    label: 'Driver Master',
    category: 'Masters',
    description: 'Driver KYC, S/o Father Name, Licence, Salary Form & Driver Table Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'customer_master',
    label: 'Customer Master',
    category: 'Masters',
    description: 'Billing Customer GSTIN, Credit Limit, Terms Form & Customer List Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'consignor_consignee',
    label: 'Consignor & Consignee Master',
    category: 'Masters',
    description: 'Consignor / Consignee Party Form, Billing Link Fields & Party Register Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'supplier_master',
    label: 'Supplier & Pump Master',
    category: 'Masters',
    description: 'Fuel Pump, Workshop & Tyre Vendor Form & Supplier Table Columns',
    supportsPrintPdf: true,
    hasMultiplePresets: false,
  },
  {
    key: 'freight_rates',
    label: 'Freight & Driver Salary Rates',
    category: 'Masters',
    description: 'Contract Lane Freight & Driver Salary Rate Form & Rate Matrix Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
  {
    key: 'reference_masters',
    label: 'Reference & Station Masters',
    category: 'Masters',
    description: 'Products, Stations, Pumps, Expense Categories Form & Reference List Table Columns',
    supportsPrintPdf: false,
    hasMultiplePresets: false,
  },
];
