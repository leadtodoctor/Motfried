import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { AttendanceDto, BadgeOverrideDto, TargetDto } from './dto/performance.dto';
import { PerformanceAdminService } from './performance-admin.service';

/** Targets, badges and attendance of the reps in the caller's scope. */
@Controller('performance')
@TenantApi()
@RequirePermission('leads.manage')
export class PerformanceController {
  constructor(private readonly admin: PerformanceAdminService) {}

  @Get('targets') targets(@Tenant() u: TenantPrincipal) { return this.admin.targets(u); }
  @Put('targets/:userId') setTarget(@Param('userId', ParseUUIDPipe) id: string, @Body() dto: TargetDto, @Tenant() u: TenantPrincipal) { return this.admin.setTarget(u, id, dto); }
  @Put('targets') setAll(@Body() dto: TargetDto, @Tenant() u: TenantPrincipal) { return this.admin.setTargetForAll(u, dto); }

  @Get('badges') badges(@Query('date') date: string, @Tenant() u: TenantPrincipal) { return this.admin.badges(u, date); }
  @Post('badges/:userId/override') @HttpCode(200)
  override(@Param('userId', ParseUUIDPipe) id: string, @Body() dto: BadgeOverrideDto, @Tenant() u: TenantPrincipal) { return this.admin.overrideBadge(u, id, dto); }
  @Delete('badges/:userId/override')
  clear(@Param('userId', ParseUUIDPipe) id: string, @Query('date') date: string, @Tenant() u: TenantPrincipal) { return this.admin.clearOverride(u, id, date); }

  @Get('attendance') attendance(@Query('date') date: string, @Tenant() u: TenantPrincipal) { return this.admin.attendance(u, date); }
  @Get('attendance/summary') summary(@Query('month') month: string, @Tenant() u: TenantPrincipal) { return this.admin.summary(u, month); }
  @Post('attendance') @HttpCode(200) record(@Body() dto: AttendanceDto, @Tenant() u: TenantPrincipal) { return this.admin.record(u, dto); }
  @Delete('attendance') remove(@Query('userId') userId: string, @Query('date') date: string, @Tenant() u: TenantPrincipal) { return this.admin.removeRecord(u, userId, date); }
}
