export type TripRouteMode = 'round_trip' | 'custom_return' | 'one_way' | 'backload_return';

export type VehicleTollCategory =
  | 'lcv'
  | '2_axle'
  | '3_axle'
  | '4_6_axle'
  | 'mav_7_plus';

export interface TollCategoryOption {
  value: VehicleTollCategory;
  label: string;
  shortLabel: string;
  defaultLoadedKmpl: number;
  defaultEmptyKmpl: number;
}

export const VEHICLE_TOLL_CATEGORIES: TollCategoryOption[] = [
  {
    value: 'lcv',
    label: 'LCV / Mini Truck (4–6 Tyre)',
    shortLabel: 'LCV',
    defaultLoadedKmpl: 9.0,
    defaultEmptyKmpl: 11.5,
  },
  {
    value: '2_axle',
    label: '2-Axle Heavy Truck / Tanker (6-Tyre)',
    shortLabel: '2-Axle',
    defaultLoadedKmpl: 4.5,
    defaultEmptyKmpl: 6.0,
  },
  {
    value: '3_axle',
    label: '3-Axle Commercial Truck / Tanker (10-Tyre)',
    shortLabel: '3-Axle (10T)',
    defaultLoadedKmpl: 3.8,
    defaultEmptyKmpl: 5.0,
  },
  {
    value: '4_6_axle',
    label: '4–6 Axle / 12–16 Tyre Heavy Tanker / Trailer',
    shortLabel: '4–6 Axle (14T)',
    defaultLoadedKmpl: 3.1,
    defaultEmptyKmpl: 4.3,
  },
  {
    value: 'mav_7_plus',
    label: 'MAV / 7+ Axle / 18–22 Tyre Multi-Axle Trailer',
    shortLabel: 'MAV (7+ Axle)',
    defaultLoadedKmpl: 2.5,
    defaultEmptyKmpl: 3.6,
  },
];

export function inferTollCategoryFromVehicleType(vehicleType?: string | null): VehicleTollCategory {
  const s = (vehicleType || '').toLowerCase();
  if (s.includes('lcv') || s.includes('mini') || s.includes('407') || s.includes('pickup')) return 'lcv';
  if (s.includes('22') || s.includes('18') || s.includes('mav') || s.includes('7+') || s.includes('puller')) return 'mav_7_plus';
  if (s.includes('14') || s.includes('16') || s.includes('12') || s.includes('trailer') || s.includes('tanker') || s.includes('bulker')) return '4_6_axle';
  if (s.includes('10') || s.includes('3-axle') || s.includes('3 axle') || s.includes('taurus')) return '3_axle';
  if (s.includes('6-tyre') || s.includes('2-axle') || s.includes('2 axle')) return '2_axle';
  return '4_6_axle';
}

export function getTollCategoryMeta(category?: string | null): TollCategoryOption {
  const found = VEHICLE_TOLL_CATEGORIES.find((c) => c.value === category);
  return found || VEHICLE_TOLL_CATEGORIES[3]; // default 4_6_axle
}

/**
 * Known short, informal, or regional spelling Indian industrial/transport station aliases.
 * Helps Google Maps & route intelligence unambiguously locate Indian ports, GIDC estates,
 * chemical hubs, and towns (e.g., "Kandla", "Padana", "Ahemdabad", "Bhatinda").
 */
const INDIA_LOGISTICS_STATION_ALIASES: Record<string, string> = {
  kandla: 'Kandla Port, Gandhidham, Gujarat, India',
  'kandla port': 'Kandla Port, Gandhidham, Gujarat, India',
  padana: 'Padana, Gandhidham, Kutch, Gujarat, India',
  gadhidham: 'Gandhidham, Gujarat, India',
  gandhidham: 'Gandhidham, Gujarat, India',
  ahemdabad: 'Ahmedabad, Gujarat, India',
  ahmedabad: 'Ahmedabad, Gujarat, India',
  ahm: 'Ahmedabad, Gujarat, India',
  bhatinda: 'Bathinda, Punjab, India',
  bathinda: 'Bathinda, Punjab, India',
  panipat: 'Panipat, Haryana, India',
  aburoad: 'Abu Road, Rajasthan, India',
  'abu road': 'Abu Road, Rajasthan, India',
  changodar: 'Changodar, Ahmedabad, Gujarat, India',
  dahej: 'Dahej, Bharuch, Gujarat, India',
  hazira: 'Hazira, Surat, Gujarat, India',
  mundra: 'Mundra Port, Kutch, Gujarat, India',
  saykha: 'Saykha GIDC, Bharuch, Gujarat, India',
  jhagadia: 'Jhagadia GIDC, Bharuch, Gujarat, India',
  ankleshwar: 'Ankleshwar GIDC, Bharuch, Gujarat, India',
  mokshi: 'Mokshi, Vadodara, Gujarat, India',
  hathuran: 'Hathuran, Surat, Gujarat, India',
  bhalgam: 'Bhalgam, Rajkot, Gujarat, India',
  bhavnagar: 'Bhavnagar, Gujarat, India',
  vadodara: 'Vadodara, Gujarat, India',
  baroda: 'Vadodara, Gujarat, India',
  bharuch: 'Bharuch, Gujarat, India',
  surat: 'Surat, Gujarat, India',
  vapi: 'Vapi, Gujarat, India',
  morbi: 'Morbi, Gujarat, India',
  rajkot: 'Rajkot, Gujarat, India',
  jamnagar: 'Jamnagar, Gujarat, India',
  jnpt: 'JNPT, Nhava Sheva, Navi Mumbai, Maharashtra, India',
  'jnpt (mumbai)': 'JNPT, Nhava Sheva, Navi Mumbai, Maharashtra, India',
  taloja: 'Taloja MIDC, Navi Mumbai, Maharashtra, India',
  faridabad: 'Faridabad, Haryana, India',
  palwal: 'Palwal, Haryana, India',
  tarantaran: 'Tarn Taran, Punjab, India',
  'tarn taran': 'Tarn Taran, Punjab, India',
  ballari: 'Ballari, Karnataka, India',
  bellary: 'Ballari, Karnataka, India',
  jalaun: 'Jalaun, Uttar Pradesh, India',
  sivakasi: 'Sivakasi, Tamil Nadu, India',
  thakurdwara: 'Thakurdwara, Moradabad, Uttar Pradesh, India',
  satnoor: 'Satnoor, Gujarat, India',
  hatdi: 'Hatdi, Gujarat, India',
  kapara: 'Kapara, India',
};

export function isNumericLegacyPlaceholder(val?: string | null): boolean {
  const s = (val || '').trim();
  return s.length > 0 && /^\d+$/.test(s);
}

/**
 * Resolves a raw station or terminal value stored on an LR (which may be a real name like
 * "KANDLA" or an imported legacy numeric ID like "1", "3", "13", "19") into a human-readable
 * station/terminal name using the company's Reference Masters.
 */
export function resolveMasterLocationName(
  rawValue: string | null | undefined,
  masters: Array<{ id: number; masterType: string; name: string; meta?: Record<string, any> | null }>,
  allowedTypes: string[]
): { displayName: string; matchedMaster: { id: number; masterType: string; name: string; meta?: Record<string, any> | null } | null } {
  const raw = (rawValue || '').trim();
  if (!raw) return { displayName: '', matchedMaster: null };

  const scoped = masters.filter((m) => allowedTypes.includes(m.masterType));
  const namedScoped = scoped.filter((m) => !isNumericLegacyPlaceholder(m.name));

  // 1. Direct case-insensitive name match on named masters
  const byName = namedScoped.find((m) => m.name.trim().toLowerCase() === raw.toLowerCase());
  if (byName) {
    return { displayName: byName.name.trim(), matchedMaster: byName };
  }

  // 2. If raw value is a numeric legacy ID (e.g. "3" -> PANIPAT, "19" -> PADANA, "2" -> AEGIS VOPAK)
  if (isNumericLegacyPlaceholder(raw)) {
    const byLegacy = namedScoped.find(
      (m) => m.meta && String(m.meta.legacyId ?? '').trim() === raw
    );
    if (byLegacy) {
      return { displayName: byLegacy.name.trim(), matchedMaster: byLegacy };
    }

    // Legacy SQL fallback for common pre-seeded Gujarat stations whose initial legacy IDs
    // (1=Kandla, 2=Ahmedabad, 13=Changodar) collided with pre-existing master names without meta.legacyId
    if (allowedTypes.includes('station')) {
      const legacyNameHints: Record<string, string[]> = {
        '1': ['kandla', 'kandla port / gandhidham'],
        '2': ['ahemdabad', 'ahmedabad'],
        '13': ['changodar'],
      };
      const hints = legacyNameHints[raw];
      if (hints) {
        const hinted = namedScoped.find((m) => hints.includes(m.name.trim().toLowerCase()));
        if (hinted) {
          return { displayName: hinted.name.trim(), matchedMaster: hinted };
        }
      }
    }

    // 3. Direct DB id match as a last resort if named
    const byDbId = namedScoped.find((m) => String(m.id) === raw);
    if (byDbId) {
      return { displayName: byDbId.name.trim(), matchedMaster: byDbId };
    }
  }

  return { displayName: raw, matchedMaster: null };
}

/**
 * Formats any Indian station/place string into a reliable Google Maps query biased to India,
 * resolving known short/informal transport hub names (e.g., "Kandla", "Padana", "Bhatinda").
 */
export function buildReliableIndiaQuery(
  rawText: string,
  stateHint?: string | null
): string {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return '';

  const lower = trimmed.toLowerCase();
  if (INDIA_LOGISTICS_STATION_ALIASES[lower]) {
    return INDIA_LOGISTICS_STATION_ALIASES[lower];
  }

  // Check if a comma-separated prefix/suffix matches a known spelling fix (e.g. "Aegis Vopak, Kandla")
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    const lastLower = parts[parts.length - 1].toLowerCase();
    if (INDIA_LOGISTICS_STATION_ALIASES[lastLower] && !lower.includes('india')) {
      const expandedTail = INDIA_LOGISTICS_STATION_ALIASES[lastLower];
      return `${parts.slice(0, -1).join(', ')}, ${expandedTail}`;
    }
  }

  if (lower.includes('india')) return trimmed;
  const cleanState = (stateHint || '').trim();
  if (cleanState && !lower.includes(cleanState.toLowerCase())) {
    return `${trimmed}, ${cleanState}, India`;
  }
  return `${trimmed}, India`;
}

export interface MultiStopRouteLegPayload {
  fromLabel: string;
  toLabel: string;
  distanceKm: number;
  durationText?: string;
  isEmptyReturn?: boolean;
}

export interface TollPlazaEstimate {
  name: string;
  highway?: string;
  state?: string;
  leg?: 'onward' | 'return' | 'both' | string;
  legLabel?: string;
  legIndex?: number;
  oneWayFee: number;
  returnFee24Hr: number;
  roundTripFee: number;
  notes?: string;
}

export interface RouteDieselPricePoint {
  location: string;
  state: string;
  pricePerLitre: number;
  diffVsCompanyRate?: number;
  recommendation?: string;
}

export interface GroundingSourceLink {
  title: string;
  uri: string;
}

export interface RouteTollAndIntelResponse {
  tollPlazas: TollPlazaEstimate[];
  totalOneWayToll: number;
  totalRoundTripToll: number;
  tollNotes: string;
  highways: string[];
  trafficSummary: string;
  weatherSummary: string;
  heavyVehicleAdvisories: string[];
  dieselPrices: RouteDieselPricePoint[];
  bestRefuelTip: string;
  sources: GroundingSourceLink[];
  cached?: boolean;
  isVerified?: boolean;
  estimatedByAi?: boolean;
  sourceMode?: 'live_search' | 'ai_estimate' | 'verified_cache' | 'unavailable';
  serviceUnavailable?: boolean;
  notice?: string;
}

export interface VehicleHistoricalMileage {
  vehicleId: number;
  registrationNumber: string;
  actualAvgKmpl: number | null;
  totalDistanceKm: number;
  totalLitres: number;
  sampleIntervals: number;
  latestRatePerLitre: number | null;
  latestPumpName: string | null;
}

export interface AiMileageEstimateResponse {
  loadedMileageKmpl: number;
  emptyMileageKmpl: number;
  recommendedTollCategory: VehicleTollCategory;
  rationale: string;
  terrainFactor: string;
  historicalAvgKmpl: number | null;
  historicalSampleIntervals: number;
  historicalTotalKm: number;
  historicalTotalLitres: number;
}

export interface SmartLocationMapping {
  mapAddress?: string | null;
  landmark?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface RouteIntelContextVehicle {
  id: number;
  registrationNumber: string;
  vehicleType: string;
  capacityMt: string;
  fuelType: string;
  ownershipType: string;
  loadedMileageKmpl: string | null;
  emptyMileageKmpl: string | null;
  tollCategory: string | null;
  historicalMileage: VehicleHistoricalMileage | null;
}

export interface RouteIntelContextReference {
  id: number;
  masterType: string;
  name: string;
  code: string | null;
  meta: Record<string, any> | null;
}

export interface RouteIntelContextParty {
  id: number;
  name: string;
  partyType: string;
  city: string | null;
  address: string | null;
  mapAddress: string | null;
  landmark: string | null;
  latitude: string | null;
  longitude: string | null;
}

export interface RouteIntelContextResponse {
  vehicles: RouteIntelContextVehicle[];
  vehicleTypes: RouteIntelContextReference[];
  stations: RouteIntelContextReference[];
  terminals: RouteIntelContextReference[];
  consignees: RouteIntelContextParty[];
  drivers: Array<{
    id: number;
    fullName: string;
    fatherName: string;
    salaryType: string;
    salaryRate: string;
    assignedVehicleId: number | null;
  }>;
  freightRates: Array<{
    id: number;
    customerId: number;
    productName: string;
    fromStation: string;
    toStation: string;
    rateBasis: string;
    rateAmount: string;
    driverSalaryRate: string;
  }>;
  latestDieselRate: number;
  latestDieselPump: string | null;
  latestDieselDate: string | null;
  cachedRoutes: Array<{
    id: number;
    routeKey: string;
    originLabel: string;
    destinationLabel: string;
    returnLabel: string | null;
    tripMode: string;
    tollCategory: string;
    loadedKm: string;
    returnKm: string;
    totalKm: string;
    onwardMinutes: number | null;
    returnMinutes: number | null;
    totalTollAmount: string | null;
    tollPlazas: TollPlazaEstimate[];
    highways: string[];
    isVerified: boolean;
    source: string;
    updatedAt: string;
  }>;
}

export interface LrActualsComparisonResponse {
  lr: {
    id: number;
    lrNumber: string;
    lrDate: string;
    vehicleId: number;
    vehicleNumber: string;
    vehicleType: string;
    driverId: number;
    driverName: string;
    customerId: number;
    customerName: string;
    consigneeId: number | null;
    consigneeName: string;
    consigneeLocation: string;
    productName: string;
    loadingStation: string;
    destinationStation: string;
    terminalJetty: string | null;
    returnStation: string | null;
    netWeight: number;
    freightRate: number;
    totalFreight: number;
    loadedKm: number | null;
    returnKm: number | null;
    totalRoundTripKm: number | null;
  };
  resolvedEndpoints: {
    originQuery: string;
    originLabel: string;
    originLat: number | null;
    originLng: number | null;
    destinationQuery: string;
    destinationLabel: string;
    destinationLat: number | null;
    destinationLng: number | null;
    returnQuery: string;
    returnLabel: string;
    returnLat: number | null;
    returnLng: number | null;
  };
  suggestedDriverSalary: number;
  suggestedFreightRate: number | null;
  actualDiesel: {
    entries: Array<{
      id: number;
      entryDate: string;
      pumpName: string;
      quantityLitres: number;
      ratePerLitre: number;
      totalAmount: number;
      odometerReading: number | null;
      matchType: 'exact_lr' | 'vehicle_window';
    }>;
    totalLitres: number;
    totalCost: number;
    avgRatePerLitre: number | null;
  };
  actualTollAndExpenses: {
    tollEntries: Array<{
      id: number;
      expenseDate: string;
      category: string;
      amount: number;
      paymentMode: string;
      remarks: string | null;
      matchType: 'exact_lr' | 'vehicle_window';
    }>;
    otherEntries: Array<{
      id: number;
      expenseDate: string;
      category: string;
      amount: number;
      paymentMode: string;
      remarks: string | null;
      matchType: 'exact_lr' | 'vehicle_window';
    }>;
    totalTollCost: number;
    totalOtherCost: number;
  };
}

export interface BatchLrKmItem {
  lrId: number;
  loadedKm: number;
  returnKm: number;
  totalRoundTripKm: number;
  estimatedTripHours: number | null;
  originLabel: string;
  destinationLabel: string;
  returnLabel: string;
  source: string;
}

export function normalizeRouteKey(parts: {
  origin: string;
  destination: string;
  returnTo: string;
  tripMode: string;
  tollCategory?: string;
  stops?: string[];
}): string {
  const clean = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  if (Array.isArray(parts.stops) && parts.stops.length > 2) {
    const stopChain = parts.stops.map(clean).filter(Boolean).join('>');
    return [
      'multi',
      stopChain.slice(0, 180),
      clean(parts.tollCategory || '4_6_axle'),
    ].join('|');
  }

  return [
    clean(parts.origin),
    clean(parts.destination),
    clean(parts.returnTo || ''),
    clean(parts.tripMode || 'round_trip'),
    clean(parts.tollCategory || '4_6_axle'),
  ].join('|');
}
