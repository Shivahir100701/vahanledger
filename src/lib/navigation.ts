export type EditTargetType =
  | 'vehicle'
  | 'lr'
  | 'diesel'
  | 'expense'
  | 'purchase_bill'
  | 'voucher'
  | 'customer'
  | 'driver'
  | 'supplier';

export interface ErpNavigateEditDetail {
  type: EditTargetType;
  id?: number;
  identifier?: string; // registrationNumber, billNumber, lrNumber, voucherNumber, name
}

/**
 * Global ERP navigator to open the edit drawer/modal for any entry:
 * LR number, Bill number, Vehicle number, Driver, Customer, Supplier, Voucher, Diesel slip.
 */
export function navigateToEdit(detail: ErpNavigateEditDetail) {
  window.dispatchEvent(new CustomEvent<ErpNavigateEditDetail>('erp_navigate_edit', { detail }));
}
