import { ConflictException } from '@nestjs/common';
import { describeTracking } from '../src/orders/tracking';
import { RidersController } from '../src/riders/riders.controller';
import { PrismaService } from '../src/prisma/prisma.service';

const now = new Date('2026-11-29T10:00:00Z');
function order(status: string, pings: { latitude: number; longitude: number; secondsAgo: number }[] = []) {
  return {
    id: 'order-id',
    reference: 'PR-1',
    status,
    deliveryAddress: { line: '22 Flower Road', latitude: 6.93, longitude: 79.85 },
    Shop: { name: 'QuickPrint', address: '45 Union Place', phone: '+94110000000', latitude: 6.9, longitude: 79.85 },
    DeliveryAssignment: {
      id: 'assignment-id',
      assignedAt: now,
      RiderProfile: { phone: '+94770000001', vehicleType: 'BIKE', registration: 'WP-1', User: { name: 'Ravi' } },
      DeliveryLocation: pings.map((ping) => ({
        latitude: ping.latitude, longitude: ping.longitude, accuracyM: 8, headingDeg: 90, speedMps: 6,
        recordedAt: new Date(now.getTime() - ping.secondsAgo * 1000),
      })),
    },
  } as unknown as Parameters<typeof describeTracking>[0];
}

describe('live delivery tracking', () => {
  it('shows the rider, trail and an ETA to the customer while out for delivery', () => {
    const view = describeTracking(order('OUT_FOR_DELIVERY', [
      { latitude: 6.915, longitude: 79.85, secondsAgo: 5 },
      { latitude: 6.905, longitude: 79.85, secondsAgo: 60 },
    ]), now);
    expect(view.trackable).toBe(true);
    expect(view.stage).toBe('TO_CUSTOMER');
    expect(view.rider?.name).toBe('Ravi');
    expect(view.location).toEqual(expect.objectContaining({ latitude: 6.915, stale: false, speedMps: 6 }));
    expect(view.trail).toEqual([[6.905, 79.85], [6.915, 79.85]]);
    expect(view.distanceRemainingKm).toBeCloseTo(2.2, 1);
    expect(view.etaMinutes).toBeGreaterThanOrEqual(5);
  });

  it('counts the pickup leg before collection and flags an old position as stale', () => {
    const view = describeTracking(order('RIDER_ASSIGNED', [{ latitude: 6.89, longitude: 79.85, secondsAgo: 600 }]), now);
    expect(view.stage).toBe('TO_SHOP');
    expect(view.location?.stale).toBe(true);
    expect(view.distanceRemainingKm!).toBeGreaterThan(4.5);
  });

  it('hides the rider and their location once the delivery is finished', () => {
    const view = describeTracking(order('DELIVERED', [{ latitude: 6.93, longitude: 79.85, secondsAgo: 5 }]), now);
    expect(view.trackable).toBe(false);
    expect(view.rider).toBeNull();
    expect(view.location).toBeNull();
    expect(view.trail).toEqual([]);
  });

  it('refuses location reports after the delivery has finished', async () => {
    const prisma = {
      riderProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'rider-id', status: 'APPROVED' }) },
      deliveryAssignment: { findFirst: jest.fn().mockResolvedValue({ id: 'assignment-id', Order: { status: 'DELIVERED' } }) },
      $transaction: jest.fn(),
    };
    const controller = new RidersController(prisma as unknown as PrismaService);
    await expect(controller.location('assignment-id', { latitude: 6.9, longitude: 79.8 }, { user: { id: 'rider-id', roles: ['RIDER'] } }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
