import { PartialType } from '@nestjs/mapped-types';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH } from '../../../common/auth/password-policy';
import { CreateUserDto } from './create-user.dto';

export class UpdateUserDto extends PartialType(CreateUserDto) {
  /** The employee's current password: a company's CRM Admin must give it to set a new one (the platform admin need not). */
  @IsOptional() @IsString() @MaxLength(PASSWORD_MAX_LENGTH) current_password?: string;
}
