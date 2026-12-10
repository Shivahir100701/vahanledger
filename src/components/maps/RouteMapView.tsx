import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookmarkCheck,
  CheckCircle2,
  Clock,
  CornerDownLeft,
  ExternalLink,
  Fuel,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  Repeat,
  Route as RouteIcon,
  Search,
  Sparkles,
  Ticket,
  Trash2,
  Truck,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { notifyIfMapsQuotaError } from '../../lib/maps-quota';
import { prefillRouteBenchmark, RouteMapNavDetail } from '../../lib/navigation';
import { RouteBenchmarkRow } from '../../shared/phase3-types';
import {
  AiMileageEstimateResponse,
  buildReliableIndiaQuery,
  getTollCategoryMeta,
  inferTollCategoryFromVehicleType,
  isNumericLegacyPlaceholder,
  LrActualsComparisonResponse,
  normalizeRouteKey,
  resolveMasterLocationName,
  RouteIntelContextResponse,
  RouteTollAndIntelResponse,
  TripRouteMode,
  VEHICLE_TOLL_CATEGORIES,
  VehicleTollCategory,
} from '../../shared/route-planner-types';
import { GoogleMapsShell } from './GoogleMapsShell';
import { PlaceAutocompleteInput, SelectedPlaceValue } from './PlaceAutocompleteInput';
import {
  ComputedRouteSummary,
  RouteDisplayOverlay,
  RouteInputEndpoint,
  RouteLegStyle,
  RouteStopOverlayItem,
} from './RouteDisplayOverlay';
import { BudgetToolTab, TripBudgetToolsPanel } from './TripBudgetToolsPanel';

interface MiniLrRow {
  id: number;
  lrNumber: string;
  lrDate: string;
  vehicleId: number;
  driverId?: number;
  customerId?: number;
  consigneeId?: number | null;
  terminalJetty?: string | null;
  productName: string;
  loadingStation: string;
  destinationStation: string;
  returnStation?: string | null;
  netWeight: string;
  freightRate?: string;
  totalFreight?: string;
  unloadingStatus: string;
  loadedKm?: string | null;
  returnKm?: string | null;
  totalRoundTripKm?: string | null;
}

interface FuelPlacePin {
  id: string;
  name: string;
  address: string;
  location: google.maps.LatLngLiteral;
  mapsUri?: string;
}

interface ActiveCorridorState {
  origin: RouteInputEndpoint;
  destination: RouteInputEndpoint;
  customReturn?: RouteInputEndpoint | null;
  fromStation: string;
  toStation: string;
  returnStation: string;
  terminalName?: string | null;
  consigneeName?: string | null;
  lrId?: number | null;
  lrNumber?: string;
  vehicleId?: number | null;
  vehicleReg?: string;
  driverId?: number | null;
  customerId?: number | null;
  productName?: string;
  netWeight?: string | number;
  idealFuelQty?: string | null;
  idealFastagAmount?: string | null;
  benchmarkKm?: string | null;
}

interface PlannerStop {
  id: string;
  text: string;
  location?: google.maps.LatLngLiteral | null;
  endpointOverride?: RouteInputEndpoint | null;
  legStyle: RouteLegStyle;
}

const DEFAULT_INDIA_CENTER: google.maps.LatLngLiteral = { lat: 22.3039, lng: 70.8022 };
const MAP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function toIndiaQuery(placeText: string): string {
  return buildReliableIndiaQuery(placeText);
}

function FuelMarkerWithWindow({
  place,
  isOpen,
  onSelect,
  onClose,
}: {
  place: FuelPlacePin;
  isOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={place.location}
        title={place.name}
        onClick={onSelect}
      >
        <Pin
          background="#d97706"
          borderColor="#92400e"
          glyphColor="#ffffff"
          glyphText="F"
          scale={0.95}
        />
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={250} onCloseClick={onClose}>
          <div className="text-xs text-slate-800 space-y-1 p-0.5">
            <div className="font-semibold text-slate-900">{place.name}</div>
            {place.address && (
              <div className="text-[11px] text-slate-600 leading-snug">{place.address}</div>
            )}
            {place.mapsUri && (
              <a
                href={place.mapsUri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline pt-0.5"
              >
                <span>Open in Google Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function NearbyFuelSearchButton({
  targetPoint,
  targetLabel,
  onResults,
  onClear,
  hasResults,
}: {
  targetPoint: google.maps.LatLngLiteral | null;
  targetLabel: string;
  onResults: (pins: FuelPlacePin[]) => void;
  onClear: () => void;
  hasResults: boolean;
}) {
  const placesLib = useMapsLibrary('places');
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);

  const handleSearch = async () => {
    if (!placesLib || !targetPoint) return;
    try {
      setSearching(true);
      setSearchErr(null);
      const { places } = await placesLib.Place.searchByText({
        textQuery: 'diesel petrol pump highway fuel station',
        locationBias: {
          center: targetPoint,
          radius: 15000,
        },
        maxResultCount: 8,
        region: 'IN',
        language: 'en',
        fields: ['id', 'displayName', 'formattedAddress', 'location', 'googleMapsURI'],
      });
      const pins: FuelPlacePin[] = (places || [])
        .filter((p) => Boolean(p.location))
        .map((p, idx) => ({
          id: p.id || `fuel-${idx}`,
          name: p.displayName || 'Fuel Station',
          address: p.formattedAddress || '',
          location: {
            lat: p.location!.lat(),
            lng: p.location!.lng(),
          },
          mapsUri: p.googleMapsURI || undefined,
        }));
      onResults(pins);
      if (pins.length === 0) {
        setSearchErr(`No fuel stations found near ${targetLabel}.`);
      }
    } catch (err: unknown) {
      const isQuota = notifyIfMapsQuotaError(err);
      setSearchErr(
        isQuota ? 'Maps Places quota reached.' : 'Could not search nearby fuel stations.'
      );
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={!placesLib || !targetPoint || searching}
        onClick={() => {
          void handleSearch();
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
      >
        {searching ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600 dark:text-amber-400" />
        ) : (
          <Fuel className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
        )}
        <span>Find Fuel Pumps Near Destination</span>
      </button>
      {hasResults && (
        <button
          type="button"
          onClick={() => {
            onClear();
            setSearchErr(null);
          }}
          className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0"
        >
          Clear Pins
        </button>
      )}
      {searchErr && (
        <span className="text-[11px] text-amber-700 dark:text-amber-400">{searchErr}</span>
      )}
    </div>
  );
}

interface RouteMapViewProps {
  initialTarget?: RouteMapNavDetail | null;
  onClearTarget?: () => void;
  onNavigate?: (tab: string) => void;
}

function RouteMapWorkspace({
  initialTarget,
  onClearTarget,
  onNavigate,
}: RouteMapViewProps) {
  const { erp, hasPermission } = useAuth();
  const [sourceMode, setSourceMode] = useState<'lrs' | 'benchmarks' | 'custom'>('lrs');
  const [lrs, setLrs] = useState<MiniLrRow[]>([]);
  const [benchmarks, setBenchmarks] = useState<RouteBenchmarkRow[]>([]);
  const [context, setContext] = useState<RouteIntelContextResponse | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [listFilter, setListFilter] = useState('');

  // Trip Mode: Default ON = Round-Trip (Back to Station)
  const [tripMode, setTripMode] = useState<TripRouteMode>('round_trip');
  const [activeRoute, setActiveRoute] = useState<ActiveCorridorState | null>(null);

  // Unlimited Multi-Station / Multi-Stop Route State
  const stopIdSeqRef = useRef<number>(1);
  const makeStopId = useCallback(() => {
    stopIdSeqRef.current += 1;
    return `stop-${stopIdSeqRef.current}`;
  }, []);
  const [draftStops, setDraftStops] = useState<PlannerStop[]>([]);
  const [committedStops, setCommittedStops] = useState<PlannerStop[]>([]);
  const userEditedStopsRef = useRef<boolean>(false);

  // Custom Planner Form State (supports Terminal + Origin, Consignee + Destination, Return Station)
  const [customTerminalName, setCustomTerminalName] = useState('');
  const [customFromText, setCustomFromText] = useState('');
  const [customConsigneeId, setCustomConsigneeId] = useState<string>('');
  const [customToText, setCustomToText] = useState('');
  const [customReturnText, setCustomReturnText] = useState('');
  const [customFromPlace, setCustomFromPlace] = useState<SelectedPlaceValue | null>(null);
  const [customToPlace, setCustomToPlace] = useState<SelectedPlaceValue | null>(null);
  const [customReturnPlace, setCustomReturnPlace] = useState<SelectedPlaceValue | null>(null);

  // Map Computation & Manual KM Override State
  const [routeSummary, setRouteSummary] = useState<ComputedRouteSummary | null>(null);
  const [manualLoadedKm, setManualLoadedKm] = useState<string>('');
  const [manualReturnKm, setManualReturnKm] = useState<string>('');
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [fuelPins, setFuelPins] = useState<FuelPlacePin[]>([]);
  const [openFuelId, setOpenFuelId] = useState<string | null>(null);

  // Vehicle Mileage & Fuel Calculation State
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [selectedVehicleType, setSelectedVehicleType] = useState<string>('14-Tyre Heavy Tanker');
  const [tollCategory, setTollCategory] = useState<VehicleTollCategory>('4_6_axle');
  const [loadedMileageKmpl, setLoadedMileageKmpl] = useState<number>(3.1);
  const [emptyMileageKmpl, setEmptyMileageKmpl] = useState<number>(4.3);
  const [dieselRate, setDieselRate] = useState<number>(91.5);
  const [aiMileageLoading, setAiMileageLoading] = useState(false);
  const [aiMileageInfo, setAiMileageInfo] = useState<AiMileageEstimateResponse | null>(null);
  const [aiMileageError, setAiMileageError] = useState<string | null>(null);

  // Toll Plazas & Live Route Intelligence State
  const [routeIntel, setRouteIntel] = useState<RouteTollAndIntelResponse | null>(null);
  const [intelLoading, setIntelLoading] = useState(false);
  const [intelError, setIntelError] = useState<string | null>(null);
  const [tollCost, setTollCost] = useState<number>(0);
  const [syncToBenchmark, setSyncToBenchmark] = useState<boolean>(true);
  const [savingCache, setSavingCache] = useState(false);
  const [saveCacheMsg, setSaveCacheMsg] = useState<string | null>(null);

  // Trip Budget Owner Tools State
  const [budgetTab, setBudgetTab] = useState<BudgetToolTab>('budget');
  const [driverSalary, setDriverSalary] = useState<number>(2500);
  const [miscCost, setMiscCost] = useState<number>(500);
  const [loadWeightMt, setLoadWeightMt] = useState<number>(25);
  const [freightRevenue, setFreightRevenue] = useState<number>(0);

  // Linked LR Actuals Comparison State
  const [lrActuals, setLrActuals] = useState<LrActualsComparisonResponse | null>(null);
  const [lrActualsLoading, setLrActualsLoading] = useState(false);
  const lastLoadedLrIdRef = useRef<number | null>(null);

  // Lookup dictionaries (plain Records — never shadow global Map)
  const vehicleById = useMemo(() => {
    const rec: Record<number, RouteIntelContextResponse['vehicles'][number]> = {};
    (context?.vehicles || []).forEach((v) => {
      rec[v.id] = v;
    });
    return rec;
  }, [context?.vehicles]);

  const consigneeById = useMemo(() => {
    const rec: Record<number, RouteIntelContextResponse['consignees'][number]> = {};
    (context?.consignees || []).forEach((c) => {
      rec[c.id] = c;
    });
    return rec;
  }, [context?.consignees]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      setLoadingData(true);
      const [lrRes, bmRes, ctxRes] = await Promise.all([
        apiRequest<MiniLrRow[]>('/api/operations/lrs').catch(() => [] as MiniLrRow[]),
        apiRequest<RouteBenchmarkRow[]>('/api/masters/route-benchmarks').catch(
          () => [] as RouteBenchmarkRow[]
        ),
        apiRequest<RouteIntelContextResponse>('/api/route-intel/context').catch(() => null),
      ]);
      setLrs(Array.isArray(lrRes) ? lrRes : []);
      setBenchmarks(Array.isArray(bmRes) ? bmRes : []);
      if (ctxRes) {
        setContext(ctxRes);
        if (ctxRes.latestDieselRate > 0) {
          setDieselRate(ctxRes.latestDieselRate);
        }
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) {
      void loadWorkspaceData();
    }
  }, [erp?.activeCompany.id, loadWorkspaceData]);

  // Clean ERP Station & Terminal quick-select list for the multi-stop builder
  const erpStationOptions = useMemo(() => {
    const names = new Set<string>();
    (context?.stations || []).forEach((s) => {
      const clean = s.name.trim();
      if (clean && !isNumericLegacyPlaceholder(clean)) names.add(clean);
    });
    (context?.terminals || []).forEach((t) => {
      const clean = t.name.trim();
      if (clean && !isNumericLegacyPlaceholder(clean)) names.add(clean);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [context?.stations, context?.terminals]);

  // Combine station + terminal masters with masterType for legacy ID resolution
  const allLocationMasters = useMemo(() => {
    const stations = (context?.stations || []).map((s) => ({
      ...s,
      masterType: 'station',
    }));
    const terminals = (context?.terminals || []).map((t) => ({
      ...t,
      masterType: 'terminal',
    }));
    return [...stations, ...terminals];
  }, [context?.stations, context?.terminals]);

  // Resolve legacy numeric station/terminal IDs cleanly to real Indian station names
  const resolveLrLocations = useCallback(
    (
      rawFrom: string | null | undefined,
      rawTo: string | null | undefined,
      rawTerminal?: string | null,
      rawReturn?: string | null
    ) => {
      const fromStation = resolveMasterLocationName(rawFrom, allLocationMasters, [
        'station',
      ]).displayName;
      const toStation = resolveMasterLocationName(rawTo, allLocationMasters, [
        'station',
      ]).displayName;
      const termResolved = rawTerminal
        ? resolveMasterLocationName(rawTerminal, allLocationMasters, ['terminal']).displayName
        : '';
      const terminalName =
        termResolved && !isNumericLegacyPlaceholder(termResolved) ? termResolved : '';
      const retResolved = rawReturn
        ? resolveMasterLocationName(rawReturn, allLocationMasters, ['station']).displayName
        : '';
      const returnStation =
        retResolved && !isNumericLegacyPlaceholder(retResolved) ? retResolved : fromStation;
      return { fromStation, toStation, terminalName, returnStation };
    },
    [allLocationMasters]
  );

  // Helper: Resolve smart endpoint using Terminals, Stations, and Consignees Master coordinates/addresses
  const resolveSmartOrigin = useCallback(
    (stationName: string, terminalName?: string | null): RouteInputEndpoint => {
      const stationClean = resolveMasterLocationName(stationName, allLocationMasters, [
        'station',
      ]).displayName;
      const termResolved = terminalName
        ? resolveMasterLocationName(terminalName, allLocationMasters, ['terminal']).displayName
        : '';
      const termClean =
        termResolved && !isNumericLegacyPlaceholder(termResolved) ? termResolved : '';

      if (termClean && context?.terminals?.length) {
        const matchedTerm = context.terminals.find(
          (t) => t.name.trim().toLowerCase() === termClean.toLowerCase()
        );
        const lat = Number(matchedTerm?.meta?.latitude);
        const lng = Number(matchedTerm?.meta?.longitude);
        const label =
          stationClean && !termClean.toLowerCase().includes(stationClean.toLowerCase())
            ? `${termClean}, ${stationClean}`
            : termClean;
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
          return { kind: 'place', label, location: { lat, lng } };
        }
        const mapAddr = String(matchedTerm?.meta?.mapAddress || '').trim();
        if (mapAddr) {
          return { kind: 'text', label, query: toIndiaQuery(mapAddr) };
        }
        // If terminal has no map coords, prefer the clean station query when terminal is an internal plant name
        return {
          kind: 'text',
          label,
          query: toIndiaQuery(stationClean || termClean),
        };
      }

      if (stationClean && context?.stations?.length) {
        const matchedSt = context.stations.find(
          (s) => s.name.trim().toLowerCase() === stationClean.toLowerCase()
        );
        const lat = Number(matchedSt?.meta?.latitude);
        const lng = Number(matchedSt?.meta?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
          return { kind: 'place', label: stationClean, location: { lat, lng } };
        }
        const mapAddr = String(matchedSt?.meta?.mapAddress || '').trim();
        if (mapAddr) {
          return { kind: 'text', label: stationClean, query: toIndiaQuery(mapAddr) };
        }
      }

      const fallbackLabel =
        termClean && stationClean && !termClean.toLowerCase().includes(stationClean.toLowerCase())
          ? `${termClean}, ${stationClean}`
          : stationClean || termClean;
      return {
        kind: 'text',
        label: fallbackLabel,
        query: toIndiaQuery(stationClean || fallbackLabel),
      };
    },
    [allLocationMasters, context?.terminals, context?.stations]
  );

  const resolveSmartDestination = useCallback(
    (
      stationName: string,
      consigneeId?: number | null,
      consigneeNameFallback?: string | null
    ): RouteInputEndpoint => {
      const stationClean = resolveMasterLocationName(stationName, allLocationMasters, [
        'station',
      ]).displayName;
      const matchedParty =
        (consigneeId ? consigneeById[consigneeId] : null) ||
        (consigneeNameFallback &&
        !isNumericLegacyPlaceholder(consigneeNameFallback) &&
        context?.consignees
          ? context.consignees.find(
              (c) => c.name.trim().toLowerCase() === consigneeNameFallback.trim().toLowerCase()
            )
          : null);

      const validParty =
        matchedParty && !isNumericLegacyPlaceholder(matchedParty.name) ? matchedParty : null;

      if (validParty) {
        const lat = Number(validParty.latitude);
        const lng = Number(validParty.longitude);
        const displayLabel = stationClean
          ? `${validParty.name}, ${stationClean}`
          : validParty.name;
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
          return { kind: 'place', label: displayLabel, location: { lat, lng } };
        }
        const bestAddr = (
          validParty.mapAddress ||
          [validParty.address, validParty.city || stationClean].filter(Boolean).join(', ')
        ).trim();
        if (bestAddr && !isNumericLegacyPlaceholder(bestAddr)) {
          return { kind: 'text', label: displayLabel, query: toIndiaQuery(bestAddr) };
        }
      }

      if (stationClean && context?.stations?.length) {
        const matchedSt = context.stations.find(
          (s) => s.name.trim().toLowerCase() === stationClean.toLowerCase()
        );
        const lat = Number(matchedSt?.meta?.latitude);
        const lng = Number(matchedSt?.meta?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
          return { kind: 'place', label: stationClean, location: { lat, lng } };
        }
        const mapAddr = String(matchedSt?.meta?.mapAddress || '').trim();
        if (mapAddr) {
          return { kind: 'text', label: stationClean, query: toIndiaQuery(mapAddr) };
        }
      }

      return { kind: 'text', label: stationClean, query: toIndiaQuery(stationClean) };
    },
    [allLocationMasters, consigneeById, context?.consignees, context?.stations]
  );

  // Build standard 2- or 3-stop PlannerStop sequence from Origin, Destination, Return & Mode
  const createStopsFromCorridor = useCallback(
    (
      originEp: RouteInputEndpoint,
      destEp: RouteInputEndpoint,
      returnEp: RouteInputEndpoint | null,
      mode: TripRouteMode
    ): PlannerStop[] => {
      const list: PlannerStop[] = [
        {
          id: makeStopId(),
          text: originEp.label,
          location: originEp.kind === 'place' ? originEp.location : null,
          endpointOverride: originEp,
          legStyle: 'loaded',
        },
        {
          id: makeStopId(),
          text: destEp.label,
          location: destEp.kind === 'place' ? destEp.location : null,
          endpointOverride: destEp,
          legStyle: 'loaded',
        },
      ];
      if (mode !== 'one_way') {
        const effRet = returnEp || originEp;
        list.push({
          id: makeStopId(),
          text: effRet.label,
          location: effRet.kind === 'place' ? effRet.location : null,
          endpointOverride: effRet,
          legStyle: mode === 'backload_return' ? 'backload_return' : 'empty_return',
        });
      }
      return list;
    },
    [makeStopId]
  );

  // Commit a multi-stop array to both UI and Map overlay cleanly
  const commitRouteStops = useCallback(
    (nextStops: PlannerStop[], keepLrMeta = true) => {
      const valid = nextStops.filter((s) => s.text.trim().length > 0);
      setDraftStops(nextStops);
      if (valid.length < 2) return;

      setCommittedStops(valid);
      setFuelPins([]);
      setOpenFuelId(null);
      setRouteError(null);
      setRouteIntel(null);
      setIntelError(null);
      setSaveCacheMsg(null);
      setManualLoadedKm('');
      setManualReturnKm('');

      const first = valid[0];
      const last = valid[valid.length - 1];
      const second = valid[1];
      const firstEp =
        first.endpointOverride ||
        (first.location
          ? { kind: 'place' as const, label: first.text.trim(), location: first.location }
          : resolveSmartOrigin(first.text.trim(), null));
      const secondEp =
        second.endpointOverride ||
        (second.location
          ? { kind: 'place' as const, label: second.text.trim(), location: second.location }
          : resolveSmartDestination(second.text.trim(), null, null));
      const lastEp =
        last.endpointOverride ||
        (last.location
          ? { kind: 'place' as const, label: last.text.trim(), location: last.location }
          : resolveSmartOrigin(last.text.trim(), null));

      setActiveRoute((prev) => ({
        ...(keepLrMeta && prev ? prev : {}),
        origin: firstEp,
        destination: secondEp,
        customReturn: valid.length >= 3 ? lastEp : null,
        fromStation: first.text.trim(),
        toStation: second.text.trim(),
        returnStation: valid.length >= 3 ? last.text.trim() : first.text.trim(),
      }));
    },
    [resolveSmartOrigin, resolveSmartDestination]
  );

  // Apply vehicle's saved loaded/empty mileage & axle category
  const applyVehicleSelection = useCallback(
    (vehIdStr: string) => {
      setSelectedVehicleId(vehIdStr);
      setAiMileageInfo(null);
      setAiMileageError(null);
      const numId = Number(vehIdStr);
      if (!numId || !vehicleById[numId]) return;
      const v = vehicleById[numId];
      setSelectedVehicleType(v.vehicleType || 'Heavy Truck');
      const cat = (v.tollCategory as VehicleTollCategory) || inferTollCategoryFromVehicleType(v.vehicleType);
      setTollCategory(cat);

      // Look up vehicle_type default meta as fallback
      const vtRef = context?.vehicleTypes.find(
        (vt) => vt.name.trim().toLowerCase() === (v.vehicleType || '').trim().toLowerCase()
      );
      const catMeta = getTollCategoryMeta(cat);

      const loaded =
        Number(v.loadedMileageKmpl) ||
        Number(vtRef?.meta?.defaultLoadedMileageKmpl) ||
        catMeta.defaultLoadedKmpl;
      const empty =
        Number(v.emptyMileageKmpl) ||
        Number(vtRef?.meta?.defaultEmptyMileageKmpl) ||
        catMeta.defaultEmptyKmpl;

      setLoadedMileageKmpl(Number(loaded.toFixed(2)));
      setEmptyMileageKmpl(Number(empty.toFixed(2)));
    },
    [vehicleById, context?.vehicleTypes]
  );

  const applyVehicleTypeSelection = useCallback(
    (vTypeName: string) => {
      setSelectedVehicleId('');
      setSelectedVehicleType(vTypeName);
      setAiMileageInfo(null);
      setAiMileageError(null);
      const vtRef = context?.vehicleTypes.find(
        (vt) => vt.name.trim().toLowerCase() === vTypeName.trim().toLowerCase()
      );
      const cat =
        (vtRef?.meta?.defaultTollCategory as VehicleTollCategory) ||
        inferTollCategoryFromVehicleType(vTypeName);
      setTollCategory(cat);
      const catMeta = getTollCategoryMeta(cat);
      const loaded = Number(vtRef?.meta?.defaultLoadedMileageKmpl) || catMeta.defaultLoadedKmpl;
      const empty = Number(vtRef?.meta?.defaultEmptyMileageKmpl) || catMeta.defaultEmptyKmpl;
      setLoadedMileageKmpl(Number(loaded.toFixed(2)));
      setEmptyMileageKmpl(Number(empty.toFixed(2)));
    },
    [context?.vehicleTypes]
  );

  // Auto-suggest driver salary & freight revenue from Freight Rate Master when corridor changes
  const suggestMasterFinancials = useCallback(
    (fromSt: string, toSt: string, weightMt: number, explicitFreight?: number | null) => {
      if (explicitFreight && explicitFreight > 0) {
        setFreightRevenue(explicitFreight);
      } else if (context?.freightRates?.length) {
        const matchedRate = context.freightRates.find(
          (r) =>
            r.fromStation.trim().toLowerCase() === fromSt.trim().toLowerCase() &&
            r.toStation.trim().toLowerCase() === toSt.trim().toLowerCase()
        );
        if (matchedRate) {
          const amt = Number(matchedRate.rateAmount) || 0;
          const computedRev =
            matchedRate.rateBasis === 'per_trip' ? amt : amt * (weightMt > 0 ? weightMt : 25);
          if (computedRev > 0) setFreightRevenue(Math.round(computedRev));
          const drvRate = Number(matchedRate.driverSalaryRate) || 0;
          if (drvRate > 0) setDriverSalary(Math.round(drvRate));
        }
      }
    },
    [context?.freightRates]
  );

  // Load LR actuals & smart resolved endpoints whenever an LR ID is active
  const loadLrActuals = useCallback(
    async (lrId: number) => {
      if (lastLoadedLrIdRef.current === lrId) return;
      lastLoadedLrIdRef.current = lrId;
      try {
        setLrActualsLoading(true);
        const data = await apiRequest<LrActualsComparisonResponse>(
          `/api/route-intel/lr-actuals/${lrId}`
        );
        setLrActuals(data);

        if (data.suggestedDriverSalary > 0) {
          setDriverSalary(Math.round(data.suggestedDriverSalary));
        }
        if (data.lr.totalFreight > 0) {
          setFreightRevenue(Math.round(data.lr.totalFreight));
        }
        if (data.lr.netWeight > 0) {
          setLoadWeightMt(Number(data.lr.netWeight));
        }
        if (data.lr.vehicleId) {
          applyVehicleSelection(String(data.lr.vehicleId));
        }

        // Upgrade active route endpoints if server resolved exact lat/lng or terminal/consignee
        const ep = data.resolvedEndpoints;
        const nextOrigin: RouteInputEndpoint =
          ep.originLat !== null && ep.originLng !== null
            ? { kind: 'place', label: ep.originLabel, location: { lat: ep.originLat, lng: ep.originLng } }
            : { kind: 'text', label: ep.originLabel, query: toIndiaQuery(ep.originQuery) };
        const nextDest: RouteInputEndpoint =
          ep.destinationLat !== null && ep.destinationLng !== null
            ? {
                kind: 'place',
                label: ep.destinationLabel,
                location: { lat: ep.destinationLat, lng: ep.destinationLng },
              }
            : { kind: 'text', label: ep.destinationLabel, query: toIndiaQuery(ep.destinationQuery) };
        const nextReturn: RouteInputEndpoint =
          ep.returnLat !== null && ep.returnLng !== null
            ? { kind: 'place', label: ep.returnLabel, location: { lat: ep.returnLat, lng: ep.returnLng } }
            : { kind: 'text', label: ep.returnLabel, query: toIndiaQuery(ep.returnQuery) };

        setActiveRoute((prev) =>
          prev && prev.lrId === lrId
            ? {
                ...prev,
                origin: nextOrigin,
                destination: nextDest,
                customReturn: nextReturn,
                fromStation: data.lr.loadingStation || prev.fromStation,
                toStation: data.lr.destinationStation || prev.toStation,
                returnStation: ep.returnLabel,
                terminalName: data.lr.terminalJetty,
                consigneeName: data.lr.consigneeName || prev.consigneeName,
              }
            : prev
        );

        // Smoothly upgrade route stops with exact server-resolved coordinates if user hasn't edited stops
        if (!userEditedStopsRef.current) {
          const upgradedStops = createStopsFromCorridor(
            nextOrigin,
            nextDest,
            nextReturn,
            ep.returnLabel.toLowerCase() !== ep.originLabel.toLowerCase()
              ? 'custom_return'
              : 'round_trip'
          );
          setDraftStops(upgradedStops);
          setCommittedStops(upgradedStops);
        }
      } catch {
        setLrActuals(null);
      } finally {
        setLrActualsLoading(false);
      }
    },
    [applyVehicleSelection, createStopsFromCorridor]
  );

  // Preload corridor when navigated from LR List, LR Details, or Route Benchmarks
  useEffect(() => {
    if (!initialTarget?.fromStation || !initialTarget?.toStation) return;
    const {
      fromStation: fromSt,
      toStation: toSt,
      terminalName: cleanTerm,
      returnStation: retSt,
    } = resolveLrLocations(
      initialTarget.fromStation,
      initialTarget.toStation,
      initialTarget.terminalJetty,
      initialTarget.returnStation
    );

    setFuelPins([]);
    setOpenFuelId(null);
    setRouteError(null);
    setRouteIntel(null);
    setIntelError(null);
    setSaveCacheMsg(null);
    setManualLoadedKm('');
    setManualReturnKm('');
    lastLoadedLrIdRef.current = null;
    userEditedStopsRef.current = false;
    setLrActuals(null);

    const originEp = resolveSmartOrigin(fromSt, cleanTerm);
    const destEp = resolveSmartDestination(
      toSt,
      initialTarget.consigneeId,
      initialTarget.consigneeName
    );
    const retEp = resolveSmartOrigin(retSt, null);

    const nextMode: TripRouteMode =
      retSt.toLowerCase() !== fromSt.toLowerCase() ? 'custom_return' : 'round_trip';
    setTripMode(nextMode);
    setActiveRoute({
      origin: originEp,
      destination: destEp,
      customReturn: retEp,
      fromStation: fromSt,
      toStation: toSt,
      returnStation: retSt,
      terminalName: cleanTerm || null,
      consigneeName:
        initialTarget.consigneeName && !isNumericLegacyPlaceholder(initialTarget.consigneeName)
          ? initialTarget.consigneeName
          : null,
      lrId: initialTarget.lrId || null,
      lrNumber: initialTarget.lrNumber,
      vehicleId: initialTarget.vehicleId || null,
      vehicleReg: initialTarget.vehicleReg,
      driverId: initialTarget.driverId || null,
      customerId: initialTarget.customerId || null,
      productName: initialTarget.productName,
      netWeight: initialTarget.netWeight,
    });

    const initialStops = createStopsFromCorridor(originEp, destEp, retEp, nextMode);
    setDraftStops(initialStops);
    setCommittedStops(initialStops);

    setCustomTerminalName(cleanTerm || '');
    setCustomFromText(fromSt);
    setCustomToText(toSt);
    setCustomReturnText(retSt);

    const wt = Number(initialTarget.netWeight) || 25;
    setLoadWeightMt(wt);
    const rev = Number(initialTarget.totalFreight) || 0;
    suggestMasterFinancials(fromSt, toSt, wt, rev);

    if (initialTarget.vehicleId) {
      applyVehicleSelection(String(initialTarget.vehicleId));
    }
    if (initialTarget.lrId) {
      void loadLrActuals(initialTarget.lrId);
    }

    onClearTarget?.();
  }, [
    initialTarget,
    onClearTarget,
    resolveLrLocations,
    resolveSmartOrigin,
    resolveSmartDestination,
    createStopsFromCorridor,
    applyVehicleSelection,
    suggestMasterFinancials,
    loadLrActuals,
  ]);

  // Select top LR or benchmark once loaded if user arrived directly via sidebar
  useEffect(() => {
    if (activeRoute || initialTarget || loadingData) return;
    const firstLr = lrs.find((r) => r.loadingStation?.trim() && r.destinationStation?.trim());
    if (firstLr) {
      handleSelectLr(firstLr);
      return;
    }
    const firstBm = benchmarks.find((b) => b.fromStation?.trim() && b.toStation?.trim());
    if (firstBm) {
      handleSelectBenchmark(firstBm);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoute, initialTarget, loadingData, lrs, benchmarks]);

  // Auto-load verified cached toll & highway intel whenever corridor/stops/tripMode/tollCategory matches DB cache
  useEffect(() => {
    if (!activeRoute || !context?.cachedRoutes?.length) return;
    const effReturn =
      tripMode === 'one_way' ? '' : activeRoute.returnStation || activeRoute.fromStation;
    const stopNames = committedStops.map((s) => s.text.trim()).filter(Boolean);
    const key = normalizeRouteKey({
      origin: activeRoute.origin.label,
      destination: activeRoute.destination.label,
      returnTo: effReturn,
      tripMode,
      tollCategory,
      stops: stopNames.length > 3 ? stopNames : undefined,
    });
    const matched = context.cachedRoutes.find((c) => c.routeKey === key);
    if (matched) {
      const cachedToll = Number(matched.totalTollAmount || 0);
      if (cachedToll > 0) setTollCost(cachedToll);
      if (matched.tollPlazas?.length > 0) {
        setRouteIntel((prev) =>
          prev && !prev.cached
            ? prev
            : {
                tollPlazas: matched.tollPlazas,
                totalOneWayToll: matched.tollPlazas.reduce((s, p) => s + (p.oneWayFee || 0), 0),
                totalRoundTripToll: cachedToll,
                tollNotes: matched.isVerified
                  ? 'Loaded from your company verified route cache.'
                  : 'Loaded from cached route intelligence.',
                highways: matched.highways || [],
                trafficSummary: 'Click Refresh Live Intel for current traffic status.',
                weatherSummary: 'Click Refresh Live Intel for current weather.',
                heavyVehicleAdvisories: [],
                dieselPrices: [],
                bestRefuelTip: '',
                sources: [],
                cached: true,
                isVerified: matched.isVerified,
                sourceMode: 'verified_cache',
              }
        );
      }
    }
  }, [activeRoute, committedStops, tripMode, tollCategory, context?.cachedRoutes]);

  const filteredLrs = useMemo(() => {
    const q = listFilter.trim().toLowerCase();
    const valid = lrs.filter((r) => r.loadingStation?.trim() && r.destinationStation?.trim());
    if (!q) return valid.slice(0, 35);
    return valid
      .filter((r) => {
        const reg = vehicleById[r.vehicleId]?.registrationNumber || '';
        const resolved = resolveLrLocations(r.loadingStation, r.destinationStation, r.terminalJetty);
        return `${r.lrNumber} ${r.loadingStation} ${r.destinationStation} ${resolved.fromStation} ${resolved.toStation} ${resolved.terminalName} ${r.productName} ${reg}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 35);
  }, [lrs, listFilter, vehicleById, resolveLrLocations]);

  const filteredBenchmarks = useMemo(() => {
    const q = listFilter.trim().toLowerCase();
    if (!q) return benchmarks;
    return benchmarks.filter((b) =>
      `${b.fromStation} ${b.toStation} ${b.vehicleType || ''}`.toLowerCase().includes(q)
    );
  }, [benchmarks, listFilter]);

  const handleSelectLr = (row: MiniLrRow) => {
    const {
      fromStation: fromSt,
      toStation: toSt,
      terminalName: cleanTerm,
      returnStation: retSt,
    } = resolveLrLocations(
      row.loadingStation,
      row.destinationStation,
      row.terminalJetty,
      row.returnStation
    );

    const matchedBm = benchmarks.find(
      (b) =>
        b.fromStation.trim().toLowerCase() === fromSt.toLowerCase() &&
        b.toStation.trim().toLowerCase() === toSt.toLowerCase()
    );
    const consignee = row.consigneeId ? consigneeById[row.consigneeId] : null;
    const validConsigneeName =
      consignee?.name && !isNumericLegacyPlaceholder(consignee.name) ? consignee.name : null;

    const originEp = resolveSmartOrigin(fromSt, cleanTerm || null);
    const destEp = resolveSmartDestination(toSt, row.consigneeId, validConsigneeName);
    const retEp = resolveSmartOrigin(retSt, null);

    setFuelPins([]);
    setOpenFuelId(null);
    setRouteError(null);
    setRouteIntel(null);
    setIntelError(null);
    setSaveCacheMsg(null);
    setManualLoadedKm('');
    setManualReturnKm('');
    lastLoadedLrIdRef.current = null;
    userEditedStopsRef.current = false;
    setLrActuals(null);

    const nextMode: TripRouteMode =
      retSt.toLowerCase() !== fromSt.toLowerCase() ? 'custom_return' : 'round_trip';
    setTripMode(nextMode);
    setActiveRoute({
      origin: originEp,
      destination: destEp,
      customReturn: retEp,
      fromStation: fromSt,
      toStation: toSt,
      returnStation: retSt,
      terminalName: cleanTerm || null,
      consigneeName: validConsigneeName,
      lrId: row.id,
      lrNumber: row.lrNumber,
      vehicleId: row.vehicleId,
      vehicleReg: vehicleById[row.vehicleId]?.registrationNumber || `#${row.vehicleId}`,
      driverId: row.driverId || null,
      customerId: row.customerId || null,
      productName: row.productName,
      netWeight: row.netWeight,
      idealFuelQty: matchedBm?.idealFuelQty || null,
      idealFastagAmount: matchedBm?.idealFastagAmount || null,
      benchmarkKm: matchedBm?.distanceKm || null,
    });

    // Auto-fill route stops & custom planner fields from selected LR immediately
    const lrStops = createStopsFromCorridor(originEp, destEp, retEp, nextMode);
    setDraftStops(lrStops);
    setCommittedStops(lrStops);
    setCustomTerminalName(cleanTerm || '');
    setCustomFromText(fromSt);
    setCustomToText(toSt);
    setCustomReturnText(retSt);

    if (matchedBm?.idealFastagAmount && Number(matchedBm.idealFastagAmount) > 0) {
      setTollCost(Number(matchedBm.idealFastagAmount));
    } else {
      setTollCost(0);
    }

    const wt = Number(row.netWeight) || 25;
    setLoadWeightMt(wt);
    suggestMasterFinancials(fromSt, toSt, wt, Number(row.totalFreight) || 0);
    if (row.vehicleId) {
      applyVehicleSelection(String(row.vehicleId));
    }
    void loadLrActuals(row.id);
  };

  const handleSelectBenchmark = (bm: RouteBenchmarkRow) => {
    const fromSt = resolveMasterLocationName(bm.fromStation, allLocationMasters, [
      'station',
    ]).displayName;
    const toSt = resolveMasterLocationName(bm.toStation, allLocationMasters, [
      'station',
    ]).displayName;
    const originEp = resolveSmartOrigin(fromSt, null);
    const destEp = resolveSmartDestination(toSt, null, null);

    setFuelPins([]);
    setOpenFuelId(null);
    setRouteError(null);
    setRouteIntel(null);
    setIntelError(null);
    setSaveCacheMsg(null);
    setManualLoadedKm('');
    setManualReturnKm('');
    lastLoadedLrIdRef.current = null;
    userEditedStopsRef.current = false;
    setLrActuals(null);

    setTripMode('round_trip');
    setActiveRoute({
      origin: originEp,
      destination: destEp,
      customReturn: originEp,
      fromStation: fromSt,
      toStation: toSt,
      returnStation: fromSt,
      idealFuelQty: bm.idealFuelQty,
      idealFastagAmount: bm.idealFastagAmount,
      benchmarkKm: bm.distanceKm,
    });
    const bmStops = createStopsFromCorridor(originEp, destEp, originEp, 'round_trip');
    setDraftStops(bmStops);
    setCommittedStops(bmStops);
    setCustomFromText(fromSt);
    setCustomToText(toSt);
    setCustomReturnText(fromSt);

    if (bm.idealFastagAmount && Number(bm.idealFastagAmount) > 0) {
      setTollCost(Number(bm.idealFastagAmount));
    } else {
      setTollCost(0);
    }
    if (bm.vehicleType) {
      applyVehicleTypeSelection(bm.vehicleType);
    }
    suggestMasterFinancials(fromSt, toSt, loadWeightMt, 0);
  };

  const handlePlanCustomRoute = (e: React.FormEvent) => {
    e.preventDefault();
    const fromStr = customFromText.trim();
    const toStr = customToText.trim();
    if (!fromStr || !toStr) return;

    const termStr = customTerminalName.trim();
    const consId = Number(customConsigneeId) || null;
    const consParty = consId ? consigneeById[consId] : null;
    const retStr =
      tripMode === 'custom_return' && customReturnText.trim()
        ? customReturnText.trim()
        : fromStr;

    const originEp: RouteInputEndpoint =
      customFromPlace?.location && customFromPlace.label === fromStr && !termStr
        ? { kind: 'place', label: customFromPlace.label, location: customFromPlace.location }
        : resolveSmartOrigin(fromStr, termStr || null);

    const destEp: RouteInputEndpoint =
      customToPlace?.location && customToPlace.label === toStr && !consId
        ? { kind: 'place', label: customToPlace.label, location: customToPlace.location }
        : resolveSmartDestination(toStr, consId, consParty?.name);

    const retEp: RouteInputEndpoint =
      tripMode === 'custom_return' &&
      customReturnPlace?.location &&
      customReturnPlace.label === retStr
        ? { kind: 'place', label: customReturnPlace.label, location: customReturnPlace.location }
        : resolveSmartOrigin(retStr, null);

    setFuelPins([]);
    setOpenFuelId(null);
    setRouteError(null);
    setRouteIntel(null);
    setIntelError(null);
    setSaveCacheMsg(null);
    setManualLoadedKm('');
    setManualReturnKm('');
    lastLoadedLrIdRef.current = null;
    userEditedStopsRef.current = true;
    setLrActuals(null);

    setActiveRoute({
      origin: originEp,
      destination: destEp,
      customReturn: retEp,
      fromStation: fromStr,
      toStation: toStr,
      returnStation: retStr,
      terminalName: termStr || null,
      consigneeName: consParty?.name || null,
    });
    const customStops = createStopsFromCorridor(originEp, destEp, retEp, tripMode);
    setDraftStops(customStops);
    setCommittedStops(customStops);
    suggestMasterFinancials(fromStr, toStr, loadWeightMt, 0);
  };

  // Multi-Stop Builder Handlers (unlimited stops, insert anywhere, reorder, remove, return-to-origin)
  const handleStopTextChange = (stopId: string, nextText: string) => {
    userEditedStopsRef.current = true;
    setDraftStops((prev) =>
      prev.map((s) =>
        s.id === stopId ? { ...s, text: nextText, location: null, endpointOverride: null } : s
      )
    );
  };

  const handleStopPlaceSelect = (stopId: string, selected: SelectedPlaceValue) => {
    userEditedStopsRef.current = true;
    const next = draftStops.map((s) =>
      s.id === stopId
        ? {
            ...s,
            text: selected.label,
            location: selected.location || null,
            endpointOverride: selected.location
              ? ({ kind: 'place', label: selected.label, location: selected.location } as const)
              : null,
          }
        : s
    );
    commitRouteStops(next, true);
  };

  const handleAddStopAt = (afterIndex?: number) => {
    userEditedStopsRef.current = true;
    const newStop: PlannerStop = {
      id: makeStopId(),
      text: '',
      location: null,
      endpointOverride: null,
      legStyle: 'loaded',
    };
    setDraftStops((prev) => {
      if (prev.length === 0) {
        return [
          { id: makeStopId(), text: '', location: null, endpointOverride: null, legStyle: 'loaded' },
          newStop,
        ];
      }
      if (afterIndex === undefined || afterIndex >= prev.length - 1) {
        return [...prev, newStop];
      }
      const copy = [...prev];
      copy.splice(afterIndex + 1, 0, newStop);
      return copy;
    });
  };

  const handleAddReturnToOriginStop = () => {
    if (draftStops.length === 0 || !draftStops[0].text.trim()) return;
    userEditedStopsRef.current = true;
    const originStop = draftStops[0];
    const retStop: PlannerStop = {
      id: makeStopId(),
      text: originStop.text,
      location: originStop.location || null,
      endpointOverride: originStop.endpointOverride || null,
      legStyle: tripMode === 'backload_return' ? 'backload_return' : 'empty_return',
    };
    const next = [...draftStops, retStop];
    if (tripMode === 'one_way') setTripMode('round_trip');
    commitRouteStops(next, true);
  };

  const handleMoveStop = (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= draftStops.length) return;
    userEditedStopsRef.current = true;
    const copy = [...draftStops];
    const [moved] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, moved);
    // Ensure stop 0 is always loaded origin
    if (copy[0]) copy[0] = { ...copy[0], legStyle: 'loaded' };
    commitRouteStops(copy, true);
  };

  const handleRemoveStop = (idx: number) => {
    if (draftStops.length <= 2) return;
    userEditedStopsRef.current = true;
    const copy = draftStops.filter((_, i) => i !== idx);
    if (copy[0]) copy[0] = { ...copy[0], legStyle: 'loaded' };
    commitRouteStops(copy, true);
  };

  const handleToggleStopLegStyle = (idx: number) => {
    if (idx === 0) return;
    userEditedStopsRef.current = true;
    const copy = draftStops.map((s, i) => {
      if (i !== idx) return s;
      const nextStyle: RouteLegStyle = s.legStyle === 'empty_return' ? 'loaded' : 'empty_return';
      return { ...s, legStyle: nextStyle };
    });
    commitRouteStops(copy, true);
  };

  const handleTripModeChange = (nextMode: TripRouteMode) => {
    setTripMode(nextMode);
    if (draftStops.length < 2) return;
    userEditedStopsRef.current = true;

    const first = draftStops[0];
    const last = draftStops[draftStops.length - 1];
    const lastMatchesOrigin =
      draftStops.length >= 3 &&
      last.text.trim().toLowerCase() === first.text.trim().toLowerCase();

    if (nextMode === 'one_way') {
      if (draftStops.length >= 3 && (last.legStyle !== 'loaded' || lastMatchesOrigin)) {
        commitRouteStops(draftStops.slice(0, -1), true);
      } else {
        commitRouteStops(
          draftStops.map((s) => ({ ...s, legStyle: 'loaded' as const })),
          true
        );
      }
      return;
    }

    if (nextMode === 'round_trip' || nextMode === 'backload_return') {
      const style: RouteLegStyle =
        nextMode === 'backload_return' ? 'backload_return' : 'empty_return';
      if (draftStops.length >= 3 && (last.legStyle !== 'loaded' || lastMatchesOrigin)) {
        const next = draftStops.map((s, i) =>
          i === draftStops.length - 1
            ? {
                ...s,
                text: first.text,
                location: first.location || null,
                endpointOverride: first.endpointOverride || null,
                legStyle: style,
              }
            : s
        );
        commitRouteStops(next, true);
      } else {
        const retStop: PlannerStop = {
          id: makeStopId(),
          text: first.text,
          location: first.location || null,
          endpointOverride: first.endpointOverride || null,
          legStyle: style,
        };
        commitRouteStops([...draftStops, retStop], true);
      }
      return;
    }

    // custom_return
    if (draftStops.length === 2 || last.legStyle === 'loaded') {
      setDraftStops([
        ...draftStops,
        {
          id: makeStopId(),
          text: '',
          location: null,
          endpointOverride: null,
          legStyle: 'empty_return',
        },
      ]);
    } else {
      commitRouteStops(
        draftStops.map((s, i) =>
          i === draftStops.length - 1 ? { ...s, legStyle: 'empty_return' as const } : s
        ),
        true
      );
    }
  };

  // Detect whether draftStops has unplotted text edits compared to committedStops
  const hasUnplottedStopChanges = useMemo(() => {
    const validDraft = draftStops.filter((s) => s.text.trim().length > 0);
    if (validDraft.length < 2) return false;
    if (validDraft.length !== committedStops.length) return true;
    return validDraft.some(
      (s, i) =>
        s.text.trim().toLowerCase() !== (committedStops[i]?.text.trim().toLowerCase() || '') ||
        s.legStyle !== committedStops[i]?.legStyle
    );
  }, [draftStops, committedStops]);

  // Build RouteStopOverlayItem[] for Google Maps overlay
  const overlayStops: RouteStopOverlayItem[] = useMemo(() => {
    return committedStops
      .filter((s) => s.text.trim().length > 0)
      .map((s, idx) => {
        const ep: RouteInputEndpoint =
          s.endpointOverride ||
          (s.location
            ? { kind: 'place', label: s.text.trim(), location: s.location }
            : idx === 0
            ? resolveSmartOrigin(s.text.trim(), null)
            : resolveSmartDestination(s.text.trim(), null, null));
        return {
          id: s.id,
          label: ep.label || s.text.trim(),
          endpoint: ep,
          legStyle: idx === 0 ? 'loaded' : s.legStyle,
          isEmptyReturn: idx > 0 && s.legStyle === 'empty_return',
        };
      });
  }, [committedStops, resolveSmartOrigin, resolveSmartDestination]);

  const isMultiStopRoute = overlayStops.length > 3;
  const hasReturnOrEmptyLegs = useMemo(
    () => overlayStops.some((s, i) => i > 0 && s.legStyle !== 'loaded'),
    [overlayStops]
  );

  // Effective KM calculations (supports live multi-stop Google Routes + manual fallback override)
  const effectiveLoadedKm = useMemo(() => {
    const m = Number(manualLoadedKm);
    if (manualLoadedKm.trim() !== '' && Number.isFinite(m) && m >= 0) return m;
    return routeSummary?.loadedDistanceKm ?? 0;
  }, [manualLoadedKm, routeSummary?.loadedDistanceKm]);

  const effectiveReturnKm = useMemo(() => {
    if (!hasReturnOrEmptyLegs && tripMode === 'one_way') return 0;
    const m = Number(manualReturnKm);
    if (manualReturnKm.trim() !== '' && Number.isFinite(m) && m >= 0) return m;
    return routeSummary?.returnDistanceKm ?? 0;
  }, [hasReturnOrEmptyLegs, tripMode, manualReturnKm, routeSummary?.returnDistanceKm]);

  const effectiveTotalKm = effectiveLoadedKm + effectiveReturnKm;

  // Diesel Calculations (accurately supports mixed loaded, empty, and backload legs)
  const effectiveReturnKmpl =
    tripMode === 'backload_return' ? loadedMileageKmpl : emptyMileageKmpl;
  const loadedDieselLitres = loadedMileageKmpl > 0 ? effectiveLoadedKm / loadedMileageKmpl : 0;
  const returnDieselLitres = useMemo(() => {
    if (effectiveReturnKm <= 0) return 0;
    if (manualReturnKm.trim() !== '') {
      return effectiveReturnKmpl > 0 ? effectiveReturnKm / effectiveReturnKmpl : 0;
    }
    const emptyKm = routeSummary?.emptyDistanceKm ?? effectiveReturnKm;
    const backloadKm = routeSummary?.backloadDistanceKm ?? 0;
    const emptyL = emptyMileageKmpl > 0 ? emptyKm / emptyMileageKmpl : 0;
    const backloadL = loadedMileageKmpl > 0 ? backloadKm / loadedMileageKmpl : 0;
    return emptyL + backloadL;
  }, [
    effectiveReturnKm,
    manualReturnKm,
    effectiveReturnKmpl,
    routeSummary?.emptyDistanceKm,
    routeSummary?.backloadDistanceKm,
    emptyMileageKmpl,
    loadedMileageKmpl,
  ]);
  const totalDieselLitres = loadedDieselLitres + returnDieselLitres;
  const totalDieselCost = totalDieselLitres * dieselRate;

  const activeVehicle = selectedVehicleId ? vehicleById[Number(selectedVehicleId)] : null;
  const activeTollCatMeta = getTollCategoryMeta(tollCategory);

  // AI Mileage Auto-Fetch / Estimate
  const handleAiEstimateMileage = async () => {
    try {
      setAiMileageLoading(true);
      setAiMileageError(null);
      const res = await apiRequest<AiMileageEstimateResponse>('/api/route-intel/ai-mileage', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: activeVehicle?.id || null,
          vehicleType: activeVehicle?.vehicleType || selectedVehicleType || '14-Tyre Heavy Tanker',
          capacityMt: Number(activeVehicle?.capacityMt || loadWeightMt || 25),
          tollCategory,
          origin: overlayStops[0]?.label || activeRoute?.origin.label || customFromText || 'Kandla',
          destination:
            overlayStops[1]?.label || activeRoute?.destination.label || customToText || 'Ahmedabad',
        }),
      });
      setAiMileageInfo(res);
      setLoadedMileageKmpl(res.loadedMileageKmpl);
      setEmptyMileageKmpl(res.emptyMileageKmpl);
      if (res.recommendedTollCategory) {
        setTollCategory(res.recommendedTollCategory);
      }
    } catch (err: any) {
      setAiMileageError(
        err?.message || 'AI mileage estimator unavailable. You can adjust KM/L manually.'
      );
    } finally {
      setAiMileageLoading(false);
    }
  };

  // Live Toll Plazas, Highways, Traffic, Weather & Diesel Prices (Standard & Multi-Stop)
  const handleFetchTollsAndIntel = async (forceRefresh = false) => {
    if (!activeRoute && overlayStops.length < 2) return;
    try {
      setIntelLoading(true);
      setIntelError(null);

      const stopsPayload = overlayStops.map((stop, idx) => ({
        label: stop.label,
        legKm: idx > 0 ? routeSummary?.legs?.[idx - 1]?.distanceKm || 0 : 0,
        isEmptyReturn: idx > 0 && stop.legStyle === 'empty_return',
      }));

      const originLabel = overlayStops[0]?.label || activeRoute?.origin.label || '';
      const destLabel = overlayStops[1]?.label || activeRoute?.destination.label || '';
      const retLabel =
        overlayStops.length >= 3
          ? overlayStops[overlayStops.length - 1].label
          : tripMode === 'one_way'
          ? ''
          : activeRoute?.returnStation || activeRoute?.fromStation || '';

      const res = await apiRequest<RouteTollAndIntelResponse>(
        '/api/route-intel/ai-tolls-and-intel',
        {
          method: 'POST',
          body: JSON.stringify({
            origin: originLabel,
            destination: destLabel,
            returnTo: retLabel,
            stops: stopsPayload.length >= 2 ? stopsPayload : undefined,
            tripMode,
            tollCategory,
            vehicleType: activeVehicle?.vehicleType || selectedVehicleType,
            loadedKm: effectiveLoadedKm,
            returnKm: effectiveReturnKm,
            companyDieselRate: context?.latestDieselRate || dieselRate,
            forceRefresh,
          }),
        }
      );
      setRouteIntel(res);
      if (res.serviceUnavailable) {
        setIntelError(
          res.notice ||
            'Automatic toll lookup is temporarily unavailable. You can enter or adjust toll charges manually below.'
        );
      } else {
        const estToll =
          isMultiStopRoute || tripMode !== 'one_way'
            ? res.totalRoundTripToll
            : res.totalOneWayToll;
        if (estToll > 0) {
          setTollCost(Math.round(estToll));
        }
      }
    } catch {
      setIntelError(
        'Automatic toll lookup is currently unavailable for this route. You can enter or adjust your FASTag toll manually below and save it as verified.'
      );
    } finally {
      setIntelLoading(false);
    }
  };

  // Save Verified Route Distance, Tolls & Optional Benchmark Sync
  const handleSaveVerifiedRoute = async () => {
    if (!activeRoute && overlayStops.length < 2) return;
    try {
      setSavingCache(true);
      setSaveCacheMsg(null);
      const onwardMins = routeSummary?.loadedDurationMillis
        ? Math.round(routeSummary.loadedDurationMillis / 60000)
        : null;
      const retMins = routeSummary?.returnDurationMillis
        ? Math.round(routeSummary.returnDurationMillis / 60000)
        : null;

      const stopLabels = overlayStops.map((s) => s.label);
      const originLabel = stopLabels[0] || activeRoute?.origin.label || '';
      const destLabel = stopLabels[1] || activeRoute?.destination.label || '';
      const returnLabel =
        stopLabels.length >= 3
          ? stopLabels[stopLabels.length - 1]
          : tripMode === 'one_way'
          ? null
          : activeRoute?.returnStation || activeRoute?.fromStation || null;

      await apiRequest('/api/route-intel/cache', {
        method: 'POST',
        body: JSON.stringify({
          originLabel,
          destinationLabel: destLabel,
          returnLabel,
          stops: stopLabels.length > 3 ? stopLabels : undefined,
          tripMode,
          tollCategory,
          loadedKm: effectiveLoadedKm,
          returnKm: effectiveReturnKm,
          onwardMinutes: onwardMins,
          returnMinutes: retMins,
          totalTollAmount: tollCost,
          tollPlazas: routeIntel?.tollPlazas || [],
          highways: routeIntel?.highways || [],
          intelPayload: routeIntel || null,
          lrId: activeRoute?.lrId || null,
          syncToBenchmark: isMultiStopRoute ? false : syncToBenchmark,
          vehicleType: activeVehicle?.vehicleType || selectedVehicleType,
          idealFuelQty: Number(totalDieselLitres.toFixed(1)),
          fromStationName: activeRoute?.fromStation || originLabel,
          toStationName: activeRoute?.toStation || destLabel,
        }),
      });
      setSaveCacheMsg(
        !isMultiStopRoute && syncToBenchmark
          ? 'Verified distance, tolls & Route Benchmark saved.'
          : 'Verified multi-stop distance & toll cache saved for future trips.'
      );
      void loadWorkspaceData();
    } catch (err: any) {
      setSaveCacheMsg(err?.message || 'Could not save verified route.');
    } finally {
      setSavingCache(false);
    }
  };

  const handleApplyToBenchmarkNav = () => {
    if (!activeRoute || effectiveTotalKm <= 0) return;
    prefillRouteBenchmark({
      fromStation: activeRoute.fromStation,
      toStation: activeRoute.toStation,
      distanceKm: Math.round(effectiveTotalKm),
    });
    onNavigate?.('other_masters');
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Route, Fuel, Toll &amp; Trip Budget Planner
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Plan round-trip corridors (Terminal → Consignee → Return Station), estimate loaded &amp; empty diesel, NHAI FASTag tolls, profit margins, and audit LR fuel variance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeRoute && effectiveTotalKm > 0 && hasPermission('masters.write') && onNavigate && (
            <button
              type="button"
              onClick={handleApplyToBenchmarkNav}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <RouteIcon className="w-3.5 h-3.5" />
              <span>Open Benchmark Master</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Split Layout: Left Selector + Right Map & Live Calculators */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANEL: LRs, Benchmarks, Custom Round-Trip Planner */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Source Tabs */}
            <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-1 gap-1">
              {(
                [
                  { id: 'lrs', label: 'Recent LRs' },
                  { id: 'benchmarks', label: 'Benchmarks' },
                  { id: 'custom', label: 'Custom Plan' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSourceMode(item.id)}
                  className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    sourceMode === item.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {sourceMode === 'custom' ? (
              <form onSubmit={handlePlanCustomRoute} className="p-4 space-y-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Combine exact Terminal/Jetty + Loading Station → Consignee Plant/Destination → Return Station for accurate round-trip budgeting.
                </div>

                {/* Optional Terminal / Jetty from Master */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Loading Terminal / Jetty (Optional)
                  </label>
                  <input
                    type="text"
                    list="vl-terminals-list"
                    value={customTerminalName}
                    onChange={(e) => setCustomTerminalName(e.target.value)}
                    placeholder="e.g. Aegis Vopak Terminal"
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <datalist id="vl-terminals-list">
                    {(context?.terminals || []).map((t) => (
                      <option key={t.id} value={t.name} />
                    ))}
                  </datalist>
                </div>

                <PlaceAutocompleteInput
                  label="From Station / Origin *"
                  value={customFromText}
                  erpOptions={erpStationOptions}
                  onValueChange={(v) => {
                    setCustomFromText(v);
                    if (customFromPlace?.label !== v) setCustomFromPlace(null);
                  }}
                  onPlaceSelect={(place) => setCustomFromPlace(place)}
                  placeholder="e.g. Kandla, Gujarat"
                />

                {/* Optional Consignee Plant from Master */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Consignee Plant / Address (Optional)
                  </label>
                  <select
                    value={customConsigneeId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomConsigneeId(val);
                      const found = val ? consigneeById[Number(val)] : null;
                      if (found?.city && !customToText.trim()) {
                        setCustomToText(found.city);
                      }
                    }}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="">-- Use Destination Station Directly --</option>
                    {(context?.consignees || [])
                      .filter((c) => !isNumericLegacyPlaceholder(c.name))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.city ? ` (${c.city})` : ''}
                        </option>
                      ))}
                  </select>
                </div>

                <PlaceAutocompleteInput
                  label="To Station / Destination *"
                  value={customToText}
                  erpOptions={erpStationOptions}
                  onValueChange={(v) => {
                    setCustomToText(v);
                    if (customToPlace?.label !== v) setCustomToPlace(null);
                  }}
                  onPlaceSelect={(place) => setCustomToPlace(place)}
                  placeholder="e.g. Ahmedabad, Gujarat"
                />

                {/* Return Leg Mode Selector inside Custom Planner */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Return / Back-to-Station Mode
                  </label>
                  <select
                    value={tripMode}
                    onChange={(e) => setTripMode(e.target.value as TripRouteMode)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="round_trip">Round-Trip — Empty Return Back to Origin</option>
                    <option value="custom_return">Round-Trip — Different Return Station</option>
                    <option value="backload_return">Round-Trip — Backload Return (Loaded Mileage)</option>
                    <option value="one_way">One-Way Only (No Return Leg)</option>
                  </select>
                </div>

                {tripMode === 'custom_return' && (
                  <PlaceAutocompleteInput
                    label="Custom Return Station"
                    value={customReturnText}
                    erpOptions={erpStationOptions}
                    onValueChange={(v) => {
                      setCustomReturnText(v);
                      if (customReturnPlace?.label !== v) setCustomReturnPlace(null);
                    }}
                    onPlaceSelect={(place) => setCustomReturnPlace(place)}
                    placeholder="e.g. Mundra Port, Gujarat"
                  />
                )}

                <button
                  type="submit"
                  disabled={!customFromText.trim() || !customToText.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-45 cursor-pointer whitespace-nowrap transition-colors"
                  style={{ backgroundColor: 'var(--vl-accent)' }}
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>Calculate Round-Trip Route</span>
                </button>
              </form>
            ) : (
              <div>
                <div className="p-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={listFilter}
                      onChange={(e) => setListFilter(e.target.value)}
                      placeholder={
                        sourceMode === 'lrs'
                          ? 'Filter LR number, terminal, station, vehicle...'
                          : 'Filter route corridor...'
                      }
                      className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                </div>

                <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                  {loadingData ? (
                    <div className="p-6 text-center text-xs text-slate-400 dark:text-slate-500">
                      Loading company corridors...
                    </div>
                  ) : sourceMode === 'lrs' ? (
                    filteredLrs.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        No LRs with origin and destination stations found. Try Custom Plan.
                      </div>
                    ) : (
                      filteredLrs.map((row) => {
                        const reg = vehicleById[row.vehicleId]?.registrationNumber || `#${row.vehicleId}`;
                        const isSelected = activeRoute?.lrId === row.id;
                        const cachedRt = Number(row.totalRoundTripKm || 0);
                        const resolvedLoc = resolveLrLocations(
                          row.loadingStation,
                          row.destinationStation,
                          row.terminalJetty
                        );
                        return (
                          <button
                            key={row.id}
                            type="button"
                            onClick={() => handleSelectLr(row)}
                            className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-blue-50/90 dark:bg-blue-950/40'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                                LR {row.lrNumber}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                {cachedRt > 0 && (
                                  <span className="font-mono text-[11px] font-semibold text-teal-700 dark:text-teal-400 tabular-nums">
                                    {Math.round(cachedRt).toLocaleString('en-IN')} km
                                  </span>
                                )}
                                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  {row.lrDate}
                                </span>
                              </div>
                            </div>
                            <div className="mt-1 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5 truncate">
                              <span className="truncate">
                                {resolvedLoc.terminalName &&
                                !resolvedLoc.terminalName
                                  .toLowerCase()
                                  .includes(resolvedLoc.fromStation.toLowerCase())
                                  ? `${resolvedLoc.terminalName}, `
                                  : ''}
                                {resolvedLoc.fromStation}
                              </span>
                              <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{resolvedLoc.toStation}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {reg} · {row.productName} · {Number(row.netWeight || 0).toFixed(2)} MT
                            </div>
                          </button>
                        );
                      })
                    )
                  ) : filteredBenchmarks.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      No Route Benchmarks configured yet.
                    </div>
                  ) : (
                    filteredBenchmarks.map((bm) => {
                      const isSelected =
                        !activeRoute?.lrId &&
                        activeRoute?.fromStation === bm.fromStation.trim() &&
                        activeRoute?.toStation === bm.toStation.trim();
                      return (
                        <button
                          key={bm.id}
                          type="button"
                          onClick={() => handleSelectBenchmark(bm)}
                          className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50/90 dark:bg-blue-950/40'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 truncate">
                              <span className="truncate">{bm.fromStation}</span>
                              <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{bm.toStation}</span>
                            </span>
                            {bm.distanceKm && (
                              <span className="font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400 shrink-0 tabular-nums">
                                {Number(bm.distanceKm).toLocaleString('en-IN')} km
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {bm.vehicleType || 'All Vehicles'} · Fuel{' '}
                            {Number(bm.idealFuelQty || 0).toLocaleString('en-IN')} L · FASTag ₹
                            {Number(bm.idealFastagAmount || 0).toLocaleString('en-IN')}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* LEFT PANEL CARD 2: VEHICLE MILEAGE & AI FUEL CALCULATOR */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Fuel className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Vehicle Mileage &amp; Diesel Calc
                </h2>
              </div>
              <button
                type="button"
                disabled={aiMileageLoading}
                onClick={() => {
                  void handleAiEstimateMileage();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {aiMileageLoading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>AI Auto-Fetch</span>
              </button>
            </div>

            {/* Vehicle Selector OR Vehicle Type */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Fleet Vehicle
                </label>
                <select
                  value={selectedVehicleId}
                  onChange={(e) => applyVehicleSelection(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="">-- By Vehicle Type --</option>
                  {(context?.vehicles || []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.registrationNumber} ({v.vehicleType})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Axle / NHAI Toll Category
                </label>
                <select
                  value={tollCategory}
                  onChange={(e) => setTollCategory(e.target.value as VehicleTollCategory)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {VEHICLE_TOLL_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!selectedVehicleId && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Vehicle Type (for Rate Quoting / Unassigned Trip)
                </label>
                <input
                  type="text"
                  list="vl-vtypes-list"
                  value={selectedVehicleType}
                  onChange={(e) => applyVehicleTypeSelection(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <datalist id="vl-vtypes-list">
                  {(context?.vehicleTypes || []).map((vt) => (
                    <option key={vt.id} value={vt.name} />
                  ))}
                </datalist>
              </div>
            )}

            {/* ERP Historical Average Banner */}
            {activeVehicle?.historicalMileage?.actualAvgKmpl && (
              <div className="px-2.5 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-900 text-[11px] text-teal-900 dark:text-teal-300 flex items-center justify-between gap-2">
                <span>
                  ERP Actual Avg ({activeVehicle.registrationNumber}):
                </span>
                <span className="font-mono font-bold tabular-nums">
                  {activeVehicle.historicalMileage.actualAvgKmpl} km/L
                </span>
              </div>
            )}

            {/* Loaded KM/L, Empty KM/L, Diesel Rate */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                  Loaded KM/L
                </label>
                <input
                  type="number"
                  min={0.5}
                  max={25}
                  step={0.1}
                  value={loadedMileageKmpl}
                  onChange={(e) => setLoadedMileageKmpl(Math.max(0.5, Number(e.target.value) || 0.5))}
                  className="mt-1 w-full px-2 py-1.5 text-xs font-mono font-bold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                  Empty KM/L
                </label>
                <input
                  type="number"
                  min={0.5}
                  max={30}
                  step={0.1}
                  value={emptyMileageKmpl}
                  onChange={(e) => setEmptyMileageKmpl(Math.max(0.5, Number(e.target.value) || 0.5))}
                  className="mt-1 w-full px-2 py-1.5 text-xs font-mono font-bold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                  Diesel ₹/L
                </label>
                <input
                  type="number"
                  min={40}
                  max={200}
                  step={0.05}
                  value={dieselRate}
                  onChange={(e) => setDieselRate(Math.max(1, Number(e.target.value) || 91.5))}
                  className="mt-1 w-full px-2 py-1.5 text-xs font-mono font-bold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
            </div>

            {context?.latestDieselPump && (
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                Latest ERP pump rate: ₹{context.latestDieselRate.toFixed(2)}/L ({context.latestDieselPump}
                {context.latestDieselDate ? `, ${context.latestDieselDate}` : ''})
              </div>
            )}

            {aiMileageInfo && (
              <div className="p-2.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 text-[11px] text-indigo-900 dark:text-indigo-200 space-y-1">
                <div className="font-semibold">AI Terrain Factor: {aiMileageInfo.terrainFactor}</div>
                <div className="leading-snug">{aiMileageInfo.rationale}</div>
                {aiMileageInfo.historicalAvgKmpl && (
                  <div className="font-mono text-[10px]">
                    Historical ERP avg: {aiMileageInfo.historicalAvgKmpl} km/L across{' '}
                    {aiMileageInfo.historicalTotalKm.toLocaleString('en-IN')} km
                  </div>
                )}
              </div>
            )}
            {aiMileageError && (
              <div className="text-[11px] text-amber-700 dark:text-amber-400">{aiMileageError}</div>
            )}

            {/* Diesel Requirement Breakdown */}
            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-xs font-mono tabular-nums">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span className="font-sans">Loaded Onward Diesel:</span>
                <span>
                  {loadedDieselLitres.toFixed(1)} L ({effectiveLoadedKm.toLocaleString('en-IN')} km ÷ {loadedMileageKmpl})
                </span>
              </div>
              {tripMode !== 'one_way' && (
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span className="font-sans">
                    {tripMode === 'backload_return' ? 'Backload Return Diesel:' : 'Empty Return Diesel:'}
                  </span>
                  <span>
                    {returnDieselLitres.toFixed(1)} L ({effectiveReturnKm.toLocaleString('en-IN')} km ÷ {effectiveReturnKmpl})
                  </span>
                </div>
              )}
              <div className="flex justify-between items-baseline pt-1.5 border-t border-slate-100 dark:border-slate-800 font-bold text-slate-900 dark:text-slate-100">
                <span className="font-sans">Total Trip Diesel:</span>
                <span className="text-sm text-amber-700 dark:text-amber-400">
                  {totalDieselLitres.toFixed(1)} L · ₹{Math.round(totalDieselCost).toLocaleString('en-IN')}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Round-Trip Controls, Map Canvas, Toll Plazas & Budget Tools */}
        <div className="lg:col-span-8 space-y-4">
          {/* Corridor Header + Round-Trip Mode Bar + Leg Breakdown */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            {/* Top Row: Corridor Name + Trip Mode Toggle */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5 flex-wrap">
                  {activeRoute?.lrNumber ? (
                    <>
                      <span className="font-mono font-bold text-blue-700 dark:text-blue-400">
                        LR {activeRoute.lrNumber}
                      </span>
                      {activeRoute.vehicleReg && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 font-mono text-slate-700 dark:text-slate-300">
                            <Truck className="w-3 h-3 text-slate-400" />
                            {activeRoute.vehicleReg}
                          </span>
                        </>
                      )}
                      {activeRoute.productName && (
                        <>
                          <span>·</span>
                          <span>{activeRoute.productName}</span>
                        </>
                      )}
                    </>
                  ) : (
                    <span>Active Freight Corridor</span>
                  )}
                </div>
                {overlayStops.length >= 2 ? (
                  <div className="font-display text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                    {overlayStops.map((stop, idx) => (
                      <React.Fragment key={stop.id}>
                        {idx > 0 && (
                          <ArrowRight
                            className={`w-4 h-4 shrink-0 ${
                              stop.legStyle === 'empty_return'
                                ? 'text-amber-600'
                                : stop.legStyle === 'backload_return'
                                ? 'text-emerald-600'
                                : 'text-blue-600'
                            }`}
                          />
                        )}
                        <span
                          className={
                            idx > 0 && stop.legStyle === 'empty_return'
                              ? 'text-amber-700 dark:text-amber-400'
                              : idx > 0 && stop.legStyle === 'backload_return'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : ''
                          }
                        >
                          {stop.label}
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">
                    Select an LR, Benchmark, or add stations below to plan a route.
                  </div>
                )}
              </div>

              {/* Trip Mode Toggle Strip */}
              <div className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5 gap-0.5 text-[11px]">
                {(
                  [
                    { id: 'round_trip', label: 'Back to Station' },
                    { id: 'custom_return', label: 'Custom Return' },
                    { id: 'backload_return', label: 'Backload' },
                    { id: 'one_way', label: 'One-Way' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleTripModeChange(m.id)}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      tripMode === m.id
                        ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-400 border border-slate-200 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* UNLIMITED MULTI-STATION / MULTI-STOP ROUTE BUILDER */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitRouteStops(draftStops, true);
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>
                    Route Stops ({draftStops.length}{' '}
                    {draftStops.length === 1 ? 'Station' : 'Stations'})
                  </span>
                  <span className="font-normal text-slate-500 dark:text-slate-400">
                    — Pick from ERP Station Master or search any location in India
                  </span>
                </div>
                {hasUnplottedStopChanges && (
                  <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                    Click Plot Route to update map
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {draftStops.map((stop, idx) => {
                  const isFirst = idx === 0;
                  const isLast = idx === draftStops.length - 1;
                  const badgeClass = isFirst
                    ? 'bg-teal-700 text-white'
                    : stop.legStyle === 'empty_return'
                    ? 'bg-amber-600 text-white'
                    : stop.legStyle === 'backload_return'
                    ? 'bg-emerald-600 text-white'
                    : isLast
                    ? 'bg-red-700 text-white'
                    : 'bg-blue-700 text-white';

                  return (
                    <div key={stop.id} className="flex items-center gap-1.5">
                      <span
                        className={`w-5 h-5 rounded-full text-[10px] font-mono font-bold flex items-center justify-center shrink-0 ${badgeClass}`}
                        title={
                          isFirst
                            ? 'Stop 1 (Origin)'
                            : `Stop ${idx + 1} (${
                                stop.legStyle === 'empty_return' ? 'Empty Leg' : 'Loaded Leg'
                              })`
                        }
                      >
                        {idx + 1}
                      </span>

                      <div className="flex-1 min-w-0">
                        <PlaceAutocompleteInput
                          compact
                          value={stop.text}
                          erpOptions={erpStationOptions}
                          onValueChange={(v) => handleStopTextChange(stop.id, v)}
                          onPlaceSelect={(place) => handleStopPlaceSelect(stop.id, place)}
                          placeholder={
                            isFirst
                              ? 'Loading / Origin station (e.g. Kandla)'
                              : isLast
                              ? 'Destination or Return station (e.g. Padana, Kandla)'
                              : `Stop ${idx + 1} (e.g. Panipat, Bhatinda)`
                          }
                        />
                      </div>

                      {!isFirst && (
                        <button
                          type="button"
                          onClick={() => handleToggleStopLegStyle(idx)}
                          title="Toggle whether incoming leg to this stop is Loaded or Empty Return (affects diesel mileage & map line)"
                          className={`px-2 py-1 text-[10px] font-semibold rounded border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                            stop.legStyle === 'empty_return'
                              ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                              : stop.legStyle === 'backload_return'
                              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                              : 'border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300'
                          }`}
                        >
                          {stop.legStyle === 'empty_return'
                            ? 'Empty'
                            : stop.legStyle === 'backload_return'
                            ? 'Backload'
                            : 'Loaded'}
                        </button>
                      )}

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleAddStopAt(idx)}
                          title="Insert a new stop after this station"
                          className="p-1 rounded text-slate-500 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer"
                          aria-label={`Insert stop after stop ${idx + 1}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveStop(idx, -1)}
                          title="Move stop up"
                          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                          aria-label={`Move stop ${idx + 1} up`}
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isLast}
                          onClick={() => handleMoveStop(idx, 1)}
                          title="Move stop down"
                          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                          aria-label={`Move stop ${idx + 1} down`}
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={draftStops.length <= 2}
                          onClick={() => handleRemoveStop(idx)}
                          title="Remove stop"
                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-25 cursor-pointer"
                          aria-label={`Remove stop ${idx + 1}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddStopAt()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Add Station / Stop</span>
                  </button>
                  <button
                    type="button"
                    disabled={draftStops.length === 0 || !draftStops[0]?.text.trim()}
                    onClick={handleAddReturnToOriginStop}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                  >
                    <CornerDownLeft className="w-3.5 h-3.5" />
                    <span>
                      Return to {draftStops[0]?.text.trim() ? draftStops[0].text.trim().split(',')[0] : 'Origin'}
                    </span>
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={draftStops.filter((s) => s.text.trim().length > 0).length < 2}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg text-white disabled:opacity-45 cursor-pointer whitespace-nowrap transition-all ${
                    hasUnplottedStopChanges ? 'ring-2 ring-blue-500/40' : ''
                  }`}
                  style={{ backgroundColor: 'var(--vl-accent)' }}
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>{hasUnplottedStopChanges ? 'Plot Updated Route' : 'Plot Route'}</span>
                </button>
              </div>
            </form>

            {/* 3-Column Leg Breakdown Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div className="p-2.5 rounded-lg border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20">
                <div className="flex items-center justify-between text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-1 rounded bg-blue-700 inline-block" />
                    Loaded Distance KM
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 flex items-center gap-0.5">
                    <Clock className="w-3 h-3" />
                    {routeLoading ? '...' : routeSummary?.loadedDurationText || '—'}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {routeLoading ? 'Calculating...' : `${effectiveLoadedKm.toLocaleString('en-IN')} km`}
                  </span>
                  <input
                    type="number"
                    min={0}
                    placeholder="Override"
                    value={manualLoadedKm}
                    onChange={(e) => setManualLoadedKm(e.target.value)}
                    title="Optional manual KM override"
                    className="w-20 px-1.5 py-0.5 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded-lg border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20">
                <div className="flex items-center justify-between text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`w-3 h-0.5 border-b-2 border-dashed inline-block ${
                        tripMode === 'backload_return' ? 'border-emerald-600' : 'border-amber-600'
                      }`}
                    />
                    {!hasReturnOrEmptyLegs && tripMode === 'one_way'
                      ? 'Return / Empty (Off)'
                      : tripMode === 'backload_return'
                      ? 'Backload Return KM'
                      : 'Empty / Return KM'}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 flex items-center gap-0.5">
                    <Clock className="w-3 h-3" />
                    {!hasReturnOrEmptyLegs && tripMode === 'one_way'
                      ? '0 min'
                      : routeLoading
                      ? '...'
                      : routeSummary?.returnDurationText || '—'}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {!hasReturnOrEmptyLegs && tripMode === 'one_way'
                      ? '0 km'
                      : routeLoading
                      ? '...'
                      : `${effectiveReturnKm.toLocaleString('en-IN')} km`}
                  </span>
                  {(hasReturnOrEmptyLegs || tripMode !== 'one_way') && (
                    <input
                      type="number"
                      min={0}
                      placeholder="Override"
                      value={manualReturnKm}
                      onChange={(e) => setManualReturnKm(e.target.value)}
                      title="Optional manual return KM override"
                      className="w-20 px-1.5 py-0.5 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                    />
                  )}
                </div>
              </div>

              <div className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <Repeat className="w-3 h-3 text-teal-600" />
                    {isMultiStopRoute
                      ? `Total (${routeSummary?.legs?.length || overlayStops.length - 1} Legs)`
                      : 'Total Round-Trip KM'}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {routeLoading ? '...' : routeSummary?.totalDurationText || '—'}
                  </span>
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {routeLoading ? 'Calculating...' : `${effectiveTotalKm.toLocaleString('en-IN')} km`}
                </div>
              </div>
            </div>

            {/* Leg-by-Leg Breakdown Strip (shown automatically whenever route has 2+ legs) */}
            {routeSummary && routeSummary.legs.length >= 2 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
                {routeSummary.legs.map((leg, idx) => (
                  <div
                    key={`${leg.fromLabel}-${leg.toLabel}-${idx}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-[11px]"
                  >
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${
                          leg.isEmptyReturn
                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                            : 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300'
                        }`}
                      >
                        L{idx + 1}
                      </span>
                      <span className="text-slate-700 dark:text-slate-300 truncate">
                        {leg.fromLabel} → {leg.toLabel}
                      </span>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                      {leg.distanceKm.toLocaleString('en-IN')} km · {leg.durationText}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {routeError && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                {routeError}
              </div>
            )}

            {/* Map Footer Tools: Nearby Fuel Search + Legend */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <NearbyFuelSearchButton
                targetPoint={routeSummary?.destinationPoint || null}
                targetLabel={activeRoute?.toStation || 'destination'}
                onResults={(pins) => {
                  setFuelPins(pins);
                  setOpenFuelId(pins[0]?.id ?? null);
                }}
                onClear={() => {
                  setFuelPins([]);
                  setOpenFuelId(null);
                }}
                hasResults={fuelPins.length > 0}
              />
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-3.5 h-1 rounded bg-blue-700 inline-block" /> Loaded Leg
                </span>
                {(hasReturnOrEmptyLegs || tripMode !== 'one_way') && (
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`w-3.5 h-0.5 border-b-2 border-dashed inline-block ${
                        tripMode === 'backload_return' ? 'border-emerald-600' : 'border-amber-600'
                      }`}
                    />
                    {tripMode === 'backload_return' ? 'Backload Return' : 'Empty Return'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* INTERACTIVE GOOGLE MAP (Explicit Height Required) */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden h-[460px]">
            <GoogleMap
              className="w-full h-[460px]"
              mapId="DEMO_MAP_ID"
              defaultCenter={DEFAULT_INDIA_CENTER}
              defaultZoom={6}
              gestureHandling="greedy"
              internalUsageAttributionIds={MAP_ATTRIBUTION_IDS}
            >
              {overlayStops.length >= 2 && (
                <RouteDisplayOverlay
                  stops={overlayStops}
                  tripMode={tripMode}
                  onRouteComputed={setRouteSummary}
                  onRouteLoadingChange={setRouteLoading}
                  onRouteError={setRouteError}
                />
              )}

              {fuelPins.map((pin) => (
                <FuelMarkerWithWindow
                  key={pin.id}
                  place={pin}
                  isOpen={openFuelId === pin.id}
                  onSelect={() => setOpenFuelId(pin.id)}
                  onClose={() => setOpenFuelId(null)}
                />
              ))}
            </GoogleMap>
          </div>

          {/* ROUTE TOLL PLAZAS & FASTAG ESTIMATOR PANEL */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Ticket className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    NHAI Toll Plazas &amp; FASTag Estimator
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Category: <strong>{activeTollCatMeta.label}</strong>
                    {routeIntel?.isVerified ? (
                      <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-semibold">
                        · Verified Route Cache
                      </span>
                    ) : routeIntel?.sourceMode === 'live_search' ? (
                      <span className="ml-2 text-blue-700 dark:text-blue-400 font-semibold">
                        · Live Web Lookup
                      </span>
                    ) : routeIntel?.sourceMode === 'ai_estimate' ? (
                      <span className="ml-2 text-indigo-700 dark:text-indigo-400 font-semibold">
                        · AI NHAI Estimate
                      </span>
                    ) : null}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={intelLoading || overlayStops.length < 2}
                  onClick={() => {
                    void handleFetchTollsAndIntel(Boolean(routeIntel));
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: 'var(--vl-accent)' }}
                >
                  {intelLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : routeIntel && !routeIntel.serviceUnavailable ? (
                    <RefreshCw className="w-3.5 h-3.5" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {routeIntel && !routeIntel.serviceUnavailable
                      ? 'Refresh Tolls & Intel'
                      : isMultiStopRoute
                      ? `Fetch Tolls (${overlayStops.length - 1} Legs)`
                      : 'Fetch Live Tolls & Route Intel'}
                  </span>
                </button>
              </div>
            </div>

            {intelError && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>{intelError}</span>
                </div>
                <button
                  type="button"
                  disabled={intelLoading}
                  onClick={() => {
                    void handleFetchTollsAndIntel(true);
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100 cursor-pointer shrink-0"
                >
                  Retry Lookup
                </button>
              </div>
            )}

            {!intelError && routeIntel?.notice && (
              <div className="px-3 py-2 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900 text-[11px] text-blue-900 dark:text-blue-200">
                {routeIntel.notice}
              </div>
            )}

            {/* Toll Plazas Breakdown Table */}
            {routeIntel && routeIntel.tollPlazas.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Toll Plaza</th>
                      <th className="text-left px-3 py-2 font-semibold">Highway / State</th>
                      {isMultiStopRoute ? (
                        <th className="text-right px-3 py-2 font-semibold">Est. Leg Toll</th>
                      ) : (
                        <>
                          <th className="text-right px-3 py-2 font-semibold">One-Way</th>
                          {tripMode !== 'one_way' && (
                            <th className="text-right px-3 py-2 font-semibold">24h Return</th>
                          )}
                          <th className="text-right px-3 py-2 font-semibold">
                            {tripMode === 'one_way' ? 'Est. FASTag' : 'Round-Trip'}
                          </th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {routeIntel.tollPlazas.map((tp, idx) => (
                      <tr key={`${tp.name}-${idx}`} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{tp.name}</span>
                            {tp.legLabel && (
                              <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                {tp.legLabel}
                              </span>
                            )}
                          </div>
                          {tp.notes && (
                            <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                              {tp.notes}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                          {[tp.highway, tp.state].filter(Boolean).join(' · ') || 'NHAI'}
                        </td>
                        {isMultiStopRoute ? (
                          <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                            ₹{Math.round(tp.roundTripFee || tp.oneWayFee).toLocaleString('en-IN')}
                          </td>
                        ) : (
                          <>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              ₹{Math.round(tp.oneWayFee).toLocaleString('en-IN')}
                            </td>
                            {tripMode !== 'one_way' && (
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                ₹{Math.round(tp.returnFee24Hr).toLocaleString('en-IN')}
                              </td>
                            )}
                            <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                              ₹
                              {Math.round(
                                tripMode === 'one_way' ? tp.oneWayFee : tp.roundTripFee
                              ).toLocaleString('en-IN')}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Manual Toll Override + Save Verified Route Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Total Trip Toll / FASTag (₹):
                </label>
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={Math.round(tollCost)}
                  onChange={(e) => setTollCost(Math.max(0, Number(e.target.value) || 0))}
                  className="w-32 px-2.5 py-1.5 text-sm font-mono font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  (Editable for exact FASTag deduction)
                </span>
              </div>

              {hasPermission('operations.write') && overlayStops.length >= 2 && (
                <div className="flex flex-wrap items-center gap-3">
                  {!isMultiStopRoute && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncToBenchmark}
                        onChange={(e) => setSyncToBenchmark(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>Sync to Benchmarks</span>
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={savingCache || effectiveTotalKm <= 0}
                    onClick={() => {
                      void handleSaveVerifiedRoute();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {savingCache ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BookmarkCheck className="w-3.5 h-3.5" />
                    )}
                    <span>Save Verified Route &amp; Toll</span>
                  </button>
                </div>
              )}
            </div>

            {saveCacheMsg && (
              <div className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{saveCacheMsg}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* FULL-WIDTH OWNER DECISION TOOLS PANEL (Trip Budget, Quote Tool, Live Intel, Leak Detector, WhatsApp/Print) */}
      <TripBudgetToolsPanel
        companyName={erp?.activeCompany.name || 'VahanLedger Transport'}
        activeTab={budgetTab}
        onTabChange={setBudgetTab}
        originLabel={overlayStops[0]?.label || activeRoute?.origin.label || customFromText || 'Origin'}
        destinationLabel={
          overlayStops[1]?.label || activeRoute?.destination.label || customToText || 'Destination'
        }
        returnLabel={
          overlayStops.length >= 3
            ? overlayStops[overlayStops.length - 1].label
            : activeRoute?.returnStation || activeRoute?.fromStation || customFromText || ''
        }
        stopLabels={overlayStops.length >= 2 ? overlayStops.map((s) => s.label) : undefined}
        routeLegs={routeSummary?.legs}
        tripMode={tripMode}
        loadedKm={effectiveLoadedKm}
        returnKm={effectiveReturnKm}
        totalKm={effectiveTotalKm}
        loadedDurationText={routeSummary?.loadedDurationText || '—'}
        returnDurationText={
          !hasReturnOrEmptyLegs && tripMode === 'one_way'
            ? '0 min'
            : routeSummary?.returnDurationText || '—'
        }
        totalDurationText={routeSummary?.totalDurationText || '—'}
        vehicleLabel={activeVehicle?.registrationNumber || activeRoute?.vehicleReg || 'Planned Vehicle'}
        vehicleTypeLabel={activeVehicle?.vehicleType || selectedVehicleType}
        tollCategoryLabel={activeTollCatMeta.shortLabel}
        loadedMileageKmpl={loadedMileageKmpl}
        emptyMileageKmpl={emptyMileageKmpl}
        loadedDieselLitres={loadedDieselLitres}
        returnDieselLitres={returnDieselLitres}
        totalDieselLitres={totalDieselLitres}
        dieselRatePerLitre={dieselRate}
        totalDieselCost={totalDieselCost}
        companyRegularDieselRate={context?.latestDieselRate || dieselRate}
        onApplyDieselRate={(rate) => {
          setDieselRate(rate);
          setBudgetTab('budget');
        }}
        tollCost={tollCost}
        onTollCostChange={setTollCost}
        driverSalary={driverSalary}
        onDriverSalaryChange={setDriverSalary}
        miscCost={miscCost}
        onMiscCostChange={setMiscCost}
        loadWeightMt={loadWeightMt}
        onLoadWeightMtChange={setLoadWeightMt}
        freightRevenue={freightRevenue}
        onFreightRevenueChange={setFreightRevenue}
        routeIntel={routeIntel}
        intelLoading={intelLoading}
        onFetchIntel={(force) => {
          void handleFetchTollsAndIntel(Boolean(force));
        }}
        lrActuals={lrActuals}
        lrActualsLoading={lrActualsLoading}
        linkedLrNumber={activeRoute?.lrNumber || null}
      />
    </div>
  );
}

export function RouteMapView(props: RouteMapViewProps) {
  return (
    <GoogleMapsShell>
      <RouteMapWorkspace {...props} />
    </GoogleMapsShell>
  );
}
