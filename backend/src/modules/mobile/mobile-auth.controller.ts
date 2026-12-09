import { Body, Controller, Get, HttpCode, Post, UseFilters, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MobileAuthService } from './mobile-auth.service';
import { MobileChangePasswordDto, MobileLoginDto, MobileUnbindDeviceDto } from './dto/mobile-auth.dto';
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
    return this.service.login((dto.identifier ?? dto.phone) as string, dto.password);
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

  /** The Setter unties the account from this phone themselves (profile → «إلغاء ربط الجهاز»); ends the session. */
  @Post('me/unbind-device')
  @HttpCode(200)
  @AllowPasswordChange()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  unbindDevice(@CurrentUser('id') userId: string, @Body() dto: MobileUnbindDeviceDto) {
    return this.service.unbindDevice(userId, dto.password);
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
    return this.service.terms(user.company_id, user.id);
  }
}
