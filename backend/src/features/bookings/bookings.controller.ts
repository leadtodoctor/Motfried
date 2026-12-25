import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { AttendanceDto, BookingListQuery, ReminderOwnerDto, UpdateBookingDto } from './dto/bookings.dto';
import { BookingsService } from './bookings.service';
import { CachedRead } from '../../common/cache/cached-read';

/** The dashboard's bookings (the original's /admin/bookings). Reads need the dashboard; changes need leads.manage. */
@Controller('bookings')
@TenantApi()
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  @CachedRead(30)
  @RequirePermission('dashboard.view')
  list(@Query() q: BookingListQuery, @Tenant() user: TenantPrincipal) {
    return this.bookings.list(user, q);
  }

  @Post('attendance')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  attendance(@Body() dto: AttendanceDto, @Tenant() user: TenantPrincipal) {
    return this.bookings.attendance(user, dto);
  }

  @Get(':id/summary')
  @RequirePermission('dashboard.view')
  summary(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.bookings.summary(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  cancel(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.bookings.cancel(user, id);
  }

  @Post(':id/reminder-owner')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  reminderOwner(@Param('id', ParseIntPipe) id: number, @Body() dto: ReminderOwnerDto, @Tenant() user: TenantPrincipal) {
    return this.bookings.reminderOwner(user, id, dto.user_id);
  }

  @Patch(':id')
  @RequirePermission('leads.manage')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateBookingDto, @Tenant() user: TenantPrincipal) {
    return this.bookings.update(user, id, dto);
  }
}
