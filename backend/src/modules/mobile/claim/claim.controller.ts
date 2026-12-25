import { Body, Controller, Get, HttpCode, Post, UseFilters } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsOptional } from 'class-validator';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { TenantPrincipal, tenantScope } from '../../../common/tenant/tenant-scope';
import { ClaimService } from './claim.service';
import { CachedRead } from '../../../common/cache/cached-read';

/** `count` is judged by the service (one of the offered batch sizes, with the legacy message), so any value gets that message rather than a generic 400. */
export class ClaimDto {
  @IsOptional() count?: unknown;
}

/** The rep's claim surface on the legacy paths and shapes. Thirty a minute is far above honest use of a button that hands out fifteen leads. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class ClaimController {
  constructor(private readonly claims: ClaimService) {}

  @Get('my/claim-status')
  @CachedRead(15)
  status(@Tenant() user: TenantPrincipal) {
    return this.claims.status(tenantScope(user) as string, user.id);
  }

  @Post('my/claim')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  claim(@Body() dto: ClaimDto, @Tenant() user: TenantPrincipal) {
    return this.claims.claim(tenantScope(user) as string, user.id, dto.count);
  }

  @Post('my/no-work')
  @HttpCode(201)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  noWork(@Tenant() user: TenantPrincipal) {
    return this.claims.noWork(tenantScope(user) as string, user.id);
  }
}
