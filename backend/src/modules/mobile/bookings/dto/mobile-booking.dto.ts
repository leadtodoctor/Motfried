import { IsOptional } from 'class-validator';

/** Field names only: the service answers every bad value in the original's words (see CallResultDto). */
export class BookingDto {
  @IsOptional() leadId?: unknown;
  @IsOptional() serviceId?: unknown;
  @IsOptional() scheduledFor?: unknown;
  @IsOptional() contactedAt?: unknown;
  @IsOptional() notes?: unknown;
  @IsOptional() caseName?: unknown;
  @IsOptional() contactedVia?: unknown;
  @IsOptional() contactNote?: unknown;
}

export class ReminderCallDto {
  @IsOptional() outcome?: unknown;
  @IsOptional() rescheduledTo?: unknown;
  @IsOptional() contactedVia?: unknown;
  @IsOptional() contactNote?: unknown;
}

export class AttendanceDto {
  @IsOptional() attended?: unknown;
}

export class CaseNameDto {
  @IsOptional() caseName?: unknown;
}
