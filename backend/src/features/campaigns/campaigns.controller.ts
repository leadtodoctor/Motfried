import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AllowFields } from '../../common/decorators/allow-fields.decorator';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { CampaignActiveDto, CampaignBrowseQuery, CampaignDoctorsDto, CampaignFormDto, CampaignFormPathDto, CampaignMessagesDto, CampaignPortalDto, CampaignSettersDto, CopyMessagesDto, CreateCampaignDto, UpdateCampaignDto } from './campaigns.dto';
import { CampaignsService } from './campaigns.service';
import { CachedRead } from '../../common/cache/cached-read';

/** The campaign wizard's steps. Reading needs the dashboard; every change needs `doctors.manage`. */
@Controller('campaigns')
@TenantApi()
export class CampaignsController {
  constructor(private readonly service: CampaignsService) {}

  @Get() @CachedRead(60) @RequirePermission('dashboard.view')
  list(@Tenant() u: TenantPrincipal) { return this.service.list(u); }

  /** الحملات page: searched, filtered by doctor and tab, and paged on the server, with every tab's count. */
  @Get('browse') @CachedRead(60) @RequirePermission('dashboard.view')
  browse(@Query() q: CampaignBrowseQuery, @Tenant() u: TenantPrincipal) { return this.service.browse(u, q); }

  @Get('message-sources') @RequirePermission('dashboard.view')
  messageSources(@Tenant() u: TenantPrincipal) { return this.service.messageSources(u); }

  /** The general-leads campaign (no doctor), made on first use: for uploads and sheets that belong to no campaign. */
  @Post('general') @HttpCode(200) @RequirePermission('uploads.manage')
  general(@Tenant() u: TenantPrincipal) { return this.service.general(u); }

  @Post('messages/copy') @HttpCode(200) @RequirePermission('doctors.manage')
  copy(@Body() dto: CopyMessagesDto, @Tenant() u: TenantPrincipal) { return this.service.copySource(u, dto); }

  @Post() @RequirePermission('doctors.manage')
  create(@Body() dto: CreateCampaignDto, @Tenant() u: TenantPrincipal) { return this.service.create(u, dto); }

  @Get(':id') @RequirePermission('dashboard.view')
  detail(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.detail(u, id); }

  /** Moves the campaign's leads and/or sheets to another campaign: { toCampaignId, leads?: false, sheets?: false }. */
  @Post(':id/move') @HttpCode(200) @RequirePermission('doctors.manage')
  move(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @Tenant() u: TenantPrincipal) { return this.service.move(u, id, body); }

  /** Deletes a campaign with no leads and no sheets left. */
  @Delete(':id') @RequirePermission('doctors.manage')
  remove(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.remove(u, id); }

  @Patch(':id/info') @RequirePermission('doctors.manage')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCampaignDto, @Tenant() u: TenantPrincipal) { return this.service.update(u, id, dto); }

  @Put(':id/doctors') @RequirePermission('doctors.manage')
  doctors(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignDoctorsDto, @Tenant() u: TenantPrincipal) { return this.service.setDoctors(u, id, dto); }

  @Put(':id/messages') @RequirePermission('doctors.manage')
  messages(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignMessagesDto, @Tenant() u: TenantPrincipal) { return this.service.setMessages(u, id, dto); }

  @Get(':id/setters') @RequirePermission('dashboard.view')
  setters(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.setters(u, id); }

  @Put(':id/setters') @RequirePermission('doctors.manage')
  setSetters(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignSettersDto, @Tenant() u: TenantPrincipal) { return this.service.setSetters(u, id, dto); }

  @Put(':id/portal') @RequirePermission('doctors.manage')
  portal(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignPortalDto, @Tenant() u: TenantPrincipal) { return this.service.setPortal(u, id, dto); }

  @Get(':id/portal/password') @RequirePermission('doctors.manage') @AllowFields('password')
  portalPassword(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.portalPassword(u, id); }

  @Post(':id/portal/rotate') @HttpCode(200) @RequirePermission('doctors.manage')
  rotate(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.rotatePortal(u, id); }

  @Put(':id/active') @RequirePermission('doctors.manage')
  active(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignActiveDto, @Tenant() u: TenantPrincipal) { return this.service.setActive(u, id, dto); }

  @Put(':id/form') @RequirePermission('doctors.manage')
  form(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignFormDto, @Tenant() u: TenantPrincipal) { return this.service.setForm(u, id, dto); }

  @Put(':id/form/path') @RequirePermission('doctors.manage')
  formPath(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignFormPathDto, @Tenant() u: TenantPrincipal) { return this.service.setFormPath(u, id, dto); }

  @Post(':id/form/rotate') @HttpCode(200) @RequirePermission('doctors.manage')
  rotateForm(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.rotateForm(u, id); }

  @Get(':id/doctor-links') @RequirePermission('doctors.manage') @AllowFields('password')
  doctorLinks(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.doctorLinks(u, id); }

  @Put(':id/doctor-links/:doctorId') @RequirePermission('doctors.manage') @AllowFields('password')
  setDoctorLink(@Param('id', ParseIntPipe) id: number, @Param('doctorId', ParseIntPipe) doctorId: number, @Body() dto: CampaignPortalDto, @Tenant() u: TenantPrincipal) {
    return this.service.setDoctorLink(u, id, doctorId, dto);
  }

  @Post(':id/doctor-links/:doctorId/rotate') @HttpCode(200) @RequirePermission('doctors.manage') @AllowFields('password')
  rotateDoctorLink(@Param('id', ParseIntPipe) id: number, @Param('doctorId', ParseIntPipe) doctorId: number, @Tenant() u: TenantPrincipal) {
    return this.service.rotateDoctorLink(u, id, doctorId);
  }
}

/** The campaign's results page (/campaign/:slug): a password, then counts only. */
@Controller('campaign-results/:slug')
export class CampaignResultsController {
  constructor(private readonly service: CampaignsService) {}

  @Post('login') @HttpCode(200) @AllowFields('token')
  @Throttle({ default: { limit: 10, ttl: 15 * 60 * 1000 } })
  login(@Param('slug') slug: string, @Body() body: Record<string, any>) { return this.service.login(slug, body?.password); }

  @Get('stats')
  stats(@Param('slug') slug: string, @Query() q: Record<string, string>, @Headers('authorization') authorization?: string) {
    return this.service.stats(slug, authorization, { from: q?.from, to: q?.to });
  }
}
