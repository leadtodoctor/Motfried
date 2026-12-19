import { IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export const MANUAL_PAYMENT_METHODS = ['instapay', 'cash', 'bank_transfer', 'wallet', 'other'] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

/** A platform admin recording a payment received outside the app (InstaPay, cash…), with the amount actually paid. */
export class RecordManualPaymentDto {
  @IsUUID()
  company_id: string;

  @IsUUID()
  plan_price_id: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999)
  amount: number;

  @IsIn(MANUAL_PAYMENT_METHODS)
  method: ManualPaymentMethod;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
