import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { PlanFollowupAdminService } from './plan-followup-admin.service';
import { PlanLeadsService } from './plan-leads.service';

/** The dashboard side of the post-visit chase. Team leads work their own team; admins and owners see every team. */
@Controller()
@TenantApi()
@RequirePermission('leads.manage')
export class PlanFollowupController {
  constructor(private readonly admin: PlanFollowupAdminService, private readonly leads: PlanLeadsService) {}

  @Get('plan-followups')
  list(@Query() q: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.admin.list(u, q); }

  @Post('plan-followups/transfer') @HttpCode(200)
  transfer(@Body() b: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.admin.transfer(u, b); }

  @Post('plan-followups/close') @HttpCode(200)
  close(@Body() b: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.admin.close(u, b); }

  @Post('plan-followups/:id/reopen') @HttpCode(200)
  reopen(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.admin.reopen(u, id); }

  @Patch('plan-followups/:id')
  edit(@Param('id', ParseIntPipe) id: number, @Body() b: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.admin.edit(u, id, b); }

  @Post('plan-followups/:id/note') @HttpCode(200)
  note(@Param('id', ParseIntPipe) id: number, @Body() b: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.admin.note(u, id, b?.note); }

  @Get('plan-cases')
  search(@Query('q') q: string, @Tenant() u: TenantPrincipal) { return this.admin.search(u, q); }

  @Post('plan-cases/:id/started') @HttpCode(200)
  started(@Param('id', ParseIntPipe) id: number, @Body() b: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.admin.setStarted(u, id, b?.started); }

  /** «بدأ الخطة العلاجية» on any lead: a clinic's CRM Admin only (the service says who; others get allowed: false). */
  @Get('plan-leads')
  searchLeads(@Query('q') q: string, @Tenant() u: TenantPrincipal) { return this.leads.search(u, q); }

  @Get('plan-leads/:leadId')
  lead(@Param('leadId', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.leads.one(u, id); }

  @Post('plan-leads/:leadId/started') @HttpCode(200)
  leadStarted(@Param('leadId', ParseIntPipe) id: number, @Body() b: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.leads.setStarted(u, id, b?.started); }
}
