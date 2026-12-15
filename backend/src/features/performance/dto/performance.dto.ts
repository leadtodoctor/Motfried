import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { ATTENDANCE_KINDS, BADGE_OVERRIDE_STATUSES } from '../../../domain/performance/performance.entities';

/** `callsTarget` / `minutesTarget`: a whole number, or empty to clear (parsed by the service so the message is Arabic). */
export class TargetDto {
  @IsOptional() callsTarget?: number | string | null;
  @IsOptional() minutesTarget?: number | string | null;
}

export class AttendanceDto {
  @IsUUID() userId: string;
  @IsOptional() @IsString() date?: string;
  @IsIn(ATTENDANCE_KINDS as unknown as string[], { message: 'نوع التسجيل غير صحيح' }) kind: string;
  @IsOptional() @IsString() fromTime?: string;
  @IsOptional() @IsString() toTime?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsBoolean() approved?: boolean;
}

export class BadgeOverrideDto {
  @IsOptional() @IsString() date?: string;
  @IsString() @MaxLength(500) reason: string;
  @IsOptional() @IsIn(BADGE_OVERRIDE_STATUSES as unknown as string[]) status?: string;
}

export class DailyStatsDto {
  @IsOptional() date?: string;
  @IsOptional() answeredCount?: number;
  @IsOptional() noAnswerCount?: number;
  @IsOptional() talkSeconds?: number;
  @IsOptional() activeWorkSeconds?: number;
  @IsOptional() workStartAt?: string;
  @IsOptional() workEndAt?: string;
  @IsOptional() incomingCount?: number;
  @IsOptional() outgoingCount?: number;
  @IsOptional() missedCount?: number;
  @IsOptional() incomingTalkSeconds?: number;
  @IsOptional() ringSecondsTotal?: number;
  @IsOptional() ringSampleCount?: number;
  @IsOptional() lineSeconds?: number;
  @IsOptional() ringAllSeconds?: number;
  @IsOptional() outgoingLineSeconds?: number;
  @IsOptional() incomingLineSeconds?: number;
  /** true: the figures count only calls with the company's leads (app 1.0.106 on). */
  @IsOptional() leadsOnly?: boolean;
}
export const MONTH_RE = /^\d{4}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export { Matches };
