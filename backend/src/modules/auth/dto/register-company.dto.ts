import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../../common/auth/password-policy';
import { INDUSTRIES } from '../../companies/industry/industries';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

/** A business signing itself up: the company, its field, and its owner's account. */
export class RegisterCompanyDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(255)
  company_name: string;

  @IsIn(INDUSTRIES)
  industry: string;

  @Transform(trim) @IsString() @MinLength(2) @MaxLength(255)
  owner_name: string;

  /** The owner signs in with it, like every staff member; checked with the shared phone rules. */
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(30)
  phone: string;

  @Transform(lower) @IsEmail() @MaxLength(255)
  email: string;

  @IsString() @MinLength(PASSWORD_MIN_LENGTH) @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}
