import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ColumnsDto } from './uploads.dto';

export class SheetHeadersDto {
  @IsString() @IsNotEmpty() @MaxLength(1000)
  sheetUrl: string;
}

export class CreateSheetDto {
  @IsString() @IsNotEmpty() @MaxLength(255)
  label: string;

  @IsString() @IsNotEmpty() @MaxLength(1000)
  sheetUrl: string;

  @IsObject() @ValidateNested() @Type(() => ColumnsDto)
  columns: ColumnsDto;

  @IsOptional() @IsInt()
  serviceId?: number | null;

  @IsOptional() @IsInt() @Min(10) @Max(1440)
  intervalMinutes?: number;

  /** The column the system writes each lead's state into. */
  @IsOptional() @IsString() @MaxLength(100)
  statusColumn?: string;

  @IsOptional() @IsBoolean()
  writeBack?: boolean;
}

export class UpdateSheetDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(255)
  label?: string;

  @IsOptional() @IsBoolean()
  enabled?: boolean;

  @IsOptional() @IsInt() @Min(10) @Max(1440)
  intervalMinutes?: number;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => ColumnsDto)
  columns?: ColumnsDto;

  @IsOptional() @IsInt()
  serviceId?: number | null;

  @IsOptional() @IsString() @MaxLength(100)
  statusColumn?: string;

  @IsOptional() @IsBoolean()
  writeBack?: boolean;
}
