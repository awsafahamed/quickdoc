import { Injectable, UnauthorizedException, BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '@prisma/client';
import { ChangePasswordDto, ClaimGuestDto, GuestDto, LoginDto, RegisterDto, ResetPasswordDto, ResetRequestDto, OtpRequestDto, OtpVerifyDto, ShopOwnerRegisterDto } from './auth.dto';

export type RegistrationRole = 'CUSTOMER' | 'SHOP_OWNER' | 'RIDER' | 'AGENT';

// bcrypt hash of a random value; used only to keep failed-login timing constant.
const DUMMY_PASSWORD_HASH = '$2b$12$rNlXEmfDi4PdUUPywvwr3.YhcMWrDE1gaAGGGPpLE0qR/v/tnLr9e';

const REFRESH_REUSE_GRACE_MS = 30_000;
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const DEVICE_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}


/** Which app started Google sign-in, so the callback returns there (web page or mobile deep link). */
export type GoogleOAuthTarget = { app: 'customer' | 'rider'; native: boolean };
const DEFAULT_GOOGLE_TARGET: GoogleOAuthTarget = { app: 'customer', native: false };
export function parseGoogleOAuthTarget(value: unknown): GoogleOAuthTarget {
  const [app, mode] = typeof value === 'string' ? value.split(':') : [];
  return { app: app === 'rider' ? 'rider' : 'customer', native: mode === 'native' };
}
@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  /**
   * One Tabibi account can be a customer, rider, shop owner and agent at once. Registering
   * in another portal with an existing email adds that role, but only when the person proves
   * they own the account with its current password; otherwise nothing is changed.
   */
  private async joinExistingAccount(
    email: string,
    password: string,
    role: RegistrationRole,
    extra?: (transaction: Prisma.TransactionClient, userId: string) => Promise<void>,
  ) {
    const existing = await this.prisma.user.findUnique({ where: { email }, include: { UserRole: true } });
    if (!existing) return null;
    const valid = await bcrypt.compare(password, existing.passwordHash);
    if (existing.suspended) throw new UnauthorizedException('This account is suspended. Contact Tabibi support.');
    if (!valid) {
      throw new ConflictException('This email already has a Tabibi account. To use it here too, enter your existing Tabibi password (or reset it from the sign-in page).');
    }
    const hasRole = existing.UserRole.some((item) => item.role === role);
    await this.prisma.$transaction(async (transaction) => {
      if (!hasRole) await transaction.userRole.create({ data: { userId: existing.id, role } });
      if (extra) await extra(transaction, existing.id);
    });
    const roles = hasRole ? existing.UserRole.map((item) => item.role) : [...existing.UserRole.map((item) => item.role), role];
    return this.issueSession(existing.id, existing.email, roles);
  }

  async register(dto: RegisterDto, role: RegistrationRole = 'CUSTOMER') {
    const email = dto.email.trim().toLowerCase();
    const joined = await this.joinExistingAccount(email, dto.password, role, async (transaction, userId) => {
      if (role === 'CUSTOMER' && dto.phone) {
        await transaction.customerProfile.upsert({ where: { userId }, create: { userId, phone: dto.phone }, update: {} });
      } else if (role === 'CUSTOMER') {
        await transaction.customerProfile.upsert({ where: { userId }, create: { userId }, update: {} });
      }
    });
    if (joined) return joined;
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name,
        passwordHash,
        CustomerProfile: dto.phone ? { create: { phone: dto.phone } } : undefined,
        UserRole: {
          create: {
            role,
          },
        },
      },
      include: { UserRole: true, CustomerProfile: true },
    });
    return this.issueSession(user.id, user.email, user.UserRole.map((role) => role.role));
  }

  async registerShopOwner(dto: ShopOwnerRegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const joined = await this.joinExistingAccount(email, dto.password, 'SHOP_OWNER', async (transaction, userId) => {
      // An existing account gets its shop created now, unless it already owns one.
      const owned = await transaction.shop.findFirst({ where: { ownerId: userId }, select: { id: true } });
      if (owned) return;
      await transaction.shop.create({
        data: { ownerId: userId, name: dto.name, address: dto.address, phone: dto.phone, latitude: dto.latitude, longitude: dto.longitude },
      });
      await transaction.customerProfile.upsert({ where: { userId }, create: { userId, phone: dto.phone }, update: {} });
    });
    if (joined) return joined;
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.prisma.$transaction(async (transaction) => {
      const createdUser = await transaction.user.create({
        data: {
          email,
          name: dto.name,
          passwordHash,
          CustomerProfile: { create: { phone: dto.phone } },
          UserRole: { create: { role: 'SHOP_OWNER' } },
        },
        include: { UserRole: true },
      });
      await transaction.shop.create({
        data: {
          ownerId: createdUser.id,
          name: dto.name,
          address: dto.address,
          phone: dto.phone,
          latitude: dto.latitude,
          longitude: dto.longitude,
        },
      });
      return createdUser;
    });
    return this.issueSession(user.id, user.email, user.UserRole.map((role) => role.role));
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email.trim().toLowerCase() }, include: { UserRole: true } });
    // Always run one bcrypt comparison so response time does not reveal whether an email is registered.
    const valid = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || user.suspended || !valid) throw new UnauthorizedException('Invalid email or password');
    return this.issueSession(user.id, user.email, user.UserRole.map((role) => role.role));
  }

  async refresh(refreshToken: string) {
    const tokenHash = sha256(refreshToken);
    const session = await this.prisma.refreshSession.findUnique({ where: { tokenHash }, include: { User: { include: { UserRole: true } } } });
    if (!session) throw new UnauthorizedException('Refresh session is invalid or expired');
    if (session.revokedAt) {
      // Parallel requests and multiple tabs legitimately race to refresh with the same token.
      // Inside a short grace window the loser is simply refused; later replays are treated as
      // theft and end every session in this family.
      if (Date.now() - session.revokedAt.getTime() < REFRESH_REUSE_GRACE_MS) {
        throw new UnauthorizedException('Refresh session is invalid or expired');
      }
      await this.prisma.refreshSession.updateMany({
        where: { userId: session.userId, familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh session is invalid or expired');
    }
    if (session.expiresAt <= new Date() || session.User.suspended) {
      throw new UnauthorizedException('Refresh session is invalid or expired');
    }
    // Rotate atomically so two concurrent refreshes cannot both mint new sessions.
    const rotated = await this.prisma.refreshSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (rotated.count !== 1) throw new UnauthorizedException('Refresh session is invalid or expired');
    return this.issueSession(
      session.userId,
      session.User.email,
      session.User.UserRole.map((role) => role.role),
      session.familyId,
    );
  }

  /**
   * Fingerprint / face sign-in. The app keeps a long-lived "device token" in the phone's secure
   * storage, released only after a biometric check. It is a separate session family, so signing
   * out of the app does not revoke it; changing the password or deleting the account does.
   */
  async enrollBiometric(userId: string) {
    const deviceToken = randomBytes(48).toString('hex');
    await this.prisma.refreshSession.create({ data: { id: randomUUID(), userId, tokenHash: sha256(deviceToken), familyId: randomUUID(), expiresAt: new Date(Date.now() + DEVICE_TOKEN_TTL_MS) } });
    return { deviceToken };
  }

  async biometricLogin(deviceToken: string) {
    const session = await this.prisma.refreshSession.findUnique({ where: { tokenHash: sha256(deviceToken) }, include: { User: { include: { UserRole: true } } } });
    if (!session || session.revokedAt || session.expiresAt <= new Date() || session.User.suspended) {
      throw new UnauthorizedException('Fingerprint sign-in has expired. Sign in with your password.');
    }
    // One-time use: the stored token is replaced on every successful sign-in.
    const used = await this.prisma.refreshSession.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (used.count !== 1) throw new UnauthorizedException('Fingerprint sign-in has expired. Sign in with your password.');
    const next = await this.enrollBiometric(session.userId);
    const login = await this.issueSession(session.userId, session.User.email, session.User.UserRole.map((role) => role.role));
    return { ...login, deviceToken: next.deviceToken };
  }

  async logout(refreshToken: string) {
    await this.prisma.refreshSession.updateMany({ where: { tokenHash: sha256(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
    return { loggedOut: true };
  }

  async resetRequest(dto: ResetRequestDto) {
    const apiKey = process.env.RESEND_API_KEY;
    const sender = process.env.EMAIL_FROM;
    if (!apiKey || !sender) {
      throw new ServiceUnavailableException('Password reset email delivery is not configured');
    }
    const resetUrl = new URL('/reset-password', dto.app === 'rider' ? this.getRiderWebOrigin() : this.getCustomerWebOrigin());
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.trim().toLowerCase() },
    });
    if (!user || user.suspended) return { requested: true };

    const rawToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const tokenId = randomUUID();
    await this.prisma.$transaction([
      this.prisma.actionToken.updateMany({
        where: { userId: user.id, purpose: 'RESET_PASSWORD', usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.prisma.actionToken.create({
        data: {
          id: tokenId,
          userId: user.id,
          tokenHash: sha256(rawToken),
          purpose: 'RESET_PASSWORD',
          expiresAt,
        },
      }),
    ]);

    resetUrl.searchParams.set('token', rawToken);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: sender,
          to: [user.email],
          subject: 'Reset your Tabibi password',
          html: `<p>We received a request to reset your Tabibi password.</p><p><a href="${resetUrl.toString()}">Choose a new password</a></p><p>This link expires in 30 minutes. If you did not request a reset, you can ignore this email.</p>`,
        }),
      });
      if (!response.ok) throw new Error('Password reset email provider rejected the request');
    } catch {
      await this.prisma.actionToken.update({
        where: { id: tokenId },
        data: { usedAt: new Date() },
      });
      throw new ServiceUnavailableException('Password reset email could not be sent. Please try again later.');
    }
    return { requested: true };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = sha256(dto.token);
    const passwordHash = await bcrypt.hash(dto.password, 12);
    await this.prisma.$transaction(async (transaction) => {
      const token = await transaction.actionToken.findUnique({ where: { tokenHash } });
      if (!token || token.purpose !== 'RESET_PASSWORD' || token.usedAt || token.expiresAt <= new Date()) {
        throw new BadRequestException('Reset token is invalid or expired');
      }
      const consumed = await transaction.actionToken.updateMany({
        where: {
          id: token.id,
          purpose: 'RESET_PASSWORD',
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) throw new BadRequestException('Reset token is invalid or expired');
      await transaction.user.update({ where: { id: token.userId }, data: { passwordHash } });
      await transaction.refreshSession.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
    return { passwordReset: true };
  }

  /** Changes the password, signs out every other session and returns a fresh one for this device. */
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { UserRole: true } });
    if (!user || user.suspended) throw new UnauthorizedException('This account is unavailable');
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException('Your current password is not correct');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('Choose a new password that is different from the current one');
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.prisma.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    return this.issueSession(user.id, user.email, user.UserRole.map((role) => role.role));
  }

  /**
   * Self-service account deletion (required by the App Store and Google Play).
   * Personal data is removed and the account can no longer sign in; order, payout and audit
   * records are kept without the person's details so shops, riders and finance stay consistent.
   */
  async deleteAccount(userId: string, dto: { password?: string }) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { UserRole: true, RiderProfile: { select: { userId: true } }, agentProfile: { select: { id: true } }, shop: { select: { id: true } } },
    });
    if (!user || user.suspended) throw new UnauthorizedException('This account is unavailable');
    if (user.UserRole.some((role) => role.role === 'ADMIN')) throw new BadRequestException('Administrator accounts are removed by another administrator.');
    if (!user.isGuest && !(dto.password && await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new BadRequestException('Enter your current password to delete your account');
    }
    const active = ['PENDING_ACCEPTANCE', 'ACCEPTED', 'PRINTING', 'READY_FOR_PICKUP', 'RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] as const;
    const [openOrders, openDeliveries, openJobs] = await Promise.all([
      this.prisma.order.count({ where: { customerId: userId, status: { in: [...active] } } }),
      this.prisma.deliveryAssignment.count({ where: { riderId: userId, Order: { status: { in: ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } } } }),
      this.prisma.attestationJob.count({ where: { customerId: userId, status: { notIn: ['COMPLETED', 'CANCELLED'] } } }),
    ]);
    if (openOrders || openDeliveries || openJobs) {
      throw new BadRequestException('Finish or cancel your open orders, deliveries and bookings before deleting your account.');
    }
    if (user.shop.length || user.agentProfile) {
      throw new BadRequestException('This account runs a shop or agency. Contact Tabibi support to close the business first.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.actionToken.deleteMany({ where: { userId } });
      await tx.address.deleteMany({ where: { userId } });
      await tx.notification.deleteMany({ where: { userId } });
      await tx.customerProfile.updateMany({ where: { userId }, data: { phone: null } });
      if (user.RiderProfile) {
        await tx.riderAvailability.updateMany({ where: { riderId: userId }, data: { online: false } });
        await tx.riderProfile.update({ where: { userId }, data: { phone: null, registration: null, status: 'SUSPENDED', updatedAt: new Date() } });
      }
      // Unused uploads are removed by the document clean-up job once they expire.
      await tx.document.updateMany({ where: { userId, OrderItem: { none: {} } }, data: { expiresAt: new Date() } });
      await tx.user.update({
        where: { id: userId },
        data: { name: 'Deleted user', email: `deleted-${userId}@deleted.quickdoc.invalid`, passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12), suspended: true, emailVerified: false },
      });
      await tx.auditLog.create({ data: { id: randomUUID(), actorId: userId, action: 'ACCOUNT_SELF_DELETED', entityId: userId } });
    });
    return { deleted: true };
  }

  /**
   * Guest checkout: a lightweight customer account identified only by name and phone. It uses
   * every normal customer feature on this device and can be saved as a full account later.
   */
  async createGuest(dto: GuestDto) {
    const user = await this.prisma.user.create({
      data: {
        email: `guest-${randomUUID()}@guest.quickdoc.invalid`,
        name: dto.name.trim(),
        passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
        isGuest: true,
        CustomerProfile: { create: { phone: dto.phone.trim() } },
        UserRole: { create: { role: 'CUSTOMER' } },
      },
    });
    const session = await this.issueSession(user.id, user.email, ['CUSTOMER']);
    return { ...session, user: { ...session.user, isGuest: true } };
  }

  /**
   * Saves a guest's orders under a real account. A new email upgrades the guest in place; an
   * email that already has an account requires that account's password, and the guest's
   * orders, documents, addresses, bookings and notifications are moved into it.
   */
  async claimGuest(guestId: string, dto: ClaimGuestDto) {
    const guest = await this.prisma.user.findUnique({ where: { id: guestId }, include: { CustomerProfile: true } });
    if (!guest || guest.suspended) throw new UnauthorizedException('This guest session has ended. Sign in again.');
    if (!guest.isGuest) throw new BadRequestException('This account is already saved');
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email }, include: { UserRole: true, CustomerProfile: true } });

    if (!existing) {
      const passwordHash = await bcrypt.hash(dto.password, 12);
      const user = await this.prisma.$transaction(async (transaction) => {
        await transaction.refreshSession.updateMany({ where: { userId: guest.id, revokedAt: null }, data: { revokedAt: new Date() } });
        return transaction.user.update({
          where: { id: guest.id },
          data: { email, passwordHash, isGuest: false, emailVerified: false, ...(dto.name ? { name: dto.name.trim() } : {}) },
          include: { UserRole: true },
        });
      });
      return { ...(await this.issueSession(user.id, user.email, user.UserRole.map((item) => item.role))), merged: false };
    }

    const valid = await bcrypt.compare(dto.password, existing.passwordHash);
    if (existing.suspended) throw new UnauthorizedException('That account is suspended. Contact Tabibi support.');
    if (!valid) {
      throw new ConflictException('This email already has a Tabibi account. Enter that account’s password to move your guest orders into it.');
    }
    const target = existing.id;
    await this.prisma.$transaction(async (transaction) => {
      await transaction.order.updateMany({ where: { customerId: guest.id }, data: { customerId: target } });
      await transaction.attestationJob.updateMany({ where: { customerId: guest.id }, data: { customerId: target } });
      await transaction.document.updateMany({ where: { userId: guest.id }, data: { userId: target } });
      await transaction.address.updateMany({ where: { userId: guest.id }, data: { userId: target } });
      await transaction.notification.updateMany({ where: { userId: guest.id }, data: { userId: target } });
      await transaction.review.updateMany({ where: { userId: guest.id }, data: { userId: target } });
      await transaction.supportTicket.updateMany({ where: { customerId: guest.id }, data: { customerId: target } });
      await transaction.supportTicketMessage.updateMany({ where: { senderId: guest.id }, data: { senderId: target } });
      if (!existing.UserRole.some((item) => item.role === 'CUSTOMER')) {
        await transaction.userRole.create({ data: { userId: target, role: 'CUSTOMER' } });
      }
      await transaction.customerProfile.upsert({
        where: { userId: target },
        create: { userId: target, phone: guest.CustomerProfile?.phone ?? null },
        update: existing.CustomerProfile?.phone ? {} : { phone: guest.CustomerProfile?.phone ?? null },
      });
      // Retire the guest identity; its sessions stop working immediately.
      await transaction.refreshSession.updateMany({ where: { userId: guest.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await transaction.user.update({ where: { id: guest.id }, data: { suspended: true } });
    });
    const roles = [...new Set([...existing.UserRole.map((item) => item.role), 'CUSTOMER'])];
    return { ...(await this.issueSession(target, existing.email, roles)), merged: true };
  }

  async requestOtp(_dto: OtpRequestDto) {
    throw new ServiceUnavailableException('Phone verification delivery is not configured');
  }

  async verifyOtp(_dto: OtpVerifyDto) {
    // No SMS provider is configured, so no OTP can have been issued. Keep this closed rather
    // than accepting tokens that were never delivered through a verified channel.
    throw new ServiceUnavailableException('Phone verification delivery is not configured');
  }

  createGoogleOAuthState() {
    return randomBytes(32).toString('hex');
  }

  validateGoogleOAuthState(received: string, stored: string) {
    const receivedBytes = Buffer.from(received);
    const storedBytes = Buffer.from(stored);
    return receivedBytes.length === storedBytes.length && timingSafeEqual(receivedBytes, storedBytes);
  }

  getGoogleAuthorizationUrl(state: string) {
    const config = this.getGoogleOAuthConfig();
    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizationUrl.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    }).toString();
    return authorizationUrl.toString();
  }

  async completeGoogleOAuth(code: string) {
    const config = this.getGoogleOAuthConfig();
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenResponse.ok) throw new UnauthorizedException('Google authorization code is invalid or expired');
    const tokens = await tokenResponse.json() as { id_token?: string };
    if (!tokens.id_token) throw new UnauthorizedException('Google did not return an identity token');

    const ticket = await new OAuth2Client(config.clientId).verifyIdToken({
      idToken: tokens.id_token,
      audience: config.clientId,
    });
    const identity = ticket.getPayload();
    if (!identity?.email || identity.email_verified !== true || !identity.sub) {
      throw new UnauthorizedException('A verified Google email address is required');
    }

    const email = identity.email.toLowerCase();
    const existingUser = await this.prisma.user.findUnique({ where: { email }, include: { UserRole: true } });
    let user = existingUser;
    if (!existingUser) {
      user = await this.prisma.user.upsert({
        where: { email },
        update: {},
        create: {
          email,
          name: identity.name || email,
          passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
          emailVerified: true,
          CustomerProfile: { create: {} },
          UserRole: { create: { role: 'CUSTOMER' } },
        },
        include: { UserRole: true },
      });
    } else if (!existingUser.emailVerified) {
      // Someone registered this address with a password but never proved they own it.
      // Google has now proved ownership, so invalidate that unverified password and any
      // sessions created with it before handing the account to the verified owner.
      user = await this.prisma.$transaction(async (transaction) => {
        await transaction.refreshSession.updateMany({
          where: { userId: existingUser.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return transaction.user.update({
          where: { id: existingUser.id },
          data: {
            emailVerified: true,
            passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
          },
          include: { UserRole: true },
        });
      });
    }
    if (!user) throw new UnauthorizedException('Google account could not be resolved');
    if (user.suspended) throw new UnauthorizedException('This account is suspended');
    // Google sign-in happens in the customer portal: give existing partner accounts customer access too.
    if (!user.UserRole.some((item) => item.role === 'CUSTOMER')) {
      const userId = user.id;
      await this.prisma.$transaction([
        this.prisma.userRole.create({ data: { userId, role: 'CUSTOMER' } }),
        this.prisma.customerProfile.upsert({ where: { userId }, create: { userId }, update: {} }),
      ]);
    }

    const loginCode = randomBytes(32).toString('hex');
    await this.prisma.actionToken.create({
      data: {
        id: randomUUID(),
        userId: user.id,
        tokenHash: sha256(loginCode),
        purpose: 'OAUTH_LOGIN',
        expiresAt: new Date(Date.now() + 60 * 1000),
      },
    });
    return loginCode;
  }

  async exchangeGoogleLoginCode(code: string) {
    const token = await this.prisma.actionToken.findUnique({ where: { tokenHash: sha256(code) } });
    if (!token || token.purpose !== 'OAUTH_LOGIN' || token.usedAt || token.expiresAt <= new Date()) {
      throw new UnauthorizedException('Google sign-in code is invalid or expired');
    }

    const consumed = await this.prisma.actionToken.updateMany({
      where: { id: token.id, purpose: 'OAUTH_LOGIN', usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (consumed.count !== 1) throw new UnauthorizedException('Google sign-in code is invalid or expired');

    const user = await this.prisma.user.findUnique({ where: { id: token.userId }, include: { UserRole: true } });
    if (!user || user.suspended) throw new UnauthorizedException('This account is unavailable');
    return this.issueSession(user.id, user.email, user.UserRole.map((role) => role.role));
  }

  getGoogleLoginRedirect(loginCode: string, target: GoogleOAuthTarget = DEFAULT_GOOGLE_TARGET) {
    return this.googleReturnUrl(target, 'google_code', loginCode);
  }

  getGoogleLoginErrorRedirect(target: GoogleOAuthTarget = DEFAULT_GOOGLE_TARGET) {
    return this.googleReturnUrl(target, 'google_error', 'sign_in_failed');
  }

  /** Where Google sign-in returns: the app's login page, or its deep link when started from the mobile app. */
  private googleReturnUrl(target: GoogleOAuthTarget, key: string, value: string) {
    const redirect = target.native
      ? new URL(`lk.tabibi.${target.app}://auth`)
      : new URL(target.app === 'rider' ? '/' : '/login', target.app === 'rider' ? this.getRiderWebOrigin() : this.getCustomerWebOrigin());
    redirect.searchParams.set(key, value);
    return redirect.toString();
  }

  private getRiderWebOrigin() {
    const origin = process.env.RIDER_WEB_ORIGIN
      ?? (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3003');
    if (!origin) throw new ServiceUnavailableException('Rider web origin is not configured');
    return new URL(origin).origin;
  }

  private async issueSession(userId: string, email: string, roles: string[], familyId: string = randomUUID()) {
    const accessToken = await this.jwt.signAsync({ sub: userId, email, roles }, { secret: process.env.JWT_SECRET, expiresIn: '15m' });
    const refreshToken = randomBytes(48).toString('hex');
    await this.prisma.refreshSession.create({ data: { id: randomUUID(), userId, tokenHash: sha256(refreshToken), familyId, expiresAt: new Date(Date.now() + SESSION_TTL_MS) } });
    return { accessToken, refreshToken, expiresIn: 900, user: { id: userId, email, roles } };
  }

  private getGoogleOAuthConfig() {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI;
    if (!clientId || !clientSecret || (process.env.NODE_ENV === 'production' && !redirectUri)) {
      throw new ServiceUnavailableException('Google sign-in is not configured');
    }
    return {
      clientId,
      clientSecret,
      redirectUri: redirectUri ?? 'http://localhost:3001/api/v1/auth/oauth/google/callback',
    };
  }

  private getCustomerWebOrigin() {
    const origin = process.env.CUSTOMER_WEB_ORIGIN
      ?? (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');
    if (!origin) throw new ServiceUnavailableException('Customer web origin is not configured');
    return new URL(origin).origin;
  }
}
