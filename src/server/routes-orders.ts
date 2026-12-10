import { Router } from 'express';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  customers,
  documents,
  driverVehicleAssignments,
  drivers,
  gpsPositions,
  lrs,
  orderVehiclePlans,
  partyOrders,
  suppliers,
  vehicles,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest, requirePermission } from '../middleware/auth.ts';
import { getVehicleStatusMeta, normalizeVehicleStatus } from '../shared/erp-types.ts';
import {
  DispatchConflictEntry,
  OrderVehiclePlanItem,
  PartyOrderItem,
  PartyOrderStatus,
  VehicleRecommendationItem,
} from '../shared/orders-types.ts';

export const ordersRouter = Router();

const orderSchema = z.object({
  orderNumber: z.string().trim().min(1, 'Order Number is required').max(48),
  orderDate: z.string().trim().min(8, 'Order Date is required'),
  customerId: z.coerce.number().int().positive('Select a party / customer'),
  loadingLocation: z.string().trim().min(1, 'Loading location is required').max(120),
  destinationStation: z.string().trim().min(1, 'Destination is required').max(120),
  productName: z.string().trim().min(1, 'Product is required').max(120),
  orderedQtyMt: z.coerce.number().positive('Ordered quantity (MT) must be greater than 0'),
  deliveryDeadline: z.string().trim().max(20).optional().nullable(),
  freightRate: z.coerce.number().min(0).default(0),
  rateBasis: z
    .enum([
      'loading_weight',
      'unloading_weight',
      'fixed_trip',
      'lower_of_loading_unloading',
      'per_mt',
      'per_trip',
      'per_km',
    ])
    .default('loading_weight'),
  status: z
    .enum([
      'open',
      'partially_planned',
      'planned',
      'in_progress',
      'partially_delivered',
      'completed',
      'cancelled',
    ])
    .optional(),
  remarks: z.string().trim().max(500).optional().nullable(),
  attachmentDocId: z.coerce.number().int().positive().optional().nullable(),
});

const planSchema = z.object({
  ownershipType: z.enum(['own', 'market']).default('own'),
  vehicleId: z.coerce.number().int().positive().optional().nullable(),
  vehicleNumber: z.string().trim().min(3, 'Vehicle number is required').max(32),
  marketVendorId: z.coerce.number().int().positive().optional().nullable(),
  driverId: z.coerce.number().int().positive().optional().nullable(),
  plannedQtyMt: z.coerce.number().positive('Planned MT must be greater than 0'),
  plannedDispatchDate: z.string().trim().min(8, 'Planned dispatch date is required'),
  plannedReturnDate: z.string().trim().max(20).optional().nullable(),
  status: z.enum(['planned', 'dispatched', 'loaded', 'completed', 'cancelled']).optional(),
  overrideConflict: z.boolean().optional().default(false),
  overrideReason: z.string().trim().max(400).optional().nullable(),
  remarks: z.string().trim().max(400).optional().nullable(),
});

export function computeOrderStatusFromMetrics(params: {
  currentStatus?: string | null;
  orderedQtyMt: number;
  plannedQtyMt: number;
  actualLoadedMt: number;
  deliveredMt: number;
}): PartyOrderStatus {
  if (params.currentStatus === 'cancelled') return 'cancelled';
  const ordered = Math.max(0, params.orderedQtyMt);
  const eps = 0.005;
  if (ordered > 0 && params.deliveredMt + eps >= ordered) return 'completed';
  if (params.deliveredMt > eps) return 'partially_delivered';
  if (params.actualLoadedMt > eps) return 'in_progress';
  if (ordered > 0 && params.plannedQtyMt + eps >= ordered) return 'planned';
  if (params.plannedQtyMt > eps) return 'partially_planned';
  return 'open';
}

/**
 * Recomputes order tonnage fulfillment from active order_vehicle_plans + linked lrs
 * and persists the updated status on party_orders.
 */
export async function syncOrderRollupAndStatus(
  companyId: number,
  orderId: number,
  executor: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db
): Promise<PartyOrderStatus | null> {
  const [ord] = await executor
    .select()
    .from(partyOrders)
    .where(and(eq(partyOrders.id, orderId), eq(partyOrders.companyId, companyId)))
    .limit(1);
  if (!ord) return null;

  const [plans, linkedLrs] = await Promise.all([
    executor
      .select()
      .from(orderVehiclePlans)
      .where(and(eq(orderVehiclePlans.companyId, companyId), eq(orderVehiclePlans.orderId, orderId))),
    executor
      .select({
        id: lrs.id,
        orderPlanId: lrs.orderPlanId,
        netWeight: lrs.netWeight,
        unloadingNetWeight: lrs.unloadingNetWeight,
        unloadingStatus: lrs.unloadingStatus,
      })
      .from(lrs)
      .where(and(eq(lrs.companyId, companyId), eq(lrs.orderId, orderId))),
  ]);

  const activePlans = plans.filter((p) => p.status !== 'cancelled');
  const lrByPlanId = new Map<number, (typeof linkedLrs)[number]>();
  for (const lr of linkedLrs) {
    if (lr.orderPlanId) lrByPlanId.set(lr.orderPlanId, lr);
  }

  // Planned MT = sum of active plan plannedQtyMt + any directly linked LRs that have no plan
  const directUnplannedLrMt = linkedLrs
    .filter((lr) => !lr.orderPlanId)
    .reduce((s, lr) => s + Number(lr.netWeight || 0), 0);
  const plannedQtyMt =
    activePlans.reduce((s, p) => {
      const linked = lrByPlanId.get(p.id);
      // Once LR is created for a plan, actual loaded MT supersedes planned estimate if higher
      return s + (linked ? Math.max(Number(p.plannedQtyMt || 0), Number(linked.netWeight || 0)) : Number(p.plannedQtyMt || 0));
    }, 0) + directUnplannedLrMt;

  const actualLoadedMt = linkedLrs.reduce((s, lr) => s + Number(lr.netWeight || 0), 0);
  const deliveredMt = linkedLrs
    .filter((lr) => lr.unloadingStatus === 'completed')
    .reduce((s, lr) => s + Number(lr.unloadingNetWeight || lr.netWeight || 0), 0);

  const nextStatus = computeOrderStatusFromMetrics({
    currentStatus: ord.status,
    orderedQtyMt: Number(ord.orderedQtyMt || 0),
    plannedQtyMt,
    actualLoadedMt,
    deliveredMt,
  });

  if (nextStatus !== ord.status) {
    await executor
      .update(partyOrders)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(and(eq(partyOrders.id, orderId), eq(partyOrders.companyId, companyId)));
  }

  return nextStatus;
}

async function detectDispatchConflicts(params: {
  companyId: number;
  vehicleId?: number | null;
  vehicleNumber: string;
  driverId?: number | null;
  excludePlanId?: number;
}): Promise<DispatchConflictEntry[]> {
  const conflicts: DispatchConflictEntry[] = [];
  const cid = params.companyId;
  const normVeh = params.vehicleNumber.trim().toUpperCase();

  // 1. Check active LRs (unloadingStatus = 'pending') for this vehicle
  if (params.vehicleId) {
    const activeVehLrs = await db
      .select({
        id: lrs.id,
        lrNumber: lrs.lrNumber,
        lrDate: lrs.lrDate,
        loadingStation: lrs.loadingStation,
        destinationStation: lrs.destinationStation,
        loadingStatus: lrs.loadingStatus,
      })
      .from(lrs)
      .where(
        and(
          eq(lrs.companyId, cid),
          eq(lrs.vehicleId, params.vehicleId),
          ne(lrs.unloadingStatus, 'completed')
        )
      )
      .limit(5);

    for (const lr of activeVehLrs) {
      conflicts.push({
        kind: 'vehicle_active_lr',
        entityLabel: `Vehicle ${normVeh}`,
        reference: `LR ${lr.lrNumber}`,
        route: `${lr.loadingStation} → ${lr.destinationStation}`,
        date: lr.lrDate,
        status: lr.loadingStatus || 'in_transit',
      });
    }
  }

  // 2. Check active order vehicle plans for this vehicle
  const activePlansQuery = await db
    .select({
      planId: orderVehiclePlans.id,
      orderNumber: partyOrders.orderNumber,
      loadingLocation: partyOrders.loadingLocation,
      destinationStation: partyOrders.destinationStation,
      plannedDispatchDate: orderVehiclePlans.plannedDispatchDate,
      status: orderVehiclePlans.status,
      vehicleId: orderVehiclePlans.vehicleId,
      vehicleNumber: orderVehiclePlans.vehicleNumber,
      driverId: orderVehiclePlans.driverId,
    })
    .from(orderVehiclePlans)
    .innerJoin(partyOrders, eq(orderVehiclePlans.orderId, partyOrders.id))
    .where(
      and(
        eq(orderVehiclePlans.companyId, cid),
        inArray(orderVehiclePlans.status, ['planned', 'dispatched', 'loaded']),
        params.excludePlanId ? ne(orderVehiclePlans.id, params.excludePlanId) : sql`true`
      )
    );

  for (const p of activePlansQuery) {
    const sameVeh =
      (params.vehicleId && p.vehicleId === params.vehicleId) ||
      p.vehicleNumber.trim().toUpperCase() === normVeh;
    if (sameVeh) {
      conflicts.push({
        kind: 'vehicle_active_plan',
        entityLabel: `Vehicle ${normVeh}`,
        reference: `Order ${p.orderNumber} (Plan #${p.planId})`,
        route: `${p.loadingLocation} → ${p.destinationStation}`,
        date: p.plannedDispatchDate,
        status: p.status,
      });
    }
    if (params.driverId && p.driverId === params.driverId) {
      conflicts.push({
        kind: 'driver_active_plan',
        entityLabel: `Driver #${params.driverId}`,
        reference: `Order ${p.orderNumber} (Plan #${p.planId})`,
        route: `${p.loadingLocation} → ${p.destinationStation}`,
        date: p.plannedDispatchDate,
        status: p.status,
      });
    }
  }

  // 3. Check active LRs for this driver
  if (params.driverId) {
    const activeDrvLrs = await db
      .select({
        id: lrs.id,
        lrNumber: lrs.lrNumber,
        lrDate: lrs.lrDate,
        loadingStation: lrs.loadingStation,
        destinationStation: lrs.destinationStation,
        loadingStatus: lrs.loadingStatus,
      })
      .from(lrs)
      .where(
        and(
          eq(lrs.companyId, cid),
          eq(lrs.driverId, params.driverId),
          ne(lrs.unloadingStatus, 'completed')
        )
      )
      .limit(5);

    for (const lr of activeDrvLrs) {
      conflicts.push({
        kind: 'driver_active_lr',
        entityLabel: `Driver #${params.driverId}`,
        reference: `LR ${lr.lrNumber}`,
        route: `${lr.loadingStation} → ${lr.destinationStation}`,
        date: lr.lrDate,
        status: lr.loadingStatus || 'in_transit',
      });
    }
  }

  return conflicts;
}

// ==================== LIST ORDERS WITH LIVE TONNAGE ROLLUPS ====================
ordersRouter.get('/', requirePermission('operations.view'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const [orderRows, planRows, lrRows, custRows, vehRows, drvRows, supRows] = await Promise.all([
      db
        .select()
        .from(partyOrders)
        .where(eq(partyOrders.companyId, cid))
        .orderBy(desc(partyOrders.orderDate), desc(partyOrders.id)),
      db
        .select()
        .from(orderVehiclePlans)
        .where(eq(orderVehiclePlans.companyId, cid))
        .orderBy(desc(orderVehiclePlans.plannedDispatchDate), desc(orderVehiclePlans.id)),
      db
        .select({
          id: lrs.id,
          lrNumber: lrs.lrNumber,
          lrDate: lrs.lrDate,
          orderId: lrs.orderId,
          orderPlanId: lrs.orderPlanId,
          vehicleId: lrs.vehicleId,
          driverId: lrs.driverId,
          ownershipType: lrs.ownershipType,
          netWeight: lrs.netWeight,
          unloadingNetWeight: lrs.unloadingNetWeight,
          unloadingStatus: lrs.unloadingStatus,
          loadingStatus: lrs.loadingStatus,
          billingStatus: lrs.billingStatus,
        })
        .from(lrs)
        .where(and(eq(lrs.companyId, cid), sql`${lrs.orderId} IS NOT NULL`)),
      db
        .select({ id: customers.id, customerName: customers.customerName })
        .from(customers)
        .where(eq(customers.companyId, cid)),
      db
        .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
        .from(vehicles)
        .where(eq(vehicles.companyId, cid)),
      db
        .select({ id: drivers.id, fullName: drivers.fullName, fatherName: drivers.fatherName })
        .from(drivers)
        .where(eq(drivers.companyId, cid)),
      db
        .select({ id: suppliers.id, supplierName: suppliers.supplierName })
        .from(suppliers)
        .where(eq(suppliers.companyId, cid)),
    ]);

    const custMap = new Map(custRows.map((c) => [c.id, c.customerName]));
    const vehMap = new Map(vehRows.map((v) => [v.id, v.registrationNumber]));
    const drvMap = new Map(drvRows.map((d) => [d.id, `${d.fullName} S/o ${d.fatherName}`]));
    const supMap = new Map(supRows.map((s) => [s.id, s.supplierName]));

    const plansByOrder = new Map<number, typeof planRows>();
    for (const p of planRows) {
      const list = plansByOrder.get(p.orderId) || [];
      list.push(p);
      plansByOrder.set(p.orderId, list);
    }

    const lrsByOrder = new Map<number, typeof lrRows>();
    const lrById = new Map<number, (typeof lrRows)[number]>();
    const lrByPlanId = new Map<number, (typeof lrRows)[number]>();
    for (const lr of lrRows) {
      lrById.set(lr.id, lr);
      if (lr.orderPlanId) lrByPlanId.set(lr.orderPlanId, lr);
      if (lr.orderId) {
        const list = lrsByOrder.get(lr.orderId) || [];
        list.push(lr);
        lrsByOrder.set(lr.orderId, list);
      }
    }

    const hydrated: PartyOrderItem[] = orderRows.map((ord) => {
      const oPlans = plansByOrder.get(ord.id) || [];
      const oLrs = lrsByOrder.get(ord.id) || [];
      const orderedQtyMt = Number(ord.orderedQtyMt || 0);

      const activePlans = oPlans.filter((p) => p.status !== 'cancelled');
      const directUnplannedLrMt = oLrs
        .filter((lr) => !lr.orderPlanId)
        .reduce((s, lr) => s + Number(lr.netWeight || 0), 0);

      const plannedQtyMt = Number(
        (
          activePlans.reduce((s, p) => {
            const linked = (p.linkedLrId ? lrById.get(p.linkedLrId) : undefined) || lrByPlanId.get(p.id);
            return s + (linked ? Math.max(Number(p.plannedQtyMt || 0), Number(linked.netWeight || 0)) : Number(p.plannedQtyMt || 0));
          }, 0) + directUnplannedLrMt
        ).toFixed(3)
      );

      const actualLoadedMt = Number(
        oLrs.reduce((s, lr) => s + Number(lr.netWeight || 0), 0).toFixed(3)
      );
      const deliveredMt = Number(
        oLrs
          .filter((lr) => lr.unloadingStatus === 'completed')
          .reduce((s, lr) => s + Number(lr.unloadingNetWeight || lr.netWeight || 0), 0)
          .toFixed(3)
      );

      const pendingToLoadMt = Number(Math.max(0, orderedQtyMt - actualLoadedMt).toFixed(3));
      const pendingToDeliverMt = Number(Math.max(0, orderedQtyMt - deliveredMt).toFixed(3));
      const unplannedMt = Number(Math.max(0, orderedQtyMt - plannedQtyMt).toFixed(3));
      const completionPct =
        orderedQtyMt > 0
          ? Math.min(100, Math.round((Math.max(actualLoadedMt, deliveredMt) / orderedQtyMt) * 100))
          : 0;

      const computedStatus = computeOrderStatusFromMetrics({
        currentStatus: ord.status,
        orderedQtyMt,
        plannedQtyMt,
        actualLoadedMt,
        deliveredMt,
      });

      const hydratedPlans: OrderVehiclePlanItem[] = oPlans.map((p) => {
        const linked = (p.linkedLrId ? lrById.get(p.linkedLrId) : undefined) || lrByPlanId.get(p.id);
        return {
          id: p.id,
          orderId: p.orderId,
          ownershipType: p.ownershipType === 'market' ? 'market' : 'own',
          vehicleId: p.vehicleId,
          vehicleNumber: p.vehicleNumber,
          marketVendorId: p.marketVendorId,
          marketVendorName: p.marketVendorId ? supMap.get(p.marketVendorId) || null : null,
          driverId: p.driverId,
          driverName: p.driverId ? drvMap.get(p.driverId) || null : null,
          plannedQtyMt: Number(p.plannedQtyMt || 0),
          plannedDispatchDate: p.plannedDispatchDate,
          plannedReturnDate: p.plannedReturnDate,
          status: (p.status as OrderVehiclePlanItem['status']) || 'planned',
          conflictOverride: Boolean(p.conflictOverride),
          conflictOverrideReason: p.conflictOverrideReason,
          linkedLrId: linked?.id ?? p.linkedLrId ?? null,
          linkedLrNumber: linked?.lrNumber ?? null,
          linkedLrNetWeight: linked ? Number(linked.netWeight || 0) : null,
          linkedLrUnloadingStatus: linked?.unloadingStatus ?? null,
          remarks: p.remarks,
          createdAt: p.createdAt.toISOString(),
        };
      });

      return {
        id: ord.id,
        orderNumber: ord.orderNumber,
        orderDate: ord.orderDate,
        customerId: ord.customerId,
        customerName: custMap.get(ord.customerId) || `Party #${ord.customerId}`,
        loadingLocation: ord.loadingLocation,
        destinationStation: ord.destinationStation,
        productName: ord.productName,
        orderedQtyMt,
        plannedQtyMt,
        actualLoadedMt,
        deliveredMt,
        pendingToLoadMt,
        pendingToDeliverMt,
        unplannedMt,
        completionPct,
        deliveryDeadline: ord.deliveryDeadline,
        freightRate: Number(ord.freightRate || 0),
        rateBasis: ord.rateBasis,
        status: computedStatus,
        remarks: ord.remarks,
        attachmentDocId: ord.attachmentDocId,
        planCount: activePlans.length,
        lrCount: oLrs.length,
        plans: hydratedPlans,
        linkedLrs: oLrs.map((lr) => ({
          id: lr.id,
          lrNumber: lr.lrNumber,
          lrDate: lr.lrDate,
          vehicleNumber: vehMap.get(lr.vehicleId) || `VEH-${lr.vehicleId}`,
          driverName: drvMap.get(lr.driverId) || `DRV-${lr.driverId}`,
          ownershipType: lr.ownershipType || 'own',
          netWeightMt: Number(lr.netWeight || 0),
          unloadingNetWeightMt: lr.unloadingNetWeight ? Number(lr.unloadingNetWeight) : null,
          unloadingStatus: lr.unloadingStatus,
          loadingStatus: lr.loadingStatus || 'loaded',
          billingStatus: lr.billingStatus,
        })),
        createdAt: ord.createdAt.toISOString(),
      };
    });

    res.json(hydrated);
  } catch (error) {
    console.error('[Orders API] List failed:', error);
    res.status(500).json({ error: 'Failed to load party orders' });
  }
});

// ==================== VEHICLE PLANNING BOARD RECOMMENDATIONS ====================
ordersRouter.get(
  '/planning-recommendations',
  requirePermission('operations.view'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const orderId = req.query.orderId ? Number(req.query.orderId) : null;
      let targetPendingMt = 40;
      let targetLoadingLocation = 'Kandla';

      if (orderId && Number.isInteger(orderId)) {
        const [ord] = await db
          .select()
          .from(partyOrders)
          .where(and(eq(partyOrders.id, orderId), eq(partyOrders.companyId, cid)))
          .limit(1);
        if (ord) {
          targetLoadingLocation = ord.loadingLocation;
          const existingPlans = await db
            .select({ plannedQtyMt: orderVehiclePlans.plannedQtyMt, status: orderVehiclePlans.status })
            .from(orderVehiclePlans)
            .where(and(eq(orderVehiclePlans.companyId, cid), eq(orderVehiclePlans.orderId, orderId)));
          const planned = existingPlans
            .filter((p) => p.status !== 'cancelled')
            .reduce((s, p) => s + Number(p.plannedQtyMt || 0), 0);
          targetPendingMt = Math.max(0, Number(ord.orderedQtyMt || 0) - planned);
        }
      }

      const [vehRows, drvRows, assignRows, supRows, activeLrRows, activePlanRows, recentGps] =
        await Promise.all([
          db.select().from(vehicles).where(eq(vehicles.companyId, cid)),
          db.select().from(drivers).where(eq(drivers.companyId, cid)),
          db
            .select()
            .from(driverVehicleAssignments)
            .where(eq(driverVehicleAssignments.companyId, cid))
            .orderBy(desc(driverVehicleAssignments.assignedDate), desc(driverVehicleAssignments.id)),
          db
            .select({ id: suppliers.id, supplierName: suppliers.supplierName })
            .from(suppliers)
            .where(eq(suppliers.companyId, cid)),
          db
            .select({
              id: lrs.id,
              lrNumber: lrs.lrNumber,
              lrDate: lrs.lrDate,
              vehicleId: lrs.vehicleId,
              driverId: lrs.driverId,
              loadingStation: lrs.loadingStation,
              destinationStation: lrs.destinationStation,
              loadingStatus: lrs.loadingStatus,
            })
            .from(lrs)
            .where(and(eq(lrs.companyId, cid), ne(lrs.unloadingStatus, 'completed'))),
          db
            .select({
              planId: orderVehiclePlans.id,
              orderNumber: partyOrders.orderNumber,
              loadingLocation: partyOrders.loadingLocation,
              destinationStation: partyOrders.destinationStation,
              vehicleId: orderVehiclePlans.vehicleId,
              vehicleNumber: orderVehiclePlans.vehicleNumber,
              driverId: orderVehiclePlans.driverId,
              plannedDispatchDate: orderVehiclePlans.plannedDispatchDate,
              status: orderVehiclePlans.status,
            })
            .from(orderVehiclePlans)
            .innerJoin(partyOrders, eq(orderVehiclePlans.orderId, partyOrders.id))
            .where(
              and(
                eq(orderVehiclePlans.companyId, cid),
                inArray(orderVehiclePlans.status, ['planned', 'dispatched', 'loaded'])
              )
            ),
          db
            .select({
              vehicleId: gpsPositions.vehicleId,
              geofenceName: gpsPositions.geofenceName,
              latitude: gpsPositions.latitude,
              longitude: gpsPositions.longitude,
              recordedAt: gpsPositions.recordedAt,
            })
            .from(gpsPositions)
            .where(eq(gpsPositions.companyId, cid))
            .orderBy(desc(gpsPositions.recordedAt))
            .limit(400),
        ]);

      const today = new Date().toISOString().slice(0, 10);
      const drvById = new Map(drvRows.map((d) => [d.id, d]));
      const supById = new Map(supRows.map((s) => [s.id, s.supplierName]));
      const latestGpsByVeh = new Map<number, (typeof recentGps)[number]>();
      for (const g of recentGps) {
        if (!latestGpsByVeh.has(g.vehicleId)) latestGpsByVeh.set(g.vehicleId, g);
      }

      const recommendations: VehicleRecommendationItem[] = vehRows
        .filter((v) => normalizeVehicleStatus(v.status) !== 'inactive')
        .map((v) => {
          const normStatus = normalizeVehicleStatus(v.status);
          const statusMeta = getVehicleStatusMeta(v.status);

          // Resolve active driver
          const activeAssign = assignRows.find(
            (a) =>
              a.vehicleId === v.id &&
              a.assignedDate <= today &&
              (!a.unassignedDate || today <= a.unassignedDate)
          );
          const assignedDrv =
            (activeAssign ? drvById.get(activeAssign.driverId) : undefined) ||
            drvRows.find((d) => d.assignedVehicleId === v.id) ||
            null;

          const conflicts: DispatchConflictEntry[] = [];
          for (const lr of activeLrRows) {
            if (lr.vehicleId === v.id) {
              conflicts.push({
                kind: 'vehicle_active_lr',
                entityLabel: v.registrationNumber,
                reference: `LR ${lr.lrNumber}`,
                route: `${lr.loadingStation} → ${lr.destinationStation}`,
                date: lr.lrDate,
                status: lr.loadingStatus || 'in_transit',
              });
            }
            if (assignedDrv && lr.driverId === assignedDrv.id && lr.vehicleId !== v.id) {
              conflicts.push({
                kind: 'driver_active_lr',
                entityLabel: assignedDrv.fullName,
                reference: `LR ${lr.lrNumber}`,
                route: `${lr.loadingStation} → ${lr.destinationStation}`,
                date: lr.lrDate,
                status: lr.loadingStatus || 'in_transit',
              });
            }
          }
          for (const p of activePlanRows) {
            if (
              p.vehicleId === v.id ||
              p.vehicleNumber.trim().toUpperCase() === v.registrationNumber.trim().toUpperCase()
            ) {
              conflicts.push({
                kind: 'vehicle_active_plan',
                entityLabel: v.registrationNumber,
                reference: `Order ${p.orderNumber}`,
                route: `${p.loadingLocation} → ${p.destinationStation}`,
                date: p.plannedDispatchDate,
                status: p.status,
              });
            }
          }

          const isMaintenanceBlocked = normStatus === 'under_maintenance';
          const isAvailableNow =
            !isMaintenanceBlocked &&
            conflicts.length === 0 &&
            (normStatus === 'available' || normStatus === 'at_kandla');

          const capacityMt = Number(v.capacityMt || 0);
          const gps = latestGpsByVeh.get(v.id);
          const lastGpsLocation = gps
            ? gps.geofenceName || `${Number(gps.latitude).toFixed(3)}, ${Number(gps.longitude).toFixed(3)}`
            : null;

          // Score ranking (higher = stronger dispatch recommendation)
          let score = 50;
          const reasons: string[] = [];

          if (normStatus === 'at_kandla') {
            score += 35;
            reasons.push(`At ${targetLoadingLocation} / Loading Yard`);
          } else if (normStatus === 'available') {
            score += 30;
            reasons.push('Available for dispatch');
          } else if (normStatus === 'returning') {
            score += 12;
            reasons.push('Returning empty toward loading yard');
          } else if (isMaintenanceBlocked) {
            score -= 60;
            reasons.push('Under workshop maintenance');
          }

          if (v.ownershipType === 'owned') {
            score += 10;
            reasons.push('Own Fleet');
          }
          if (assignedDrv) {
            score += 8;
            reasons.push(`Driver ready: ${assignedDrv.fullName}`);
          } else {
            score -= 10;
            reasons.push('No assigned driver');
          }
          if (capacityMt > 0 && targetPendingMt > 0) {
            if (capacityMt <= targetPendingMt + 5) {
              score += 6;
              reasons.push(`Capacity ${capacityMt} MT fits pending ${targetPendingMt.toFixed(1)} MT`);
            }
          }
          if (conflicts.length > 0) {
            score -= 45;
            reasons.push(`${conflicts.length} active trip/plan conflict`);
          }

          let recommendationTag: VehicleRecommendationItem['recommendationTag'] = 'Busy / Conflict';
          if (isMaintenanceBlocked) recommendationTag = 'Under Maintenance';
          else if (isAvailableNow) recommendationTag = 'Recommended';
          else if (normStatus === 'returning' && conflicts.length === 0) recommendationTag = 'Returning Soon';

          return {
            vehicleId: v.id,
            registrationNumber: v.registrationNumber,
            vehicleType: v.vehicleType,
            ownershipType: (v.ownershipType === 'attached' || v.ownershipType === 'market_hired'
              ? v.ownershipType
              : 'owned') as VehicleRecommendationItem['ownershipType'],
            ownerName: v.ownerName,
            marketVendorId: v.marketVendorId,
            marketVendorName: v.marketVendorId ? supById.get(v.marketVendorId) || null : null,
            status: normStatus,
            statusLabel: statusMeta.label,
            capacityMt,
            assignedDriverId: assignedDrv?.id ?? null,
            assignedDriverName: assignedDrv
              ? `${assignedDrv.fullName} S/o ${assignedDrv.fatherName}`
              : null,
            lastGpsLocation,
            lastGpsAt: gps ? gps.recordedAt.toISOString() : null,
            activeConflicts: conflicts,
            isAvailableNow,
            isMaintenanceBlocked,
            recommendationScore: Math.max(0, Math.min(100, score)),
            recommendationTag,
            reasons,
          };
        })
        .sort((a, b) => b.recommendationScore - a.recommendationScore || a.registrationNumber.localeCompare(b.registrationNumber));

      res.json(recommendations);
    } catch (error) {
      console.error('[Orders API] Planning recommendations failed:', error);
      res.status(500).json({ error: 'Failed to load dispatch planning recommendations' });
    }
  }
);

// ==================== CREATE / UPDATE / DELETE PARTY ORDERS ====================
ordersRouter.post('/', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const data = orderSchema.parse(req.body);

    const [cust] = await db
      .select({ id: customers.id, customerName: customers.customerName })
      .from(customers)
      .where(and(eq(customers.id, data.customerId), eq(customers.companyId, cid)))
      .limit(1);
    if (!cust) return res.status(403).json({ error: 'Selected customer does not belong to active company.' });

    if (data.attachmentDocId) {
      const [doc] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, cid)))
        .limit(1);
      if (!doc) return res.status(403).json({ error: 'Attached document does not belong to active company.' });
    }

    const cleanOrderNo = data.orderNumber.toUpperCase();
    const [dup] = await db
      .select({ id: partyOrders.id })
      .from(partyOrders)
      .where(and(eq(partyOrders.companyId, cid), eq(partyOrders.orderNumber, cleanOrderNo)))
      .limit(1);
    if (dup) {
      return res.status(409).json({ error: `Order Number "${cleanOrderNo}" already exists.` });
    }

    const [created] = await db
      .insert(partyOrders)
      .values({
        companyId: cid,
        orderNumber: cleanOrderNo,
        orderDate: data.orderDate,
        customerId: data.customerId,
        loadingLocation: data.loadingLocation,
        destinationStation: data.destinationStation,
        productName: data.productName,
        orderedQtyMt: data.orderedQtyMt.toFixed(3),
        deliveryDeadline: data.deliveryDeadline || null,
        freightRate: data.freightRate.toFixed(2),
        rateBasis: data.rateBasis,
        status: data.status || 'open',
        remarks: data.remarks || null,
        attachmentDocId: data.attachmentDocId ?? null,
        createdBy: req.dbUser!.id,
      })
      .returning();

    if (data.attachmentDocId) {
      await db
        .update(documents)
        .set({ entityType: 'PARTY_ORDER', entityId: String(created.id) })
        .where(and(eq(documents.id, data.attachmentDocId), eq(documents.companyId, cid)));
    }

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'party_order',
      entityId: created.id,
      summary: `Created Party Order ${created.orderNumber} for ${cust.customerName} (${created.orderedQtyMt} MT · ${created.loadingLocation} → ${created.destinationStation})`,
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid party order payload' });
    }
    console.error('[Orders API] Create order failed:', error);
    res.status(500).json({ error: 'Failed to create party order' });
  }
});

ordersRouter.put('/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid Order ID' });
    const data = orderSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(partyOrders)
      .where(and(eq(partyOrders.id, id), eq(partyOrders.companyId, cid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Party order not found' });

    const [cust] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, data.customerId), eq(customers.companyId, cid)))
      .limit(1);
    if (!cust) return res.status(403).json({ error: 'Selected customer does not belong to active company.' });

    const cleanOrderNo = data.orderNumber.toUpperCase();
    if (cleanOrderNo !== existing.orderNumber) {
      const [dup] = await db
        .select({ id: partyOrders.id })
        .from(partyOrders)
        .where(
          and(
            eq(partyOrders.companyId, cid),
            eq(partyOrders.orderNumber, cleanOrderNo),
            ne(partyOrders.id, id)
          )
        )
        .limit(1);
      if (dup) {
        return res.status(409).json({ error: `Order Number "${cleanOrderNo}" already exists.` });
      }
    }

    const [updated] = await db
      .update(partyOrders)
      .set({
        orderNumber: cleanOrderNo,
        orderDate: data.orderDate,
        customerId: data.customerId,
        loadingLocation: data.loadingLocation,
        destinationStation: data.destinationStation,
        productName: data.productName,
        orderedQtyMt: data.orderedQtyMt.toFixed(3),
        deliveryDeadline: data.deliveryDeadline || null,
        freightRate: data.freightRate.toFixed(2),
        rateBasis: data.rateBasis,
        status: data.status || existing.status,
        remarks: data.remarks || null,
        attachmentDocId:
          data.attachmentDocId !== undefined ? data.attachmentDocId : existing.attachmentDocId,
        updatedAt: new Date(),
      })
      .where(and(eq(partyOrders.id, id), eq(partyOrders.companyId, cid)))
      .returning();

    await syncOrderRollupAndStatus(cid, id);

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'party_order',
      entityId: updated.id,
      summary: `Updated Party Order ${updated.orderNumber} (${updated.orderedQtyMt} MT · ${updated.loadingLocation} → ${updated.destinationStation})`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid party order payload' });
    }
    console.error('[Orders API] Update order failed:', error);
    res.status(500).json({ error: 'Failed to update party order' });
  }
});

ordersRouter.delete('/:id', requirePermission('operations.write'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid Order ID' });

    const [linkedLr] = await db
      .select({ id: lrs.id, lrNumber: lrs.lrNumber })
      .from(lrs)
      .where(and(eq(lrs.companyId, cid), eq(lrs.orderId, id)))
      .limit(1);
    if (linkedLr) {
      return res.status(409).json({
        error: `Cannot delete this order because LR ${linkedLr.lrNumber} is linked to it. Cancel the order instead.`,
      });
    }

    const [deleted] = await db
      .delete(partyOrders)
      .where(and(eq(partyOrders.id, id), eq(partyOrders.companyId, cid)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Party order not found' });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'party_order',
      entityId: id,
      summary: `Deleted Party Order ${deleted.orderNumber}`,
    });

    res.json({ deletedId: id });
  } catch (error) {
    console.error('[Orders API] Delete order failed:', error);
    res.status(500).json({ error: 'Failed to delete party order' });
  }
});

// ==================== DISPATCH VEHICLE PLANS WITH CONFLICT PREVENTION ====================
ordersRouter.post(
  '/:id/plans',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId)) return res.status(400).json({ error: 'Invalid Order ID' });
      const data = planSchema.parse(req.body);

      const [order] = await db
        .select()
        .from(partyOrders)
        .where(and(eq(partyOrders.id, orderId), eq(partyOrders.companyId, cid)))
        .limit(1);
      if (!order) return res.status(404).json({ error: 'Party order not found' });
      if (order.status === 'cancelled') {
        return res.status(400).json({ error: 'Cannot assign vehicles to a cancelled order.' });
      }

      let resolvedVehicleNumber = data.vehicleNumber.trim().toUpperCase();
      if (data.vehicleId) {
        const [veh] = await db
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, cid)))
          .limit(1);
        if (!veh) return res.status(403).json({ error: 'Selected vehicle does not belong to active company.' });
        resolvedVehicleNumber = veh.registrationNumber.trim().toUpperCase();
      }
      if (data.marketVendorId) {
        const [sup] = await db
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(and(eq(suppliers.id, data.marketVendorId), eq(suppliers.companyId, cid)))
          .limit(1);
        if (!sup) return res.status(403).json({ error: 'Selected market vendor does not belong to active company.' });
      }
      if (data.driverId) {
        const [drv] = await db
          .select({ id: drivers.id })
          .from(drivers)
          .where(and(eq(drivers.id, data.driverId), eq(drivers.companyId, cid)))
          .limit(1);
        if (!drv) return res.status(403).json({ error: 'Selected driver does not belong to active company.' });
      }

      // Check overlapping active LRs / Plans for vehicle & driver
      const conflicts = await detectDispatchConflicts({
        companyId: cid,
        vehicleId: data.vehicleId ?? null,
        vehicleNumber: resolvedVehicleNumber,
        driverId: data.driverId ?? null,
      });

      if (conflicts.length > 0) {
        if (!data.overrideConflict) {
          return res.status(409).json({
            error: `Dispatch conflict detected for ${resolvedVehicleNumber}: ${conflicts
              .map((c) => `${c.entityLabel} is busy on ${c.reference} (${c.route})`)
              .join('; ')}. Provide an authorized override with a mandatory reason to proceed.`,
            code: 'DISPATCH_CONFLICT',
            conflicts,
          });
        }
        const canOverride =
          req.dbUser?.isSuperAdmin ||
          req.activeRole === 'company_owner' ||
          req.activeRole === 'super_erp_expert' ||
          req.activeRole === 'fleet_manager' ||
          req.activeRole === 'dispatcher';
        if (!canOverride) {
          return res.status(403).json({
            error: 'Your role is not authorized to override vehicle/driver dispatch conflicts.',
            code: 'OVERRIDE_FORBIDDEN',
            conflicts,
          });
        }
        if (!data.overrideReason || data.overrideReason.trim().length < 5) {
          return res.status(400).json({
            error: 'A clear override reason (at least 5 characters) is mandatory to override a dispatch conflict.',
            code: 'OVERRIDE_REASON_REQUIRED',
            conflicts,
          });
        }
      }

      const created = await db.transaction(async (tx) => {
        const [plan] = await tx
          .insert(orderVehiclePlans)
          .values({
            companyId: cid,
            orderId,
            ownershipType: data.ownershipType,
            vehicleId: data.vehicleId ?? null,
            vehicleNumber: resolvedVehicleNumber,
            marketVendorId: data.ownershipType === 'market' ? data.marketVendorId ?? null : null,
            driverId: data.driverId ?? null,
            plannedQtyMt: data.plannedQtyMt.toFixed(3),
            plannedDispatchDate: data.plannedDispatchDate,
            plannedReturnDate: data.plannedReturnDate || null,
            status: data.status || 'planned',
            conflictOverride: conflicts.length > 0 && Boolean(data.overrideConflict),
            conflictOverrideReason:
              conflicts.length > 0 && data.overrideConflict ? data.overrideReason!.trim() : null,
            conflictOverrideBy:
              conflicts.length > 0 && data.overrideConflict ? req.dbUser!.id : null,
            remarks: data.remarks || null,
            createdBy: req.dbUser!.id,
          })
          .returning();

        // Update vehicle status to at_kandla if currently available and loading at Kandla
        if (data.vehicleId && order.loadingLocation.toLowerCase().includes('kandla')) {
          const [veh] = await tx
            .select({ id: vehicles.id, status: vehicles.status })
            .from(vehicles)
            .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.companyId, cid)))
            .limit(1);
          if (veh && normalizeVehicleStatus(veh.status) === 'available') {
            await tx
              .update(vehicles)
              .set({ status: 'at_kandla', updatedAt: new Date() })
              .where(and(eq(vehicles.id, veh.id), eq(vehicles.companyId, cid)));
          }
        }

        await syncOrderRollupAndStatus(cid, orderId, tx);
        return plan;
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: conflicts.length > 0 ? 'CONFLICT_OVERRIDE' : 'CREATE',
        entityType: 'order_vehicle_plan',
        entityId: created.id,
        summary: `Assigned ${created.ownershipType === 'market' ? 'Market' : 'Own'} vehicle ${created.vehicleNumber} (${created.plannedQtyMt} MT) to Order ${order.orderNumber}${
          created.conflictOverride ? ` [CONFLICT OVERRIDE: ${created.conflictOverrideReason}]` : ''
        }`,
        changes: conflicts.length > 0 ? { conflicts, overrideReason: created.conflictOverrideReason } : {},
      });

      res.status(201).json(created);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid dispatch plan payload' });
      }
      console.error('[Orders API] Create plan failed:', error);
      res.status(500).json({ error: 'Failed to assign vehicle to order' });
    }
  }
);

ordersRouter.put(
  '/plans/:planId',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const planId = Number(req.params.planId);
      if (!Number.isInteger(planId)) return res.status(400).json({ error: 'Invalid Plan ID' });
      const data = planSchema.partial().parse(req.body);

      const [existing] = await db
        .select()
        .from(orderVehiclePlans)
        .where(and(eq(orderVehiclePlans.id, planId), eq(orderVehiclePlans.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Dispatch plan not found' });

      const [updated] = await db.transaction(async (tx) => {
        const [u] = await tx
          .update(orderVehiclePlans)
          .set({
            ownershipType: data.ownershipType ?? existing.ownershipType,
            vehicleId: data.vehicleId !== undefined ? data.vehicleId : existing.vehicleId,
            vehicleNumber: data.vehicleNumber
              ? data.vehicleNumber.trim().toUpperCase()
              : existing.vehicleNumber,
            marketVendorId:
              data.marketVendorId !== undefined ? data.marketVendorId : existing.marketVendorId,
            driverId: data.driverId !== undefined ? data.driverId : existing.driverId,
            plannedQtyMt:
              data.plannedQtyMt !== undefined ? data.plannedQtyMt.toFixed(3) : existing.plannedQtyMt,
            plannedDispatchDate: data.plannedDispatchDate ?? existing.plannedDispatchDate,
            plannedReturnDate:
              data.plannedReturnDate !== undefined ? data.plannedReturnDate : existing.plannedReturnDate,
            status: data.status ?? existing.status,
            remarks: data.remarks !== undefined ? data.remarks : existing.remarks,
            updatedAt: new Date(),
          })
          .where(and(eq(orderVehiclePlans.id, planId), eq(orderVehiclePlans.companyId, cid)))
          .returning();
        await syncOrderRollupAndStatus(cid, existing.orderId, tx);
        return [u];
      });

      res.json(updated);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message || 'Invalid plan update' });
      }
      console.error('[Orders API] Update plan failed:', error);
      res.status(500).json({ error: 'Failed to update dispatch plan' });
    }
  }
);

ordersRouter.delete(
  '/plans/:planId',
  requirePermission('operations.write'),
  async (req: AuthRequest, res) => {
    try {
      const cid = req.companyId!;
      const planId = Number(req.params.planId);
      if (!Number.isInteger(planId)) return res.status(400).json({ error: 'Invalid Plan ID' });

      const [existing] = await db
        .select()
        .from(orderVehiclePlans)
        .where(and(eq(orderVehiclePlans.id, planId), eq(orderVehiclePlans.companyId, cid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Dispatch plan not found' });
      if (existing.linkedLrId) {
        return res.status(409).json({
          error: 'This dispatch plan is already linked to a saved LR and cannot be deleted.',
        });
      }

      await db.transaction(async (tx) => {
        await tx
          .delete(orderVehiclePlans)
          .where(and(eq(orderVehiclePlans.id, planId), eq(orderVehiclePlans.companyId, cid)));
        await syncOrderRollupAndStatus(cid, existing.orderId, tx);
      });

      await logAudit({
        companyId: cid,
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'DELETE',
        entityType: 'order_vehicle_plan',
        entityId: planId,
        summary: `Removed planned vehicle ${existing.vehicleNumber} from Order #${existing.orderId}`,
      });

      res.json({ deletedId: planId });
    } catch (error) {
      console.error('[Orders API] Delete plan failed:', error);
      res.status(500).json({ error: 'Failed to delete dispatch plan' });
    }
  }
);
