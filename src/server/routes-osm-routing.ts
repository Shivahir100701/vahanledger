import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { geocodingCache, lrs } from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  calculateMultiStopOsrmRoute,
  geocodeIndianLocation,
  getOsmRoutingRuntimeStatus,
  RouteWaypointInput,
  savePlannedRouteToLr,
} from './osm-routing-service.ts';

export const osmRoutingRouter = Router();

const waypointSchema = z.object({
  label: z.string().trim().min(1).max(200),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  legType: z.enum(['loaded', 'empty']).optional(),
});

osmRoutingRouter.get('/status', requirePermission('operations.view'), async (_req: AuthRequest, res) => {
  try {
    const status = getOsmRoutingRuntimeStatus();
    const recentCache = await db
      .select({
        id: geocodingCache.id,
        rawQuery: geocodingCache.rawQuery,
        displayName: geocodingCache.displayName,
        city: geocodingCache.city,
        state: geocodingCache.state,
        latitude: geocodingCache.latitude,
        longitude: geocodingCache.longitude,
        provider: geocodingCache.provider,
        hitCount: geocodingCache.hitCount,
        updatedAt: geocodingCache.updatedAt,
      })
      .from(geocodingCache)
      .orderBy(desc(geocodingCache.updatedAt))
      .limit(20);
    res.json({ ...status, cachedLocationsCount: recentCache.length, recentCache });
  } catch (error) {
    console.error('[OSM Routing] Status failed:', error);
    res.status(500).json({ error: 'Failed to load OSM/OSRM routing status' });
  }
});

osmRoutingRouter.get('/geocode', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      return res.status(400).json({ error: 'Enter at least 2 characters to search an Indian location.' });
    }
    const result = await geocodeIndianLocation(q);
    if (!result) {
      return res.status(404).json({
        error: `Could not locate "${q}" in India. Try including city and state (e.g., "Chakan, Pune, Maharashtra").`,
      });
    }
    res.json(result);
  } catch (error) {
    console.error('[OSM Routing] Geocode failed:', error);
    res.status(500).json({ error: 'Geocoding lookup failed' });
  }
});

osmRoutingRouter.post('/route', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      waypoints: z.array(waypointSchema).optional(),
      stops: z.array(z.string().trim().min(2).max(200)).optional(),
    });
    const data = schema.parse(req.body);

    let resolvedWaypoints: RouteWaypointInput[] = [];
    if (data.waypoints && data.waypoints.length >= 2) {
      resolvedWaypoints = data.waypoints;
    } else if (data.stops && data.stops.length >= 2) {
      for (const stopName of data.stops) {
        const geo = await geocodeIndianLocation(stopName);
        if (!geo) {
          return res.status(404).json({
            error: `Could not geocode stop "${stopName}". Please supply a clearer Indian city/town name or coordinates.`,
          });
        }
        resolvedWaypoints.push({
          label: stopName,
          lat: geo.lat,
          lng: geo.lng,
        });
      }
    } else {
      return res.status(400).json({ error: 'Provide at least 2 waypoints or 2 stop names.' });
    }

    const route = await calculateMultiStopOsrmRoute(resolvedWaypoints);
    res.json(route);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid route payload' });
    }
    console.error('[OSM Routing] Route calculation failed:', error);
    res.status(500).json({ error: 'Failed to calculate multi-stop route' });
  }
});

osmRoutingRouter.patch(
  '/lrs/:id/planned-route',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid LR ID' });

      const [existing] = await db
        .select()
        .from(lrs)
        .where(and(eq(lrs.id, id), eq(lrs.companyId, req.companyId!)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'LR not found' });

      const schema = z.object({
        waypoints: z.array(waypointSchema).optional(),
        stops: z.array(z.string().trim().min(2).max(200)).optional(),
      });
      const data = schema.parse(req.body || {});

      let resolvedWaypoints: RouteWaypointInput[] = [];
      if (data.waypoints && data.waypoints.length >= 2) {
        resolvedWaypoints = data.waypoints;
      } else {
        const stops =
          data.stops && data.stops.length >= 2
            ? data.stops
            : [existing.loadingStation, existing.destinationStation];
        for (const stopName of stops) {
          const geo = await geocodeIndianLocation(stopName);
          if (!geo) {
            return res.status(404).json({
              error: `Could not geocode station "${stopName}" for LR ${existing.lrNumber}.`,
            });
          }
          resolvedWaypoints.push({
            label: stopName,
            lat: geo.lat,
            lng: geo.lng,
          });
        }
      }

      const route = await calculateMultiStopOsrmRoute(resolvedWaypoints);
      const updated = await savePlannedRouteToLr(req.companyId!, id, route);

      await logAudit({
        companyId: req.companyId!,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'UPDATE',
        entityType: 'lr_planned_route',
        entityId: id,
        summary: `Saved planned route (${route.totalKm} km via ${route.provider}) onto LR ${existing.lrNumber}`,
      });

      res.json({ lr: updated, route });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid planned route payload' });
      }
      console.error('[OSM Routing] Save LR planned route failed:', error);
      res.status(500).json({ error: 'Failed to save planned route onto LR' });
    }
  }
);
