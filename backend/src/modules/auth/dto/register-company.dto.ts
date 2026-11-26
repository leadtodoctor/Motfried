import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../../common/auth/password-policy';
import { CLINIC_SPECIALTY_KEYS, INDUSTRY_LABEL_MAX_LENGTH } from '../../companies/industry/clinic-specialties';
import { INDUSTRIES } from '../../companies/industry/industries';
import { EMAIL_MESSAGE, IsPersonName, IsPhone, IsStrongPassword, PASSWORD_LENGTH_MESSAGE } from '../../../common/validation/validators';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

/** A business signing itself up: the company, its field, and its owner's account. */
export class RegisterCompanyDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(255)
  company_name: string;

  @IsIn(INDUSTRIES)
  industry: string;

  /** Required when the industry is clinic: the type of clinic (checked in the registration service). */
  @IsOptional() @IsIn(CLINIC_SPECIALTY_KEYS)
  specialty?: string;

  /** Required when the industry is general ("مجال تاني"): the field's name, typed by the owner. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(INDUSTRY_LABEL_MAX_LENGTH)
  industry_label?: string;

  @Transform(trim) @IsString() @MinLength(2) @MaxLength(255) @IsPersonName('الاسم الكامل')
  owner_name: string;

  /** The owner signs in with it, like every staff member; checked with the shared phone rules. */
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(30) @IsPhone()
  phone: string;

  @Transform(lower) @IsEmail({}, EMAIL_MESSAGE) @MaxLength(255)
  email: string;

  @IsString() @MinLength(PASSWORD_MIN_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)) @MaxLength(PASSWORD_MAX_LENGTH, PASSWORD_LENGTH_MESSAGE(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)) @IsStrongPassword()
  password: string;
}
