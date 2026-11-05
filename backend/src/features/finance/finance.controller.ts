import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { FLAG_LABELS } from './finance.logic';
import { FinanceService } from './finance.service';

type Body_ = Record<string, any>;

/** The accounts (employees' salaries, case bonuses, cases). Admins and owners only. */
@Controller('finance')
@TenantApi()
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('payroll') @RequirePermission('finance.view')
  payroll(@Query('month') month: string, @Tenant() u: TenantPrincipal) { return this.finance.payroll(u, month); }
  @Put('payroll') @RequirePermission('finance.manage')
  setPayroll(@Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.finance.setPayroll(u, body); }

  @Get('settings') @RequirePermission('finance.view')
  async settings(@Tenant() u: TenantPrincipal) { return { settings: await this.finance.settings(u.company_id as string), flagLabels: await this.finance.flagLabels(u.company_id as string) }; }
  @Put('settings') @RequirePermission('finance.manage')
  setSettings(@Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.finance.setSettings(u, body); }

  @Get('employees') @RequirePermission('finance.view')
  employees(@Tenant() u: TenantPrincipal) { return this.finance.employees(u); }
  @Post('employees') @RequirePermission('finance.manage')
  createEmployee(@Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.finance.createEmployee(u, body); }
  @Patch('employees/:id') @RequirePermission('finance.manage')
  updateEmployee(@Param('id', ParseIntPipe) id: number, @Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.finance.updateEmployee(u, id, body); }
  @Delete('employees/:id') @RequirePermission('finance.manage')
  deleteEmployee(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.finance.deleteEmployee(u, id); }

  @Get('cases') @RequirePermission('finance.view')
  cases(@Query() q: Body_, @Tenant() u: TenantPrincipal) { return this.finance.cases(u, q); }
  @Get('cases/:id') @RequirePermission('finance.view')
  caseOne(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.finance.caseOne(u, id); }
  @Post('cases') @RequirePermission('finance.manage')
  createCase(@Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.finance.createCase(u, body); }
  @Patch('cases/:id') @RequirePermission('finance.manage')
  updateCase(@Param('id', ParseIntPipe) id: number, @Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.finance.updateCase(u, id, body); }
  @Delete('cases/:id') @RequirePermission('finance.manage')
  deleteCase(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.finance.deleteCase(u, id); }

  @Post('sync') @HttpCode(200) @RequirePermission('finance.manage')
  sync(@Tenant() u: TenantPrincipal) { return this.finance.sync(u); }

  @Get('export') @RequirePermission('finance.view') @Throttle({ default: { ttl: 60000, limit: 10 } })
  async export(@Query('kind') kind: string, @Query('month') month: string, @Tenant() u: TenantPrincipal, @Res({ passthrough: true }) res: Response) {
    const { file, name } = await this.finance.export(u, kind || 'payroll', month);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"` });
    return new StreamableFile(file);
  }
}
