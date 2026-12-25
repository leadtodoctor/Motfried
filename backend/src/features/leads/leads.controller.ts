import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { BulkAssignDto, BulkLeadsDto, CreateLeadDto, LeadListQuery, PastVisitDto, UpdateLeadDto } from './dto/leads.dto';
import { LeadsBulkService } from './leads-bulk.service';
import { LeadsService } from './leads.service';
import { CachedRead } from '../../common/cache/cached-read';

/** The dashboard's leads (the original's /admin/leads). Reads need the dashboard; changes need leads.manage. */
@Controller('leads')
@TenantApi()
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly bulk: LeadsBulkService,
  ) {}

  @Get()
  @CachedRead(30)
  @RequirePermission('dashboard.view')
  list(@Query() q: LeadListQuery, @Tenant() user: TenantPrincipal) {
    return this.leads.list(user, q);
  }

  @Get('counts')
  @CachedRead(30)
  @RequirePermission('dashboard.view')
  counts(@Query() q: LeadListQuery, @Tenant() user: TenantPrincipal) {
    return this.leads.counts(user, q);
  }

  /** The filtered list as .xlsx (declared before :id so "export" is not read as an id). */
  @Get('export')
  @RequirePermission('dashboard.view')
  async export(@Query() q: LeadListQuery, @Tenant() user: TenantPrincipal, @Res({ passthrough: true }) res: Response) {
    const file = await this.bulk.export(user, q);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    });
    return new StreamableFile(file);
  }

  @Post('bulk-close')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  bulkClose(@Body() dto: BulkLeadsDto, @Tenant() user: TenantPrincipal) {
    return this.bulk.close(user, dto.ids, dto.dry_run);
  }

  @Post('bulk-delete')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  bulkDelete(@Body() dto: BulkLeadsDto, @Tenant() user: TenantPrincipal) {
    return this.bulk.remove(user, dto.ids, dto.dry_run);
  }

  @Post('bulk-assign')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  bulkAssign(@Body() dto: BulkAssignDto, @Tenant() user: TenantPrincipal) {
    return this.bulk.assign(user, dto.ids, dto.user_id, dto.dry_run);
  }

  @Get(':id')
  @RequirePermission('dashboard.view')
  get(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.leads.get(user, id);
  }

  @Get(':id/activity')
  @RequirePermission('dashboard.view')
  activity(@Param('id', ParseIntPipe) id: number, @Query('full') full: string | undefined, @Tenant() user: TenantPrincipal) {
    return this.leads.activity(user, id, full === '1');
  }

  @Post()
  @RequirePermission('leads.manage')
  create(@Body() dto: CreateLeadDto, @Tenant() user: TenantPrincipal) {
    return this.leads.create(user, dto);
  }

  /** «كشف قديم»: records a visit that already happened on this lead, dated to its day, as examined. */
  @Post(':id/past-visit')
  @RequirePermission('leads.manage')
  pastVisit(@Param('id', ParseIntPipe) id: number, @Body() dto: PastVisitDto, @Tenant() user: TenantPrincipal) {
    return this.leads.pastVisit(user, id, dto);
  }

  @Patch(':id')
  @RequirePermission('leads.manage')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateLeadDto, @Tenant() user: TenantPrincipal) {
    return this.leads.update(user, id, dto);
  }

  /** «حذف»: the lead moves to the archived ones (never removed from the database). */
  @Delete(':id')
  @RequirePermission('leads.manage')
  remove(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.leads.remove(user, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  restore(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.leads.restore(user, id);
  }
}
