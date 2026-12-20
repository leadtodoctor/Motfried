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
  /** Required for a lead of a several-doctor campaign: the doctor (branch) the client chose. */
  @IsOptional() doctorId?: unknown;
}

/** «كشف قديم»: a visit that already happened, typed in after the fact. */
export class PastVisitDto {
  @IsOptional() leadId?: unknown;
  @IsOptional() serviceId?: unknown;
  @IsOptional() visitedAt?: unknown;
  @IsOptional() notes?: unknown;
  @IsOptional() caseName?: unknown;
  @IsOptional() doctorId?: unknown;
  /** true: the client also started the plan on that visit; the case is marked started on the visit's day. */
  @IsOptional() planStarted?: unknown;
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
