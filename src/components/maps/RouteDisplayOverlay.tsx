import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { notifyIfMapsQuotaError } from '../../lib/maps-quota';
import type { TripRouteMode } from '../../shared/route-planner-types';

export type RouteLegStyle = 'loaded' | 'empty_return' | 'backload_return';

export type RouteInputEndpoint =
  | { kind: 'place'; label: string; location: google.maps.LatLngLiteral }
  | { kind: 'text'; label: string; query: string };

export interface RouteStopOverlayItem {
  id: string;
  label: string;
  endpoint: RouteInputEndpoint;
  /** Style of the leg ARRIVING at this stop (ignored for stop index 0) */
  legStyle?: RouteLegStyle;
  /** Convenience boolean (if legStyle omitted: true -> empty_return, false -> loaded) */
  isEmptyReturn?: boolean;
}

export interface ComputedRouteLegSummary {
  index: number;
  fromLabel: string;
  toLabel: string;
  distanceMeters: number;
  distanceKm: number;
  durationMillis: number | null;
  durationText: string;
  legStyle: RouteLegStyle;
  isEmptyReturn: boolean;
}

export interface ComputedRouteSummary {
  // Backward-compatible totals (represent full trip across all legs)
  distanceMeters: number;
  distanceKm: number;
  durationMillis: number | null;
  durationText: string;
  // Detailed onward/loaded vs return breakdown
  loadedDistanceMeters: number;
  loadedDistanceKm: number;
  loadedDurationMillis: number | null;
  loadedDurationText: string;
  returnDistanceMeters: number;
  returnDistanceKm: number;
  returnDurationMillis: number | null;
  returnDurationText: string;
  emptyDistanceKm: number;
  backloadDistanceKm: number;
  totalDistanceKm: number;
  totalDurationMillis: number | null;
  totalDurationText: string;
  originPoint: google.maps.LatLngLiteral | null;
  destinationPoint: google.maps.LatLngLiteral | null;
  returnPoint: google.maps.LatLngLiteral | null;
  // Multi-stop leg & point details
  legs: ComputedRouteLegSummary[];
  stopPoints: Array<google.maps.LatLngLiteral | null>;
}

interface RouteDisplayOverlayProps {
  /** Preferred: ordered list of 2..N stops (supports unlimited stops via automatic batching) */
  stops?: RouteStopOverlayItem[];
  /** Backward-compatible 2/3-stop props */
  origin?: RouteInputEndpoint | null;
  destination?: RouteInputEndpoint | null;
  returnEndpoint?: RouteInputEndpoint | null;
  tripMode?: TripRouteMode;
  onRouteComputed?: (summary: ComputedRouteSummary | null) => void;
  onRouteLoadingChange?: (loading: boolean) => void;
  onRouteError?: (message: string | null) => void;
}

type ComputeRoutesResult = Awaited<ReturnType<typeof google.maps.routes.Route.computeRoutes>>;

interface LegBatchPlan {
  legStyle: RouteLegStyle;
  stopIndices: number[]; // indices into effectiveStops (length >= 2, max 27 -> max 25 intermediates)
}

interface BatchComputeOutput {
  batch: LegBatchPlan;
  route: NonNullable<ComputeRoutesResult['routes']>[number] | null;
  resolvedCoords: Record<number, google.maps.LatLngLiteral>;
}

interface MarkerRenderItem {
  key: string;
  stopIndex: number;
  glyphText: string;
  title: string;
  subtitle: string;
  position: google.maps.LatLngLiteral;
  pinBg: string;
  pinBorder: string;
  detailLines: string[];
}

const MAX_INTERMEDIATES_PER_REQUEST = 25;
const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

export function formatRouteDuration(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return 'N/A';
  const totalMinutes = Math.round(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
}

function serializeEndpoint(ep: RouteInputEndpoint | null | undefined): string {
  if (!ep) return '';
  if (ep.kind === 'place') {
    return `p:${ep.location.lat.toFixed(5)},${ep.location.lng.toFixed(5)}`;
  }
  return `t:${ep.query.trim().toLowerCase()}`;
}

function getStopLegStyle(stop: RouteStopOverlayItem): RouteLegStyle {
  if (stop.legStyle) return stop.legStyle;
  return stop.isEmptyReturn ? 'empty_return' : 'loaded';
}

function approxDistanceBetweenPointsKm(
  a: google.maps.LatLngLiteral | null,
  b: google.maps.LatLngLiteral | null
): number {
  if (!a || !b) return 999;
  const dLat = (a.lat - b.lat) * 111;
  const dLng = (a.lng - b.lng) * 111 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

function buildLegBatches(stops: RouteStopOverlayItem[]): LegBatchPlan[] {
  if (stops.length < 2) return [];
  const rawBatches: LegBatchPlan[] = [];

  for (let i = 0; i < stops.length - 1; i++) {
    const legStyle = getStopLegStyle(stops[i + 1]);
    const current = rawBatches[rawBatches.length - 1];
    // Continue same batch if same style AND adding this stop keeps intermediates <= 25 (stopIndices.length <= 27)
    if (
      current &&
      current.legStyle === legStyle &&
      current.stopIndices.length < MAX_INTERMEDIATES_PER_REQUEST + 2
    ) {
      current.stopIndices.push(i + 1);
    } else {
      rawBatches.push({
        legStyle,
        stopIndices: [i, i + 1],
      });
    }
  }

  return rawBatches;
}

function StopMarkerWithInfo({
  item,
  isOpen,
  onSelect,
  onClose,
}: {
  item: MarkerRenderItem;
  isOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={item.position}
        title={item.title}
        onClick={onSelect}
      >
        <Pin
          background={item.pinBg}
          borderColor={item.pinBorder}
          glyphColor="#ffffff"
          glyphText={item.glyphText}
        />
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={270} onCloseClick={onClose}>
          <div className="text-xs text-slate-800 space-y-1 p-0.5">
            <div className="font-semibold text-slate-900">{item.subtitle}</div>
            <div className="font-medium text-slate-800">{item.title}</div>
            {item.detailLines.map((line, idx) => (
              <div key={idx} className="text-[11px] text-slate-600 font-mono tabular-nums">
                {line}
              </div>
            ))}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export function RouteDisplayOverlay({
  stops,
  origin = null,
  destination = null,
  returnEndpoint = null,
  tripMode = 'round_trip',
  onRouteComputed,
  onRouteLoadingChange,
  onRouteError,
}: RouteDisplayOverlayProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const placesLib = useMapsLibrary('places');

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const placeCacheRef = useRef<Record<string, google.maps.LatLngLiteral>>({});
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: Promise<BatchComputeOutput[]>;
  } | null>(null);

  // Store callback refs so parent re-renders never re-trigger computeRoutes
  const onComputedRef = useRef(onRouteComputed);
  const onLoadingRef = useRef(onRouteLoadingChange);
  const onErrorRef = useRef(onRouteError);
  useEffect(() => {
    onComputedRef.current = onRouteComputed;
    onLoadingRef.current = onRouteLoadingChange;
    onErrorRef.current = onRouteError;
  });

  // Normalize props into a single ordered stops array
  const effectiveStops: RouteStopOverlayItem[] = useMemo(() => {
    if (stops && stops.length >= 2) {
      return stops.filter((s) => Boolean(serializeEndpoint(s.endpoint)));
    }
    if (!origin || !destination) return [];
    const list: RouteStopOverlayItem[] = [
      { id: 'origin', label: origin.label, endpoint: origin, legStyle: 'loaded' },
      { id: 'destination', label: destination.label, endpoint: destination, legStyle: 'loaded' },
    ];
    if (tripMode !== 'one_way') {
      const retEp = returnEndpoint || origin;
      list.push({
        id: 'return',
        label: retEp.label,
        endpoint: retEp,
        legStyle: tripMode === 'backload_return' ? 'backload_return' : 'empty_return',
      });
    }
    return list;
  }, [stops, origin, destination, returnEndpoint, tripMode]);

  // Keep latest stops in a ref so the effect depends ONLY on the primitive requestKey
  const effectiveStopsRef = useRef<RouteStopOverlayItem[]>(effectiveStops);
  effectiveStopsRef.current = effectiveStops;

  const requestKey = useMemo(() => {
    if (effectiveStops.length < 2) return '';
    return effectiveStops
      .map((s, idx) => `${idx}:${serializeEndpoint(s.endpoint)}:${getStopLegStyle(s)}`)
      .join('=>');
  }, [effectiveStops]);

  const [markers, setMarkers] = useState<MarkerRenderItem[]>([]);
  const [openMarkerKey, setOpenMarkerKey] = useState<string | null>(null);

  const clearPolylines = () => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];
  };

  useEffect(() => {
    if (!routesLib || !map || !requestKey) {
      clearPolylines();
      setMarkers([]);
      return;
    }

    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    const activeStops = effectiveStopsRef.current;
    if (activeStops.length < 2) {
      clearPolylines();
      setMarkers([]);
      return;
    }

    let cancelled = false;
    const reusesInFlight = inFlightRef.current?.key === requestKey;
    let activePromise: Promise<BatchComputeOutput[]>;

    const resolveTextViaPlaces = async (
      query: string
    ): Promise<google.maps.LatLngLiteral | null> => {
      const cacheKey = query.trim().toLowerCase();
      if (!cacheKey) return null;
      if (placeCacheRef.current[cacheKey]) {
        return placeCacheRef.current[cacheKey];
      }
      if (!placesLib) return null;
      try {
        const { places } = await placesLib.Place.searchByText({
          textQuery: query,
          region: 'IN',
          language: 'en',
          maxResultCount: 1,
          fields: ['location', 'displayName'],
        });
        const loc = places?.[0]?.location;
        if (loc) {
          const coords = { lat: loc.lat(), lng: loc.lng() };
          placeCacheRef.current[cacheKey] = coords;
          return coords;
        }
      } catch {
        // Silently allow outer error handler to surface message if needed
      }
      return null;
    };

    const getEndpointInput = (
      ep: RouteInputEndpoint,
      resolved?: google.maps.LatLngLiteral
    ): string | google.maps.LatLngLiteral => {
      if (resolved) return resolved;
      if (ep.kind === 'place') return ep.location;
      const cached = placeCacheRef.current[ep.query.trim().toLowerCase()];
      if (cached) return cached;
      return ep.query.trim();
    };

    const computeSingleBatch = async (batch: LegBatchPlan): Promise<BatchComputeOutput> => {
      const resolvedCoords: Record<number, google.maps.LatLngLiteral> = {};

      const buildRequest = (useResolved: boolean): google.maps.routes.ComputeRoutesRequest => {
        const startIdx = batch.stopIndices[0];
        const endIdx = batch.stopIndices[batch.stopIndices.length - 1];
        const midIndices = batch.stopIndices.slice(1, -1);

        const req: google.maps.routes.ComputeRoutesRequest = {
          origin: getEndpointInput(
            activeStops[startIdx].endpoint,
            useResolved ? resolvedCoords[startIdx] : undefined
          ),
          destination: getEndpointInput(
            activeStops[endIdx].endpoint,
            useResolved ? resolvedCoords[endIdx] : undefined
          ),
          travelMode: 'DRIVING',
          region: 'IN',
          language: 'en',
          fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs', 'localizedValues'],
          internalUsageAttributionIds: ATTRIBUTION_IDS,
        };

        if (midIndices.length > 0) {
          req.intermediates = midIndices.map((idx) => ({
            location: getEndpointInput(
              activeStops[idx].endpoint,
              useResolved ? resolvedCoords[idx] : undefined
            ),
          }));
        }

        return req;
      };

      try {
        const firstTry = await routesLib.Route.computeRoutes(buildRequest(false));
        if (firstTry?.routes?.[0]) {
          return { batch, route: firstTry.routes[0], resolvedCoords };
        }
      } catch (err) {
        // If quota error, rethrow immediately (never retry on quota)
        if (notifyIfMapsQuotaError(err)) {
          throw err;
        }
      }

      // One-time fallback: resolve text stops inside India via Places searchByText
      let resolvedAny = false;
      for (const stopIdx of batch.stopIndices) {
        const ep = activeStops[stopIdx].endpoint;
        if (ep.kind === 'text') {
          const coords = await resolveTextViaPlaces(ep.query);
          if (coords) {
            resolvedCoords[stopIdx] = coords;
            resolvedAny = true;
          }
        }
      }

      if (resolvedAny) {
        const secondTry = await routesLib.Route.computeRoutes(buildRequest(true));
        if (secondTry?.routes?.[0]) {
          return { batch, route: secondTry.routes[0], resolvedCoords };
        }
      }

      return { batch, route: null, resolvedCoords };
    };

    if (reusesInFlight && inFlightRef.current) {
      activePromise = inFlightRef.current.promise;
    } else {
      clearPolylines();
      lastFetchedKeyRef.current = null;
      onLoadingRef.current?.(true);
      onErrorRef.current?.(null);

      const batches = buildLegBatches(activeStops);
      activePromise = Promise.all(batches.map((b) => computeSingleBatch(b)));
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then((results) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        onLoadingRef.current?.(false);

        const validResults = results.filter((r) => Boolean(r.route));
        if (validResults.length === 0) {
          setMarkers([]);
          onComputedRef.current?.(null);
          onErrorRef.current?.(
            'No driving route found between these stations. Try picking a station from the dropdown or enter KM manually below.'
          );
          return;
        }

        const newPolylines: google.maps.Polyline[] = [];
        let combinedBounds: google.maps.LatLngBounds | null = null;
        const stopPoints: Array<google.maps.LatLngLiteral | null> = activeStops.map((s) =>
          s.endpoint.kind === 'place' ? s.endpoint.location : null
        );
        const legSummaries: ComputedRouteLegSummary[] = [];

        results.forEach(({ batch, route, resolvedCoords }) => {
          Object.entries(resolvedCoords).forEach(([idxStr, coords]) => {
            stopPoints[Number(idxStr)] = coords;
          });

          if (!route) return;

          // Draw polylines styled by loaded vs empty_return vs backload_return
          const batchPolys = route.createPolylines();
          batchPolys.forEach((polyline: google.maps.Polyline) => {
            if (batch.legStyle === 'loaded') {
              polyline.setOptions({
                strokeColor: '#1d4ed8',
                strokeOpacity: 0.92,
                strokeWeight: 5,
                zIndex: 2,
              });
            } else {
              const dashColor = batch.legStyle === 'backload_return' ? '#059669' : '#d97706';
              polyline.setOptions({
                strokeOpacity: 0,
                strokeWeight: 4,
                zIndex: 3,
                icons: [
                  {
                    icon: {
                      path: 'M 0,-1 0,1',
                      strokeOpacity: 0.95,
                      strokeColor: dashColor,
                      scale: 3.4,
                    },
                    offset: '0',
                    repeat: '16px',
                  },
                ],
              });
            }
            polyline.setMap(map);
            newPolylines.push(polyline);
          });

          if (route.viewport) {
            if (!combinedBounds) {
              combinedBounds = new google.maps.LatLngBounds(
                route.viewport.getSouthWest(),
                route.viewport.getNorthEast()
              );
            } else {
              combinedBounds.union(route.viewport);
            }
          }

          const routeLegs = route.legs || [];
          for (let j = 0; j < batch.stopIndices.length - 1; j++) {
            const fromIdx = batch.stopIndices[j];
            const toIdx = batch.stopIndices[j + 1];
            const gLeg = routeLegs[j];

            if (gLeg?.startLocation && !stopPoints[fromIdx]) {
              stopPoints[fromIdx] = {
                lat: gLeg.startLocation.lat,
                lng: gLeg.startLocation.lng,
              };
            }
            if (gLeg?.endLocation) {
              stopPoints[toIdx] = {
                lat: gLeg.endLocation.lat,
                lng: gLeg.endLocation.lng,
              };
            }

            const distMeters = Number(
              gLeg?.distanceMeters ?? (routeLegs.length === 1 ? route.distanceMeters : 0) ?? 0
            );
            const durMs =
              gLeg?.durationMillis ?? (routeLegs.length === 1 ? route.durationMillis : null) ?? null;

            legSummaries.push({
              index: fromIdx,
              fromLabel: activeStops[fromIdx].label,
              toLabel: activeStops[toIdx].label,
              distanceMeters: distMeters,
              distanceKm: Math.round(distMeters / 1000),
              durationMillis: durMs,
              durationText: formatRouteDuration(durMs),
              legStyle: batch.legStyle,
              isEmptyReturn: batch.legStyle === 'empty_return',
            });
          }
        });

        polylinesRef.current = newPolylines;
        if (combinedBounds) {
          map.fitBounds(combinedBounds, 52);
        }

        // Aggregate loaded vs return totals
        let loadedDistanceMeters = 0;
        let loadedDurationMillis = 0;
        let hasLoadedDur = false;
        let returnDistanceMeters = 0;
        let returnDurationMillis = 0;
        let hasReturnDur = false;
        let emptyDistanceMeters = 0;
        let backloadDistanceMeters = 0;

        legSummaries.forEach((leg) => {
          if (leg.legStyle === 'loaded') {
            loadedDistanceMeters += leg.distanceMeters;
            if (leg.durationMillis !== null) {
              loadedDurationMillis += leg.durationMillis;
              hasLoadedDur = true;
            }
          } else {
            returnDistanceMeters += leg.distanceMeters;
            if (leg.legStyle === 'empty_return') {
              emptyDistanceMeters += leg.distanceMeters;
            } else {
              backloadDistanceMeters += leg.distanceMeters;
            }
            if (leg.durationMillis !== null) {
              returnDurationMillis += leg.durationMillis;
              hasReturnDur = true;
            }
          }
        });

        const loadedDistanceKm = Math.round(loadedDistanceMeters / 1000);
        const returnDistanceKm = Math.round(returnDistanceMeters / 1000);
        const emptyDistanceKm = Math.round(emptyDistanceMeters / 1000);
        const backloadDistanceKm = Math.round(backloadDistanceMeters / 1000);
        const totalDistanceMeters = loadedDistanceMeters + returnDistanceMeters;
        const totalDistanceKm = loadedDistanceKm + returnDistanceKm;
        const totalDurationMillis =
          hasLoadedDur || hasReturnDur
            ? (hasLoadedDur ? loadedDurationMillis : 0) + (hasReturnDur ? returnDurationMillis : 0)
            : null;

        const loadedDurationText = hasLoadedDur ? formatRouteDuration(loadedDurationMillis) : 'N/A';
        const returnDurationText = hasReturnDur ? formatRouteDuration(returnDurationMillis) : '0 min';
        const totalDurationText = formatRouteDuration(totalDurationMillis);

        // Determine if final stop loops back to Stop 1 (origin)
        const firstPoint = stopPoints[0];
        const lastIdx = activeStops.length - 1;
        const lastPoint = stopPoints[lastIdx];
        const loopsBackToOrigin =
          activeStops.length >= 3 &&
          approxDistanceBetweenPointsKm(firstPoint, lastPoint) <= 1.5;

        // Build numbered pins for each unique stop
        const builtMarkers: MarkerRenderItem[] = [];
        let cumulativeKm = 0;
        activeStops.forEach((stop, idx) => {
          const pt = stopPoints[idx];
          if (!pt) return;
          if (idx > 0) {
            const incomingLeg = legSummaries.find((l) => l.index === idx - 1);
            if (incomingLeg) cumulativeKm += incomingLeg.distanceKm;
          }
          // Skip overlapping pin at final stop if it returns to Stop 1
          if (loopsBackToOrigin && idx === lastIdx) return;

          const incomingLeg = idx > 0 ? legSummaries.find((l) => l.index === idx - 1) : null;
          const style = getStopLegStyle(stop);
          let pinBg = '#1d4ed8';
          let pinBorder = '#1e40af';
          let subtitle = `Stop ${idx + 1}`;

          if (idx === 0) {
            pinBg = '#0f766e';
            pinBorder = '#115e59';
            subtitle = loopsBackToOrigin
              ? `Stop 1 & ${activeStops.length} · Origin & Return`
              : 'Stop 1 · Loading Origin';
          } else if (idx === lastIdx) {
            if (style === 'empty_return') {
              pinBg = '#d97706';
              pinBorder = '#b45309';
              subtitle = `Stop ${idx + 1} · Empty Return Station`;
            } else if (style === 'backload_return') {
              pinBg = '#059669';
              pinBorder = '#047857';
              subtitle = `Stop ${idx + 1} · Backload Return Station`;
            } else {
              pinBg = '#b91c1c';
              pinBorder = '#991b1b';
              subtitle = `Stop ${idx + 1} · Final Destination`;
            }
          } else if (style === 'empty_return') {
            pinBg = '#d97706';
            pinBorder = '#b45309';
            subtitle = `Stop ${idx + 1} · Empty Transit Stop`;
          } else {
            subtitle = `Stop ${idx + 1} · Via / Unloading Stop`;
          }

          const detailLines: string[] = [];
          if (idx === 0) {
            if (legSummaries[0]) {
              detailLines.push(
                `Leg 1: ${legSummaries[0].distanceKm.toLocaleString('en-IN')} km · ${legSummaries[0].durationText}`
              );
            }
            if (loopsBackToOrigin) {
              detailLines.push(
                `Full Loop (${legSummaries.length} legs): ${totalDistanceKm.toLocaleString('en-IN')} km · ${totalDurationText}`
              );
            }
          } else if (incomingLeg) {
            detailLines.push(
              `Leg ${idx}: ${incomingLeg.distanceKm.toLocaleString('en-IN')} km · ${incomingLeg.durationText} (${
                incomingLeg.isEmptyReturn ? 'Empty' : 'Loaded'
              })`
            );
            detailLines.push(`Cumulative: ${cumulativeKm.toLocaleString('en-IN')} km`);
          }

          builtMarkers.push({
            key: `${stop.id}-${idx}`,
            stopIndex: idx,
            glyphText: String(idx + 1),
            title: stop.label,
            subtitle,
            position: pt,
            pinBg,
            pinBorder,
            detailLines,
          });
        });

        setMarkers(builtMarkers);
        setOpenMarkerKey(null);

        if (validResults.length < results.length) {
          onErrorRef.current?.(
            'Some legs could not be routed automatically. Check stop names or adjust KM manually below.'
          );
        }

        // Primary unloading destination point (Stop 2 if loop or last stop)
        const primaryDestPoint =
          stopPoints[1] || stopPoints[lastIdx] || null;
        const primaryReturnPoint =
          activeStops.length >= 3 ? stopPoints[lastIdx] : null;

        onComputedRef.current?.({
          distanceMeters: totalDistanceMeters,
          distanceKm: totalDistanceKm,
          durationMillis: totalDurationMillis,
          durationText: totalDurationText,
          loadedDistanceMeters,
          loadedDistanceKm,
          loadedDurationMillis: hasLoadedDur ? loadedDurationMillis : null,
          loadedDurationText,
          returnDistanceMeters,
          returnDistanceKm,
          returnDurationMillis: hasReturnDur ? returnDurationMillis : null,
          returnDurationText,
          emptyDistanceKm,
          backloadDistanceKm,
          totalDistanceKm,
          totalDurationMillis,
          totalDurationText,
          originPoint: firstPoint,
          destinationPoint: primaryDestPoint,
          returnPoint: primaryReturnPoint,
          legs: legSummaries,
          stopPoints,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Keep lastFetchedKeyRef latched — NEVER auto-retry inside catch
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        onLoadingRef.current?.(false);
        const isQuota = notifyIfMapsQuotaError(err);
        setMarkers([]);
        onComputedRef.current?.(null);
        onErrorRef.current?.(
          isQuota
            ? 'Google Maps routing quota reached. You can still enter KM manually for Fuel, Toll & Trip Budget calculations.'
            : 'Unable to calculate live road route between these stops. Check station names or enter KM manually below.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, placesLib, map, requestKey]);

  // Clean up polylines on unmount
  useEffect(() => {
    return () => {
      clearPolylines();
    };
  }, []);

  return (
    <>
      {markers.map((item) => (
        <StopMarkerWithInfo
          key={item.key}
          item={item}
          isOpen={openMarkerKey === item.key}
          onSelect={() => setOpenMarkerKey(item.key)}
          onClose={() => setOpenMarkerKey(null)}
        />
      ))}
    </>
  );
}
