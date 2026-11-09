import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StripeGateway } from './stripe.gateway';
import { PaymobGateway } from './paymob.gateway';

/** Payment provider clients, shared by checkout (billing) and cancellation (subscriptions). */
@Module({
  imports: [ConfigModule],
  providers: [StripeGateway, PaymobGateway],
  exports: [StripeGateway, PaymobGateway],
})
export class BillingProvidersModule {}
