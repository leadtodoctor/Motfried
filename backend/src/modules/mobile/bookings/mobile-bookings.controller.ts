import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, UseFilters } from '@nestjs/common';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { TenantPrincipal, tenantScope } from '../../../common/tenant/tenant-scope';
import { AttendanceDto, BookingDto, CaseNameDto, PastVisitDto, ReminderCallDto } from './dto/mobile-booking.dto';
import { MobileBookingsService } from './mobile-bookings.service';

/** Bookings and the reminder work around them, for the Android app, on the legacy paths and shapes. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobileBookingsController {
  constructor(private readonly service: MobileBookingsService) {}

  @Post('bookings')
  create(@Body() dto: BookingDto, @Tenant() user: TenantPrincipal) {
    return this.service.create(tenantScope(user) as string, user.id, dto);
  }

  /** «كشف قديم»: records a visit that already happened, dated to its day, as examined. */
  @Post('bookings/past-visit')
  pastVisit(@Body() dto: PastVisitDto, @Tenant() user: TenantPrincipal) {
    return this.service.pastVisit(tenantScope(user) as string, user.id, dto);
  }

  /** The doctors a lead can be booked with (a several-doctor campaign asks for one in the booking form). */
  @Get('leads/:id/booking-doctors')
  bookingDoctors(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.doctorsForLead(tenantScope(user) as string, user.id, id);
  }

  @Get('bookings/today')
  today(@Tenant() user: TenantPrincipal) {
    return this.service.today(tenantScope(user) as string, user.id);
  }

  @Get('my/worklist')
  worklist(@Tenant() user: TenantPrincipal) {
    return this.service.worklist(tenantScope(user) as string, user.id);
  }

  @Post('bookings/:id/reminder-message')
  @HttpCode(200)
  reminderMessage(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.reminderMessage(tenantScope(user) as string, user.id, id);
  }

  @Post('bookings/:id/reminder-call')
  @HttpCode(200)
  reminderCall(@Param('id', ParseIntPipe) id: number, @Body() dto: ReminderCallDto, @Tenant() user: TenantPrincipal) {
    return this.service.reminderCall(tenantScope(user) as string, user.id, id, dto);
  }

  @Post('bookings/:id/attendance')
  @HttpCode(200)
  attendance(@Param('id', ParseIntPipe) id: number, @Body() dto: AttendanceDto, @Tenant() user: TenantPrincipal) {
    return this.service.attendance(tenantScope(user) as string, user.id, id, dto);
  }

  @Patch('bookings/:id/case-name')
  caseName(@Param('id', ParseIntPipe) id: number, @Body() dto: CaseNameDto, @Tenant() user: TenantPrincipal) {
    return this.service.caseName(tenantScope(user) as string, user.id, id, dto);
  }
}
