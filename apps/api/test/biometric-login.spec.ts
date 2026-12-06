import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';

const future = () => new Date(Date.now() + 60_000);
const session = (overrides: Record<string, unknown> = {}) => ({
  id: 's1', userId: 'u1', revokedAt: null, expiresAt: future(),
  User: { email: 'a@b.co', suspended: false, UserRole: [{ role: 'CUSTOMER' }] }, ...overrides,
});
const build = (found: unknown, updated = 1) => {
  const create = jest.fn().mockResolvedValue({});
  const prisma = { refreshSession: { findUnique: jest.fn().mockResolvedValue(found), updateMany: jest.fn().mockResolvedValue({ count: updated }), create } } as unknown as PrismaService;
  const jwt = { signAsync: jest.fn().mockResolvedValue('access') } as unknown as JwtService;
  return { auth: new AuthService(prisma, jwt), create };
};

describe('Biometric sign-in', () => {
  it('signs in with a valid device token and replaces it with a new one', async () => {
    const { auth, create } = build(session());
    const result = await auth.biometricLogin('d'.repeat(96));
    expect(result.accessToken).toBe('access');
    expect(result.deviceToken).toHaveLength(96);
    expect(result.deviceToken).not.toBe('d'.repeat(96));
    expect(create).toHaveBeenCalledTimes(2); // new device token + new session
  });
  it.each([
    ['unknown token', null],
    ['revoked token', session({ revokedAt: new Date() })],
    ['expired token', session({ expiresAt: new Date(Date.now() - 1000) })],
    ['suspended account', session({ User: { email: 'a@b.co', suspended: true, UserRole: [] } })],
  ])('rejects %s', async (_name, found) => {
    const { auth } = build(found);
    await expect(auth.biometricLogin('d'.repeat(96))).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('rejects a token already used by a concurrent sign-in', async () => {
    const { auth } = build(session(), 0);
    await expect(auth.biometricLogin('d'.repeat(96))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
