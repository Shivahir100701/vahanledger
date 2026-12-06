export type CustomFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'decimal'
  | 'currency'
  | 'date'
  | 'datetime'
  | 'select'
  | 'checkbox'
  | 'lookup';

export type CustomModuleStatus = 'active' | 'inactive' | 'archived';
export type CustomFieldStatus = 'active' | 'archived';

export type CustomSidebarGroup =
  | 'Custom Modules'
  | 'Live Operations'
  | 'Master Management'
  | 'Finance & Accounting'
  | 'Overview'
  | 'Administration';

export type CustomModuleIconKey =
  | 'Layers'
  | 'Disc'
  | 'Wallet'
  | 'CreditCard'
  | 'Wrench'
  | 'Truck'
  | 'Package'
  | 'FileText'
  | 'Shield'
  | 'ClipboardCheck'
  | 'Gauge'
  | 'MapPin';

export type BuiltInLookupSourceKey =
  | 'vehicles'
  | 'drivers'
  | 'customers'
  | 'consignors_consignees'
  | 'suppliers'
  | 'lrs'
  | 'diesel_entries'
  | 'accounts';

export type LookupTargetSource = BuiltInLookupSourceKey | `custom:${string}`;

export interface AutoFillRule {
  sourceField: string;
  targetFieldKey: string;
}

export interface LookupFieldConfig {
  targetSource: LookupTargetSource;
  displayField: string;
  autoFillRules: AutoFillRule[];
}

export interface CustomModuleListColumn {
  key: string;
  label: string;
  visible: boolean;
  order: number;
  lockedVisible?: boolean;
}

export interface CustomModuleListConfig {
  columns: CustomModuleListColumn[];
}

export interface CustomModuleFieldDef {
  id: number;
  companyId: number;
  moduleId: number;
  fieldKey: string;
  label: string;
  fieldType: CustomFieldType;
  placeholder: string | null;
  defaultValue: string | null;
  required: boolean;
  sortOrder: number;
  colSpan: number;
  align: 'left' | 'center' | 'right';
  options: string[];
  lookupConfig: LookupFieldConfig | null;
  showInEntry: boolean;
  showInList: boolean;
  showInPrint: boolean;
  showInCsv: boolean;
  status: CustomFieldStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface CustomModulePermissionSet {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPrint: boolean;
  canExport: boolean;
}

export interface CustomModuleDef {
  id: number;
  companyId: number;
  moduleKey: string;
  name: string;
  pluralName: string;
  description: string | null;
  icon: CustomModuleIconKey | string;
  sidebarGroup: CustomSidebarGroup | string;
  numberPrefix: string;
  nextNumber: number;
  status: CustomModuleStatus;
  listConfig: CustomModuleListConfig | null;
  printConfig: Record<string, unknown> | null;
  fields: CustomModuleFieldDef[];
  permissions?: CustomModulePermissionSet;
  recordCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CustomModuleRecordRow {
  id: number;
  companyId: number;
  moduleId: number;
  recordNumber: string;
  data: Record<string, unknown>;
  resolvedLookups: Record<
    string,
    {
      value: string;
      label: string;
      subLabel?: string;
      missing?: boolean;
    }
  >;
  status: 'active' | 'archived';
  createdBy: number | null;
  updatedBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface LookupSourceOptionMeta {
  sourceKey: LookupTargetSource;
  label: string;
  category: 'Built-in ERP Module' | 'Custom Module';
  displayFields: Array<{ key: string; label: string }>;
  autoFillSourceFields: Array<{ key: string; label: string }>;
}

export interface LookupOptionItem {
  value: string;
  label: string;
  subLabel?: string;
  fields: Record<string, string>;
}

export interface CustomModuleEmployeePermRow {
  userId: number;
  fullName: string;
  email: string;
  role: string;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPrint: boolean;
  canExport: boolean;
}

export interface CustomModuleBlueprintJson {
  format: 'vahanledger-custom-module-v1';
  exportedAt?: string;
  module: {
    moduleKey: string;
    name: string;
    pluralName: string;
    description: string | null;
    icon: string;
    sidebarGroup: string;
    numberPrefix: string;
    nextNumber: number;
  };
  fields: Array<{
    fieldKey: string;
    label: string;
    fieldType: CustomFieldType;
    placeholder?: string | null;
    defaultValue?: string | null;
    required: boolean;
    sortOrder: number;
    colSpan: number;
    align: 'left' | 'center' | 'right';
    options?: string[];
    lookupConfig?: LookupFieldConfig | null;
    showInEntry: boolean;
    showInList: boolean;
    showInPrint: boolean;
    showInCsv: boolean;
    status?: CustomFieldStatus;
  }>;
}

export const CUSTOM_FIELD_TYPE_META: Array<{
  type: CustomFieldType;
  label: string;
  hint: string;
}> = [
  { type: 'text', label: 'Short Text', hint: 'Single-line text, serial no., reference' },
  { type: 'textarea', label: 'Long Text / Notes', hint: 'Multi-line description or remarks' },
  { type: 'number', label: 'Number (Whole)', hint: 'Integer values like odometer KM or count' },
  { type: 'decimal', label: 'Decimal', hint: 'Precision quantities like weight or litres' },
  { type: 'currency', label: 'Currency (₹)', hint: 'INR monetary amounts with formatting' },
  { type: 'date', label: 'Date', hint: 'Calendar date (YYYY-MM-DD)' },
  { type: 'datetime', label: 'Date & Time', hint: 'Timestamp with date and time' },
  { type: 'select', label: 'Dropdown', hint: 'Custom fixed list of choices' },
  { type: 'checkbox', label: 'Yes / No Checkbox', hint: 'Boolean confirmation toggle' },
  { type: 'lookup', label: 'Module Lookup', hint: 'Link to ERP Master, Transaction, or Custom Module' },
];

export const CUSTOM_SIDEBAR_GROUPS: CustomSidebarGroup[] = [
  'Custom Modules',
  'Live Operations',
  'Master Management',
  'Finance & Accounting',
  'Overview',
  'Administration',
];

export const CUSTOM_MODULE_ICON_OPTIONS: Array<{
  key: CustomModuleIconKey;
  label: string;
}> = [
  { key: 'Layers', label: 'Layers' },
  { key: 'Disc', label: 'Tyre / Wheel' },
  { key: 'Wallet', label: 'Wallet / Advance' },
  { key: 'CreditCard', label: 'FASTag / Card' },
  { key: 'Wrench', label: 'Maintenance / Tool' },
  { key: 'Truck', label: 'Truck / Fleet' },
  { key: 'Package', label: 'Cargo / Package' },
  { key: 'FileText', label: 'Register / Document' },
  { key: 'Shield', label: 'Compliance / Permit' },
  { key: 'ClipboardCheck', label: 'Checklist / Audit' },
  { key: 'Gauge', label: 'Odometer / Meter' },
  { key: 'MapPin', label: 'Route / Checkpoint' },
];

export const BUILTIN_LOOKUP_SOURCES: LookupSourceOptionMeta[] = [
  {
    sourceKey: 'vehicles',
    label: 'Vehicles (Vehicle Master)',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'registrationNumber', label: 'Vehicle Registration No.' },
      { key: 'vehicleType', label: 'Vehicle Type' },
      { key: 'ownerName', label: 'Owner Name' },
    ],
    autoFillSourceFields: [
      { key: 'registrationNumber', label: 'Vehicle Registration No.' },
      { key: 'vehicleType', label: 'Vehicle Type' },
      { key: 'ownershipType', label: 'Ownership Type' },
      { key: 'ownerName', label: 'Owner Name' },
      { key: 'capacityMt', label: 'Capacity (MT)' },
      { key: 'fastagId', label: 'FASTag ID' },
      { key: 'fuelType', label: 'Fuel Type' },
      { key: 'status', label: 'Vehicle Status' },
      { key: 'assignedDriverId', label: 'Assigned Driver (Lookup)' },
      { key: 'assignedDriverName', label: 'Assigned Driver Name' },
    ],
  },
  {
    sourceKey: 'drivers',
    label: 'Drivers (Driver Master)',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'fullName', label: 'Driver Full Name (with S/o)' },
      { key: 'licenceNumber', label: 'Driving Licence No.' },
      { key: 'mobile', label: 'Mobile Number' },
    ],
    autoFillSourceFields: [
      { key: 'fullName', label: 'Driver Full Name' },
      { key: 'fatherName', label: "Father's Name" },
      { key: 'mobile', label: 'Mobile Number' },
      { key: 'licenceNumber', label: 'Licence Number' },
      { key: 'salaryType', label: 'Salary Type' },
      { key: 'assignedVehicleId', label: 'Assigned Vehicle (Lookup)' },
      { key: 'assignedVehicleNumber', label: 'Assigned Vehicle Reg. No.' },
      { key: 'status', label: 'Driver Status' },
    ],
  },
  {
    sourceKey: 'customers',
    label: 'Customers (Billing Customers)',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'customerName', label: 'Customer Name' },
      { key: 'companyName', label: 'Company Legal Name' },
      { key: 'gstin', label: 'GSTIN' },
    ],
    autoFillSourceFields: [
      { key: 'customerName', label: 'Customer Name' },
      { key: 'companyName', label: 'Company Name' },
      { key: 'gstin', label: 'GSTIN' },
      { key: 'mobile', label: 'Mobile' },
      { key: 'contactPerson', label: 'Contact Person' },
      { key: 'paymentTermsDays', label: 'Payment Terms (Days)' },
    ],
  },
  {
    sourceKey: 'consignors_consignees',
    label: 'Consignors & Consignees',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'name', label: 'Party Name' },
      { key: 'city', label: 'City' },
      { key: 'gstin', label: 'GSTIN' },
    ],
    autoFillSourceFields: [
      { key: 'name', label: 'Party Name' },
      { key: 'partyType', label: 'Party Type' },
      { key: 'city', label: 'City' },
      { key: 'gstin', label: 'GSTIN' },
      { key: 'mobile', label: 'Mobile' },
      { key: 'address', label: 'Address' },
    ],
  },
  {
    sourceKey: 'suppliers',
    label: 'Suppliers, Pumps & Workshops',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'supplierName', label: 'Supplier Name' },
      { key: 'supplierType', label: 'Supplier Type' },
      { key: 'gstin', label: 'GSTIN' },
    ],
    autoFillSourceFields: [
      { key: 'supplierName', label: 'Supplier Name' },
      { key: 'supplierType', label: 'Supplier Type' },
      { key: 'mobile', label: 'Mobile' },
      { key: 'gstin', label: 'GSTIN' },
      { key: 'address', label: 'Address' },
    ],
  },
  {
    sourceKey: 'lrs',
    label: 'Lorry Receipts (LR / Loading Register)',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'lrNumber', label: 'LR Number' },
      { key: 'routeLabel', label: 'LR No. & Route' },
      { key: 'productName', label: 'Product / Material' },
    ],
    autoFillSourceFields: [
      { key: 'lrNumber', label: 'LR Number' },
      { key: 'lrDate', label: 'LR Date' },
      { key: 'vehicleId', label: 'Vehicle (Lookup)' },
      { key: 'vehicleNumber', label: 'Vehicle Registration No.' },
      { key: 'driverId', label: 'Driver (Lookup)' },
      { key: 'driverName', label: 'Driver Name' },
      { key: 'customerId', label: 'Billing Customer (Lookup)' },
      { key: 'customerName', label: 'Billing Customer Name' },
      { key: 'productName', label: 'Product Name' },
      { key: 'loadingStation', label: 'Loading Station' },
      { key: 'destinationStation', label: 'Destination Station' },
      { key: 'netWeight', label: 'Net Weight (MT)' },
      { key: 'totalFreight', label: 'Total Freight (₹)' },
      { key: 'unloadingStatus', label: 'Unloading Status' },
    ],
  },
  {
    sourceKey: 'diesel_entries',
    label: 'Diesel Register',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'slipLabel', label: 'Slip / Pump & Date' },
      { key: 'invoiceNumber', label: 'Slip / Invoice No.' },
      { key: 'pumpName', label: 'Pump Name' },
    ],
    autoFillSourceFields: [
      { key: 'entryDate', label: 'Entry Date' },
      { key: 'vehicleId', label: 'Vehicle (Lookup)' },
      { key: 'vehicleNumber', label: 'Vehicle Registration No.' },
      { key: 'pumpName', label: 'Pump Name' },
      { key: 'quantityLitres', label: 'Quantity (Litres)' },
      { key: 'ratePerLitre', label: 'Rate per Litre (₹)' },
      { key: 'totalAmount', label: 'Total Amount (₹)' },
      { key: 'invoiceNumber', label: 'Slip / Invoice No.' },
    ],
  },
  {
    sourceKey: 'accounts',
    label: 'Chart of Accounts',
    category: 'Built-in ERP Module',
    displayFields: [
      { key: 'accountName', label: 'Account Name' },
      { key: 'code', label: 'Account Code' },
    ],
    autoFillSourceFields: [
      { key: 'accountName', label: 'Account Name' },
      { key: 'code', label: 'Account Code' },
      { key: 'accountGroup', label: 'Account Group' },
      { key: 'subType', label: 'Sub-Type' },
    ],
  },
];

export interface StarterTemplateDef {
  templateKey: string;
  moduleKey: string;
  name: string;
  pluralName: string;
  description: string;
  icon: CustomModuleIconKey;
  sidebarGroup: CustomSidebarGroup;
  numberPrefix: string;
  fields: CustomModuleBlueprintJson['fields'];
}

export const TRANSPORT_STARTER_TEMPLATES: StarterTemplateDef[] = [
  {
    templateKey: 'tyre_management',
    moduleKey: 'tyre_management',
    name: 'Tyre Management',
    pluralName: 'Tyre Inventory & Fitments',
    description: 'Track tyre serial numbers, vehicle axle fitment, retreading history, odometer mileage, and vendor cost.',
    icon: 'Disc',
    sidebarGroup: 'Live Operations',
    numberPrefix: 'TYR',
    fields: [
      {
        fieldKey: 'fitmentDate',
        label: 'Fitment Date',
        fieldType: 'date',
        required: true,
        sortOrder: 1,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'tyreSerialNo',
        label: 'Tyre Serial No.',
        fieldType: 'text',
        placeholder: 'e.g., APL-90482-IN',
        required: true,
        sortOrder: 2,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'brandModel',
        label: 'Brand & Size',
        fieldType: 'text',
        placeholder: 'e.g., Apollo EnduRace 295/90R20',
        required: true,
        sortOrder: 3,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'vehicleId',
        label: 'Vehicle',
        fieldType: 'lookup',
        required: true,
        sortOrder: 4,
        colSpan: 6,
        align: 'left',
        lookupConfig: {
          targetSource: 'vehicles',
          displayField: 'registrationNumber',
          autoFillRules: [
            { sourceField: 'vehicleType', targetFieldKey: 'vehicleType' },
            { sourceField: 'assignedDriverName', targetFieldKey: 'driverName' },
          ],
        },
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'vehicleType',
        label: 'Vehicle Type',
        fieldType: 'text',
        placeholder: 'Auto-filled from Vehicle',
        required: false,
        sortOrder: 5,
        colSpan: 3,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'driverName',
        label: 'Assigned Driver',
        fieldType: 'text',
        placeholder: 'Auto-filled from Vehicle',
        required: false,
        sortOrder: 6,
        colSpan: 3,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'axlePosition',
        label: 'Axle Position',
        fieldType: 'select',
        options: ['Front Left', 'Front Right', 'Rear Drive Left', 'Rear Drive Right', 'Lift Axle', 'Trailer Axle', 'Spare Stepney'],
        defaultValue: 'Rear Drive Left',
        required: true,
        sortOrder: 7,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'condition',
        label: 'Tyre Condition',
        fieldType: 'select',
        options: ['New', 'Retreaded / Resoled', 'Good', 'Worn Out', 'Scrap'],
        defaultValue: 'New',
        required: true,
        sortOrder: 8,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'odometerKm',
        label: 'Odometer Reading (KM)',
        fieldType: 'number',
        placeholder: 'e.g., 145200',
        required: false,
        sortOrder: 9,
        colSpan: 4,
        align: 'right',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'supplierId',
        label: 'Tyre Vendor',
        fieldType: 'lookup',
        required: false,
        sortOrder: 10,
        colSpan: 6,
        align: 'left',
        lookupConfig: {
          targetSource: 'suppliers',
          displayField: 'supplierName',
          autoFillRules: [],
        },
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'tyreCost',
        label: 'Tyre Cost (₹)',
        fieldType: 'currency',
        placeholder: '0.00',
        required: true,
        sortOrder: 11,
        colSpan: 3,
        align: 'right',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'underWarranty',
        label: 'Under Warranty',
        fieldType: 'checkbox',
        defaultValue: 'true',
        required: false,
        sortOrder: 12,
        colSpan: 3,
        align: 'left',
        showInEntry: true,
        showInList: false,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'remarks',
        label: 'Inspection & Remarks',
        fieldType: 'textarea',
        placeholder: 'Removed tyre serial no., tread depth, or claim remarks',
        required: false,
        sortOrder: 13,
        colSpan: 12,
        align: 'left',
        showInEntry: true,
        showInList: false,
        showInPrint: true,
        showInCsv: true,
      },
    ],
  },
  {
    templateKey: 'trip_advances',
    moduleKey: 'trip_advances',
    name: 'Trip Advances',
    pluralName: 'Trip Cash & Driver Advances',
    description: 'Record driver trip advances linked directly to an LR with automatic vehicle, driver, and route fill.',
    icon: 'Wallet',
    sidebarGroup: 'Live Operations',
    numberPrefix: 'ADV',
    fields: [
      {
        fieldKey: 'advanceDate',
        label: 'Advance Date',
        fieldType: 'date',
        required: true,
        sortOrder: 1,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'lrId',
        label: 'LR / Trip Reference',
        fieldType: 'lookup',
        required: true,
        sortOrder: 2,
        colSpan: 8,
        align: 'left',
        lookupConfig: {
          targetSource: 'lrs',
          displayField: 'routeLabel',
          autoFillRules: [
            { sourceField: 'vehicleNumber', targetFieldKey: 'vehicleNumber' },
            { sourceField: 'driverName', targetFieldKey: 'driverName' },
            { sourceField: 'customerName', targetFieldKey: 'customerName' },
          ],
        },
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'vehicleNumber',
        label: 'Vehicle No.',
        fieldType: 'text',
        placeholder: 'Auto-filled from LR',
        required: false,
        sortOrder: 3,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'driverName',
        label: 'Driver Name',
        fieldType: 'text',
        placeholder: 'Auto-filled from LR',
        required: false,
        sortOrder: 4,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'customerName',
        label: 'Party / Customer',
        fieldType: 'text',
        placeholder: 'Auto-filled from LR',
        required: false,
        sortOrder: 5,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: false,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'amount',
        label: 'Advance Amount (₹)',
        fieldType: 'currency',
        required: true,
        sortOrder: 6,
        colSpan: 4,
        align: 'right',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'paymentMode',
        label: 'Payment Mode',
        fieldType: 'select',
        options: ['Cash', 'UPI / PhonePe / GPay', 'Bank NEFT / IMPS', 'Petro Card'],
        defaultValue: 'Cash',
        required: true,
        sortOrder: 7,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'settlementStatus',
        label: 'Settlement Status',
        fieldType: 'select',
        options: ['Open', 'Settled', 'Adjusted in Driver Salary'],
        defaultValue: 'Open',
        required: true,
        sortOrder: 8,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'notes',
        label: 'Purpose / Notes',
        fieldType: 'textarea',
        placeholder: 'Bata, border pass, weighbridge, loading labour...',
        required: false,
        sortOrder: 9,
        colSpan: 12,
        align: 'left',
        showInEntry: true,
        showInList: false,
        showInPrint: true,
        showInCsv: true,
      },
    ],
  },
  {
    templateKey: 'fastag_log',
    moduleKey: 'fastag_log',
    name: 'FASTag Log',
    pluralName: 'FASTag Toll & Recharge Log',
    description: 'Log vehicle-wise NHAI toll plaza crossings, wallet deductions, recharges, and disputed toll reversals.',
    icon: 'CreditCard',
    sidebarGroup: 'Live Operations',
    numberPrefix: 'FTG',
    fields: [
      {
        fieldKey: 'txnAt',
        label: 'Transaction Date & Time',
        fieldType: 'datetime',
        required: true,
        sortOrder: 1,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'vehicleId',
        label: 'Vehicle',
        fieldType: 'lookup',
        required: true,
        sortOrder: 2,
        colSpan: 4,
        align: 'left',
        lookupConfig: {
          targetSource: 'vehicles',
          displayField: 'registrationNumber',
          autoFillRules: [{ sourceField: 'fastagId', targetFieldKey: 'tagId' }],
        },
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'tagId',
        label: 'FASTag Wallet / Tag ID',
        fieldType: 'text',
        placeholder: 'Auto-filled from Vehicle',
        required: false,
        sortOrder: 3,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'plazaName',
        label: 'Toll Plaza / Highway',
        fieldType: 'text',
        placeholder: 'e.g., Khalapur Toll Plaza (NH-48)',
        required: true,
        sortOrder: 4,
        colSpan: 6,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'txnType',
        label: 'Transaction Type',
        fieldType: 'select',
        options: ['Toll Deduction', 'Wallet Recharge', 'Refund / Dispute Reversal'],
        defaultValue: 'Toll Deduction',
        required: true,
        sortOrder: 5,
        colSpan: 3,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'amount',
        label: 'Amount (₹)',
        fieldType: 'currency',
        required: true,
        sortOrder: 6,
        colSpan: 3,
        align: 'right',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'bankRefNo',
        label: 'Bank / NPCI Ref No.',
        fieldType: 'text',
        required: false,
        sortOrder: 7,
        colSpan: 6,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'reconciled',
        label: 'Reconciled with Statement',
        fieldType: 'checkbox',
        defaultValue: 'false',
        required: false,
        sortOrder: 8,
        colSpan: 6,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
    ],
  },
  {
    templateKey: 'maintenance_register',
    moduleKey: 'maintenance_register',
    name: 'Maintenance Register',
    pluralName: 'Vehicle Maintenance & Job Cards',
    description: 'Track workshop job cards, scheduled servicing, breakdown repairs, garage vendor, and next service dates.',
    icon: 'Wrench',
    sidebarGroup: 'Live Operations',
    numberPrefix: 'MNT',
    fields: [
      {
        fieldKey: 'serviceDate',
        label: 'Job Card Date',
        fieldType: 'date',
        required: true,
        sortOrder: 1,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'vehicleId',
        label: 'Vehicle',
        fieldType: 'lookup',
        required: true,
        sortOrder: 2,
        colSpan: 4,
        align: 'left',
        lookupConfig: {
          targetSource: 'vehicles',
          displayField: 'registrationNumber',
          autoFillRules: [
            { sourceField: 'vehicleType', targetFieldKey: 'vehicleType' },
            { sourceField: 'assignedDriverName', targetFieldKey: 'driverName' },
          ],
        },
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'vehicleType',
        label: 'Vehicle Type',
        fieldType: 'text',
        required: false,
        sortOrder: 3,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: false,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'driverName',
        label: 'Reported By Driver',
        fieldType: 'text',
        required: false,
        sortOrder: 4,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'serviceType',
        label: 'Maintenance Type',
        fieldType: 'select',
        options: ['Scheduled Service', 'Breakdown Repair', 'Brake / Suspension', 'Clutch & Gearbox', 'Tanker / Body Work', 'Electrical / Battery'],
        defaultValue: 'Scheduled Service',
        required: true,
        sortOrder: 5,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'supplierId',
        label: 'Garage / Workshop',
        fieldType: 'lookup',
        required: false,
        sortOrder: 6,
        colSpan: 4,
        align: 'left',
        lookupConfig: {
          targetSource: 'suppliers',
          displayField: 'supplierName',
          autoFillRules: [],
        },
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'odometerKm',
        label: 'Odometer KM',
        fieldType: 'number',
        required: false,
        sortOrder: 7,
        colSpan: 4,
        align: 'right',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'totalCost',
        label: 'Job Cost (₹)',
        fieldType: 'currency',
        required: true,
        sortOrder: 8,
        colSpan: 4,
        align: 'right',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'nextServiceDate',
        label: 'Next Service Due',
        fieldType: 'date',
        required: false,
        sortOrder: 9,
        colSpan: 4,
        align: 'left',
        showInEntry: true,
        showInList: true,
        showInPrint: true,
        showInCsv: true,
      },
      {
        fieldKey: 'workDone',
        label: 'Work Performed & Spare Parts',
        fieldType: 'textarea',
        placeholder: 'Describe parts replaced, oil grade, mechanic observations...',
        required: true,
        sortOrder: 10,
        colSpan: 12,
        align: 'left',
        showInEntry: true,
        showInList: false,
        showInPrint: true,
        showInCsv: true,
      },
    ],
  },
];

export function formatCustomRecordNumber(prefix: string, seq: number): string {
  const cleanPrefix = (prefix || 'MOD').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'MOD';
  return `${cleanPrefix}-${String(Math.max(1, seq)).padStart(4, '0')}`;
}
