import { Body, Controller, Get, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { LeadStatusesService } from './lead-statuses.service';

class StatusDto {
  @IsOptional() @IsInt() id?: number | null;
  @IsString() @MaxLength(60) label: string;
  @IsString() @MaxLength(20) kind: string;
  @IsOptional() @IsString() @MaxLength(9) color?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}
class StatusesDto {
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => StatusDto)
  statuses: StatusDto[];
}

/** إعدادات حالات العملاء: the company's own lead statuses. */
@Controller('lead-statuses')
@TenantApi()
export class LeadStatusesController {
  constructor(private readonly service: LeadStatusesService) {}

  @Get() @RequirePermission('dashboard.view')
  list(@Tenant() u: TenantPrincipal) { return this.service.list(u); }

  @Put() @RequirePermission('settings.manage')
  save(@Body() dto: StatusesDto, @Tenant() u: TenantPrincipal) { return this.service.save(u, dto.statuses); }
}
