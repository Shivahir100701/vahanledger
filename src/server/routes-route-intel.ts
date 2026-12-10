import { Router } from 'express';
import { GoogleGenAI } from '@google/genai';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  consignorsConsignees,
  customers,
  dieselEntries,
  drivers,
  freightRates,
  lrs,
  referenceMasters,
  routeBenchmarks,
  routeIntelligenceCache,
  vehicleExpenses,
  vehicleSalaryRates,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import {
  AiMileageEstimateResponse,
  BatchLrKmItem,
  GroundingSourceLink,
  LrActualsComparisonResponse,
  RouteTollAndIntelResponse,
  TollPlazaEstimate,
  VehicleHistoricalMileage,
  VehicleTollCategory,
  buildReliableIndiaQuery,
  getTollCategoryMeta,
  inferTollCategoryFromVehicleType,
  isNumericLegacyPlaceholder,
  normalizeRouteKey,
  resolveMasterLocationName,
} from '../shared/route-planner-types.ts';

export const routeIntelRouter = Router();

const GEMINI_MODEL = 'gemini-4-hydrogen';
const GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractJsonObject(rawText: string): any | null {
  if (!rawText) return null;
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }
  const candidate = cleaned.slice(firstBrace, lastBrace + 1);
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

function extractGroundingSources(response: any): GroundingSourceLink[] {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const out: GroundingSourceLink[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri || chunk?.maps?.uri;
    const title = chunk?.web?.title || chunk?.maps?.title || uri;
    if (typeof uri === 'string' && uri.startsWith('http') && !seen.has(uri)) {
      seen.add(uri);
      out.push({ title: String(title || uri).slice(0, 120), uri });
    }
  }
  return out.slice(0, 8);
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: string;
    systemInstruction?: string;
    useSearch?: boolean;
    expectJson?: boolean;
  }
): Promise<{ response: any; usedLiveSearch: boolean; modelUsed: string }> {
  const baseConfig: Record<string, any> = {};
  if (params.systemInstruction) {
    baseConfig.systemInstruction = params.systemInstruction;
  }

  // Tier 1: Live Google Search grounding when requested (never pass deprecated temperature to Gemini 4!)
  if (params.useSearch) {
    try {
      const searchRes = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: params.contents,
        config: {
          ...baseConfig,
          tools: [{ googleSearch: {} }],
        },
      });
      if (searchRes?.text && (!params.expectJson || extractJsonObject(searchRes.text))) {
        return { response: searchRes, usedLiveSearch: true, modelUsed: GEMINI_MODEL };
      }
    } catch (searchErr: any) {
      const statusMsg = String(searchErr?.message || searchErr || '');
      console.warn(
        '[route-intel] Live search grounding unavailable, falling back to structured Gemini estimate:',
        statusMsg.slice(0, 180)
      );
    }
  }

  // Tier 2: Gemini 4 Hydrogen structured JSON (reliable even when search quota is exhausted)
  const jsonConfig: Record<string, any> = {
    ...baseConfig,
    ...(params.expectJson ? { responseMimeType: 'application/json' } : {}),
  };

  try {
    const primaryRes = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: params.contents,
      config: jsonConfig,
    });
    if (primaryRes?.text && (!params.expectJson || extractJsonObject(primaryRes.text))) {
      return { response: primaryRes, usedLiveSearch: false, modelUsed: GEMINI_MODEL };
    }
  } catch (primaryErr: any) {
    console.warn(
      '[route-intel] Primary Gemini model failed, trying fallback model:',
      String(primaryErr?.message || primaryErr || '').slice(0, 180)
    );
  }

  // Tier 3: Gemini 3.5 Flash Lite fallback
  const fallbackRes = await ai.models.generateContent({
    model: GEMINI_FALLBACK_MODEL,
    contents: params.contents,
    config: jsonConfig,
  });
  return { response: fallbackRes, usedLiveSearch: false, modelUsed: GEMINI_FALLBACK_MODEL };
}

function parseOptionalNumber(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function computeVehicleHistoricalMileageMap(
  dieselRows: Array<{
    vehicleId: number;
    entryDate: string;
    quantityLitres: string;
    ratePerLitre: string;
    odometerReading: number | null;
    pumpName: string;
    id: number;
  }>,
  vehicleList: Array<{ id: number; registrationNumber: string }>
): {
  byVehicleId: Map<number, VehicleHistoricalMileage>;
  latestDieselRate: number;
  latestDieselPump: string | null;
  latestDieselDate: string | null;
} {
  const regMap = new Map(vehicleList.map((v) => [v.id, v.registrationNumber]));
  const grouped = new Map<number, typeof dieselRows>();

  let latestDieselRate = 91.5;
  let latestDieselPump: string | null = null;
  let latestDieselDate: string | null = null;

  const sortedDesc = [...dieselRows].sort((a, b) => {
    const cmp = b.entryDate.localeCompare(a.entryDate);
    return cmp !== 0 ? cmp : b.id - a.id;
  });

  for (const row of sortedDesc) {
    const rate = Number(row.ratePerLitre || 0);
    if (rate > 50 && rate < 160) {
      latestDieselRate = rate;
      latestDieselPump = row.pumpName || null;
      latestDieselDate = row.entryDate || null;
      break;
    }
  }

  for (const row of dieselRows) {
    const arr = grouped.get(row.vehicleId) || [];
    arr.push(row);
    grouped.set(row.vehicleId, arr);
  }

  const byVehicleId = new Map<number, VehicleHistoricalMileage>();

  for (const [vehicleId, rows] of grouped.entries()) {
    const ascRows = [...rows].sort((a, b) => {
      const cmp = a.entryDate.localeCompare(b.entryDate);
      return cmp !== 0 ? cmp : a.id - b.id;
    });

    let totalDistanceKm = 0;
    let totalLitres = 0;
    let sampleIntervals = 0;
    let prevOdo: number | null = null;

    for (const r of ascRows) {
      const odo = r.odometerReading;
      const qty = Number(r.quantityLitres || 0);
      if (odo && odo > 0) {
        if (prevOdo !== null && odo > prevOdo) {
          const delta = odo - prevOdo;
          if (delta >= 15 && delta <= 4500 && qty > 0) {
            const intervalKmpl = delta / qty;
            if (intervalKmpl >= 1.2 && intervalKmpl <= 18) {
              totalDistanceKm += delta;
              totalLitres += qty;
              sampleIntervals += 1;
            }
          }
        }
        prevOdo = odo;
      }
    }

    const latestRow = ascRows[ascRows.length - 1];
    const latestRate = latestRow ? Number(latestRow.ratePerLitre || 0) : null;

    byVehicleId.set(vehicleId, {
      vehicleId,
      registrationNumber: regMap.get(vehicleId) || `Vehicle #${vehicleId}`,
      actualAvgKmpl:
        totalLitres > 0 && sampleIntervals > 0
          ? Number((totalDistanceKm / totalLitres).toFixed(2))
          : null,
      totalDistanceKm: Math.round(totalDistanceKm),
      totalLitres: Number(totalLitres.toFixed(1)),
      sampleIntervals,
      latestRatePerLitre: latestRate && latestRate > 50 ? latestRate : null,
      latestPumpName: latestRow?.pumpName || null,
    });
  }

  return { byVehicleId, latestDieselRate, latestDieselPump, latestDieselDate };
}

function buildSmartLocationForLr(params: {
  loadingStation: string;
  destinationStation: string;
  terminalJetty?: string | null;
  returnStation?: string | null;
  consignee?: {
    name: string;
    address: string | null;
    city: string | null;
    mapAddress: string | null;
    landmark: string | null;
    latitude: string | null;
    longitude: string | null;
  } | null;
  refMasters: Array<{ id?: number; masterType: string; name: string; meta: Record<string, any> | null }>;
}) {
  const normalizedMasters = params.refMasters.map((r, idx) => ({
    id: r.id ?? idx + 1,
    masterType: r.masterType,
    name: r.name,
    meta: r.meta,
  }));

  const resolvedTerm = resolveMasterLocationName(params.terminalJetty, normalizedMasters, [
    'terminal',
    'loading_location',
  ]);
  const resolvedFrom = resolveMasterLocationName(params.loadingStation, normalizedMasters, [
    'station',
    'loading_location',
  ]);
  const resolvedTo = resolveMasterLocationName(params.destinationStation, normalizedMasters, [
    'station',
    'unloading_location',
  ]);
  const rawRet = (params.returnStation || params.loadingStation || '').trim();
  const resolvedRet = resolveMasterLocationName(rawRet, normalizedMasters, [
    'station',
    'loading_location',
  ]);

  const termRef = resolvedTerm.matchedMaster;
  const fromRef = resolvedFrom.matchedMaster;
  const toRef = resolvedTo.matchedMaster;
  const retRef = resolvedRet.matchedMaster;

  const cleanFromName = resolvedFrom.displayName || params.loadingStation.trim();
  const cleanTermName =
    resolvedTerm.displayName && !isNumericLegacyPlaceholder(resolvedTerm.displayName)
      ? resolvedTerm.displayName
      : '';
  const cleanToName = resolvedTo.displayName || params.destinationStation.trim();
  const cleanRetName = resolvedRet.displayName || cleanFromName;

  // Origin resolution: Terminal + Station (prefer explicit terminal coords/address, then station)
  const originLat =
    parseOptionalNumber(termRef?.meta?.latitude) ?? parseOptionalNumber(fromRef?.meta?.latitude);
  const originLng =
    parseOptionalNumber(termRef?.meta?.longitude) ?? parseOptionalNumber(fromRef?.meta?.longitude);
  let originLabel = cleanFromName;
  let originQuery = buildReliableIndiaQuery(cleanFromName, fromRef?.meta?.state);

  if (cleanTermName) {
    originLabel =
      cleanFromName && !isNumericLegacyPlaceholder(cleanFromName)
        ? cleanTermName.toLowerCase().includes(cleanFromName.toLowerCase())
          ? cleanTermName
          : `${cleanTermName}, ${cleanFromName}`
        : cleanTermName;
    if (termRef?.meta?.mapAddress) {
      originQuery = buildReliableIndiaQuery(String(termRef.meta.mapAddress), termRef?.meta?.state);
    } else if (fromRef?.meta?.mapAddress) {
      originQuery = buildReliableIndiaQuery(String(fromRef.meta.mapAddress), fromRef?.meta?.state);
    } else if (cleanFromName && !isNumericLegacyPlaceholder(cleanFromName)) {
      // Use clean station query when terminal name is a custom internal tank-farm label without mapAddress
      originQuery = buildReliableIndiaQuery(cleanFromName, fromRef?.meta?.state);
    } else {
      originQuery = buildReliableIndiaQuery(cleanTermName, termRef?.meta?.state);
    }
  } else if (fromRef?.meta?.mapAddress) {
    originQuery = buildReliableIndiaQuery(String(fromRef.meta.mapAddress), fromRef?.meta?.state);
  }

  // Destination resolution: Consignee exact mapping > Consignee address + station > Station mapping
  const hasRealConsigneeName = Boolean(
    params.consignee?.name?.trim() && !isNumericLegacyPlaceholder(params.consignee.name)
  );
  const destinationLat =
    parseOptionalNumber(params.consignee?.latitude) ?? parseOptionalNumber(toRef?.meta?.latitude);
  const destinationLng =
    parseOptionalNumber(params.consignee?.longitude) ?? parseOptionalNumber(toRef?.meta?.longitude);
  let destinationLabel = cleanToName;
  let destinationQuery = buildReliableIndiaQuery(cleanToName, toRef?.meta?.state);

  if (params.consignee && hasRealConsigneeName) {
    const c = params.consignee;
    const st = cleanToName;
    if (c.mapAddress && c.mapAddress.trim()) {
      destinationLabel = st && !isNumericLegacyPlaceholder(st) ? `${c.name} (${st})` : c.name;
      destinationQuery = buildReliableIndiaQuery(c.mapAddress.trim(), toRef?.meta?.state);
    } else if (c.address && c.address.trim()) {
      destinationLabel = st && !isNumericLegacyPlaceholder(st) ? `${c.name} (${st})` : c.name;
      const addr = c.address.trim();
      destinationQuery = buildReliableIndiaQuery(
        st && !isNumericLegacyPlaceholder(st) && !addr.toLowerCase().includes(st.toLowerCase())
          ? `${addr}, ${st}`
          : addr,
        toRef?.meta?.state
      );
    } else if (toRef?.meta?.mapAddress) {
      destinationLabel = `${c.name} · ${st}`;
      destinationQuery = buildReliableIndiaQuery(String(toRef.meta.mapAddress), toRef?.meta?.state);
    } else if (st && !isNumericLegacyPlaceholder(st)) {
      destinationLabel = st;
      destinationQuery = buildReliableIndiaQuery(st, toRef?.meta?.state);
    } else if (c.city && c.city.trim()) {
      destinationLabel = c.city.trim();
      destinationQuery = buildReliableIndiaQuery(c.city.trim(), toRef?.meta?.state);
    }
  } else if (toRef?.meta?.mapAddress) {
    destinationQuery = buildReliableIndiaQuery(String(toRef.meta.mapAddress), toRef?.meta?.state);
  }

  // Return station resolution (back to origin station by default)
  const returnLat = parseOptionalNumber(retRef?.meta?.latitude);
  const returnLng = parseOptionalNumber(retRef?.meta?.longitude);
  const returnLabel = cleanRetName || cleanFromName;
  const returnQuery = retRef?.meta?.mapAddress
    ? buildReliableIndiaQuery(String(retRef.meta.mapAddress), retRef?.meta?.state)
    : buildReliableIndiaQuery(returnLabel, retRef?.meta?.state);

  return {
    originQuery,
    originLabel,
    originLat,
    originLng,
    destinationQuery,
    destinationLabel,
    destinationLat,
    destinationLng,
    returnQuery,
    returnLabel,
    returnLat,
    returnLng,
    cleanFromName,
    cleanToName,
    cleanTermName: cleanTermName || null,
    cleanRetName,
  };
}

async function computeGoogleRoutesRestLeg(
  origin: { query: string; lat?: number | null; lng?: number | null },
  destination: { query: string; lat?: number | null; lng?: number | null }
): Promise<{ distanceKm: number; durationMinutes: number } | null> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;

  const toWaypoint = (ep: { query: string; lat?: number | null; lng?: number | null }) =>
    ep.lat !== null && ep.lat !== undefined && ep.lng !== null && ep.lng !== undefined
      ? { location: { latLng: { latitude: ep.lat, longitude: ep.lng } } }
      : { address: ep.query };

  try {
    const resp = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey.trim(),
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration',
      },
      body: JSON.stringify({
        origin: toWaypoint(origin),
        destination: toWaypoint(destination),
        travelMode: 'DRIVE',
        regionCode: 'IN',
        languageCode: 'en-IN',
      }),
    });
    if (!resp.ok) return null;
    const data: any = await resp.json();
    const route = data?.routes?.[0];
    if (!route || !Number.isFinite(Number(route.distanceMeters))) return null;
    const distanceKm = Number((Number(route.distanceMeters) / 1000).toFixed(1));
    const durSec =
      typeof route.duration === 'string'
        ? Number(route.duration.replace(/s$/i, ''))
        : 0;
    const durationMinutes = Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec / 60) : Math.round((distanceKm / 45) * 60);
    return { distanceKm, durationMinutes };
  } catch {
    return null;
  }
}

// ==================== 1. ROUTE PLANNER CONTEXT ====================
routeIntelRouter.get('/context', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const [
      vehicleRows,
      refRows,
      partyRows,
      driverRows,
      rateRows,
      dieselRows,
      cachedRows,
    ] = await Promise.all([
      db.select().from(vehicles).where(eq(vehicles.companyId, cid)).orderBy(asc(vehicles.registrationNumber)),
      db.select().from(referenceMasters).where(eq(referenceMasters.companyId, cid)).orderBy(asc(referenceMasters.name)),
      db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, cid)).orderBy(asc(consignorsConsignees.name)),
      db.select().from(drivers).where(eq(drivers.companyId, cid)).orderBy(asc(drivers.fullName)),
      db.select().from(freightRates).where(eq(freightRates.companyId, cid)).orderBy(desc(freightRates.id)),
      db
        .select({
          id: dieselEntries.id,
          vehicleId: dieselEntries.vehicleId,
          entryDate: dieselEntries.entryDate,
          quantityLitres: dieselEntries.quantityLitres,
          ratePerLitre: dieselEntries.ratePerLitre,
          odometerReading: dieselEntries.odometerReading,
          pumpName: dieselEntries.pumpName,
        })
        .from(dieselEntries)
        .where(eq(dieselEntries.companyId, cid)),
      db
        .select()
        .from(routeIntelligenceCache)
        .where(eq(routeIntelligenceCache.companyId, cid))
        .orderBy(desc(routeIntelligenceCache.updatedAt))
        .limit(100),
    ]);

    const { byVehicleId, latestDieselRate, latestDieselPump, latestDieselDate } =
      computeVehicleHistoricalMileageMap(dieselRows, vehicleRows);

    res.json({
      vehicles: vehicleRows.map((v) => ({
        id: v.id,
        registrationNumber: v.registrationNumber,
        vehicleType: v.vehicleType,
        capacityMt: v.capacityMt,
        fuelType: v.fuelType,
        ownershipType: v.ownershipType,
        loadedMileageKmpl: v.loadedMileageKmpl,
        emptyMileageKmpl: v.emptyMileageKmpl,
        tollCategory: v.tollCategory || inferTollCategoryFromVehicleType(v.vehicleType),
        historicalMileage: byVehicleId.get(v.id) || null,
      })),
      vehicleTypes: refRows.filter((r) => r.masterType === 'vehicle_type'),
      stations: refRows.filter((r) => r.masterType === 'station' || r.masterType === 'loading_location' || r.masterType === 'unloading_location'),
      terminals: refRows.filter((r) => r.masterType === 'terminal'),
      consignees: partyRows.map((p) => ({
        id: p.id,
        name: p.name,
        partyType: p.partyType,
        city: p.city,
        address: p.address,
        mapAddress: p.mapAddress,
        landmark: p.landmark,
        latitude: p.latitude,
        longitude: p.longitude,
      })),
      drivers: driverRows.map((d) => ({
        id: d.id,
        fullName: d.fullName,
        fatherName: d.fatherName,
        salaryType: d.salaryType,
        salaryRate: d.salaryRate,
        assignedVehicleId: d.assignedVehicleId,
      })),
      freightRates: rateRows.map((r) => ({
        id: r.id,
        customerId: r.customerId,
        productName: r.productName,
        fromStation: r.fromStation,
        toStation: r.toStation,
        rateBasis: r.rateBasis,
        rateAmount: r.rateAmount,
        driverSalaryRate: r.driverSalaryRate,
      })),
      latestDieselRate,
      latestDieselPump,
      latestDieselDate,
      cachedRoutes: cachedRows.map((c) => ({
        id: c.id,
        routeKey: c.routeKey,
        originLabel: c.originLabel,
        destinationLabel: c.destinationLabel,
        returnLabel: c.returnLabel,
        tripMode: c.tripMode,
        tollCategory: c.tollCategory,
        loadedKm: c.loadedKm,
        returnKm: c.returnKm,
        totalKm: c.totalKm,
        onwardMinutes: c.onwardMinutes,
        returnMinutes: c.returnMinutes,
        totalTollAmount: c.totalTollAmount,
        tollPlazas: (c.tollPlazas || []) as unknown as TollPlazaEstimate[],
        highways: c.highways || [],
        isVerified: c.isVerified,
        source: c.source,
        updatedAt: c.updatedAt ? c.updatedAt.toISOString() : new Date().toISOString(),
      })),
    });
  } catch (error) {
    console.error('[route-intel/context] Error:', error);
    res.status(500).json({ error: 'Failed to load route planner context' });
  }
});

// ==================== 2. AI VEHICLE MILEAGE ESTIMATOR + ERP HISTORICAL AVERAGE ====================
const aiMileageSchema = z.object({
  vehicleId: z.coerce.number().int().positive().optional().nullable(),
  vehicleType: z.string().trim().min(1).max(120),
  capacityMt: z.coerce.number().min(0).max(200).optional().default(0),
  tollCategory: z.string().trim().max(40).optional().nullable(),
  origin: z.string().trim().max(220).optional().default(''),
  destination: z.string().trim().max(220).optional().default(''),
});

routeIntelRouter.post('/ai-mileage', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const input = aiMileageSchema.parse(req.body);
    const cid = req.companyId!;

    let historical: VehicleHistoricalMileage | null = null;
    if (input.vehicleId) {
      const [vehRows, dRows] = await Promise.all([
        db
          .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
          .from(vehicles)
          .where(and(eq(vehicles.companyId, cid), eq(vehicles.id, input.vehicleId)))
          .limit(1),
        db
          .select({
            id: dieselEntries.id,
            vehicleId: dieselEntries.vehicleId,
            entryDate: dieselEntries.entryDate,
            quantityLitres: dieselEntries.quantityLitres,
            ratePerLitre: dieselEntries.ratePerLitre,
            odometerReading: dieselEntries.odometerReading,
            pumpName: dieselEntries.pumpName,
          })
          .from(dieselEntries)
          .where(and(eq(dieselEntries.companyId, cid), eq(dieselEntries.vehicleId, input.vehicleId))),
      ]);
      const { byVehicleId } = computeVehicleHistoricalMileageMap(dRows, vehRows);
      historical = byVehicleId.get(input.vehicleId) || null;
    }

    const inferredCat = (input.tollCategory as VehicleTollCategory) || inferTollCategoryFromVehicleType(input.vehicleType);
    const catDefaults = getTollCategoryMeta(inferredCat);

    const ai = getGeminiClient();
    if (!ai) {
      const fallback: AiMileageEstimateResponse = {
        loadedMileageKmpl: catDefaults.defaultLoadedKmpl,
        emptyMileageKmpl: catDefaults.defaultEmptyKmpl,
        recommendedTollCategory: catDefaults.value,
        rationale: `Standard Indian highway benchmark for ${input.vehicleType || catDefaults.label}. (Configure GEMINI_API_KEY for route-terrain AI tuning.)`,
        terrainFactor: 'Standard National Highway (Plains)',
        historicalAvgKmpl: historical?.actualAvgKmpl ?? null,
        historicalSampleIntervals: historical?.sampleIntervals ?? 0,
        historicalTotalKm: historical?.totalDistanceKm ?? 0,
        historicalTotalLitres: historical?.totalLitres ?? 0,
      };
      return res.json(fallback);
    }

    const prompt = `You are a senior Indian commercial fleet & tanker fuel-efficiency engineer.
Estimate realistic real-world diesel mileage (KM per Litre) for this Indian commercial truck/tanker:
- Vehicle Type: ${input.vehicleType}
- Rated Payload Capacity: ${input.capacityMt || 'Not specified'} MT
- Axle/Toll Category: ${input.tollCategory || inferredCat}
- Route Corridor: ${input.origin || 'Indian Highway'} to ${input.destination || 'Indian Highway'}
${historical?.actualAvgKmpl ? `- Vehicle's ERP Historical Average (mixed loaded/empty): ${historical.actualAvgKmpl} KM/L across ${historical.totalDistanceKm} km` : ''}

Return ONLY a valid JSON object (no markdown, no explanation outside JSON) with this exact shape:
{
  "loadedMileageKmpl": 3.2,
  "emptyMileageKmpl": 4.4,
  "recommendedTollCategory": "4_6_axle",
  "terrainFactor": "Flat NH-27 / NH-47 Gujarat corridor",
  "rationale": "Concise 1-2 sentence explanation for a fleet owner."
}
Valid values for recommendedTollCategory: "lcv", "2_axle", "3_axle", "4_6_axle", "mav_7_plus".
Ensure emptyMileageKmpl is higher than loadedMileageKmpl by 20%-45% realistically for Indian BS6/BS4 trucks.`;

    const { response } = await generateWithFallback(ai, {
      contents: prompt,
      systemInstruction: 'Respond strictly with a single JSON object. No markdown fences.',
      useSearch: false,
      expectJson: true,
    });
    const parsed = extractJsonObject(response.text || '');

    const loaded = Number(parsed?.loadedMileageKmpl);
    const empty = Number(parsed?.emptyMileageKmpl);
    const validCat = ['lcv', '2_axle', '3_axle', '4_6_axle', 'mav_7_plus'].includes(parsed?.recommendedTollCategory)
      ? (parsed.recommendedTollCategory as VehicleTollCategory)
      : catDefaults.value;

    const result: AiMileageEstimateResponse = {
      loadedMileageKmpl: Number.isFinite(loaded) && loaded >= 1.2 && loaded <= 18 ? Number(loaded.toFixed(2)) : catDefaults.defaultLoadedKmpl,
      emptyMileageKmpl: Number.isFinite(empty) && empty >= 1.5 && empty <= 22 ? Number(empty.toFixed(2)) : catDefaults.defaultEmptyKmpl,
      recommendedTollCategory: validCat,
      terrainFactor: String(parsed?.terrainFactor || 'Indian Highway Corridor'),
      rationale: String(parsed?.rationale || `Estimated for ${input.vehicleType} based on payload and corridor terrain.`),
      historicalAvgKmpl: historical?.actualAvgKmpl ?? null,
      historicalSampleIntervals: historical?.sampleIntervals ?? 0,
      historicalTotalKm: historical?.totalDistanceKm ?? 0,
      historicalTotalLitres: historical?.totalLitres ?? 0,
    };

    res.json(result);
  } catch (error) {
    console.error('[route-intel/ai-mileage] Error:', error);
    res.status(502).json({
      error: 'Could not reach AI mileage estimator right now. You can enter loaded and empty KM/L manually.',
    });
  }
});

// ==================== 3. LIVE TOLL PLAZAS, HIGHWAYS, WEATHER & DIESEL INTELLIGENCE ====================
const aiTollStopSchema = z.object({
  label: z.string().trim().min(1).max(240),
  legKm: z.coerce.number().min(0).max(15000).optional().default(0),
  isEmptyReturn: z.boolean().optional().default(false),
});

const aiTollsSchema = z.object({
  origin: z.string().trim().min(1).max(240).optional().default(''),
  destination: z.string().trim().min(1).max(240).optional().default(''),
  returnTo: z.string().trim().max(240).optional().default(''),
  stops: z.array(aiTollStopSchema).min(2).max(50).optional(),
  tripMode: z.enum(['round_trip', 'custom_return', 'one_way', 'backload_return']).default('round_trip'),
  tollCategory: z.string().trim().default('4_6_axle'),
  vehicleType: z.string().trim().max(120).optional().default('14-Tyre Heavy Tanker'),
  loadedKm: z.coerce.number().min(0).max(30000).optional().default(0),
  returnKm: z.coerce.number().min(0).max(30000).optional().default(0),
  companyDieselRate: z.coerce.number().min(50).max(160).optional().default(91.5),
  forceRefresh: z.boolean().optional().default(false),
});

function buildUnavailableTollResponse(notice: string): RouteTollAndIntelResponse {
  return {
    tollPlazas: [],
    totalOneWayToll: 0,
    totalRoundTripToll: 0,
    tollNotes: notice,
    highways: [],
    trafficSummary: 'Live traffic intelligence is temporarily unavailable.',
    weatherSummary: 'Live weather intelligence is temporarily unavailable.',
    heavyVehicleAdvisories: [],
    dieselPrices: [],
    bestRefuelTip: '',
    sources: [],
    cached: false,
    isVerified: false,
    estimatedByAi: false,
    sourceMode: 'unavailable',
    serviceUnavailable: true,
    notice,
  };
}

routeIntelRouter.post('/ai-tolls-and-intel', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const input = aiTollsSchema.parse(req.body);
    const cid = req.companyId!;

    // Load company station/terminal masters so any numeric legacy IDs resolve cleanly
    const refRows = await db
      .select({
        id: referenceMasters.id,
        masterType: referenceMasters.masterType,
        name: referenceMasters.name,
        meta: referenceMasters.meta,
      })
      .from(referenceMasters)
      .where(eq(referenceMasters.companyId, cid));

    const resolveStationText = (raw: string) => {
      const resolved = resolveMasterLocationName(raw, refRows, [
        'station',
        'terminal',
        'loading_location',
        'unloading_location',
      ]);
      const name = resolved.displayName || raw.trim();
      return {
        label: name,
        indiaQuery: buildReliableIndiaQuery(name, resolved.matchedMaster?.meta?.state),
      };
    };

    // Build unified ordered stop list (supports both standard From->To->Return AND unlimited multi-stop journeys)
    const rawStops: Array<{ label: string; legKm: number; isEmptyReturn: boolean }> = [];
    if (input.stops && input.stops.length >= 2) {
      for (const st of input.stops) {
        const resSt = resolveStationText(st.label);
        if (resSt.label) {
          rawStops.push({
            label: resSt.label,
            legKm: Number(st.legKm || 0),
            isEmptyReturn: Boolean(st.isEmptyReturn),
          });
        }
      }
    } else {
      const originRes = resolveStationText(input.origin);
      const destRes = resolveStationText(input.destination);
      if (originRes.label) {
        rawStops.push({ label: originRes.label, legKm: 0, isEmptyReturn: false });
      }
      if (destRes.label) {
        rawStops.push({ label: destRes.label, legKm: Number(input.loadedKm || 0), isEmptyReturn: false });
      }
      if (input.tripMode !== 'one_way') {
        const retRes = resolveStationText(input.returnTo || originRes.label);
        if (retRes.label) {
          rawStops.push({
            label: retRes.label,
            legKm: Number(input.returnKm || input.loadedKm || 0),
            isEmptyReturn: input.tripMode !== 'backload_return',
          });
        }
      }
    }

    if (rawStops.length < 2) {
      return res.json(
        buildUnavailableTollResponse(
          'Select at least two valid route stations (Origin and Destination) before fetching tolls.'
        )
      );
    }

    const isMultiStop = rawStops.length > 3 || (rawStops.length === 3 && input.stops && input.stops.length === 3 && rawStops[0].label.toLowerCase() !== rawStops[2].label.toLowerCase());
    const effectiveOrigin = rawStops[0].label;
    const effectiveDestination = rawStops[isMultiStop ? rawStops.length - 1 : 1].label;
    const effectiveReturn =
      !isMultiStop && rawStops.length === 3
        ? rawStops[2].label
        : input.tripMode === 'one_way'
        ? ''
        : rawStops[rawStops.length - 1].label;

    const stopLabels = rawStops.map((s) => s.label);
    const routeKey = normalizeRouteKey({
      origin: effectiveOrigin,
      destination: effectiveDestination,
      returnTo: effectiveReturn,
      tripMode: input.tripMode,
      tollCategory: input.tollCategory,
      stops: rawStops.length > 2 ? stopLabels : undefined,
    });

    // Check cache first if not forceRefresh
    if (!input.forceRefresh) {
      const [cached] = await db
        .select()
        .from(routeIntelligenceCache)
        .where(and(eq(routeIntelligenceCache.companyId, cid), eq(routeIntelligenceCache.routeKey, routeKey)))
        .limit(1);

      if (cached && cached.intelPayload && Object.keys(cached.intelPayload).length > 0) {
        const ageHours = (Date.now() - new Date(cached.updatedAt).getTime()) / (1000 * 60 * 60);
        if (cached.isVerified || ageHours < 72) {
          const payload = cached.intelPayload as unknown as RouteTollAndIntelResponse;
          return res.json({
            ...payload,
            tollPlazas: ((cached.tollPlazas || payload.tollPlazas || []) as unknown) as TollPlazaEstimate[],
            totalRoundTripToll:
              cached.totalTollAmount !== null
                ? Number(cached.totalTollAmount)
                : payload.totalRoundTripToll || 0,
            highways: cached.highways?.length ? cached.highways : payload.highways || [],
            cached: true,
            isVerified: cached.isVerified,
            sourceMode: cached.isVerified ? 'verified_cache' : payload.sourceMode || 'ai_estimate',
          });
        }
      }
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.json(
        buildUnavailableTollResponse(
          'Automatic toll lookup service is not configured. Enter or adjust your FASTag toll manually below and save as a verified route.'
        )
      );
    }

    const catMeta = getTollCategoryMeta(input.tollCategory);
    const legs: Array<{
      index: number;
      from: string;
      to: string;
      fromIndia: string;
      toIndia: string;
      distanceKm: number;
      isEmptyReturn: boolean;
      legLabel: string;
    }> = [];

    for (let i = 0; i < rawStops.length - 1; i++) {
      const fromSt = rawStops[i];
      const toSt = rawStops[i + 1];
      const fromRes = resolveStationText(fromSt.label);
      const toRes = resolveStationText(toSt.label);
      legs.push({
        index: i + 1,
        from: fromSt.label,
        to: toSt.label,
        fromIndia: fromRes.indiaQuery,
        toIndia: toRes.indiaQuery,
        distanceKm: Number(toSt.legKm || 0),
        isEmptyReturn: toSt.isEmptyReturn,
        legLabel: `Leg ${i + 1}: ${fromSt.label} → ${toSt.label}`,
      });
    }

    const isSimpleRoundTrip =
      legs.length === 2 &&
      rawStops[0].label.trim().toLowerCase() === rawStops[2].label.trim().toLowerCase();
    const isOneWay = legs.length === 1;

    const legListPrompt = legs
      .map(
        (l) =>
          `  - ${l.legLabel} (${l.fromIndia} -> ${l.toIndia})${l.distanceKm > 0 ? ` — approx ${Math.round(l.distanceKm)} km` : ''}${l.isEmptyReturn ? ' [Empty Return Leg]' : ' [Loaded Leg]'}`
      )
      .join('\n');

    const prompt = `Estimate accurate Indian National Highway (NHAI) FASTag toll plazas, highway numbers, diesel prices, and heavy-vehicle route advisories for this commercial freight trip in India:

Full Route Sequence (${rawStops.length} stops, ${legs.length} ${legs.length === 1 ? 'leg' : 'legs'}):
${legListPrompt}

- Vehicle Type & NHAI Toll Category: ${input.vehicleType} (${catMeta.label})
- Company's Current Regular Diesel Pump Rate: ₹${input.companyDieselRate.toFixed(2)}/Litre
- Total Planned Distance: ${Math.round(input.loadedKm + input.returnKm)} km

Return ONLY a valid JSON object (no markdown fences, no commentary outside JSON) with this exact structure:
{
  "tollPlazas": [
    {
      "name": "Surajbari Toll Plaza",
      "highway": "NH-27",
      "state": "Gujarat",
      "leg": "both",
      "legIndex": 1,
      "legLabel": "Leg 1: Kandla → Panipat",
      "oneWayFee": 520,
      "returnFee24Hr": 260,
      "roundTripFee": 780,
      "notes": "NHAI FASTag commercial rate"
    }
  ],
  "totalOneWayToll": 1850,
  "totalRoundTripToll": 3250,
  "tollNotes": "Based on NHAI ${catMeta.shortLabel} FASTag rates across all ${legs.length} leg(s). Adjust if exact FASTag statement differs.",
  "highways": ["NH-27", "NH-48", "NH-44"],
  "trafficSummary": "Brief typical highway traffic status along this corridor.",
  "weatherSummary": "Brief typical weather & visibility notes for the corridor.",
  "heavyVehicleAdvisories": [
    "City no-entry timing or ring road advisory for heavy commercial vehicles",
    "Key weighbridge, border checkpost, or port gate advisory"
  ],
  "dieselPrices": [
    {
      "location": "${rawStops[0].label}",
      "state": "India",
      "pricePerLitre": 90.45,
      "recommendation": "Compare with company regular pump rate"
    }
  ],
  "bestRefuelTip": "Concise 1-sentence owner tip comparing diesel prices along the stops vs ₹${input.companyDieselRate.toFixed(2)}/L."
}

Important rules:
1. Cover ALL ${legs.length} leg(s) listed above in sequence. For multi-stop routes (more than 2 unique stations), list the major real NHAI / state toll plazas for EACH leg with the exact "legIndex" (1..${legs.length}) and "legLabel" matching the leg above, setting "oneWayFee" to the single-pass ${catMeta.shortLabel} fee on that leg, "returnFee24Hr" to 0 (unless that exact plaza is crossed again within 24 hours on a simple round trip), and "roundTripFee" equal to the actual fee incurred on that leg.
2. For a simple 2-leg same-corridor round trip (${isSimpleRoundTrip ? 'YES — this IS a simple round trip' : 'NO'}), you may list each plaza once with leg="both", oneWayFee, returnFee24Hr, and roundTripFee = oneWayFee + returnFee24Hr (or 2 * oneWayFee if >24h).
3. For a 1-leg one-way trip (${isOneWay ? 'YES' : 'NO'}), set returnFee24Hr=0 and roundTripFee=oneWayFee.
4. Use realistic ${catMeta.label} commercial rates (NOT car/jeep rates!). Heavy 4-6 axle trucks typically pay ₹250–₹950 per major NHAI plaza per crossing.
5. Ensure totalRoundTripToll equals the sum of tollPlazas[].roundTripFee across all legs.
6. Provide approximate current Indian diesel prices (INR/Litre) for major states/cities along the stops.`;

    let response: any;
    let usedLiveSearch = false;
    try {
      const result = await generateWithFallback(ai, {
        contents: prompt,
        systemInstruction:
          'You are an Indian highway logistics & NHAI FASTag intelligence engine. Always return a single strictly valid JSON object with realistic heavy commercial vehicle toll plazas across every leg of the requested Indian route.',
        useSearch: true,
        expectJson: true,
      });
      response = result.response;
      usedLiveSearch = result.usedLiveSearch;
    } catch (aiErr: any) {
      console.error('[route-intel/ai-tolls-and-intel] All AI tiers unavailable:', String(aiErr?.message || aiErr).slice(0, 240));
      return res.json(
        buildUnavailableTollResponse(
          'Live automatic toll lookup is temporarily unavailable due to upstream service limits. Enter or adjust your estimated FASTag toll manually below.'
        )
      );
    }

    const parsed = extractJsonObject(response?.text || '');
    const sources = extractGroundingSources(response);

    if (!parsed) {
      return res.json(
        buildUnavailableTollResponse(
          'Could not parse toll plaza breakdown for this corridor right now. Please retry or enter your estimated toll manually below.'
        )
      );
    }

    const tollPlazas: TollPlazaEstimate[] = Array.isArray(parsed.tollPlazas)
      ? parsed.tollPlazas
          .filter((p: any) => p && p.name)
          .map((p: any) => {
            const oneWay = Math.max(0, Math.round(Number(p.oneWayFee) || 0));
            const rawLegIdx = Number(p.legIndex);
            const matchedLeg =
              Number.isInteger(rawLegIdx) && rawLegIdx >= 1 && rawLegIdx <= legs.length
                ? legs[rawLegIdx - 1]
                : null;
            const ret24 = isSimpleRoundTrip
              ? Math.max(0, Math.round(Number(p.returnFee24Hr) || 0))
              : 0;
            const rt = isOneWay
              ? oneWay
              : isSimpleRoundTrip
              ? Math.max(oneWay, Math.round(Number(p.roundTripFee) || oneWay + (ret24 || oneWay)))
              : Math.max(oneWay, Math.round(Number(p.roundTripFee) || oneWay));
            return {
              name: String(p.name).trim(),
              highway: p.highway ? String(p.highway).trim() : undefined,
              state: p.state ? String(p.state).trim() : undefined,
              leg: p.leg
                ? String(p.leg).trim()
                : isSimpleRoundTrip
                ? 'both'
                : matchedLeg
                ? `leg_${matchedLeg.index}`
                : 'onward',
              legIndex: matchedLeg?.index,
              legLabel: p.legLabel
                ? String(p.legLabel).trim()
                : matchedLeg?.legLabel,
              oneWayFee: oneWay,
              returnFee24Hr: ret24,
              roundTripFee: rt,
              notes: p.notes ? String(p.notes).trim() : undefined,
            };
          })
      : [];

    const sumOneWay = tollPlazas.reduce((acc, p) => acc + p.oneWayFee, 0);
    const sumRoundTrip = tollPlazas.reduce((acc, p) => acc + p.roundTripFee, 0);
    const totalOneWayToll =
      sumOneWay > 0 ? sumOneWay : Math.max(0, Math.round(Number(parsed.totalOneWayToll) || 0));
    const totalRoundTripToll = isOneWay
      ? totalOneWayToll
      : sumRoundTrip > 0
      ? sumRoundTrip
      : Math.max(
          totalOneWayToll,
          Math.round(Number(parsed.totalRoundTripToll) || (isSimpleRoundTrip ? totalOneWayToll * 2 : totalOneWayToll))
        );

    const dieselPrices = Array.isArray(parsed.dieselPrices)
      ? parsed.dieselPrices
          .filter((d: any) => d && d.location && Number(d.pricePerLitre) > 50)
          .map((d: any) => {
            const price = Number(Number(d.pricePerLitre).toFixed(2));
            return {
              location: String(d.location).trim(),
              state: String(d.state || '').trim(),
              pricePerLitre: price,
              diffVsCompanyRate: Number((price - input.companyDieselRate).toFixed(2)),
              recommendation: d.recommendation ? String(d.recommendation).trim() : undefined,
            };
          })
      : [];

    const payload: RouteTollAndIntelResponse = {
      tollPlazas,
      totalOneWayToll,
      totalRoundTripToll,
      tollNotes: String(
        parsed.tollNotes ||
          `Estimated NHAI FASTag toll for ${catMeta.label} across ${legs.length} leg(s).`
      ),
      highways: Array.isArray(parsed.highways)
        ? parsed.highways.map((h: any) => String(h).trim()).filter(Boolean)
        : [],
      trafficSummary: String(
        parsed.trafficSummary || 'Standard highway flow; verify live congestion on the map.'
      ),
      weatherSummary: String(
        parsed.weatherSummary || 'Normal driving weather expected along the corridor.'
      ),
      heavyVehicleAdvisories: Array.isArray(parsed.heavyVehicleAdvisories)
        ? parsed.heavyVehicleAdvisories.map((a: any) => String(a).trim()).filter(Boolean)
        : [],
      dieselPrices,
      bestRefuelTip: String(parsed.bestRefuelTip || ''),
      sources,
      cached: false,
      isVerified: false,
      estimatedByAi: true,
      sourceMode: usedLiveSearch ? 'live_search' : 'ai_estimate',
      serviceUnavailable: false,
      notice:
        tollPlazas.length === 0
          ? 'No specific toll plazas were identified for this corridor. You can enter or adjust toll charges manually below.'
          : !usedLiveSearch
          ? 'Estimated using AI Indian NHAI highway tariff knowledge (live web search quota reached). You can adjust any toll figure manually and save as verified.'
          : undefined,
    };

    // Save non-verified AI cache entry so subsequent views load fast
    try {
      const [existing] = await db
        .select()
        .from(routeIntelligenceCache)
        .where(and(eq(routeIntelligenceCache.companyId, cid), eq(routeIntelligenceCache.routeKey, routeKey)))
        .limit(1);

      const totalKmCalc = Number((input.loadedKm + (isOneWay ? 0 : input.returnKm)).toFixed(2));

      if (!existing) {
        await db.insert(routeIntelligenceCache).values({
          companyId: cid,
          routeKey,
          originLabel: effectiveOrigin,
          destinationLabel: effectiveDestination,
          returnLabel: effectiveReturn || null,
          tripMode: input.tripMode,
          tollCategory: input.tollCategory,
          loadedKm: (input.loadedKm || 0).toFixed(2),
          returnKm: (isOneWay ? 0 : input.returnKm || 0).toFixed(2),
          totalKm: totalKmCalc.toFixed(2),
          totalTollAmount: totalRoundTripToll.toFixed(2),
          tollPlazas: tollPlazas as unknown as Array<Record<string, unknown>>,
          highways: payload.highways,
          intelPayload: payload as unknown as Record<string, unknown>,
          source: usedLiveSearch ? 'live_search_ai' : 'ai_estimate',
          isVerified: false,
        });
      } else if (!existing.isVerified || input.forceRefresh) {
        await db
          .update(routeIntelligenceCache)
          .set({
            totalTollAmount: totalRoundTripToll.toFixed(2),
            tollPlazas: tollPlazas as unknown as Array<Record<string, unknown>>,
            highways: payload.highways,
            intelPayload: payload as unknown as Record<string, unknown>,
            loadedKm: input.loadedKm > 0 ? input.loadedKm.toFixed(2) : existing.loadedKm,
            returnKm: !isOneWay && input.returnKm > 0 ? input.returnKm.toFixed(2) : existing.returnKm,
            totalKm: totalKmCalc > 0 ? totalKmCalc.toFixed(2) : existing.totalKm,
            updatedAt: new Date(),
          })
          .where(eq(routeIntelligenceCache.id, existing.id));
      }
    } catch (cacheErr) {
      console.warn('[route-intel] Non-fatal cache write warning:', cacheErr);
    }

    res.json(payload);
  } catch (error) {
    console.error('[route-intel/ai-tolls-and-intel] Error:', error);
    res.json(
      buildUnavailableTollResponse(
        'Automatic toll lookup encountered an unexpected issue. You can enter or adjust toll charges manually below and continue planning.'
      )
    );
  }
});

// ==================== 4. SMART LOCATION RESOLVER (TERMINAL / STATION / CONSIGNEE) ====================
const resolveLocationSchema = z.object({
  query: z.string().trim().min(2).max(260),
  cityHint: z.string().trim().max(120).optional().default(''),
  saveToMaster: z
    .object({
      kind: z.enum(['reference', 'party']),
      id: z.coerce.number().int().positive(),
    })
    .optional(),
});

routeIntelRouter.post('/resolve-location', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const input = resolveLocationSchema.parse(req.body);
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'AI location lookup unavailable (GEMINI_API_KEY missing). Enter address/coordinates manually.' });
    }

    const searchPhrase = input.cityHint && !input.query.toLowerCase().includes(input.cityHint.toLowerCase())
      ? `${input.query}, ${input.cityHint}, India`
      : `${input.query}, India`;

    const prompt = `Use Google Search to resolve the exact real-world Indian industrial/port/plant location for: "${searchPhrase}".
Return ONLY a valid JSON object:
{
  "mapAddress": "Full clean Google Maps searchable address with area, city, state, India",
  "landmark": "Nearest port gate, industrial estate, GIDC phase, or highway junction",
  "latitude": 23.0056,
  "longitude": 70.2185,
  "confidence": "high"
}
If exact coordinates are uncertain, return the industrial area/port/city center coordinates in India and set confidence to "medium".`;

    const { response } = await generateWithFallback(ai, {
      contents: prompt,
      systemInstruction: 'Resolve Indian logistics terminal, station, or factory addresses using Google Search. Output strictly JSON.',
      useSearch: true,
      expectJson: true,
    });
    const parsed = extractJsonObject(response.text || '');
    const sources = extractGroundingSources(response);

    if (!parsed || !parsed.mapAddress) {
      return res.status(404).json({ error: 'Could not resolve this location automatically. Enter the address manually.' });
    }

    const lat = parseOptionalNumber(parsed.latitude);
    const lng = parseOptionalNumber(parsed.longitude);
    const validLat = lat !== null && lat >= 6 && lat <= 38 ? Number(lat.toFixed(6)) : null;
    const validLng = lng !== null && lng >= 67 && lng <= 98 ? Number(lng.toFixed(6)) : null;
    const mapAddress = String(parsed.mapAddress).trim();
    const landmark = parsed.landmark ? String(parsed.landmark).trim() : '';

    if (input.saveToMaster) {
      const cid = req.companyId!;
      if (input.saveToMaster.kind === 'party') {
        await db
          .update(consignorsConsignees)
          .set({
            mapAddress,
            landmark: landmark || null,
            latitude: validLat !== null ? validLat.toFixed(6) : null,
            longitude: validLng !== null ? validLng.toFixed(6) : null,
          })
          .where(and(eq(consignorsConsignees.id, input.saveToMaster.id), eq(consignorsConsignees.companyId, cid)));
      } else {
        const [ref] = await db
          .select()
          .from(referenceMasters)
          .where(and(eq(referenceMasters.id, input.saveToMaster.id), eq(referenceMasters.companyId, cid)))
          .limit(1);
        if (ref) {
          await db
            .update(referenceMasters)
            .set({
              meta: {
                ...(ref.meta || {}),
                mapAddress,
                landmark: landmark || undefined,
                latitude: validLat,
                longitude: validLng,
              },
            })
            .where(eq(referenceMasters.id, ref.id));
        }
      }
    }

    res.json({
      mapAddress,
      landmark,
      latitude: validLat,
      longitude: validLng,
      confidence: String(parsed.confidence || 'medium'),
      sources,
    });
  } catch (error) {
    console.error('[route-intel/resolve-location] Error:', error);
    res.status(502).json({ error: 'Location lookup failed. Please enter address or coordinates manually.' });
  }
});

// ==================== 5. BATCH AUTO-KM COMPUTATION & CACHING FOR LR LIST ====================
const batchLrKmSchema = z.object({
  lrIds: z.array(z.coerce.number().int().positive()).min(1).max(30),
  forceRefresh: z.boolean().optional().default(false),
});

routeIntelRouter.post('/batch-lr-km', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const input = batchLrKmSchema.parse(req.body);
    const cid = req.companyId!;

    const [lrRows, refRows, partyRows, cacheRows] = await Promise.all([
      db
        .select()
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), inArray(lrs.id, input.lrIds))),
      db
        .select({
          id: referenceMasters.id,
          masterType: referenceMasters.masterType,
          name: referenceMasters.name,
          meta: referenceMasters.meta,
        })
        .from(referenceMasters)
        .where(eq(referenceMasters.companyId, cid)),
      db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, cid)),
      db.select().from(routeIntelligenceCache).where(eq(routeIntelligenceCache.companyId, cid)),
    ]);

    const partyMap = new Map(partyRows.map((p) => [p.id, p]));
    const cacheByRouteKey = new Map(cacheRows.map((c) => [c.routeKey, c]));

    const results: BatchLrKmItem[] = [];
    const pendingByRouteKey = new Map<
      string,
      {
        resolved: ReturnType<typeof buildSmartLocationForLr>;
        lrsForRoute: typeof lrRows;
      }
    >();

    for (const lr of lrRows) {
      const consignee = lr.consigneeId ? partyMap.get(lr.consigneeId) || null : null;
      const resolved = buildSmartLocationForLr({
        loadingStation: lr.loadingStation,
        destinationStation: lr.destinationStation,
        terminalJetty: lr.terminalJetty,
        returnStation: lr.returnStation,
        consignee,
        refMasters: refRows,
      });

      // Already cached on LR row?
      if (!input.forceRefresh && lr.totalRoundTripKm && Number(lr.totalRoundTripKm) > 0) {
        results.push({
          lrId: lr.id,
          loadedKm: Number(lr.loadedKm || 0),
          returnKm: Number(lr.returnKm || 0),
          totalRoundTripKm: Number(lr.totalRoundTripKm),
          estimatedTripHours: lr.estimatedTripHours ? Number(lr.estimatedTripHours) : null,
          originLabel: resolved.originLabel,
          destinationLabel: resolved.destinationLabel,
          returnLabel: resolved.returnLabel,
          source: String((lr.routeIntelCache as any)?.source || 'cached'),
        });
        continue;
      }

      const routeKey = normalizeRouteKey({
        origin: resolved.originQuery,
        destination: resolved.destinationQuery,
        returnTo: resolved.returnQuery,
        tripMode: 'round_trip',
        tollCategory: 'default_km',
      });

      // Also check any cached route with matching origin/dest/return regardless of tollCategory
      const directCache =
        cacheByRouteKey.get(routeKey) ||
        cacheRows.find(
          (c) =>
            c.routeKey.startsWith(
              `${normalizeRouteKey({
                origin: resolved.originQuery,
                destination: resolved.destinationQuery,
                returnTo: resolved.returnQuery,
                tripMode: 'round_trip',
                tollCategory: '',
              }).slice(0, -1)}`
            ) && Number(c.totalKm) > 0
        );

      if (!input.forceRefresh && directCache && Number(directCache.totalKm) > 0) {
        const loadedKm = Number(directCache.loadedKm || 0);
        const returnKm = Number(directCache.returnKm || 0);
        const totalKm = Number(directCache.totalKm || loadedKm + returnKm);
        const hrs =
          directCache.onwardMinutes || directCache.returnMinutes
            ? Number((((directCache.onwardMinutes || 0) + (directCache.returnMinutes || 0)) / 60).toFixed(1))
            : null;

        await db
          .update(lrs)
          .set({
            loadedKm: loadedKm.toFixed(2),
            returnKm: returnKm.toFixed(2),
            totalRoundTripKm: totalKm.toFixed(2),
            estimatedTripHours: hrs !== null ? hrs.toFixed(2) : null,
            routeIntelCache: {
              originLabel: resolved.originLabel,
              destinationLabel: resolved.destinationLabel,
              returnLabel: resolved.returnLabel,
              source: directCache.isVerified ? 'manual_verified' : directCache.source,
            },
          })
          .where(and(eq(lrs.id, lr.id), eq(lrs.companyId, cid)));

        results.push({
          lrId: lr.id,
          loadedKm,
          returnKm,
          totalRoundTripKm: totalKm,
          estimatedTripHours: hrs,
          originLabel: resolved.originLabel,
          destinationLabel: resolved.destinationLabel,
          returnLabel: resolved.returnLabel,
          source: directCache.isVerified ? 'manual_verified' : directCache.source,
        });
        continue;
      }

      const existingGroup = pendingByRouteKey.get(routeKey);
      if (existingGroup) {
        existingGroup.lrsForRoute.push(lr);
      } else {
        pendingByRouteKey.set(routeKey, { resolved, lrsForRoute: [lr] });
      }
    }

    // Compute uncached unique routes (cap at 10 unique pairs per request for responsiveness)
    const uniqueEntries = Array.from(pendingByRouteKey.entries()).slice(0, 10);
    const aiFallbackPairs: Array<{
      routeKey: string;
      resolved: ReturnType<typeof buildSmartLocationForLr>;
      lrsForRoute: typeof lrRows;
    }> = [];

    for (const [routeKey, group] of uniqueEntries) {
      const { resolved, lrsForRoute } = group;
      const onward = await computeGoogleRoutesRestLeg(
        { query: resolved.originQuery, lat: resolved.originLat, lng: resolved.originLng },
        { query: resolved.destinationQuery, lat: resolved.destinationLat, lng: resolved.destinationLng }
      );

      if (onward && onward.distanceKm > 0) {
        const sameReturnAsOrigin =
          resolved.returnQuery.trim().toLowerCase() === resolved.originQuery.trim().toLowerCase();
        const retLeg = sameReturnAsOrigin
          ? onward
          : (await computeGoogleRoutesRestLeg(
              { query: resolved.destinationQuery, lat: resolved.destinationLat, lng: resolved.destinationLng },
              { query: resolved.returnQuery, lat: resolved.returnLat, lng: resolved.returnLng }
            )) || onward;

        const loadedKm = Number(onward.distanceKm.toFixed(1));
        const returnKm = Number(retLeg.distanceKm.toFixed(1));
        const totalKm = Number((loadedKm + returnKm).toFixed(1));
        const totalMinutes = (onward.durationMinutes || 0) + (retLeg.durationMinutes || 0);
        const estHours = Number((totalMinutes / 60).toFixed(1));

        await db
          .insert(routeIntelligenceCache)
          .values({
            companyId: cid,
            routeKey,
            originLabel: resolved.originLabel,
            destinationLabel: resolved.destinationLabel,
            returnLabel: resolved.returnLabel,
            tripMode: 'round_trip',
            tollCategory: 'default_km',
            loadedKm: loadedKm.toFixed(2),
            returnKm: returnKm.toFixed(2),
            totalKm: totalKm.toFixed(2),
            onwardMinutes: onward.durationMinutes,
            returnMinutes: retLeg.durationMinutes,
            source: 'google_routes',
            isVerified: false,
          })
          .onConflictDoUpdate({
            target: [routeIntelligenceCache.companyId, routeIntelligenceCache.routeKey],
            set: {
              loadedKm: loadedKm.toFixed(2),
              returnKm: returnKm.toFixed(2),
              totalKm: totalKm.toFixed(2),
              onwardMinutes: onward.durationMinutes,
              returnMinutes: retLeg.durationMinutes,
              source: 'google_routes',
              updatedAt: new Date(),
            },
          });

        for (const lr of lrsForRoute) {
          await db
            .update(lrs)
            .set({
              loadedKm: loadedKm.toFixed(2),
              returnKm: returnKm.toFixed(2),
              totalRoundTripKm: totalKm.toFixed(2),
              estimatedTripHours: estHours.toFixed(2),
              routeIntelCache: {
                originLabel: resolved.originLabel,
                destinationLabel: resolved.destinationLabel,
                returnLabel: resolved.returnLabel,
                source: 'google_routes',
              },
            })
            .where(and(eq(lrs.id, lr.id), eq(lrs.companyId, cid)));

          results.push({
            lrId: lr.id,
            loadedKm,
            returnKm,
            totalRoundTripKm: totalKm,
            estimatedTripHours: estHours,
            originLabel: resolved.originLabel,
            destinationLabel: resolved.destinationLabel,
            returnLabel: resolved.returnLabel,
            source: 'google_routes',
          });
        }
      } else {
        aiFallbackPairs.push({ routeKey, resolved, lrsForRoute });
      }
    }

    // Batch AI highway distance fallback when Google Routes REST key is unavailable or referer-restricted
    if (aiFallbackPairs.length > 0) {
      const ai = getGeminiClient();
      if (ai) {
        try {
          const pairList = aiFallbackPairs.map((p, idx) => ({
            index: idx,
            origin: p.resolved.originQuery,
            destination: p.resolved.destinationQuery,
            returnTo: p.resolved.returnQuery,
          }));

          const prompt = `Estimate realistic Indian NH/SH heavy-truck road driving distances (in KM) and driving time (in hours) for these round-trip corridors:
${JSON.stringify(pairList, null, 2)}

Return ONLY valid JSON:
{
  "routes": [
    { "index": 0, "loadedKm": 315, "returnKm": 315, "totalHours": 14.5 }
  ]
}
Use actual Indian highway road distances (not straight-line air distance).`;

          const { response: aiResp } = await generateWithFallback(ai, {
            contents: prompt,
            systemInstruction: 'Return accurate Indian highway driving distances in JSON format only.',
            useSearch: true,
            expectJson: true,
          });
          const parsed = extractJsonObject(aiResp.text || '');
          const routesArr: any[] = Array.isArray(parsed?.routes) ? parsed.routes : [];

          for (const item of routesArr) {
            const pair = aiFallbackPairs[Number(item.index)];
            if (!pair) continue;
            const loadedKm = Math.max(1, Number(Number(item.loadedKm || 0).toFixed(1)));
            const returnKm = Math.max(1, Number(Number(item.returnKm || loadedKm).toFixed(1)));
            const totalKm = Number((loadedKm + returnKm).toFixed(1));
            const estHours = Number(item.totalHours) > 0 ? Number(Number(item.totalHours).toFixed(1)) : Number((totalKm / 45).toFixed(1));
            const halfMinutes = Math.round((estHours * 60) / 2);

            await db
              .insert(routeIntelligenceCache)
              .values({
                companyId: cid,
                routeKey: pair.routeKey,
                originLabel: pair.resolved.originLabel,
                destinationLabel: pair.resolved.destinationLabel,
                returnLabel: pair.resolved.returnLabel,
                tripMode: 'round_trip',
                tollCategory: 'default_km',
                loadedKm: loadedKm.toFixed(2),
                returnKm: returnKm.toFixed(2),
                totalKm: totalKm.toFixed(2),
                onwardMinutes: halfMinutes,
                returnMinutes: halfMinutes,
                source: 'ai_estimate',
                isVerified: false,
              })
              .onConflictDoUpdate({
                target: [routeIntelligenceCache.companyId, routeIntelligenceCache.routeKey],
                set: {
                  loadedKm: loadedKm.toFixed(2),
                  returnKm: returnKm.toFixed(2),
                  totalKm: totalKm.toFixed(2),
                  onwardMinutes: halfMinutes,
                  returnMinutes: halfMinutes,
                  source: 'ai_estimate',
                  updatedAt: new Date(),
                },
              });

            for (const lr of pair.lrsForRoute) {
              await db
                .update(lrs)
                .set({
                  loadedKm: loadedKm.toFixed(2),
                  returnKm: returnKm.toFixed(2),
                  totalRoundTripKm: totalKm.toFixed(2),
                  estimatedTripHours: estHours.toFixed(2),
                  routeIntelCache: {
                    originLabel: pair.resolved.originLabel,
                    destinationLabel: pair.resolved.destinationLabel,
                    returnLabel: pair.resolved.returnLabel,
                    source: 'ai_estimate',
                  },
                })
                .where(and(eq(lrs.id, lr.id), eq(lrs.companyId, cid)));

              results.push({
                lrId: lr.id,
                loadedKm,
                returnKm,
                totalRoundTripKm: totalKm,
                estimatedTripHours: estHours,
                originLabel: pair.resolved.originLabel,
                destinationLabel: pair.resolved.destinationLabel,
                returnLabel: pair.resolved.returnLabel,
                source: 'ai_estimate',
              });
            }
          }
        } catch (aiErr) {
          console.warn('[route-intel/batch-lr-km] AI fallback warning:', aiErr);
        }
      }
    }

    res.json({ items: results });
  } catch (error) {
    console.error('[route-intel/batch-lr-km] Error:', error);
    res.status(500).json({ error: 'Failed to compute batch LR distances' });
  }
});

// ==================== 6. SAVE VERIFIED ROUTE DISTANCE, TOLL & BENCHMARK ====================
const saveVerifiedRouteSchema = z.object({
  originLabel: z.string().trim().min(1).max(240),
  destinationLabel: z.string().trim().min(1).max(240),
  returnLabel: z.string().trim().max(240).optional().nullable(),
  stops: z.array(z.string().trim().min(1).max(240)).max(50).optional(),
  tripMode: z.enum(['round_trip', 'custom_return', 'one_way', 'backload_return']).default('round_trip'),
  tollCategory: z.string().trim().default('4_6_axle'),
  loadedKm: z.coerce.number().min(0).max(30000),
  returnKm: z.coerce.number().min(0).max(30000).default(0),
  onwardMinutes: z.coerce.number().int().min(0).optional().nullable(),
  returnMinutes: z.coerce.number().int().min(0).optional().nullable(),
  totalTollAmount: z.coerce.number().min(0).max(500000),
  tollPlazas: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  highways: z.array(z.string()).optional().default([]),
  intelPayload: z.record(z.string(), z.unknown()).optional().nullable(),
  lrId: z.coerce.number().int().positive().optional().nullable(),
  syncToBenchmark: z.boolean().optional().default(false),
  vehicleType: z.string().trim().max(100).optional().nullable(),
  idealFuelQty: z.coerce.number().min(0).max(50000).optional().nullable(),
  fromStationName: z.string().trim().max(140).optional().nullable(),
  toStationName: z.string().trim().max(140).optional().nullable(),
});

routeIntelRouter.post('/cache', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const data = saveVerifiedRouteSchema.parse(req.body);
    const cid = req.companyId!;
    const effectiveReturn = data.tripMode === 'one_way' ? '' : data.returnLabel || data.originLabel;
    const totalKm = Number((data.loadedKm + (data.tripMode === 'one_way' ? 0 : data.returnKm)).toFixed(2));
    const routeKey = normalizeRouteKey({
      origin: data.originLabel,
      destination: data.destinationLabel,
      returnTo: effectiveReturn,
      tripMode: data.tripMode,
      tollCategory: data.tollCategory,
      stops: data.stops && data.stops.length > 2 ? data.stops : undefined,
    });

    const [saved] = await db
      .insert(routeIntelligenceCache)
      .values({
        companyId: cid,
        routeKey,
        originLabel: data.originLabel,
        destinationLabel: data.destinationLabel,
        returnLabel: effectiveReturn || null,
        tripMode: data.tripMode,
        tollCategory: data.tollCategory,
        loadedKm: data.loadedKm.toFixed(2),
        returnKm: (data.tripMode === 'one_way' ? 0 : data.returnKm).toFixed(2),
        totalKm: totalKm.toFixed(2),
        onwardMinutes: data.onwardMinutes ?? null,
        returnMinutes: data.returnMinutes ?? null,
        totalTollAmount: data.totalTollAmount.toFixed(2),
        tollPlazas: data.tollPlazas,
        highways: data.highways,
        intelPayload: data.intelPayload || null,
        source: 'manual_verified',
        isVerified: true,
        verifiedBy: req.dbUser!.id,
      })
      .onConflictDoUpdate({
        target: [routeIntelligenceCache.companyId, routeIntelligenceCache.routeKey],
        set: {
          originLabel: data.originLabel,
          destinationLabel: data.destinationLabel,
          returnLabel: effectiveReturn || null,
          loadedKm: data.loadedKm.toFixed(2),
          returnKm: (data.tripMode === 'one_way' ? 0 : data.returnKm).toFixed(2),
          totalKm: totalKm.toFixed(2),
          onwardMinutes: data.onwardMinutes ?? null,
          returnMinutes: data.returnMinutes ?? null,
          totalTollAmount: data.totalTollAmount.toFixed(2),
          tollPlazas: data.tollPlazas,
          highways: data.highways,
          intelPayload: data.intelPayload || null,
          source: 'manual_verified',
          isVerified: true,
          verifiedBy: req.dbUser!.id,
          updatedAt: new Date(),
        },
      })
      .returning();

    // Update linked LR cached round-trip KM if provided
    if (data.lrId) {
      const totalMins = (data.onwardMinutes || 0) + (data.returnMinutes || 0);
      await db
        .update(lrs)
        .set({
          returnStation: effectiveReturn || null,
          loadedKm: data.loadedKm.toFixed(2),
          returnKm: (data.tripMode === 'one_way' ? 0 : data.returnKm).toFixed(2),
          totalRoundTripKm: totalKm.toFixed(2),
          estimatedTripHours: totalMins > 0 ? (totalMins / 60).toFixed(2) : null,
          routeIntelCache: {
            originLabel: data.originLabel,
            destinationLabel: data.destinationLabel,
            returnLabel: effectiveReturn || null,
            totalTollAmount: data.totalTollAmount,
            source: 'manual_verified',
          },
        })
        .where(and(eq(lrs.id, data.lrId), eq(lrs.companyId, cid)));
    }

    // Optionally sync to Route Benchmarks Master
    let benchmarkSynced = false;
    if (data.syncToBenchmark) {
      const fromSt = (data.fromStationName || data.originLabel).trim().slice(0, 140);
      const toSt = (data.toStationName || data.destinationLabel).trim().slice(0, 140);
      const vType = data.vehicleType?.trim() || null;
      const existingBenches = await db
        .select()
        .from(routeBenchmarks)
        .where(eq(routeBenchmarks.companyId, cid));
      const matched = existingBenches.find(
        (b) =>
          b.fromStation.trim().toLowerCase() === fromSt.toLowerCase() &&
          b.toStation.trim().toLowerCase() === toSt.toLowerCase() &&
          (b.vehicleType || '').trim().toLowerCase() === (vType || '').toLowerCase()
      );

      const fuelQtyStr = (data.idealFuelQty ?? 0).toFixed(2);
      const tollStr = data.totalTollAmount.toFixed(2);
      const distStr = totalKm.toFixed(2);

      if (matched) {
        await db
          .update(routeBenchmarks)
          .set({
            idealFuelQty: fuelQtyStr,
            idealFastagAmount: tollStr,
            distanceKm: distStr,
            remarks: `Verified ${data.tripMode.replace('_', ' ')} (${data.loadedKm} + ${data.returnKm} km) from Route Planner`,
            updatedAt: new Date(),
          })
          .where(eq(routeBenchmarks.id, matched.id));
      } else {
        await db.insert(routeBenchmarks).values({
          companyId: cid,
          fromStation: fromSt,
          toStation: toSt,
          vehicleType: vType,
          idealFuelQty: fuelQtyStr,
          idealFastagAmount: tollStr,
          distanceKm: distStr,
          remarks: `Verified ${data.tripMode.replace('_', ' ')} (${data.loadedKm} + ${data.returnKm} km) from Route Planner`,
          status: 'active',
        });
      }
      benchmarkSynced = true;
    }

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'route_intelligence_cache',
      entityId: saved.id,
      summary: `Verified route ${data.originLabel} → ${data.destinationLabel}${effectiveReturn ? ` → ${effectiveReturn}` : ''} (${totalKm} km, Toll ₹${data.totalTollAmount})`,
    });

    res.json({ saved, benchmarkSynced });
  } catch (error) {
    console.error('[route-intel/cache] Error:', error);
    res.status(400).json({ error: error instanceof z.ZodError ? error.issues[0]?.message : 'Failed to save verified route' });
  }
});

// ==================== 7. LR ACTUALS VS PLANNED BUDGET LEAK DETECTOR ====================
routeIntelRouter.get('/lr-actuals/:lrId', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const lrId = Number(req.params.lrId);
    if (!Number.isInteger(lrId) || lrId <= 0) {
      return res.status(400).json({ error: 'Invalid LR ID' });
    }
    const cid = req.companyId!;

    const [lr] = await db
      .select()
      .from(lrs)
      .where(and(eq(lrs.id, lrId), eq(lrs.companyId, cid)))
      .limit(1);
    if (!lr) return res.status(404).json({ error: 'LR not found' });

    const [
      vehRows,
      drvRows,
      custRows,
      partyRows,
      refRows,
      dRows,
      expRows,
      fRates,
      salRates,
    ] = await Promise.all([
      db.select().from(vehicles).where(and(eq(vehicles.id, lr.vehicleId), eq(vehicles.companyId, cid))).limit(1),
      db.select().from(drivers).where(and(eq(drivers.id, lr.driverId), eq(drivers.companyId, cid))).limit(1),
      db.select().from(customers).where(and(eq(customers.id, lr.customerId), eq(customers.companyId, cid))).limit(1),
      lr.consigneeId
        ? db
            .select()
            .from(consignorsConsignees)
            .where(and(eq(consignorsConsignees.id, lr.consigneeId), eq(consignorsConsignees.companyId, cid)))
            .limit(1)
        : Promise.resolve([]),
      db
        .select({
          id: referenceMasters.id,
          masterType: referenceMasters.masterType,
          name: referenceMasters.name,
          meta: referenceMasters.meta,
        })
        .from(referenceMasters)
        .where(eq(referenceMasters.companyId, cid)),
      db.select().from(dieselEntries).where(and(eq(dieselEntries.companyId, cid), eq(dieselEntries.vehicleId, lr.vehicleId))),
      db.select().from(vehicleExpenses).where(and(eq(vehicleExpenses.companyId, cid), eq(vehicleExpenses.vehicleId, lr.vehicleId))),
      db.select().from(freightRates).where(eq(freightRates.companyId, cid)),
      db.select().from(vehicleSalaryRates).where(eq(vehicleSalaryRates.companyId, cid)),
    ]);

    const veh = vehRows[0];
    const drv = drvRows[0];
    const cust = custRows[0];
    const consignee = partyRows[0] || null;

    const resolvedEndpoints = buildSmartLocationForLr({
      loadingStation: lr.loadingStation,
      destinationStation: lr.destinationStation,
      terminalJetty: lr.terminalJetty,
      returnStation: lr.returnStation,
      consignee,
      refMasters: refRows,
    });

    // Date window for matching unlinked vehicle diesel/expenses to this trip
    const lrDateMs = Date.parse(lr.lrDate);
    const unloadMs = lr.unloadingDate ? Date.parse(lr.unloadingDate) : lrDateMs + 4 * 86400000;
    const winStart = Number.isFinite(lrDateMs) ? lrDateMs - 1 * 86400000 : 0;
    const winEnd = Number.isFinite(unloadMs) ? Math.max(unloadMs, lrDateMs) + 2 * 86400000 : Infinity;

    const isInTripWindow = (dStr: string) => {
      const ms = Date.parse(dStr);
      return Number.isFinite(ms) && ms >= winStart && ms <= winEnd;
    };

    const normLrNo = lr.lrNumber.trim().toLowerCase();

    const matchedDiesel = dRows
      .filter((d) => {
        if (d.lrId === lr.id) return true;
        if (d.lrNumber && d.lrNumber.trim().toLowerCase() === normLrNo) return true;
        return !d.lrId && isInTripWindow(d.entryDate);
      })
      .map((d) => ({
        id: d.id,
        entryDate: d.entryDate,
        pumpName: d.pumpName,
        quantityLitres: Number(d.quantityLitres || 0),
        ratePerLitre: Number(d.ratePerLitre || 0),
        totalAmount: Number(d.totalAmount || 0),
        odometerReading: d.odometerReading,
        matchType: (d.lrId === lr.id || (d.lrNumber && d.lrNumber.trim().toLowerCase() === normLrNo)
          ? 'exact_lr'
          : 'vehicle_window') as 'exact_lr' | 'vehicle_window',
      }));

    const matchedExpenses = expRows
      .filter((e) => {
        if (e.lrId === lr.id) return true;
        if (e.lrNumber && e.lrNumber.trim().toLowerCase() === normLrNo) return true;
        return !e.lrId && isInTripWindow(e.expenseDate);
      })
      .map((e) => ({
        id: e.id,
        expenseDate: e.expenseDate,
        category: e.category,
        amount: Number(e.amount || 0),
        paymentMode: e.paymentMode,
        remarks: e.remarks,
        matchType: (e.lrId === lr.id || (e.lrNumber && e.lrNumber.trim().toLowerCase() === normLrNo)
          ? 'exact_lr'
          : 'vehicle_window') as 'exact_lr' | 'vehicle_window',
      }));

    const isTollExpense = (e: { category: string; paymentMode: string }) => {
      const cat = e.category.toLowerCase();
      return e.paymentMode === 'fastag' || cat.includes('toll') || cat.includes('fastag') || cat.includes('nhai');
    };

    const tollEntries = matchedExpenses.filter(isTollExpense);
    const otherEntries = matchedExpenses.filter((e) => !isTollExpense(e));

    const totalLitres = matchedDiesel.reduce((s, d) => s + d.quantityLitres, 0);
    const totalDieselCost = matchedDiesel.reduce((s, d) => s + d.totalAmount, 0);
    const totalTollCost = tollEntries.reduce((s, e) => s + e.amount, 0);
    const totalOtherCost = otherEntries.reduce((s, e) => s + e.amount, 0);

    // Auto-suggest driver salary & freight rate from Freight Rate Master / Vehicle Salary Rate / Driver Master
    const matchedFreight = fRates.find(
      (r) =>
        r.customerId === lr.customerId &&
        r.fromStation.trim().toLowerCase() === lr.loadingStation.trim().toLowerCase() &&
        r.toStation.trim().toLowerCase() === lr.destinationStation.trim().toLowerCase()
    );
    const matchedVehSal = salRates.find((s) => s.vehicleId === lr.vehicleId);
    const suggestedDriverSalary =
      Number(matchedFreight?.driverSalaryRate || 0) ||
      Number(matchedVehSal?.dailySalaryRate || 0) ||
      Number(drv?.salaryRate || 0) ||
      0;

    const payload: LrActualsComparisonResponse = {
      lr: {
        id: lr.id,
        lrNumber: lr.lrNumber,
        lrDate: lr.lrDate,
        vehicleId: lr.vehicleId,
        vehicleNumber: veh?.registrationNumber || `Vehicle #${lr.vehicleId}`,
        vehicleType: veh?.vehicleType || '',
        driverId: lr.driverId,
        driverName: drv ? `${drv.fullName} S/o ${drv.fatherName}` : `Driver #${lr.driverId}`,
        customerId: lr.customerId,
        customerName: cust?.customerName || `Customer #${lr.customerId}`,
        consigneeId: lr.consigneeId,
        consigneeName: consignee?.name || '',
        consigneeLocation: consignee?.mapAddress || consignee?.address || consignee?.city || lr.destinationStation,
        productName: lr.productName,
        loadingStation: resolvedEndpoints.cleanFromName || lr.loadingStation,
        destinationStation: resolvedEndpoints.cleanToName || lr.destinationStation,
        terminalJetty: resolvedEndpoints.cleanTermName,
        returnStation: resolvedEndpoints.cleanRetName || lr.returnStation,
        netWeight: Number(lr.netWeight || 0),
        freightRate: Number(lr.freightRate || 0),
        totalFreight: Number(lr.totalFreight || 0),
        loadedKm: lr.loadedKm ? Number(lr.loadedKm) : null,
        returnKm: lr.returnKm ? Number(lr.returnKm) : null,
        totalRoundTripKm: lr.totalRoundTripKm ? Number(lr.totalRoundTripKm) : null,
      },
      resolvedEndpoints: {
        originQuery: resolvedEndpoints.originQuery,
        originLabel: resolvedEndpoints.originLabel,
        originLat: resolvedEndpoints.originLat,
        originLng: resolvedEndpoints.originLng,
        destinationQuery: resolvedEndpoints.destinationQuery,
        destinationLabel: resolvedEndpoints.destinationLabel,
        destinationLat: resolvedEndpoints.destinationLat,
        destinationLng: resolvedEndpoints.destinationLng,
        returnQuery: resolvedEndpoints.returnQuery,
        returnLabel: resolvedEndpoints.returnLabel,
        returnLat: resolvedEndpoints.returnLat,
        returnLng: resolvedEndpoints.returnLng,
      },
      suggestedDriverSalary,
      suggestedFreightRate: matchedFreight ? Number(matchedFreight.rateAmount || 0) : null,
      actualDiesel: {
        entries: matchedDiesel,
        totalLitres: Number(totalLitres.toFixed(2)),
        totalCost: Number(totalDieselCost.toFixed(2)),
        avgRatePerLitre: totalLitres > 0 ? Number((totalDieselCost / totalLitres).toFixed(2)) : null,
      },
      actualTollAndExpenses: {
        tollEntries,
        otherEntries,
        totalTollCost: Number(totalTollCost.toFixed(2)),
        totalOtherCost: Number(totalOtherCost.toFixed(2)),
      },
    };

    res.json(payload);
  } catch (error) {
    console.error('[route-intel/lr-actuals] Error:', error);
    res.status(500).json({ error: 'Failed to load LR actual expenses comparison' });
  }
});
