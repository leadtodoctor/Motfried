import { Body, Controller, Get, HttpCode, Post, UseFilters, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MobileAuthService } from './mobile-auth.service';
import { MobileChangePasswordDto, MobileLoginDto } from './dto/mobile-auth.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser, Tenant } from '../../common/decorators/current-user.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { EntitlementService } from '../subscriptions/entitlement.service';
import { AllowPasswordChange } from '../../common/decorators/allow-password-change.decorator';
import { AllowFields } from '../../common/decorators/allow-fields.decorator';
import { MobileExceptionFilter } from '../../common/filters/mobile-exception.filter';

/**
 * Legacy-compatible paths for the Android app: /api/mobile/login, /logout, /me/password.
 * Deliberately not under @TenantApi(): sign-in, sign-out and password change must work in
 * every subscription state (see the exemption list in guard-coverage.e2e-spec.ts).
 */
@Controller('mobile')
@UseFilters(MobileExceptionFilter)
export class MobileAuthController {
  constructor(private readonly service: MobileAuthService, private readonly entitlements: EntitlementService) {}

  @Post('login')
  @HttpCode(200)
  @AllowFields('token') // the app's contract: the session token is part of the login response
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  login(@Body() dto: MobileLoginDto) {
    return this.service.login(dto.phone, dto.password);
  }

  /** Sign-in, step 2: the six-digit code from the email (when the first step answered otp_required). */
  @Post('login/verify')
  @HttpCode(200)
  @AllowFields('token')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  loginVerify(@Body() body: { otp_token?: string; code?: string }) {
    return this.service.verifyLogin(String(body?.otp_token ?? ''), body?.code);
  }

  /** "أرسل الرمز مرة أخرى". */
  @Post('login/resend')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  loginResend(@Body() body: { otp_token?: string }) {
    return this.service.resendLogin(String(body?.otp_token ?? ''));
  }

  @Post('logout')
  @HttpCode(200)
  @AllowPasswordChange()
  @UseGuards(JwtAuthGuard)
  logout(@CurrentUser('id') userId: string) {
    return this.service.logout(userId);
  }

  @Post('me/password')
  @HttpCode(200)
  @AllowFields('token') // a fresh session token replaces the revoked ones
  @AllowPasswordChange()
  @UseGuards(JwtAuthGuard)
  changePassword(@CurrentUser('id') userId: string, @Body() dto: MobileChangePasswordDto) {
    return this.service.changePassword(userId, dto.currentPassword, dto.newPassword);
  }

  /** Called by the app on resume and periodically so the UI always reflects the company's entitlement. */
  @Get('my/entitlement')
  @UseGuards(JwtAuthGuard)
  entitlement(@Tenant() user: TenantPrincipal) {
    return this.entitlements.resolve(user.company_id, user.role);
  }

  /** The company's words and status names (GET /api/mobile/my/terms), refreshed by the app on resume. */
  @Get('my/terms')
  @UseGuards(JwtAuthGuard)
  terms(@Tenant() user: TenantPrincipal) {
    return this.service.terms(user.company_id);
  }
}
