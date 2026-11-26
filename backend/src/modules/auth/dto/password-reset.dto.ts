import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../../common/auth/password-policy';
import { EMAIL_MESSAGE, IsStrongPassword, PASSWORD_LENGTH_MESSAGE } from '../../../common/validation/validators';

export class ForgotPasswordDto {
  @IsEmail({}, EMAIL_MESSAGE)
  @MaxLength(255)
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH))
  @MaxLength(PASSWORD_MAX_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH))
  @IsStrongPassword()
  newPassword: string;
}
