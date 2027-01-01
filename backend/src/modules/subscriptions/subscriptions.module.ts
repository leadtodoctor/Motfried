import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingProvidersModule } from '../billing/providers/billing-providers.module';
import { MailModule } from '../../common/mail/mail.module';
import { Subscription } from './entities/subscription.entity';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionActivationService } from './subscription-activation.service';
import { SubscriptionMailJob } from './subscription-mail.job';
import { SubscriptionsController } from './subscriptions.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Subscription]), BillingProvidersModule, MailModule],
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService, SubscriptionActivationService, SubscriptionMailJob],
  exports: [SubscriptionsService, SubscriptionActivationService],
})
export class SubscriptionsModule {}
