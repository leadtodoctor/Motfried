import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingProvidersModule } from '../billing/providers/billing-providers.module';
import { Subscription } from './entities/subscription.entity';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionActivationService } from './subscription-activation.service';
import { SubscriptionsController } from './subscriptions.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Subscription]), BillingProvidersModule],
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService, SubscriptionActivationService],
  exports: [SubscriptionsService, SubscriptionActivationService],
})
export class SubscriptionsModule {}
