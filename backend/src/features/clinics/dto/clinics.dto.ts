import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { emptyToNull, HHMM_MESSAGE, HHMM_RE } from '../../../domain/work-hours';

import { IsHttpUrl, IsPhone } from '../../../common/validation/validators';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** The original's clinic fields. `null` clears an optional one. */
export class CreateDoctorDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255)
  name: string;

  @IsOptional() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER)
  team_id?: number | null;

  @IsOptional() @IsString() @MaxLength(100) city?: string | null;
  @IsOptional() @IsString() @MaxLength(150) specialty?: string | null;
  @IsOptional() @IsString() @MaxLength(150) experience?: string | null;
  @IsOptional() @IsString() @MaxLength(3000) bio?: string | null;
  @IsOptional() @IsString() @MaxLength(30) @IsPhone() phone?: string | null;
  @IsOptional() @IsString() @MaxLength(30) @IsPhone('رقم الواتساب') whatsapp?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) address?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) @IsHttpUrl('رابط الخريطة') maps_url?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) hours?: string | null;
  /** Working hours 'HH:mm' (the app's booking reel); null or '' clears. */
  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE }) work_start?: string | null;
  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE }) work_end?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) @IsHttpUrl('رابط فيسبوك') facebook_url?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) @IsHttpUrl('رابط إنستجرام') instagram_url?: string | null;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string | null;

  /** The readable part of the public address /dr/<slug>; validated with the original's rules. */
  @IsOptional() @IsString() @MaxLength(100) slug?: string | null;

  @IsOptional() @IsBoolean() active?: boolean;
}

export class UpdateDoctorDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255)
  name?: string;

  @IsOptional() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER)
  team_id?: number | null;

  @IsOptional() @IsString() @MaxLength(100) city?: string | null;
  @IsOptional() @IsString() @MaxLength(150) specialty?: string | null;
  @IsOptional() @IsString() @MaxLength(150) experience?: string | null;
  @IsOptional() @IsString() @MaxLength(3000) bio?: string | null;
  @IsOptional() @IsString() @MaxLength(30) @IsPhone() phone?: string | null;
  @IsOptional() @IsString() @MaxLength(30) @IsPhone('رقم الواتساب') whatsapp?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) address?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) @IsHttpUrl('رابط الخريطة') maps_url?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) hours?: string | null;
  /** Working hours 'HH:mm' (the app's booking reel); null or '' clears. */
  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE }) work_start?: string | null;
  @IsOptional() @Transform(emptyToNull) @Matches(HHMM_RE, { message: HHMM_MESSAGE }) work_end?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) @IsHttpUrl('رابط فيسبوك') facebook_url?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) @IsHttpUrl('رابط إنستجرام') instagram_url?: string | null;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string | null;
  @IsOptional() @IsString() @MaxLength(100) slug?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class CampaignNameDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255)
  name: string;
}

/** Deleting a doctor for good: their name, typed again, as confirmation. */
export class DeleteDoctorDto {
  @IsOptional() @IsString() @MaxLength(255)
  confirmName?: string;
}
