import { IsBoolean, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';

const col = () => (target: object, key: string) => {
  IsOptional()(target, key);
  IsString()(target, key);
  MaxLength(500)(target, key);
};

/** Which sheet column holds what. `phone` is required (checked by the service so the message is Arabic). */
export class ColumnsDto {
  @col() phone: string;
  @col() name?: string;
  @col() nameBackup?: string;
  @col() phoneBackup?: string;
  @col() whatsapp?: string;
  @col() whatsappBackup?: string;
  @IsOptional() @IsInt() serviceId?: number;
}

export class ConfirmDto {
  @IsOptional() @IsBoolean() force?: boolean;
}
