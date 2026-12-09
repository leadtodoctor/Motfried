import { IsNotEmpty, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../../common/auth/password-policy';
import { IsStrongPassword, PASSWORD_LENGTH_MESSAGE } from '../../../common/validation/validators';

export class MobileLoginDto {
  /** What the Setter typed to name the account: email or phone number (apps from 1.0.81 on). */
  @ValidateIf((o) => o.phone === undefined || o.identifier !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  identifier?: string;

  /** The phone number, as apps before 1.0.81 send it; still accepted. */
  @ValidateIf((o) => o.identifier === undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  phone?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  /** The id the app made for this phone (kept through sign-out); an account works on one phone only. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  deviceId?: string;

  /** Maker and model, shown to the company next to the account. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceName?: string;
}

export class MobileChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH))
  @MaxLength(PASSWORD_MAX_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH))
  @IsStrongPassword()
  newPassword: string;
}

export class MobileUnbindDeviceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}
