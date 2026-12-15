import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { emptyToNull, HHMM_MESSAGE, HHMM_RE } from '../../domain/work-hours';

export class CreateCampaignDto {
  @IsString() @IsNotEmpty() @MaxLength(255)
  name: string;

  /** An existing service of the company… */
  @IsOptional() @IsInt() @Min(1)
  serviceId?: number | null;

  /** …or a new one typed by hand ("another service"): created with the company's services when it does not exist yet. */
  @IsOptional() @IsString() @MaxLength(255)
  newServiceName?: string;

  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE })
  workStart?: string | null;

  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE })
  workEnd?: string | null;
}

export class UpdateCampaignDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(255)
  name?: string;

  @IsOptional() @IsInt() @Min(1)
  serviceId?: number | null;

  @IsOptional() @IsString() @MaxLength(255)
  newServiceName?: string;

  /** This campaign's own working hours 'HH:mm' for bookings; null or '' = use the doctor's. */
  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE })
  workStart?: string | null;

  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE })
  workEnd?: string | null;
}

export class CampaignDoctorsDto {
  @IsOptional() @IsBoolean()
  allDoctors?: boolean;

  @IsArray() @ArrayMaxSize(500) @IsInt({ each: true })
  doctorIds: number[];
}

export class CampaignMessageDto {
  @IsString() @IsNotEmpty() @MaxLength(60)
  title: string;

  @IsString() @IsNotEmpty() @MaxLength(4000)
  body: string;
}

export class CampaignMessagesDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CampaignMessageDto)
  messages: CampaignMessageDto[];

  /** Set: the list is that doctor's own messages for the campaign (an empty list = he uses the general ones). */
  @IsOptional() @IsInt() @Min(1)
  doctorId?: number;
}

export class CampaignFormDto {
  @IsOptional() @IsBoolean()
  enabled?: boolean;
}

/** An admin's own English part for the registration link, /<company>/<this>. */
export class CampaignFormPathDto {
  @IsString() @MaxLength(80)
  slug: string;
}

export class CampaignActiveDto {
  @IsBoolean()
  active: boolean;
}

export class CopyMessagesDto {
  @IsOptional() @IsInt() @Min(1)
  fromDoctorId?: number;

  @IsOptional() @IsInt() @Min(1)
  fromCampaignId?: number;
}

export class CampaignSettersDto {
  @IsArray() @ArrayMaxSize(500) @IsString({ each: true })
  userIds: string[];
}

export class CampaignPortalDto {
  @IsOptional() @IsString() @MinLength(6, { message: 'كلمة المرور يجب ألا تقل عن 6 أحرف' }) @MaxLength(64, { message: 'كلمة المرور يجب ألا تتجاوز 64 حرفًا' })
  password?: string;

  @IsOptional() @IsBoolean()
  enabled?: boolean;
}

export class PortalStatsQuery {
  @IsOptional() @IsString() @MaxLength(10)
  from?: string;

  @IsOptional() @IsString() @MaxLength(10)
  to?: string;
}


/** الحملات page's tabs: all, active, inactive, without a sheet, without a registration link. */
export const CAMPAIGN_TABS = ['all', 'active', 'inactive', 'noSheet', 'noForm'] as const;
export type CampaignTab = (typeof CAMPAIGN_TABS)[number];

/** الحملات page: searched by name, filtered by doctor and tab, paged by `page` and `limit` (50 by default). */
export class CampaignBrowseQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) doctor_id?: number;
  @IsOptional() @IsIn([...CAMPAIGN_TABS]) tab?: CampaignTab;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}
