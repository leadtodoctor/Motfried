import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

/** A platform admin putting a company on a plan by hand, with the time it has left from today (up to 10 years). */
export class AssignPlanDto {
  @IsUUID()
  plan_price_id: string;

  @IsInt()
  @Min(1)
  @Max(3650)
  amount: number;

  @IsIn(['day', 'month', 'year'])
  unit: 'day' | 'month' | 'year';

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
