import type { Prisma, PrismaClient } from '@prisma/client';
import { distanceInKm } from '../common/geo';

type Db = PrismaClient | Prisma.TransactionClient;

/** Order states in which a rider is on the way and live location may be shown. */
export const TRACKABLE_STATUSES = ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] as const;
/** Ignore location reports closer together than this to keep the trail light. */
export const MIN_PING_INTERVAL_MS = 4_000;
/** A rider position older than this is shown as "last seen" rather than live. */
export const STALE_AFTER_MS = 2 * 60 * 1000;
const TRAIL_POINTS = 120;
const ROAD_FACTOR = 1.3;
const CITY_SPEED_KMH = 22;

type Point = { latitude: number; longitude: number };

function point(latitude: unknown, longitude: unknown): Point | null {
  const lat = Number(latitude);
  const lng = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) ? { latitude: lat, longitude: lng } : null;
}

function roadKm(from: Point, to: Point): number {
  return distanceInKm(from.latitude, from.longitude, to.latitude, to.longitude) * ROAD_FACTOR;
}

export const trackingInclude = {
  Shop: { select: { name: true, address: true, phone: true, latitude: true, longitude: true } },
  DeliveryAssignment: {
    select: {
      id: true,
      assignedAt: true,
      RiderProfile: {
        select: {
          userId: true,
          phone: true,
          vehicleType: true,
          registration: true,
          photoUpdatedAt: true,
          User: { select: { name: true } },
        },
      },
      DeliveryLocation: { orderBy: { recordedAt: 'desc' as const }, take: TRAIL_POINTS },
    },
  },
} satisfies Prisma.OrderInclude;

type TrackedOrder = Prisma.OrderGetPayload<{ include: typeof trackingInclude }>;

export type DeliveryTracking = ReturnType<typeof describeTracking>;

/**
 * Builds the live-tracking view of an order: where the shop, customer and rider are,
 * the rider's recent trail, and a distance/ETA estimate for the current leg.
 * Rider position is only included while the delivery is in progress.
 */
export function describeTracking(order: TrackedOrder, now = new Date()) {
  const trackable = (TRACKABLE_STATUSES as readonly string[]).includes(order.status);
  const shop = point(order.Shop.latitude, order.Shop.longitude);
  const address = (order.deliveryAddress ?? {}) as { line?: string; latitude?: number; longitude?: number };
  const destination = point(address.latitude, address.longitude);
  const assignment = order.DeliveryAssignment;
  const points = trackable ? assignment?.DeliveryLocation ?? [] : [];
  const latest = points[0];
  const rider = latest ? point(latest.latitude, latest.longitude) : null;
  const stage = order.status === 'RIDER_ASSIGNED' ? 'TO_SHOP' : order.status === 'PICKED_UP' || order.status === 'OUT_FOR_DELIVERY' ? 'TO_CUSTOMER' : null;

  let distanceRemainingKm: number | null = null;
  if (trackable && rider) {
    if (stage === 'TO_SHOP' && shop) distanceRemainingKm = roadKm(rider, shop) + (destination ? roadKm(shop, destination) : 0);
    if (stage === 'TO_CUSTOMER' && destination) distanceRemainingKm = roadKm(rider, destination);
  }
  const etaMinutes = distanceRemainingKm === null
    ? null
    : Math.max(2, Math.round((distanceRemainingKm / CITY_SPEED_KMH) * 60 + (stage === 'TO_SHOP' ? 5 : 0)));

  return {
    orderId: order.id,
    reference: order.reference,
    status: order.status,
    trackable,
    stage,
    shop: { name: order.Shop.name, address: order.Shop.address, phone: order.Shop.phone, ...(shop ?? {}) },
    destination: { line: address.line ?? null, ...(destination ?? {}) },
    rider: trackable && assignment ? {
      name: assignment.RiderProfile.User.name,
      phone: assignment.RiderProfile.phone,
      vehicleType: assignment.RiderProfile.vehicleType,
      registration: assignment.RiderProfile.registration,
      photoUrl: assignment.RiderProfile.photoUpdatedAt ? `/riders/${assignment.RiderProfile.userId}/photo?v=${assignment.RiderProfile.photoUpdatedAt.getTime()}` : null,
    } : null,
    location: rider && latest ? {
      ...rider,
      accuracyM: latest.accuracyM === null ? null : Number(latest.accuracyM),
      headingDeg: latest.headingDeg === null ? null : Number(latest.headingDeg),
      speedMps: latest.speedMps === null ? null : Number(latest.speedMps),
      recordedAt: latest.recordedAt,
      stale: now.getTime() - latest.recordedAt.getTime() > STALE_AFTER_MS,
    } : null,
    trail: points
      .slice()
      .reverse()
      .map((item) => [Number(item.latitude), Number(item.longitude)] as [number, number]),
    distanceRemainingKm: distanceRemainingKm === null ? null : Math.round(distanceRemainingKm * 10) / 10,
    etaMinutes,
  };
}

export async function loadTracking(db: Db, where: Prisma.OrderWhereInput) {
  const order = await db.order.findFirst({ where, include: trackingInclude });
  return order ? describeTracking(order) : null;
}
