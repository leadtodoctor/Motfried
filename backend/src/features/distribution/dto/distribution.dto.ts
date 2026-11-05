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

  @IsArray() @ArrayMinSize(1, { message: 'اختار الموظفين اللي هيتوزع عليهم' }) @ArrayMaxSize(MAX_BULK_IDS, { message: `أقصى عدد ${MAX_BULK_IDS} في المرة الواحدة` }) @IsUUID('all', { each: true })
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
  @IsArray() @ArrayMaxSize(6, { message: 'مينفعش كل أيام الأسبوع أجازة' }) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  days: number[];
}

export class SetLinksDto {
  @IsOptional() @IsInt() @Min(1) primaryDoctorId?: number | null;
  @IsOptional() @IsInt() @Min(1) secondaryDoctorId?: number | null;
  @IsOptional() @IsInt() @Min(1) tertiaryDoctorId?: number | null;
}

export class ApplyLinksDto {
  @IsOptional() @IsInt() @Min(1) teamId?: number;
}
