import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { geocodingCache, lrs } from '../db/schema.ts';
import { logger } from './logger.ts';

export interface GeocodeResult {
  query: string;
  queryKey: string;
  displayName: string;
  city: string | null;
  state: string | null;
  lat: number;
  lng: number;
  provider: 'osm_nominatim' | 'india_logistics_hub_catalog';
  cached: boolean;
  hitCount: number;
}

export interface RouteWaypointInput {
  label: string;
  lat: number;
  lng: number;
  legType?: 'loaded' | 'empty';
}

export interface CalculatedRouteLeg {
  from: string;
  to: string;
  distanceKm: number;
  durationMin: number;
}

export interface CalculatedRouteResult {
  provider: 'osrm' | 'haversine_road_estimate';
  osrmConfigured: boolean;
  osrmFallbackReason?: string;
  waypoints: RouteWaypointInput[];
  totalKm: number;
  durationMin: number;
  legCount: number;
  polyline: string;
  legs: CalculatedRouteLeg[];
  calculatedAt: string;
}

// Curated Indian port, industrial hub, and highway logistics coordinates used ONLY
// when live OSM Nominatim is unreachable or rate-limited — clearly tagged as catalog fallback.
const INDIA_LOGISTICS_HUBS: Array<{
  aliases: string[];
  displayName: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
}> = [
  {
    aliases: ['jnpt', 'nhava sheva', 'jnpt navi mumbai', 'jnpt / navi mumbai', 'navi mumbai', 'uran'],
    displayName: 'JNPT / Navi Mumbai, Maharashtra, India',
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    lat: 18.9499,
    lng: 72.9512,
  },
  {
    aliases: ['kalamboli', 'panvel', 'taloja', 'taloja midc', 'kalamboli navi mumbai'],
    displayName: 'Taloja / Kalamboli Logistics Hub, Navi Mumbai, Maharashtra, India',
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    lat: 19.0644,
    lng: 73.1112,
  },
  {
    aliases: ['mumbai', 'bhiwandi', 'thane', 'chembur', 'wadala'],
    displayName: 'Mumbai / Bhiwandi Logistics Corridor, Maharashtra, India',
    city: 'Mumbai',
    state: 'Maharashtra',
    lat: 19.076,
    lng: 72.8777,
  },
  {
    aliases: ['pune', 'chakan', 'chakan pune', 'chakan / pune', 'pimpri chinchwad', 'ranjangaon'],
    displayName: 'Chakan / Pune Industrial Area, Maharashtra, India',
    city: 'Pune',
    state: 'Maharashtra',
    lat: 18.7606,
    lng: 73.8636,
  },
  {
    aliases: ['kandla', 'kandla port', 'gandhidham', 'kandla port / gandhidham', 'kutch'],
    displayName: 'Kandla Port / Gandhidham, Kutch, Gujarat, India',
    city: 'Gandhidham',
    state: 'Gujarat',
    lat: 23.0333,
    lng: 70.2167,
  },
  {
    aliases: ['mundra', 'mundra port'],
    displayName: 'Mundra Port, Kutch, Gujarat, India',
    city: 'Mundra',
    state: 'Gujarat',
    lat: 22.7429,
    lng: 69.7082,
  },
  {
    aliases: ['ahmedabad', 'sanand', 'aslal', 'aslali', 'narol'],
    displayName: 'Ahmedabad Logistics Hub, Gujarat, India',
    city: 'Ahmedabad',
    state: 'Gujarat',
    lat: 23.0225,
    lng: 72.5714,
  },
  {
    aliases: ['vadodara', 'baroda', 'halol', 'karjan'],
    displayName: 'Vadodara Industrial Corridor, Gujarat, India',
    city: 'Vadodara',
    state: 'Gujarat',
    lat: 22.3072,
    lng: 73.1812,
  },
  {
    aliases: ['bharuch', 'ankleshwar', 'dahej', 'dahej port'],
    displayName: 'Bharuch / Ankleshwar / Dahej GIDC, Gujarat, India',
    city: 'Bharuch',
    state: 'Gujarat',
    lat: 21.7051,
    lng: 72.9959,
  },
  {
    aliases: ['surat', 'hazira', 'hazira port', 'sachin'],
    displayName: 'Surat / Hazira Industrial Hub, Gujarat, India',
    city: 'Surat',
    state: 'Gujarat',
    lat: 21.1702,
    lng: 72.8311,
  },
  {
    aliases: ['vapi', 'silvassa', 'valsad', 'daman'],
    displayName: 'Vapi / Silvassa GIDC, Gujarat, India',
    city: 'Vapi',
    state: 'Gujarat',
    lat: 20.3893,
    lng: 72.9106,
  },
  {
    aliases: ['jamnagar', 'sikka', 'rajkot', 'morbi'],
    displayName: 'Jamnagar / Rajkot Industrial Belt, Gujarat, India',
    city: 'Jamnagar',
    state: 'Gujarat',
    lat: 22.4707,
    lng: 70.0577,
  },
  {
    aliases: ['nashik', 'satpur', 'ambad', 'sinnar'],
    displayName: 'Nashik MIDC, Maharashtra, India',
    city: 'Nashik',
    state: 'Maharashtra',
    lat: 19.9975,
    lng: 73.7898,
  },
  {
    aliases: ['nagpur', 'mihan', 'butibori'],
    displayName: 'Nagpur / MIHAN Logistics Hub, Maharashtra, India',
    city: 'Nagpur',
    state: 'Maharashtra',
    lat: 21.1458,
    lng: 79.0882,
  },
  {
    aliases: ['indore', 'pithampur', 'dewas'],
    displayName: 'Indore / Pithampur Industrial Area, Madhya Pradesh, India',
    city: 'Indore',
    state: 'Madhya Pradesh',
    lat: 22.7196,
    lng: 75.8577,
  },
  {
    aliases: ['delhi', 'new delhi', 'ncr', 'gurugram', 'gurgaon', 'manesar', 'noida', 'faridabad'],
    displayName: 'Delhi NCR / Manesar Logistics Hub, India',
    city: 'New Delhi',
    state: 'Delhi',
    lat: 28.6139,
    lng: 77.209,
  },
  {
    aliases: ['jaipur', 'bhiwadi', 'neemrana', 'kishangarh'],
    displayName: 'Jaipur / NH-48 Logistics Hub, Rajasthan, India',
    city: 'Jaipur',
    state: 'Rajasthan',
    lat: 26.9124,
    lng: 75.7873,
  },
  {
    aliases: ['chennai', 'ennore', 'sriperumbudur', 'oragadam'],
    displayName: 'Chennai / Ennore Port Corridor, Tamil Nadu, India',
    city: 'Chennai',
    state: 'Tamil Nadu',
    lat: 13.0827,
    lng: 80.2707,
  },
  {
    aliases: ['bengaluru', 'bangalore', 'hosur', 'nelamangala', 'peenya'],
    displayName: 'Bengaluru / Nelamangala Hub, Karnataka, India',
    city: 'Bengaluru',
    state: 'Karnataka',
    lat: 12.9716,
    lng: 77.5946,
  },
  {
    aliases: ['hyderabad', 'patancheru', 'shamshabad', 'medchal'],
    displayName: 'Hyderabad Industrial Hub, Telangana, India',
    city: 'Hyderabad',
    state: 'Telangana',
    lat: 17.385,
    lng: 78.4867,
  },
  {
    aliases: ['visakhapatnam', 'vizag', 'gangavaram'],
    displayName: 'Visakhapatnam Port, Andhra Pradesh, India',
    city: 'Visakhapatnam',
    state: 'Andhra Pradesh',
    lat: 17.6868,
    lng: 83.2185,
  },
  {
    aliases: ['kolkata', 'haldia', 'haldia port', 'howrah', 'dankuni'],
    displayName: 'Kolkata / Haldia Port Corridor, West Bengal, India',
    city: 'Kolkata',
    state: 'West Bengal',
    lat: 22.5726,
    lng: 88.3639,
  },
  {
    aliases: ['ludhiana', 'jalandhar', 'amritsar', 'panipat'],
    displayName: 'Ludhiana / NH-44 Freight Hub, Punjab, India',
    city: 'Ludhiana',
    state: 'Punjab',
    lat: 30.901,
    lng: 75.8573,
  },
  {
    aliases: ['kochi', 'cochin', 'vallarpadam', 'mangalore'],
    displayName: 'Kochi Port Corridor, Kerala, India',
    city: 'Kochi',
    state: 'Kerala',
    lat: 9.9312,
    lng: 76.2673,
  },
];

export function normalizeGeocodeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[/,|_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371.0088;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Google / OSRM polyline5 encoder & decoder
export function encodePolyline(points: Array<{ lat: number; lng: number }>): string {
  let lastLat = 0;
  let lastLng = 0;
  let result = '';

  const encodeValue = (val: number) => {
    let sgnNum = val < 0 ? ~(val << 1) : val << 1;
    let out = '';
    while (sgnNum >= 0x20) {
      out += String.fromCharCode((0x20 | (sgnNum & 0x1f)) + 63);
      sgnNum >>= 5;
    }
    out += String.fromCharCode(sgnNum + 63);
    return out;
  };

  for (const pt of points) {
    const latE5 = Math.round(pt.lat * 1e5);
    const lngE5 = Math.round(pt.lng * 1e5);
    result += encodeValue(latE5 - lastLat);
    result += encodeValue(lngE5 - lastLng);
    lastLat = latE5;
    lastLng = lngE5;
  }
  return result;
}

export function decodePolyline(encoded: string): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let b = 0;
    let shift = 0;
    let res = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      res |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dLat = res & 1 ? ~(res >> 1) : res >> 1;
    lat += dLat;

    shift = 0;
    res = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      res |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dLng = res & 1 ? ~(res >> 1) : res >> 1;
    lng += dLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function validateExternalHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getOsmRoutingRuntimeStatus() {
  const osrmUrl = (process.env.OSRM_BASE_URL || '').trim();
  const parsedOsrm = osrmUrl ? validateExternalHttpUrl(osrmUrl) : null;
  const nominatimUrl = (
    process.env.OSM_NOMINATIM_URL || 'https://nominatim.openstreetmap.org'
  ).trim();
  return {
    osrmConfigured: Boolean(parsedOsrm),
    osrmHost: parsedOsrm ? parsedOsrm.host : null,
    nominatimConfigured: Boolean(validateExternalHttpUrl(nominatimUrl)),
    cacheBackend: 'postgresql',
  };
}

function matchIndiaLogisticsHub(queryKey: string) {
  for (const hub of INDIA_LOGISTICS_HUBS) {
    if (hub.aliases.some((alias) => queryKey === alias || queryKey.includes(alias))) {
      return hub;
    }
  }
  return null;
}

export async function geocodeIndianLocation(
  rawQuery: string,
  options?: { bypassNetwork?: boolean }
): Promise<GeocodeResult | null> {
  const trimmed = rawQuery.trim();
  if (trimmed.length < 2) return null;
  const queryKey = normalizeGeocodeKey(trimmed);

  // 1. Check PostgreSQL geocoding cache first
  const [cachedRow] = await db
    .select()
    .from(geocodingCache)
    .where(eq(geocodingCache.queryKey, queryKey))
    .limit(1);

  if (cachedRow) {
    await db
      .update(geocodingCache)
      .set({
        hitCount: sql`${geocodingCache.hitCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(geocodingCache.id, cachedRow.id));

    return {
      query: trimmed,
      queryKey,
      displayName: cachedRow.displayName,
      city: cachedRow.city,
      state: cachedRow.state,
      lat: Number(cachedRow.latitude),
      lng: Number(cachedRow.longitude),
      provider:
        cachedRow.provider === 'osm_nominatim'
          ? 'osm_nominatim'
          : 'india_logistics_hub_catalog',
      cached: true,
      hitCount: (cachedRow.hitCount || 1) + 1,
    };
  }

  // 2. Call OpenStreetMap Nominatim (India scoped) unless bypassed
  if (!options?.bypassNetwork) {
    const nominatimBase = (
      process.env.OSM_NOMINATIM_URL || 'https://nominatim.openstreetmap.org'
    ).trim();
    const parsedBase = validateExternalHttpUrl(nominatimBase);
    if (parsedBase) {
      const searchUrl = new URL('/search', parsedBase);
      searchUrl.searchParams.set('q', trimmed);
      searchUrl.searchParams.set('format', 'json');
      searchUrl.searchParams.set('limit', '5');
      searchUrl.searchParams.set('countrycodes', 'in');
      searchUrl.searchParams.set('addressdetails', '1');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(searchUrl.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent':
              process.env.OSM_USER_AGENT || 'VahanLedger-ERP/2.0 (indian-transport-erp)',
          },
          signal: controller.signal,
        });

        if (resp.ok) {
          const items = (await resp.json()) as Array<{
            display_name?: string;
            lat?: string;
            lon?: string;
            address?: Record<string, string>;
          }>;
          const first = Array.isArray(items) ? items[0] : null;
          if (first && first.lat && first.lon) {
            const lat = Number(first.lat);
            const lng = Number(first.lon);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
              const city =
                first.address?.city ||
                first.address?.town ||
                first.address?.county ||
                first.address?.state_district ||
                null;
              const state = first.address?.state || null;
              const displayName = first.display_name || trimmed;

              await db
                .insert(geocodingCache)
                .values({
                  queryKey,
                  rawQuery: trimmed,
                  countryCode: 'in',
                  displayName,
                  city,
                  state,
                  latitude: lat.toFixed(6),
                  longitude: lng.toFixed(6),
                  provider: 'osm_nominatim',
                  rawPayload: first as unknown as Record<string, unknown>,
                  hitCount: 1,
                })
                .onConflictDoNothing();

              return {
                query: trimmed,
                queryKey,
                displayName,
                city,
                state,
                lat,
                lng,
                provider: 'osm_nominatim',
                cached: false,
                hitCount: 1,
              };
            }
          }
        }
      } catch (err) {
        logger.warn('OSM Nominatim lookup fell back to Indian logistics hub catalog', {
          query: trimmed,
          reason: err instanceof Error ? err.message : String(err),
        });
      } finally {
        clearTimeout(timer);
      }
    }
  }

  // 3. Curated Indian logistics hub fallback (cached in PostgreSQL with explicit provider tag)
  const hub = matchIndiaLogisticsHub(queryKey);
  if (hub) {
    await db
      .insert(geocodingCache)
      .values({
        queryKey,
        rawQuery: trimmed,
        countryCode: 'in',
        displayName: hub.displayName,
        city: hub.city,
        state: hub.state,
        latitude: hub.lat.toFixed(6),
        longitude: hub.lng.toFixed(6),
        provider: 'india_logistics_hub_catalog',
        rawPayload: { source: 'india_logistics_hub_catalog' },
        hitCount: 1,
      })
      .onConflictDoNothing();

    return {
      query: trimmed,
      queryKey,
      displayName: hub.displayName,
      city: hub.city,
      state: hub.state,
      lat: hub.lat,
      lng: hub.lng,
      provider: 'india_logistics_hub_catalog',
      cached: false,
      hitCount: 1,
    };
  }

  return null;
}

export async function calculateMultiStopOsrmRoute(
  waypoints: RouteWaypointInput[]
): Promise<CalculatedRouteResult> {
  if (!Array.isArray(waypoints) || waypoints.length < 2) {
    throw new Error('At least 2 waypoints are required to calculate a route.');
  }

  const osrmBaseRaw = (process.env.OSRM_BASE_URL || '').trim().replace(/\/+$/, '');
  const parsedOsrm = osrmBaseRaw ? validateExternalHttpUrl(osrmBaseRaw) : null;
  let fallbackReason: string | undefined;

  if (parsedOsrm) {
    const coordsStr = waypoints.map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`).join(';');
    const url = `${parsedOsrm.origin}${parsedOsrm.pathname.replace(/\/+$/, '')}/route/v1/driving/${coordsStr}?overview=full&geometries=polyline&steps=false`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': process.env.OSM_USER_AGENT || 'VahanLedger-ERP/2.0',
        },
        signal: controller.signal,
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          code?: string;
          routes?: Array<{
            distance?: number;
            duration?: number;
            geometry?: string;
            legs?: Array<{ distance?: number; duration?: number }>;
          }>;
        };
        const route = json?.routes?.[0];
        if (json?.code === 'Ok' && route && typeof route.distance === 'number') {
          const legs: CalculatedRouteLeg[] = (route.legs || []).map((leg, idx) => ({
            from: waypoints[idx]?.label || `Stop ${idx + 1}`,
            to: waypoints[idx + 1]?.label || `Stop ${idx + 2}`,
            distanceKm: Math.round(((leg.distance || 0) / 1000) * 100) / 100,
            durationMin: Math.round((leg.duration || 0) / 60),
          }));
          const totalKm = Math.round((route.distance / 1000) * 100) / 100;
          const durationMin = Math.round((route.duration || 0) / 60);
          return {
            provider: 'osrm',
            osrmConfigured: true,
            waypoints,
            totalKm,
            durationMin,
            legCount: legs.length,
            polyline: route.geometry || encodePolyline(waypoints),
            legs,
            calculatedAt: new Date().toISOString(),
          };
        }
        fallbackReason = `OSRM returned non-Ok response (${json?.code || 'unknown'}).`;
      } else {
        fallbackReason = `OSRM HTTP ${resp.status}.`;
      }
    } catch (err) {
      fallbackReason = `OSRM unreachable: ${err instanceof Error ? err.message : String(err)}`;
      logger.warn('OSRM calculation fell back to road-factor Haversine estimate', {
        reason: fallbackReason,
      });
    } finally {
      clearTimeout(timer);
    }
  } else {
    fallbackReason =
      'OSRM_BASE_URL is not configured in backend environment; using 1.24x Indian highway road-factor estimate.';
  }

  // Deterministic road-distance estimate (never hardcodes the public OSRM demo server)
  const ROAD_CURVINESS_FACTOR = 1.24;
  const AVG_HEAVY_TRUCK_KMPH = 46;
  const legs: CalculatedRouteLeg[] = [];
  let totalKm = 0;
  let totalMin = 0;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const straightKm = haversineDistanceKm(a.lat, a.lng, b.lat, b.lng);
    const estKm = Math.round(straightKm * ROAD_CURVINESS_FACTOR * 100) / 100;
    const estMin = Math.max(5, Math.round((estKm / AVG_HEAVY_TRUCK_KMPH) * 60));
    legs.push({
      from: a.label,
      to: b.label,
      distanceKm: estKm,
      durationMin: estMin,
    });
    totalKm += estKm;
    totalMin += estMin;
  }

  return {
    provider: 'haversine_road_estimate',
    osrmConfigured: Boolean(parsedOsrm),
    osrmFallbackReason: fallbackReason,
    waypoints,
    totalKm: Math.round(totalKm * 100) / 100,
    durationMin: totalMin,
    legCount: legs.length,
    polyline: encodePolyline(waypoints),
    legs,
    calculatedAt: new Date().toISOString(),
  };
}

export async function savePlannedRouteToLr(
  companyId: number,
  lrId: number,
  route: CalculatedRouteResult
) {
  const [updated] = await db
    .update(lrs)
    .set({
      plannedKm: route.totalKm.toFixed(2),
      plannedWaypoints: route.waypoints,
      plannedPolyline: route.polyline,
      plannedRouteSummary: {
        provider: route.provider,
        totalKm: route.totalKm,
        durationMin: route.durationMin,
        legCount: route.legCount,
        calculatedAt: route.calculatedAt,
        legs: route.legs,
      },
      updatedAt: new Date(),
    })
    .where(and(eq(lrs.id, lrId), eq(lrs.companyId, companyId)))
    .returning();

  return updated || null;
}
