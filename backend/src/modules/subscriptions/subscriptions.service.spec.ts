/**
 * SubscriptionsService: writes are platform-admin only, and cancelling a Stripe-managed subscription must
 * reach Stripe before the local row claims the renewal stopped.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { Subscription, SubscriptionStatus } from './entities/subscription.entity';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { StripeGateway } from '../billing/providers/stripe.gateway';

describe('SubscriptionsService', () => {
  let service: SubscriptionsService;
  let repo: any;
  let stripe: { cancelSubscription: jest.Mock };

  const mockSubscription = (overrides: Record<string, any> = {}) =>
    ({
      id: 'test-sub-id',
      company_id: 'test-company-id',
      plan_price_id: 'test-price-id',
      status: SubscriptionStatus.ACTIVE,
      starts_at: new Date(),
      current_period_start: new Date(),
      current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      trial_ends_at: null,
      cancel_at_period_end: false,
      canceled_at: null,
      created_at: new Date(),
      updated_at: new Date(),
      provider_refs: [],
      ...overrides,
    }) as Subscription;

  beforeEach(async () => {
    repo = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => value),
      find: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    };
    stripe = { cancelSubscription: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubscriptionsService,
        { provide: getRepositoryToken(Subscription), useValue: repo },
        { provide: StripeGateway, useValue: stripe },
      ],
    }).compile();

    service = module.get<SubscriptionsService>(SubscriptionsService);
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('fills the start date and saves the subscription', async () => {
      const dto: CreateSubscriptionDto = { company_id: 'test-company-id', plan_price_id: 'test-price-id' };
      const created = mockSubscription();
      repo.create.mockReturnValue(created);

      const result = await service.create(dto);

      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ ...dto, starts_at: expect.any(String) }));
      expect(repo.save).toHaveBeenCalledWith(created);
      expect(result).toEqual(created);
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException when the subscription does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('cancel', () => {
    it('sets cancel_at_period_end locally when no provider manages the subscription', async () => {
      repo.findOne.mockResolvedValue(mockSubscription());

      const result = await service.cancel('test-sub-id');

      expect(stripe.cancelSubscription).not.toHaveBeenCalled();
      expect(result.cancel_at_period_end).toBe(true);
    });

    it('cancels the newest Stripe subscription at the provider first', async () => {
      repo.findOne.mockResolvedValue(
        mockSubscription({
          provider_refs: [
            { provider: 'stripe', provider_subscription_id: 'sub_old', created_at: new Date('2025-01-01') },
            { provider: 'stripe', provider_subscription_id: 'sub_new', created_at: new Date('2025-06-01') },
          ],
        }),
      );

      const result = await service.cancel('test-sub-id');

      expect(stripe.cancelSubscription).toHaveBeenCalledWith('sub_new', true);
      expect(result.cancel_at_period_end).toBe(true);
    });

    it('cancels immediately when asked to', async () => {
      repo.findOne.mockResolvedValue(
        mockSubscription({ provider_refs: [{ provider: 'stripe', provider_subscription_id: 'sub_1' }] }),
      );

      const result = await service.cancel('test-sub-id', false);

      expect(stripe.cancelSubscription).toHaveBeenCalledWith('sub_1', false);
      expect(result.status).toBe(SubscriptionStatus.CANCELED);
      expect(result.canceled_at).toBeInstanceOf(Date);
    });

    it('leaves the local row untouched when Stripe rejects the cancellation', async () => {
      repo.findOne.mockResolvedValue(
        mockSubscription({ provider_refs: [{ provider: 'stripe', provider_subscription_id: 'sub_1' }] }),
      );
      stripe.cancelSubscription.mockRejectedValue(new Error('stripe down'));

      await expect(service.cancel('test-sub-id')).rejects.toThrow('stripe down');
      expect(repo.save).not.toHaveBeenCalled();
    });
  });
});
