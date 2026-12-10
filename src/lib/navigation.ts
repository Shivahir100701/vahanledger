import type { OrderToLrPrefillDetail } from '../shared/orders-types';

export type { OrderToLrPrefillDetail };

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
  subTab?: string; // e.g. 'docs_expiry' for Vehicle Master
}

/**
 * Global ERP navigator to open the edit drawer/modal for any entry:
 * LR number, Bill number, Vehicle number, Driver, Customer, Supplier, Voucher, Diesel slip.
 */
export function navigateToEdit(detail: ErpNavigateEditDetail) {
  window.dispatchEvent(new CustomEvent<ErpNavigateEditDetail>('erp_navigate_edit', { detail }));
}

export interface RouteMapNavDetail {
  fromStation: string;
  toStation: string;
  returnStation?: string;
  terminalJetty?: string;
  consigneeId?: number | null;
  consigneeName?: string;
  consigneeAddress?: string;
  lrId?: number;
  lrNumber?: string;
  vehicleId?: number;
  vehicleReg?: string;
  vehicleType?: string;
  driverId?: number;
  customerId?: number;
  productName?: string;
  netWeight?: string | number;
  freightRate?: string | number;
  totalFreight?: string | number;
  loadedKm?: number | null;
  returnKm?: number | null;
  totalRoundTripKm?: number | null;
  label?: string;
}

/**
 * Navigates to the Google Maps Route & Fleet Map view preloaded with a corridor or LR trip.
 */
export function navigateToRouteMap(detail: RouteMapNavDetail) {
  window.dispatchEvent(new CustomEvent<RouteMapNavDetail>('erp_navigate_route_map', { detail }));
}

export interface RouteBenchmarkPrefillDetail {
  tab: 'route_benchmarks';
  fromStation: string;
  toStation: string;
  distanceKm?: number;
}

export function navigateToCreateLrFromOrder(detail: OrderToLrPrefillDetail) {
  window.dispatchEvent(
    new CustomEvent<OrderToLrPrefillDetail>('erp_navigate_create_lr_from_order', { detail })
  );
}

export function navigateToLr360(lrId: number) {
  window.dispatchEvent(new CustomEvent<{ lrId: number }>('erp_navigate_lr_360', { detail: { lrId } }));
}

export function prefillRouteBenchmark(detail: Omit<RouteBenchmarkPrefillDetail, 'tab'>) {
  try {
    window.sessionStorage.setItem('vl_other_masters_tab', 'route_benchmarks');
    window.sessionStorage.setItem('vl_benchmark_prefill', JSON.stringify(detail));
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(
    new CustomEvent<RouteBenchmarkPrefillDetail>('vahanledger:other-masters-tab', {
      detail: { tab: 'route_benchmarks', ...detail },
    })
  );
}
