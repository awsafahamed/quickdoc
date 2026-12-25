import { ConflictException } from '@nestjs/common';
import { ShopPortalController } from '../src/shops/shop-portal.controller';
import { RidersController } from '../src/riders/riders.controller';
import { PrismaService } from '../src/prisma/prisma.service';
import { PrivateObjectStorageService } from '../src/storage/private-object-storage.service';

describe('nearby rider dispatch', () => {
  it('creates offers and in-app notifications for eligible riders within eight kilometres', async () => {
    const transaction = {
      order: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      orderStatusHistory: { create: jest.fn() },
      riderProfile: {
        findMany: jest.fn().mockResolvedValue([
          { userId: 'near-rider', RiderAvailability: { latitude: 0.02, longitude: 0 } },
          { userId: 'far-rider', RiderAvailability: { latitude: 0.09, longitude: 0 } },
        ]),
      },
      deliveryOffer: { createMany: jest.fn() },
      notification: { createMany: jest.fn() },
    };
    const prisma = {
      shop: { findFirst: jest.fn().mockResolvedValue({ id: 'shop-id', status: 'APPROVED', latitude: 0, longitude: 0 }) },
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-id',
          reference: 'PR-123',
          status: 'PRINTING',
          deliveryFee: 250,
        }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'order-id', status: 'READY_FOR_PICKUP' }),
      },
      $transaction: jest.fn((callback: (tx: typeof transaction) => Promise<number>) => callback(transaction)),
    } as unknown as PrismaService;
    const controller = new ShopPortalController(
      prisma,
      {} as PrivateObjectStorageService,
    );

    const result = await controller.transition(
      { user: { id: 'shop-owner' } },
      'order-id',
      { status: 'READY_FOR_PICKUP' },
    );

    expect(result.notifiedRiders).toBe(1);
    expect(transaction.deliveryOffer.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ riderId: 'near-rider', orderId: 'order-id', earnings: 250 })],
    });
    expect(transaction.notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ userId: 'near-rider', title: 'Nearby delivery available' })],
    });
  });
});

describe('rider offer acceptance', () => {
  const riderRequest = { user: { id: 'rider-id', roles: ['RIDER'] } };

  it('atomically assigns the order to the first rider who accepts', async () => {
    const assignment = { id: 'assignment-id', orderId: 'order-id', riderId: 'rider-id' };
    const transaction = {
      order: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      deliveryOffer: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      deliveryAssignment: { create: jest.fn().mockResolvedValue(assignment) },
      deliveryStatusHistory: { create: jest.fn() },
      orderStatusHistory: { create: jest.fn() },
      notification: { createMany: jest.fn() },
    };
    const prisma = {
      riderProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'rider-id', status: 'APPROVED' }) },
      deliveryOffer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'offer-id',
          orderId: 'order-id',
          riderId: 'rider-id',
          earnings: 250,
          Order: {
            customerId: 'customer-id',
            reference: 'PR-123',
            Shop: { ownerId: 'shop-owner-id' },
          },
        }),
      },
      $transaction: jest.fn((callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction)),
    } as unknown as PrismaService;
    const controller = new RidersController(prisma);

    const result = await controller.acceptOffer('offer-id', riderRequest);

    expect(result.data).toEqual(assignment);
    expect(transaction.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-id', status: 'READY_FOR_PICKUP' },
      data: { status: 'RIDER_ASSIGNED' },
    });
    expect(transaction.deliveryAssignment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ orderId: 'order-id', riderId: 'rider-id', earnings: 250 }),
    });
    expect(transaction.deliveryOffer.updateMany).toHaveBeenCalledTimes(2);
  });

  it('does not assign an order when another rider has already claimed it', async () => {
    const transaction = {
      order: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      deliveryOffer: { updateMany: jest.fn() },
      deliveryAssignment: { create: jest.fn() },
      deliveryStatusHistory: { create: jest.fn() },
      orderStatusHistory: { create: jest.fn() },
      notification: { createMany: jest.fn() },
    };
    const prisma = {
      riderProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'rider-id', status: 'APPROVED' }) },
      deliveryOffer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'offer-id',
          orderId: 'order-id',
          riderId: 'rider-id',
          Order: { customerId: 'customer-id', reference: 'PR-123', Shop: { ownerId: 'shop-owner-id' } },
        }),
      },
      $transaction: jest.fn((callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction)),
    } as unknown as PrismaService;
    const controller = new RidersController(prisma);

    await expect(controller.acceptOffer('offer-id', riderRequest))
      .rejects.toBeInstanceOf(ConflictException);
    expect(transaction.deliveryAssignment.create).not.toHaveBeenCalled();
  });
});

describe('rider coming online', () => {
  it('is offered ready orders that are still waiting for a rider nearby', async () => {
    const transaction = {
      riderProfile: { findMany: jest.fn().mockResolvedValue([{ userId: 'late-rider', RiderAvailability: { latitude: 0.01, longitude: 0 } }]) },
      deliveryOffer: { createMany: jest.fn() },
      notification: { createMany: jest.fn() },
    };
    const prisma = {
      riderProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'late-rider', status: 'APPROVED' }) },
      riderAvailability: { upsert: jest.fn().mockResolvedValue({ online: true }) },
      order: { findMany: jest.fn().mockResolvedValue([{ id: 'waiting-order', reference: 'PR-9', deliveryFee: 300, deliveryDistanceKm: 2, Shop: { latitude: 0, longitude: 0 } }]) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => Promise<number>) => callback(transaction)),
    } as unknown as PrismaService;
    const controller = new RidersController(prisma);
    await controller.availability({ user: { id: 'late-rider', roles: ['RIDER'] } }, { online: true, latitude: 0.01, longitude: 0 });
    expect(transaction.deliveryOffer.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ riderId: 'late-rider', orderId: 'waiting-order' })] });
    // Riders who already have the offer are not asked twice.
    expect(transaction.riderProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ DeliveryOffer: { none: { orderId: 'waiting-order', status: { in: ['PENDING', 'REJECTED', 'RELEASED'] } } } }) }));
  });
});
