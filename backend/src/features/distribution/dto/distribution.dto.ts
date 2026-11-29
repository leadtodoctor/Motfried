import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export const WORKLOAD_KINDS = {
  new: ['new'],
  no_answer: ['no_answer'],
  interested: ['interested', 'very_interested'],
  follow_up: ['follow_up'],
  booked: ['booked'],
} as const;
export type WorkloadKind = keyof typeof WORKLOAD_KINDS;
export const MAX_BULK_IDS = 50;

export class RedistributeDto {
  @IsUUID() fromUserId: string;

  @IsArray() @ArrayMinSize(1, { message: 'اختر الموظفين المستلمين' }) @ArrayMaxSize(MAX_BULK_IDS, { message: `أقصى عدد ${MAX_BULK_IDS} في المرة الواحدة` }) @IsUUID('all', { each: true })
  toUserIds: string[];

  @IsOptional() @IsArray() @ArrayMinSize(1) @IsString({ each: true })
  kinds?: string[];

  @IsOptional() @IsInt() @Min(1) @Max(100000)
  count?: number;
}

export class ReturnToPoolDto {
  @IsUUID() fromUserId: string;

  @IsOptional() @IsArray() @ArrayMinSize(1) @IsIn(['new', 'no_answer'], { each: true })
  kinds?: string[];

  @IsOptional() @IsInt() @Min(1) @Max(100000)
  count?: number;
}

export class WeeklyOffDto {
  @IsArray() @ArrayMaxSize(6, { message: 'لا يمكن أن تكون كل أيام الأسبوع إجازة' }) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  days: number[];
}

export class SetLinksDto {
  @IsOptional() @IsInt() @Min(1) primaryDoctorId?: number | null;
  @IsOptional() @IsInt() @Min(1) secondaryDoctorId?: number | null;
  @IsOptional() @IsInt() @Min(1) tertiaryDoctorId?: number | null;
  /** The campaign of each slot: reps link to campaigns. A doctor id alone is accepted only to keep an older whole-doctor link unchanged. */
  @IsOptional() @IsInt() @Min(1) primaryCampaignId?: number | null;
  @IsOptional() @IsInt() @Min(1) secondaryCampaignId?: number | null;
  @IsOptional() @IsInt() @Min(1) tertiaryCampaignId?: number | null;
}

export class ApplyLinksDto {
  @IsOptional() @IsInt() @Min(1) teamId?: number;
}

/** A company's chase rules and its claim hours (Cairo): what the call-policy settings page saves in one go. */
export class CallPolicyDto {
  @IsInt({ message: 'عدد المكالمات في اليوم لازم يكون رقم' }) @Min(1, { message: 'مكالمة واحدة على الأقل في اليوم' }) @Max(10, { message: 'أقصى عدد 10 مكالمات في اليوم' })
  callsPerDay: number;

  @IsInt({ message: 'عدد أيام المتابعة لازم يكون رقم' }) @Min(1, { message: 'يوم واحد على الأقل' }) @Max(14, { message: 'أقصى عدد 14 يوم' })
  windowDays: number;

  @IsIn(['unreachable', 'release'], { message: 'اختار الحالة النهائية للّيد' })
  finalAction: 'unreachable' | 'release';

  @IsInt() @Min(1) @Max(90)
  releaseAfterDays: number;

  @IsInt({ message: 'ساعة بداية العمل لازم تكون رقم' }) @Min(0) @Max(23)
  openHour: number;

  @IsInt({ message: 'ساعة نهاية العمل لازم تكون رقم' }) @Min(1) @Max(24)
  closeHour: number;

  /** Days to keep calls that matched no lead (0 = keep). Optional: a page that does not send it leaves it as it is. */
  @IsOptional() @IsInt({ message: 'مدة الاحتفاظ بالمكالمات لازم تكون رقم' }) @Min(0, { message: 'مدة الاحتفاظ من 0 إلى 365 يوم' }) @Max(365, { message: 'مدة الاحتفاظ من 0 إلى 365 يوم' })
  unmatchedRetentionDays?: number;
}
