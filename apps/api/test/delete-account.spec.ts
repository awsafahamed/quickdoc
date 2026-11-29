import { BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';

const jwt = {} as JwtService;
async function setup(overrides: Record<string, unknown> = {}, counts = { orders: 0, deliveries: 0, jobs: 0 }) {
  const user = { id: 'u1', isGuest: false, suspended: false, passwordHash: await bcrypt.hash('Right-Pass-1', 4), UserRole: [{ role: 'CUSTOMER' }], RiderProfile: null, agentProfile: null, shop: [], ...overrides };
  const tx = {
    refreshSession: { updateMany: jest.fn() }, actionToken: { deleteMany: jest.fn() }, address: { deleteMany: jest.fn() }, notification: { deleteMany: jest.fn() },
    customerProfile: { updateMany: jest.fn() }, riderAvailability: { updateMany: jest.fn() }, riderProfile: { update: jest.fn() }, document: { updateMany: jest.fn() },
    user: { update: jest.fn() }, auditLog: { create: jest.fn() },
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    order: { count: jest.fn().mockResolvedValue(counts.orders) },
    deliveryAssignment: { count: jest.fn().mockResolvedValue(counts.deliveries) },
    attestationJob: { count: jest.fn().mockResolvedValue(counts.jobs) },
    $transaction: jest.fn((callback: (t: typeof tx) => unknown) => callback(tx)),
  };
  return { auth: new AuthService(prisma as unknown as PrismaService, jwt), tx };
}

describe('self-service account deletion', () => {
  it('removes personal details and blocks sign-in, keeping order records', async () => {
    const { auth, tx } = await setup();
    await expect(auth.deleteAccount('u1', { password: 'Right-Pass-1' })).resolves.toEqual({ deleted: true });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: expect.objectContaining({ name: 'Deleted user', email: 'deleted-u1@deleted.quickdoc.invalid', suspended: true }) });
    expect(tx.customerProfile.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, data: { phone: null } });
    expect(tx.address.deleteMany).toHaveBeenCalled();
    expect(tx.refreshSession.updateMany).toHaveBeenCalled();
  });

  it('needs the password, and refuses while orders or deliveries are open', async () => {
    await expect((await setup()).auth.deleteAccount('u1', { password: 'wrong' })).rejects.toBeInstanceOf(BadRequestException);
    await expect((await setup({}, { orders: 1, deliveries: 0, jobs: 0 })).auth.deleteAccount('u1', { password: 'Right-Pass-1' })).rejects.toThrow('open orders');
    await expect((await setup({ shop: [{ id: 's' }] })).auth.deleteAccount('u1', { password: 'Right-Pass-1' })).rejects.toThrow('runs a shop');
  });

  it('lets guests delete without a password', async () => {
    const { auth } = await setup({ isGuest: true });
    await expect(auth.deleteAccount('u1', {})).resolves.toEqual({ deleted: true });
  });
});
