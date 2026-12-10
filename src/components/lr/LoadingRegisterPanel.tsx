import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  Filter,
  Layers,
  Loader2,
  MapPin,
  Paperclip,
  Pencil,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiDownloadBlob,
  apiRequest,
  formatCustomFieldCellValue,
  formatINR,
} from '../../lib/api';
import { navigateToEdit, navigateToRouteMap } from '../../lib/navigation';
import { ListColumnConfig, PrintLayoutConfig } from '../../shared/form-config-types';
import {
  EMPTY_LR_REGISTER_FILTERS,
  formatOwnershipLabel,
  LrRegisterFilters,
  LrRegisterResponse,
  LrRegisterRow,
  LrRegisterSortKey,
} from '../../shared/lr-register-types';
import {
  classifyEwayBillStatus,
  formatEwayDateTime,
} from '../../shared/ops-settlement-types';
import { BatchLrKmItem } from '../../shared/route-planner-types';
import { CustomerRow, PartyRow } from '../CustomersMasterView';
import { DriverRow } from '../DriversMasterView';
import { VehicleRow } from '../VehiclesMasterView';
import { PhysicalLrCompanyInfo } from '../PhysicalLrSheet';
import { LrAttachmentsDrawer } from './LrAttachmentsDrawer';
import { LrBatchPrintAndQrModal } from './LrBatchPrintAndQrModal';
import { LrBulkApplyModal } from './LrBulkApplyModal';
import { LrImportModal } from './LrImportModal';

interface SelectOption {
  value: string;
  label: string;
  subLabel?: string;
}

interface LoadingRegisterPanelProps {
  refreshToken: number;
  visibleColumns: ListColumnConfig[];
  canWrite: boolean;
  canOverrideBilled: boolean;
  company?: PhysicalLrCompanyInfo | null;
  logoUrl?: string;
  signatureUrl?: string;
  printConfig: PrintLayoutConfig;
  printTemplateName: string;
  customers: CustomerRow[];
  parties: PartyRow[];
  vehicles: VehicleRow[];
  drivers: DriverRow[];
  consignorOptions: SelectOption[];
  consigneeOptions: SelectOption[];
  customerOptions: SelectOption[];
  vehicleOptions: SelectOption[];
  stationOptions: SelectOption[];
  productOptions: SelectOption[];
  onViewLr: (lr: LrRegisterRow) => void;
  onEditLr: (lr: LrRegisterRow) => void;
  onPrintLr: (lr: LrRegisterRow) => void;
  onPrintUnloadLr: (lr: LrRegisterRow) => void;
  onOpenUnloadModal: (lr: LrRegisterRow) => void;
  onDeleteLr: (lr: LrRegisterRow) => void;
  onDataMutated: () => Promise<void> | void;
  onRegisterCountChange?: (totalCount: number) => void;
  onOpenBatchPrint?: (mode: 'batch_lr' | 'barcode_qr', rows: LrRegisterRow[]) => void;
}

export function LoadingRegisterPanel({
  refreshToken,
  visibleColumns,
  canWrite,
  canOverrideBilled,
  company,
  logoUrl,
  signatureUrl,
  printConfig,
  printTemplateName,
  customers,
  parties,
  vehicles,
  drivers,
  consignorOptions,
  consigneeOptions,
  customerOptions,
  vehicleOptions,
  stationOptions,
  productOptions,
  onViewLr,
  onEditLr,
  onPrintLr,
  onPrintUnloadLr,
  onOpenUnloadModal,
  onDeleteLr,
  onDataMutated,
  onRegisterCountChange,
  onOpenBatchPrint,
}: LoadingRegisterPanelProps) {
  const [filters, setFilters] = useState<LrRegisterFilters>(EMPTY_LR_REGISTER_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sortBy, setSortBy] = useState<LrRegisterSortKey>('lrDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(25);

  const [data, setData] = useState<LrRegisterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Selection across current page (stored as Map<id, LrRegisterRow>)
  const [selectedMap, setSelectedMap] = useState<Map<number, LrRegisterRow>>(new Map());
  const [openIntegrityLrId, setOpenIntegrityLrId] = useState<number | null>(null);

  // Modals / Drawers
  const [bulkApplyOpen, setBulkApplyOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [attachmentsLr, setAttachmentsLr] = useState<LrRegisterRow | null>(null);
  const [batchPrintMode, setBatchPrintMode] = useState<'batch_lr' | 'barcode_qr' | null>(null);
  const [exporting, setExporting] = useState<'xlsx' | 'csv' | 'zip' | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(filters.search), 220);
    return () => clearTimeout(t);
  }, [filters.search]);

  const fetchRegister = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('pageSize', String(pageSize));
      params.set('sortBy', sortBy);
      params.set('sortDir', sortDir);
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
      if (filters.vesselSearch.trim()) params.set('vesselSearch', filters.vesselSearch.trim());
      if (filters.financialYear) params.set('financialYear', filters.financialYear);
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);
      if (filters.branchName) params.set('branchName', filters.branchName);
      if (filters.consignorId) params.set('consignorId', filters.consignorId);
      if (filters.consigneeId) params.set('consigneeId', filters.consigneeId);
      if (filters.customerId) params.set('customerId', filters.customerId);
      if (filters.vehicleId) params.set('vehicleId', filters.vehicleId);
      if (filters.ownershipType) params.set('ownershipType', filters.ownershipType);
      if (filters.driverId) params.set('driverId', filters.driverId);
      if (filters.vehicleOwner) params.set('vehicleOwner', filters.vehicleOwner);
      if (filters.loadingStation) params.set('loadingStation', filters.loadingStation);
      if (filters.destinationStation) params.set('destinationStation', filters.destinationStation);
      if (filters.productName) params.set('productName', filters.productName);
      if (filters.unloadingStatus) params.set('unloadingStatus', filters.unloadingStatus);
      if (filters.billingStatus) params.set('billingStatus', filters.billingStatus);
      if (filters.podStatus) params.set('podStatus', filters.podStatus);
      if (filters.hasAttachments) params.set('hasAttachments', filters.hasAttachments);
      if (filters.hasIntegrityErrors) params.set('hasIntegrityErrors', 'true');

      const res = await apiRequest<LrRegisterResponse>(
        `/api/operations/lrs/register?${params.toString()}`
      );
      setData(res);
      onRegisterCountChange?.(res.kpis.totalLrs);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Loading Register');
    } finally {
      setLoading(false);
    }
  }, [
    page,
    pageSize,
    sortBy,
    sortDir,
    debouncedSearch,
    filters.vesselSearch,
    filters.financialYear,
    filters.dateFrom,
    filters.dateTo,
    filters.branchName,
    filters.consignorId,
    filters.consigneeId,
    filters.customerId,
    filters.vehicleId,
    filters.ownershipType,
    filters.driverId,
    filters.vehicleOwner,
    filters.loadingStation,
    filters.destinationStation,
    filters.productName,
    filters.unloadingStatus,
    filters.billingStatus,
    filters.podStatus,
    filters.hasAttachments,
    filters.hasIntegrityErrors,
    onRegisterCountChange,
  ]);

  useEffect(() => {
    void fetchRegister();
  }, [fetchRegister, refreshToken]);

  const updateFilter = <K extends keyof LrRegisterFilters>(key: K, val: LrRegisterFilters[K]) => {
    setPage(1);
    setFilters((prev) => ({ ...prev, [key]: val }));
  };

  const clearAllFilters = () => {
    setPage(1);
    setFilters(EMPTY_LR_REGISTER_FILTERS);
  };

  const rows = data?.rows || [];
  const kpis = data?.kpis;
  const totals = data?.totals;
  const filterOptions = data?.filterOptions;

  // Auto-fetch & cache Round-Trip KM for visible LRs missing cached distances
  const [kmOverrides, setKmOverrides] = useState<Record<number, BatchLrKmItem>>({});
  const [kmLoadingIds, setKmLoadingIds] = useState<Record<number, boolean>>({});
  const attemptedKmIdsRef = useRef<Set<number>>(new Set());

  const fetchBatchKmForIds = useCallback(async (ids: number[], forceRefresh = false) => {
    if (ids.length === 0) return;
    setKmLoadingIds((prev) => {
      const next = { ...prev };
      ids.forEach((id) => {
        next[id] = true;
      });
      return next;
    });
    try {
      const res = await apiRequest<{ items: BatchLrKmItem[] }>('/api/route-intel/batch-lr-km', {
        method: 'POST',
        body: { lrIds: ids, forceRefresh },
      });
      if (Array.isArray(res?.items) && res.items.length > 0) {
        setKmOverrides((prev) => {
          const next = { ...prev };
          for (const item of res.items) {
            next[item.lrId] = item;
          }
          return next;
        });
      }
    } catch {
      // Non-fatal: user can still click manual refresh or open Route & Fleet Map
    } finally {
      setKmLoadingIds((prev) => {
        const next = { ...prev };
        ids.forEach((id) => {
          delete next[id];
        });
        return next;
      });
    }
  }, []);

  useEffect(() => {
    if (!rows.length) return;
    const missingIds = rows
      .filter(
        (r) =>
          (!r.totalRoundTripKm || Number(r.totalRoundTripKm) <= 0) &&
          !kmOverrides[r.id] &&
          !attemptedKmIdsRef.current.has(r.id) &&
          Boolean(r.loadingStation?.trim()) &&
          Boolean(r.destinationStation?.trim())
      )
      .slice(0, 25)
      .map((r) => r.id);

    if (missingIds.length === 0) return;
    missingIds.forEach((id) => attemptedKmIdsRef.current.add(id));
    void fetchBatchKmForIds(missingIds, false);
  }, [rows, kmOverrides, fetchBatchKmForIds]);

  const openLrOnRouteMap = useCallback(
    (lr: LrRegisterRow) => {
      const ov = kmOverrides[lr.id];
      const loadedKm = ov ? ov.loadedKm : lr.loadedKm ? Number(lr.loadedKm) : null;
      const returnKm = ov ? ov.returnKm : lr.returnKm ? Number(lr.returnKm) : null;
      const totalRoundTripKm = ov
        ? ov.totalRoundTripKm
        : lr.totalRoundTripKm
        ? Number(lr.totalRoundTripKm)
        : null;
      navigateToRouteMap({
        lrId: lr.id,
        lrNumber: lr.lrNumber,
        fromStation: lr.loadingStation,
        toStation: lr.destinationStation,
        returnStation: lr.returnStation || lr.loadingStation,
        terminalJetty: lr.terminalJetty || undefined,
        consigneeId: lr.consigneeId,
        consigneeName: lr.consigneeName || undefined,
        consigneeAddress: lr.consigneeMapAddress || lr.consigneeAddress || lr.consigneeCity || undefined,
        vehicleId: lr.vehicleId,
        vehicleReg: lr.vehicleNumber,
        vehicleType: lr.vehicleType || undefined,
        driverId: lr.driverId,
        customerId: lr.customerId,
        productName: lr.productName,
        netWeight: lr.netWeight,
        freightRate: lr.freightRate,
        totalFreight: lr.totalFreight,
        loadedKm,
        returnKm,
        totalRoundTripKm,
        label: `LR ${lr.lrNumber} · ${lr.vehicleNumber}`,
      });
    },
    [kmOverrides]
  );

  const visibleRoundTripKmSum = useMemo(() => {
    return rows.reduce((sum, r) => {
      const ov = kmOverrides[r.id];
      const km = ov ? ov.totalRoundTripKm : Number(r.totalRoundTripKm || 0);
      return sum + (Number.isFinite(km) ? km : 0);
    }, 0);
  }, [rows, kmOverrides]);

  const selectedRows = useMemo(() => Array.from(selectedMap.values()), [selectedMap]);
  const allOnPageSelected =
    rows.length > 0 && rows.every((r) => selectedMap.has(r.id));

  const toggleSelectRow = (lr: LrRegisterRow) => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(lr.id)) next.delete(lr.id);
      else next.set(lr.id, lr);
      return next;
    });
  };

  const toggleSelectAllOnPage = () => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (allOnPageSelected) {
        rows.forEach((r) => next.delete(r.id));
      } else {
        rows.forEach((r) => next.set(r.id, r));
      }
      return next;
    });
  };

  const toggleSort = (key: LrRegisterSortKey) => {
    setPage(1);
    if (sortBy === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'lrDate' || key === 'totalFreight' || key === 'netWeight' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: LrRegisterSortKey) => {
    if (sortBy !== key) return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-700 dark:text-blue-400 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-700 dark:text-blue-400 inline ml-1" />
    );
  };

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: keyof LrRegisterFilters; label: string }> = [];
    if (filters.financialYear) chips.push({ key: 'financialYear', label: `FY: ${filters.financialYear}` });
    if (filters.dateFrom) chips.push({ key: 'dateFrom', label: `From: ${filters.dateFrom}` });
    if (filters.dateTo) chips.push({ key: 'dateTo', label: `To: ${filters.dateTo}` });
    if (filters.branchName) chips.push({ key: 'branchName', label: `Branch: ${filters.branchName}` });
    if (filters.consignorId) {
      const n = parties.find((p) => String(p.id) === filters.consignorId)?.name || filters.consignorId;
      chips.push({ key: 'consignorId', label: `Consignor: ${n}` });
    }
    if (filters.consigneeId) {
      const n = parties.find((p) => String(p.id) === filters.consigneeId)?.name || filters.consigneeId;
      chips.push({ key: 'consigneeId', label: `Consignee: ${n}` });
    }
    if (filters.customerId) {
      const n = customers.find((c) => String(c.id) === filters.customerId)?.customerName || filters.customerId;
      chips.push({ key: 'customerId', label: `Billing Party: ${n}` });
    }
    if (filters.vehicleId) {
      const n = vehicles.find((v) => String(v.id) === filters.vehicleId)?.registrationNumber || filters.vehicleId;
      chips.push({ key: 'vehicleId', label: `Vehicle: ${n}` });
    }
    if (filters.ownershipType) {
      chips.push({
        key: 'ownershipType',
        label: `Fleet: ${formatOwnershipLabel(filters.ownershipType)}`,
      });
    }
    if (filters.driverId) {
      const n = drivers.find((d) => String(d.id) === filters.driverId)?.fullName || filters.driverId;
      chips.push({ key: 'driverId', label: `Driver: ${n}` });
    }
    if (filters.vehicleOwner) chips.push({ key: 'vehicleOwner', label: `Owner: ${filters.vehicleOwner}` });
    if (filters.loadingStation) chips.push({ key: 'loadingStation', label: `From: ${filters.loadingStation}` });
    if (filters.destinationStation) chips.push({ key: 'destinationStation', label: `To: ${filters.destinationStation}` });
    if (filters.productName) chips.push({ key: 'productName', label: `Product: ${filters.productName}` });
    if (filters.unloadingStatus) {
      chips.push({
        key: 'unloadingStatus',
        label: filters.unloadingStatus === 'pending' ? 'Pending Unloading' : 'Unloaded',
      });
    }
    if (filters.billingStatus) {
      chips.push({ key: 'billingStatus', label: `Billing: ${filters.billingStatus.toUpperCase()}` });
    }
    if (filters.podStatus) {
      chips.push({
        key: 'podStatus',
        label: filters.podStatus === 'returned' ? 'POD: Returned' : 'POD: Unreturned',
      });
    }
    if (filters.hasAttachments) {
      chips.push({
        key: 'hasAttachments',
        label: filters.hasAttachments === 'yes' ? 'Has Attachments' : 'No Attachments',
      });
    }
    if (filters.hasIntegrityErrors) {
      chips.push({ key: 'hasIntegrityErrors', label: 'Integrity Issues Only' });
    }
    if (filters.vesselSearch.trim()) {
      chips.push({ key: 'vesselSearch', label: `Port Ref: ${filters.vesselSearch}` });
    }
    return chips;
  }, [filters, parties, customers, vehicles, drivers]);

  const handleExport = async (format: 'xlsx' | 'csv', selectedOnly: boolean) => {
    try {
      setExporting(format);
      setError(null);
      setActionNotice(null);
      const filename = await apiDownloadBlob('/api/operations/lrs/export', {
        method: 'POST',
        body: {
          format,
          lrIds: selectedOnly && selectedRows.length > 0 ? selectedRows.map((r) => r.id) : undefined,
          filters: selectedOnly ? undefined : filters,
          sortBy,
          sortDir,
        },
        fallbackFilename: `Loading_Register.${format}`,
      });
      setActionNotice(`Exported ${filename}`);
    } catch (err: any) {
      setError(err?.message || `Failed to export ${format.toUpperCase()}`);
    } finally {
      setExporting(null);
    }
  };

  const handleDownloadAttachmentsZip = async () => {
    if (selectedRows.length === 0) return;
    try {
      setExporting('zip');
      setError(null);
      setActionNotice(null);
      const filename = await apiDownloadBlob('/api/operations/lrs/attachments/zip', {
        method: 'POST',
        body: { lrIds: selectedRows.map((r) => r.id) },
        fallbackFilename: 'LR_Attachments.zip',
      });
      setActionNotice(`Downloaded ${filename}`);
    } catch (err: any) {
      setError(err?.message || 'Could not download attachments ZIP');
    } finally {
      setExporting(null);
    }
  };

  // KPI click handlers (toggle targeted filter cleanly)
  const handleKpiClick = (
    card: 'all' | 'pending_unloading' | 'unbilled' | 'unreturned_pod' | 'integrity'
  ) => {
    setPage(1);
    if (card === 'all') {
      setFilters((prev) => ({
        ...EMPTY_LR_REGISTER_FILTERS,
        financialYear: prev.financialYear,
      }));
    } else if (card === 'pending_unloading') {
      setFilters((prev) => ({
        ...prev,
        unloadingStatus: prev.unloadingStatus === 'pending' ? '' : 'pending',
      }));
    } else if (card === 'unbilled') {
      setFilters((prev) => ({
        ...prev,
        billingStatus: prev.billingStatus === 'unbilled' ? '' : 'unbilled',
      }));
    } else if (card === 'unreturned_pod') {
      setFilters((prev) => ({
        ...prev,
        podStatus: prev.podStatus === 'unreturned' ? '' : 'unreturned',
      }));
    } else if (card === 'integrity') {
      setFilters((prev) => ({
        ...prev,
        hasIntegrityErrors: !prev.hasIntegrityErrors,
      }));
    }
  };

  const columnSortKey = (colKey: string): LrRegisterSortKey | null => {
    switch (colKey) {
      case 'lrDateNo':
        return 'lrDate';
      case 'vehicleDriver':
        return 'vehicleNumber';
      case 'partiesRoute':
        return 'customerName';
      case 'weights':
        return 'netWeight';
      case 'shortage':
        return 'shortageQty';
      case 'freight':
        return 'totalFreight';
      case 'unloadingStatus':
        return 'unloadingStatus';
      case 'podStatus':
        return 'podStatus';
      case 'billingStatus':
        return 'billingStatus';
      case 'productName':
        return 'productName';
      default:
        return null;
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Clickable KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 no-print">
        <button
          type="button"
          onClick={() => handleKpiClick('all')}
          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer bg-white dark:bg-slate-900 ${
            !filters.unloadingStatus &&
            !filters.billingStatus &&
            !filters.podStatus &&
            !filters.hasIntegrityErrors
              ? 'border-blue-400 dark:border-blue-500 ring-1 ring-blue-200 dark:ring-blue-900/60'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total LRs &amp; Loaded Net Wt</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {kpis?.totalLrs ?? 0}
            </span>
            <span className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
              {(kpis?.totalNetWeightMt ?? 0).toFixed(2)} MT
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {filters.financialYear ? `FY ${filters.financialYear}` : 'All Financial Years'} · Click to reset
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleKpiClick('pending_unloading')}
          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer bg-white dark:bg-slate-900 ${
            filters.unloadingStatus === 'pending'
              ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/30 ring-1 ring-amber-200 dark:ring-amber-900/60'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pending Unloading / In-Transit</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {kpis?.pendingUnloadingCount ?? 0}
            </span>
            <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
              {(kpis?.pendingUnloadingNetWeightMt ?? 0).toFixed(2)} MT
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Click to filter active transit LRs
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleKpiClick('unbilled')}
          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer bg-white dark:bg-slate-900 ${
            filters.billingStatus === 'unbilled'
              ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/30 ring-1 ring-blue-200 dark:ring-blue-900/60'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Unbilled LRs (Own / Att / Mkt)</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {kpis?.unbilledTotalCount ?? 0}
            </span>
            <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {formatINR(kpis?.unbilledFreightTotal ?? 0)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            Own {kpis?.unbilledOwnCount ?? 0} · Att {kpis?.unbilledAttachedCount ?? 0} · Mkt {kpis?.unbilledMarketCount ?? 0}
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleKpiClick('unreturned_pod')}
          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer bg-white dark:bg-slate-900 ${
            filters.podStatus === 'unreturned'
              ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30 ring-1 ring-indigo-200 dark:ring-indigo-900/60'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Unreturned / Pending POD</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold text-indigo-700 dark:text-indigo-400 tabular-nums">
              {kpis?.unreturnedPodCount ?? 0}
            </span>
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {kpis && kpis.totalLrs > 0
                ? `${Math.round(((kpis.totalLrs - kpis.unreturnedPodCount) / kpis.totalLrs) * 100)}% returned`
                : '0% returned'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Click to track pending POD receipts
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleKpiClick('integrity')}
          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer bg-white dark:bg-slate-900 ${
            filters.hasIntegrityErrors
              ? 'border-red-500 bg-red-50/50 dark:bg-red-950/30 ring-1 ring-red-200 dark:ring-red-900/60'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Integrity Checks Flagged</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span
              className={`font-mono text-xl font-bold tabular-nums ${
                (kpis?.integrityErrorCount ?? 0) > 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {kpis?.integrityErrorCount ?? 0}
            </span>
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {(kpis?.integrityErrorCount ?? 0) > 0 ? 'Needs review' : 'All clean'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Weight, rate, party, driver &amp; POD audit
          </div>
        </button>
      </div>

      {/* Instant Search + Actions Toolbar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => updateFilter('search', e.target.value)}
                placeholder="Search LR No, Vehicle, Driver, Customer, Consignor, Station, Vessel..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <select
              value={filters.financialYear}
              onChange={(e) => updateFilter('financialYear', e.target.value)}
              className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 font-mono"
              title="Financial Year"
            >
              <option value="">All FYs</option>
              {(filterOptions?.financialYears || []).map((fy) => (
                <option key={fy} value={fy}>
                  FY {fy}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border whitespace-nowrap cursor-pointer ${
                showAdvanced || activeFilterChips.length > 0
                  ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Advanced Filters</span>
              {activeFilterChips.length > 0 && (
                <span className="font-mono text-[11px] font-bold">({activeFilterChips.length})</span>
              )}
            </button>

            {activeFilterChips.length > 0 && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-700 dark:hover:text-red-400 whitespace-nowrap cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear All</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canWrite && (
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import LRs</span>
              </button>
            )}
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport('xlsx', false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              {exporting === 'xlsx' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              )}
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport('csv', false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              {exporting === 'csv' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Collapsible Advanced Filters Grid */}
        {showAdvanced && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs [&_label]:dark:text-slate-400 [&_input:not([type=checkbox])]:dark:bg-slate-950 [&_input:not([type=checkbox])]:dark:border-slate-700 [&_input:not([type=checkbox])]:dark:text-slate-100 [&_select]:dark:bg-slate-950 [&_select]:dark:border-slate-700 [&_select]:dark:text-slate-100">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Date From</label>
              <input
                type="date"
                value={filters.dateFrom}
                onChange={(e) => updateFilter('dateFrom', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Date To</label>
              <input
                type="date"
                value={filters.dateTo}
                onChange={(e) => updateFilter('dateTo', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Branch / Location</label>
              <select
                value={filters.branchName}
                onChange={(e) => updateFilter('branchName', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Branches</option>
                {(filterOptions?.branches || []).map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Vehicle No.</label>
              <select
                value={filters.vehicleId}
                onChange={(e) => updateFilter('vehicleId', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white font-mono"
              >
                <option value="">All Vehicles</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={String(v.id)}>{v.registrationNumber}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Ownership Type</label>
              <select
                value={filters.ownershipType}
                onChange={(e) => updateFilter('ownershipType', e.target.value as any)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Fleet Types</option>
                <option value="owned">Own Fleet</option>
                <option value="attached">Attached</option>
                <option value="market">Market / Hired</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Vehicle Owner</label>
              <select
                value={filters.vehicleOwner}
                onChange={(e) => updateFilter('vehicleOwner', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Owners</option>
                {(filterOptions?.vehicleOwners || []).map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Driver</label>
              <select
                value={filters.driverId}
                onChange={(e) => updateFilter('driverId', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Drivers</option>
                {drivers.map((d) => (
                  <option key={d.id} value={String(d.id)}>{d.fullName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Billing Party</label>
              <select
                value={filters.customerId}
                onChange={(e) => updateFilter('customerId', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Billing Customers</option>
                {customers.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.customerName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Consignor</label>
              <select
                value={filters.consignorId}
                onChange={(e) => updateFilter('consignorId', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Consignors</option>
                {parties
                  .filter((p) => p.partyType === 'consignor' || p.partyType === 'both')
                  .map((p) => (
                    <option key={p.id} value={String(p.id)}>{p.name}</option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Consignee</label>
              <select
                value={filters.consigneeId}
                onChange={(e) => updateFilter('consigneeId', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Consignees</option>
                {parties
                  .filter((p) => p.partyType === 'consignee' || p.partyType === 'both')
                  .map((p) => (
                    <option key={p.id} value={String(p.id)}>{p.name}</option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">From Station</label>
              <select
                value={filters.loadingStation}
                onChange={(e) => updateFilter('loadingStation', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Loading Stations</option>
                {(filterOptions?.loadingStations || []).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">To Station</label>
              <select
                value={filters.destinationStation}
                onChange={(e) => updateFilter('destinationStation', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Destinations</option>
                {(filterOptions?.destinationStations || []).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Product / Material</label>
              <select
                value={filters.productName}
                onChange={(e) => updateFilter('productName', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All Products</option>
                {(filterOptions?.products || []).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Unloading Status</label>
              <select
                value={filters.unloadingStatus}
                onChange={(e) => updateFilter('unloadingStatus', e.target.value as any)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All</option>
                <option value="pending">Pending / In-Transit</option>
                <option value="completed">Unloaded</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Billing Status</label>
              <select
                value={filters.billingStatus}
                onChange={(e) => updateFilter('billingStatus', e.target.value as any)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All</option>
                <option value="unbilled">Unbilled</option>
                <option value="billed">Billed</option>
                <option value="hold">Hold</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">POD / Return Status</label>
              <select
                value={filters.podStatus}
                onChange={(e) => updateFilter('podStatus', e.target.value as any)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All</option>
                <option value="unreturned">Unreturned</option>
                <option value="returned">Returned</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Attachments</label>
              <select
                value={filters.hasAttachments}
                onChange={(e) => updateFilter('hasAttachments', e.target.value as any)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="">All</option>
                <option value="yes">Has Attachments</option>
                <option value="no">No Attachments</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Vessel / FO / Tank / BE</label>
              <input
                type="text"
                value={filters.vesselSearch}
                onChange={(e) => updateFilter('vesselSearch', e.target.value)}
                placeholder="Port / FO ref..."
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200"
              />
            </div>

            <div className="sm:col-span-2 md:col-span-4 lg:col-span-6 flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-red-700 dark:text-red-400">
                <input
                  type="checkbox"
                  checked={filters.hasIntegrityErrors}
                  onChange={(e) => updateFilter('hasIntegrityErrors', e.target.checked)}
                  className="rounded border-red-300 dark:border-red-700 text-red-700"
                />
                <span>Show LRs with Integrity Errors / Warnings Only</span>
              </label>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Matching {data?.totalCount ?? 0} of {kpis?.totalLrs ?? 0} LRs
              </span>
            </div>
          </div>
        )}

        {/* Active Interactive Filter Chips */}
        {activeFilterChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Active Filters:</span>
            {activeFilterChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() =>
                  updateFilter(
                    chip.key,
                    (chip.key === 'hasIntegrityErrors' ? false : '') as any
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 cursor-pointer"
                title="Remove filter"
              >
                <span>{chip.label}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Notices & Errors */}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-500 hover:text-red-700 dark:hover:text-red-300 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {actionNotice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{actionNotice}</span>
          <button type="button" onClick={() => setActionNotice(null)} className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sticky Bulk Action Bar (visible whenever 1+ LRs selected) */}
      {selectedRows.length > 0 && (
        <div className="sticky top-2 z-20 bg-slate-900 text-white rounded-xl px-4 py-2.5 shadow-lg flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-mono font-bold text-blue-300 tabular-nums">
              {selectedRows.length} LR{selectedRows.length === 1 ? '' : 's'} selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedMap(new Map())}
              className="text-slate-300 hover:text-white underline text-[11px] cursor-pointer"
            >
              Clear selection
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {canWrite && (
              <button
                type="button"
                onClick={() => setBulkApplyOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold whitespace-nowrap cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Bulk Apply All</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onOpenBatchPrint
                  ? onOpenBatchPrint('batch_lr', selectedRows)
                  : setBatchPrintMode('batch_lr')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-medium whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Batch Print LRs</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenBatchPrint
                  ? onOpenBatchPrint('barcode_qr', selectedRows)
                  : setBatchPrintMode('barcode_qr')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-medium whitespace-nowrap cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Barcode List</span>
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleDownloadAttachmentsZip()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-medium whitespace-nowrap cursor-pointer"
            >
              {exporting === 'zip' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
              <span>Download Attachments (ZIP)</span>
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport('csv', true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-medium whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport('xlsx', true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export .xlsx</span>
            </button>
          </div>
        </div>
      )}

      {/* High-Density Readable Loading Register Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-2.5 pl-4 pr-2 w-9 no-print">
                  <input
                    type="checkbox"
                    checked={allOnPageSelected}
                    onChange={toggleSelectAllOnPage}
                    aria-label="Select all LRs on this page"
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600 cursor-pointer"
                  />
                </th>
                {visibleColumns.map((col) => {
                  const sk = columnSortKey(col.key);
                  return (
                    <th
                      key={col.key}
                      className={`py-2.5 px-3 whitespace-nowrap ${
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                          ? 'text-center'
                          : ''
                      }`}
                    >
                      {sk ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(sk)}
                          className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                        >
                          <span>{col.label}</span>
                          {renderSortIcon(sk)}
                        </button>
                      ) : (
                        col.label
                      )}
                    </th>
                  );
                })}
                <th className="py-2.5 px-4 text-right whitespace-nowrap no-print">Actions</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={visibleColumns.length + 2} className="py-10 text-center text-slate-400">
                    Loading register...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={visibleColumns.length + 2} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    No LR entries match your active filters. Adjust filters, create an LR, or import from Excel/CSV.
                  </td>
                </tr>
              ) : (
                rows.map((lr) => {
                  const isSelected = selectedMap.has(lr.id);
                  const errorIssues = lr.integrityIssues.filter((i) => i.severity === 'error');
                  return (
                    <tr
                      key={lr.id}
                      className={`transition-colors ${
                        isSelected
                          ? 'bg-blue-50/55 dark:bg-blue-950/35'
                          : lr.hasIntegrityErrors && errorIssues.length > 0
                          ? 'bg-red-50/20 dark:bg-red-950/20 hover:bg-red-50/40 dark:hover:bg-red-950/35'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2 align-top no-print">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectRow(lr)}
                          aria-label={`Select LR ${lr.lrNumber}`}
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600 cursor-pointer"
                        />
                      </td>

                      {visibleColumns.map((col) => {
                        switch (col.key) {
                          case 'lrDateNo':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => onViewLr(lr)}
                                  className="font-mono font-bold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 hover:underline cursor-pointer text-left block"
                                  title={`View full loading details for LR ${lr.lrNumber}`}
                                >
                                  {lr.lrNumber}
                                </button>
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {lr.lrDate} · FY {lr.financialYear}
                                </div>
                              </td>
                            );

                          case 'vehicleDriver':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigateToEdit({
                                        type: 'vehicle',
                                        id: lr.vehicleId,
                                        identifier: lr.vehicleNumber,
                                      })
                                    }
                                    className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
                                  >
                                    {lr.vehicleNumber}
                                  </button>
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                    · {formatOwnershipLabel(lr.ownershipType)}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateToEdit({
                                      type: 'driver',
                                      id: lr.driverId,
                                      identifier: lr.driverName,
                                    })
                                  }
                                  className="text-[11px] text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 hover:underline cursor-pointer block truncate max-w-[185px]"
                                  title={lr.driverName}
                                >
                                  {lr.driverName}
                                </button>
                              </td>
                            );

                          case 'partiesRoute':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top min-w-[220px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateToEdit({
                                      type: 'customer',
                                      id: lr.customerId,
                                      identifier: lr.customerName,
                                    })
                                  }
                                  className="font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400 hover:underline cursor-pointer text-left block truncate max-w-[230px]"
                                  title={`Billing Party: ${lr.customerName}`}
                                >
                                  {lr.customerName}
                                </button>
                                <div className="text-[11px] text-slate-700 dark:text-slate-300">
                                  {lr.terminalJetty ? `${lr.terminalJetty} (${lr.loadingStation})` : lr.loadingStation} → {lr.destinationStation} ·{' '}
                                  <span className="font-medium text-indigo-700 dark:text-indigo-400">{lr.productName}</span>
                                </div>
                                {(lr.consignorName || lr.consigneeName) && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[250px]">
                                    {lr.consignorName || '-'} → {lr.consigneeName || '-'}
                                  </div>
                                )}
                              </td>
                            );

                          case 'roundTripKm': {
                            const ov = kmOverrides[lr.id];
                            const isKmBusy = Boolean(kmLoadingIds[lr.id]);
                            const loadedKm = ov ? ov.loadedKm : lr.loadedKm ? Number(lr.loadedKm) : 0;
                            const returnKm = ov ? ov.returnKm : lr.returnKm ? Number(lr.returnKm) : 0;
                            const totalKm = ov
                              ? ov.totalRoundTripKm
                              : lr.totalRoundTripKm
                              ? Number(lr.totalRoundTripKm)
                              : 0;
                            const estHrs = ov
                              ? ov.estimatedTripHours
                              : lr.estimatedTripHours
                              ? Number(lr.estimatedTripHours)
                              : null;
                            const originTip =
                              ov?.originLabel ||
                              (lr.routeIntelCache as any)?.originLabel ||
                              (lr.terminalJetty ? `${lr.terminalJetty}, ${lr.loadingStation}` : lr.loadingStation);
                            const destTip =
                              ov?.destinationLabel ||
                              (lr.routeIntelCache as any)?.destinationLabel ||
                              (lr.consigneeName ? `${lr.consigneeName} (${lr.destinationStation})` : lr.destinationStation);
                            const retTip =
                              ov?.returnLabel ||
                              (lr.routeIntelCache as any)?.returnLabel ||
                              lr.returnStation ||
                              lr.loadingStation;

                            return (
                              <td
                                key={col.key}
                                className="py-2.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap"
                              >
                                {isKmBusy ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    <span>Calc...</span>
                                  </span>
                                ) : totalKm > 0 ? (
                                  <div className="flex flex-col items-end">
                                    <button
                                      type="button"
                                      onClick={() => openLrOnRouteMap(lr)}
                                      className="font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                                      title={`Round Trip: ${originTip} → ${destTip} → ${retTip}${
                                        estHrs ? ` (~${estHrs} hrs)` : ''
                                      }. Click to open Trip Budget & Map.`}
                                    >
                                      <span>{Math.round(totalKm).toLocaleString('en-IN')} km</span>
                                    </button>
                                    <div
                                      className="text-[10px] text-slate-500 dark:text-slate-400"
                                      title={`Loaded Onward: ${Math.round(loadedKm)} km + Empty Return to ${retTip}: ${Math.round(returnKm)} km`}
                                    >
                                      L {Math.round(loadedKm)} + R {Math.round(returnKm)}
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => void fetchBatchKmForIds([lr.id], true)}
                                    className="inline-flex items-center gap-1 text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                                    title="Calculate Round-Trip KM for this LR"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    <span>Fetch KM</span>
                                  </button>
                                )}
                              </td>
                            );
                          }

                          case 'portRefs':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top font-mono text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                <div>Vsl: <span className="text-slate-900 dark:text-slate-100">{lr.vesselDetails || '-'}</span></div>
                                <div>FO: <span className="text-slate-900 dark:text-slate-100">{lr.freightOrderNumber || '-'}</span> · BE: <span className="text-slate-900 dark:text-slate-100">{lr.billOfEntry || '-'}</span></div>
                              </td>
                            );

                          case 'weights':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {Number(lr.netWeight || 0).toFixed(3)} MT
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {lr.unloadingNetWeight
                                    ? `Unld ${Number(lr.unloadingNetWeight).toFixed(3)}`
                                    : `G ${Number(lr.grossWeight || 0).toFixed(2)} / T ${Number(lr.tareWeight || 0).toFixed(2)}`}
                                </div>
                              </td>
                            );

                          case 'shortage':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                                <span
                                  className={
                                    Number(lr.shortageQty || 0) > 0
                                      ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                      : 'text-slate-500 dark:text-slate-400'
                                  }
                                >
                                  {Number(lr.shortageQty || 0).toFixed(3)}
                                </span>
                              </td>
                            );

                          case 'freight':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {formatINR(lr.totalFreight)}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  @ {formatINR(lr.freightRate)}/MT
                                </div>
                              </td>
                            );

                          case 'unloadingDate':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {lr.unloadingDate || '-'}
                              </td>
                            );

                          case 'unloadingStatus': {
                            const ewb = classifyEwayBillStatus(
                              lr.ewayBillValidUntil,
                              lr.unloadingStatus
                            );
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top whitespace-nowrap">
                                <div className="space-y-1">
                                  {lr.unloadingStatus === 'completed' ? (
                                    <div className="space-y-0.5">
                                      <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                        Unloaded
                                      </div>
                                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                        <span>{lr.unloadingDate || '-'}</span>
                                        <button
                                          type="button"
                                          onClick={() => onPrintUnloadLr(lr)}
                                          className="text-blue-700 dark:text-blue-400 hover:underline cursor-pointer no-print"
                                          title="Print Unloading Receipt"
                                        >
                                          Slip
                                        </button>
                                      </div>
                                    </div>
                                  ) : canWrite ? (
                                    <button
                                      type="button"
                                      onClick={() => onOpenUnloadModal(lr)}
                                      className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:text-blue-700 dark:hover:text-blue-400 font-semibold hover:underline cursor-pointer"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Record Unload</span>
                                    </button>
                                  ) : (
                                    <span className="text-amber-700 dark:text-amber-400 font-medium">In-Transit</span>
                                  )}

                                  {ewb.status !== 'none' && ewb.status !== 'completed' && (
                                    <div>
                                      <span
                                        title={`${ewb.label}${lr.ewayBillNumber ? ` · EWB #${lr.ewayBillNumber}` : ''} · Valid Until: ${formatEwayDateTime(lr.ewayBillValidUntil)}`}
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                          ewb.status === 'expired'
                                            ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/70'
                                            : ewb.status === 'expiring_soon'
                                              ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/70'
                                              : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                                        }`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full ${
                                            ewb.status === 'expired'
                                              ? 'bg-red-500'
                                              : ewb.status === 'expiring_soon'
                                                ? 'bg-amber-500'
                                                : 'bg-emerald-500'
                                          }`}
                                        />
                                        {ewb.shortLabel}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </td>
                            );
                          }

                          case 'podStatus':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top whitespace-nowrap">
                                {lr.podStatus === 'returned' ? (
                                  <div>
                                    <div className="text-emerald-700 dark:text-emerald-400 font-semibold">Returned</div>
                                    {lr.podReturnedDate && (
                                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                        {lr.podReturnedDate}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-500 dark:text-slate-400 font-medium">Unreturned</span>
                                )}
                              </td>
                            );

                          case 'billingStatus':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top whitespace-nowrap">
                                <span
                                  className={`font-semibold text-[11px] uppercase ${
                                    lr.billingStatus === 'billed' || lr.billingStatus === 'paid'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : lr.billingStatus === 'hold'
                                      ? 'text-red-700 dark:text-red-400'
                                      : 'text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {lr.billingStatus}
                                </span>
                                {lr.approvalStatus === 'pending' && (
                                  <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                                    Pending Approval
                                  </div>
                                )}
                              </td>
                            );

                          case 'integrityStatus':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-center relative">
                                {lr.hasIntegrityErrors ? (
                                  <div className="inline-block relative">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setOpenIntegrityLrId((prev) => (prev === lr.id ? null : lr.id))
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                                        errorIssues.length > 0
                                          ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 hover:bg-red-100 dark:hover:bg-red-900/50'
                                          : 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/60 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                                      }`}
                                      title={lr.integrityIssues.map((i) => i.message).join(' | ')}
                                    >
                                      <AlertTriangle className="w-3 h-3" />
                                      <span className="font-mono">{lr.integrityIssues.length}</span>
                                    </button>
                                    {openIntegrityLrId === lr.id && (
                                      <div className="absolute right-0 mt-1 w-72 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl p-3 text-left space-y-1.5">
                                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-1">
                                          <span className="font-semibold text-slate-900 dark:text-slate-100 text-[11px]">
                                            Integrity Checks — {lr.lrNumber}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => setOpenIntegrityLrId(null)}
                                            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                                          >
                                            <X className="w-3 h-3" />
                                          </button>
                                        </div>
                                        {lr.integrityIssues.map((iss, idx) => (
                                          <div
                                            key={idx}
                                            className={`text-[11px] flex items-start gap-1.5 ${
                                              iss.severity === 'error'
                                                ? 'text-red-700 dark:text-red-400'
                                                : 'text-amber-800 dark:text-amber-300'
                                            }`}
                                          >
                                            <span className="font-bold">
                                              {iss.severity === 'error' ? '• [Error]' : '• [Warn]'}
                                            </span>
                                            <span>{iss.message}</span>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400"
                                    title="All automated LR integrity checks passed"
                                  >
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    <span>OK</span>
                                  </span>
                                )}
                              </td>
                            );

                          case 'attachments':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-center">
                                <button
                                  type="button"
                                  onClick={() => setAttachmentsLr(lr)}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-mono font-semibold cursor-pointer ${
                                    lr.attachmentCount > 0
                                      ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                                      : 'text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                                  }`}
                                  title="View or upload LR/POD attachments"
                                >
                                  <Paperclip className="w-3 h-3" />
                                  <span>{lr.attachmentCount}</span>
                                </button>
                              </td>
                            );

                          case 'vehicleOwner':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {lr.vehicleOwnerName || '-'}
                              </td>
                            );

                          case 'branchFy':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-slate-700 dark:text-slate-300 whitespace-nowrap font-mono text-[11px]">
                                <div>{lr.branchName || '-'}</div>
                                <div className="text-slate-500 dark:text-slate-400">FY {lr.financialYear}</div>
                              </td>
                            );

                          case 'consignee':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-slate-700 dark:text-slate-300">
                                {lr.consigneeName || '-'}
                              </td>
                            );

                          case 'productName':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top font-medium text-indigo-700 dark:text-indigo-400">
                                {lr.productName}
                              </td>
                            );

                          case 'remarks':
                            return (
                              <td key={col.key} className="py-2.5 px-3 align-top text-slate-500 dark:text-slate-400 truncate max-w-[190px]">
                                {lr.remarks || '-'}
                              </td>
                            );

                          default:
                            return (
                              <td
                                key={col.key}
                                className={`py-2.5 px-3 align-top text-slate-700 dark:text-slate-300 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums'
                                    : col.align === 'center'
                                    ? 'text-center'
                                    : ''
                                }`}
                              >
                                {formatCustomFieldCellValue(
                                  lr.customFields?.[col.key],
                                  undefined,
                                  lr.customFields?.[`${col.key}__label`]
                                )}
                              </td>
                            );
                        }
                      })}

                      <td className="py-2.5 px-4 align-top text-right whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => openLrOnRouteMap(lr)}
                          className="p-1.5 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer mr-0.5"
                          title="View on Map / Trip Budget (Round-Trip KM, Diesel, Toll & Actual vs Planned)"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onViewLr(lr)}
                          className="p-1.5 text-indigo-700 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded cursor-pointer mr-0.5"
                          title="View Complete Loading Details"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onPrintLr(lr)}
                          className="p-1.5 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded cursor-pointer mr-0.5"
                          title="Print LR / Consignment Note"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() => onEditLr(lr)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              title="Edit LR"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteLr(lr)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                              title="Delete LR"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Visible Totals Footer for Active Filtered View */}
            {totals && totals.filteredCount > 0 && (
              <tfoot>
                <tr className="bg-slate-50 dark:bg-slate-950/70 border-t-2 border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-900 dark:text-slate-100">
                  <td className="py-2.5 pl-4 pr-2 no-print" />
                  {visibleColumns.map((col, idx) => {
                    if (idx === 0) {
                      return (
                        <td key={col.key} className="py-2.5 px-3 whitespace-nowrap">
                          Totals ({totals.filteredCount} LR{totals.filteredCount === 1 ? '' : 's'})
                        </td>
                      );
                    }
                    if (col.key === 'roundTripKm') {
                      return (
                        <td key={col.key} className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800 dark:text-blue-300 whitespace-nowrap">
                          {visibleRoundTripKmSum > 0 ? `${Math.round(visibleRoundTripKmSum).toLocaleString('en-IN')} km` : '-'}
                        </td>
                      );
                    }
                    if (col.key === 'weights') {
                      return (
                        <td key={col.key} className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div>{totals.totalNetWeightMt.toFixed(3)} MT</div>
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Unld {totals.totalUnloadedWeightMt.toFixed(3)}
                          </div>
                        </td>
                      );
                    }
                    if (col.key === 'shortage') {
                      return (
                        <td key={col.key} className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-800 dark:text-amber-400 whitespace-nowrap">
                          {totals.totalShortageMt.toFixed(3)} MT
                        </td>
                      );
                    }
                    if (col.key === 'freight') {
                      return (
                        <td key={col.key} className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-900 dark:text-blue-300 whitespace-nowrap">
                          <div>{formatINR(totals.totalFreight)}</div>
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Freight (Ex-GST)
                          </div>
                        </td>
                      );
                    }
                    return <td key={col.key} className="py-2.5 px-3" />;
                  })}
                  <td className="py-2.5 px-4 no-print" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Server-Side Pagination Bar */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
          <div className="flex items-center gap-3 text-slate-600 dark:text-slate-400">
            <span className="font-mono tabular-nums">
              Showing {rows.length === 0 ? 0 : (page - 1) * pageSize + 1}–
              {Math.min(page * pageSize, data?.totalCount ?? 0)} of {data?.totalCount ?? 0} LRs
            </span>
            <label className="inline-flex items-center gap-1.5">
              <span>Rows:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPage(1);
                  setPageSize(Number(e.target.value) as 25 | 50 | 100);
                }}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-mono text-xs"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
              Page {data?.page ?? page} / {data?.totalPages ?? 1}
            </span>
            <button
              type="button"
              disabled={page >= (data?.totalPages ?? 1)}
              onClick={() => setPage((p) => Math.min(data?.totalPages ?? 1, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Step 2: Bulk Apply All Modal */}
      {bulkApplyOpen && (
        <LrBulkApplyModal
          selectedLrs={selectedRows}
          canOverrideBilled={canOverrideBilled}
          consignorOptions={consignorOptions}
          consigneeOptions={consigneeOptions}
          customerOptions={customerOptions}
          vehicleOptions={vehicleOptions}
          stationOptions={stationOptions}
          productOptions={productOptions}
          onClose={() => setBulkApplyOpen(false)}
          onApplied={async () => {
            setSelectedMap(new Map());
            await fetchRegister();
            await onDataMutated();
          }}
        />
      )}

      {/* Step 3: Guided Import LRs Modal */}
      {importOpen && (
        <LrImportModal
          onClose={() => setImportOpen(false)}
          onImported={async () => {
            await fetchRegister();
            await onDataMutated();
          }}
        />
      )}

      {/* Step 4A: Per-LR Attachments Drawer */}
      {attachmentsLr && (
        <LrAttachmentsDrawer
          lr={attachmentsLr}
          canWrite={canWrite}
          onClose={() => setAttachmentsLr(null)}
          onChanged={async () => {
            await fetchRegister();
            await onDataMutated();
          }}
        />
      )}

      {/* Step 4B: Batch LR Print / PDF & Barcode/QR Tracking Sheet Modal */}
      {batchPrintMode && (
        <LrBatchPrintAndQrModal
          mode={batchPrintMode}
          selectedLrs={selectedRows}
          company={company}
          logoUrl={logoUrl}
          signatureUrl={signatureUrl}
          printConfig={printConfig}
          templateName={printTemplateName}
          onClose={() => setBatchPrintMode(null)}
        />
      )}
    </div>
  );
}
