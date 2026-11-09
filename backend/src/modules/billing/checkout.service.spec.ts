/**
 * CheckoutService: the money decisions must come from server-side rows only (plan price, verified principal,
 * configured provider), and a browser must never be sent to a provider that is not fully enabled.
 */

import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { CheckoutService } from './checkout.service';
import { CompanyStatus } from '../companies/entities/company.entity';
import { PaymentStatus } from '../payments/entities/payment.entity';
import { PriceInterval } from '../plan-prices/entities/plan-price.entity';
import { SubscriptionStatus } from '../subscriptions/entities/subscription.entity';
import type { TenantPrincipal } from '../../common/tenant/tenant-scope';

describe('CheckoutService', () => {
  const price = {
    id: 'price-1',
    plan_id: 'plan-1',
    amount: 1500,
    currency: 'EGP',
    interval: PriceInterval.MONTH,
    is_active: true,
    plan: { id: 'plan-1', name: 'الباقة الاحترافية', is_active: true },
  };
  const company = {
    id: 'company-1',
    name: 'شركة الاختبار',
    status: CompanyStatus.ACTIVE,
    phone_whatsapp: '01000000000',
    phone_telephone: null,
    address: 'القاهرة',
  };
  const user: TenantPrincipal = {
    id: 'user-1',
    email: 'owner@example.com',
    name: 'أحمد محمد',
    company_id: 'company-1',
    role: 'owner',
    permissions: ['billing.manage'],
    platform_role: null,
    team_id: null,
    must_change_password: false,
  };

  let prices: any;
  let subs: any;
  let payments: any;
  let companies: any;
  let stripe: any;
  let paymob: any;
  let config: any;
  let service: CheckoutService;

  const existingSubscription = (overrides: Record<string, any> = {}) => ({
    id: 'sub-1',
    company_id: 'company-1',
    plan_price_id: 'price-1',
    status: SubscriptionStatus.EXPIRED,
    cancel_at_period_end: false,
    provider_refs: [],
    ...overrides,
  });

  beforeEach(() => {
    prices = { findOne: jest.fn().mockResolvedValue(price) };
    subs = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value) => ({ id: 'sub-new', ...value })),
      save: jest.fn(async (value) => value),
    };
    payments = {
      create: jest.fn((value) => ({ id: 'payment-1', ...value })),
      save: jest.fn(async (value) => value),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    companies = { findOne: jest.fn().mockResolvedValue(company) };
    stripe = {
      isEnabled: jest.fn().mockReturnValue(true),
      createSubscriptionCheckout: jest.fn().mockResolvedValue('https://checkout.stripe.com/c/pay/cs_test_123'),
    };
    paymob = {
      isEnabled: jest.fn().mockReturnValue(true),
      notificationUrl: jest.fn().mockReturnValue('https://api.example.com/api/webhooks/paymob'),
      createIntention: jest.fn().mockResolvedValue({ id: 'intention-1', intentionOrderId: 'order-1', clientSecret: 'cs_1' }),
      checkoutUrl: jest.fn().mockReturnValue('https://accept.paymob.com/unifiedcheckout/?publicKey=pk&clientSecret=cs_1'),
    };
    config = {
      get: jest.fn((key: string) => (key === 'PUBLIC_BASE_URL' ? 'https://app.example.com/' : undefined)),
    };

    service = new CheckoutService(prices, subs, payments, companies, stripe, paymob, config);
  });

  describe('guards', () => {
    it('rejects a plan price that does not exist or is switched off', async () => {
      prices.findOne.mockResolvedValue(null);
      await expect(service.start('company-1', user, { plan_price_id: 'missing', provider: 'stripe' })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      prices.findOne.mockResolvedValue({ ...price, is_active: false });
      await expect(service.start('company-1', user, { plan_price_id: 'price-1', provider: 'stripe' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('refuses a suspended company', async () => {
      companies.findOne.mockResolvedValue({ ...company, status: CompanyStatus.SUSPENDED });
      await expect(service.start('company-1', user, { plan_price_id: 'price-1', provider: 'stripe' })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it.each(['stripe', 'paymob'] as const)('hides %s while its credentials are incomplete', async (provider) => {
      if (provider === 'stripe') stripe.isEnabled.mockReturnValue(false);
      else paymob.isEnabled.mockReturnValue(false);

      await expect(service.start('company-1', user, { plan_price_id: 'price-1', provider })).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('blocks a second subscription while Stripe renews the current one', async () => {
      subs.findOne.mockResolvedValue(
        existingSubscription({
          status: SubscriptionStatus.ACTIVE,
          current_period_end: new Date(Date.now() + 864e5),
          provider_refs: [{ provider: 'stripe', provider_subscription_id: 'sub_provider_1' }],
        }),
      );

      const attempt = service.start('company-1', user, { plan_price_id: 'price-1', provider: 'stripe' });
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({ response: { code: 'STRIPE_MANAGED' } });
      expect(stripe.createSubscriptionCheckout).not.toHaveBeenCalled();
    });
    it('refuses to start a payment for an active subscription with no end date', async () => {
      subs.findOne.mockResolvedValue(existingSubscription({ status: SubscriptionStatus.ACTIVE, current_period_end: null }));

      const attempt = service.start('company-1', user, { plan_price_id: 'price-1', provider: 'stripe' });
      await expect(attempt).rejects.toMatchObject({ response: { code: 'NO_PAYMENT_NEEDED' } });
      expect(stripe.createSubscriptionCheckout).not.toHaveBeenCalled();
    });
  });

  describe('stripe', () => {
    it('starts a subscription checkout from the plan price, reusing a lapsed subscription', async () => {
      subs.findOne.mockResolvedValue(existingSubscription());

      const result = await service.start('company-1', user, { plan_price_id: 'price-1', provider: 'stripe' });

      expect(result).toEqual({ provider: 'stripe', url: 'https://checkout.stripe.com/c/pay/cs_test_123' });
      expect(stripe.createSubscriptionCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          subscriptionId: 'sub-1',
          planPriceId: 'price-1',
          companyId: 'company-1',
          amount: 1500,
          currency: 'EGP',
          interval: 'month',
          email: 'owner@example.com',
          successUrl: 'https://app.example.com/billing?checkout=success&provider=stripe&session_id={CHECKOUT_SESSION_ID}',
          cancelUrl: 'https://app.example.com/billing?checkout=cancelled&provider=stripe',
        }),
      );
      expect(subs.save).not.toHaveBeenCalled();
    });

    it('creates a fresh row when the latest subscription already has Stripe history', async () => {
      subs.findOne.mockResolvedValue(
        existingSubscription({
          id: 'sub-old',
          status: SubscriptionStatus.CANCELED,
          cancel_at_period_end: true,
          provider_refs: [{ provider: 'stripe', provider_subscription_id: 'sub_provider_old' }],
        }),
      );

      await service.start('company-1', user, { plan_price_id: 'price-1', provider: 'stripe' });

      expect(subs.create).toHaveBeenCalledWith(
        expect.objectContaining({
          company_id: 'company-1',
          plan_price_id: 'price-1',
          status: SubscriptionStatus.INCOMPLETE,
        }),
      );
      expect(stripe.createSubscriptionCheckout).toHaveBeenCalledWith(expect.objectContaining({ subscriptionId: 'sub-new' }));
    });
  });

  describe('paymob', () => {
    it('records a pending payment before redirecting and links the provider order', async () => {
      subs.findOne.mockResolvedValue(existingSubscription());

      const result = await service.start('company-1', user, { plan_price_id: 'price-1', provider: 'paymob' });

      expect(result).toEqual({
        provider: 'paymob',
        url: 'https://accept.paymob.com/unifiedcheckout/?publicKey=pk&clientSecret=cs_1',
      });
      expect(payments.create).toHaveBeenCalledWith(
        expect.objectContaining({
          subscription_id: 'sub-1',
          provider: 'paymob',
          amount: 1500,
          currency: 'EGP',
          status: PaymentStatus.PENDING,
        }),
      );
      expect(paymob.createIntention).toHaveBeenCalledWith(
        expect.objectContaining({
          amountCents: 150000,
          currency: 'EGP',
          specialReference: 'payment-1',
          notificationUrl: 'https://api.example.com/api/webhooks/paymob',
          redirectionUrl: 'https://app.example.com/billing?checkout=success&provider=paymob',
          billingData: expect.objectContaining({ email: 'owner@example.com', phone_number: '+201000000000', country: 'EGY' }),
        }),
      );
      expect(payments.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ provider_payment_id: 'order-1', provider_invoice_id: 'intention-1' }),
      );
    });

    it('removes the provisional row when Paymob cannot create the intention', async () => {
      subs.findOne.mockResolvedValue(existingSubscription());
      paymob.createIntention.mockRejectedValue(new Error('provider down'));

      await expect(service.start('company-1', user, { plan_price_id: 'price-1', provider: 'paymob' })).rejects.toThrow(
        'provider down',
      );
      expect(payments.delete).toHaveBeenCalledWith({ id: 'payment-1' });
    });
  });
});
