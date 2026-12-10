export type RoleKey =
  | 'company_owner'
  | 'super_erp_expert'
  | 'central_billing_specialist'
  | 'dispatcher'
  | 'port_employee'
  | 'office_employee'
  | 'workshop_operator'
  | 'maintenance_staff'
  | 'accountant'
  | 'fleet_manager'
  | 'viewer';

export type PermissionKey =
  | 'dashboard.view'
  | 'masters.view'
  | 'masters.write'
  | 'masters.delete'
  | 'operations.view'
  | 'operations.write'
  | 'finance.view'
  | 'finance.write'
  | 'users.manage'
  | 'company.manage'
  | 'audit.view'
  | 'ai.use';

export const ROLE_DEFINITIONS: Record<
  RoleKey,
  { label: string; description: string; permissions: PermissionKey[] }
> = {
  company_owner: {
    label: 'Company Owner',
    description: 'Full operational, financial, master data, and team authority for the company.',
    permissions: [
      'dashboard.view',
      'masters.view',
      'masters.write',
      'masters.delete',
      'operations.view',
      'operations.write',
      'finance.view',
      'finance.write',
      'users.manage',
      'company.manage',
      'audit.view',
      'ai.use',
    ],
  },
  super_erp_expert: {
    label: 'Super ERP Expert',
    description: 'Dedicated specialist managing end-to-end ERP workflow for an assigned transport company (Model B).',
    permissions: [
      'dashboard.view',
      'masters.view',
      'masters.write',
      'masters.delete',
      'operations.view',
      'operations.write',
      'finance.view',
      'finance.write',
      'audit.view',
      'ai.use',
    ],
  },
  central_billing_specialist: {
    label: 'Central Billing Specialist',
    description: 'Centralized back-office billing specialist handling freight bills and customer rates across assigned tenants (Model A).',
    permissions: [
      'dashboard.view',
      'masters.view',
      'operations.view',
      'finance.view',
      'finance.write',
      'ai.use',
    ],
  },
  port_employee: {
    label: 'Port / Kandla Employee',
    description: 'Manages Kandla yard availability, loading plans, LR generation, driver advance requests, and port dispatch.',
    permissions: [
      'masters.view',
      'operations.view',
      'operations.write',
    ],
  },
  office_employee: {
    label: 'Office Employee',
    description: 'Manages LR register, POD receipt, unloading entries, customer/party masters, freight billing prep, and follow-ups.',
    permissions: [
      'dashboard.view',
      'masters.view',
      'masters.write',
      'operations.view',
      'operations.write',
      'finance.view',
    ],
  },
  workshop_operator: {
    label: 'Workshop Operator',
    description: 'Handles vehicle maintenance jobs, breakdown logs, spare parts/inventory, and repair bills.',
    permissions: [
      'masters.view',
      'operations.view',
      'operations.write',
    ],
  },
  maintenance_staff: {
    label: 'Maintenance & Compliance Staff',
    description: 'Tracks vehicle fitness, insurance, national permit, PUC, tax renewals, and compliance alerts.',
    permissions: [
      'masters.view',
      'masters.write',
      'operations.view',
    ],
  },
  dispatcher: {
    label: 'Traffic / LR Dispatcher',
    description: 'Creates LRs, manages loading/unloading, diesel slips, and vehicle assignments.',
    permissions: [
      'dashboard.view',
      'masters.view',
      'masters.write',
      'operations.view',
      'operations.write',
    ],
  },
  accountant: {
    label: 'Accounts Employee / Accountant',
    description: 'Manages billing, settlements, ledgers, expenses, GST/TDS, and financial reporting.',
    permissions: [
      'dashboard.view',
      'masters.view',
      'masters.write',
      'operations.view',
      'finance.view',
      'finance.write',
      'audit.view',
      'ai.use',
    ],
  },
  fleet_manager: {
    label: 'Fleet Manager',
    description: 'Manages vehicles, compliance renewals, drivers, diesel consumption, and maintenance.',
    permissions: [
      'dashboard.view',
      'masters.view',
      'masters.write',
      'operations.view',
      'operations.write',
    ],
  },
  viewer: {
    label: 'Management Viewer',
    description: 'Read-only visibility across dashboards, registers, and reports.',
    permissions: ['dashboard.view', 'masters.view', 'operations.view', 'finance.view'],
  },
};

export const VEHICLE_STATUS_LIFECYCLE = [
  { key: 'available', label: 'Available', shortLabel: 'Available', tone: 'emerald' as const },
  { key: 'at_kandla', label: 'At Kandla / Loading Yard', shortLabel: 'At Kandla', tone: 'sky' as const },
  { key: 'loaded', label: 'Loaded', shortLabel: 'Loaded', tone: 'blue' as const },
  { key: 'in_transit', label: 'In Transit', shortLabel: 'In Transit', tone: 'indigo' as const },
  { key: 'at_destination', label: 'At Destination', shortLabel: 'At Dest.', tone: 'amber' as const },
  { key: 'returning', label: 'Returning Empty', shortLabel: 'Returning', tone: 'violet' as const },
  { key: 'under_maintenance', label: 'Under Maintenance', shortLabel: 'Maintenance', tone: 'rose' as const },
  { key: 'inactive', label: 'Inactive', shortLabel: 'Inactive', tone: 'slate' as const },
] as const;

export type VehicleStatusKey = (typeof VEHICLE_STATUS_LIFECYCLE)[number]['key'];

export const ACTIVE_TRIP_VEHICLE_STATUSES = [
  'loaded',
  'in_transit',
  'at_destination',
  'returning',
  'running',
] as const;

export function normalizeVehicleStatus(raw?: string | null): VehicleStatusKey {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'idle' || s === 'available' || s === 'free') return 'available';
  if (s === 'running' || s === 'in_transit' || s === 'transit') return 'in_transit';
  if (s === 'maintenance' || s === 'under_maintenance' || s === 'workshop') return 'under_maintenance';
  if (
    s === 'at_kandla' ||
    s === 'loaded' ||
    s === 'at_destination' ||
    s === 'returning' ||
    s === 'inactive'
  ) {
    return s;
  }
  return 'available';
}

export function getVehicleStatusMeta(raw?: string | null) {
  const normalized = normalizeVehicleStatus(raw);
  return (
    VEHICLE_STATUS_LIFECYCLE.find((v) => v.key === normalized) || VEHICLE_STATUS_LIFECYCLE[0]
  );
}

export const FREIGHT_RATE_BASES = [
  { key: 'loading_weight', label: 'Loading Weight (Per MT)' },
  { key: 'unloading_weight', label: 'Unloading Weight (Per MT)' },
  { key: 'fixed_trip', label: 'Fixed Trip Rate' },
  { key: 'lower_of_loading_unloading', label: 'Lower of Loading / Unloading Weight' },
  { key: 'per_mt', label: 'Per MT (Legacy)' },
  { key: 'per_trip', label: 'Per Trip (Legacy)' },
  { key: 'per_km', label: 'Per KM (Legacy)' },
] as const;

export const INDIAN_GST_STATE_CODES_MAP: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

export const REFERENCE_MASTER_TYPES = [
  { key: 'pump', label: 'Pump Master', codeLabel: 'Pump Code' },
  { key: 'station', label: 'Station Master', codeLabel: 'Station Code' },
  { key: 'product', label: 'Product Master', codeLabel: 'HSN / Code' },
  { key: 'terminal', label: 'Terminal Master', codeLabel: 'Terminal Code' },
  { key: 'tank', label: 'Tank Master', codeLabel: 'Tank Code' },
  { key: 'loading_location', label: 'Loading Yards', codeLabel: 'Yard Code' },
  { key: 'unloading_location', label: 'Unloading Yards', codeLabel: 'Yard Code' },
  { key: 'bank', label: 'Company Banks', codeLabel: 'IFSC / Branch' },
  { key: 'expense_category', label: 'Expense Categories', codeLabel: 'Ledger Code' },
  { key: 'vehicle_type', label: 'Vehicle Types', codeLabel: 'Axle / Specs' },
  { key: 'gst_rate', label: 'GST Rates (SAC)', codeLabel: 'Rate %' },
] as const;

export type ReferenceMasterType = (typeof REFERENCE_MASTER_TYPES)[number]['key'];

export const STANDARD_WORKFLOW_STEPS = [
  { stepKey: 'masters_setup', stepName: 'Customer, Vehicle & Driver Masters', stepOrder: 1, requiresApproval: false, gateRule: null },
  { stepKey: 'driver_assignment', stepName: 'Driver & Vehicle Assignment', stepOrder: 2, requiresApproval: false, gateRule: null },
  { stepKey: 'lr_loading', stepName: 'LR Generation & Loading Entry', stepOrder: 3, requiresApproval: false, gateRule: 'auto_lr_number' },
  { stepKey: 'diesel_issue', stepName: 'Diesel Issue & Pump Slip', stepOrder: 4, requiresApproval: false, gateRule: 'duplicate_invoice_check' },
  { stepKey: 'trip_tracking', stepName: 'In-Transit Trip Tracking', stepOrder: 5, requiresApproval: false, gateRule: null },
  { stepKey: 'unloading_shortage', stepName: 'Unloading Entry & Shortage Calculation', stepOrder: 6, requiresApproval: false, gateRule: 'net_weight_or_gross_tare' },
  { stepKey: 'trip_expenses', stepName: 'Trip, Toll & FASTag Expenses', stepOrder: 7, requiresApproval: false, gateRule: null },
  { stepKey: 'driver_salary', stepName: 'Driver Salary & Settlement', stepOrder: 8, requiresApproval: true, gateRule: 'require_unloading_before_driver_salary' },
  { stepKey: 'owner_settlement', stepName: 'Vehicle Owner Settlement', stepOrder: 9, requiresApproval: true, gateRule: 'deduct_diesel_shortage_tds' },
  { stepKey: 'freight_billing', stepName: 'Freight Billing (GST & TDS)', stepOrder: 10, requiresApproval: true, gateRule: 'fetch_shortage_and_customer_rate' },
  { stepKey: 'customer_receipt', stepName: 'Customer Payment & Outstanding', stepOrder: 11, requiresApproval: false, gateRule: null },
  { stepKey: 'accounting_posting', stepName: 'Double-Entry Accounting Posting', stepOrder: 12, requiresApproval: true, gateRule: 'immutable_posted_vouchers' },
  { stepKey: 'mis_ai_review', stepName: 'MIS Reporting & AI Profitability Review', stepOrder: 13, requiresApproval: false, gateRule: null },
];

export const INDIAN_STATES = [
  'Andhra Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Tamil Nadu',
  'Telangana',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

export const ERP_TAB_PERMISSIONS: Record<string, PermissionKey> = {
  dashboard: 'dashboard.view',
  ai_assistant: 'ai.use',
  customers: 'masters.view',
  suppliers: 'masters.view',
  vehicles: 'masters.view',
  drivers: 'masters.view',
  other_masters: 'masters.view',
  orders_planning: 'operations.view',
  lrs: 'operations.view',
  diesel: 'operations.view',
  route_map: 'operations.view',
  integrations: 'operations.view',
  reconciliation: 'operations.view',
  accounting: 'finance.view',
  company: 'company.manage',
  form_config: 'company.manage',
  users: 'users.manage',
  audit: 'audit.view',
};

export const ERP_TAB_ORDER = [
  'dashboard',
  'orders_planning',
  'lrs',
  'diesel',
  'route_map',
  'integrations',
  'reconciliation',
  'customers',
  'suppliers',
  'vehicles',
  'drivers',
  'other_masters',
  'accounting',
  'reports',
  'approver_inbox',
  'ai_assistant',
  'company',
  'form_config',
  'users',
  'audit',
] as const;

export function isCompanyOwnerRole(
  activeRole?: RoleKey | string | null,
  isSuperAdmin?: boolean | null
): boolean {
  return Boolean(isSuperAdmin || activeRole === 'company_owner');
}

export function hasTabAccess(
  tabId: string,
  hasPermission: (p: PermissionKey) => boolean,
  options?: { isOwner?: boolean; customModuleKeys?: Set<string> }
): boolean {
  if (tabId === 'developer_tools') {
    return Boolean(options?.isOwner);
  }
  if (tabId === 'reports') {
    return (
      hasPermission('dashboard.view') ||
      hasPermission('finance.view') ||
      hasPermission('operations.view')
    );
  }
  if (tabId === 'approver_inbox') {
    return (
      hasPermission('operations.write') ||
      hasPermission('finance.write') ||
      hasPermission('company.manage')
    );
  }
  if (tabId.startsWith('custom:')) {
    const key = tabId.slice('custom:'.length);
    return Boolean(options?.customModuleKeys?.has(key));
  }
  const required = ERP_TAB_PERMISSIONS[tabId];
  if (!required) return false;
  return hasPermission(required);
}

export function getFirstAllowedTab(
  hasPermission: (p: PermissionKey) => boolean,
  options?: { isOwner?: boolean; customModuleKeys?: Set<string> }
): string {
  for (const tab of ERP_TAB_ORDER) {
    if (hasTabAccess(tab, hasPermission, options)) {
      return tab;
    }
  }
  return 'dashboard';
}


