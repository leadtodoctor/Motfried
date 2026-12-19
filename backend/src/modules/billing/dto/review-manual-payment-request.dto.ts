import { IsString, IsOptional, MaxLength, IsNumber, Min, Max } from 'class-validator';

export class ApproveManualPaymentRequestDto {
  /** The amount actually received, when it differs from the plan's price. Left out = the price asked for. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999)
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectManualPaymentRequestDto {
  @IsString()
  @MaxLength(500)
  note: string;
}
