import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { CampaignNameDto, CreateDoctorDto, DeleteDoctorDto, UpdateDoctorDto } from './dto/clinics.dto';
import { DoctorDeleteService } from './doctor-delete.service';
import { DoctorsService } from './doctors.service';
import { CachedRead } from '../../common/cache/cached-read';

/** Doctors (clinics) and their campaigns. Company members only; reads need the dashboard, writes their own permission. */
@Controller()
@TenantApi()
export class ClinicsController {
  constructor(
    private readonly doctors: DoctorsService,
    private readonly doctorDelete: DoctorDeleteService,
  ) {}

  // ---- doctors ---------------------------------------------------------------------------------------------------

  @Get('doctors')
  @CachedRead(60)
  @RequirePermission('dashboard.view')
  listDoctors(@Query('active') active: string | undefined, @Tenant() user: TenantPrincipal) {
    return this.doctors.list(user, { active: active === 'true' ? true : active === 'false' ? false : undefined });
  }

  /** The first day each doctor, campaign and person has anything: date fields filtered by them start there. */
  @Get('date-floors')
  @CachedRead(60)
  @RequirePermission('dashboard.view')
  dateFloors(@Tenant() user: TenantPrincipal) {
    return this.doctors.dateFloors(user);
  }

  @Get('doctors/suggest-slug')
  @RequirePermission('doctors.manage')
  suggestSlug(@Query('name') name: string) {
    return this.doctors.suggest(name);
  }

  @Get('doctors/:id')
  @RequirePermission('dashboard.view')
  getDoctor(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.doctors.get(user, id);
  }

  @Post('doctors')
  @RequirePermission('doctors.manage')
  createDoctor(@Body() dto: CreateDoctorDto, @Tenant() user: TenantPrincipal) {
    return this.doctors.create(user, dto);
  }

  @Patch('doctors/:id')
  @RequirePermission('doctors.manage')
  updateDoctor(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateDoctorDto, @Tenant() user: TenantPrincipal) {
    return this.doctors.update(user, id, dto);
  }

  /** What deleting this doctor for good would delete (campaigns only theirs) and keep (campaigns with other doctors). CRM Admin only. */
  @Get('doctors/:id/delete-preview')
  @RequirePermission('doctors.manage')
  deletePreview(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.doctorDelete.preview(user, id);
  }

  /** Deletes the doctor for good; their leads are archived. The body repeats the doctor's name as confirmation. CRM Admin only. */
  @Delete('doctors/:id')
  @RequirePermission('doctors.manage')
  deleteDoctor(@Param('id', ParseIntPipe) id: number, @Body() body: DeleteDoctorDto, @Tenant() user: TenantPrincipal) {
    return this.doctorDelete.remove(user, id, body?.confirmName);
  }

  // ---- campaigns -------------------------------------------------------------------------------------------------

  @Get('doctors/:id/campaigns')
  @RequirePermission('dashboard.view')
  listCampaigns(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.doctors.listCampaigns(user, id);
  }

  @Post('doctors/:id/campaigns')
  @RequirePermission('doctors.manage')
  createCampaign(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignNameDto, @Tenant() user: TenantPrincipal) {
    return this.doctors.createCampaign(user, id, dto);
  }

  /** What deleting this campaign for good would do (leads archived, sheets stopped). CRM Admin only. */
  @Get('campaigns/:id/delete-preview')
  @RequirePermission('doctors.manage')
  campaignDeletePreview(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.doctorDelete.campaignPreview(user, id);
  }

  /** Deletes the campaign for good even with leads, sheets or doctors on it; the body repeats its name. CRM Admin only. */
  @Delete('campaigns/:id/force')
  @RequirePermission('doctors.manage')
  forceDeleteCampaign(@Param('id', ParseIntPipe) id: number, @Body() body: DeleteDoctorDto, @Tenant() user: TenantPrincipal) {
    return this.doctorDelete.removeCampaign(user, id, body?.confirmName);
  }

  @Patch('campaigns/:id')
  @RequirePermission('doctors.manage')
  renameCampaign(@Param('id', ParseIntPipe) id: number, @Body() dto: CampaignNameDto, @Tenant() user: TenantPrincipal) {
    return this.doctors.renameCampaign(user, id, dto);
  }
}
