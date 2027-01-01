import { IsBoolean, IsInt, IsOptional, IsString } from 'class-validator';

/**
 * Bodies the Android app sends. Every string is validated by the service with the legacy messages
 * (an empty or unreadable value is the service's 400, not a generic validation error), so these only
 * pin the field NAMES and types: anything else (status, owner, company, source…) is refused by the
 * whitelist, which is what stops a client from setting what only the server may set.
 */
export class CreateMobileLeadDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() whatsappPhone?: string;
  @IsOptional() @IsString() notes?: string;
  /** Any active doctor of the company: instead of the campaign's own, or alone (the lead goes into the doctor's latest campaign). */
  @IsOptional() @IsInt() doctorId?: number;
  /** The campaign the lead goes into: any of the company's, linked to this employee or not. */
  @IsOptional() @IsInt() campaignId?: number;
  /** The service the client asked about (one of the company's). */
  @IsOptional() @IsInt() serviceId?: number;
  /**
   * Added to be booked right away (a walk-in, a client who called the clinic): no call is needed before the booking.
   */
  @IsOptional() @IsBoolean() forBooking?: boolean;
  /**
   * Added from the card over the client's own incoming call (app 1.0.160+): the call itself is the contact, though the
   * phone's log only has it once it ends, so its result is accepted at once.
   */
  @IsOptional() @IsBoolean() fromCall?: boolean;
}

export class UpdateMobileLeadDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() altName?: string;
  @IsOptional() @IsString() altPhone?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() whatsappPhone?: string;
}

export class WrittenContactDto {
  @IsOptional() @IsString() contactedVia?: string;
  @IsOptional() @IsString() contactNote?: string;
}

/** «اتصل» tapped: the number about to be rung (the main one, or the lead's other number). */
export class StartCallDto {
  @IsOptional() @IsString() phone?: string;
}

/** «تغيير الطبيب»: the doctor (an active one of the same company) the client goes to instead. */
export class ChangeDoctorDto {
  @IsInt() doctorId!: number;
}

/** «نقل»: the colleague (a call center member of the same company) the rep hands the lead to. */
export class TransferLeadDto {
  @IsString() toUserId!: string;
}
