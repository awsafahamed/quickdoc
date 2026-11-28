import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';

async function setup(roles: string[], { suspended = false, ownsShop = false } = {}) {
  const user = { id: 'user-id', email: 'amal@example.com', suspended, passwordHash: await bcrypt.hash('Correct-Horse-9', 4), UserRole: roles.map((role) => ({ role })) };
  const tx = {
    userRole: { create: jest.fn() },
    customerProfile: { upsert: jest.fn() },
    shop: { findFirst: jest.fn().mockResolvedValue(ownsShop ? { id: 'shop-id' } : null), create: jest.fn() },
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user), create: jest.fn() },
    refreshSession: { create: jest.fn() },
    $transaction: jest.fn((callback: (t: typeof tx) => unknown) => callback(tx)),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('token') } as unknown as JwtService;
  return { tx, prisma, auth: new AuthService(prisma as unknown as PrismaService, jwt) };
}

const form = { email: 'Amal@Example.com', name: 'Amal', password: 'Correct-Horse-9' };

describe('one email across all portals', () => {
  it('adds rider access to an existing customer account with the right password', async () => {
    const { auth, tx, prisma } = await setup(['CUSTOMER']);
    const session = await auth.register(form, 'RIDER');
    expect(tx.userRole.create).toHaveBeenCalledWith({ data: { userId: 'user-id', role: 'RIDER' } });
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(session.user.roles).toEqual(['CUSTOMER', 'RIDER']);
  });

  it('never adds a role without the existing password', async () => {
    const { auth, tx } = await setup(['CUSTOMER']);
    await expect(auth.register({ ...form, password: 'Someone-Else-1' }, 'AGENT')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.userRole.create).not.toHaveBeenCalled();
  });

  it('simply signs in when the account already has that role', async () => {
    const { auth, tx } = await setup(['RIDER']);
    const session = await auth.register(form, 'RIDER');
    expect(tx.userRole.create).not.toHaveBeenCalled();
    expect(session.user.roles).toEqual(['RIDER']);
  });

  it('creates the shop for an existing account that registers as a shop owner', async () => {
    const { auth, tx } = await setup(['CUSTOMER', 'RIDER']);
    await auth.registerShopOwner({ ...form, phone: '+94771234567', address: '45 Union Place, Colombo', latitude: 6.9, longitude: 79.85 });
    expect(tx.userRole.create).toHaveBeenCalledWith({ data: { userId: 'user-id', role: 'SHOP_OWNER' } });
    expect(tx.shop.create).toHaveBeenCalledWith({ data: expect.objectContaining({ ownerId: 'user-id', address: '45 Union Place, Colombo' }) });
  });

  it('does not create a second shop for an account that already owns one', async () => {
    const { auth, tx } = await setup(['SHOP_OWNER'], { ownsShop: true });
    await auth.registerShopOwner({ ...form, phone: '+94771234567', address: '45 Union Place, Colombo', latitude: 6.9, longitude: 79.85 });
    expect(tx.shop.create).not.toHaveBeenCalled();
  });

  it('refuses suspended accounts', async () => {
    const { auth, tx } = await setup(['CUSTOMER'], { suspended: true });
    await expect(auth.register(form, 'RIDER')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tx.userRole.create).not.toHaveBeenCalled();
  });
});
