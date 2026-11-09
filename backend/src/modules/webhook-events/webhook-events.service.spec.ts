/**
 * WebhookEventsService: provider callbacks are authenticated by the controller; here they must be applied once,
 * amount-checked, and safe when Stripe delivers events out of order or Paymob's order id differs from ours.
 */

import { WebhookEventsService } from './webhook-events.service';
import { WebhookEvent } from './entities/webhook-event.entity';
import { Subscription, SubscriptionStatus } from '../subscriptions/entities/subscription.entity';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { SubscriptionProviderRef } from '../subscription-provider-refs/entities/subscription-provider-ref.entity';
import { SubscriptionActivationService } from '../subscriptions/subscription-activation.service';

describe('WebhookEventsService', () => {
  let service: WebhookEventsService;
  let repo: any;
  let manager: any;
  let activation: { activateForPayment: jest.Mock };
  let webhookRow: any;

  beforeEach(() => {
    webhookRow = { id: 'row-1', processed: false, processed_at: null, processing_error: null };
    manager = {
      findOneOrFail: jest.fn().mockResolvedValue(webhookRow),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_entity, value) => ({ ...value })),
      save: jest.fn(async (_entity, value) => value),
    };
    repo = {
      insert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      find: jest.fn().mockResolvedValue([]),
      manager: { transaction: jest.fn(async (fn) => fn(manager)) },
    };
    activation = { activateForPayment: jest.fn().mockResolvedValue(undefined) };

    service = new WebhookEventsService(repo, activation as unknown as SubscriptionActivationService);
  });

  describe('stripe', () => {
    it('links an invoice that arrives before checkout.session.completed when metadata names our subscription', async () => {
      const sub: any = {
        id: 'sub-1',
        status: SubscriptionStatus.INCOMPLETE,
        current_period_end: null,
        plan_price: { id: 'price-1', amount: 1500, currency: 'EGP', interval: 'month' },
      };
      let ref: any = null;

      manager.findOne.mockImplementation(async (entity: any, options: any) => {
        if (entity === SubscriptionProviderRef) return ref;
        if (entity === Subscription) return sub;
        if (entity === Payment) return null; // idempotency lookup: not recorded yet
        return null;
      });
      manager.save.mockImplementation(async (entity: any, value: any) => {
        if (entity === SubscriptionProviderRef) ref = value;
        return value;
      });

      const event = {
        id: 'evt_invoice_paid',
        type: 'invoice.paid',
        created: 1_700_000_100,
        data: {
          object: {
            id: 'in_1',
            subscription: 'sub_provider_1',
            subscription_details: { metadata: { subscription_id: 'sub-1' } },
            amount_paid: 150000,
            currency: 'egp',
            payment_intent: 'pi_1',
            lines: { data: [{ period: { start: 1_700_000_000, end: 1_702_592_000 } }] },
          },
        },
      };

      const result = await service.handleStripeEvent(event);

      expect(result).toEqual({ received: true });
      expect(ref).toMatchObject({
        subscription_id: 'sub-1',
        provider: 'stripe',
        provider_subscription_id: 'sub_provider_1',
      });
      expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
      expect(sub.current_period_end).toEqual(new Date(1_702_592_000 * 1000));

      const payment = manager.save.mock.calls.find(([entity]: any[]) => entity === Payment)?.[1];
      expect(payment).toMatchObject({ status: PaymentStatus.SUCCEEDED, amount: 1500, currency: 'EGP' });
    });

    it('acknowledges a duplicate delivery without applying it twice', async () => {
      manager.findOneOrFail.mockResolvedValue({ ...webhookRow, processed: true });

      const result = await service.handleStripeEvent({ id: 'evt_dup', type: 'invoice.paid', data: { object: {} } });

      expect(result).toEqual({ received: true, duplicate: true });
      expect(manager.findOne).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('notes an amount mismatch instead of activating access', async () => {
      const sub: any = {
        id: 'sub-1',
        status: SubscriptionStatus.INCOMPLETE,
        plan_price: { id: 'price-1', amount: 1500, currency: 'EGP', interval: 'month' },
      };
      const ref: any = { subscription_id: 'sub-1', provider: 'stripe', provider_subscription_id: 'sub_provider_1' };
      manager.findOne.mockImplementation(async (entity: any) => {
        if (entity === SubscriptionProviderRef) return ref;
        if (entity === Subscription) return sub;
        return null;
      });

      const event = {
        id: 'evt_mismatch',
        type: 'invoice.paid',
        created: 1_700_000_100,
        data: { object: { id: 'in_2', subscription: 'sub_provider_1', amount_paid: 1, currency: 'egp' } },
      };

      const result = await service.handleStripeEvent(event);

      expect(result).toEqual({ received: true });
      expect(webhookRow.processing_error).toMatch(/^mismatch:/);
      expect(sub.status).toBe(SubscriptionStatus.INCOMPLETE);
    });
  });

  describe('paymob', () => {
    it('falls back to merchant_order_id when the order id differs from the one stored at checkout', async () => {
      const payment: any = {
        id: 'payment-1',
        subscription_id: 'sub-1',
        provider: 'paymob',
        provider_payment_id: null,
        amount: 1500,
        currency: 'EGP',
        status: PaymentStatus.PENDING,
      };
      const sub: any = {
        id: 'sub-1',
        status: SubscriptionStatus.EXPIRED,
        plan_price: { id: 'price-1', amount: 1500, currency: 'EGP', interval: 'month' },
      };
      manager.findOne.mockImplementation(async (entity: any, options: any) => {
        if (entity === Payment) {
          if (options?.where?.provider_payment_id != null) return null;
          if (options?.where?.id === 'payment-1') return payment;
          return null;
        }
        if (entity === Subscription) return sub;
        return null;
      });

      const result = await service.handlePaymobEvent({
        id: 555,
        pending: false,
        success: true,
        is_refunded: false,
        is_voided: false,
        error_occured: false,
        amount_cents: 150000,
        currency: 'EGP',
        order: { id: 777, merchant_order_id: 'payment-1' },
      });

      expect(result).toEqual({ received: true });
      expect(payment.provider_payment_id).toBe('777');
      expect(payment.status).toBe(PaymentStatus.SUCCEEDED);
      expect(activation.activateForPayment).toHaveBeenCalledWith(manager, sub, sub.plan_price, expect.any(Date));
    });

    it('does not activate when the callback amount differs from our payment row', async () => {
      const payment: any = {
        id: 'payment-1',
        subscription_id: 'sub-1',
        provider: 'paymob',
        provider_payment_id: '777',
        amount: 500,
        currency: 'EGP',
        status: PaymentStatus.PENDING,
      };
      manager.findOne.mockImplementation(async (entity: any) => (entity === Payment ? payment : null));

      const result = await service.handlePaymobEvent({
        id: 556,
        pending: false,
        success: true,
        is_refunded: false,
        is_voided: false,
        error_occured: false,
        amount_cents: 150000,
        currency: 'EGP',
        order: { id: 777 },
      });

      expect(result).toEqual({ received: true });
      expect(payment.status).toBe(PaymentStatus.PENDING);
      expect(activation.activateForPayment).not.toHaveBeenCalled();
      expect(webhookRow.processing_error).toMatch(/^mismatch:/);
    });
  });

  describe('findAll', () => {
    it('returns the newest logged events first', async () => {
      const events = [{ id: 'a' }, { id: 'b' }];
      repo.find.mockResolvedValue(events);

      const result = await service.findAll();

      expect(repo.find).toHaveBeenCalledWith({ order: { received_at: 'DESC' }, take: 100 });
      expect(result).toEqual(events);
    });
  });
});
