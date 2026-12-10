import {
  BuiltinAutoFillTriggerMeta,
  EntryLayoutConfig,
  ERP_FORM_MODULES,
  ErpFormModuleKey,
  FormFieldConfig,
  FormLayoutTemplate,
  isVisualHelperFieldType,
  ListColumnConfig,
  ListLayoutConfig,
  PrintFieldConfig,
  PrintLayoutConfig,
  PrintSectionConfig,
} from './form-config-types';
import { validateBuiltinFormulas } from './formula-engine';

export interface SystemTemplateDefinition {
  moduleKey: ErpFormModuleKey;
  templateKey: string;
  name: string;
  description: string;
  isSystemPreset: boolean;
  isDefaultActive: boolean;
  syncEditWithEntry: boolean;
  entryConfig: EntryLayoutConfig;
  editConfig: EntryLayoutConfig;
  printConfig: PrintLayoutConfig;
  listConfig: ListLayoutConfig;
}

function col(
  key: string,
  label: string,
  order: number,
  options: Partial<Omit<ListColumnConfig, 'key' | 'label' | 'defaultLabel' | 'order'>> = {}
): ListColumnConfig {
  return {
    key,
    label,
    defaultLabel: label,
    visible: options.visible ?? true,
    order,
    align: options.align || 'left',
    lockedVisible: options.lockedVisible,
    isCustom: options.isCustom,
  };
}

export function buildDefaultListConfig(moduleKey: ErpFormModuleKey): ListLayoutConfig {
  switch (moduleKey) {
    case 'loading':
    case 'lr_entry':
      return {
        columns: [
          col('lrDateNo', 'LR No. & Date', 1, { lockedVisible: true }),
          col('vehicleDriver', 'Vehicle & Driver', 2),
          col('partiesRoute', 'Customer / Consignor & Route', 3),
          col('roundTripKm', 'Round-Trip KM', 4, { align: 'right' }),
          col('portRefs', 'Vessel / FO / Tank / BE', 5, { visible: false }),
          col('weights', 'Loaded / Unloaded (MT)', 6, { align: 'right' }),
          col('shortage', 'Shortage (MT)', 7, { align: 'right' }),
          col('freight', 'Rate & Freight (₹)', 8, { align: 'right' }),
          col('unloadingStatus', 'Unloading', 9),
          col('podStatus', 'POD / Return', 10),
          col('billingStatus', 'Billing Status', 11),
          col('integrityStatus', 'Integrity', 12, { align: 'center' }),
          col('attachments', 'Docs', 13, { align: 'center' }),
          col('vehicleOwner', 'Vehicle Owner', 14, { visible: false }),
          col('branchFy', 'FY / Branch', 15, { visible: false }),
          col('consignee', 'Consignee', 16, { visible: false }),
          col('productName', 'Product / Material', 17, { visible: false }),
          col('remarks', 'Remarks', 18, { visible: false }),
        ],
      };
    case 'unloading':
      return {
        columns: [
          col('lrDateNo', 'LR No. & Date', 1, { lockedVisible: true }),
          col('vehicleDriver', 'Vehicle & Driver', 2),
          col('partiesRoute', 'Customer / Consignor & Route', 3),
          col('portRefs', 'Vessel / FO / Tank / BE', 4, { visible: false }),
          col('weights', 'Loaded / Unloaded (MT)', 5, { align: 'right' }),
          col('shortage', 'Shortage (MT)', 6, { align: 'right' }),
          col('unloadingDate', 'Unloading Date', 7),
          col('unloadingStatus', 'Unloading Status', 8),
          col('podStatus', 'POD / Return', 9),
          col('integrityStatus', 'Integrity', 10, { align: 'center' }),
          col('attachments', 'Docs', 11, { align: 'center' }),
          col('freight', 'Freight (₹)', 12, { visible: false, align: 'right' }),
          col('billingStatus', 'Billing Status', 13, { visible: false }),
          col('remarks', 'Remarks', 14, { visible: false }),
        ],
      };
    case 'diesel_entry':
      return {
        columns: [
          col('entryDateInvoice', 'Date / Invoice', 1, { lockedVisible: true }),
          col('vehicle', 'Vehicle', 2, { lockedVisible: true }),
          col('driver', 'Driver', 3, { visible: false }),
          col('pumpName', 'Fuel Pump', 4),
          col('qtyRate', 'Litres × Rate', 5, { align: 'right' }),
          col('odometer', 'Odometer (KM)', 6, { align: 'right' }),
          col('paymentMode', 'Payment Mode', 7, { visible: false }),
          col('totalAmount', 'Total (₹)', 8, { align: 'right' }),
          col('remarks', 'Remarks', 9, { visible: false }),
        ],
      };
    case 'vehicle_expense':
      return {
        columns: [
          col('expenseDate', 'Date', 1, { lockedVisible: true }),
          col('vehicle', 'Vehicle', 2, { lockedVisible: true }),
          col('categoryRef', 'Category / Ref', 3),
          col('accountMode', 'Account / Mode', 4),
          col('amount', 'Amount (₹)', 5, { align: 'right' }),
          col('remarks', 'Remarks', 6, { visible: false }),
        ],
      };
    case 'billing':
      return {
        columns: [
          col('customerName', 'Customer / Consignor', 1, { lockedVisible: true }),
          col('gstin', 'Customer GSTIN', 2),
          col('tripCount', 'Trip / LR Count', 3, { align: 'right' }),
          col('taxableFreight', 'Taxable Freight (₹)', 4, { align: 'right' }),
          col('gstAmount', 'GST Amount (₹)', 5, { align: 'right' }),
          col('totalValue', 'Total Invoice Value (₹)', 6, { align: 'right' }),
          col('contact', 'Mobile / Contact', 7, { visible: false }),
        ],
      };
    case 'purchase_bill':
      return {
        columns: [
          col('billNumber', 'Bill No.', 1, { lockedVisible: true }),
          col('billDate', 'Date', 2),
          col('supplier', 'Supplier / Vendor', 3, { lockedVisible: true }),
          col('vendorInvVehicle', 'Vendor Inv / Vehicle', 4),
          col('expenseAccount', 'Expense Ledger', 5, { visible: false }),
          col('netPayable', 'Net Payable (₹)', 6, { align: 'right' }),
          col('paidAmount', 'Paid (₹)', 7, { align: 'right' }),
          col('balanceDue', 'Balance Due (₹)', 8, { align: 'right' }),
          col('paymentStatus', 'Status', 9),
        ],
      };
    case 'voucher_entry':
      return {
        columns: [
          col('voucherDate', 'Date', 1),
          col('voucherNumber', 'Voucher No.', 2, { lockedVisible: true }),
          col('voucherType', 'Type', 3),
          col('chequeRef', 'Cheque / Ref', 4),
          col('party', 'Linked Party', 5, { visible: false }),
          col('narration', 'Narration', 6),
          col('totalDebit', 'Debit (₹)', 7, { align: 'right' }),
          col('totalCredit', 'Credit (₹)', 8, { align: 'right' }),
        ],
      };
    case 'chart_of_accounts':
      return {
        columns: [
          col('code', 'Code', 1, { lockedVisible: true }),
          col('accountName', 'Account Name', 2, { lockedVisible: true }),
          col('accountGroup', 'Group', 3),
          col('subType', 'Sub Type', 4, { visible: false }),
          col('closingDebit', 'Closing Debit (₹)', 5, { align: 'right' }),
          col('closingCredit', 'Closing Credit (₹)', 6, { align: 'right' }),
        ],
      };
    case 'vehicle_master':
      return {
        columns: [
          col('registrationNumber', 'Vehicle Reg. No.', 1, { lockedVisible: true }),
          col('ownerCapacity', 'Owner / Capacity', 2),
          col('mileageCategory', 'Mileage / Axle', 3),
          col('insuranceExpiry', 'Insurance', 4),
          col('fitnessExpiry', 'Fitness', 5),
          col('permitPuc', 'Permit / PUC', 6),
          col('fastag', 'FASTag', 7),
          col('fuelType', 'Fuel Type', 8, { visible: false }),
          col('status', 'Status', 9),
        ],
      };
    case 'driver_master':
      return {
        columns: [
          col('driverFather', "Driver & Father's Name", 1, { lockedVisible: true }),
          col('mobile', 'Mobile', 2),
          col('assignedVehicle', 'Assigned Vehicle (From/To)', 3),
          col('licenceExpiry', 'Driving Licence & Expiry', 4),
          col('salaryAdvance', 'Salary / Advance', 5, { align: 'right' }),
          col('joiningDate', 'Joining Date', 6, { visible: false }),
          col('status', 'Status', 7),
        ],
      };
    case 'customer_master':
      return {
        columns: [
          col('customerCompany', 'Customer / Legal Entity', 1, { lockedVisible: true }),
          col('gstinPan', 'GSTIN / PAN', 2),
          col('contact', 'Contact', 3),
          col('termsLimit', 'Terms / Credit Limit', 4, { align: 'right' }),
          col('openingBalance', 'Opening Bal.', 5, { align: 'right' }),
          col('billingAddress', 'Billing Address', 6, { visible: false }),
          col('status', 'Status', 7),
        ],
      };
    case 'consignor_consignee':
      return {
        columns: [
          col('name', 'Party Name', 1, { lockedVisible: true }),
          col('roleCity', 'Role / City', 2),
          col('gstin', 'GSTIN', 3),
          col('linkedCustomer', 'Linked Customer', 4),
          col('billingMode', 'Billing Config', 5),
          col('contact', 'Mobile / Contact', 6, { visible: false }),
          col('status', 'Status', 7, { visible: false }),
        ],
      };
    case 'supplier_master':
      return {
        columns: [
          col('supplierName', 'Supplier Name', 1, { lockedVisible: true }),
          col('supplierType', 'Category', 2),
          col('gstin', 'GSTIN', 3),
          col('contact', 'Contact', 4),
          col('openingBalance', 'Opening Bal.', 5, { align: 'right' }),
          col('paymentTermsDays', 'Credit Terms (Days)', 6, { visible: false, align: 'right' }),
          col('status', 'Status', 7, { visible: false }),
        ],
      };
    case 'freight_rates':
      return {
        columns: [
          col('customerProduct', 'Customer / Product', 1, { lockedVisible: true }),
          col('route', 'Route (From → To)', 2, { lockedVisible: true }),
          col('freightRate', 'Freight Rate', 3, { align: 'right' }),
          col('driverSalaryRate', 'Driver Trip Sal.', 4, { align: 'right' }),
          col('effectiveFrom', 'Effective From', 5, { visible: false }),
          col('status', 'Status', 6, { visible: false }),
        ],
      };
    case 'reference_masters':
      return {
        columns: [
          col('name', 'Name', 1, { lockedVisible: true }),
          col('code', 'Code / Detail', 2),
          col('status', 'Status', 3),
        ],
      };
  }
}

export function cloneDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const DEFAULT_PRINT_MARGINS = { top: 10, right: 10, bottom: 10, left: 10 };

function basePrintConfig(overrides: Partial<PrintLayoutConfig>): PrintLayoutConfig {
  return {
    variant: 'custom',
    paperSize: 'A4',
    customWidthMm: 210,
    customHeightMm: 297,
    orientation: 'portrait',
    marginsMm: { ...DEFAULT_PRINT_MARGINS },
    paddingPx: 14,
    fontSizePt: 10,
    fontFamily: 'sans',
    borderStyle: 'solid',
    borderWidthPx: 1,
    borderColor: '#1e3a8a',
    accentColor: '#1d4ed8',
    showLogo: true,
    showSignature: true,
    showReceiverSign: true,
    showJurisdictionHeader: true,
    documentTitle: 'TRANSPORT DOCUMENT',
    headerSubtitle: 'FLEET OWNERS & TRANSPORT CONTRACTOR',
    footerNote:
      'Material despatched through this tanker. Please check Quality and Quantity before starting unloading. Give correct receipt on Lorry receipt with Signature, Stamp, Date and Time of reporting & unloading.',
    sections: [],
    fields: [],
    ...overrides,
  };
}

// ============================================================================
// 1. LOADING & LR ENTRY PRESETS (Current Physical LR, Previous 1 Sectioned, Previous 2 Dense Matrix)
// ============================================================================
function buildLoadingFields(variant: 'physical_lr' | 'sectioned_modal' | 'legacy_matrix'): FormFieldConfig[] {
  const secTrip = variant === 'sectioned_modal' ? 'sec_trip' : 'sec_header';
  const secParties = variant === 'sectioned_modal' ? 'sec_parties' : 'sec_parties';
  const secFreight = variant === 'sectioned_modal' ? 'sec_freight' : 'sec_weights';
  const secPort = variant === 'sectioned_modal' ? 'sec_freight' : 'sec_port';

  return [
    {
      key: 'lrNumber',
      label: 'LR No.',
      defaultLabel: 'LR No.',
      fieldType: 'text',
      sectionId: secTrip,
      order: 1,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: 'Enter LR No. (blank on create)',
    },
    {
      key: 'lrDate',
      label: 'Loading Date',
      defaultLabel: 'Loading Date',
      fieldType: 'date',
      sectionId: secTrip,
      order: 2,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
    },
    {
      key: 'consignorId',
      label: 'Consignor (Sender)',
      defaultLabel: 'Consignor (Sender)',
      fieldType: 'searchable_select',
      sectionId: secParties,
      order: 3,
      colSpan: variant === 'legacy_matrix' ? 6 : 6,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Select Consignor (auto-populates Billing Customer)',
    },
    {
      key: 'consigneeId',
      label: 'Consignee (Receiver)',
      defaultLabel: 'Consignee (Receiver)',
      fieldType: 'searchable_select',
      sectionId: secParties,
      order: 4,
      colSpan: variant === 'legacy_matrix' ? 6 : 6,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Select Consignee',
    },
    {
      key: 'loadingStation',
      label: 'From Station',
      defaultLabel: 'From Station',
      fieldType: 'searchable_select',
      sectionId: secParties,
      order: 5,
      colSpan: variant === 'legacy_matrix' ? 3 : 6,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: 'Loading Station...',
    },
    {
      key: 'destinationStation',
      label: 'To Station',
      defaultLabel: 'To Station',
      fieldType: 'searchable_select',
      sectionId: secParties,
      order: 6,
      colSpan: variant === 'legacy_matrix' ? 3 : 6,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: 'Destination Station...',
    },
    {
      key: 'productName',
      label: 'Product / Material',
      defaultLabel: 'Product / Material',
      fieldType: 'searchable_select',
      sectionId: secFreight,
      order: 7,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: 'Select Product...',
    },
    {
      key: 'vehicleId',
      label: 'Tanker / Vehicle No.',
      defaultLabel: 'Tanker / Vehicle No.',
      fieldType: 'searchable_select',
      sectionId: secTrip,
      order: 8,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: 'Select Vehicle...',
    },
    {
      key: 'driverDisplayText',
      label: 'Driver Name (Auto-Fetched)',
      defaultLabel: 'Driver Name (Auto-Fetched)',
      fieldType: 'readonly',
      sectionId: secTrip,
      order: 9,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'left',
      visible: true,
      required: false,
      readOnly: true,
      lockedVisible: true,
    },
    {
      key: 'grossWeight',
      label: 'Gross Wt. (MT)',
      defaultLabel: 'Gross Wt. (MT)',
      fieldType: 'number',
      sectionId: secFreight,
      order: 10,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'right',
      visible: true,
      required: false,
      placeholder: '0.000',
    },
    {
      key: 'tareWeight',
      label: 'Tare Wt. (MT)',
      defaultLabel: 'Tare Wt. (MT)',
      fieldType: 'number',
      sectionId: secFreight,
      order: 11,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'right',
      visible: true,
      required: false,
      placeholder: '0.000',
    },
    {
      key: 'netWeight',
      label: 'Net Wt. (MT)',
      defaultLabel: 'Net Wt. (MT)',
      fieldType: 'number',
      sectionId: secFreight,
      order: 12,
      colSpan: variant === 'legacy_matrix' ? 3 : 4,
      align: 'right',
      visible: true,
      required: false,
      lockedVisible: true,
      placeholder: '0.000',
    },
    {
      key: 'tankNumber',
      label: 'Tank No.',
      defaultLabel: 'Tank No.',
      fieldType: 'text',
      sectionId: secPort,
      order: 13,
      colSpan: 3,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Tank / Container No.',
    },
    {
      key: 'vesselDetails',
      label: 'Vessel No. / Name',
      defaultLabel: 'Vessel No. / Name',
      fieldType: 'text',
      sectionId: secPort,
      order: 14,
      colSpan: 3,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Vessel Name / Voyage',
    },
    {
      key: 'billOfEntry',
      label: 'B/E. No.',
      defaultLabel: 'B/E. No.',
      fieldType: 'text',
      sectionId: secPort,
      order: 15,
      colSpan: 3,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Bill of Entry No.',
    },
    {
      key: 'freightOrderNumber',
      label: 'F.O. No.',
      defaultLabel: 'F.O. No.',
      fieldType: 'text',
      sectionId: secPort,
      order: 16,
      colSpan: 3,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Freight Order No.',
    },
    {
      key: 'poNumber',
      label: 'D.O. / P.O. No.',
      defaultLabel: 'D.O. / P.O. No.',
      fieldType: 'text',
      sectionId: secPort,
      order: 17,
      colSpan: 3,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Delivery / Purchase Order',
    },
    {
      key: 'customerId',
      label: 'Billing Customer',
      defaultLabel: 'Billing Customer',
      fieldType: 'searchable_select',
      sectionId: secFreight,
      order: 18,
      colSpan: variant === 'legacy_matrix' ? 6 : 6,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: 'Select Billing Customer...',
    },
    {
      key: 'freightRate',
      label: 'Freight Rate (Rs/MT)',
      defaultLabel: 'Freight Rate (Rs/MT)',
      fieldType: 'number',
      sectionId: secFreight,
      order: 19,
      colSpan: variant === 'legacy_matrix' ? 3 : 3,
      align: 'right',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: '0.00',
    },
    {
      key: 'gatePassNumber',
      label: 'Gate Pass / Jetty',
      defaultLabel: 'Gate Pass / Jetty',
      fieldType: 'text',
      sectionId: secPort,
      order: 20,
      colSpan: 3,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Gate Pass No.',
    },
    {
      key: 'remarks',
      label: 'Remarks / Handling Notes',
      defaultLabel: 'Remarks / Handling Notes',
      fieldType: 'text',
      sectionId: secPort,
      order: 21,
      colSpan: 6,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Seal number, route instructions...',
    },
  ];
}

function buildLoadingPrintFields(): PrintFieldConfig[] {
  return [
    { key: 'lrNumber', label: 'L.R. No.', sectionId: 'p_header', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
    { key: 'lrDate', label: 'Date', sectionId: 'p_header', order: 2, colSpan: 6, align: 'right', visible: true, bold: true },
    { key: 'consignorName', label: 'CONSIGNOR', sectionId: 'p_parties', order: 3, colSpan: 12, align: 'left', visible: true, bold: true },
    { key: 'consigneeName', label: 'CONSIGNEE', sectionId: 'p_parties', order: 4, colSpan: 12, align: 'left', visible: true, bold: true },
    { key: 'loadingStation', label: 'FROM', sectionId: 'p_parties', order: 5, colSpan: 6, align: 'left', visible: true, bold: true },
    { key: 'destinationStation', label: 'TO', sectionId: 'p_parties', order: 6, colSpan: 6, align: 'left', visible: true, bold: true },
    { key: 'productName', label: 'PRODUCT', sectionId: 'p_cargo', order: 7, colSpan: 6, align: 'left', visible: true, bold: true },
    { key: 'vehicleNumber', label: 'TANKER NO.', sectionId: 'p_cargo', order: 8, colSpan: 6, align: 'left', visible: true, bold: true },
    { key: 'driverName', label: 'DRIVER NAME', sectionId: 'p_cargo', order: 9, colSpan: 6, align: 'left', visible: true },
    { key: 'tankNumber', label: 'TANK No.', sectionId: 'p_cargo', order: 10, colSpan: 6, align: 'left', visible: true },
    { key: 'vesselDetails', label: 'VESSEL NAME', sectionId: 'p_cargo', order: 11, colSpan: 6, align: 'left', visible: true },
    { key: 'billOfEntry', label: 'B/E. NO.', sectionId: 'p_cargo', order: 12, colSpan: 6, align: 'left', visible: true },
    { key: 'freightOrderNumber', label: 'F.O. NO.', sectionId: 'p_cargo', order: 13, colSpan: 6, align: 'left', visible: true },
    { key: 'poNumber', label: 'D.O. NO.', sectionId: 'p_cargo', order: 14, colSpan: 6, align: 'left', visible: true },
    { key: 'grossWeight', label: 'GROSS WT. (MT)', sectionId: 'p_weights', order: 15, colSpan: 4, align: 'right', visible: true },
    { key: 'tareWeight', label: 'TARE WT. (MT)', sectionId: 'p_weights', order: 16, colSpan: 4, align: 'right', visible: true },
    { key: 'netWeight', label: 'NET WT. (MT)', sectionId: 'p_weights', order: 17, colSpan: 4, align: 'right', visible: true, bold: true },
    { key: 'totalFreight', label: 'VALUE OF GOODS / FREIGHT', sectionId: 'p_weights', order: 18, colSpan: 6, align: 'right', visible: true, bold: true },
    { key: 'billingCustomerName', label: 'BILLING PARTY', sectionId: 'p_weights', order: 19, colSpan: 6, align: 'left', visible: false },
    { key: 'gatePassNumber', label: 'GATE PASS', sectionId: 'p_weights', order: 20, colSpan: 6, align: 'left', visible: true },
    { key: 'remarks', label: 'REMARKS', sectionId: 'p_weights', order: 21, colSpan: 12, align: 'left', visible: true },
  ];
}

function buildLoadingPrintSections(): PrintSectionConfig[] {
  return [
    { id: 'p_header', title: 'LR & Date', order: 1, columns: 2, visible: true },
    { id: 'p_parties', title: 'Consignor, Consignee & Route', order: 2, columns: 2, visible: true },
    { id: 'p_cargo', title: 'Tanker, Product & Port References', order: 3, columns: 2, visible: true },
    { id: 'p_weights', title: 'Weighbridge & Value Details', order: 4, columns: 3, visible: true },
  ];
}

function buildLoadingPresets(moduleKey: 'loading' | 'lr_entry'): SystemTemplateDefinition[] {
  const isLrModule = moduleKey === 'lr_entry';
  const titlePrefix = isLrModule ? 'CONSIGNMENT NOTE / LR' : 'LORRY RECEIPT / LOADING SLIP';

  const currentEntry: EntryLayoutConfig = {
    formStyleVariant: 'physical_lr',
    sections: [
      { id: 'sec_header', title: 'LR Number, Date & Vehicle', order: 1, columns: 3, spacing: 'compact', visible: true },
      { id: 'sec_parties', title: 'Consignor, Consignee & Stations', order: 2, columns: 2, spacing: 'compact', visible: true },
      { id: 'sec_weights', title: 'Product, Weights & Billing', order: 3, columns: 3, spacing: 'compact', visible: true },
      { id: 'sec_port', title: 'Port, Tank, Vessel & Gate Pass References', order: 4, columns: 4, spacing: 'compact', visible: true },
    ],
    fields: buildLoadingFields('physical_lr'),
  };

  const prev1Entry: EntryLayoutConfig = {
    formStyleVariant: 'sectioned_modal',
    sections: [
      { id: 'sec_trip', title: '1. Trip & Reference Details', order: 1, columns: 3, spacing: 'normal', visible: true },
      { id: 'sec_parties', title: '2. Consignor, Consignee & Route', order: 2, columns: 2, spacing: 'normal', visible: true },
      { id: 'sec_freight', title: '3. Material, Weights & Freight', order: 3, columns: 3, spacing: 'normal', visible: true },
    ],
    fields: buildLoadingFields('sectioned_modal'),
  };

  const prev2Entry: EntryLayoutConfig = {
    formStyleVariant: 'legacy_matrix',
    sections: [
      { id: 'sec_header', title: 'Dispatch Header', order: 1, columns: 4, spacing: 'compact', visible: true },
      { id: 'sec_parties', title: 'Parties & Route Matrix', order: 2, columns: 4, spacing: 'compact', visible: true },
      { id: 'sec_weights', title: 'Material, Weights & Freight Matrix', order: 3, columns: 4, spacing: 'compact', visible: true },
      { id: 'sec_port', title: 'Port / BE / FO / DO References', order: 4, columns: 4, spacing: 'compact', visible: true },
    ],
    fields: buildLoadingFields('legacy_matrix'),
  };

  return [
    {
      moduleKey,
      templateKey: 'current',
      name: 'Current Layout (Physical LR Sheet)',
      description: 'Current Physical Scanned LR blue grid with integrated Billing Rate, OCR auto-fill & Attachment bar.',
      isSystemPreset: true,
      isDefaultActive: true,
      syncEditWithEntry: true,
      entryConfig: cloneDeep(currentEntry),
      editConfig: cloneDeep(currentEntry),
      printConfig: basePrintConfig({
        variant: 'physical_lr',
        documentTitle: titlePrefix,
        borderColor: '#1e40af',
        accentColor: '#1e3a8a',
        sections: buildLoadingPrintSections(),
        fields: buildLoadingPrintFields(),
      }),
      listConfig: buildDefaultListConfig(moduleKey),
    },
    {
      moduleKey,
      templateKey: 'previous_1',
      name: 'Previous Layout 1 (Sectioned Classic Form)',
      description: 'Numbered multi-section Transport ERP layout (1. Trip & Reference, 2. Parties & Route, 3. Material & Freight) with classic 2-column docket print.',
      isSystemPreset: true,
      isDefaultActive: false,
      syncEditWithEntry: true,
      entryConfig: cloneDeep(prev1Entry),
      editConfig: cloneDeep(prev1Entry),
      printConfig: basePrintConfig({
        variant: 'sectioned_docket',
        documentTitle: isLrModule ? 'CONSIGNMENT DOCKET (CLASSIC)' : 'LOADING ADVICE / DISPATCH DOCKET',
        headerSubtitle: 'SECTIONED TRANSPORT CHALLAN FORMAT',
        borderColor: '#0f172a',
        accentColor: '#7f1d1d',
        sections: buildLoadingPrintSections(),
        fields: buildLoadingPrintFields(),
      }),
      listConfig: buildDefaultListConfig(moduleKey),
    },
    {
      moduleKey,
      templateKey: 'previous_2',
      name: 'Previous Layout 2 (Compact Fleet Matrix)',
      description: 'Dense 4-column horizontal Fleet Push matrix for ultra-fast keyboard entry & compact weighbridge box print.',
      isSystemPreset: true,
      isDefaultActive: false,
      syncEditWithEntry: true,
      entryConfig: cloneDeep(prev2Entry),
      editConfig: cloneDeep(prev2Entry),
      printConfig: basePrintConfig({
        variant: 'legacy_compact',
        paperSize: 'A5',
        orientation: 'landscape',
        fontSizePt: 9,
        paddingPx: 10,
        documentTitle: 'DISPATCH & WEIGHBRIDGE SLIP',
        headerSubtitle: 'COMPACT FLEET MATRIX SLIP',
        borderColor: '#334155',
        accentColor: '#0f172a',
        showJurisdictionHeader: false,
        sections: buildLoadingPrintSections(),
        fields: buildLoadingPrintFields(),
      }),
      listConfig: buildDefaultListConfig(moduleKey),
    },
  ];
}

// ============================================================================
// 2. UNLOADING REGISTER PRESETS (Current, Previous 1 Sectioned, Previous 2 Dense Matrix)
// ============================================================================
function buildUnloadingFields(variant: 'standard' | 'sectioned_modal' | 'legacy_matrix'): FormFieldConfig[] {
  return [
    {
      key: 'unloadingDate',
      label: 'Unloading Date',
      defaultLabel: 'Unloading Date',
      fieldType: 'date',
      sectionId: variant === 'sectioned_modal' ? 'u_sec_receipt' : 'u_sec_main',
      order: 1,
      colSpan: variant === 'legacy_matrix' ? 3 : 12,
      align: 'left',
      visible: true,
      required: true,
      lockedVisible: true,
    },
    {
      key: 'grossWeight',
      label: 'Unloading Gross Wt. (MT)',
      defaultLabel: 'Unloading Gross Wt. (MT)',
      fieldType: 'number',
      sectionId: variant === 'sectioned_modal' ? 'u_sec_weights' : 'u_sec_main',
      order: 2,
      colSpan: variant === 'legacy_matrix' ? 3 : 6,
      align: 'right',
      visible: true,
      required: false,
      placeholder: '0.000',
    },
    {
      key: 'tareWeight',
      label: 'Unloading Tare Wt. (MT)',
      defaultLabel: 'Unloading Tare Wt. (MT)',
      fieldType: 'number',
      sectionId: variant === 'sectioned_modal' ? 'u_sec_weights' : 'u_sec_main',
      order: 3,
      colSpan: variant === 'legacy_matrix' ? 3 : 6,
      align: 'right',
      visible: true,
      required: false,
      placeholder: '0.000',
    },
    {
      key: 'unloadingNetWeight',
      label: 'Unloaded Net Wt. (MT)',
      defaultLabel: 'Unloaded Net Wt. (MT)',
      fieldType: 'number',
      sectionId: variant === 'sectioned_modal' ? 'u_sec_weights' : 'u_sec_main',
      order: 4,
      colSpan: variant === 'legacy_matrix' ? 3 : 12,
      align: 'right',
      visible: true,
      required: true,
      lockedVisible: true,
      placeholder: 'Auto Gross - Tare or override',
    },
    {
      key: 'remarks',
      label: 'Unloading & Shortage Remarks',
      defaultLabel: 'Unloading & Shortage Remarks',
      fieldType: 'textarea',
      sectionId: variant === 'sectioned_modal' ? 'u_sec_notes' : 'u_sec_main',
      order: 5,
      colSpan: 12,
      minHeightPx: 64,
      align: 'left',
      visible: true,
      required: false,
      placeholder: 'Receiver sign note, weighbridge slip ref, shortage reason...',
    },
  ];
}

function buildUnloadingPrintFields(): PrintFieldConfig[] {
  return [
    { key: 'lrNumber', label: 'LR / Bilty No.', sectionId: 'up_ref', order: 1, colSpan: 4, align: 'left', visible: true, bold: true },
    { key: 'lrDate', label: 'Loading Date', sectionId: 'up_ref', order: 2, colSpan: 4, align: 'left', visible: true },
    { key: 'unloadingDate', label: 'Unloading Date', sectionId: 'up_ref', order: 3, colSpan: 4, align: 'right', visible: true, bold: true },
    { key: 'vehicleNumber', label: 'Tanker / Vehicle No.', sectionId: 'up_ref', order: 4, colSpan: 6, align: 'left', visible: true, bold: true },
    { key: 'driverName', label: 'Driver Name', sectionId: 'up_ref', order: 5, colSpan: 6, align: 'left', visible: true },
    { key: 'consignorName', label: 'Consignor', sectionId: 'up_parties', order: 6, colSpan: 6, align: 'left', visible: true },
    { key: 'consigneeName', label: 'Consignee (Receiver)', sectionId: 'up_parties', order: 7, colSpan: 6, align: 'left', visible: true, bold: true },
    { key: 'route', label: 'Route (From -> To)', sectionId: 'up_parties', order: 8, colSpan: 6, align: 'left', visible: true },
    { key: 'productName', label: 'Material / Product', sectionId: 'up_parties', order: 9, colSpan: 6, align: 'left', visible: true },
    { key: 'loadedNetWeight', label: 'Loaded Net Wt. (MT)', sectionId: 'up_qty', order: 10, colSpan: 4, align: 'right', visible: true },
    { key: 'unloadingNetWeight', label: 'Unloaded Net Wt. (MT)', sectionId: 'up_qty', order: 11, colSpan: 4, align: 'right', visible: true, bold: true },
    { key: 'shortageQty', label: 'Shortage / Excess (MT)', sectionId: 'up_qty', order: 12, colSpan: 4, align: 'right', visible: true, bold: true },
    { key: 'remarks', label: 'Unloading Remarks & Weighbridge Notes', sectionId: 'up_qty', order: 13, colSpan: 12, align: 'left', visible: true },
  ];
}

function buildUnloadingPrintSections(): PrintSectionConfig[] {
  return [
    { id: 'up_ref', title: 'LR & Vehicle Reference', order: 1, columns: 3, visible: true },
    { id: 'up_parties', title: 'Consignor, Consignee & Cargo', order: 2, columns: 2, visible: true },
    { id: 'up_qty', title: 'Unloading Quality, Quantity & Shortage Reconciliation', order: 3, columns: 3, visible: true },
  ];
}

function buildUnloadingPresets(): SystemTemplateDefinition[] {
  const currentEntry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'u_sec_main', title: 'Weighbridge & Unloading Acknowledgement', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: buildUnloadingFields('standard'),
  };

  const prev1Entry: EntryLayoutConfig = {
    formStyleVariant: 'sectioned_modal',
    sections: [
      { id: 'u_sec_receipt', title: '1. Unloading Receipt Date', order: 1, columns: 2, spacing: 'normal', visible: true },
      { id: 'u_sec_weights', title: '2. Weighbridge Unloading Weights (MT)', order: 2, columns: 3, spacing: 'normal', visible: true },
      { id: 'u_sec_notes', title: '3. Shortage & Receiver Remarks', order: 3, columns: 1, spacing: 'normal', visible: true },
    ],
    fields: buildUnloadingFields('sectioned_modal'),
  };

  const prev2Entry: EntryLayoutConfig = {
    formStyleVariant: 'legacy_matrix',
    sections: [
      { id: 'u_sec_main', title: 'Unloading & Weighbridge Entry Matrix', order: 1, columns: 4, spacing: 'compact', visible: true },
    ],
    fields: buildUnloadingFields('legacy_matrix'),
  };

  return [
    {
      moduleKey: 'unloading',
      templateKey: 'current',
      name: 'Current Layout (Clean Unloading Modal)',
      description: 'Clean unloading date, gross/tare/net weight capture with live shortage alert & receipt print.',
      isSystemPreset: true,
      isDefaultActive: true,
      syncEditWithEntry: true,
      entryConfig: cloneDeep(currentEntry),
      editConfig: cloneDeep(currentEntry),
      printConfig: basePrintConfig({
        variant: 'custom',
        documentTitle: 'UNLOADING RECEIPT & SHORTAGE NOTE',
        headerSubtitle: 'DESTINATION WEIGHBRIDGE ACKNOWLEDGEMENT',
        borderColor: '#0f172a',
        accentColor: '#047857',
        sections: buildUnloadingPrintSections(),
        fields: buildUnloadingPrintFields(),
      }),
      listConfig: buildDefaultListConfig('unloading'),
    },
    {
      moduleKey: 'unloading',
      templateKey: 'previous_1',
      name: 'Previous Layout 1 (Sectioned POD Form)',
      description: 'Numbered 3-section unloading verification form (Receipt Date, Weighbridge Weights, Shortage Remarks) with formal 2-col POD advice print.',
      isSystemPreset: true,
      isDefaultActive: false,
      syncEditWithEntry: true,
      entryConfig: cloneDeep(prev1Entry),
      editConfig: cloneDeep(prev1Entry),
      printConfig: basePrintConfig({
        variant: 'sectioned_docket',
        documentTitle: 'POD / UNLOADING ADVICE (SECTIONED)',
        headerSubtitle: 'DELIVERY & SHORTAGE RECONCILIATION DOCKET',
        borderColor: '#1e293b',
        accentColor: '#7f1d1d',
        sections: buildUnloadingPrintSections(),
        fields: buildUnloadingPrintFields(),
      }),
      listConfig: buildDefaultListConfig('unloading'),
    },
    {
      moduleKey: 'unloading',
      templateKey: 'previous_2',
      name: 'Previous Layout 2 (Compact Weighbridge Matrix)',
      description: 'Compact 4-column weighbridge input bar for fast batch unloading entry & A5 landscape weighbridge slip print.',
      isSystemPreset: true,
      isDefaultActive: false,
      syncEditWithEntry: true,
      entryConfig: cloneDeep(prev2Entry),
      editConfig: cloneDeep(prev2Entry),
      printConfig: basePrintConfig({
        variant: 'legacy_compact',
        paperSize: 'A5',
        orientation: 'landscape',
        fontSizePt: 9,
        paddingPx: 10,
        documentTitle: 'WEIGHBRIDGE UNLOADING SLIP',
        headerSubtitle: 'SHORTAGE & NET RECEIPT SLIP',
        borderColor: '#334155',
        accentColor: '#0f172a',
        showJurisdictionHeader: false,
        sections: buildUnloadingPrintSections(),
        fields: buildUnloadingPrintFields(),
      }),
      listConfig: buildDefaultListConfig('unloading'),
    },
  ];
}

// ============================================================================
// 3. OTHER ERP MODULES
// ============================================================================
function buildSinglePresetModule(
  moduleKey: ErpFormModuleKey,
  name: string,
  description: string,
  entryConfig: EntryLayoutConfig,
  printConfig: PrintLayoutConfig
): SystemTemplateDefinition[] {
  return [
    {
      moduleKey,
      templateKey: 'current',
      name,
      description,
      isSystemPreset: true,
      isDefaultActive: true,
      syncEditWithEntry: true,
      entryConfig: cloneDeep(entryConfig),
      editConfig: cloneDeep(entryConfig),
      printConfig: cloneDeep(printConfig),
      listConfig: buildDefaultListConfig(moduleKey),
    },
  ];
}

function buildBillingPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'b_sec_main', title: 'GST Freight Invoice Generation', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'selectedBillLrId', label: 'Unbilled Consignment (LR)', defaultLabel: 'Unbilled Consignment (LR)', fieldType: 'searchable_select', sectionId: 'b_sec_main', order: 1, colSpan: 12, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'billCustomerId', label: 'Billing Customer (Consignor Auto-Selected)', defaultLabel: 'Billing Customer (Consignor Auto-Selected)', fieldType: 'searchable_select', sectionId: 'b_sec_main', order: 2, colSpan: 12, align: 'left', visible: true, required: true, lockedVisible: true },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'TAX INVOICE (FREIGHT SERVICES)',
    headerSubtitle: 'ORIGINAL FOR RECIPIENT · SAC 996511',
    borderColor: '#0f172a',
    accentColor: '#1d4ed8',
    sections: [
      { id: 'bp_meta', title: 'Invoice & Customer Details', order: 1, columns: 2, visible: true },
      { id: 'bp_totals', title: 'Tax & Freight Summary', order: 2, columns: 3, visible: true },
    ],
    fields: [
      { key: 'invoiceNumber', label: 'Invoice No.', sectionId: 'bp_meta', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'invoiceDate', label: 'Invoice Date', sectionId: 'bp_meta', order: 2, colSpan: 6, align: 'right', visible: true, bold: true },
      { key: 'partyName', label: 'Bill To Party', sectionId: 'bp_meta', order: 3, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'partyGstin', label: 'Customer GSTIN', sectionId: 'bp_meta', order: 4, colSpan: 6, align: 'left', visible: true },
      { key: 'billingAddress', label: 'Billing Address', sectionId: 'bp_meta', order: 5, colSpan: 12, align: 'left', visible: true },
      { key: 'lrNumber', label: 'Consignment / LR Ref', sectionId: 'bp_meta', order: 6, colSpan: 6, align: 'left', visible: true },
      { key: 'hsnSac', label: 'SAC Code', sectionId: 'bp_meta', order: 7, colSpan: 6, align: 'right', visible: true },
      { key: 'taxableAmount', label: 'Freight Taxable Value (Rs)', sectionId: 'bp_totals', order: 8, colSpan: 4, align: 'right', visible: true },
      { key: 'gstAmount', label: 'GST (5% / RCM) (Rs)', sectionId: 'bp_totals', order: 9, colSpan: 4, align: 'right', visible: true },
      { key: 'totalAmount', label: 'Grand Invoice Total (Rs)', sectionId: 'bp_totals', order: 10, colSpan: 4, align: 'right', visible: true, bold: true },
    ],
    footerNote: 'Reverse Charge Mechanism (RCM) / GTA Tax terms apply as per SAC 996511. Subject to local jurisdiction.',
  });

  return buildSinglePresetModule(
    'billing',
    'Current Layout (GST Freight Tax Invoice)',
    'Consignor-linked billing generator & GST Tax Invoice print layout.',
    entry,
    print
  );
}

function buildVehicleMasterPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'v_sec_basic', title: 'Fleet Identification & Ownership', order: 1, columns: 2, spacing: 'normal', visible: true },
      { id: 'v_sec_fuel', title: 'Fuel Mileage & Toll Axle Profile', order: 2, columns: 3, spacing: 'normal', visible: true },
      { id: 'v_sec_comp', title: 'Compliance Expiries & FASTag', order: 3, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'registrationNumber', label: 'Registration No.', defaultLabel: 'Registration No.', fieldType: 'text', sectionId: 'v_sec_basic', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'vehicleType', label: 'Vehicle Type', defaultLabel: 'Vehicle Type', fieldType: 'select', sectionId: 'v_sec_basic', order: 2, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'ownerName', label: 'Owner Name', defaultLabel: 'Owner Name', fieldType: 'text', sectionId: 'v_sec_basic', order: 3, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'ownershipType', label: 'Ownership Type', defaultLabel: 'Ownership Type', fieldType: 'select', sectionId: 'v_sec_basic', order: 4, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'capacityMt', label: 'Capacity (MT)', defaultLabel: 'Capacity (MT)', fieldType: 'number', sectionId: 'v_sec_basic', order: 5, colSpan: 4, align: 'right', visible: true, required: false },
      { key: 'fuelType', label: 'Fuel Type', defaultLabel: 'Fuel Type', fieldType: 'select', sectionId: 'v_sec_basic', order: 6, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'status', label: 'Fleet Status', defaultLabel: 'Fleet Status', fieldType: 'select', sectionId: 'v_sec_basic', order: 7, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'chassisNumber', label: 'Chassis No.', defaultLabel: 'Chassis No.', fieldType: 'text', sectionId: 'v_sec_basic', order: 8, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'engineNumber', label: 'Engine No.', defaultLabel: 'Engine No.', fieldType: 'text', sectionId: 'v_sec_basic', order: 9, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'loadedMileageKmpl', label: 'Loaded Mileage (KM/L)', defaultLabel: 'Loaded Mileage (KM/L)', fieldType: 'decimal', sectionId: 'v_sec_fuel', order: 10, colSpan: 4, align: 'right', visible: true, required: false, placeholder: 'e.g. 3.20' },
      { key: 'emptyMileageKmpl', label: 'Empty Mileage (KM/L)', defaultLabel: 'Empty Mileage (KM/L)', fieldType: 'decimal', sectionId: 'v_sec_fuel', order: 11, colSpan: 4, align: 'right', visible: true, required: false, placeholder: 'e.g. 4.50' },
      { key: 'tollCategory', label: 'Axle / Toll Category', defaultLabel: 'Axle / Toll Category', fieldType: 'select', sectionId: 'v_sec_fuel', order: 12, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'insuranceExpiry', label: 'Insurance Expiry', defaultLabel: 'Insurance Expiry', fieldType: 'date', sectionId: 'v_sec_comp', order: 13, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'fitnessExpiry', label: 'Fitness (FC) Expiry', defaultLabel: 'Fitness (FC) Expiry', fieldType: 'date', sectionId: 'v_sec_comp', order: 14, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'permitExpiry', label: 'National Permit Expiry', defaultLabel: 'National Permit Expiry', fieldType: 'date', sectionId: 'v_sec_comp', order: 15, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'pucExpiry', label: 'PUC Expiry', defaultLabel: 'PUC Expiry', fieldType: 'date', sectionId: 'v_sec_comp', order: 16, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'fastagId', label: 'FASTag Tag ID', defaultLabel: 'FASTag Tag ID', fieldType: 'text', sectionId: 'v_sec_comp', order: 17, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'fastagBank', label: 'FASTag Bank', defaultLabel: 'FASTag Bank', fieldType: 'text', sectionId: 'v_sec_comp', order: 18, colSpan: 6, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'VEHICLE COMPLIANCE & PROFILE SHEET',
    headerSubtitle: 'FLEET REGISTRATION & PERMIT DOSSIER',
    showReceiverSign: false,
    sections: [
      { id: 'vp_id', title: 'Vehicle Details', order: 1, columns: 2, visible: true },
      { id: 'vp_comp', title: 'Compliance Expiries & FASTag', order: 2, columns: 2, visible: true },
    ],
    fields: [
      { key: 'registrationNumber', label: 'Registration No.', sectionId: 'vp_id', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'vehicleType', label: 'Vehicle Type', sectionId: 'vp_id', order: 2, colSpan: 6, align: 'left', visible: true },
      { key: 'ownerName', label: 'Owner Name', sectionId: 'vp_id', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'ownershipType', label: 'Ownership', sectionId: 'vp_id', order: 4, colSpan: 6, align: 'left', visible: true },
      { key: 'capacityMt', label: 'Capacity (MT)', sectionId: 'vp_id', order: 5, colSpan: 6, align: 'right', visible: true },
      { key: 'status', label: 'Status', sectionId: 'vp_id', order: 6, colSpan: 6, align: 'left', visible: true },
      { key: 'insuranceExpiry', label: 'Insurance Expiry', sectionId: 'vp_comp', order: 7, colSpan: 6, align: 'left', visible: true },
      { key: 'fitnessExpiry', label: 'Fitness Expiry', sectionId: 'vp_comp', order: 8, colSpan: 6, align: 'left', visible: true },
      { key: 'permitExpiry', label: 'Permit Expiry', sectionId: 'vp_comp', order: 9, colSpan: 6, align: 'left', visible: true },
      { key: 'pucExpiry', label: 'PUC Expiry', sectionId: 'vp_comp', order: 10, colSpan: 6, align: 'left', visible: true },
      { key: 'fastagId', label: 'FASTag ID', sectionId: 'vp_comp', order: 11, colSpan: 6, align: 'left', visible: true },
      { key: 'fastagBank', label: 'FASTag Bank', sectionId: 'vp_comp', order: 12, colSpan: 6, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'vehicle_master',
    'Current Layout (Fleet Master Form)',
    'Standard Vehicle Registration, Expiries & FASTag form and profile sheet.',
    entry,
    print
  );
}

function buildDriverMasterPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'd_sec_kyc', title: 'Driver Identity & Licence KYC', order: 1, columns: 2, spacing: 'normal', visible: true },
      { id: 'd_sec_pay', title: 'Salary & Balance Settlement', order: 2, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'fullName', label: 'Driver Full Name', defaultLabel: 'Driver Full Name', fieldType: 'text', sectionId: 'd_sec_kyc', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'fatherName', label: "Father's Name (S/o)", defaultLabel: "Father's Name (S/o)", fieldType: 'text', sectionId: 'd_sec_kyc', order: 2, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'mobile', label: 'Mobile Number', defaultLabel: 'Mobile Number', fieldType: 'text', sectionId: 'd_sec_kyc', order: 3, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'joiningDate', label: 'Joining Date', defaultLabel: 'Joining Date', fieldType: 'date', sectionId: 'd_sec_kyc', order: 4, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'licenceNumber', label: 'Driving Licence No.', defaultLabel: 'Driving Licence No.', fieldType: 'text', sectionId: 'd_sec_kyc', order: 5, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'licenceExpiry', label: 'Licence Expiry', defaultLabel: 'Licence Expiry', fieldType: 'date', sectionId: 'd_sec_kyc', order: 6, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'salaryType', label: 'Salary Basis', defaultLabel: 'Salary Basis', fieldType: 'select', sectionId: 'd_sec_pay', order: 7, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'salaryRate', label: 'Salary Rate (Rs)', defaultLabel: 'Salary Rate (Rs)', fieldType: 'number', sectionId: 'd_sec_pay', order: 8, colSpan: 6, align: 'right', visible: true, required: false },
      { key: 'openingBalance', label: 'Opening Balance (Rs)', defaultLabel: 'Opening Balance (Rs)', fieldType: 'number', sectionId: 'd_sec_pay', order: 9, colSpan: 6, align: 'right', visible: true, required: false },
      { key: 'advanceBalance', label: 'Advance Balance (Rs)', defaultLabel: 'Advance Balance (Rs)', fieldType: 'number', sectionId: 'd_sec_pay', order: 10, colSpan: 6, align: 'right', visible: true, required: false },
      { key: 'status', label: 'Driver Status', defaultLabel: 'Driver Status', fieldType: 'select', sectionId: 'd_sec_pay', order: 11, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'address', label: 'Home Address', defaultLabel: 'Home Address', fieldType: 'text', sectionId: 'd_sec_pay', order: 12, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'documentNotes', label: 'KYC / Aadhaar Notes', defaultLabel: 'KYC / Aadhaar Notes', fieldType: 'text', sectionId: 'd_sec_pay', order: 13, colSpan: 12, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'DRIVER KYC & VEHICLE ASSIGNMENT DOSSIER',
    headerSubtitle: 'HUMAN RESOURCES & TRANSPORT SAFETY RECORD',
    showReceiverSign: false,
    sections: [
      { id: 'dp_kyc', title: 'Driver KYC Details', order: 1, columns: 2, visible: true },
      { id: 'dp_pay', title: 'Salary & Balance', order: 2, columns: 2, visible: true },
    ],
    fields: [
      { key: 'fullName', label: 'Driver Full Name', sectionId: 'dp_kyc', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'fatherName', label: "Father's Name (S/o)", sectionId: 'dp_kyc', order: 2, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'mobile', label: 'Mobile No.', sectionId: 'dp_kyc', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'licenceNumber', label: 'DL Number', sectionId: 'dp_kyc', order: 4, colSpan: 6, align: 'left', visible: true },
      { key: 'licenceExpiry', label: 'DL Expiry', sectionId: 'dp_kyc', order: 5, colSpan: 6, align: 'left', visible: true },
      { key: 'joiningDate', label: 'Joining Date', sectionId: 'dp_kyc', order: 6, colSpan: 6, align: 'left', visible: true },
      { key: 'salaryType', label: 'Salary Basis', sectionId: 'dp_pay', order: 7, colSpan: 6, align: 'left', visible: true },
      { key: 'salaryRate', label: 'Salary Rate', sectionId: 'dp_pay', order: 8, colSpan: 6, align: 'right', visible: true },
      { key: 'advanceBalance', label: 'Advance Balance', sectionId: 'dp_pay', order: 9, colSpan: 6, align: 'right', visible: true },
      { key: 'status', label: 'Status', sectionId: 'dp_pay', order: 10, colSpan: 6, align: 'left', visible: true },
      { key: 'address', label: 'Home Address', sectionId: 'dp_pay', order: 11, colSpan: 12, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'driver_master',
    'Current Layout (Driver S/o Master Form)',
    'Driver KYC with mandatory Father Name (S/o), Licence & Salary ledger form.',
    entry,
    print
  );
}

function buildCustomerMasterPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'c_sec_main', title: 'Billing Customer KYC & Tax Details', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'customerName', label: 'Customer Short / Ledger Name', defaultLabel: 'Customer Short / Ledger Name', fieldType: 'text', sectionId: 'c_sec_main', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'companyName', label: 'Legal Company Name', defaultLabel: 'Legal Company Name', fieldType: 'text', sectionId: 'c_sec_main', order: 2, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'gstin', label: 'GSTIN', defaultLabel: 'GSTIN', fieldType: 'text', sectionId: 'c_sec_main', order: 3, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'pan', label: 'PAN No.', defaultLabel: 'PAN No.', fieldType: 'text', sectionId: 'c_sec_main', order: 4, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'contactPerson', label: 'Contact Person', defaultLabel: 'Contact Person', fieldType: 'text', sectionId: 'c_sec_main', order: 5, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'mobile', label: 'Mobile No.', defaultLabel: 'Mobile No.', fieldType: 'text', sectionId: 'c_sec_main', order: 6, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'email', label: 'Email', defaultLabel: 'Email', fieldType: 'text', sectionId: 'c_sec_main', order: 7, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'paymentTermsDays', label: 'Credit Period (Days)', defaultLabel: 'Credit Period (Days)', fieldType: 'number', sectionId: 'c_sec_main', order: 8, colSpan: 6, align: 'right', visible: true, required: false },
      { key: 'creditLimit', label: 'Credit Limit (Rs)', defaultLabel: 'Credit Limit (Rs)', fieldType: 'number', sectionId: 'c_sec_main', order: 9, colSpan: 4, align: 'right', visible: true, required: false },
      { key: 'openingBalance', label: 'Opening Balance (Rs)', defaultLabel: 'Opening Balance (Rs)', fieldType: 'number', sectionId: 'c_sec_main', order: 10, colSpan: 4, align: 'right', visible: true, required: false },
      { key: 'balanceType', label: 'Dr / Cr', defaultLabel: 'Dr / Cr', fieldType: 'select', sectionId: 'c_sec_main', order: 11, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'billingAddress', label: 'Billing Address', defaultLabel: 'Billing Address', fieldType: 'textarea', sectionId: 'c_sec_main', order: 12, colSpan: 12, minHeightPx: 60, align: 'left', visible: true, required: false },
      { key: 'status', label: 'Status', defaultLabel: 'Status', fieldType: 'select', sectionId: 'c_sec_main', order: 13, colSpan: 6, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'CUSTOMER KYC & CREDIT PROFILE',
    headerSubtitle: 'ACCOUNTS RECEIVABLE MASTER RECORD',
    showReceiverSign: false,
    sections: [{ id: 'cp_main', title: 'Customer Master Information', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'customerName', label: 'Customer Name', sectionId: 'cp_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'companyName', label: 'Legal Company Name', sectionId: 'cp_main', order: 2, colSpan: 6, align: 'left', visible: true },
      { key: 'gstin', label: 'GSTIN', sectionId: 'cp_main', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'pan', label: 'PAN', sectionId: 'cp_main', order: 4, colSpan: 6, align: 'left', visible: true },
      { key: 'mobile', label: 'Mobile', sectionId: 'cp_main', order: 5, colSpan: 6, align: 'left', visible: true },
      { key: 'creditLimit', label: 'Credit Limit (Rs)', sectionId: 'cp_main', order: 6, colSpan: 6, align: 'right', visible: true },
      { key: 'billingAddress', label: 'Billing Address', sectionId: 'cp_main', order: 7, colSpan: 12, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'customer_master',
    'Current Layout (Customer Master Form)',
    'Billing Customer GSTIN, Credit Terms & Opening Balance form.',
    entry,
    print
  );
}

function buildSupplierMasterPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 's_sec_main', title: 'Vendor / Fuel Pump Details', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'supplierName', label: 'Supplier / Pump Name', defaultLabel: 'Supplier / Pump Name', fieldType: 'text', sectionId: 's_sec_main', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'supplierType', label: 'Vendor Category', defaultLabel: 'Vendor Category', fieldType: 'select', sectionId: 's_sec_main', order: 2, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'gstin', label: 'GSTIN', defaultLabel: 'GSTIN', fieldType: 'text', sectionId: 's_sec_main', order: 3, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'contactPerson', label: 'Contact Person', defaultLabel: 'Contact Person', fieldType: 'text', sectionId: 's_sec_main', order: 4, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'mobile', label: 'Mobile Number', defaultLabel: 'Mobile Number', fieldType: 'text', sectionId: 's_sec_main', order: 5, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'email', label: 'Email', defaultLabel: 'Email', fieldType: 'text', sectionId: 's_sec_main', order: 6, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'paymentTermsDays', label: 'Credit Terms (Days)', defaultLabel: 'Credit Terms (Days)', fieldType: 'number', sectionId: 's_sec_main', order: 7, colSpan: 4, align: 'right', visible: true, required: false },
      { key: 'openingBalance', label: 'Opening Balance (Rs)', defaultLabel: 'Opening Balance (Rs)', fieldType: 'number', sectionId: 's_sec_main', order: 8, colSpan: 4, align: 'right', visible: true, required: false },
      { key: 'balanceType', label: 'Cr / Dr', defaultLabel: 'Cr / Dr', fieldType: 'select', sectionId: 's_sec_main', order: 9, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'address', label: 'Pump / Vendor Address', defaultLabel: 'Pump / Vendor Address', fieldType: 'textarea', sectionId: 's_sec_main', order: 10, colSpan: 12, minHeightPx: 56, align: 'left', visible: true, required: false },
      { key: 'status', label: 'Status', defaultLabel: 'Status', fieldType: 'select', sectionId: 's_sec_main', order: 11, colSpan: 6, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'SUPPLIER / PUMP MASTER PROFILE',
    headerSubtitle: 'VENDOR & ACCOUNTS PAYABLE RECORD',
    showReceiverSign: false,
    sections: [{ id: 'sp_main', title: 'Vendor Details', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'supplierName', label: 'Supplier Name', sectionId: 'sp_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'supplierType', label: 'Category', sectionId: 'sp_main', order: 2, colSpan: 6, align: 'left', visible: true },
      { key: 'gstin', label: 'GSTIN', sectionId: 'sp_main', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'mobile', label: 'Mobile', sectionId: 'sp_main', order: 4, colSpan: 6, align: 'left', visible: true },
      { key: 'address', label: 'Address', sectionId: 'sp_main', order: 5, colSpan: 12, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'supplier_master',
    'Current Layout (Supplier Master Form)',
    'Fuel Pump, Workshop & Tyre Vendor onboarding and print profile.',
    entry,
    print
  );
}

function buildDieselEntryPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'de_sec_main', title: 'Fuel & Pump Issue Details', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'entryDate', label: 'Fuel Date', defaultLabel: 'Fuel Date', fieldType: 'date', sectionId: 'de_sec_main', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'vehicleId', label: 'Vehicle / Tanker', defaultLabel: 'Vehicle / Tanker', fieldType: 'searchable_select', sectionId: 'de_sec_main', order: 2, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'driverId', label: 'Driver', defaultLabel: 'Driver', fieldType: 'searchable_select', sectionId: 'de_sec_main', order: 3, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'pumpName', label: 'Fuel Pump / Station', defaultLabel: 'Fuel Pump / Station', fieldType: 'searchable_select', sectionId: 'de_sec_main', order: 4, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'quantityLitres', label: 'Quantity (Litres)', defaultLabel: 'Quantity (Litres)', fieldType: 'number', sectionId: 'de_sec_main', order: 5, colSpan: 4, align: 'right', visible: true, required: true, lockedVisible: true },
      { key: 'ratePerLitre', label: 'Rate / Litre (Rs)', defaultLabel: 'Rate / Litre (Rs)', fieldType: 'number', sectionId: 'de_sec_main', order: 6, colSpan: 4, align: 'right', visible: true, required: true, lockedVisible: true },
      { key: 'odometerReading', label: 'Odometer (KM)', defaultLabel: 'Odometer (KM)', fieldType: 'number', sectionId: 'de_sec_main', order: 7, colSpan: 4, align: 'right', visible: true, required: false },
      { key: 'invoiceNumber', label: 'Pump Slip / Invoice No.', defaultLabel: 'Pump Slip / Invoice No.', fieldType: 'text', sectionId: 'de_sec_main', order: 8, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'paymentMode', label: 'Payment Mode', defaultLabel: 'Payment Mode', fieldType: 'select', sectionId: 'de_sec_main', order: 9, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'remarks', label: 'Remarks', defaultLabel: 'Remarks', fieldType: 'text', sectionId: 'de_sec_main', order: 10, colSpan: 12, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    paperSize: 'A5',
    orientation: 'landscape',
    documentTitle: 'DIESEL ISSUE SLIP',
    headerSubtitle: 'FLEET FUEL LOG & PUMP ACKNOWLEDGEMENT',
    sections: [{ id: 'dep_main', title: 'Fuel Issue Details', order: 1, columns: 3, visible: true }],
    fields: [
      { key: 'entryDate', label: 'Date', sectionId: 'dep_main', order: 1, colSpan: 4, align: 'left', visible: true, bold: true },
      { key: 'vehicleNumber', label: 'Vehicle No.', sectionId: 'dep_main', order: 2, colSpan: 4, align: 'left', visible: true, bold: true },
      { key: 'invoiceNumber', label: 'Slip / Bill No.', sectionId: 'dep_main', order: 3, colSpan: 4, align: 'right', visible: true },
      { key: 'pumpName', label: 'Fuel Pump', sectionId: 'dep_main', order: 4, colSpan: 6, align: 'left', visible: true },
      { key: 'driverName', label: 'Driver', sectionId: 'dep_main', order: 5, colSpan: 6, align: 'left', visible: true },
      { key: 'quantityLitres', label: 'Quantity (Ltr)', sectionId: 'dep_main', order: 6, colSpan: 4, align: 'right', visible: true, bold: true },
      { key: 'ratePerLitre', label: 'Rate / Ltr (Rs)', sectionId: 'dep_main', order: 7, colSpan: 4, align: 'right', visible: true },
      { key: 'totalAmount', label: 'Total Amount (Rs)', sectionId: 'dep_main', order: 8, colSpan: 4, align: 'right', visible: true, bold: true },
      { key: 'remarks', label: 'Remarks', sectionId: 'dep_main', order: 9, colSpan: 12, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'diesel_entry',
    'Current Layout (Diesel Log Form)',
    'Fuel quantity, rate, odometer & pump slip entry form and diesel slip print.',
    entry,
    print
  );
}

function buildVehicleExpensePresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 've_sec_main', title: 'Vehicle Expense & Voucher Details', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'expenseDate', label: 'Expense Date', defaultLabel: 'Expense Date', fieldType: 'date', sectionId: 've_sec_main', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'vehicleId', label: 'Vehicle / Tanker', defaultLabel: 'Vehicle / Tanker', fieldType: 'searchable_select', sectionId: 've_sec_main', order: 2, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'category', label: 'Expense Category', defaultLabel: 'Expense Category', fieldType: 'searchable_select', sectionId: 've_sec_main', order: 3, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'amount', label: 'Amount (Rs)', defaultLabel: 'Amount (Rs)', fieldType: 'number', sectionId: 've_sec_main', order: 4, colSpan: 6, align: 'right', visible: true, required: true, lockedVisible: true },
      { key: 'paymentMode', label: 'Payment Mode', defaultLabel: 'Payment Mode', fieldType: 'select', sectionId: 've_sec_main', order: 5, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'accountName', label: 'Paid From Account', defaultLabel: 'Paid From Account', fieldType: 'searchable_select', sectionId: 've_sec_main', order: 6, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'referenceNumber', label: 'Reference / Bill No.', defaultLabel: 'Reference / Bill No.', fieldType: 'text', sectionId: 've_sec_main', order: 7, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'remarks', label: 'Narration / Remarks', defaultLabel: 'Narration / Remarks', fieldType: 'text', sectionId: 've_sec_main', order: 8, colSpan: 6, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    paperSize: 'A5',
    orientation: 'landscape',
    documentTitle: 'VEHICLE EXPENSE VOUCHER',
    headerSubtitle: 'MAINTENANCE, TOLL & TRIP EXPENSE SLIP',
    sections: [{ id: 'vep_main', title: 'Expense Voucher Particulars', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'expenseDate', label: 'Voucher Date', sectionId: 'vep_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'vehicleNumber', label: 'Vehicle No.', sectionId: 'vep_main', order: 2, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'category', label: 'Expense Head', sectionId: 'vep_main', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'amount', label: 'Amount (Rs)', sectionId: 'vep_main', order: 4, colSpan: 6, align: 'right', visible: true, bold: true },
      { key: 'paymentMode', label: 'Payment Mode', sectionId: 'vep_main', order: 5, colSpan: 6, align: 'left', visible: true },
      { key: 'accountName', label: 'Paid From Ledger', sectionId: 'vep_main', order: 6, colSpan: 6, align: 'left', visible: true },
      { key: 'referenceNumber', label: 'Ref / Bill No.', sectionId: 'vep_main', order: 7, colSpan: 6, align: 'left', visible: true },
      { key: 'remarks', label: 'Remarks', sectionId: 'vep_main', order: 8, colSpan: 6, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'vehicle_expense',
    'Current Layout (Vehicle Expense Form)',
    'Trip expense, tyre, workshop & toll entry form and voucher slip print.',
    entry,
    print
  );
}

function buildConsignorConsigneePresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'cc_sec_main', title: 'Consignor / Consignee Party Details', order: 1, columns: 2, spacing: 'normal', visible: true },
      { id: 'cc_sec_map', title: 'Smart Plant / Delivery Location Mapping (Optional)', order: 2, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'name', label: 'Party Name', defaultLabel: 'Party Name', fieldType: 'text', sectionId: 'cc_sec_main', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'partyType', label: 'Party Type', defaultLabel: 'Party Type', fieldType: 'select', sectionId: 'cc_sec_main', order: 2, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'gstin', label: 'GSTIN', defaultLabel: 'GSTIN', fieldType: 'text', sectionId: 'cc_sec_main', order: 3, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'linkedCustomerId', label: 'Linked Customer', defaultLabel: 'Linked Customer', fieldType: 'searchable_select', sectionId: 'cc_sec_main', order: 4, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'billingMode', label: 'Billing Configuration', defaultLabel: 'Billing Configuration', fieldType: 'select', sectionId: 'cc_sec_main', order: 5, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'city', label: 'City', defaultLabel: 'City', fieldType: 'text', sectionId: 'cc_sec_main', order: 6, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'mobile', label: 'Mobile', defaultLabel: 'Mobile', fieldType: 'text', sectionId: 'cc_sec_main', order: 7, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'contactPerson', label: 'Contact Person', defaultLabel: 'Contact Person', fieldType: 'text', sectionId: 'cc_sec_main', order: 8, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'address', label: 'Address', defaultLabel: 'Address', fieldType: 'textarea', sectionId: 'cc_sec_main', order: 9, colSpan: 12, minHeightPx: 56, align: 'left', visible: true, required: false },
      { key: 'status', label: 'Status', defaultLabel: 'Status', fieldType: 'select', sectionId: 'cc_sec_main', order: 10, colSpan: 6, align: 'left', visible: false, required: false },
      { key: 'mapAddress', label: 'Exact Map / Plant Address', defaultLabel: 'Exact Map / Plant Address', fieldType: 'text', sectionId: 'cc_sec_map', order: 11, colSpan: 12, align: 'left', visible: true, required: false, placeholder: 'e.g. GIDC Phase III, Vatva, Ahmedabad, Gujarat' },
      { key: 'landmark', label: 'Landmark / Gate / Terminal', defaultLabel: 'Landmark / Gate / Terminal', fieldType: 'text', sectionId: 'cc_sec_map', order: 12, colSpan: 12, align: 'left', visible: true, required: false, placeholder: 'e.g. Near Gate 2, Industrial Estate' },
      { key: 'latitude', label: 'Latitude (Optional)', defaultLabel: 'Latitude (Optional)', fieldType: 'decimal', sectionId: 'cc_sec_map', order: 13, colSpan: 6, align: 'right', visible: true, required: false, placeholder: 'e.g. 22.968500' },
      { key: 'longitude', label: 'Longitude (Optional)', defaultLabel: 'Longitude (Optional)', fieldType: 'decimal', sectionId: 'cc_sec_map', order: 14, colSpan: 6, align: 'right', visible: true, required: false, placeholder: 'e.g. 72.642300' },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'CONSIGNOR / CONSIGNEE PROFILE',
    headerSubtitle: 'PARTY MASTER RECORD',
    showReceiverSign: false,
    sections: [{ id: 'ccp_main', title: 'Party Information', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'name', label: 'Party Name', sectionId: 'ccp_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'partyType', label: 'Role', sectionId: 'ccp_main', order: 2, colSpan: 6, align: 'left', visible: true },
      { key: 'gstin', label: 'GSTIN', sectionId: 'ccp_main', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'city', label: 'City', sectionId: 'ccp_main', order: 4, colSpan: 6, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'consignor_consignee',
    'Current Layout (Party Master Form)',
    'Consignor & Consignee KYC, linked billing customer, and party register columns.',
    entry,
    print
  );
}

function buildFreightRatesPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'fr_sec_main', title: 'Customer Freight & Driver Trip Salary Rate Contract', order: 1, columns: 3, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'customerId', label: 'Customer', defaultLabel: 'Customer', fieldType: 'searchable_select', sectionId: 'fr_sec_main', order: 1, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'productName', label: 'Product', defaultLabel: 'Product', fieldType: 'searchable_select', sectionId: 'fr_sec_main', order: 2, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'rateBasis', label: 'Rate Basis', defaultLabel: 'Rate Basis', fieldType: 'select', sectionId: 'fr_sec_main', order: 3, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'fromStation', label: 'Loading Station', defaultLabel: 'Loading Station', fieldType: 'searchable_select', sectionId: 'fr_sec_main', order: 4, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'toStation', label: 'Destination Station', defaultLabel: 'Destination Station', fieldType: 'searchable_select', sectionId: 'fr_sec_main', order: 5, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'rateAmount', label: 'Freight Rate (Rs)', defaultLabel: 'Freight Rate (Rs)', fieldType: 'number', sectionId: 'fr_sec_main', order: 6, colSpan: 2, align: 'right', visible: true, required: true, lockedVisible: true },
      { key: 'driverSalaryRate', label: 'Driver Sal. (Rs)', defaultLabel: 'Driver Sal. (Rs)', fieldType: 'number', sectionId: 'fr_sec_main', order: 7, colSpan: 2, align: 'right', visible: true, required: false },
      { key: 'effectiveFrom', label: 'Effective From', defaultLabel: 'Effective From', fieldType: 'date', sectionId: 'fr_sec_main', order: 8, colSpan: 4, align: 'left', visible: false, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'FREIGHT RATE CONTRACT',
    headerSubtitle: 'LANE & SALARY TARIFF SCHEDULE',
    showReceiverSign: false,
    sections: [{ id: 'frp_main', title: 'Rate Details', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'customerName', label: 'Customer', sectionId: 'frp_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'productName', label: 'Product', sectionId: 'frp_main', order: 2, colSpan: 6, align: 'left', visible: true },
      { key: 'fromStation', label: 'From Station', sectionId: 'frp_main', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'toStation', label: 'To Station', sectionId: 'frp_main', order: 4, colSpan: 6, align: 'left', visible: true },
      { key: 'rateAmount', label: 'Freight Rate', sectionId: 'frp_main', order: 5, colSpan: 6, align: 'right', visible: true, bold: true },
      { key: 'driverSalaryRate', label: 'Driver Salary', sectionId: 'frp_main', order: 6, colSpan: 6, align: 'right', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'freight_rates',
    'Current Layout (Freight Rate Contract Form)',
    'Customer lane freight rate & driver trip salary matrix form and table columns.',
    entry,
    print
  );
}

function buildReferenceMastersPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'rm_sec_main', title: 'Reference Master Entry', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'name', label: 'Entry Name', defaultLabel: 'Entry Name', fieldType: 'text', sectionId: 'rm_sec_main', order: 1, colSpan: 8, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'code', label: 'Code / Short Tag', defaultLabel: 'Code / Short Tag', fieldType: 'text', sectionId: 'rm_sec_main', order: 2, colSpan: 4, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'REFERENCE MASTER ENTRY',
    headerSubtitle: 'OPERATIONAL MASTER LIST',
    showReceiverSign: false,
    sections: [{ id: 'rmp_main', title: 'Master Details', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'name', label: 'Name', sectionId: 'rmp_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'code', label: 'Code', sectionId: 'rmp_main', order: 2, colSpan: 6, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'reference_masters',
    'Current Layout (Reference Master Form)',
    'Products, Stations, Loading Locations, Pumps, Banks & Expense Categories entry form.',
    entry,
    print
  );
}

function buildPurchaseBillPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'pb_sec_main', title: 'Vendor Purchase Bill Header & GST Terms', order: 1, columns: 4, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'supplierId', label: 'Supplier / Vendor Party', defaultLabel: 'Supplier / Vendor Party', fieldType: 'searchable_select', sectionId: 'pb_sec_main', order: 1, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'vendorBillNo', label: 'Vendor Invoice No.', defaultLabel: 'Vendor Invoice No.', fieldType: 'text', sectionId: 'pb_sec_main', order: 2, colSpan: 3, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'expenseAccountId', label: 'Expense Ledger', defaultLabel: 'Expense Ledger', fieldType: 'searchable_select', sectionId: 'pb_sec_main', order: 3, colSpan: 3, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'billDate', label: 'Bill Date', defaultLabel: 'Bill Date', fieldType: 'date', sectionId: 'pb_sec_main', order: 4, colSpan: 3, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'dueDate', label: 'Due Date', defaultLabel: 'Due Date', fieldType: 'date', sectionId: 'pb_sec_main', order: 5, colSpan: 3, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'vehicleId', label: 'Vehicle (Optional)', defaultLabel: 'Vehicle (Optional)', fieldType: 'searchable_select', sectionId: 'pb_sec_main', order: 6, colSpan: 3, align: 'left', visible: true, required: false },
      { key: 'gstMode', label: 'GST Mode', defaultLabel: 'GST Mode', fieldType: 'select', sectionId: 'pb_sec_main', order: 7, colSpan: 2, align: 'left', visible: true, required: false },
      { key: 'tdsRate', label: 'TDS %', defaultLabel: 'TDS %', fieldType: 'number', sectionId: 'pb_sec_main', order: 8, colSpan: 2, align: 'right', visible: true, required: false },
      { key: 'remarks', label: 'Purchase Remarks / Challan Ref', defaultLabel: 'Purchase Remarks / Challan Ref', fieldType: 'text', sectionId: 'pb_sec_main', order: 9, colSpan: 8, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'PURCHASE BILL VOUCHER',
    headerSubtitle: 'VENDOR INVOICE & INPUT GST ITC RECORD',
    showReceiverSign: false,
    sections: [{ id: 'pbp_main', title: 'Bill Details', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'billNumber', label: 'Bill No.', sectionId: 'pbp_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'billDate', label: 'Bill Date', sectionId: 'pbp_main', order: 2, colSpan: 6, align: 'right', visible: true },
      { key: 'supplierName', label: 'Supplier', sectionId: 'pbp_main', order: 3, colSpan: 6, align: 'left', visible: true },
      { key: 'netPayable', label: 'Net Payable (Rs)', sectionId: 'pbp_main', order: 4, colSpan: 6, align: 'right', visible: true, bold: true },
    ],
  });

  return buildSinglePresetModule(
    'purchase_bill',
    'Current Layout (Purchase Bill Entry)',
    'Vendor GST Purchase Bill header fields, TDS settings, and Purchase Register columns.',
    entry,
    print
  );
}

function buildVoucherEntryPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 've_v_main', title: 'Double-Entry Voucher Particulars', order: 1, columns: 3, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'voucherType', label: 'Voucher Type', defaultLabel: 'Voucher Type', fieldType: 'select', sectionId: 've_v_main', order: 1, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'voucherDate', label: 'Voucher Date', defaultLabel: 'Voucher Date', fieldType: 'date', sectionId: 've_v_main', order: 2, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'amount', label: 'Amount (Rs)', defaultLabel: 'Amount (Rs)', fieldType: 'number', sectionId: 've_v_main', order: 3, colSpan: 4, align: 'right', visible: true, required: true, lockedVisible: true },
      { key: 'paymentSupplierId', label: 'Supplier Filter (Pending Bills)', defaultLabel: 'Supplier Filter (Pending Bills)', fieldType: 'searchable_select', sectionId: 've_v_main', order: 4, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'drAccountId', label: 'Debit Account (Dr)', defaultLabel: 'Debit Account (Dr)', fieldType: 'searchable_select', sectionId: 've_v_main', order: 5, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'crAccountId', label: 'Credit Account (Cr)', defaultLabel: 'Credit Account (Cr)', fieldType: 'searchable_select', sectionId: 've_v_main', order: 6, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'chequeNo', label: 'Cheque No.', defaultLabel: 'Cheque No.', fieldType: 'text', sectionId: 've_v_main', order: 7, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'referenceNo', label: 'Reference / UTR', defaultLabel: 'Reference / UTR', fieldType: 'text', sectionId: 've_v_main', order: 8, colSpan: 4, align: 'left', visible: true, required: false },
      { key: 'narration', label: 'Narration', defaultLabel: 'Narration', fieldType: 'text', sectionId: 've_v_main', order: 9, colSpan: 12, align: 'left', visible: true, required: true, lockedVisible: true },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'ACCOUNTING VOUCHER',
    headerSubtitle: 'DOUBLE-ENTRY LEDGER POSTING',
    showReceiverSign: false,
    sections: [{ id: 'vep_v_main', title: 'Voucher Summary', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'voucherNumber', label: 'Voucher No.', sectionId: 'vep_v_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'voucherDate', label: 'Date', sectionId: 'vep_v_main', order: 2, colSpan: 6, align: 'right', visible: true },
      { key: 'narration', label: 'Narration', sectionId: 'vep_v_main', order: 3, colSpan: 12, align: 'left', visible: true },
    ],
  });

  return buildSinglePresetModule(
    'voucher_entry',
    'Current Layout (Voucher Entry & Day Book)',
    'Payment, Receipt, Journal & Contra voucher fields and Day Book list columns.',
    entry,
    print
  );
}

function buildChartOfAccountsPresets(): SystemTemplateDefinition[] {
  const entry: EntryLayoutConfig = {
    formStyleVariant: 'standard',
    sections: [
      { id: 'coa_sec_main', title: 'Ledger Account Configuration', order: 1, columns: 2, spacing: 'normal', visible: true },
    ],
    fields: [
      { key: 'code', label: 'Ledger Code', defaultLabel: 'Ledger Code', fieldType: 'text', sectionId: 'coa_sec_main', order: 1, colSpan: 4, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'accountName', label: 'Ledger Name', defaultLabel: 'Ledger Name', fieldType: 'text', sectionId: 'coa_sec_main', order: 2, colSpan: 8, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'accountGroup', label: 'Account Group', defaultLabel: 'Account Group', fieldType: 'select', sectionId: 'coa_sec_main', order: 3, colSpan: 6, align: 'left', visible: true, required: true, lockedVisible: true },
      { key: 'subType', label: 'Sub-Type', defaultLabel: 'Sub-Type', fieldType: 'select', sectionId: 'coa_sec_main', order: 4, colSpan: 6, align: 'left', visible: true, required: false },
      { key: 'openingBalance', label: 'Opening Balance (Rs)', defaultLabel: 'Opening Balance (Rs)', fieldType: 'number', sectionId: 'coa_sec_main', order: 5, colSpan: 6, align: 'right', visible: true, required: false },
      { key: 'openingSide', label: 'Opening Side', defaultLabel: 'Opening Side', fieldType: 'select', sectionId: 'coa_sec_main', order: 6, colSpan: 6, align: 'left', visible: true, required: false },
    ],
  };

  const print = basePrintConfig({
    variant: 'custom',
    documentTitle: 'CHART OF ACCOUNTS LEDGER',
    headerSubtitle: 'GENERAL LEDGER MASTER',
    showReceiverSign: false,
    sections: [{ id: 'coap_main', title: 'Account Details', order: 1, columns: 2, visible: true }],
    fields: [
      { key: 'code', label: 'Code', sectionId: 'coap_main', order: 1, colSpan: 6, align: 'left', visible: true, bold: true },
      { key: 'accountName', label: 'Account Name', sectionId: 'coap_main', order: 2, colSpan: 6, align: 'left', visible: true, bold: true },
    ],
  });

  return buildSinglePresetModule(
    'chart_of_accounts',
    'Current Layout (Chart of Accounts)',
    'Create / Edit Ledger Account fields and Trial Balance table columns.',
    entry,
    print
  );
}

export interface ModuleCoreProtections {
  lockedVisibleEntryKeys: string[];
  lockedRequiredEntryKeys: string[];
  calculatedEntryKeys: string[];
  lockedVisiblePrintKeys: string[];
}

export const MODULE_CORE_PROTECTIONS: Record<ErpFormModuleKey, ModuleCoreProtections> = {
  loading: {
    lockedVisibleEntryKeys: [
      'lrNumber',
      'lrDate',
      'loadingStation',
      'destinationStation',
      'productName',
      'vehicleId',
      'driverDisplayText',
      'netWeight',
      'customerId',
      'freightRate',
    ],
    lockedRequiredEntryKeys: [
      'lrNumber',
      'lrDate',
      'loadingStation',
      'destinationStation',
      'productName',
      'vehicleId',
      'customerId',
      'freightRate',
    ],
    calculatedEntryKeys: ['driverDisplayText', 'netWeight'],
    lockedVisiblePrintKeys: [
      'lrNumber',
      'lrDate',
      'loadingStation',
      'destinationStation',
      'productName',
      'vehicleNumber',
      'netWeight',
      'totalFreight',
    ],
  },
  lr_entry: {
    lockedVisibleEntryKeys: [
      'lrNumber',
      'lrDate',
      'loadingStation',
      'destinationStation',
      'productName',
      'vehicleId',
      'driverDisplayText',
      'netWeight',
      'customerId',
      'freightRate',
    ],
    lockedRequiredEntryKeys: [
      'lrNumber',
      'lrDate',
      'loadingStation',
      'destinationStation',
      'productName',
      'vehicleId',
      'customerId',
      'freightRate',
    ],
    calculatedEntryKeys: ['driverDisplayText', 'netWeight'],
    lockedVisiblePrintKeys: [
      'lrNumber',
      'lrDate',
      'loadingStation',
      'destinationStation',
      'productName',
      'vehicleNumber',
      'netWeight',
      'totalFreight',
    ],
  },
  unloading: {
    lockedVisibleEntryKeys: ['unloadingDate', 'unloadingNetWeight'],
    lockedRequiredEntryKeys: ['unloadingDate'],
    calculatedEntryKeys: ['unloadingNetWeight'],
    lockedVisiblePrintKeys: [
      'lrNumber',
      'lrDate',
      'unloadingDate',
      'vehicleNumber',
      'loadedNetWeight',
      'unloadingNetWeight',
      'shortageQty',
    ],
  },
  billing: {
    lockedVisibleEntryKeys: ['selectedBillLrId', 'billCustomerId'],
    lockedRequiredEntryKeys: ['selectedBillLrId', 'billCustomerId'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: [
      'invoiceNumber',
      'invoiceDate',
      'partyName',
      'lrNumber',
      'taxableAmount',
      'gstAmount',
      'totalAmount',
    ],
  },
  vehicle_master: {
    lockedVisibleEntryKeys: ['registrationNumber', 'vehicleType', 'ownerName'],
    lockedRequiredEntryKeys: ['registrationNumber', 'vehicleType', 'ownerName'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['registrationNumber', 'vehicleType', 'ownerName', 'status'],
  },
  driver_master: {
    lockedVisibleEntryKeys: ['fullName', 'fatherName', 'mobile', 'licenceNumber'],
    lockedRequiredEntryKeys: ['fullName', 'fatherName', 'mobile', 'licenceNumber'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['fullName', 'fatherName', 'mobile', 'licenceNumber'],
  },
  customer_master: {
    lockedVisibleEntryKeys: ['customerName', 'companyName', 'mobile'],
    lockedRequiredEntryKeys: ['customerName', 'companyName', 'mobile'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['customerName', 'companyName', 'mobile'],
  },
  supplier_master: {
    lockedVisibleEntryKeys: ['supplierName', 'mobile'],
    lockedRequiredEntryKeys: ['supplierName', 'mobile'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['supplierName', 'supplierType', 'mobile'],
  },
  consignor_consignee: {
    lockedVisibleEntryKeys: ['name'],
    lockedRequiredEntryKeys: ['name'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['name', 'partyType'],
  },
  freight_rates: {
    lockedVisibleEntryKeys: ['customerId', 'productName', 'fromStation', 'toStation', 'rateAmount'],
    lockedRequiredEntryKeys: ['customerId', 'productName', 'fromStation', 'toStation', 'rateAmount'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['customerName', 'productName', 'fromStation', 'toStation', 'rateAmount'],
  },
  reference_masters: {
    lockedVisibleEntryKeys: ['name'],
    lockedRequiredEntryKeys: ['name'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['name'],
  },
  diesel_entry: {
    lockedVisibleEntryKeys: ['entryDate', 'vehicleId', 'pumpName', 'quantityLitres', 'ratePerLitre'],
    lockedRequiredEntryKeys: ['entryDate', 'vehicleId', 'pumpName', 'quantityLitres', 'ratePerLitre'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: [
      'entryDate',
      'vehicleNumber',
      'pumpName',
      'quantityLitres',
      'ratePerLitre',
      'totalAmount',
    ],
  },
  vehicle_expense: {
    lockedVisibleEntryKeys: ['expenseDate', 'vehicleId', 'category', 'amount', 'accountName'],
    lockedRequiredEntryKeys: ['expenseDate', 'vehicleId', 'category', 'amount', 'accountName'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['expenseDate', 'vehicleNumber', 'category', 'amount', 'accountName'],
  },
  purchase_bill: {
    lockedVisibleEntryKeys: ['supplierId', 'vendorBillNo', 'expenseAccountId', 'billDate', 'dueDate'],
    lockedRequiredEntryKeys: ['supplierId', 'vendorBillNo', 'expenseAccountId', 'billDate', 'dueDate'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['billNumber', 'billDate', 'supplierName', 'netPayable'],
  },
  voucher_entry: {
    lockedVisibleEntryKeys: [
      'voucherType',
      'voucherDate',
      'amount',
      'drAccountId',
      'crAccountId',
      'narration',
    ],
    lockedRequiredEntryKeys: [
      'voucherType',
      'voucherDate',
      'amount',
      'drAccountId',
      'crAccountId',
      'narration',
    ],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['voucherNumber', 'voucherDate', 'narration'],
  },
  chart_of_accounts: {
    lockedVisibleEntryKeys: ['code', 'accountName', 'accountGroup'],
    lockedRequiredEntryKeys: ['code', 'accountName', 'accountGroup'],
    calculatedEntryKeys: [],
    lockedVisiblePrintKeys: ['code', 'accountName'],
  },
};

export function getModuleCoreProtections(moduleKey: ErpFormModuleKey): ModuleCoreProtections {
  return MODULE_CORE_PROTECTIONS[moduleKey];
}

export function isCoreProtectedEntryField(moduleKey: ErpFormModuleKey, fieldKey: string): boolean {
  return MODULE_CORE_PROTECTIONS[moduleKey].lockedVisibleEntryKeys.includes(fieldKey);
}

export function isCoreRequiredEntryField(moduleKey: ErpFormModuleKey, fieldKey: string): boolean {
  return MODULE_CORE_PROTECTIONS[moduleKey].lockedRequiredEntryKeys.includes(fieldKey);
}

export function isCalculatedEntryField(moduleKey: ErpFormModuleKey, fieldKey: string): boolean {
  return MODULE_CORE_PROTECTIONS[moduleKey].calculatedEntryKeys.includes(fieldKey);
}

export function isCoreProtectedPrintField(moduleKey: ErpFormModuleKey, fieldKey: string): boolean {
  return MODULE_CORE_PROTECTIONS[moduleKey].lockedVisiblePrintKeys.includes(fieldKey);
}

export function applyCoreFieldProtections(
  config: EntryLayoutConfig,
  moduleKey: ErpFormModuleKey
): EntryLayoutConfig {
  const prot = MODULE_CORE_PROTECTIONS[moduleKey];
  const lockVis = new Set(prot.lockedVisibleEntryKeys);
  const lockReq = new Set(prot.lockedRequiredEntryKeys);

  const protectedSectionIds = new Set<string>();
  const fields = config.fields.map((f) => {
    const isLockedVis = lockVis.has(f.key);
    const isLockedReq = lockReq.has(f.key);
    const isHelper = isVisualHelperFieldType(f.fieldType);
    if (isLockedVis) protectedSectionIds.add(f.sectionId);
    return {
      ...f,
      visible: isLockedVis ? true : f.visible,
      required: isHelper ? false : isLockedReq ? true : f.required,
      lockedVisible: isLockedVis || Boolean(f.lockedVisible),
      lockedRequired: isLockedReq || Boolean(f.lockedRequired),
    };
  });

  const sections = config.sections.map((s) =>
    protectedSectionIds.has(s.id) ? { ...s, visible: true } : s
  );

  return {
    ...config,
    sections,
    fields,
  };
}

export function applyCorePrintProtections(
  config: PrintLayoutConfig,
  moduleKey: ErpFormModuleKey
): PrintLayoutConfig {
  const prot = MODULE_CORE_PROTECTIONS[moduleKey];
  const lockPrint = new Set(prot.lockedVisiblePrintKeys);
  const protectedPrintSectionIds = new Set<string>();

  const fields = config.fields.map((f) => {
    const isLocked = lockPrint.has(f.key);
    if (isLocked) protectedPrintSectionIds.add(f.sectionId);
    return {
      ...f,
      visible: isLocked ? true : f.visible,
      lockedVisible: isLocked || Boolean(f.lockedVisible),
    };
  });

  const sections = config.sections.map((s) =>
    protectedPrintSectionIds.has(s.id) ? { ...s, visible: true } : s
  );

  return {
    ...config,
    sections,
    fields,
  };
}

export function validateProtectedFormTemplate(
  moduleKey: ErpFormModuleKey,
  payload: {
    entryConfig: EntryLayoutConfig;
    editConfig: EntryLayoutConfig;
    printConfig: PrintLayoutConfig;
    syncEditWithEntry: boolean;
  }
): { valid: boolean; error?: string } {
  const prot = MODULE_CORE_PROTECTIONS[moduleKey];
  const configsToCheck: Array<{ name: string; cfg: EntryLayoutConfig }> = [
    { name: 'Entry Form', cfg: payload.entryConfig },
  ];
  if (!payload.syncEditWithEntry) {
    configsToCheck.push({ name: 'Edit Form', cfg: payload.editConfig });
  }

  for (const { name, cfg } of configsToCheck) {
    const fieldMap = new Map(cfg.fields.map((f) => [f.key, f]));
    const sectionMap = new Map(cfg.sections.map((s) => [s.id, s]));

    for (const key of prot.lockedVisibleEntryKeys) {
      const f = fieldMap.get(key);
      if (!f) {
        return {
          valid: false,
          error: `${name}: Mandatory or calculated core field "${key}" cannot be deleted.`,
        };
      }
      if (!f.visible) {
        return {
          valid: false,
          error: `${name}: Core or calculated field "${f.label || key}" cannot be hidden.`,
        };
      }
      const sec = sectionMap.get(f.sectionId);
      if (!sec || !sec.visible) {
        return {
          valid: false,
          error: `${name}: Section "${sec?.title || f.sectionId}" contains core field "${f.label || key}" and cannot be hidden or deleted.`,
        };
      }
    }

    for (const key of prot.lockedRequiredEntryKeys) {
      const f = fieldMap.get(key);
      if (!f || !f.required) {
        return {
          valid: false,
          error: `${name}: Mandatory core field "${f?.label || key}" must remain Required.`,
        };
      }
    }

    const formulaCheck = validateBuiltinFormulas(cfg.fields);
    if (!formulaCheck.valid) {
      return {
        valid: false,
        error: `${name}: ${formulaCheck.error}`,
      };
    }
  }

  const printFieldMap = new Map(payload.printConfig.fields.map((f) => [f.key, f]));
  const printSectionMap = new Map(payload.printConfig.sections.map((s) => [s.id, s]));
  for (const key of prot.lockedVisiblePrintKeys) {
    const pf = printFieldMap.get(key);
    if (!pf) {
      return {
        valid: false,
        error: `Print Layout: Core or calculated output field "${key}" cannot be deleted.`,
      };
    }
    if (!pf.visible) {
      return {
        valid: false,
        error: `Print Layout: Core or calculated output field "${pf.label || key}" cannot be skipped.`,
      };
    }
    if (printSectionMap.size > 0) {
      const psec = printSectionMap.get(pf.sectionId);
      if (!psec || !psec.visible) {
        return {
          valid: false,
          error: `Print Layout: Section "${psec?.title || pf.sectionId}" contains required print field "${pf.label || key}" and cannot be hidden.`,
        };
      }
    }
  }

  return { valid: true };
}

export function buildDefaultTemplatesForModule(moduleKey: ErpFormModuleKey): SystemTemplateDefinition[] {
  let defs: SystemTemplateDefinition[];
  switch (moduleKey) {
    case 'loading':
      defs = buildLoadingPresets('loading');
      break;
    case 'lr_entry':
      defs = buildLoadingPresets('lr_entry');
      break;
    case 'unloading':
      defs = buildUnloadingPresets();
      break;
    case 'billing':
      defs = buildBillingPresets();
      break;
    case 'purchase_bill':
      defs = buildPurchaseBillPresets();
      break;
    case 'voucher_entry':
      defs = buildVoucherEntryPresets();
      break;
    case 'chart_of_accounts':
      defs = buildChartOfAccountsPresets();
      break;
    case 'vehicle_master':
      defs = buildVehicleMasterPresets();
      break;
    case 'driver_master':
      defs = buildDriverMasterPresets();
      break;
    case 'customer_master':
      defs = buildCustomerMasterPresets();
      break;
    case 'consignor_consignee':
      defs = buildConsignorConsigneePresets();
      break;
    case 'supplier_master':
      defs = buildSupplierMasterPresets();
      break;
    case 'freight_rates':
      defs = buildFreightRatesPresets();
      break;
    case 'reference_masters':
      defs = buildReferenceMastersPresets();
      break;
    case 'diesel_entry':
      defs = buildDieselEntryPresets();
      break;
    case 'vehicle_expense':
      defs = buildVehicleExpensePresets();
      break;
  }

  return defs.map((def) => ({
    ...def,
    entryConfig: applyCoreFieldProtections(def.entryConfig, moduleKey),
    editConfig: applyCoreFieldProtections(def.editConfig, moduleKey),
    printConfig: applyCorePrintProtections(def.printConfig, moduleKey),
  }));
}

export function buildAllSystemTemplates(): SystemTemplateDefinition[] {
  return ERP_FORM_MODULES.flatMap((m) => buildDefaultTemplatesForModule(m.key));
}

/**
 * Ensures any newly added system fields appear seamlessly inside previously saved custom configs
 * without altering existing user customizations, hidden flags, or custom fields, while enforcing core protections.
 */
export function mergeMissingSystemFields(
  saved: EntryLayoutConfig,
  moduleKey: ErpFormModuleKey
): EntryLayoutConfig {
  const defaults = buildDefaultTemplatesForModule(moduleKey)[0]?.entryConfig;
  if (!defaults) return applyCoreFieldProtections(saved, moduleKey);

  const existingKeys = new Set(saved.fields.map((f) => f.key));
  const sectionIds = new Set(saved.sections.map((s) => s.id));
  const fallbackSectionId = saved.sections[0]?.id || defaults.sections[0]?.id || 'sec_main';

  const sections = [...saved.sections];
  for (const ds of defaults.sections) {
    if (!sectionIds.has(ds.id)) {
      sections.push({ ...ds, order: sections.length + 1 });
      sectionIds.add(ds.id);
    }
  }

  const fields = [...saved.fields];
  for (const df of defaults.fields) {
    if (!existingKeys.has(df.key)) {
      fields.push({
        ...df,
        sectionId: sectionIds.has(df.sectionId) ? df.sectionId : fallbackSectionId,
        order: fields.length + 1,
      });
    }
  }

  return applyCoreFieldProtections(
    {
      ...saved,
      sections: sections.sort((a, b) => a.order - b.order),
      fields: fields.sort((a, b) => a.order - b.order),
    },
    moduleKey
  );
}

/**
 * Ensures list column configurations always have valid default columns, preserves user order/visibility,
 * and syncs any custom fields configured on Entry/Edit forms cleanly into the table columns.
 */
export function mergeMissingListColumns(
  saved: ListLayoutConfig | null | undefined,
  moduleKey: ErpFormModuleKey,
  entryConfig?: EntryLayoutConfig | null,
  editConfig?: EntryLayoutConfig | null
): ListLayoutConfig {
  const defaults = buildDefaultListConfig(moduleKey);
  const customFieldMap = new Map<string, FormFieldConfig>();
  for (const src of [entryConfig, editConfig]) {
    if (!src?.fields) continue;
    for (const f of src.fields) {
      if (isVisualHelperFieldType(f.fieldType)) continue;
      if ((f.isCustom || f.key.startsWith('cf_')) && !customFieldMap.has(f.key)) {
        customFieldMap.set(f.key, f);
      }
    }
  }
  const hasEntryContext = Boolean(entryConfig || editConfig);

  if (!saved || !Array.isArray(saved.columns) || saved.columns.length === 0) {
    const baseCols = cloneDeep(defaults).columns;
    let nextOrder = baseCols.length + 1;
    for (const cf of customFieldMap.values()) {
      baseCols.push(
        col(cf.key, cf.label, nextOrder++, {
          visible: true,
          align: cf.align || 'left',
          isCustom: true,
        })
      );
      baseCols[baseCols.length - 1].fieldType = cf.fieldType;
    }
    return { columns: baseCols };
  }

  const defaultByKey = new Map(defaults.columns.map((c) => [c.key, c]));
  const seen = new Set<string>();
  const columns: ListColumnConfig[] = [];

  for (const c of saved.columns) {
    if (!c || typeof c.key !== 'string' || seen.has(c.key)) continue;
    const isCustomCol = Boolean(c.isCustom || c.key.startsWith('cf_'));
    if (isCustomCol && hasEntryContext && !customFieldMap.has(c.key)) {
      // Custom field was removed from both Entry & Edit configs
      continue;
    }
    seen.add(c.key);
    const def = defaultByKey.get(c.key);
    const cf = customFieldMap.get(c.key);
    const lockedVisible = def?.lockedVisible ?? c.lockedVisible;
    columns.push({
      key: c.key,
      label: (c.label || cf?.label || def?.label || c.key).trim(),
      defaultLabel: def?.defaultLabel || cf?.defaultLabel || c.defaultLabel || c.label || c.key,
      visible: lockedVisible ? true : Boolean(c.visible),
      order: typeof c.order === 'number' ? c.order : columns.length + 1,
      align: c.align || cf?.align || def?.align || 'left',
      lockedVisible,
      isCustom: isCustomCol || undefined,
      fieldType: cf?.fieldType || c.fieldType,
    });
  }

  for (const def of defaults.columns) {
    if (!seen.has(def.key)) {
      columns.push({
        ...def,
        order: columns.length + 1,
      });
      seen.add(def.key);
    }
  }

  for (const cf of customFieldMap.values()) {
    if (!seen.has(cf.key)) {
      const nextCol = col(cf.key, cf.label, columns.length + 1, {
        visible: true,
        align: cf.align || 'left',
        isCustom: true,
      });
      nextCol.fieldType = cf.fieldType;
      columns.push(nextCol);
      seen.add(cf.key);
    }
  }

  return {
    columns: columns
      .sort((a, b) => a.order - b.order)
      .map((c, idx) => ({ ...c, order: idx + 1 })),
  };
}

export function buildFallbackTemplate(moduleKey: ErpFormModuleKey, companyId = 0): FormLayoutTemplate {
  const defs = buildDefaultTemplatesForModule(moduleKey);
  const def = defs[0];
  return {
    id: 0,
    companyId,
    moduleKey,
    templateKey: def.templateKey,
    name: def.name,
    description: def.description,
    isSystemPreset: true,
    isActive: true,
    syncEditWithEntry: def.syncEditWithEntry,
    entryConfig: cloneDeep(def.entryConfig),
    editConfig: cloneDeep(def.editConfig),
    printConfig: cloneDeep(def.printConfig),
    listConfig: cloneDeep(def.listConfig),
  };
}

const RECENT_LR_PROPERTIES = [
  { key: 'lrNumber', label: 'LR No.' },
  { key: 'lrDate', label: 'LR Date' },
  { key: 'loadingStation', label: 'From Station (Loading)' },
  { key: 'destinationStation', label: 'To Station (Destination)' },
  { key: 'route', label: 'Route (From → To)' },
  { key: 'productName', label: 'Product / Material' },
  { key: 'vehicleNumber', label: 'Vehicle No.' },
  { key: 'driverName', label: 'Driver Name' },
  { key: 'customerName', label: 'Billing Customer' },
  { key: 'consignorName', label: 'Consignor' },
  { key: 'consigneeName', label: 'Consignee' },
  { key: 'netWeight', label: 'Net Weight (MT)' },
  { key: 'totalFreight', label: 'Total Freight (₹)' },
  { key: 'poNumber', label: 'PO / DO No.' },
  { key: 'freightOrderNumber', label: 'Freight Order No.' },
  { key: 'unloadingStatus', label: 'Unloading Status' },
  { key: 'podStatus', label: 'POD Status' },
];

const RECENT_DIESEL_PROPERTIES = [
  { key: 'entryDate', label: 'Diesel Date' },
  { key: 'pumpName', label: 'Fuel Pump Name' },
  { key: 'quantityLitres', label: 'Quantity (Litres)' },
  { key: 'ratePerLitre', label: 'Rate / Litre (₹)' },
  { key: 'totalAmount', label: 'Total Fuel Amount (₹)' },
  { key: 'odometerReading', label: 'Last Odometer (KM)' },
  { key: 'invoiceNumber', label: 'Diesel Slip / Invoice No.' },
];

const VEHICLE_MASTER_PROPERTIES = [
  { key: 'registrationNumber', label: 'Registration No.' },
  { key: 'vehicleType', label: 'Vehicle Type' },
  { key: 'ownershipType', label: 'Ownership Type' },
  { key: 'ownerName', label: 'Owner Name' },
  { key: 'capacityMt', label: 'Capacity (MT)' },
  { key: 'fastagId', label: 'FASTag ID' },
  { key: 'fastagBank', label: 'FASTag Bank' },
  { key: 'fuelType', label: 'Fuel Type' },
  { key: 'insuranceExpiry', label: 'Insurance Expiry Date' },
  { key: 'fitnessExpiry', label: 'Fitness Expiry Date' },
  { key: 'permitExpiry', label: 'Permit Expiry Date' },
  { key: 'assignedDriverId', label: 'Assigned Driver ID' },
  { key: 'assignedDriverName', label: 'Assigned Driver Name' },
  { key: 'assignedDriverMobile', label: 'Assigned Driver Mobile' },
  { key: 'assignedDriverLicence', label: 'Assigned Driver Licence No.' },
];

const VEHICLE_AUTOFILL_TRIGGER: BuiltinAutoFillTriggerMeta = {
  triggerField: 'vehicleId',
  triggerLabel: 'Vehicle / Tanker',
  sourceModuleKey: 'vehicles',
  sourceModuleLabel: 'Vehicle Master',
  sourceProperties: [
    ...VEHICLE_MASTER_PROPERTIES,
    { key: 'latestLrNumber', label: 'Most Recent LR No.' },
    { key: 'latestLrRoute', label: 'Most Recent LR Route' },
    { key: 'latestLrProduct', label: 'Most Recent LR Product' },
  ],
  sources: [
    {
      sourceKey: 'most_recent_lr_by_vehicle',
      label: 'Most Recent LR of this Vehicle (LR Entry)',
      description: 'Automatically looks up the latest LR / Bilty recorded for the selected vehicle.',
      kind: 'recent_transaction',
      sourceProperties: RECENT_LR_PROPERTIES,
    },
    {
      sourceKey: 'vehicles',
      label: 'Vehicle Master Record',
      description: 'Reads vehicle specs, owner, FASTag, expiries, and currently assigned driver.',
      kind: 'master',
      sourceProperties: VEHICLE_MASTER_PROPERTIES,
    },
    {
      sourceKey: 'most_recent_diesel_by_vehicle',
      label: 'Most Recent Diesel Entry of this Vehicle',
      description: 'Looks up the last fuel slip, pump, rate, and odometer reading for this vehicle.',
      kind: 'recent_transaction',
      sourceProperties: RECENT_DIESEL_PROPERTIES,
    },
  ],
};

const CUSTOMER_MASTER_PROPERTIES = [
  { key: 'customerName', label: 'Customer Name' },
  { key: 'companyName', label: 'Company Legal Name' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'pan', label: 'PAN' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'email', label: 'Email' },
  { key: 'contactPerson', label: 'Contact Person' },
  { key: 'paymentTermsDays', label: 'Credit Terms (Days)' },
  { key: 'creditLimit', label: 'Credit Limit (₹)' },
  { key: 'billingAddress', label: 'Billing Address' },
  { key: 'address', label: 'Office Address' },
];

const CUSTOMER_AUTOFILL_TRIGGER: BuiltinAutoFillTriggerMeta = {
  triggerField: 'customerId',
  triggerLabel: 'Billing Customer',
  sourceModuleKey: 'customers',
  sourceModuleLabel: 'Customer Master',
  sourceProperties: CUSTOMER_MASTER_PROPERTIES,
  sources: [
    {
      sourceKey: 'customers',
      label: 'Customer Master Record',
      description: 'Reads GSTIN, PAN, contact details, billing address, and credit terms.',
      kind: 'master',
      sourceProperties: CUSTOMER_MASTER_PROPERTIES,
    },
    {
      sourceKey: 'most_recent_lr_by_customer',
      label: 'Most Recent LR of this Customer (LR Entry)',
      description: 'Reads the latest LR number, route, product, or freight rate for this customer.',
      kind: 'recent_transaction',
      sourceProperties: RECENT_LR_PROPERTIES,
    },
  ],
};

const SUPPLIER_MASTER_PROPERTIES = [
  { key: 'supplierName', label: 'Supplier Name' },
  { key: 'supplierType', label: 'Supplier Type' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'email', label: 'Email' },
  { key: 'contactPerson', label: 'Contact Person' },
  { key: 'address', label: 'Address' },
  { key: 'paymentTermsDays', label: 'Credit Terms (Days)' },
];

const SUPPLIER_AUTOFILL_TRIGGER: BuiltinAutoFillTriggerMeta = {
  triggerField: 'supplierId',
  triggerLabel: 'Supplier / Pump',
  sourceModuleKey: 'suppliers',
  sourceModuleLabel: 'Supplier Master',
  sourceProperties: SUPPLIER_MASTER_PROPERTIES,
  sources: [
    {
      sourceKey: 'suppliers',
      label: 'Supplier & Pump Master Record',
      description: 'Reads supplier GSTIN, contact details, address, and credit terms.',
      kind: 'master',
      sourceProperties: SUPPLIER_MASTER_PROPERTIES,
    },
  ],
};

const DRIVER_MASTER_PROPERTIES = [
  { key: 'fullName', label: 'Driver Full Name' },
  { key: 'fatherName', label: "Father's Name" },
  { key: 'mobile', label: 'Mobile' },
  { key: 'licenceNumber', label: 'Licence No.' },
  { key: 'licenceExpiry', label: 'Licence Expiry Date' },
  { key: 'salaryType', label: 'Salary Type' },
  { key: 'salaryRate', label: 'Salary Rate (₹)' },
  { key: 'assignedVehicleNumber', label: 'Assigned Vehicle Reg. No.' },
];

const DRIVER_AUTOFILL_TRIGGER: BuiltinAutoFillTriggerMeta = {
  triggerField: 'driverId',
  triggerLabel: 'Driver',
  sourceModuleKey: 'drivers',
  sourceModuleLabel: 'Driver Master',
  sourceProperties: DRIVER_MASTER_PROPERTIES,
  sources: [
    {
      sourceKey: 'drivers',
      label: 'Driver Master Record',
      description: 'Reads driver KYC, mobile, licence details, salary, and assigned vehicle.',
      kind: 'master',
      sourceProperties: DRIVER_MASTER_PROPERTIES,
    },
    {
      sourceKey: 'most_recent_lr_by_driver',
      label: 'Most Recent LR of this Driver (LR Entry)',
      description: 'Looks up the latest LR / trip driven by this driver.',
      kind: 'recent_transaction',
      sourceProperties: RECENT_LR_PROPERTIES,
    },
  ],
};

const PARTY_MASTER_PROPERTIES = [
  { key: 'name', label: 'Party Name' },
  { key: 'city', label: 'City' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'contactPerson', label: 'Contact Person' },
  { key: 'address', label: 'Address' },
  { key: 'linkedCustomerId', label: 'Linked Billing Customer ID' },
  { key: 'linkedCustomerName', label: 'Linked Billing Customer Name' },
  { key: 'linkedCustomerGstin', label: 'Linked Billing Customer GSTIN' },
];

const CONSIGNOR_AUTOFILL_TRIGGER: BuiltinAutoFillTriggerMeta = {
  triggerField: 'consignorId',
  triggerLabel: 'Consignor (Sender)',
  sourceModuleKey: 'consignors_consignees',
  sourceModuleLabel: 'Consignor / Consignee Master',
  sourceProperties: PARTY_MASTER_PROPERTIES,
  sources: [
    {
      sourceKey: 'consignors_consignees',
      label: 'Consignor Master Record',
      description: 'Reads consignor GSTIN, city, address, and linked billing customer.',
      kind: 'master',
      sourceProperties: PARTY_MASTER_PROPERTIES,
    },
    {
      sourceKey: 'most_recent_lr_by_consignor',
      label: 'Most Recent LR of this Consignor (LR Entry)',
      description: 'Looks up the latest LR created for this consignor.',
      kind: 'recent_transaction',
      sourceProperties: RECENT_LR_PROPERTIES,
    },
  ],
};

const CONSIGNEE_AUTOFILL_TRIGGER: BuiltinAutoFillTriggerMeta = {
  triggerField: 'consigneeId',
  triggerLabel: 'Consignee (Receiver)',
  sourceModuleKey: 'consignors_consignees',
  sourceModuleLabel: 'Consignor / Consignee Master',
  sourceProperties: PARTY_MASTER_PROPERTIES,
  sources: [
    {
      sourceKey: 'consignors_consignees',
      label: 'Consignee Master Record',
      description: 'Reads consignee GSTIN, city, address, and linked billing customer.',
      kind: 'master',
      sourceProperties: PARTY_MASTER_PROPERTIES,
    },
    {
      sourceKey: 'most_recent_lr_by_consignee',
      label: 'Most Recent LR of this Consignee (LR Entry)',
      description: 'Looks up the latest LR created for this consignee.',
      kind: 'recent_transaction',
      sourceProperties: RECENT_LR_PROPERTIES,
    },
  ],
};

export function getSupportedAutoFillTriggersForModule(
  moduleKey: ErpFormModuleKey
): BuiltinAutoFillTriggerMeta[] {
  switch (moduleKey) {
    case 'loading':
    case 'lr_entry':
      return [
        VEHICLE_AUTOFILL_TRIGGER,
        CUSTOMER_AUTOFILL_TRIGGER,
        CONSIGNOR_AUTOFILL_TRIGGER,
        CONSIGNEE_AUTOFILL_TRIGGER,
      ];
    case 'diesel_entry':
      return [
        VEHICLE_AUTOFILL_TRIGGER,
        DRIVER_AUTOFILL_TRIGGER,
        SUPPLIER_AUTOFILL_TRIGGER,
      ];
    case 'vehicle_expense':
      return [VEHICLE_AUTOFILL_TRIGGER];
    case 'billing':
      return [CUSTOMER_AUTOFILL_TRIGGER];
    case 'purchase_bill':
      return [SUPPLIER_AUTOFILL_TRIGGER, VEHICLE_AUTOFILL_TRIGGER];
    case 'voucher_entry':
      return [SUPPLIER_AUTOFILL_TRIGGER, CUSTOMER_AUTOFILL_TRIGGER];
    case 'freight_rates':
      return [CUSTOMER_AUTOFILL_TRIGGER];
    case 'consignor_consignee':
      return [
        {
          ...CUSTOMER_AUTOFILL_TRIGGER,
          triggerField: 'linkedCustomerId',
          triggerLabel: 'Linked Billing Customer',
        },
      ];
    case 'driver_master':
      return [
        {
          ...VEHICLE_AUTOFILL_TRIGGER,
          triggerField: 'assignedVehicleId',
          triggerLabel: 'Assigned Vehicle',
        },
      ];
    default:
      return [];
  }
}
