import { OrderMaintenanceService } from '../src/orders/order-maintenance.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { PrivateObjectStorageService } from '../src/storage/private-object-storage.service';

describe('monthly subscription billing', () => {
  it('bills each subscribed shop once per month and tells the owner', async () => {
    const created = new Set<string>();
    const prisma = {
      shop: { findMany: jest.fn().mockResolvedValue([{ id: 'shop-1', name: 'Print Hub', ownerId: 'owner-1', plan: { name: 'Pro', monthlyFee: 2500 } }]) },
      settlement: { createMany: jest.fn(({ data }: { data: { idempotencyKey: string }[] }) => {
        const fresh = data.filter((row) => !created.has(row.idempotencyKey));
        fresh.forEach((row) => created.add(row.idempotencyKey));
        return Promise.resolve({ count: fresh.length });
      }) },
      notification: { createMany: jest.fn() },
    };
    const service = new OrderMaintenanceService(prisma as unknown as PrismaService, {} as PrivateObjectStorageService);
    const november = new Date('2026-11-15T10:00:00Z');
    await expect(service.billSubscriptions(november)).resolves.toBe(1);
    await expect(service.billSubscriptions(november)).resolves.toBe(0);
    await expect(service.billSubscriptions(new Date('2026-12-01T00:05:00Z'))).resolves.toBe(1);
    expect(prisma.settlement.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ shopId: 'shop-1', kind: 'SUBSCRIPTION_FEE', amount: 2500, idempotencyKey: 'subscription:shop-1:2026-11' })],
      skipDuplicates: true,
    });
    expect(prisma.notification.createMany).toHaveBeenCalledTimes(2);
  });
});
