import {
  Controller,
  Post,
  Body,
  Res,
  Req,
  UseGuards,
  Get,
  Param,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Response, Request } from 'express';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { RegisterCompanyDto } from './dto/register-company.dto';
import { RegistrationService } from './registration.service';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto, ResetPasswordDto } from './dto/password-reset.dto';
import { PasswordResetService } from './password-reset.service';
import { EmailCodesService } from './email-codes.service';
import { UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser, Tenant } from '../../common/decorators/current-user.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { Throttle } from '@nestjs/throttler';
import { AllowPasswordChange } from '../../common/decorators/allow-password-change.decorator';
import { EntitlementService } from '../subscriptions/entitlement.service';
import { CompanyProfileService } from '../companies/company-profile.service';

@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private entitlements: EntitlementService,
    private profiles: CompanyProfileService,
    private registration: RegistrationService,
    private passwordReset: PasswordResetService,
    private codes: EmailCodesService,
  ) {}

  /** Forgot password, step 1: always the same answer, so it cannot be used to find out which emails are registered. */
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.passwordReset.request(dto.email);
    return { message: 'If this email is registered, a reset link has been sent to it' };
  }

  /** Step 2: the new-password page asks this first; 400 invalid, 410 expired or already used (body.code says which). */
  @Get('reset-password/:token')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  checkResetToken(@Param('token') token: string) {
    return this.passwordReset.check(token);
  }

  /** Step 3: the same checks run again, then the password is set and the link is spent. */
  @Post('reset-password/:token')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  resetPassword(@Param('token') token: string, @Body() dto: ResetPasswordDto) {
    return this.passwordReset.reset(token, dto.newPassword);
  }

  @Post('register')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.register(dto);
    void this.codes.sendVerification(result.user.id);
    this.setAuthCookie(res, result.access_token);
    return result;
  }

  /** What the sign-up page tells a visitor before they start (public: no company data). */
  @Get('register-company')
  signupInfo() {
    return { trial_days: this.registration.trialDays() };
  }

  /** A business signs itself up: company, owner, first team and trial in one step; the owner is signed in. */
  @Post('register-company')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  async registerCompany(@Body() dto: RegisterCompanyDto, @Res({ passthrough: true }) res: Response) {
    const owner = await this.registration.register(dto);
    // the confirmation link goes out in the background; signing up does not wait for the mail server
    void this.codes.sendVerification(owner.id);
    const result = await this.authService.generateTokens(owner);
    this.setAuthCookie(res, result.access_token);
    return result;
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto);
    // the password was right; on the dashboard a code sent to the email finishes the sign-in (no session until then)
    if (await this.codes.loginOtpOnFor(result.user.id)) return this.codes.startLogin(result.user.id);
    this.setAuthCookie(res, result.access_token);
    return result;
  }

  /** Sign-in, step 2: the emailed code. Right → the session cookie, as a plain sign-in would have set it. */
  @Post('login/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  async loginVerify(@Body() body: { otp_token?: string; code?: string }, @Res({ passthrough: true }) res: Response) {
    const userId = await this.codes.verifyLogin(String(body?.otp_token ?? ''), body?.code);
    const user = await this.authService.validateUser(userId);
    if (!user || user.status !== 'active') throw new UnauthorizedException('Account is not active');
    const result = await this.authService.generateTokens(user);
    this.setAuthCookie(res, result.access_token);
    return { ...result, must_change_password: !!user.must_change_password };
  }

  /** "ابعت الكود تاني". */
  @Post('login/resend')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  loginResend(@Body() body: { otp_token?: string }) {
    return this.codes.resendLogin(String(body?.otp_token ?? ''));
  }

  /** The link in the sign-up email lands on the web page that posts its token here. */
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  verifyEmail(@Body() body: { token?: string }) {
    return this.codes.verifyEmail(String(body?.token ?? ''));
  }

  /** Sends the confirmation link again (the dashboard's banner). */
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @AllowPasswordChange()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  async resendVerification(@Tenant() user: TenantPrincipal) {
    return { sent: await this.codes.sendVerification(user.id) };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @AllowPasswordChange()
  @UseGuards(JwtAuthGuard)
  async logout(@CurrentUser('id') userId: string, @Res({ passthrough: true }) res: Response) {
    await this.authService.logout(userId);
    res.clearCookie('access_token');
    return { message: 'Logged out successfully' };
  }

  @Get('me')
  @AllowPasswordChange()
  @UseGuards(JwtAuthGuard)
  async me(@Tenant() user: TenantPrincipal) {
    // Additive field: lets web/mobile refresh the subscription state together with the profile.
    const entitlement = user.company_id ? await this.entitlements.resolve(user.company_id, user.role) : null;
    // Also additive: the company's name, logo, industry words and optional features, so every screen can speak
    // the company's language without a second request.
    const company = user.company_id ? await this.profiles.profile(user.company_id) : null;
    const email_verified = await this.codes.isVerified(user.id);
    // In company view nothing may be changed: tell the dashboard so it hides every write control.
    if (user.view_as && entitlement) {
      return { ...user, entitlement: { ...entitlement, allowed: { ...entitlement.allowed, write: false, work: false }, read_only: true }, company, email_verified: true };
    }
    return { ...user, entitlement, company, email_verified };
  }

  @Post('change-password')
  @AllowPasswordChange()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser('id') userId: string,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.changePassword(userId, dto.currentPassword, dto.newPassword);
    this.setAuthCookie(res, result.access_token); // the old session was revoked; keep this one signed in
    return result;
  }

  private setAuthCookie(res: Response, token: string) {
    res.cookie('access_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });
  }
}
