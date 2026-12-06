import { Body, Controller, ForbiddenException, Get, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { rule } from '../common/platform-rules';
import type { Request, Response } from 'express';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import { AuthService, parseGoogleOAuthTarget } from './auth.service';
import { BiometricLoginDto, ChangePasswordDto, DeleteAccountDto, ClaimGuestDto, GoogleExchangeDto, GuestDto, LoginDto, OtpRequestDto, OtpVerifyDto, RefreshDto, RegisterDto, ResetPasswordDto, ResetRequestDto, ShopOwnerRegisterDto } from './auth.dto';

// Credential endpoints are attractive brute-force targets; keep their per-IP budget small.
@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(@Body() dto: RegisterDto) {
    return { data: await this.auth.register(dto) };
  }

  @Post('register/shop-owner')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async registerShopOwner(@Body() dto: ShopOwnerRegisterDto) {
    return { data: await this.auth.registerShopOwner(dto) };
  }

  @Post('register/rider')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async registerRider(@Body() dto: RegisterDto) {
    return { data: await this.auth.register(dto, 'RIDER') };
  }

  @Post('register/agent')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async registerAgent(@Body() dto: RegisterDto) {
    return { data: await this.auth.register(dto, 'AGENT') };
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto) {
    return { data: await this.auth.login(dto) };
  }

  @Post('otp/request')
  async otpRequest(@Body() dto: OtpRequestDto) {
    return { data: await this.auth.requestOtp(dto) };
  }

  @Post('otp/verify')
  async otpVerify(@Body() dto: OtpVerifyDto) {
    return { data: await this.auth.verifyOtp(dto) };
  }

  @Post('refresh')
  async refresh(@Body() dto: RefreshDto) {
    return { data: await this.auth.refresh(dto.refreshToken) };
  }

  @Post('biometric/enroll')
  @UseGuards(AuthGuard('jwt'))
  async enrollBiometric(@Req() request: { user: { id: string } }) {
    return { data: await this.auth.enrollBiometric(request.user.id) };
  }

  @Post('biometric/login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async biometricLogin(@Body() dto: BiometricLoginDto) {
    return { data: await this.auth.biometricLogin(dto.deviceToken) };
  }

  @Post('logout')
  async logout(@Body() dto: RefreshDto) {
    return { data: await this.auth.logout(dto.refreshToken) };
  }

  @Post('password/reset-request')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async resetRequest(@Body() dto: ResetRequestDto) {
    return { data: await this.auth.resetRequest(dto) };
  }

  @Post('password/reset')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return { data: await this.auth.resetPassword(dto) };
  }

  @Post('guest')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async guest(@Body() dto: GuestDto) {
    if (!rule('GUEST_CHECKOUT_ENABLED')) throw new ForbiddenException('Guest checkout is turned off. Create an account or sign in to order.');
    return { data: await this.auth.createGuest(dto) };
  }

  @Post('guest/claim')
  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async claimGuest(@Req() request: { user: { id: string } }, @Body() dto: ClaimGuestDto) {
    return { data: await this.auth.claimGuest(request.user.id, dto) };
  }

  @Post('account/delete')
  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async deleteAccount(@Req() request: { user: { id: string } }, @Body() dto: DeleteAccountDto) {
    return { data: await this.auth.deleteAccount(request.user.id, dto) };
  }

  @Post('password/change')
  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async changePassword(@Req() request: { user: { id: string } }, @Body() dto: ChangePasswordDto) {
    return { data: await this.auth.changePassword(request.user.id, dto) };
  }

  @Get('session')
  @Throttle({ default: { limit: 240, ttl: 60_000 } })
  @UseGuards(AuthGuard('jwt'))
  session(@Req() request: { user: unknown }) {
    return { data: request.user };
  }

  @Get('oauth/google')
  async google(@Req() request: Request, @Res() response: Response) {
    const state = this.auth.createGoogleOAuthState();
    const cookie = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, maxAge: 5 * 60 * 1000, path: '/api/v1/auth/oauth/google/callback' };
    response.cookie('quickdoc_google_oauth_state', state, cookie);
    // ?app=rider|customer&native=1 picks where the callback returns (validated, never a free URL).
    const target = parseGoogleOAuthTarget(`${request.query.app === 'rider' ? 'rider' : 'customer'}:${request.query.native === '1' ? 'native' : 'web'}`);
    response.cookie('quickdoc_google_oauth_target', `${target.app}:${target.native ? 'native' : 'web'}`, cookie);
    response.redirect(this.auth.getGoogleAuthorizationUrl(state));
  }

  @Get('oauth/google/callback')
  async googleCallback(
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const state = typeof request.query.state === 'string' ? request.query.state : '';
    const code = typeof request.query.code === 'string' ? request.query.code : '';
    const cookies = request.headers.cookie?.split(';').map((cookie) => cookie.trim()) ?? [];
    const stateCookie = cookies
      .find((cookie) => cookie.startsWith('quickdoc_google_oauth_state='))
      ?.slice('quickdoc_google_oauth_state='.length);
    const target = parseGoogleOAuthTarget(decodeURIComponent(cookies
      .find((cookie) => cookie.startsWith('quickdoc_google_oauth_target='))
      ?.slice('quickdoc_google_oauth_target='.length) ?? ''));
    response.clearCookie('quickdoc_google_oauth_target', { secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/v1/auth/oauth/google/callback' });

    response.clearCookie('quickdoc_google_oauth_state', {
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth/oauth/google/callback',
    });

    if (request.query.error) return response.redirect(this.auth.getGoogleLoginErrorRedirect(target));
    if (!code || !stateCookie || !this.auth.validateGoogleOAuthState(state, stateCookie)) {
      this.logger.warn('Google OAuth callback rejected because state validation failed');
      return response.redirect(this.auth.getGoogleLoginErrorRedirect(target));
    }

    try {
      const loginCode = await this.auth.completeGoogleOAuth(code);
      response.redirect(this.auth.getGoogleLoginRedirect(loginCode, target));
    } catch (error) {
      this.logger.error('Google OAuth callback failed', error instanceof Error ? error.message : 'Unknown error');
      response.redirect(this.auth.getGoogleLoginErrorRedirect(target));
    }
  }

  @Post('oauth/google/exchange')
  async exchangeGoogleLoginCode(@Body() dto: GoogleExchangeDto) {
    return { data: await this.auth.exchangeGoogleLoginCode(dto.code) };
  }
}
