import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  Edit3,
  FilePlus2,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { SearchableSelect } from './SearchableSelect';
import { SuggestFilterInput } from './SuggestFilterInput';
import { navigateToCreateLrFromOrder, navigateToLr360 } from '../lib/navigation';
import {
  DispatchConflictEntry,
  OrderVehiclePlanItem,
  PARTY_ORDER_STATUS_LABELS,
  PartyOrderItem,
  PartyOrderStatus,
  VehicleRecommendationItem,
} from '../shared/orders-types';
import { FREIGHT_RATE_BASES } from '../shared/erp-new-modules';

interface CustomerOption {
  id: number;
  customerName: string;
  city?: string | null;
}

interface SupplierOption {
  id: number;
  supplierName: string;
  supplierType: string;
  mobile?: string | null;
}

interface DriverOption {
  id: number;
  fullName: string;
  fatherName: string;
  assignedVehicleId?: number | null;
}

interface ReferenceOption {
  id: number;
  masterType: string;
  name: string;
  code?: string | null;
}

interface FreightRateRow {
  id: number;
  customerId: number;
  fromStation: string;
  toStation: string;
  productName: string;
  rate: string;
  rateBasis?: string;
  status: string;
}

const fmtMt = (n: number) => `${Number(n || 0).toFixed(2)} MT`;
const fmtInr = (n: number) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STATUS_TEXT_CLASS: Record<PartyOrderStatus, string> = {
  open: 'text-amber-700 dark:text-amber-300',
  partially_planned: 'text-blue-700 dark:text-blue-300',
  planned: 'text-indigo-700 dark:text-indigo-300',
  in_progress: 'text-sky-700 dark:text-sky-300',
  partially_delivered: 'text-teal-700 dark:text-teal-300',
  completed: 'text-emerald-700 dark:text-emerald-300',
  cancelled: 'text-slate-500 dark:text-slate-400',
};

const TAG_TEXT_CLASS: Record<VehicleRecommendationItem['recommendationTag'], string> = {
  Recommended: 'text-emerald-700 dark:text-emerald-300 font-semibold',
  'Returning Soon': 'text-blue-700 dark:text-blue-300 font-medium',
  'Busy / Conflict': 'text-amber-700 dark:text-amber-300 font-medium',
  'Under Maintenance': 'text-rose-700 dark:text-rose-300 font-medium',
};

const todayIso = () => new Date().toISOString().slice(0, 10);

export function OrdersPlanningView() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('operations.write');

  const [subTab, setSubTab] = useState<'orders' | 'planning'>('orders');
  const [orders, setOrders] = useState<PartyOrderItem[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [stations, setStations] = useState<ReferenceOption[]>([]);
  const [products, setProducts] = useState<ReferenceOption[]>([]);
  const [freightRates, setFreightRates] = useState<FreightRateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  // Order create/edit drawer
  const [orderDrawerOpen, setOrderDrawerOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<PartyOrderItem | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderForm, setOrderForm] = useState({
    orderNumber: '',
    orderDate: todayIso(),
    customerId: '',
    loadingLocation: 'Kandla',
    destinationStation: '',
    productName: '',
    orderedQtyMt: '',
    deliveryDeadline: '',
    freightRate: '',
    rateBasis: 'loading_weight',
    status: 'open',
    remarks: '',
  });

  // Planning Board state
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [recommendations, setRecommendations] = useState<VehicleRecommendationItem[]>([]);
  const [loadingRecs, setLoadingRecs] = useState(false);

  // Assign vehicle modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [planForm, setPlanForm] = useState({
    ownershipType: 'own' as 'own' | 'market',
    vehicleId: '',
    vehicleNumber: '',
    marketVendorId: '',
    driverId: '',
    plannedQtyMt: '',
    plannedDispatchDate: todayIso(),
    plannedReturnDate: '',
    remarks: '',
    overrideConflict: false,
    overrideReason: '',
  });
  const [activeConflicts, setActiveConflicts] = useState<DispatchConflictEntry[]>([]);
  const [conflictErrorMsg, setConflictErrorMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ordRes, custRes, supRes, drvRes, refRes, rateRes] = await Promise.all([
        apiRequest<PartyOrderItem[]>('/api/orders'),
        apiRequest<CustomerOption[]>('/api/masters/customers'),
        apiRequest<SupplierOption[]>('/api/masters/suppliers'),
        apiRequest<DriverOption[]>('/api/masters/drivers'),
        apiRequest<ReferenceOption[]>('/api/masters/references'),
        apiRequest<FreightRateRow[]>('/api/masters/freight-rates').catch(() => []),
      ]);
      const ordList = Array.isArray(ordRes) ? ordRes : [];
      setOrders(ordList);
      setCustomers(Array.isArray(custRes) ? custRes : []);
      setSuppliers(Array.isArray(supRes) ? supRes : []);
      setDrivers(Array.isArray(drvRes) ? drvRes : []);
      const refs = Array.isArray(refRes) ? refRes : [];
      setStations(refs.filter((r) => r.masterType === 'station'));
      setProducts(refs.filter((r) => r.masterType === 'product'));
      setFreightRates(Array.isArray(rateRes) ? rateRes : []);

      setSelectedOrderId((prev) => {
        if (prev && ordList.some((o) => o.id === prev)) return prev;
        const firstActive = ordList.find((o) => o.status !== 'completed' && o.status !== 'cancelled');
        return firstActive?.id ?? ordList[0]?.id ?? null;
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to load party orders and dispatch masters.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) || null,
    [orders, selectedOrderId]
  );

  const loadRecommendations = useCallback(async (orderId: number | null) => {
    if (!orderId) {
      setRecommendations([]);
      return;
    }
    setLoadingRecs(true);
    try {
      const res = await apiRequest<{ vehicles: VehicleRecommendationItem[] }>(
        `/api/orders/planning-recommendations?orderId=${orderId}`
      );
      setRecommendations(Array.isArray(res?.vehicles) ? res.vehicles : []);
    } catch {
      setRecommendations([]);
    } finally {
      setLoadingRecs(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'planning' && selectedOrderId) {
      void loadRecommendations(selectedOrderId);
    }
  }, [subTab, selectedOrderId, loadRecommendations]);

  // Auto-suggest matching active freight rate when Party + Route + Product selected
  const matchedContractRate = useMemo(() => {
    if (!orderForm.customerId) return null;
    const cid = Number(orderForm.customerId);
    const norm = (s: string) => s.trim().toLowerCase();
    return (
      freightRates.find(
        (r) =>
          r.status === 'active' &&
          r.customerId === cid &&
          norm(r.fromStation) === norm(orderForm.loadingLocation) &&
          norm(r.toStation) === norm(orderForm.destinationStation) &&
          (!orderForm.productName || norm(r.productName) === norm(orderForm.productName))
      ) || null
    );
  }, [
    freightRates,
    orderForm.customerId,
    orderForm.loadingLocation,
    orderForm.destinationStation,
    orderForm.productName,
  ]);

  const kpis = useMemo(() => {
    const active = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'completed');
    return {
      activeCount: active.length,
      totalOrderedMt: active.reduce((s, o) => s + o.orderedQtyMt, 0),
      totalPlannedMt: active.reduce((s, o) => s + o.plannedQtyMt, 0),
      totalLoadedMt: active.reduce((s, o) => s + o.actualLoadedMt, 0),
      totalDeliveredMt: active.reduce((s, o) => s + o.deliveredMt, 0),
      totalPendingMt: active.reduce((s, o) => s + o.pendingToLoadMt, 0),
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter && o.status !== statusFilter) return false;
      if (!q) return true;
      return [
        o.orderNumber,
        o.customerName,
        o.loadingLocation,
        o.destinationStation,
        o.productName,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [orders, searchQuery, statusFilter]);

  const searchSuggestions = useMemo(
    () =>
      orders.flatMap((o) => [
        { value: o.orderNumber, label: o.orderNumber, subLabel: `${o.customerName} · ${o.productName}` },
        { value: o.customerName, label: o.customerName, subLabel: `${o.loadingLocation} → ${o.destinationStation}` },
      ]),
    [orders]
  );

  const marketVendorOptions = useMemo(() => {
    const preferred = suppliers.filter(
      (s) => s.supplierType === 'market_vehicle_owner' || s.supplierType === 'other'
    );
    const list = preferred.length > 0 ? preferred : suppliers;
    return list.map((s) => ({
      value: String(s.id),
      label: s.supplierName,
      subLabel: s.mobile || s.supplierType.replace(/_/g, ' '),
    }));
  }, [suppliers]);

  const openNewOrderDrawer = () => {
    setEditingOrder(null);
    setOrderForm({
      orderNumber: '',
      orderDate: todayIso(),
      customerId: '',
      loadingLocation: 'Kandla',
      destinationStation: '',
      productName: '',
      orderedQtyMt: '',
      deliveryDeadline: '',
      freightRate: '',
      rateBasis: 'loading_weight',
      status: 'open',
      remarks: '',
    });
    setOrderDrawerOpen(true);
  };

  const openEditOrderDrawer = (o: PartyOrderItem) => {
    setEditingOrder(o);
    setOrderForm({
      orderNumber: o.orderNumber,
      orderDate: o.orderDate,
      customerId: String(o.customerId),
      loadingLocation: o.loadingLocation,
      destinationStation: o.destinationStation,
      productName: o.productName,
      orderedQtyMt: String(o.orderedQtyMt),
      deliveryDeadline: o.deliveryDeadline || '',
      freightRate: String(o.freightRate || ''),
      rateBasis: o.rateBasis || 'loading_weight',
      status: o.status,
      remarks: o.remarks || '',
    });
    setOrderDrawerOpen(true);
  };

  const handleSaveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOrder(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        orderNumber: orderForm.orderNumber.trim(),
        orderDate: orderForm.orderDate,
        customerId: Number(orderForm.customerId),
        loadingLocation: orderForm.loadingLocation.trim(),
        destinationStation: orderForm.destinationStation.trim(),
        productName: orderForm.productName.trim(),
        orderedQtyMt: Number(orderForm.orderedQtyMt),
        deliveryDeadline: orderForm.deliveryDeadline || null,
        freightRate: Number(orderForm.freightRate || 0),
        rateBasis: orderForm.rateBasis,
        status: editingOrder ? orderForm.status : undefined,
        remarks: orderForm.remarks.trim() || null,
      };
      if (editingOrder) {
        await apiRequest(`/api/orders/${editingOrder.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice(`Updated Party Order ${payload.orderNumber || editingOrder.orderNumber}.`);
      } else {
        const created = await apiRequest<PartyOrderItem>('/api/orders', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSelectedOrderId(created.id);
        setNotice(`Created Party Order ${created.orderNumber} (${fmtMt(created.orderedQtyMt)}).`);
      }
      setOrderDrawerOpen(false);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to save party order.');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleDeleteOrder = async (o: PartyOrderItem) => {
    if (!window.confirm(`Delete Party Order ${o.orderNumber} (${o.customerName})?`)) return;
    setError(null);
    try {
      await apiRequest(`/api/orders/${o.id}`, { method: 'DELETE' });
      setNotice(`Deleted Party Order ${o.orderNumber}.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Unable to delete party order.');
    }
  };

  const openAssignModalForRecommended = (rec: VehicleRecommendationItem) => {
    if (!selectedOrder) return;
    const suggestedQty = Math.min(
      rec.capacityMt > 0 ? rec.capacityMt : 40,
      selectedOrder.unplannedMt > 0 ? selectedOrder.unplannedMt : selectedOrder.orderedQtyMt
    );
    const isMarketVeh = rec.ownershipType === 'market_hired';
    setActiveConflicts(rec.activeConflicts || []);
    setConflictErrorMsg(null);
    setPlanForm({
      ownershipType: isMarketVeh ? 'market' : 'own',
      vehicleId: String(rec.vehicleId),
      vehicleNumber: rec.registrationNumber,
      marketVendorId: rec.marketVendorId ? String(rec.marketVendorId) : '',
      driverId: rec.assignedDriverId ? String(rec.assignedDriverId) : '',
      plannedQtyMt: String(Number(suggestedQty.toFixed(2))),
      plannedDispatchDate: todayIso(),
      plannedReturnDate: '',
      remarks: '',
      overrideConflict: false,
      overrideReason: '',
    });
    setAssignModalOpen(true);
  };

  const openAssignMarketModal = () => {
    if (!selectedOrder) return;
    const suggestedQty = selectedOrder.unplannedMt > 0 ? Math.min(40, selectedOrder.unplannedMt) : 35;
    setActiveConflicts([]);
    setConflictErrorMsg(null);
    setPlanForm({
      ownershipType: 'market',
      vehicleId: '',
      vehicleNumber: '',
      marketVendorId: '',
      driverId: '',
      plannedQtyMt: String(Number(suggestedQty.toFixed(2))),
      plannedDispatchDate: todayIso(),
      plannedReturnDate: '',
      remarks: '',
      overrideConflict: false,
      overrideReason: '',
    });
    setAssignModalOpen(true);
  };

  const handleAssignVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setSavingPlan(true);
    setConflictErrorMsg(null);
    setError(null);
    try {
      await apiRequest(`/api/orders/${selectedOrder.id}/plans`, {
        method: 'POST',
        body: JSON.stringify({
          ownershipType: planForm.ownershipType,
          vehicleId: planForm.vehicleId ? Number(planForm.vehicleId) : null,
          vehicleNumber: planForm.vehicleNumber.trim().toUpperCase(),
          marketVendorId:
            planForm.ownershipType === 'market' && planForm.marketVendorId
              ? Number(planForm.marketVendorId)
              : null,
          driverId: planForm.driverId ? Number(planForm.driverId) : null,
          plannedQtyMt: Number(planForm.plannedQtyMt),
          plannedDispatchDate: planForm.plannedDispatchDate,
          plannedReturnDate: planForm.plannedReturnDate || null,
          remarks: planForm.remarks.trim() || null,
          overrideConflict: planForm.overrideConflict,
          overrideReason: planForm.overrideConflict ? planForm.overrideReason.trim() : null,
        }),
      });
      setAssignModalOpen(false);
      setNotice(`Assigned ${planForm.vehicleNumber.toUpperCase()} to Order ${selectedOrder.orderNumber}.`);
      await loadAll();
      await loadRecommendations(selectedOrder.id);
    } catch (err: any) {
      if (err?.code === 'DISPATCH_CONFLICT' || Array.isArray(err?.conflicts)) {
        setActiveConflicts(err.conflicts || []);
        setConflictErrorMsg(err.message || 'Active vehicle/driver dispatch conflict detected.');
      } else {
        setConflictErrorMsg(err?.message || 'Failed to assign vehicle.');
      }
    } finally {
      setSavingPlan(false);
    }
  };

  const handleRemovePlan = async (plan: OrderVehiclePlanItem) => {
    if (!window.confirm(`Remove planned vehicle ${plan.vehicleNumber} from this order?`)) return;
    setError(null);
    try {
      await apiRequest(`/api/orders/plans/${plan.id}`, { method: 'DELETE' });
      setNotice(`Removed vehicle ${plan.vehicleNumber} from dispatch plan.`);
      await loadAll();
      if (selectedOrderId) await loadRecommendations(selectedOrderId);
    } catch (err: any) {
      setError(err?.message || 'Unable to remove dispatch plan.');
    }
  };

  const handleLaunchCreateLr = (order: PartyOrderItem, plan?: OrderVehiclePlanItem) => {
    navigateToCreateLrFromOrder({
      orderId: order.id,
      orderPlanId: plan?.id ?? null,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      ownershipType: plan?.ownershipType || 'own',
      vehicleId: plan?.vehicleId ?? null,
      vehicleNumber: plan?.vehicleNumber,
      marketVendorId: plan?.marketVendorId ?? null,
      driverId: plan?.driverId ?? null,
      productName: order.productName,
      loadingStation: order.loadingLocation,
      destinationStation: order.destinationStation,
      freightRate: order.freightRate,
      rateBasis: order.rateBasis,
      plannedQtyMt: plan?.plannedQtyMt ?? order.pendingToLoadMt,
      lrDate: plan?.plannedDispatchDate || todayIso(),
    });
  };

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Party Orders & Dispatch Planning Board
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track ordered vs planned, loaded, delivered & pending MT and assign Own Fleet or Hired Market vehicles with live conflict protection.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openNewOrderDrawer}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              New Party Order
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'Active Orders', value: String(kpis.activeCount), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'Ordered Qty', value: fmtMt(kpis.totalOrderedMt), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'Planned Qty', value: fmtMt(kpis.totalPlannedMt), tone: 'text-indigo-700 dark:text-indigo-300' },
          { label: 'Actual Loaded', value: fmtMt(kpis.totalLoadedMt), tone: 'text-blue-700 dark:text-blue-300' },
          { label: 'Delivered Qty', value: fmtMt(kpis.totalDeliveredMt), tone: 'text-emerald-700 dark:text-emerald-300' },
          { label: 'Pending to Load', value: fmtMt(kpis.totalPendingMt), tone: 'text-amber-700 dark:text-amber-300' },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5"
          >
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {card.label}
            </div>
            <div className={`mt-1 text-base font-mono font-bold tabular-nums ${card.tone}`}>
              {card.value}
            </div>
          </div>
        ))}
      </div>

      {/* Feedback alerts */}
      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} className="text-rose-600 dark:text-rose-300">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-600 dark:text-emerald-300">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setSubTab('orders')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
            subTab === 'orders'
              ? 'border-blue-600 text-blue-700 dark:text-blue-400'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" />
          Party Orders ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('planning')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
            subTab === 'planning'
              ? 'border-blue-600 text-blue-700 dark:text-blue-400'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <CalendarRange className="w-3.5 h-3.5" />
          Dispatch Planning Board
        </button>
      </div>

      {/* TAB 1: PARTY ORDERS REGISTER */}
      {subTab === 'orders' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="w-full sm:w-80">
              <SuggestFilterInput
                value={searchQuery}
                onChange={setSearchQuery}
                suggestions={searchSuggestions}
                placeholder="Type 2+ chars to filter by order, party, route, product..."
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
            >
              <option value="">All Statuses</option>
              {(Object.keys(PARTY_ORDER_STATUS_LABELS) as PartyOrderStatus[]).map((st) => (
                <option key={st} value={st}>
                  {PARTY_ORDER_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-3 py-2.5">Order # / Date</th>
                  <th className="px-3 py-2.5">Party & Product</th>
                  <th className="px-3 py-2.5">Route</th>
                  <th className="px-3 py-2.5 text-right">Ordered</th>
                  <th className="px-3 py-2.5 text-right">Planned</th>
                  <th className="px-3 py-2.5 text-right">Loaded</th>
                  <th className="px-3 py-2.5 text-right">Delivered</th>
                  <th className="px-3 py-2.5 text-right">Pending</th>
                  <th className="px-3 py-2.5 text-right">Rate</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {loading ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      Loading party orders from PostgreSQL...
                    </td>
                  </tr>
                ) : filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No party orders match your current filter. Click "New Party Order" to add a customer dispatch order.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((o) => {
                    const loadedPct =
                      o.orderedQtyMt > 0 ? Math.min(100, Math.round((o.actualLoadedMt / o.orderedQtyMt) * 100)) : 0;
                    return (
                      <tr
                        key={o.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-3 py-2.5 align-top">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {o.orderNumber}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {o.orderDate}
                            {o.deliveryDeadline ? ` · Due ${o.deliveryDeadline}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{o.customerName}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{o.productName}</div>
                        </td>
                        <td className="px-3 py-2.5 align-top whitespace-nowrap">
                          <span className="text-slate-800 dark:text-slate-200">{o.loadingLocation}</span>
                          <span className="mx-1 text-slate-400">→</span>
                          <span className="text-slate-800 dark:text-slate-200">{o.destinationStation}</span>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {o.planCount} truck plan{o.planCount === 1 ? '' : 's'} · {o.lrCount} LR{o.lrCount === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {o.orderedQtyMt.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                          {o.plannedQtyMt.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums text-blue-700 dark:text-blue-300">
                          <div>{o.actualLoadedMt.toFixed(2)}</div>
                          <div className="w-16 ml-auto mt-1 h-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div className="h-full bg-blue-600" style={{ width: `${loadedPct}%` }} />
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                          {o.deliveredMt.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-300">
                          {o.pendingToLoadMt.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {o.freightRate > 0 ? fmtInr(o.freightRate) : '—'}
                          <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                            {FREIGHT_RATE_BASES.find((b) => b.key === o.rateBasis)?.label || o.rateBasis}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <span className={`text-xs font-semibold ${STATUS_TEXT_CLASS[o.status]}`}>
                            {PARTY_ORDER_STATUS_LABELS[o.status] || o.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedOrderId(o.id);
                                setSubTab('planning');
                              }}
                              className="px-2 py-1 text-[11px] font-semibold rounded border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                            >
                              Plan Vehicles
                            </button>
                            {canWrite && (
                              <>
                                <button
                                  type="button"
                                  title="Edit Order"
                                  onClick={() => openEditOrderDrawer(o)}
                                  className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {o.lrCount === 0 && (
                                  <button
                                    type="button"
                                    title="Delete Order"
                                    onClick={() => void handleDeleteOrder(o)}
                                    className="p-1.5 rounded text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: MANUAL DISPATCH PLANNING BOARD WITH RECOMMENDATIONS */}
      {subTab === 'planning' && (
        <div className="space-y-4">
          {/* Active Order Selector Strip */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="w-full md:w-[440px]">
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                  Active Party Order for Vehicle Dispatch Planning
                </label>
                <SearchableSelect
                  options={orders.map((o) => ({
                    value: String(o.id),
                    label: `${o.orderNumber} — ${o.customerName} (${o.productName})`,
                    subLabel: `${o.loadingLocation} → ${o.destinationStation} · Pending ${o.pendingToLoadMt.toFixed(2)} / ${o.orderedQtyMt.toFixed(2)} MT`,
                  }))}
                  value={selectedOrderId ? String(selectedOrderId) : ''}
                  onChange={(v) => setSelectedOrderId(v ? Number(v) : null)}
                  placeholder="Select a party order..."
                  allowEmpty={false}
                />
              </div>

              {selectedOrder && (
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div>
                    <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Ordered</div>
                    <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {fmtMt(selectedOrder.orderedQtyMt)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Planned</div>
                    <div className="font-mono font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                      {fmtMt(selectedOrder.plannedQtyMt)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Unplanned</div>
                    <div className="font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300">
                      {fmtMt(selectedOrder.unplannedMt)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Loaded</div>
                    <div className="font-mono font-bold tabular-nums text-blue-700 dark:text-blue-300">
                      {fmtMt(selectedOrder.actualLoadedMt)}
                    </div>
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={openAssignMarketModal}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      Assign Hired Market Vehicle
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {!selectedOrder ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Create or select a Party Order above to assign Own Fleet or Hired Market vehicles.
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              {/* Left 7 cols: Planned Vehicles & Linked LRs for Selected Order */}
              <div className="xl:col-span-7 space-y-4">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                        Assigned Vehicles for {selectedOrder.orderNumber}
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {selectedOrder.loadingLocation} → {selectedOrder.destinationStation} · {selectedOrder.productName}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {selectedOrder.plans.length} planned
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          <th className="px-3 py-2">Vehicle / Fleet</th>
                          <th className="px-3 py-2">Driver / Vendor</th>
                          <th className="px-3 py-2 text-right">Planned MT</th>
                          <th className="px-3 py-2">Dispatch</th>
                          <th className="px-3 py-2">Stage</th>
                          <th className="px-3 py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {selectedOrder.plans.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                              No vehicles planned yet. Pick a recommended vehicle on the right or assign a hired market vehicle.
                            </td>
                          </tr>
                        ) : (
                          selectedOrder.plans.map((pl) => (
                            <tr key={pl.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-3 py-2.5 align-top">
                                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                  {pl.vehicleNumber}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {pl.ownershipType === 'market' ? 'Market / Hired' : 'Own Fleet'}
                                </div>
                                {pl.conflictOverride && (
                                  <div className="mt-1 text-[10px] text-amber-700 dark:text-amber-300 flex items-center gap-1">
                                    <ShieldAlert className="w-3 h-3 shrink-0" />
                                    Override: {pl.conflictOverrideReason}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 align-top">
                                <div className="text-slate-800 dark:text-slate-200">
                                  {pl.driverName || 'Unassigned'}
                                </div>
                                {pl.marketVendorName && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    Vendor: {pl.marketVendorName}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                {pl.plannedQtyMt.toFixed(2)}
                                {pl.linkedLrNetWeight !== null && (
                                  <div className="text-[10px] font-normal text-blue-700 dark:text-blue-300">
                                    Actual {pl.linkedLrNetWeight.toFixed(2)}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 align-top font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                {pl.plannedDispatchDate}
                              </td>
                              <td className="px-3 py-2.5 align-top">
                                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                                  {pl.status}
                                </span>
                                {pl.linkedLrNumber && (
                                  <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                                    {pl.linkedLrNumber}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                                {pl.linkedLrId ? (
                                  <button
                                    type="button"
                                    onClick={() => navigateToLr360(pl.linkedLrId!)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
                                  >
                                    Open LR 360°
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                ) : (
                                  <div className="inline-flex items-center gap-1">
                                    {canWrite && (
                                      <button
                                        type="button"
                                        onClick={() => handleLaunchCreateLr(selectedOrder, pl)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white"
                                      >
                                        <FilePlus2 className="w-3 h-3" />
                                        Create LR
                                      </button>
                                    )}
                                    {canWrite && (
                                      <button
                                        type="button"
                                        title="Remove Plan"
                                        onClick={() => void handleRemovePlan(pl)}
                                        className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Direct Linked LRs summary */}
                {selectedOrder.linkedLrs.length > 0 && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                    <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                      Linked LRs ({selectedOrder.linkedLrs.length})
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {selectedOrder.linkedLrs.map((lr) => (
                        <div
                          key={lr.id}
                          className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              type="button"
                              onClick={() => navigateToLr360(lr.id)}
                              className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                            >
                              {lr.lrNumber}
                            </button>
                            <span className="font-mono text-slate-700 dark:text-slate-300">{lr.vehicleNumber}</span>
                            <span className="text-slate-500 dark:text-slate-400 truncate">{lr.driverName}</span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                            <span>Loaded {lr.netWeightMt.toFixed(2)} MT</span>
                            {lr.unloadingNetWeightMt !== null && (
                              <span className="text-emerald-700 dark:text-emerald-300">
                                Delivered {lr.unloadingNetWeightMt.toFixed(2)} MT
                              </span>
                            )}
                            <span className="text-[11px] font-sans uppercase text-slate-500 dark:text-slate-400">
                              {lr.loadingStatus}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right 5 cols: Ranked Vehicle Recommendations */}
              <div className="xl:col-span-5">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <h2 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                        Recommended Fleet Vehicles
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Ranked by Kandla/yard availability, capacity fit, driver readiness & GPS.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadRecommendations(selectedOrder.id)}
                      className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingRecs ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
                    {loadingRecs ? (
                      <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        Evaluating live vehicle availability & active dispatch conflicts...
                      </div>
                    ) : recommendations.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        No active company vehicles found in Vehicle Master.
                      </div>
                    ) : (
                      recommendations.map((rec) => (
                        <div
                          key={rec.vehicleId}
                          className="p-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {rec.registrationNumber}
                                </span>
                                <span className={`text-[11px] ${TAG_TEXT_CLASS[rec.recommendationTag]}`}>
                                  {rec.recommendationTag}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {rec.vehicleType} · Cap <span className="font-mono tabular-nums">{rec.capacityMt} MT</span> ·{' '}
                                {rec.assignedDriverName || 'No assigned driver'}
                              </div>
                            </div>
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => openAssignModalForRecommended(rec)}
                                className="px-2.5 py-1 text-[11px] font-semibold rounded border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 shrink-0"
                              >
                                Assign
                              </button>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>Stage: {rec.statusLabel}</span>
                            {rec.lastGpsLocation && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3" />
                                {rec.lastGpsLocation}
                              </span>
                            )}
                          </div>

                          {rec.activeConflicts.length > 0 && (
                            <div className="rounded border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                              Active conflict: {rec.activeConflicts[0].reference} ({rec.activeConflicts[0].route})
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CREATE / EDIT PARTY ORDER DRAWER */}
      {orderDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full overflow-y-auto flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  {editingOrder ? `Edit Party Order ${editingOrder.orderNumber}` : 'New Party Dispatch Order'}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Tonnage planned, loaded, delivered & pending will roll up automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOrderDrawerOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOrder} className="p-5 space-y-4 flex-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Order Number
                  </label>
                  <input
                    type="text"
                    value={orderForm.orderNumber}
                    onChange={(e) => setOrderForm((f) => ({ ...f, orderNumber: e.target.value }))}
                    placeholder="Auto-generated if blank"
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Order Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={orderForm.orderDate}
                    onChange={(e) => setOrderForm((f) => ({ ...f, orderDate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Party / Customer *
                </label>
                <SearchableSelect
                  options={customers.map((c) => ({
                    value: String(c.id),
                    label: c.customerName,
                    subLabel: c.city || undefined,
                  }))}
                  value={orderForm.customerId}
                  onChange={(v) => setOrderForm((f) => ({ ...f, customerId: v }))}
                  placeholder="Type 2+ chars to pick party..."
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Loading Location *
                  </label>
                  <SearchableSelect
                    options={stations.map((s) => ({ value: s.name, label: s.name, subLabel: s.code || undefined }))}
                    value={orderForm.loadingLocation}
                    onChange={(v) => setOrderForm((f) => ({ ...f, loadingLocation: v }))}
                    placeholder="Kandla / Origin..."
                    allowCustom
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Destination *
                  </label>
                  <SearchableSelect
                    options={stations.map((s) => ({ value: s.name, label: s.name, subLabel: s.code || undefined }))}
                    value={orderForm.destinationStation}
                    onChange={(v) => setOrderForm((f) => ({ ...f, destinationStation: v }))}
                    placeholder="Panipat / Destination..."
                    allowCustom
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Product / Commodity *
                  </label>
                  <SearchableSelect
                    options={products.map((p) => ({ value: p.name, label: p.name, subLabel: p.code || undefined }))}
                    value={orderForm.productName}
                    onChange={(v) => setOrderForm((f) => ({ ...f, productName: v }))}
                    placeholder="Select product..."
                    allowCustom
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Ordered Quantity (MT) *
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    value={orderForm.orderedQtyMt}
                    onChange={(e) => setOrderForm((f) => ({ ...f, orderedQtyMt: e.target.value }))}
                    placeholder="e.g. 200"
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {matchedContractRate && (
                <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="text-blue-800 dark:text-blue-200">
                    Active Contract Rate found: <strong className="font-mono">{fmtInr(Number(matchedContractRate.rate))}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setOrderForm((f) => ({
                        ...f,
                        freightRate: String(matchedContractRate.rate),
                        rateBasis: matchedContractRate.rateBasis || f.rateBasis,
                      }))
                    }
                    className="px-2 py-0.5 text-[11px] font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
                  >
                    Apply Rate
                  </button>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Freight Rate (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={orderForm.freightRate}
                    onChange={(e) => setOrderForm((f) => ({ ...f, freightRate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Rate Basis
                  </label>
                  <select
                    value={orderForm.rateBasis}
                    onChange={(e) => setOrderForm((f) => ({ ...f, rateBasis: e.target.value }))}
                    className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {FREIGHT_RATE_BASES.map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Delivery Deadline
                  </label>
                  <input
                    type="date"
                    value={orderForm.deliveryDeadline}
                    onChange={(e) => setOrderForm((f) => ({ ...f, deliveryDeadline: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {editingOrder && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Order Status
                  </label>
                  <select
                    value={orderForm.status}
                    onChange={(e) => setOrderForm((f) => ({ ...f, status: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="open">Active / Auto-Calculated</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Remarks / Dispatch Instructions
                </label>
                <textarea
                  rows={3}
                  value={orderForm.remarks}
                  onChange={(e) => setOrderForm((f) => ({ ...f, remarks: e.target.value }))}
                  placeholder="Tanker requirements, loading slot notes, buyer instructions..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOrderDrawerOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOrder}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                >
                  {savingOrder ? 'Saving...' : editingOrder ? 'Save Changes' : 'Create Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ASSIGN VEHICLE TO ORDER MODAL (WITH CONFLICT PREVENTION & AUTHORIZED OVERRIDE) */}
      {assignModalOpen && selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Assign Vehicle to {selectedOrder.orderNumber}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedOrder.customerName} · {selectedOrder.loadingLocation} → {selectedOrder.destinationStation}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAssignVehicle} className="p-5 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Fleet Ownership *
                  </label>
                  <select
                    value={planForm.ownershipType}
                    onChange={(e) =>
                      setPlanForm((f) => ({
                        ...f,
                        ownershipType: e.target.value as 'own' | 'market',
                        vehicleId: e.target.value === 'market' ? '' : f.vehicleId,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="own">Own Fleet Vehicle</option>
                    <option value="market">Hired Market Vehicle</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Vehicle Registration No. *
                  </label>
                  <input
                    type="text"
                    required
                    value={planForm.vehicleNumber}
                    onChange={(e) => setPlanForm((f) => ({ ...f, vehicleNumber: e.target.value.toUpperCase() }))}
                    placeholder="GJ-12-BY-7751"
                    className="w-full px-2.5 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {planForm.ownershipType === 'market' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Market Transport Vendor *
                  </label>
                  <SearchableSelect
                    options={marketVendorOptions}
                    value={planForm.marketVendorId}
                    onChange={(v) => setPlanForm((f) => ({ ...f, marketVendorId: v }))}
                    placeholder="Select market transport vendor..."
                    required
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Driver
                  </label>
                  <SearchableSelect
                    options={drivers.map((d) => ({
                      value: String(d.id),
                      label: `${d.fullName} S/o ${d.fatherName}`,
                    }))}
                    value={planForm.driverId}
                    onChange={(v) => setPlanForm((f) => ({ ...f, driverId: v }))}
                    placeholder="Select driver (optional for market)"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Planned Quantity (MT) *
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    value={planForm.plannedQtyMt}
                    onChange={(e) => setPlanForm((f) => ({ ...f, plannedQtyMt: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Planned Dispatch Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={planForm.plannedDispatchDate}
                    onChange={(e) => setPlanForm((f) => ({ ...f, plannedDispatchDate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Expected Return Date
                  </label>
                  <input
                    type="date"
                    value={planForm.plannedReturnDate}
                    onChange={(e) => setPlanForm((f) => ({ ...f, plannedReturnDate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Active Conflict Prevention & Authorized Override Box */}
              {(conflictErrorMsg || activeConflicts.length > 0) && (
                <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 p-3 space-y-2 text-xs">
                  <div className="flex items-start gap-2 text-amber-900 dark:text-amber-200 font-semibold">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{conflictErrorMsg || 'Vehicle or driver already has an active overlapping trip/plan.'}</span>
                  </div>
                  {activeConflicts.length > 0 && (
                    <ul className="space-y-1 text-[11px] text-amber-800 dark:text-amber-300 pl-6 list-disc">
                      {activeConflicts.map((c, idx) => (
                        <li key={idx}>
                          <strong>{c.entityLabel}</strong>: {c.reference} ({c.route} · {c.date} · {c.status})
                        </li>
                      ))}
                    </ul>
                  )}
                  <label className="flex items-center gap-2 pt-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={planForm.overrideConflict}
                      onChange={(e) =>
                        setPlanForm((f) => ({ ...f, overrideConflict: e.target.checked }))
                      }
                      className="rounded border-amber-400"
                    />
                    Override active conflict (audit-logged, mandatory reason required)
                  </label>
                  {planForm.overrideConflict && (
                    <textarea
                      rows={2}
                      required
                      minLength={5}
                      value={planForm.overrideReason}
                      onChange={(e) => setPlanForm((f) => ({ ...f, overrideReason: e.target.value }))}
                      placeholder="Explain why overlapping assignment is authorized (min 5 characters)..."
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  )}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Remarks
                </label>
                <input
                  type="text"
                  value={planForm.remarks}
                  onChange={(e) => setPlanForm((f) => ({ ...f, remarks: e.target.value }))}
                  placeholder="Optional dispatch note..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                >
                  {savingPlan ? 'Assigning...' : planForm.overrideConflict ? 'Confirm Override & Assign' : 'Assign Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
