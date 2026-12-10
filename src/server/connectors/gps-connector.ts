import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  gpsDailyRollups,
  gpsPositions,
  integrationConfigs,
  integrationSyncLogs,
  lrs,
  vehicles,
} from '../../db/schema.ts';
import {
  geocodeIndianLocation,
  haversineDistanceKm,
} from '../osm-routing-service.ts';
import { logger } from '../logger.ts';
import {
  ConnectorEnvReadiness,
  GpsPositionInput,
  GpsProviderAdapter,
} from './types.ts';

export function getGpsEnvReadiness(): ConnectorEnvReadiness {
  const required = ['GPS_PROVIDER_API_URL', 'GPS_PROVIDER_API_KEY'];
  const configuredEnvVars = required.filter((k) => Boolean((process.env[k] || '').trim()));
  const missingEnvVars = required.filter((k) => !(process.env[k] || '').trim());
  return {
    providerType: 'gps',
    liveReady: missingEnvVars.length === 0,
    configuredEnvVars,
    missingEnvVars,
    securityNotes:
      'Keep GPS API keys strictly in backend environment variables (GPS_PROVIDER_API_URL, GPS_PROVIDER_API_KEY). Use explicit MOCK mode for end-to-end testing until live provider docs & credentials are onboarded.',
  };
}

export class MockGpsProviderAdapter implements GpsProviderAdapter {
  readonly providerName = 'Mock GPS Simulator (Explicit MOCK Mode)';
  readonly mode = 'MOCK' as const;

  getReadiness(): ConnectorEnvReadiness {
    return getGpsEnvReadiness();
  }

  async fetchPositionsForCompany(params: {
    companyId: number;
    vehicleId?: number;
    lrId?: number;
    injectDeviationKm?: number;
    extraDistanceFactor?: number;
  }): Promise<GpsPositionInput[]> {
    // Find target LRs (either specified lrId, or active/recent LRs for vehicle/company)
    const targetLrs = params.lrId
      ? await db
          .select()
          .from(lrs)
          .where(and(eq(lrs.companyId, params.companyId), eq(lrs.id, params.lrId)))
          .limit(1)
      : await db
          .select()
          .from(lrs)
          .where(
            params.vehicleId
              ? and(eq(lrs.companyId, params.companyId), eq(lrs.vehicleId, params.vehicleId))
              : eq(lrs.companyId, params.companyId)
          )
          .orderBy(desc(lrs.lrDate), desc(lrs.id))
          .limit(3);

    const results: GpsPositionInput[] = [];
    const deviationKm = params.injectDeviationKm ?? 0;

    for (const lr of targetLrs) {
      let startPt: { lat: number; lng: number; label: string } | null = null;
      let endPt: { lat: number; lng: number; label: string } | null = null;

      if (Array.isArray(lr.plannedWaypoints) && lr.plannedWaypoints.length >= 2) {
        const first = lr.plannedWaypoints[0];
        const last = lr.plannedWaypoints[lr.plannedWaypoints.length - 1];
        startPt = { lat: Number(first.lat), lng: Number(first.lng), label: first.label };
        endPt = { lat: Number(last.lat), lng: Number(last.lng), label: last.label };
      } else {
        const g1 = await geocodeIndianLocation(lr.loadingStation, { bypassNetwork: true });
        const g2 = await geocodeIndianLocation(lr.destinationStation, { bypassNetwork: true });
        startPt = g1
          ? { lat: g1.lat, lng: g1.lng, label: lr.loadingStation }
          : { lat: 18.9499, lng: 72.9512, label: lr.loadingStation };
        endPt = g2
          ? { lat: g2.lat, lng: g2.lng, label: lr.destinationStation }
          : { lat: 18.7606, lng: 73.8636, label: lr.destinationStation };
      }

      const baseDate = new Date(`${lr.lrDate}T08:00:00+05:30`);
      const tripStartMs = Number.isNaN(baseDate.getTime()) ? Date.now() - 6 * 3600_000 : baseDate.getTime();
      const plannedKm =
        Number(lr.plannedKm || 0) > 0
          ? Number(lr.plannedKm)
          : Math.max(
              40,
              Math.round(haversineDistanceKm(startPt.lat, startPt.lng, endPt.lat, endPt.lng) * 1.24)
            );
      const distanceFactor = params.extraDistanceFactor ?? 1.03;
      const simulatedTotalKm = Math.round(plannedKm * distanceFactor * 100) / 100;
      const driveMinutes = Math.max(60, Math.round((simulatedTotalKm / 48) * 60));
      const baseOdo = 140000 + lr.vehicleId * 1250;

      // 1. Loading geofence enter & exit (45 min loading wait)
      const loadEnter = new Date(tripStartMs);
      const loadExit = new Date(tripStartMs + 45 * 60_000);
      results.push({
        vehicleId: lr.vehicleId,
        lrId: lr.id,
        externalEventId: `MOCK-GPS-${lr.id}-01-LOAD-ENTER`,
        latitude: startPt.lat,
        longitude: startPt.lng,
        speedKmph: 0,
        ignitionOn: false,
        heading: 0,
        odometerKm: baseOdo,
        eventType: 'geofence_enter',
        geofenceName: startPt.label,
        geofenceType: 'loading',
        waitingMinutes: 0,
        recordedAt: loadEnter,
        sourceMode: 'MOCK',
        rawPayload: { simulated: true, lrNumber: lr.lrNumber, phase: 'loading_arrival' },
      });
      results.push({
        vehicleId: lr.vehicleId,
        lrId: lr.id,
        externalEventId: `MOCK-GPS-${lr.id}-02-LOAD-EXIT`,
        latitude: startPt.lat,
        longitude: startPt.lng,
        speedKmph: 18,
        ignitionOn: true,
        heading: 90,
        odometerKm: baseOdo,
        eventType: 'geofence_exit',
        geofenceName: startPt.label,
        geofenceType: 'loading',
        waitingMinutes: 45,
        recordedAt: loadExit,
        sourceMode: 'MOCK',
        rawPayload: { simulated: true, lrNumber: lr.lrNumber, phase: 'loading_departure' },
      });

      // 2. Trip Start + 5 highway pings along route (optionally injecting route deviation on midpoint)
      const steps = 6;
      for (let i = 1; i <= steps; i++) {
        const frac = i / (steps + 1);
        let lat = startPt.lat + (endPt.lat - startPt.lat) * frac;
        let lng = startPt.lng + (endPt.lng - startPt.lng) * frac;
        if (deviationKm > 0 && i === 3) {
          // Shift latitude north by ~deviationKm (1 deg lat ≈ 111.32 km)
          lat += deviationKm / 111.32;
        }
        const pingTime = new Date(loadExit.getTime() + Math.round(driveMinutes * frac) * 60_000);
        const odo = Math.round((baseOdo + simulatedTotalKm * frac) * 100) / 100;
        results.push({
          vehicleId: lr.vehicleId,
          lrId: lr.id,
          externalEventId: `MOCK-GPS-${lr.id}-03-PING-${i}`,
          latitude: Number(lat.toFixed(6)),
          longitude: Number(lng.toFixed(6)),
          speedKmph: i === 1 ? 38 : 54,
          ignitionOn: true,
          heading: 110,
          odometerKm: odo,
          eventType: i === 1 ? 'start' : 'ping',
          geofenceName: null,
          geofenceType: null,
          waitingMinutes: 0,
          recordedAt: pingTime,
          sourceMode: 'MOCK',
          rawPayload: {
            simulated: true,
            lrNumber: lr.lrNumber,
            progressPct: Math.round(frac * 100),
            injectedDeviationKm: i === 3 ? deviationKm : 0,
          },
        });
      }

      // 3. Unloading geofence arrival, 60 min unloading wait, and stop
      const unloadEnter = new Date(loadExit.getTime() + driveMinutes * 60_000);
      const unloadExit = new Date(unloadEnter.getTime() + 60 * 60_000);
      results.push({
        vehicleId: lr.vehicleId,
        lrId: lr.id,
        externalEventId: `MOCK-GPS-${lr.id}-04-UNLOAD-ENTER`,
        latitude: endPt.lat,
        longitude: endPt.lng,
        speedKmph: 0,
        ignitionOn: false,
        heading: 110,
        odometerKm: Math.round((baseOdo + simulatedTotalKm) * 100) / 100,
        eventType: 'geofence_enter',
        geofenceName: endPt.label,
        geofenceType: 'unloading',
        waitingMinutes: 0,
        recordedAt: unloadEnter,
        sourceMode: 'MOCK',
        rawPayload: { simulated: true, lrNumber: lr.lrNumber, phase: 'unloading_arrival' },
      });
      results.push({
        vehicleId: lr.vehicleId,
        lrId: lr.id,
        externalEventId: `MOCK-GPS-${lr.id}-05-STOP`,
        latitude: endPt.lat,
        longitude: endPt.lng,
        speedKmph: 0,
        ignitionOn: false,
        heading: 110,
        odometerKm: Math.round((baseOdo + simulatedTotalKm) * 100) / 100,
        eventType: 'stop',
        geofenceName: endPt.label,
        geofenceType: 'unloading',
        waitingMinutes: 60,
        recordedAt: unloadExit,
        sourceMode: 'MOCK',
        rawPayload: { simulated: true, lrNumber: lr.lrNumber, phase: 'trip_completed' },
      });
    }

    return results;
  }
}

export class LiveGpsProviderAdapter implements GpsProviderAdapter {
  readonly providerName = process.env.GPS_PROVIDER_NAME || 'Live GPS Provider (Not Yet Onboarded)';
  readonly mode = 'LIVE' as const;

  getReadiness(): ConnectorEnvReadiness {
    return getGpsEnvReadiness();
  }

  async fetchPositionsForCompany(): Promise<GpsPositionInput[]> {
    const readiness = this.getReadiness();
    if (!readiness.liveReady) {
      throw new Error(
        `Live GPS API credentials are not configured (missing: ${readiness.missingEnvVars.join(', ')}). Switch GPS connector to MOCK mode for testing or configure official vendor credentials in backend .env.`
      );
    }
    throw new Error(
      'Live GPS vendor response mapper is intentionally not fabricated. Plug your official GPS provider endpoint payload schema into LiveGpsProviderAdapter.fetchPositionsForCompany once vendor API documentation is supplied.'
    );
  }
}

export async function runCompanyGpsSync(params: {
  companyId: number;
  modeOverride?: 'MOCK' | 'LIVE';
  triggerType?: 'manual' | 'scheduled_poll' | 'mock_simulation';
  vehicleId?: number;
  lrId?: number;
  injectDeviationKm?: number;
  extraDistanceFactor?: number;
  userId?: number | null;
}) {
  const [cfg] = await db
    .select()
    .from(integrationConfigs)
    .where(
      and(
        eq(integrationConfigs.companyId, params.companyId),
        eq(integrationConfigs.providerType, 'gps')
      )
    )
    .limit(1);

  const effectiveMode: 'MOCK' | 'LIVE' =
    params.modeOverride || (cfg?.mode === 'LIVE' ? 'LIVE' : 'MOCK');
  const adapter: GpsProviderAdapter =
    effectiveMode === 'LIVE' ? new LiveGpsProviderAdapter() : new MockGpsProviderAdapter();

  const startedAt = new Date();
  let fetchedCount = 0;
  let importedCount = 0;
  let duplicateCount = 0;
  let status: 'success' | 'failed' = 'success';
  let errorMessage: string | null = null;

  try {
    const positions = await adapter.fetchPositionsForCompany({
      companyId: params.companyId,
      vehicleId: params.vehicleId,
      lrId: params.lrId,
      injectDeviationKm: params.injectDeviationKm,
      extraDistanceFactor: params.extraDistanceFactor,
    });
    fetchedCount = positions.length;

    await db.transaction(async (tx) => {
      const touchedVehicleDates = new Set<string>();
      const touchedLrIds = new Set<number>();

      for (const p of positions) {
        const inserted = await tx
          .insert(gpsPositions)
          .values({
            companyId: params.companyId,
            vehicleId: p.vehicleId,
            lrId: p.lrId ?? null,
            externalEventId: p.externalEventId,
            latitude: p.latitude.toFixed(6),
            longitude: p.longitude.toFixed(6),
            speedKmph: p.speedKmph.toFixed(2),
            ignitionOn: p.ignitionOn,
            heading: p.heading ?? 0,
            odometerKm:
              p.odometerKm !== undefined && p.odometerKm !== null
                ? p.odometerKm.toFixed(2)
                : null,
            eventType: p.eventType,
            geofenceName: p.geofenceName ?? null,
            geofenceType: p.geofenceType ?? null,
            waitingMinutes: p.waitingMinutes ?? 0,
            recordedAt: p.recordedAt,
            sourceMode: p.sourceMode,
            rawPayload: p.rawPayload ?? null,
          })
          .onConflictDoNothing()
          .returning({ id: gpsPositions.id });

        if (inserted.length > 0) {
          importedCount++;
        } else {
          duplicateCount++;
        }

        const dateStr = p.recordedAt.toISOString().slice(0, 10);
        touchedVehicleDates.add(`${p.vehicleId}::${dateStr}`);
        if (p.lrId) touchedLrIds.add(p.lrId);
      }

      // Recompute daily km & waiting rollups for touched (vehicleId, date)
      for (const key of touchedVehicleDates) {
        const [vehIdStr, rollupDate] = key.split('::');
        const vehicleId = Number(vehIdStr);
        const dayPositions = await tx
          .select()
          .from(gpsPositions)
          .where(
            and(
              eq(gpsPositions.companyId, params.companyId),
              eq(gpsPositions.vehicleId, vehicleId)
            )
          );
        const sameDay = dayPositions
          .filter((row) => row.recordedAt.toISOString().slice(0, 10) === rollupDate)
          .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());

        let totalKm = 0;
        let waitingMinutes = 0;
        let stopCount = 0;
        let maxSpeed = 0;
        let drivingMinutes = 0;

        const odos = sameDay
          .map((r) => (r.odometerKm !== null ? Number(r.odometerKm) : null))
          .filter((v): v is number => v !== null && Number.isFinite(v));
        if (odos.length >= 2 && odos[odos.length - 1] > odos[0]) {
          totalKm = odos[odos.length - 1] - odos[0];
        } else {
          for (let i = 1; i < sameDay.length; i++) {
            totalKm +=
              haversineDistanceKm(
                Number(sameDay[i - 1].latitude),
                Number(sameDay[i - 1].longitude),
                Number(sameDay[i].latitude),
                Number(sameDay[i].longitude)
              ) * 1.24;
          }
        }

        for (let i = 0; i < sameDay.length; i++) {
          const r = sameDay[i];
          waitingMinutes += r.waitingMinutes || 0;
          if (r.eventType === 'stop') stopCount++;
          const spd = Number(r.speedKmph || 0);
          if (spd > maxSpeed) maxSpeed = spd;
          if (i > 0 && spd > 5) {
            drivingMinutes += Math.max(
              0,
              Math.round((r.recordedAt.getTime() - sameDay[i - 1].recordedAt.getTime()) / 60_000)
            );
          }
        }

        await tx
          .insert(gpsDailyRollups)
          .values({
            companyId: params.companyId,
            vehicleId,
            rollupDate,
            totalKm: (Math.round(totalKm * 100) / 100).toFixed(2),
            drivingMinutes,
            idlingMinutes: 0,
            waitingMinutes,
            stopCount,
            maxSpeedKmph: maxSpeed.toFixed(2),
            sourceMode: effectiveMode,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [
              gpsDailyRollups.companyId,
              gpsDailyRollups.vehicleId,
              gpsDailyRollups.rollupDate,
            ],
            set: {
              totalKm: (Math.round(totalKm * 100) / 100).toFixed(2),
              drivingMinutes,
              waitingMinutes,
              stopCount,
              maxSpeedKmph: maxSpeed.toFixed(2),
              sourceMode: effectiveMode,
              updatedAt: new Date(),
            },
          });
      }

      // Update lrs.actualGpsKm for touched LRs from odometer delta or haversine sum
      for (const lrId of touchedLrIds) {
        const lrPings = await tx
          .select()
          .from(gpsPositions)
          .where(and(eq(gpsPositions.companyId, params.companyId), eq(gpsPositions.lrId, lrId)));
        const sorted = lrPings.sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
        const odos = sorted
          .map((r) => (r.odometerKm !== null ? Number(r.odometerKm) : null))
          .filter((v): v is number => v !== null && Number.isFinite(v));
        let lrActualKm = 0;
        if (odos.length >= 2 && odos[odos.length - 1] > odos[0]) {
          lrActualKm = odos[odos.length - 1] - odos[0];
        } else {
          for (let i = 1; i < sorted.length; i++) {
            lrActualKm +=
              haversineDistanceKm(
                Number(sorted[i - 1].latitude),
                Number(sorted[i - 1].longitude),
                Number(sorted[i].latitude),
                Number(sorted[i].longitude)
              ) * 1.24;
          }
        }
        if (lrActualKm > 0) {
          await tx
            .update(lrs)
            .set({
              actualGpsKm: (Math.round(lrActualKm * 100) / 100).toFixed(2),
              updatedAt: new Date(),
            })
            .where(and(eq(lrs.id, lrId), eq(lrs.companyId, params.companyId)));
        }
      }

      // Upsert integration_configs lastSyncedAt
      await tx
        .insert(integrationConfigs)
        .values({
          companyId: params.companyId,
          providerType: 'gps',
          providerLabel: adapter.providerName,
          mode: effectiveMode,
          enabled: true,
          pollingIntervalSec: cfg?.pollingIntervalSec || 300,
          lastSyncedAt: new Date(),
          updatedBy: params.userId ?? null,
        })
        .onConflictDoUpdate({
          target: [integrationConfigs.companyId, integrationConfigs.providerType],
          set: {
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          },
        });
    });
  } catch (err) {
    status = 'failed';
    errorMessage = err instanceof Error ? err.message : String(err);
    logger.error('GPS sync failed', {
      companyId: params.companyId,
      mode: effectiveMode,
      error: errorMessage,
    });
  }

  const [syncLog] = await db
    .insert(integrationSyncLogs)
    .values({
      companyId: params.companyId,
      providerType: 'gps',
      mode: effectiveMode,
      triggerType: params.triggerType || 'manual',
      status,
      fetchedCount,
      importedCount,
      duplicateCount,
      autoMatchedCount: importedCount,
      queuedCount: 0,
      errorMessage,
      details: {
        provider: adapter.providerName,
        vehicleId: params.vehicleId ?? null,
        lrId: params.lrId ?? null,
      },
      triggeredBy: params.userId ?? null,
      startedAt,
      completedAt: new Date(),
    })
    .returning();

  if (status === 'failed') {
    throw new Error(errorMessage || 'GPS sync failed');
  }

  return {
    mode: effectiveMode,
    provider: adapter.providerName,
    fetchedCount,
    importedCount,
    duplicateCount,
    syncLog,
  };
}

// ==================== SAFE BACKGROUND POLLING SCHEDULER ====================
let gpsSchedulerHandle: ReturnType<typeof setInterval> | null = null;
let gpsPollInFlight = false;

export function startGpsPollingScheduler() {
  if (gpsSchedulerHandle) return;
  if ((process.env.GPS_POLLING_ENABLED || 'true').toLowerCase() === 'false') {
    logger.info('GPS background polling scheduler disabled via GPS_POLLING_ENABLED=false');
    return;
  }

  const checkIntervalMs = Math.max(
    60_000,
    Number(process.env.GPS_POLLING_TICK_MS || 120_000)
  );

  gpsSchedulerHandle = setInterval(async () => {
    if (gpsPollInFlight) return;
    gpsPollInFlight = true;
    try {
      const enabledConfigs = await db
        .select()
        .from(integrationConfigs)
        .where(
          and(
            eq(integrationConfigs.providerType, 'gps'),
            eq(integrationConfigs.enabled, true)
          )
        );
      const now = Date.now();
      for (const cfg of enabledConfigs) {
        // Only auto-poll LIVE connectors when env vars are actually configured
        if (cfg.mode === 'LIVE' && !getGpsEnvReadiness().liveReady) continue;
        // Skip auto-polling MOCK configs unless explicitly enabled in configMeta.autoPollMock
        if (cfg.mode === 'MOCK' && !cfg.configMeta?.autoPollMock) continue;

        const intervalMs = Math.max(60, cfg.pollingIntervalSec || 300) * 1000;
        const lastMs = cfg.lastSyncedAt ? cfg.lastSyncedAt.getTime() : 0;
        if (now - lastMs < intervalMs) continue;

        await runCompanyGpsSync({
          companyId: cfg.companyId,
          triggerType: 'scheduled_poll',
        }).catch((err) => {
          logger.warn('Scheduled GPS poll error for company', {
            companyId: cfg.companyId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
    } catch (err) {
      logger.warn('GPS polling scheduler tick warning', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      gpsPollInFlight = false;
    }
  }, checkIntervalMs);

  logger.info('GPS background polling scheduler initialized', { checkIntervalMs });
}

export async function getLatestVehicleGpsSnapshot(companyId: number) {
  const [companyVehs, recentPositions] = await Promise.all([
    db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
    db
      .select()
      .from(gpsPositions)
      .where(eq(gpsPositions.companyId, companyId))
      .orderBy(desc(gpsPositions.recordedAt), desc(gpsPositions.id))
      .limit(500),
  ]);

  const latestByVehicle = new Map<number, (typeof recentPositions)[number]>();
  for (const p of recentPositions) {
    if (!latestByVehicle.has(p.vehicleId)) {
      latestByVehicle.set(p.vehicleId, p);
    }
  }

  return companyVehs.map((v) => {
    const pos = latestByVehicle.get(v.id) || null;
    return {
      vehicleId: v.id,
      registrationNumber: v.registrationNumber,
      vehicleType: v.vehicleType,
      status: v.status,
      externalGpsDeviceId: v.externalGpsDeviceId,
      lastPosition: pos
        ? {
            latitude: Number(pos.latitude),
            longitude: Number(pos.longitude),
            speedKmph: Number(pos.speedKmph),
            ignitionOn: pos.ignitionOn,
            eventType: pos.eventType,
            geofenceName: pos.geofenceName,
            waitingMinutes: pos.waitingMinutes,
            odometerKm: pos.odometerKm ? Number(pos.odometerKm) : null,
            recordedAt: pos.recordedAt,
            sourceMode: pos.sourceMode,
            lrId: pos.lrId,
          }
        : null,
    };
  });
}
