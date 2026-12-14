import { IsOptional } from 'class-validator';

/** Bodies the Android app sends; the service validates each value with the original's messages, these pin the field names. */
export class PlanOutcomeDto {
  @IsOptional() outcome?: unknown;
  @IsOptional() nextOn?: unknown;
  @IsOptional() note?: unknown;
  @IsOptional() reason?: unknown;
  @IsOptional() contactedVia?: unknown;
  @IsOptional() contactNote?: unknown;
}

export class PlanNoteDto {
  @IsOptional() note?: unknown;
}

export class PlanRemindedDto {
  @IsOptional() caseIds?: unknown;
}

export class PlanStartedDto {
  @IsOptional() started?: unknown;
}
