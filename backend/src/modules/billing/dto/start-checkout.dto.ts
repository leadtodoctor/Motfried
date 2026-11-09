import { IsIn, IsUUID } from 'class-validator';

export class StartCheckoutDto {
  @IsUUID()
  plan_price_id: string;

  /** InstaPay is manual and uses POST /billing/manual-requests; only hosted card pages start here. */
  @IsIn(['stripe', 'paymob'])
  provider: 'stripe' | 'paymob';
}
