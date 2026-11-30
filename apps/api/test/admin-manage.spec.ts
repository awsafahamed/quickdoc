import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AdminManageController } from '../src/admin/admin-manage.controller';
import { rule, ruleSnapshot, setRulesForTesting, validateRule } from '../src/common/platform-rules';
import { maxDeliveryDistanceKm } from '../src/common/geo';
import { acceptanceTimeoutMs, shopCommissionRate } from '../src/orders/order-lifecycle';
import { PrismaService } from '../src/prisma/prisma.service';

const admin = { user: { id: 'admin-id', roles: ['ADMIN'] } };

describe('business rules', () => {
  afterEach(() => setRulesForTesting({}));

  it('uses defaults until an administrator changes a rule, then applies it everywhere', () => {
    expect(maxDeliveryDistanceKm()).toBe(50);
    expect(shopCommissionRate()).toBe(0.1);
    setRulesForTesting({ MAX_DELIVERY_DISTANCE_KM: 25, SHOP_COMMISSION_RATE: 0.15, SHOP_ACCEPTANCE_TIMEOUT_HOURS: 2 });
    expect(maxDeliveryDistanceKm()).toBe(25);
    expect(shopCommissionRate()).toBe(0.15);
    expect(acceptanceTimeoutMs()).toBe(2 * 60 * 60 * 1000);
    expect(ruleSnapshot().find((item) => item.key === 'MAX_DELIVERY_DISTANCE_KM')).toEqual(expect.objectContaining({ value: 25, customised: true, fallback: 50 }));
  });

  it('rejects values outside each rule’s range', () => {
    expect(validateRule('SHOP_COMMISSION_RATE', 0.95)).toMatch(/between 0 and 0.9/);
    expect(validateRule('GUEST_CHECKOUT_ENABLED', 0.5)).toMatch(/on or off/);
    expect(validateRule('NOPE', 1)).toMatch(/not found/);
    expect(validateRule('AUTO_COMPLETE_HOURS', 72)).toBeNull();
    expect(rule('GUEST_CHECKOUT_ENABLED')).toBe(1);
  });
});

describe('AdminManageController', () => {
  it('requires the administrator role', async () => {
    const controller = new AdminManageController({} as PrismaService);
    await expect(controller.people({ page: 1, pageSize: 50 }, { user: { id: 'x', roles: ['CUSTOMER'] } })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('will not let an administrator remove their own admin role or delete themselves', async () => {
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue({ id: 'admin-id', email: 'a@x.com', UserRole: [{ role: 'ADMIN' }] }) } };
    const controller = new AdminManageController(prisma as unknown as PrismaService);
    await expect(controller.updateUser('admin-id', { roles: ['CUSTOMER'] }, admin)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.deleteUser('admin-id', admin)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses to delete accounts with history and asks to suspend instead', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u', _count: { orders: 2, shop: 0, Review: 0, SupportTickets: 0, SupportMessages: 0, Document: 0 }, RiderProfile: null, agentProfile: null }) },
      attestationJob: { count: jest.fn().mockResolvedValue(0) },
    };
    await expect(new AdminManageController(prisma as unknown as PrismaService).deleteUser('u', admin)).rejects.toBeInstanceOf(ConflictException);
  });

  it('replaces shop prices and rejects duplicate combinations', async () => {
    const controller = new AdminManageController({} as PrismaService);
    await expect(controller.shopPrices('s', { prices: [
      { paperSize: 'A4', colour: false, duplex: false, pricePerSide: 5 },
      { paperSize: 'A4', colour: false, duplex: false, pricePerSide: 6 },
    ] }, admin)).rejects.toThrow('only once');
  });

  it('sends an announcement to everyone with the chosen role', async () => {
    const tx = { notification: { createMany: jest.fn() }, auditLog: { create: jest.fn() } };
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]) },
      deviceToken: { findMany: jest.fn().mockResolvedValue([{ userId: 'r1' }]) },
      $transaction: jest.fn((callback: (t: typeof tx) => unknown) => callback(tx)),
    };
    const result = await new AdminManageController(prisma as unknown as PrismaService).announce({ audience: 'RIDER', title: 'Rain today', body: 'Ride safely.' }, admin);
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ UserRole: { some: { role: 'RIDER' } } }) }));
    expect(tx.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ userId: 'r1', title: 'Rain today', bulk: true }), expect.objectContaining({ userId: 'r2' })] });
    expect(result.data.recipients).toBe(2);
    expect(result.data.phones).toBe(1);
  });
});
