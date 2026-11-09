import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

/** A platform admin granting a company more time by hand, for any duration up to 10 years. */
export class ExtendSubscriptionDto {
  @IsInt()
  @Min(1)
  @Max(3650)
  amount: number;

  @IsIn(['day', 'month', 'year'])
  unit: 'day' | 'month' | 'year';

  /** Only needed when the company has no subscription at all (there is no plan to extend). */
  @IsOptional()
  @IsUUID()
  plan_price_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
