import { rule } from '../common/platform-rules';
import type { Order, Prisma, Shop } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { distanceInKm } from '../common/geo';
import type { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/** Riders within this distance of the shop are offered a ready order (Admin → Business rules). */
export const riderDispatchRadiusKm = () => rule('RIDER_DISPATCH_RADIUS_KM');
/**
 * How recent a rider's last location must be to be offered work (Admin → Business rules). This is
 * deliberately generous: a rider who closed the app is still online and is woken by a phone alert,
 * so their last known position is used; offers go to every nearby rider and the first to accept wins.
 */
export const riderLocationMaxAgeMs = () => rule('RIDER_LOCATION_MAX_AGE_HOURS') * 60 * 60 * 1000;
export const BICYCLE = 'BICYCLE';

/**
 * Offers a ready order to approved, online, idle riders within range of the shop.
 * Riders who already declined or released this order are not asked again.
 * Returns the number of riders notified.
 */
export async function offerToNearbyRiders(
  transaction: Tx,
  order: Pick<Order, 'id' | 'reference' | 'deliveryFee'> & { deliveryDistanceKm?: Order['deliveryDistanceKm'] },
  shop: Pick<Shop, 'latitude' | 'longitude'>,
): Promise<number> {
  const riders = await transaction.riderProfile.findMany({
    where: {
      status: 'APPROVED',
      RiderAvailability: {
        is: {
          online: true,
          latitude: { not: null },
          longitude: { not: null },
          updatedAt: { gte: new Date(Date.now() - riderLocationMaxAgeMs()) },
        },
      },
      DeliveryAssignment: {
        none: { Order: { status: { in: ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } } },
      },
      // Not asked again: riders who declined or released it, and riders who already have the offer.
      DeliveryOffer: {
        none: { orderId: order.id, status: { in: ['PENDING', 'REJECTED', 'RELEASED'] } },
      },
    },
    select: {
      userId: true,
      vehicleType: true,
      RiderAvailability: { select: { latitude: true, longitude: true } },
    },
  });
  const shopLatitude = Number(shop.latitude);
  const shopLongitude = Number(shop.longitude);
  // Bicycles only take short jobs, so the trip length is needed only when one is a candidate.
  let tripKm: number | undefined;
  const tripLength = async () => {
    if (tripKm === undefined) {
      const known = order.deliveryDistanceKm ?? (await transaction.order.findUnique({ where: { id: order.id }, select: { deliveryDistanceKm: true } }))?.deliveryDistanceKm;
      tripKm = Number(known ?? 0);
    }
    return tripKm;
  };
  const nearby: { riderId: string; distance: number }[] = [];
  for (const rider of riders) {
    const location = rider.RiderAvailability;
    if (location?.latitude == null || location.longitude == null) continue;
    const distance = distanceInKm(shopLatitude, shopLongitude, Number(location.latitude), Number(location.longitude));
    if (distance > riderDispatchRadiusKm()) continue;
    if (rider.vehicleType === BICYCLE && distance + (await tripLength()) > rule('BICYCLE_MAX_DISTANCE_KM')) continue;
    nearby.push({ riderId: rider.userId, distance });
  }
  nearby.sort((left, right) => left.distance - right.distance);

  if (!nearby.length) return 0;
  const now = new Date();
  await transaction.deliveryOffer.createMany({
    data: nearby.map(({ riderId, distance }) => ({
      id: randomUUID(),
      orderId: order.id,
      riderId,
      distanceKm: Number(distance.toFixed(2)),
      earnings: Math.round(Number(order.deliveryFee) * rule('RIDER_DELIVERY_SHARE') * 100) / 100,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
    })),
  });
  await transaction.notification.createMany({
    data: nearby.map(({ riderId }) => ({
      id: randomUUID(),
      userId: riderId,
      title: 'Nearby delivery available',
      body: `Order ${order.reference} is ready for delivery. Open delivery requests to review it.`,
      audience: 'RIDER',
      createdAt: now,
    })),
  });
  return nearby.length;
}

/**
 * Ready orders still waiting for a rider are offered again to riders who have come online or
 * become free since the order was ready (riders who already have the offer are skipped).
 * Called when a rider goes online or refreshes their location. Returns the offers created.
 */
export async function offerWaitingOrders(
  prisma: PrismaService,
): Promise<number> {
  const waiting = await prisma.order.findMany({
    where: { status: 'READY_FOR_PICKUP' },
    select: { id: true, reference: true, deliveryFee: true, deliveryDistanceKm: true, Shop: { select: { latitude: true, longitude: true } } },
    orderBy: { updatedAt: 'asc' },
    take: 50,
  });
  let created = 0;
  for (const order of waiting) {
    created += await prisma.$transaction((tx) => offerToNearbyRiders(tx, order, order.Shop));
  }
  return created;
}
