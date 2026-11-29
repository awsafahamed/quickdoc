import { JwtService } from '@nestjs/jwt';
import { AuthService, parseGoogleOAuthTarget } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Google sign-in return targets', () => {
  const auth = new AuthService({} as PrismaService, {} as JwtService);
  beforeEach(() => {
    process.env.CUSTOMER_WEB_ORIGIN = 'https://customer.example';
    process.env.RIDER_WEB_ORIGIN = 'https://rider.example';
  });

  it('only recognises the two apps and the native flag; anything else falls back to the customer web app', () => {
    expect(parseGoogleOAuthTarget('rider:native')).toEqual({ app: 'rider', native: true });
    expect(parseGoogleOAuthTarget('customer:web')).toEqual({ app: 'customer', native: false });
    expect(parseGoogleOAuthTarget('https://evil.example:native')).toEqual({ app: 'customer', native: false });
    expect(parseGoogleOAuthTarget('rider:web')).toEqual({ app: 'rider', native: false });
    expect(parseGoogleOAuthTarget(undefined)).toEqual({ app: 'customer', native: false });
  });

  it('returns to the web login pages', () => {
    expect(auth.getGoogleLoginRedirect('abc')).toBe('https://customer.example/login?google_code=abc');
    expect(auth.getGoogleLoginRedirect('abc', { app: 'rider', native: false })).toBe('https://rider.example/?google_code=abc');
  });

  it('returns to the mobile apps through their deep links', () => {
    expect(auth.getGoogleLoginRedirect('abc', { app: 'rider', native: true })).toBe('lk.quickdoc.rider://auth?google_code=abc');
    expect(auth.getGoogleLoginErrorRedirect({ app: 'customer', native: true })).toBe('lk.quickdoc.customer://auth?google_error=sign_in_failed');
  });
});
