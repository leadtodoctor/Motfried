import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The board's four lists. ("تم الكشف" comes with the finance pages: it reads the accounts' cases.) */
export const FOLLOWUP_KINDS = ['scheduled', 'bookings', 'untouched', 'second_day'] as const;
export type FollowupKind = (typeof FOLLOWUP_KINDS)[number];

export class FollowupQuery {
  @IsIn([...FOLLOWUP_KINDS], { message: `نوع المتابعة لازم يكون واحد من: ${FOLLOWUP_KINDS.join('، ')}` }) kind: FollowupKind;
  /** Cairo days, inclusive; only the two dated kinds (scheduled, bookings) read them. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  /** The rep whose phone rings for the row. */
  @IsOptional() @IsString() @MaxLength(40) owner?: string;
}

export class TransferDto {
  @IsIn([...FOLLOWUP_KINDS], { message: `نوع المتابعة لازم يكون واحد من: ${FOLLOWUP_KINDS.join('، ')}` }) kind: FollowupKind;

  /** The ids of the kind: reminder ids, booking ids, or lead ids. */
  @IsArray() @ArrayMinSize(1, { message: 'لا توجد متابعات محددة' }) @ArrayMaxSize(200, { message: 'أقصى عدد 200 في المرة الواحدة' }) @IsInt({ each: true }) @Min(1, { each: true })
  ids: number[];

  @IsString() @IsNotEmpty() @MaxLength(40) user_id: string;
}

/** Why a call was set: the rep's own promise (no reason), or one of the next-day calls the system set itself. */
export const OVERDUE_REASONS = ['promise', 'no_show', 'unconfirmed'] as const;
export type OverdueReason = (typeof OVERDUE_REASONS)[number];

/** المتابعات المتأخرة: the promised calls whose time has passed, filtered, searched and paged by `page` and `limit`. */
export class OverdueFollowupQuery {
  /** Name, second name, case name, rep or reason words; four digits or more search the phones alone. */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsString() @MaxLength(40) owner?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) doctor_id?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) campaign_id?: number;
  @IsOptional() @IsIn([...OVERDUE_REASONS], { message: `السبب لازم يكون واحد من: ${OVERDUE_REASONS.join('، ')}` }) reason?: OverdueReason;
  /** Cairo days, inclusive, on the call's own time. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}
