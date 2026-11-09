import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Company } from '../companies/entities/company.entity';
import { PlanPrice } from '../plan-prices/entities/plan-price.entity';
import { Subscription, SubscriptionStatus } from './entities/subscription.entity';
import { SubscriptionsService } from './subscriptions.service';

const DAY = 24 * 3600 * 1000;

function setup(opts: { company?: boolean; sub?: Partial<Subscription> | null; refs?: unknown[]; price?: boolean } = {}) {
  const saved: any[] = [];
  const sub = opts.sub === null || opts.sub === undefined ? null : ({ id: 's1', company_id: 'c1', cancel_at_period_end: false, ...opts.sub } as Subscription);
  const m: any = {
    findOne: async (entity: unknown, o: any) => {
      if (entity === Company) return opts.company === false ? null : { id: 'c1' };
      if (entity === PlanPrice) return opts.price === false ? null : { id: 'price-1' };
      if (entity === Subscription) return o?.relations ? { ...sub, provider_refs: opts.refs ?? [] } : sub;
      return null;
    },
    create: (_e: unknown, x: any) => ({ ...x }),
    save: async (_e: unknown, x: any) => (saved.push(x), x),
  };
  const repo: any = { manager: { transaction: async (fn: any) => fn(m) } };
  const service = new SubscriptionsService(repo, {} as any);
  return { service, saved };
}

describe('SubscriptionsService.extend (admin)', () => {
  it('extends a running subscription from its end, with no lost days', async () => {
    const end = new Date(Date.now() + 10 * DAY);
    const { service } = setup({ sub: { status: SubscriptionStatus.ACTIVE, current_period_end: end, current_period_start: new Date() } });
    const r = await service.extend('c1', { amount: 30, unit: 'day' }, 'admin');
    expect(r.current_period_end.getTime()).toBe(end.getTime() + 30 * DAY);
    expect(r.status).toBe(SubscriptionStatus.ACTIVE);
  });

  it('restarts an expired subscription today and clears the cancel flags', async () => {
    const { service } = setup({ sub: { status: SubscriptionStatus.EXPIRED, current_period_end: new Date(Date.now() - 40 * DAY), cancel_at_period_end: true } });
    const r = await service.extend('c1', { amount: 1, unit: 'year' }, 'admin');
    expect(r.status).toBe(SubscriptionStatus.ACTIVE);
    expect(r.cancel_at_period_end).toBe(false);
    expect(r.canceled_at).toBeNull();
    const days = (r.current_period_end.getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(363);
    expect(days).toBeLessThan(367);
  });

  it('starts a company that never had a subscription on the plan the admin chose, and needs that plan', async () => {
    const { service, saved } = setup({ sub: null });
    await expect(service.extend('c1', { amount: 1, unit: 'month' }, 'admin')).rejects.toMatchObject({ response: { code: 'PLAN_REQUIRED' } });
    const r = await service.extend('c1', { amount: 1, unit: 'month', plan_price_id: 'price-1' }, 'admin');
    expect(r).toMatchObject({ company_id: 'c1', plan_price_id: 'price-1', status: SubscriptionStatus.ACTIVE });
    expect(saved).toHaveLength(1);
    await expect(setup({ sub: null, price: false }).service.extend('c1', { amount: 1, unit: 'month', plan_price_id: 'x' }, 'admin')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('leaves the founding company\'s open-ended subscription alone', async () => {
    const { service, saved } = setup({ sub: { status: SubscriptionStatus.ACTIVE, current_period_end: null as any } });
    await expect(service.extend('c1', { amount: 1, unit: 'year' }, 'admin')).rejects.toMatchObject({ response: { code: 'NO_EXTENSION_NEEDED' } });
    expect(saved).toHaveLength(0);
  });

  it('refuses a subscription Stripe renews by itself, but not one whose renewal is cancelled', async () => {
    const refs = [{ provider: 'stripe', provider_subscription_id: 'sub_1' }];
    const live = { status: SubscriptionStatus.ACTIVE, current_period_end: new Date(Date.now() + DAY) };
    await expect(setup({ sub: live, refs }).service.extend('c1', { amount: 1, unit: 'month' }, 'admin')).rejects.toBeInstanceOf(ConflictException);
    await expect(setup({ sub: { ...live, cancel_at_period_end: true }, refs }).service.extend('c1', { amount: 1, unit: 'month' }, 'admin')).resolves.toBeDefined();
  });

  it('rejects an unknown company and a duration past the limit for its unit', async () => {
    await expect(setup({ company: false, sub: null }).service.extend('c1', { amount: 1, unit: 'day' }, 'admin')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ sub: null }).service.extend('c1', { amount: 11, unit: 'year' }, 'admin')).rejects.toMatchObject({ response: { code: 'EXTENSION_TOO_LONG' } });
  });
});
