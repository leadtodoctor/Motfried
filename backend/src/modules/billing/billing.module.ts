import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ManualPaymentRequest } from './entities/manual-payment-request.entity';
import { PlanPrice } from '../plan-prices/entities/plan-price.entity';
import { Subscription } from '../subscriptions/entities/subscription.entity';
import { Payment } from '../payments/entities/payment.entity';
import { Company } from '../companies/entities/company.entity';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { BillingProvidersModule } from './providers/billing-providers.module';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';
import { PaymentMethodsController } from './payment-methods.controller';
import { CheckoutService } from './checkout.service';
import { CheckoutController } from './checkout.controller';
import { BillingStartupCheck } from './billing-startup-check';

@Module({
  imports: [
    TypeOrmModule.forFeature([ManualPaymentRequest, PlanPrice, Subscription, Payment, Company]),
    SubscriptionsModule,
    BillingProvidersModule,
  ],
  controllers: [BillingController, PaymentMethodsController, CheckoutController],
  providers: [BillingService, CheckoutService, BillingStartupCheck],
})
export class BillingModule {}
