import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Fuel, Loader2, MapPin, Pencil, Plus, Route, Scale, Trash2, Wallet, X } from 'lucide-react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  apiRequest,
  CsvColumnDef,
  exportStructuredCsv,
  formatCustomFieldCellValue,
  formatINR,
  formatINRDecimals,
  getCustomFieldCsvValue,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { navigateToRouteMap } from '../lib/navigation';
import { notifyIfMapsQuotaError } from '../lib/maps-quota';
import { FREIGHT_RATE_BASES, REFERENCE_MASTER_TYPES, ReferenceMasterType } from '../shared/erp-types';
import { RouteBenchmarkRow } from '../shared/phase3-types';
import { ShortageToleranceRuleRow, StationDriverAdvanceRow } from '../shared/erp-new-modules';
import { CustomerRow } from './CustomersMasterView';
import { SearchableSelect } from './SearchableSelect';
import { SuggestFilterInput } from './SuggestFilterInput';
import { FormulaBreakdownCard } from './FormulaBreakdownCard';
import { QuickAddMasterModal } from './QuickAddMasterModal';
import { DynamicFieldsGrid } from './DynamicFieldsGrid';
import { ListColumnCustomizer } from './ListColumnCustomizer';
import { ShortageTolerancePanel } from './ShortageTolerancePanel';
import { StationDriverAdvancePanel } from './StationDriverAdvancePanel';
import { GoogleMapsShell } from './maps/GoogleMapsShell';
import { VEHICLE_TOLL_CATEGORIES, getTollCategoryMeta } from '../shared/route-planner-types';

function FetchBenchmarkDistanceButton({
  fromStation,
  toStation,
  onDistanceFetched,
  onError,
}: {
  fromStation: string;
  toStation: string;
  onDistanceFetched: (km: number) => void;
  onError: (msg: string) => void;
}) {
  const routesLib = useMapsLibrary('routes');
  const [fetching, setFetching] = useState(false);

  const handleFetch = async () => {
    const fromQ = fromStation.trim();
    const toQ = toStation.trim();
    if (!routesLib || !fromQ || !toQ) return;
    try {
      setFetching(true);
      const formatIndia = (s: string) =>
        s.toLowerCase().includes('india') ? s : `${s}, India`;
      const res = await routesLib.Route.computeRoutes({
        origin: formatIndia(fromQ),
        destination: formatIndia(toQ),
        travelMode: 'DRIVING',
        region: 'IN',
        language: 'en',
        fields: ['distanceMeters'],
        internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
      });
      const meters = res?.routes?.[0]?.distanceMeters;
      if (meters && Number.isFinite(meters)) {
        onDistanceFetched(Math.round(meters / 1000));
      } else {
        onError('Could not resolve road distance between these stations.');
      }
    } catch (err: unknown) {
      const isQuota = notifyIfMapsQuotaError(err);
      onError(
        isQuota
          ? 'Google Maps quota reached while calculating route distance.'
          : 'Could not calculate road distance for this corridor.'
      );
    } finally {
      setFetching(false);
    }
  };

  return (
    <button
      type="button"
      disabled={!routesLib || !fromStation.trim() || !toStation.trim() || fetching}
      onClick={() => {
        void handleFetch();
      }}
      className="px-2.5 py-2 text-[11px] font-semibold rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1"
      title="Calculate road KM using Google Maps Routes"
    >
      {fetching ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : (
        <MapPin className="w-3 h-3" />
      )}
      <span>Fetch KM</span>
    </button>
  );
}

type OtherQuickAddTarget =
  | { kind: 'customer'; searchText?: string }
  | {
      kind: 'reference';
      masterType: 'product' | 'station';
      field: 'productName' | 'fromStation' | 'toStation';
      formTarget?: 'rate' | 'benchmark';
      searchText?: string;
    };

interface ReferenceRow {
  id: number;
  masterType: ReferenceMasterType;
  name: string;
  code: string | null;
  meta?: Record<string, any> | null;
  status: string;
  customFields?: Record<string, unknown> | null;
}

interface FreightRateRow {
  id: number;
  customerId: number;
  productName: string;
  fromStation: string;
  toStation: string;
  rateBasis: string;
  rateAmount: string;
  driverSalaryRate: string;
  effectiveFrom: string | null;
  effectiveTo?: string | null;
  detentionRatePerDay?: string | number | null;
  freeDetentionHours?: number | null;
  agreedAdditionalCharges?: string | number | null;
  remarks?: string | null;
  customFields?: Record<string, unknown> | null;
}

const getRateBasisLabel = (basis: string) =>
  FREIGHT_RATE_BASES.find((b) => b.key === basis)?.label || basis.replace(/_/g, ' ');

export function OtherMastersView() {
  const { erp, hasPermission } = useAuth();
  const { getModuleConfig, getListColumns } = useFormConfig();
  const refTemplate = getModuleConfig('reference_masters');
  const rateTemplate = getModuleConfig('freight_rates');
  const visibleRefCols = useMemo(
    () => getListColumns('reference_masters').filter((c) => c.visible),
    [getListColumns]
  );
  const visibleRateCols = useMemo(
    () => getListColumns('freight_rates').filter((c) => c.visible),
    [getListColumns]
  );
  const [activeTab, setActiveTab] = useState<
    ReferenceMasterType | 'freight_rates' | 'route_benchmarks' | 'shortage_tolerance' | 'station_advances'
  >(() => {
    try {
      const requested = window.sessionStorage.getItem('vl_other_masters_tab');
      if (
        requested === 'route_benchmarks' ||
        requested === 'freight_rates' ||
        requested === 'shortage_tolerance' ||
        requested === 'station_advances'
      ) {
        window.sessionStorage.removeItem('vl_other_masters_tab');
        return requested;
      }
    } catch {
      // ignore storage errors
    }
    return 'product';
  });
  const [refs, setRefs] = useState<ReferenceRow[]>([]);
  const [rates, setRates] = useState<FreightRateRow[]>([]);
  const [benchmarks, setBenchmarks] = useState<RouteBenchmarkRow[]>([]);
  const [shortageRulesCount, setShortageRulesCount] = useState<number>(0);
  const [stationAdvancesCount, setStationAdvancesCount] = useState<number>(0);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [benchmarkSearch, setBenchmarkSearch] = useState('');
  const [editingBenchmarkId, setEditingBenchmarkId] = useState<number | null>(null);
  const [benchmarkForm, setBenchmarkForm] = useState(() => {
    let prefill: { fromStation?: string; toStation?: string; distanceKm?: number } = {};
    try {
      const raw = window.sessionStorage.getItem('vl_benchmark_prefill');
      if (raw) {
        window.sessionStorage.removeItem('vl_benchmark_prefill');
        prefill = JSON.parse(raw) || {};
      }
    } catch {
      // ignore storage errors
    }
    return {
      fromStation: prefill.fromStation || '',
      toStation: prefill.toStation || '',
      vehicleType: '',
      idealFuelQty: '',
      idealFastagAmount: '0',
      distanceKm: prefill.distanceKm ? String(prefill.distanceKm) : '',
      benchmarkDays: '',
      remarks: '',
    };
  });
  const [savingBenchmark, setSavingBenchmark] = useState(false);

  const [editingRefId, setEditingRefId] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [refMetaForm, setRefMetaForm] = useState({
    mapAddress: '',
    landmark: '',
    latitude: '',
    longitude: '',
    defaultLoadedMileage: '',
    defaultEmptyMileage: '',
    defaultTollCategory: '4_6_axle',
  });
  const [resolvingRefLoc, setResolvingRefLoc] = useState(false);
  const [refCustomFields, setRefCustomFields] = useState<Record<string, unknown>>({});
  const [editingRateId, setEditingRateId] = useState<number | null>(null);
  const [rateForm, setRateForm] = useState({
    customerId: '',
    productName: '',
    fromStation: '',
    toStation: '',
    rateBasis: 'loading_weight' as string,
    rateAmount: '',
    driverSalaryRate: '0',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    effectiveTo: '',
    detentionRatePerDay: '0',
    freeDetentionHours: '24',
    agreedAdditionalCharges: '0',
    remarks: '',
  });
  const [rateCustomFields, setRateCustomFields] = useState<Record<string, unknown>>({});
  const [quickAddTarget, setQuickAddTarget] = useState<OtherQuickAddTarget | null>(null);
  const canQuickAddMaster = hasPermission('masters.write');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [rRes, frRes, cRes, bmRes, srRes, saRes] = await Promise.all([
        apiRequest<ReferenceRow[]>('/api/masters/references'),
        apiRequest<FreightRateRow[]>('/api/masters/freight-rates'),
        apiRequest<CustomerRow[]>('/api/masters/customers'),
        apiRequest<RouteBenchmarkRow[]>('/api/masters/route-benchmarks').catch(() => [] as RouteBenchmarkRow[]),
        apiRequest<ShortageToleranceRuleRow[]>('/api/masters/shortage-rules').catch(
          () => [] as ShortageToleranceRuleRow[]
        ),
        apiRequest<StationDriverAdvanceRow[]>('/api/masters/station-advances').catch(
          () => [] as StationDriverAdvanceRow[]
        ),
      ]);
      setRefs(rRes);
      setRates(frRes);
      setCustomers(cRes);
      setBenchmarks(bmRes);
      setShortageRulesCount(srRes.length);
      setStationAdvancesCount(saRes.length);
    } catch (err: any) {
      setError(err?.message || 'Failed to load reference masters');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<{
        tab?: string;
        fromStation?: string;
        toStation?: string;
        distanceKm?: number;
      }>;
      if (custom.detail?.tab === 'route_benchmarks') {
        setActiveTab('route_benchmarks');
        if (custom.detail.fromStation || custom.detail.toStation || custom.detail.distanceKm) {
          setEditingBenchmarkId(null);
          setBenchmarkForm((prev) => ({
            ...prev,
            fromStation: custom.detail.fromStation || prev.fromStation,
            toStation: custom.detail.toStation || prev.toStation,
            distanceKm:
              custom.detail.distanceKm !== undefined
                ? String(custom.detail.distanceKm)
                : prev.distanceKm,
          }));
        }
      }
    };
    window.addEventListener('vahanledger:other-masters-tab', handler);
    return () => window.removeEventListener('vahanledger:other-masters-tab', handler);
  }, []);

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c.customerName])), [customers]);
  const stations = useMemo(() => refs.filter((r) => r.masterType === 'station'), [refs]);
  const products = useMemo(() => refs.filter((r) => r.masterType === 'product'), [refs]);
  const vehicleTypes = useMemo(() => refs.filter((r) => r.masterType === 'vehicle_type'), [refs]);

  const activeMeta = REFERENCE_MASTER_TYPES.find((t) => t.key === activeTab);
  const visibleRefs = useMemo(
    () =>
      activeTab === 'freight_rates' ||
      activeTab === 'route_benchmarks' ||
      activeTab === 'shortage_tolerance' ||
      activeTab === 'station_advances'
        ? []
        : refs.filter((r) => r.masterType === activeTab),
    [refs, activeTab]
  );

  const filteredBenchmarks = useMemo(() => {
    const q = benchmarkSearch.trim().toLowerCase();
    if (!q) return benchmarks;
    return benchmarks.filter((b) =>
      `${b.fromStation} ${b.toStation} ${b.vehicleType || ''} ${b.remarks || ''}`.toLowerCase().includes(q)
    );
  }, [benchmarks, benchmarkSearch]);

  const benchmarkSuggestions = useMemo(
    () =>
      benchmarks.map((b) => ({
        value: b.toStation,
        label: `${b.fromStation} → ${b.toStation}`,
        subLabel: [
          b.vehicleType || 'All Vehicles',
          b.benchmarkDays ? `${b.benchmarkDays} days` : null,
          b.distanceKm ? `${b.distanceKm} km` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    [benchmarks]
  );

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: String(c.id),
        label: c.customerName,
        subLabel: c.gstin || c.companyName || undefined,
      })),
    [customers]
  );
  const productOptions = useMemo(
    () =>
      products.map((p) => ({
        value: p.name,
        label: p.name,
        subLabel: p.code || undefined,
      })),
    [products]
  );
  const stationOptions = useMemo(
    () =>
      stations.map((s) => ({
        value: s.name,
        label: s.name,
        subLabel: s.code || undefined,
      })),
    [stations]
  );
  const vehicleTypeOptions = useMemo(
    () =>
      vehicleTypes.map((vt) => ({
        value: vt.name,
        label: vt.name,
        subLabel: vt.code || undefined,
      })),
    [vehicleTypes]
  );

  const freightRatePreview = useMemo(() => {
    const rate = Number(rateForm.rateAmount || 0);
    if (!Number.isFinite(rate) || rate <= 0) return null;
    const loadedMt = 25.0;
    const unloadedMt = 24.8;
    const addl = Number(rateForm.agreedAdditionalCharges || 0) || 0;
    const detention = Number(rateForm.detentionRatePerDay || 0) || 0;
    let baseFreight = 0;
    let formulaText = '';
    if (rateForm.rateBasis === 'fixed_trip' || rateForm.rateBasis === 'per_trip') {
      baseFreight = rate;
      formulaText = `Fixed Trip = ${formatINRDecimals(rate)}`;
    } else if (rateForm.rateBasis === 'unloading_weight') {
      baseFreight = unloadedMt * rate;
      formulaText = `${unloadedMt.toFixed(2)} MT (Unloaded) × ${formatINRDecimals(rate)} = ${formatINRDecimals(baseFreight)}`;
    } else if (rateForm.rateBasis === 'lower_of_loading_unloading') {
      const billableMt = Math.min(loadedMt, unloadedMt);
      baseFreight = billableMt * rate;
      formulaText = `min(${loadedMt.toFixed(2)}, ${unloadedMt.toFixed(2)}) MT × ${formatINRDecimals(rate)} = ${formatINRDecimals(baseFreight)}`;
    } else if (rateForm.rateBasis === 'per_km') {
      baseFreight = 500 * rate;
      formulaText = `500 KM (sample) × ${formatINRDecimals(rate)} = ${formatINRDecimals(baseFreight)}`;
    } else {
      baseFreight = loadedMt * rate;
      formulaText = `${loadedMt.toFixed(2)} MT (Loaded) × ${formatINRDecimals(rate)} = ${formatINRDecimals(baseFreight)}`;
    }
    const grossTotal = baseFreight + addl;
    return {
      basisLabel: getRateBasisLabel(rateForm.rateBasis),
      formulaText,
      baseFreight,
      addl,
      detention,
      grossTotal,
    };
  }, [
    rateForm.rateAmount,
    rateForm.rateBasis,
    rateForm.agreedAdditionalCharges,
    rateForm.detentionRatePerDay,
  ]);

  const [refCondBlockErrors, setRefCondBlockErrors] = useState<string[]>([]);
  const [rateCondBlockErrors, setRateCondBlockErrors] = useState<string[]>([]);

  const resetRefForm = () => {
    setEditingRefId(null);
    setNewName('');
    setNewCode('');
    setRefMetaForm({
      mapAddress: '',
      landmark: '',
      latitude: '',
      longitude: '',
      defaultLoadedMileage: '',
      defaultEmptyMileage: '',
      defaultTollCategory: '4_6_axle',
    });
    setRefCustomFields({});
    setRefCondBlockErrors([]);
  };

  const resetRateForm = () => {
    setEditingRateId(null);
    setRateCustomFields({});
    setRateCondBlockErrors([]);
    setRateForm({
      customerId: '',
      productName: '',
      fromStation: '',
      toStation: '',
      rateBasis: 'loading_weight',
      rateAmount: '',
      driverSalaryRate: '0',
      effectiveFrom: new Date().toISOString().slice(0, 10),
      effectiveTo: '',
      detentionRatePerDay: '0',
      freeDetentionHours: '24',
      agreedAdditionalCharges: '0',
      remarks: '',
    });
  };

  const isLocationRefTab =
    activeTab === 'station' ||
    activeTab === 'terminal' ||
    activeTab === 'loading_location' ||
    activeTab === 'unloading_location';

  const handleResolveRefLocation = async () => {
    if (!newName.trim()) {
      setError('Enter the Station or Terminal name first to look up its map address.');
      return;
    }
    try {
      setResolvingRefLoc(true);
      setError(null);
      const res = await apiRequest<{
        mapAddress: string;
        landmark?: string;
        latitude?: number | null;
        longitude?: number | null;
      }>('/api/route-intel/resolve-location', {
        method: 'POST',
        body: {
          query: newName.trim(),
          cityHint: newCode.trim(),
        },
      });
      setRefMetaForm((prev) => ({
        ...prev,
        mapAddress: res.mapAddress || prev.mapAddress,
        landmark: res.landmark || prev.landmark,
        latitude: res.latitude !== null && res.latitude !== undefined ? String(res.latitude) : prev.latitude,
        longitude: res.longitude !== null && res.longitude !== undefined ? String(res.longitude) : prev.longitude,
      }));
    } catch (err: any) {
      setError(err?.message || 'Could not look up location automatically.');
    } finally {
      setResolvingRefLoc(false);
    }
  };

  const handleSaveReference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (refCondBlockErrors.length > 0) {
      setError(refCondBlockErrors[0]);
      return;
    }
    if (
      activeTab === 'freight_rates' ||
      activeTab === 'route_benchmarks' ||
      activeTab === 'shortage_tolerance' ||
      activeTab === 'station_advances' ||
      !newName.trim()
    )
      return;

    const metaPayload: Record<string, unknown> = {};
    if (isLocationRefTab) {
      if (refMetaForm.mapAddress.trim()) metaPayload.mapAddress = refMetaForm.mapAddress.trim();
      if (refMetaForm.landmark.trim()) metaPayload.landmark = refMetaForm.landmark.trim();
      const latNum = Number(refMetaForm.latitude);
      const lngNum = Number(refMetaForm.longitude);
      if (refMetaForm.latitude.trim() && Number.isFinite(latNum)) metaPayload.latitude = latNum;
      if (refMetaForm.longitude.trim() && Number.isFinite(lngNum)) metaPayload.longitude = lngNum;
    } else if (activeTab === 'vehicle_type') {
      const lm = Number(refMetaForm.defaultLoadedMileage);
      const em = Number(refMetaForm.defaultEmptyMileage);
      if (refMetaForm.defaultLoadedMileage.trim() && Number.isFinite(lm)) metaPayload.defaultLoadedMileage = lm;
      if (refMetaForm.defaultEmptyMileage.trim() && Number.isFinite(em)) metaPayload.defaultEmptyMileage = em;
      if (refMetaForm.defaultTollCategory) metaPayload.defaultTollCategory = refMetaForm.defaultTollCategory;
    }

    try {
      setError(null);
      if (editingRefId) {
        await apiRequest(`/api/masters/references/${editingRefId}`, {
          method: 'PUT',
          body: {
            name: newName.trim(),
            code: newCode.trim() || null,
            meta: metaPayload,
            customFields: refCustomFields,
          },
        });
      } else {
        await apiRequest('/api/masters/references', {
          method: 'POST',
          body: {
            masterType: activeTab,
            name: newName.trim(),
            code: newCode.trim() || null,
            meta: metaPayload,
            customFields: refCustomFields,
          },
        });
      }
      resetRefForm();
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save record');
    }
  };

  const startEditRef = (r: ReferenceRow) => {
    setEditingRefId(r.id);
    setNewName(r.name);
    setNewCode(r.code || '');
    const m = r.meta && typeof r.meta === 'object' ? r.meta : {};
    setRefMetaForm({
      mapAddress: m.mapAddress ? String(m.mapAddress) : '',
      landmark: m.landmark ? String(m.landmark) : '',
      latitude: m.latitude !== undefined && m.latitude !== null ? String(m.latitude) : '',
      longitude: m.longitude !== undefined && m.longitude !== null ? String(m.longitude) : '',
      defaultLoadedMileage: m.defaultLoadedMileage !== undefined && m.defaultLoadedMileage !== null ? String(m.defaultLoadedMileage) : '',
      defaultEmptyMileage: m.defaultEmptyMileage !== undefined && m.defaultEmptyMileage !== null ? String(m.defaultEmptyMileage) : '',
      defaultTollCategory: m.defaultTollCategory ? String(m.defaultTollCategory) : '4_6_axle',
    });
    setRefCustomFields(r.customFields && typeof r.customFields === 'object' ? r.customFields : {});
    setError(null);
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rateCondBlockErrors.length > 0) {
      setError(rateCondBlockErrors[0]);
      return;
    }
    try {
      setError(null);
      const body = {
        ...rateForm,
        customerId: Number(rateForm.customerId),
        effectiveTo: rateForm.effectiveTo.trim() || null,
        detentionRatePerDay: Number(rateForm.detentionRatePerDay || 0),
        freeDetentionHours: Number(rateForm.freeDetentionHours || 24),
        agreedAdditionalCharges: Number(rateForm.agreedAdditionalCharges || 0),
        remarks: rateForm.remarks.trim() || null,
        customFields: rateCustomFields,
      };
      if (editingRateId) {
        await apiRequest(`/api/masters/freight-rates/${editingRateId}`, {
          method: 'PUT',
          body,
        });
        resetRateForm();
      } else {
        await apiRequest('/api/masters/freight-rates', {
          method: 'POST',
          body,
        });
        setRateForm({
          ...rateForm,
          rateAmount: '',
        });
        setRateCustomFields({});
      }
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save freight rate');
    }
  };

  const startEditRate = (r: FreightRateRow) => {
    setEditingRateId(r.id);
    setRateCustomFields(r.customFields && typeof r.customFields === 'object' ? r.customFields : {});
    setRateForm({
      customerId: String(r.customerId),
      productName: r.productName,
      fromStation: r.fromStation,
      toStation: r.toStation,
      rateBasis: r.rateBasis,
      rateAmount: r.rateAmount,
      driverSalaryRate: r.driverSalaryRate,
      effectiveFrom: r.effectiveFrom || new Date().toISOString().slice(0, 10),
      effectiveTo: r.effectiveTo || '',
      detentionRatePerDay:
        r.detentionRatePerDay !== undefined && r.detentionRatePerDay !== null
          ? String(r.detentionRatePerDay)
          : '0',
      freeDetentionHours:
        r.freeDetentionHours !== undefined && r.freeDetentionHours !== null
          ? String(r.freeDetentionHours)
          : '24',
      agreedAdditionalCharges:
        r.agreedAdditionalCharges !== undefined && r.agreedAdditionalCharges !== null
          ? String(r.agreedAdditionalCharges)
          : '0',
      remarks: r.remarks || '',
    });
    setError(null);
  };

  const handleDeleteRef = async (id: number) => {
    try {
      await apiRequest(`/api/masters/references/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
    }
  };

  const handleDeleteRate = async (id: number) => {
    try {
      await apiRequest(`/api/masters/freight-rates/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
    }
  };

  const resetBenchmarkForm = () => {
    setEditingBenchmarkId(null);
    setBenchmarkForm({
      fromStation: '',
      toStation: '',
      vehicleType: '',
      idealFuelQty: '',
      idealFastagAmount: '0',
      distanceKm: '',
      benchmarkDays: '',
      remarks: '',
    });
  };

  const handleSaveBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!benchmarkForm.fromStation.trim() || !benchmarkForm.toStation.trim()) {
      setError('From Station and To Station are required.');
      return;
    }
    try {
      setSavingBenchmark(true);
      setError(null);
      const payload = {
        fromStation: benchmarkForm.fromStation.trim(),
        toStation: benchmarkForm.toStation.trim(),
        vehicleType: benchmarkForm.vehicleType.trim() || null,
        idealFuelQty: Number(benchmarkForm.idealFuelQty || 0),
        idealFastagAmount: Number(benchmarkForm.idealFastagAmount || 0),
        distanceKm: benchmarkForm.distanceKm.trim() ? Number(benchmarkForm.distanceKm) : null,
        benchmarkDays: benchmarkForm.benchmarkDays.trim() ? Number(benchmarkForm.benchmarkDays) : null,
        remarks: benchmarkForm.remarks.trim() || null,
      };
      if (editingBenchmarkId) {
        await apiRequest(`/api/masters/route-benchmarks/${editingBenchmarkId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest('/api/masters/route-benchmarks', {
          method: 'POST',
          body: payload,
        });
      }
      resetBenchmarkForm();
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save route benchmark');
    } finally {
      setSavingBenchmark(false);
    }
  };

  const startEditBenchmark = (row: RouteBenchmarkRow) => {
    setEditingBenchmarkId(row.id);
    setBenchmarkForm({
      fromStation: row.fromStation,
      toStation: row.toStation,
      vehicleType: row.vehicleType || '',
      idealFuelQty: String(row.idealFuelQty ?? ''),
      idealFastagAmount: String(row.idealFastagAmount ?? '0'),
      distanceKm: row.distanceKm ? String(row.distanceKm) : '',
      benchmarkDays: row.benchmarkDays !== undefined && row.benchmarkDays !== null ? String(row.benchmarkDays) : '',
      remarks: row.remarks || '',
    });
    setError(null);
  };

  const handleDeleteBenchmark = async (id: number) => {
    try {
      await apiRequest(`/api/masters/route-benchmarks/${id}`, { method: 'DELETE' });
      if (editingBenchmarkId === id) resetBenchmarkForm();
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Delete failed');
    }
  };

  const handleExportBenchmarksCsv = () => {
    const csvCols: CsvColumnDef<RouteBenchmarkRow>[] = [
      { label: 'From Station', value: (r) => r.fromStation },
      { label: 'To Station', value: (r) => r.toStation },
      { label: 'Vehicle Type', value: (r) => r.vehicleType || 'All Vehicles' },
      { label: 'Ideal Fuel Qty (Ltrs)', value: (r) => r.idealFuelQty },
      { label: 'Ideal Fastag (₹)', value: (r) => r.idealFastagAmount },
      { label: 'Distance (KM)', value: (r) => r.distanceKm || '' },
      { label: 'Benchmark Days', value: (r) => r.benchmarkDays ?? '' },
      { label: 'Remarks', value: (r) => r.remarks || '' },
    ];
    exportStructuredCsv('route_benchmarks', filteredBenchmarks, csvCols);
  };

  const handleExportRefCsv = () => {
    const csvCols: CsvColumnDef<ReferenceRow>[] = [];
    for (const col of visibleRefCols) {
      switch (col.key) {
        case 'name':
          csvCols.push({ label: activeMeta?.label ? `${activeMeta.label} Name` : col.label, value: (r) => r.name });
          break;
        case 'code':
          csvCols.push({ label: activeMeta?.codeLabel || col.label, value: (r) => r.code || '' });
          break;
        case 'status':
          csvCols.push({ label: col.label, value: (r) => r.status });
          break;
        default:
          if (col.isCustom || col.key.startsWith('cf_')) {
            csvCols.push({
              key: col.key,
              label: col.label,
              value: (r) => getCustomFieldCsvValue(r.customFields, col.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv(`master_${activeTab}`, visibleRefs as any[], csvCols as any[]);
  };

  const handleExportRatesCsv = () => {
    const csvCols: CsvColumnDef<FreightRateRow>[] = [];
    for (const col of visibleRateCols) {
      switch (col.key) {
        case 'customerProduct':
          csvCols.push(
            { label: 'Customer Name', value: (r) => customerMap.get(r.customerId) || '' },
            { label: 'Product Name', value: (r) => r.productName }
          );
          break;
        case 'route':
          csvCols.push(
            { label: 'Loading Station', value: (r) => r.fromStation },
            { label: 'Destination Station', value: (r) => r.toStation }
          );
          break;
        case 'freightRate':
          csvCols.push(
            { label: 'Freight Rate (₹)', value: (r) => r.rateAmount },
            { label: 'Rate Basis', value: (r) => getRateBasisLabel(r.rateBasis) },
            { label: 'Detention Rate/Day (₹)', value: (r) => r.detentionRatePerDay ?? 0 },
            { label: 'Free Detention Hours', value: (r) => r.freeDetentionHours ?? 24 },
            { label: 'Agreed Additional Charges (₹)', value: (r) => r.agreedAdditionalCharges ?? 0 }
          );
          break;
        case 'driverSalaryRate':
          csvCols.push({ label: col.label, value: (r) => r.driverSalaryRate });
          break;
        case 'effectiveFrom':
          csvCols.push(
            { label: col.label, value: (r) => r.effectiveFrom || '' },
            { label: 'Effective To', value: (r) => r.effectiveTo || '' }
          );
          break;
        case 'status':
          csvCols.push({ label: col.label, value: () => 'Active' });
          break;
        default:
          if (col.isCustom || col.key.startsWith('cf_')) {
            csvCols.push({
              key: col.key,
              label: col.label,
              value: (r) => getCustomFieldCsvValue(r.customFields, col.key),
            });
          }
          break;
      }
    }
    exportStructuredCsv('freight_rates', rates as any[], csvCols as any[]);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">Other Masters &amp; Freight Rates</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Central lookup libraries for Products, Stations, Loading/Unloading Yards, Pumps, Banks, Accounts, Expense Categories, GST Rates &amp; Customer Freight Contracts
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Master Category Menu */}
        <div className="lg:col-span-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 p-2 h-fit">
          <div className="space-y-0.5">
            {REFERENCE_MASTER_TYPES.map((t) => {
              const count = refs.filter((r) => r.masterType === t.key).length;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(t.key);
                    resetRefForm();
                    setError(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    active ? 'bg-slate-900 dark:bg-[var(--vl-accent)] text-white' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="truncate">{t.label}</span>
                  <span className={`font-mono text-[11px] ${active ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
            <div className="my-2 border-t border-slate-200 dark:border-slate-800" />
            <button
              type="button"
              onClick={() => {
                setActiveTab('freight_rates');
                resetRateForm();
                setError(null);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === 'freight_rates' ? 'bg-slate-900 dark:bg-[var(--vl-accent)] text-white' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>Customer Freight &amp; Salary Rates</span>
              <span className={`font-mono text-[11px] ${activeTab === 'freight_rates' ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'}`}>
                {rates.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('route_benchmarks');
                resetBenchmarkForm();
                setError(null);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === 'route_benchmarks' ? 'bg-slate-900 dark:bg-[var(--vl-accent)] text-white' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Fuel className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Route Benchmarks (Fuel &amp; Fastag)</span>
              </span>
              <span className={`font-mono text-[11px] ${activeTab === 'route_benchmarks' ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'}`}>
                {benchmarks.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('shortage_tolerance');
                setError(null);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === 'shortage_tolerance' ? 'bg-slate-900 dark:bg-[var(--vl-accent)] text-white' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Scale className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Shortage Tolerance Master</span>
              </span>
              <span className={`font-mono text-[11px] ${activeTab === 'shortage_tolerance' ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'}`}>
                {shortageRulesCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('station_advances');
                setError(null);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === 'station_advances' ? 'bg-slate-900 dark:bg-[var(--vl-accent)] text-white' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Wallet className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Station Driver Advances</span>
              </span>
              <span className={`font-mono text-[11px] ${activeTab === 'station_advances' ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'}`}>
                {stationAdvancesCount}
              </span>
            </button>
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-9 space-y-4">
          {activeTab === 'shortage_tolerance' ? (
            <ShortageTolerancePanel
              companyId={erp?.activeCompany.id}
              customers={customers}
              stationOptions={stationOptions}
              productOptions={productOptions}
              canWrite={hasPermission('masters.write')}
              canDelete={hasPermission('masters.delete')}
              onCountChange={setShortageRulesCount}
            />
          ) : activeTab === 'station_advances' ? (
            <StationDriverAdvancePanel
              companyId={erp?.activeCompany.id}
              stationOptions={stationOptions}
              vehicleTypeOptions={vehicleTypeOptions}
              canWrite={hasPermission('masters.write')}
              canDelete={hasPermission('masters.delete')}
              onCountChange={setStationAdvancesCount}
            />
          ) : activeTab === 'route_benchmarks' ? (
            <>
              <div className="bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 rounded-lg px-4 py-3 flex items-start gap-3">
                <Route className="w-4 h-4 text-blue-700 dark:text-blue-400 mt-0.5 shrink-0" />
                <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">Standard Route Benchmarks (Ideal Fuel &amp; Ideal Fastag):</span>{' '}
                  Define ideal diesel litres and expected Fastag toll per From &rarr; To route (optionally per Vehicle Type).
                  These benchmarks automatically power Fuel &amp; Fastag Audit reports, variance calculations, and Dashboard alerts.
                </div>
              </div>

              {hasPermission('masters.write') && (
                <form
                  onSubmit={handleSaveBenchmark}
                  className={`bg-white dark:bg-slate-900 p-4 rounded-lg border space-y-3 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_textarea]:dark:bg-slate-950 [&_textarea]:dark:border-slate-700 [&_textarea]:dark:text-slate-100 ${
                    editingBenchmarkId ? 'border-blue-300 dark:border-blue-700 ring-2 ring-blue-100 dark:ring-blue-900/40' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {editingBenchmarkId ? 'Edit Route Benchmark' : 'Add Route Benchmark'}
                    </div>
                    {editingBenchmarkId && (
                      <button
                        type="button"
                        onClick={resetBenchmarkForm}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel Edit</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        From Station <span className="text-red-500">*</span>
                      </label>
                      <SearchableSelect
                        required
                        allowCustom
                        options={stationOptions}
                        value={benchmarkForm.fromStation}
                        onChange={(val) => setBenchmarkForm((prev) => ({ ...prev, fromStation: val }))}
                        placeholder="Select or type origin station..."
                        canQuickAdd={canQuickAddMaster}
                        onQuickAdd={(q) =>
                          setQuickAddTarget({
                            kind: 'reference',
                            masterType: 'station',
                            field: 'fromStation',
                            formTarget: 'benchmark',
                            searchText: q,
                          })
                        }
                        quickAddTitle="Quick Add Station"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        To Station <span className="text-red-500">*</span>
                      </label>
                      <SearchableSelect
                        required
                        allowCustom
                        options={stationOptions}
                        value={benchmarkForm.toStation}
                        onChange={(val) => setBenchmarkForm((prev) => ({ ...prev, toStation: val }))}
                        placeholder="Select or type destination station..."
                        canQuickAdd={canQuickAddMaster}
                        onQuickAdd={(q) =>
                          setQuickAddTarget({
                            kind: 'reference',
                            masterType: 'station',
                            field: 'toStation',
                            formTarget: 'benchmark',
                            searchText: q,
                          })
                        }
                        quickAddTitle="Quick Add Station"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Vehicle Type / Category <span className="text-slate-400 dark:text-slate-500 font-normal">(Optional)</span>
                      </label>
                      <input
                        list="vl-vehicle-type-suggestions"
                        value={benchmarkForm.vehicleType}
                        onChange={(e) => setBenchmarkForm((prev) => ({ ...prev, vehicleType: e.target.value }))}
                        placeholder="Leave blank for all vehicles, e.g. 12-Wheeler"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                      <datalist id="vl-vehicle-type-suggestions">
                        <option value="Tanker" />
                        <option value="Trailer" />
                        <option value="Container" />
                        <option value="Open Truck" />
                        <option value="10-Wheeler" />
                        <option value="12-Wheeler" />
                        <option value="14-Wheeler" />
                        <option value="Hyva / Tipper" />
                        <option value="LCV" />
                      </datalist>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Ideal Fuel Qty (Ltrs) <span className="text-red-500">*</span>
                      </label>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0"
                        value={benchmarkForm.idealFuelQty}
                        onChange={(e) => setBenchmarkForm((prev) => ({ ...prev, idealFuelQty: e.target.value }))}
                        placeholder="e.g. 180"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Ideal Fastag Amount (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={benchmarkForm.idealFastagAmount}
                        onChange={(e) => setBenchmarkForm((prev) => ({ ...prev, idealFastagAmount: e.target.value }))}
                        placeholder="e.g. 1450"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Approx. Distance (KM) <span className="text-slate-400 dark:text-slate-500 font-normal">(Optional)</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={benchmarkForm.distanceKm}
                          onChange={(e) => setBenchmarkForm((prev) => ({ ...prev, distanceKm: e.target.value }))}
                          placeholder="e.g. 640"
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                        />
                        <GoogleMapsShell compact>
                          <FetchBenchmarkDistanceButton
                            fromStation={benchmarkForm.fromStation}
                            toStation={benchmarkForm.toStation}
                            onDistanceFetched={(km) =>
                              setBenchmarkForm((prev) => ({ ...prev, distanceKm: String(km) }))
                            }
                            onError={(msg) => setError(msg)}
                          />
                        </GoogleMapsShell>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <div className="md:col-span-3">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Benchmark Days <span className="text-slate-400 dark:text-slate-500 font-normal">(Salary Days)</span>
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={benchmarkForm.benchmarkDays}
                        onChange={(e) => setBenchmarkForm((prev) => ({ ...prev, benchmarkDays: e.target.value }))}
                        placeholder="e.g. 6 (Panipat)"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                    </div>
                    <div className="md:col-span-6">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Remarks</label>
                      <input
                        value={benchmarkForm.remarks}
                        onChange={(e) => setBenchmarkForm((prev) => ({ ...prev, remarks: e.target.value }))}
                        placeholder="Optional route note (e.g. NH48 highway via Bharuch)"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                    </div>
                    <div className="md:col-span-3 flex items-center justify-end gap-2">
                      {editingBenchmarkId && (
                        <button
                          type="button"
                          onClick={resetBenchmarkForm}
                          className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={savingBenchmark}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{editingBenchmarkId ? 'Update Benchmark' : 'Save Benchmark'}</span>
                      </button>
                    </div>
                  </div>

                  {Number(benchmarkForm.benchmarkDays) > 0 && (
                    <FormulaBreakdownCard
                      title="Trip Salary Basis Preview (Benchmark Days Formula)"
                      formulaSummary="Fixed Monthly Salary ÷ 30 × Benchmark Days"
                      steps={[
                        {
                          label: 'Standard Route Benchmark Days',
                          expression: `${benchmarkForm.fromStation || 'Origin'} → ${benchmarkForm.toStation || 'Destination'}`,
                          value: `${Number(benchmarkForm.benchmarkDays)} days`,
                        },
                        {
                          label: 'Sample Daily Rate (at ₹25,000/month)',
                          expression: '₹25,000 ÷ 30 days',
                          value: formatINRDecimals(25000 / 30),
                        },
                      ]}
                      finalLabel={`Sample Trip Salary (${Number(benchmarkForm.benchmarkDays)} days)`}
                      finalValue={formatINRDecimals((25000 / 30) * Number(benchmarkForm.benchmarkDays))}
                    />
                  )}
                </form>
              )}

              <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Route Benchmarks ({filteredBenchmarks.length})
                  </div>
                  <div className="flex items-center gap-2">
                    <SuggestFilterInput
                      value={benchmarkSearch}
                      onChange={setBenchmarkSearch}
                      suggestions={benchmarkSuggestions}
                      placeholder="Search route or vehicle type (2+ chars)..."
                      className="w-60"
                    />
                    <button
                      type="button"
                      disabled={filteredBenchmarks.length === 0}
                      onClick={handleExportBenchmarksCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2.5 px-4">Route (From &rarr; To)</th>
                        <th className="py-2.5 px-3">Vehicle Type</th>
                        <th className="py-2.5 px-3 text-right">Ideal Fuel (Ltrs)</th>
                        <th className="py-2.5 px-3 text-right">Ideal Fastag (₹)</th>
                        <th className="py-2.5 px-3 text-right">Distance</th>
                        <th className="py-2.5 px-3 text-right">Days</th>
                        <th className="py-2.5 px-3">Remarks</th>
                        <th className="py-2.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {loading ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-400">
                            Loading route benchmarks...
                          </td>
                        </tr>
                      ) : filteredBenchmarks.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-slate-500 dark:text-slate-400">
                            No route benchmarks configured yet. Add your first From &rarr; To route benchmark above to enable Fuel &amp; Fastag Audit tracking.
                          </td>
                        </tr>
                      ) : (
                        filteredBenchmarks.map((row) => (
                          <tr
                            key={row.id}
                            className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${
                              editingBenchmarkId === row.id ? 'bg-blue-50/60 dark:bg-blue-950/30' : ''
                            }`}
                          >
                            <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                              {row.fromStation} <span className="text-slate-400 dark:text-slate-500 font-normal">&rarr;</span> {row.toStation}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                              {row.vehicleType ? (
                                <span className="font-medium text-slate-700 dark:text-slate-300">
                                  {row.vehicleType}
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">All Vehicles</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {Number(row.idealFuelQty || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                              {formatINR(row.idealFastagAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {row.distanceKm ? `${Number(row.distanceKm).toLocaleString('en-IN')} km` : '-'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-400">
                              {row.benchmarkDays ? `${row.benchmarkDays} d` : '-'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 max-w-[180px] truncate">
                              {row.remarks || '-'}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  navigateToRouteMap({
                                    fromStation: row.fromStation,
                                    toStation: row.toStation,
                                  })
                                }
                                className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                                title="View route on Google Maps"
                              >
                                <MapPin className="w-3.5 h-3.5" />
                              </button>
                              {hasPermission('masters.write') && (
                                <button
                                  type="button"
                                  onClick={() => startEditBenchmark(row)}
                                  className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                                  title="Edit route benchmark"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {hasPermission('masters.delete') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteBenchmark(row.id)}
                                  className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                                  title="Delete route benchmark"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : activeTab !== 'freight_rates' ? (
            <>
              {hasPermission('masters.write') && (
                <form
                  onSubmit={handleSaveReference}
                  className={`bg-white dark:bg-slate-900 p-4 rounded-lg border space-y-3 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_textarea]:dark:bg-slate-950 [&_textarea]:dark:border-slate-700 [&_textarea]:dark:text-slate-100 [&_label]:dark:text-slate-300 ${
                    editingRefId ? 'border-blue-300 dark:border-blue-700 ring-2 ring-blue-100 dark:ring-blue-900/40' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {editingRefId ? `Edit ${activeMeta?.label}` : `Add ${activeMeta?.label}`}
                    </div>
                    {editingRefId && (
                      <button
                        type="button"
                        onClick={resetRefForm}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel Edit</span>
                      </button>
                    )}
                  </div>
                  <DynamicFieldsGrid
                    config={editingRefId ? refTemplate.editConfig : refTemplate.entryConfig}
                    moduleKey="reference_masters"
                    customFields={refCustomFields}
                    standardValues={{ name: newName, code: newCode }}
                    onCustomFieldChange={(key, val) => setRefCustomFields((prev) => ({ ...prev, [key]: val }))}
                    onStandardFieldChange={(key, val) => {
                      if (key === 'name') setNewName(String(val ?? ''));
                      if (key === 'code') setNewCode(String(val ?? ''));
                    }}
                    onBatchValuesChange={({ standardPatch, customPatch }) => {
                      if (standardPatch) {
                        if (standardPatch.name !== undefined) setNewName(standardPatch.name);
                        if (standardPatch.code !== undefined) setNewCode(standardPatch.code);
                      }
                      if (customPatch && Object.keys(customPatch).length > 0) {
                        setRefCustomFields((prev) => ({ ...prev, ...customPatch }));
                      }
                    }}
                    onValidationStateChange={({ blockErrors }) => setRefCondBlockErrors(blockErrors)}
                    renderField={({ field, inputClassName, style }) => {
                      switch (field.key) {
                        case 'name':
                          return (
                            <input
                              required={field.required}
                              value={newName}
                              onChange={(e) => setNewName(e.target.value)}
                              placeholder={field.placeholder || `Enter ${activeMeta?.label.toLowerCase()} name...`}
                              style={style}
                              className={inputClassName}
                            />
                          );
                        case 'code':
                          return (
                            <input
                              value={newCode}
                              onChange={(e) => setNewCode(e.target.value)}
                              placeholder={field.placeholder || activeMeta?.codeLabel || 'Optional code'}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        default:
                          return null;
                      }
                    }}
                  />
                  {isLocationRefTab && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          <span>Smart Map Location Mapping (Optional — for exact Route &amp; LR Auto-KM)</span>
                        </div>
                        <button
                          type="button"
                          disabled={resolvingRefLoc || !newName.trim()}
                          onClick={handleResolveRefLocation}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 disabled:opacity-45 cursor-pointer"
                        >
                          {resolvingRefLoc ? <Loader2 className="w-3 h-3 animate-spin" /> : <MapPin className="w-3 h-3" />}
                          <span>AI Lookup Location</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                        <div className="md:col-span-6">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Exact Map / Terminal Address
                          </label>
                          <input
                            value={refMetaForm.mapAddress}
                            onChange={(e) => setRefMetaForm((prev) => ({ ...prev, mapAddress: e.target.value }))}
                            placeholder="e.g. Aegis Vopak Terminal, Kandla Port, Gujarat"
                            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Landmark / Gate
                          </label>
                          <input
                            value={refMetaForm.landmark}
                            onChange={(e) => setRefMetaForm((prev) => ({ ...prev, landmark: e.target.value }))}
                            placeholder="e.g. Oil Jetty Gate 3"
                            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div className="md:col-span-3 grid grid-cols-2 gap-1.5">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Lat
                            </label>
                            <input
                              type="number"
                              step="0.000001"
                              value={refMetaForm.latitude}
                              onChange={(e) => setRefMetaForm((prev) => ({ ...prev, latitude: e.target.value }))}
                              placeholder="23.0056"
                              className="w-full px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Lng
                            </label>
                            <input
                              type="number"
                              step="0.000001"
                              value={refMetaForm.longitude}
                              onChange={(e) => setRefMetaForm((prev) => ({ ...prev, longitude: e.target.value }))}
                              placeholder="70.2185"
                              className="w-full px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {activeTab === 'vehicle_type' && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Fuel className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        <span>Default Mileage &amp; Axle Toll Profile (Auto-applied to Vehicles &amp; Route Planner)</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Default Loaded Mileage (KM/L)
                          </label>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            max="30"
                            value={refMetaForm.defaultLoadedMileage}
                            onChange={(e) => setRefMetaForm((prev) => ({ ...prev, defaultLoadedMileage: e.target.value }))}
                            placeholder="e.g. 3.20"
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Default Empty Mileage (KM/L)
                          </label>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            max="35"
                            value={refMetaForm.defaultEmptyMileage}
                            onChange={(e) => setRefMetaForm((prev) => ({ ...prev, defaultEmptyMileage: e.target.value }))}
                            placeholder="e.g. 4.40"
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Default Axle / Toll Category
                          </label>
                          <select
                            value={refMetaForm.defaultTollCategory}
                            onChange={(e) => setRefMetaForm((prev) => ({ ...prev, defaultTollCategory: e.target.value }))}
                            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            {VEHICLE_TOLL_CATEGORIES.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    {editingRefId && (
                      <button
                        type="button"
                        onClick={resetRefForm}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{editingRefId ? 'Update Entry' : 'Add Entry'}</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {activeMeta?.label} ({visibleRefs.length})
                  </div>
                  <div className="flex items-center gap-2">
                    <ListColumnCustomizer moduleKey="reference_masters" />
                    <button
                      type="button"
                      disabled={visibleRefs.length === 0}
                      onClick={handleExportRefCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                      {visibleRefCols.map((col, idx) => (
                        <th
                          key={col.key}
                          className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                            col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                          }`}
                        >
                          {col.key === 'code' ? activeMeta?.codeLabel || col.label : col.label}
                        </th>
                      ))}
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {loading ? (
                      <tr>
                        <td colSpan={visibleRefCols.length + 1} className="py-8 text-center text-slate-400">
                          Loading...
                        </td>
                      </tr>
                    ) : visibleRefs.length === 0 ? (
                      <tr>
                        <td colSpan={visibleRefCols.length + 1} className="py-8 text-center text-slate-500 dark:text-slate-400">
                          No entries added in this master yet.
                        </td>
                      </tr>
                    ) : (
                      visibleRefs.map((r) => {
                        const renderRefCell = (col: (typeof visibleRefCols)[number], idx: number) => {
                          const colKey = col.key;
                          const pad = idx === 0 ? 'px-4' : 'px-3';
                          switch (colKey) {
                            case 'name':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} font-medium text-slate-900 dark:text-slate-100`}>
                                  <div>{r.name}</div>
                                  {isLocationRefTab && r.meta?.mapAddress && (
                                    <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                                      <MapPin className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                                      <span className="truncate max-w-md">{String(r.meta.mapAddress)}</span>
                                      {r.meta.latitude && r.meta.longitude && (
                                        <span className="font-mono text-[10px] text-slate-400">
                                          ({Number(r.meta.latitude).toFixed(3)}, {Number(r.meta.longitude).toFixed(3)})
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {activeTab === 'vehicle_type' &&
                                    (r.meta?.defaultLoadedMileage || r.meta?.defaultEmptyMileage || r.meta?.defaultTollCategory) && (
                                      <div className="text-[11px] font-mono font-normal text-slate-500 dark:text-slate-400 mt-0.5">
                                        {r.meta.defaultLoadedMileage ? `Loaded ${r.meta.defaultLoadedMileage}` : ''}
                                        {r.meta.defaultLoadedMileage && r.meta.defaultEmptyMileage ? ' · ' : ''}
                                        {r.meta.defaultEmptyMileage ? `Empty ${r.meta.defaultEmptyMileage} km/L` : ''}
                                        {r.meta.defaultTollCategory
                                          ? ` · ${getTollCategoryMeta(String(r.meta.defaultTollCategory)).shortLabel}`
                                          : ''}
                                      </div>
                                    )}
                                </td>
                              );
                            case 'code':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-600 dark:text-slate-400`}>
                                  {r.code || '-'}
                                </td>
                              );
                            case 'status':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-emerald-700 dark:text-emerald-400 font-medium capitalize`}>
                                  {r.status}
                                </td>
                              );
                            default:
                              return (
                                <td
                                  key={colKey}
                                  className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300 ${
                                    col.align === 'right'
                                      ? 'text-right font-mono tabular-nums'
                                      : col.align === 'center'
                                      ? 'text-center'
                                      : ''
                                  }`}
                                >
                                  {formatCustomFieldCellValue(
                                    r.customFields?.[colKey],
                                    undefined,
                                    r.customFields?.[`${colKey}__label`]
                                  )}
                                </td>
                              );
                          }
                        };
                        return (
                          <tr key={r.id} className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${editingRefId === r.id ? 'bg-blue-50/60 dark:bg-blue-950/30' : ''}`}>
                            {visibleRefCols.map((col, idx) => renderRefCell(col, idx))}
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              {hasPermission('masters.write') && (
                                <button
                                  type="button"
                                  onClick={() => startEditRef(r)}
                                  className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                                  title="Edit entry"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {hasPermission('masters.delete') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRef(r.id)}
                                  className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                                  title="Delete entry"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              {hasPermission('masters.write') && (
                <form
                  onSubmit={handleSaveRate}
                  className={`bg-white dark:bg-slate-900 p-4 rounded-lg border space-y-3 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100 [&_textarea]:dark:bg-slate-950 [&_textarea]:dark:border-slate-700 [&_textarea]:dark:text-slate-100 [&_label]:dark:text-slate-300 ${
                    editingRateId ? 'border-blue-300 dark:border-blue-700 ring-2 ring-blue-100 dark:ring-blue-900/40' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {editingRateId
                        ? 'Edit Customer Freight & Trip Salary Rate Contract'
                        : 'Define Customer-Specific Freight & Trip Salary Rate'}
                    </div>
                    {editingRateId && (
                      <button
                        type="button"
                        onClick={resetRateForm}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel Edit</span>
                      </button>
                    )}
                  </div>
                  <DynamicFieldsGrid
                    config={editingRateId ? rateTemplate.editConfig : rateTemplate.entryConfig}
                    moduleKey="freight_rates"
                    customFields={rateCustomFields}
                    standardValues={rateForm as unknown as Record<string, unknown>}
                    onCustomFieldChange={(key, val) => setRateCustomFields((prev) => ({ ...prev, [key]: val }))}
                    onStandardFieldChange={(key, val) =>
                      setRateForm((prev) => ({ ...prev, [key]: val }))
                    }
                    onBatchValuesChange={({ standardPatch, customPatch }) => {
                      if (standardPatch && Object.keys(standardPatch).length > 0) {
                        setRateForm((prev) => ({ ...prev, ...standardPatch }));
                      }
                      if (customPatch && Object.keys(customPatch).length > 0) {
                        setRateCustomFields((prev) => ({ ...prev, ...customPatch }));
                      }
                    }}
                    onValidationStateChange={({ blockErrors }) => setRateCondBlockErrors(blockErrors)}
                    renderField={({ field, inputClassName, style }) => {
                      switch (field.key) {
                        case 'customerId':
                          return (
                            <SearchableSelect
                              required={field.required}
                              options={customerOptions}
                              value={rateForm.customerId}
                              onChange={(val) => setRateForm({ ...rateForm, customerId: val })}
                              placeholder={field.placeholder || 'Select customer (type 2+ chars)...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) => setQuickAddTarget({ kind: 'customer', searchText: q })}
                              quickAddTitle="Quick Add Customer"
                            />
                          );
                        case 'productName':
                          return (
                            <SearchableSelect
                              required={field.required}
                              allowCustom
                              options={productOptions}
                              value={rateForm.productName}
                              onChange={(val) => setRateForm({ ...rateForm, productName: val })}
                              placeholder={field.placeholder || 'Select or type product...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'reference',
                                  masterType: 'product',
                                  field: 'productName',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Product"
                            />
                          );
                        case 'rateBasis':
                          return (
                            <select
                              value={rateForm.rateBasis}
                              onChange={(e) => setRateForm({ ...rateForm, rateBasis: e.target.value })}
                              style={style}
                              className={inputClassName}
                            >
                              {FREIGHT_RATE_BASES.map((b) => (
                                <option key={b.key} value={b.key}>
                                  {b.label}
                                </option>
                              ))}
                            </select>
                          );
                        case 'fromStation':
                          return (
                            <SearchableSelect
                              required={field.required}
                              allowCustom
                              options={stationOptions}
                              value={rateForm.fromStation}
                              onChange={(val) => setRateForm({ ...rateForm, fromStation: val })}
                              placeholder={field.placeholder || 'Select loading station...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'reference',
                                  masterType: 'station',
                                  field: 'fromStation',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Station"
                            />
                          );
                        case 'toStation':
                          return (
                            <SearchableSelect
                              required={field.required}
                              allowCustom
                              options={stationOptions}
                              value={rateForm.toStation}
                              onChange={(val) => setRateForm({ ...rateForm, toStation: val })}
                              placeholder={field.placeholder || 'Select destination station...'}
                              canQuickAdd={canQuickAddMaster}
                              onQuickAdd={(q) =>
                                setQuickAddTarget({
                                  kind: 'reference',
                                  masterType: 'station',
                                  field: 'toStation',
                                  searchText: q,
                                })
                              }
                              quickAddTitle="Quick Add Station"
                            />
                          );
                        case 'rateAmount':
                          return (
                            <input
                              required={field.required}
                              type="number"
                              step="0.01"
                              value={rateForm.rateAmount}
                              onChange={(e) => setRateForm({ ...rateForm, rateAmount: e.target.value })}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        case 'driverSalaryRate':
                          return (
                            <input
                              type="number"
                              step="0.01"
                              value={rateForm.driverSalaryRate}
                              onChange={(e) => setRateForm({ ...rateForm, driverSalaryRate: e.target.value })}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        case 'effectiveFrom':
                          return (
                            <input
                              type="date"
                              value={rateForm.effectiveFrom}
                              onChange={(e) => setRateForm({ ...rateForm, effectiveFrom: e.target.value })}
                              style={style}
                              className={`${inputClassName} font-mono`}
                            />
                          );
                        default:
                          return null;
                      }
                    }}
                  />
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Contract Validity, Detention &amp; Agreed Additional Charges
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Effective To <span className="text-slate-400 font-normal">(Optional)</span>
                        </label>
                        <input
                          type="date"
                          value={rateForm.effectiveTo}
                          onChange={(e) => setRateForm({ ...rateForm, effectiveTo: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Detention Rate / Day (₹)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={rateForm.detentionRatePerDay}
                          onChange={(e) => setRateForm({ ...rateForm, detentionRatePerDay: e.target.value })}
                          placeholder="e.g. 2500"
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Free Hours
                        </label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={rateForm.freeDetentionHours}
                          onChange={(e) => setRateForm({ ...rateForm, freeDetentionHours: e.target.value })}
                          placeholder="24"
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700"
                        />
                      </div>
                      <div className="md:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Agreed Additional Charges (₹)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={rateForm.agreedAdditionalCharges}
                          onChange={(e) => setRateForm({ ...rateForm, agreedAdditionalCharges: e.target.value })}
                          placeholder="e.g. 500 (weighment / documentation)"
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700"
                        />
                      </div>
                      <div className="md:col-span-12">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Contract Remarks
                        </label>
                        <input
                          value={rateForm.remarks}
                          onChange={(e) => setRateForm({ ...rateForm, remarks: e.target.value })}
                          placeholder="Optional agreement terms, revision clause, or multi-drop notes..."
                          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                        />
                      </div>
                    </div>
                  </div>

                  {freightRatePreview && (
                    <FormulaBreakdownCard
                      title="Live Freight Billing Preview (Sample 25.00 MT Loaded / 24.80 MT Unloaded)"
                      formulaSummary={freightRatePreview.basisLabel}
                      steps={[
                        {
                          label: 'Base Freight',
                          expression: freightRatePreview.formulaText,
                          value: formatINRDecimals(freightRatePreview.baseFreight),
                          highlight: true,
                        },
                        ...(freightRatePreview.addl > 0
                          ? [
                              {
                                label: 'Agreed Additional Charges',
                                expression: 'Fixed per trip contract addition',
                                value: formatINRDecimals(freightRatePreview.addl),
                              },
                            ]
                          : []),
                        ...(freightRatePreview.detention > 0
                          ? [
                              {
                                label: 'Detention Term',
                                expression: `After ${rateForm.freeDetentionHours || 24} free hrs`,
                                value: `${formatINRDecimals(freightRatePreview.detention)} / day`,
                              },
                            ]
                          : []),
                      ]}
                      finalLabel="Sample Taxable Freight (Before GST)"
                      finalValue={formatINRDecimals(freightRatePreview.grossTotal)}
                    />
                  )}

                  <div className="flex justify-end gap-2">
                    {editingRateId && (
                      <button
                        type="button"
                        onClick={resetRateForm}
                        className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                    <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--vl-accent)] text-white hover:bg-[var(--vl-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer">
                      <Plus className="w-3.5 h-3.5" />
                      <span>{editingRateId ? 'Update Rate Contract' : 'Save Rate Contract'}</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Freight &amp; Trip Salary Contracts ({rates.length})
                  </div>
                  <div className="flex items-center gap-2">
                    <ListColumnCustomizer moduleKey="freight_rates" />
                    <button
                      type="button"
                      disabled={rates.length === 0}
                      onClick={handleExportRatesCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                      {visibleRateCols.map((col, idx) => (
                        <th
                          key={col.key}
                          className={`py-2.5 ${idx === 0 ? 'px-4' : 'px-3'} ${
                            col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                          }`}
                        >
                          {col.label}
                        </th>
                      ))}
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {rates.length === 0 ? (
                      <tr>
                        <td colSpan={visibleRateCols.length + 1} className="py-8 text-center text-slate-500 dark:text-slate-400">
                          No freight rate contracts configured yet.
                        </td>
                      </tr>
                    ) : (
                      rates.map((r) => {
                        const renderRateCell = (col: (typeof visibleRateCols)[number], idx: number) => {
                          const colKey = col.key;
                          const pad = idx === 0 ? 'px-4' : 'px-3';
                          switch (colKey) {
                            case 'customerProduct':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad}`}>
                                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                                    {customerMap.get(r.customerId) || `#${r.customerId}`}
                                  </div>
                                  <div className="text-slate-500 dark:text-slate-400">{r.productName}</div>
                                </td>
                              );
                            case 'route':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300`}>
                                  {r.fromStation} &rarr; {r.toStation}
                                </td>
                              );
                            case 'freightRate':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-900 dark:text-slate-100`}>
                                  <div className="font-semibold">{formatINR(r.rateAmount)}</div>
                                  <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                                    {getRateBasisLabel(r.rateBasis)}
                                  </div>
                                  {Number(r.detentionRatePerDay || 0) > 0 && (
                                    <div className="text-[10px] text-amber-700 dark:text-amber-400">
                                      Detention {formatINR(r.detentionRatePerDay)}/d ({r.freeDetentionHours ?? 24}h free)
                                    </div>
                                  )}
                                </td>
                              );
                            case 'driverSalaryRate':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-right font-mono tabular-nums text-slate-700 dark:text-slate-300`}>
                                  {formatINR(r.driverSalaryRate)}
                                </td>
                              );
                            case 'effectiveFrom':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} font-mono text-slate-600 dark:text-slate-400`}>
                                  <div>{r.effectiveFrom || '-'}</div>
                                  {r.effectiveTo && (
                                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                      to {r.effectiveTo}
                                    </div>
                                  )}
                                </td>
                              );
                            case 'status':
                              return (
                                <td key={colKey} className={`py-2.5 ${pad} text-emerald-700 dark:text-emerald-400 font-medium`}>
                                  Active
                                </td>
                              );
                            default:
                              return (
                                <td
                                  key={colKey}
                                  className={`py-2.5 ${pad} text-slate-700 dark:text-slate-300 ${
                                    col.align === 'right'
                                      ? 'text-right font-mono tabular-nums'
                                      : col.align === 'center'
                                      ? 'text-center'
                                      : ''
                                  }`}
                                >
                                  {formatCustomFieldCellValue(
                                    r.customFields?.[colKey],
                                    undefined,
                                    r.customFields?.[`${colKey}__label`]
                                  )}
                                </td>
                              );
                          }
                        };
                        return (
                          <tr key={r.id} className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${editingRateId === r.id ? 'bg-blue-50/60 dark:bg-blue-950/30' : ''}`}>
                            {visibleRateCols.map((col, idx) => renderRateCell(col, idx))}
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              {hasPermission('masters.write') && (
                                <button
                                  type="button"
                                  onClick={() => startEditRate(r)}
                                  className="p-1 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                                  title="Edit rate contract"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {hasPermission('masters.delete') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRate(r.id)}
                                  className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                                  title="Delete rate contract"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {quickAddTarget && (
        <QuickAddMasterModal
          open={Boolean(quickAddTarget)}
          masterKind={quickAddTarget.kind}
          initialSearchText={quickAddTarget.searchText}
          defaultReferenceType={
            quickAddTarget.kind === 'reference' ? quickAddTarget.masterType : 'product'
          }
          onClose={() => setQuickAddTarget(null)}
          onCreated={(created: any) => {
            if (!quickAddTarget || !created) return;
            if (quickAddTarget.kind === 'customer') {
              const cust = created as CustomerRow;
              setCustomers((prev) => [cust, ...prev.filter((c) => c.id !== cust.id)]);
              setRateForm((prev) => ({ ...prev, customerId: String(cust.id) }));
            } else {
              const ref = created as ReferenceRow;
              setRefs((prev) => [ref, ...prev.filter((r) => r.id !== ref.id)]);
              if (quickAddTarget.formTarget === 'benchmark') {
                setBenchmarkForm((prev) => ({ ...prev, [quickAddTarget.field]: ref.name }));
              } else {
                setRateForm((prev) => ({ ...prev, [quickAddTarget.field]: ref.name }));
              }
            }
          }}
        />
      )}
    </div>
  );
}
