import { OmitType } from '@nestjs/mapped-types';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { LEAD_SOURCES, LEAD_STATUSES } from '../../../domain/core/lead.entity';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The leads table's filters (the original's leadListFilters), all optional. */
export class LeadListQuery {
  /** Comma-separated statuses. */
  @IsOptional() @IsString() @MaxLength(200) status?: string;
  @IsOptional() @IsIn([...LEAD_SOURCES]) source?: string;
  /** A user id, or "none" for the pool. */
  @IsOptional() @IsString() @MaxLength(40) owner?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) doctor_id?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) campaign_id?: number;
  /** Cairo days, inclusive. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

/** The worksheet's filters: the leads list's own, paged by `page` and `limit` (up to 10,000 rows a page). */
export class WorksheetQuery extends OmitType(LeadListQuery, ['limit', 'offset'] as const) {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) limit?: number;
}

/** The appointment that goes with the status «حجز» chosen by hand (the dashboard's add and status change). */
export class LeadBookingDto {
  /** Cairo wall time, 'YYYY-MM-DDTHH:MM' (or with a space); today or later. */
  @Matches(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/) scheduled_for: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) service_id?: number | null;
  /** The doctor (unit) booked with, for a campaign that covers several; ignored when the campaign has its own. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) doctor_id?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(200) case_name?: string | null;
}

/** A lead entered by hand (someone who called in, or a correction). */
export class CreateLeadDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) name: string;
  /** Any common way of typing it; stored as typed, matched by its canonical key. */
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50) phone: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(50) whatsapp_phone?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(255) alt_name?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(50) alt_phone?: string | null;
  @IsInt() @Min(1) campaign_id: number;
  /** The rep who calls them now; omitted or null leaves the lead in its unit's pool. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) owner_user_id?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) service_id?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) notes?: string | null;
  /** The status it starts in (default «new»); «booked» needs `booking`. */
  @IsOptional() @IsIn([...LEAD_STATUSES]) status?: string;
  /** The company's own status (lead_statuses.id); its kind is the status. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) status_id?: number | null;
  @IsOptional() @ValidateNested() @Type(() => LeadBookingDto) booking?: LeadBookingDto;
  /** The day and hour to call back (Cairo wall time 'YYYY-MM-DDTHH:MM'), with a status still being worked; required with «متابعة لاحقة». */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/) remind_at?: string | null;
}

/** «كشف قديم»: a visit that already happened, recorded on its own day as examined. */
export class PastVisitDto {
  /** Cairo wall time, 'YYYY-MM-DDTHH:MM' (or with a space); must be in the past. */
  @Matches(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/) visited_at: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) service_id?: number | null;
  /** The doctor (unit) seen, for a campaign that covers several; ignored when the campaign has its own. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) doctor_id?: number | null;
  /** The employee credited with the visit; defaults to the lead's holder, else the person typing it in. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) credit_user_id?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(200) case_name?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(2000) notes?: string | null;
}

export class UpdateLeadDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) name?: string;
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50) phone?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(50) whatsapp_phone?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(255) alt_name?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Transform(trim) @IsString() @MaxLength(50) alt_phone?: string | null;
  @IsOptional() @IsInt() @Min(1) campaign_id?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) owner_user_id?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) service_id?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) notes?: string | null;
  /** A correction by a manager; the rep's own outcomes go through the call-result flow. */
  @IsOptional() @IsIn([...LEAD_STATUSES]) status?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) status_id?: number | null;
  /** Required when the status becomes «booked». */
  @IsOptional() @ValidateNested() @Type(() => LeadBookingDto) booking?: LeadBookingDto;
  /** The day and hour to call back (Cairo wall time 'YYYY-MM-DDTHH:MM'), with a status still being worked; required with «متابعة لاحقة». */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/) remind_at?: string | null;
}

/** A selection of leads for one bulk action. `dry_run` answers what would happen without changing anything. */
export class BulkLeadsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsInt({ each: true }) @Min(1, { each: true })
  ids: number[];

  @IsOptional() @IsBoolean() dry_run?: boolean;
}

export class BulkAssignDto extends BulkLeadsDto {
  @IsString() @IsNotEmpty() @MaxLength(40) user_id: string;
}
