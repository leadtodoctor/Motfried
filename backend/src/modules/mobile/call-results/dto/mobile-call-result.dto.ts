import { IsOptional } from 'class-validator';

/**
 * Bodies the Android app sends. The service validates each value with the original's messages (a missing or unreadable
 * one is its 400, not a generic validation error), so these only pin the field NAMES: anything else (status, owner,
 * company, …) is refused by the whitelist, which is what stops a client from setting what only the server may set.
 */
export class CallResultDto {
  @IsOptional() leadId?: unknown;
  @IsOptional() outcome?: unknown;
  /** The company's own status (lead_statuses.id); when given, its kind is the outcome. */
  @IsOptional() statusId?: unknown;
  @IsOptional() kind?: unknown;
  @IsOptional() direction?: unknown;
  @IsOptional() durationSeconds?: unknown;
  @IsOptional() notes?: unknown;
  @IsOptional() remindAt?: unknown;
  @IsOptional() contactedVia?: unknown;
  @IsOptional() contactNote?: unknown;
  /** The app's id for this submission (a queued result may be sent more than once). */
  @IsOptional() clientRequestId?: unknown;
  /** When the rep recorded it on the phone (ISO); a result queued offline is judged against the working hours by this. */
  @IsOptional() recordedAt?: unknown;
}

export class CreateReminderDto {
  @IsOptional() leadId?: unknown;
  @IsOptional() remindAt?: unknown;
  @IsOptional() contactedVia?: unknown;
  @IsOptional() contactNote?: unknown;
}
