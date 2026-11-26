import { IsString, IsEmail, IsOptional, IsEnum, Matches, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../../common/auth/password-policy';
import { ROLE_KEY_PATTERN } from '../../rbac/permissions.catalogue';
import { UserStatus } from '../entities/user.entity';
import { EMAIL_MESSAGE, IsPersonName, IsPhone, IsStrongPassword, PASSWORD_LENGTH_MESSAGE } from '../../../common/validation/validators';

export class CreateUserDto {
  @IsString()
  @MaxLength(100)
  @IsPersonName()
  name: string;

  @IsEmail({}, EMAIL_MESSAGE)
  @MaxLength(255)
  email: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH))
  @MaxLength(PASSWORD_MAX_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH))
  @IsStrongPassword()
  password: string;

  @IsOptional() @IsString() @MaxLength(30) @IsPhone() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() company_id?: string;
  @IsOptional() @IsString() platform_role?: string;
  @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
  @IsOptional() @IsString() @MaxLength(30) @IsPhone('رقم الواتساب') whatsapp_phone?: string;
  /** Membership role granted in the user's company (ignored without a company). */
  @IsOptional() @IsString() @Matches(ROLE_KEY_PATTERN) role?: string;
}
