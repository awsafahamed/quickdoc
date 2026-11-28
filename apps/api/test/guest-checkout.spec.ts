import { BadRequestException, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import { OrderMaintenanceService } from '../src/orders/order-maintenance.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { PrivateObjectStorageService } from '../src/storage/private-object-storage.service';

const jwt = { signAsync: jest.fn().mockResolvedValue('token') } as unknown as JwtService;
const guest = { id: 'guest-id', email: 'guest-x@guest.quickdoc.invalid', isGuest: true, suspended: false, CustomerProfile: { phone: '+94771234567' } };

function tables() {
  const model = () => ({ updateMany: jest.fn(), update: jest.fn(), create: jest.fn(), upsert: jest.fn() });
  return {
    order: model(), attestationJob: model(), document: model(), address: model(), notification: model(), review: model(),
    supportTicket: model(), supportTicketMessage: model(), userRole: model(), customerProfile: model(), refreshSession: model(),
    user: { ...model(), update: jest.fn().mockResolvedValue({ id: 'guest-id', email: 'amal@example.com', UserRole: [{ role: 'CUSTOMER' }] }) },
  };
}

describe('guest checkout', () => {
  it('starts a guest with only the customer role and a placeholder email', async () => {
    const prisma = { user: { create: jest.fn().mockResolvedValue({ id: 'guest-id', email: 'guest-a@guest.quickdoc.invalid' }) }, refreshSession: { create: jest.fn() } };
    const session = await new AuthService(prisma as unknown as PrismaService, jwt).createGuest({ name: 'Amal', phone: '+94771234567' });
    expect(prisma.user.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      isGuest: true,
      email: expect.stringMatching(/^guest-[0-9a-f-]+@guest\.quickdoc\.invalid$/),
      CustomerProfile: { create: { phone: '+94771234567' } },
      UserRole: { create: { role: 'CUSTOMER' } },
    }) });
    expect(session.user).toEqual(expect.objectContaining({ isGuest: true, roles: ['CUSTOMER'] }));
  });

  it('saves a guest under a new email in place, keeping every order', async () => {
    const tx = tables();
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValueOnce(guest).mockResolvedValueOnce(null) },
      refreshSession: { create: jest.fn() },
      $transaction: jest.fn((callback: (t: typeof tx) => unknown) => callback(tx)),
    };
    const result = await new AuthService(prisma as unknown as PrismaService, jwt).claimGuest('guest-id', { email: 'Amal@Example.com', password: 'Correct-Horse-9' });
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'guest-id' }, data: expect.objectContaining({ email: 'amal@example.com', isGuest: false }) }));
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(result.merged).toBe(false);
  });

  it('moves guest orders into an existing account only with that account’s password', async () => {
    const existing = { id: 'account-id', email: 'amal@example.com', suspended: false, passwordHash: await bcrypt.hash('Correct-Horse-9', 4), UserRole: [{ role: 'RIDER' }], CustomerProfile: null };
    const tx = tables();
    const prisma = {
      user: { findUnique: jest.fn().mockImplementation(({ where }: { where: { id?: string } }) => Promise.resolve(where.id ? guest : existing)) },
      refreshSession: { create: jest.fn() },
      $transaction: jest.fn((callback: (t: typeof tx) => unknown) => callback(tx)),
    };
    const auth = new AuthService(prisma as unknown as PrismaService, jwt);
    await expect(auth.claimGuest('guest-id', { email: 'amal@example.com', password: 'Wrong-Pass-1' })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.order.updateMany).not.toHaveBeenCalled();

    const result = await auth.claimGuest('guest-id', { email: 'amal@example.com', password: 'Correct-Horse-9' });
    for (const table of ['order', 'attestationJob', 'supportTicket'] as const) {
      expect(tx[table].updateMany).toHaveBeenCalledWith({ where: { customerId: 'guest-id' }, data: { customerId: 'account-id' } });
    }
    expect(tx.document.updateMany).toHaveBeenCalledWith({ where: { userId: 'guest-id' }, data: { userId: 'account-id' } });
    expect(tx.userRole.create).toHaveBeenCalledWith({ data: { userId: 'account-id', role: 'CUSTOMER' } });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'guest-id' }, data: { suspended: true } });
    expect(result).toEqual(expect.objectContaining({ merged: true, user: expect.objectContaining({ id: 'account-id', roles: expect.arrayContaining(['RIDER', 'CUSTOMER']) }) }));
  });

  it('only guests can be saved this way', async () => {
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue({ ...guest, isGuest: false }) } };
    await expect(new AuthService(prisma as unknown as PrismaService, jwt).claimGuest('guest-id', { email: 'a@example.com', password: 'Correct-Horse-9' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('removes abandoned guests but keeps ones with attestation bookings', async () => {
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'old-guest' }, { id: 'booked-guest' }]), deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      attestationJob: { findMany: jest.fn().mockResolvedValue([{ customerId: 'booked-guest' }]) },
      notification: { deleteMany: jest.fn() },
    };
    const service = new OrderMaintenanceService(prisma as unknown as PrismaService, {} as PrivateObjectStorageService);
    await expect(service.removeAbandonedGuests()).resolves.toBe(1);
    expect(prisma.user.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['old-guest'] }, isGuest: true } });
  });
});
