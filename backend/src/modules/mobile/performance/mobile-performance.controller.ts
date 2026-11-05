import { Body, Controller, Get, HttpCode, Query, UseFilters } from '@nestjs/common';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { cairoDay } from '../../../common/clock/cairo-clock';
import { TenantPrincipal, tenantScope } from '../../../common/tenant/tenant-scope';
import { DailyStatsDto } from '../../../features/performance/dto/performance.dto';
import { DailyBadge, ISO_DATE_RE, PerformanceService } from '../../../features/performance/performance.service';
import { Post } from '@nestjs/common';

/** What `GET /my/target` returns for the app's home screen: the day's target and where the rep stands against it. */
export interface MobileTarget {
  date: string;
  callsTarget: number | null;
  minutesTarget: number | null;
  /** status (good / bad / exempt / pending), reason, source, callsTarget, minutesTarget, calls, minutes */
  badge: DailyBadge;
}

/** The phone's daily report, the day's target with its badge, and how many bookings the rep took, on the legacy paths and shapes. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobilePerformanceController {
  constructor(private readonly perf: PerformanceService) {}

  @Post('daily-stats')
  @HttpCode(200)
  dailyStats(@Body() dto: DailyStatsDto, @Tenant() user: TenantPrincipal) {
    return this.perf.saveDailyStats(tenantScope(user) as string, user.id, dto as Record<string, any>);
  }

  @Get('my/bookings-made')
  async bookingsMade(@Query('date') date: string, @Tenant() user: TenantPrincipal) {
    const day = ISO_DATE_RE.test(String(date || '')) ? date : cairoDay();
    return { date: day, count: await this.perf.bookingsMade(tenantScope(user) as string, user.id, day) };
  }

  @Get('my/target')
  async target(@Tenant() user: TenantPrincipal): Promise<MobileTarget> {
    const date = cairoDay();
    const badge = await this.perf.badge(tenantScope(user) as string, user.id, date);
    return { date, callsTarget: badge.callsTarget, minutesTarget: badge.minutesTarget, badge };
  }
}
