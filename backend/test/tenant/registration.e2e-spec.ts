/**
 * Company sign-up (POST /auth/register-company): the company, its owner, a first team and a trial in one
 * transaction; the owner is signed in at once and lands as a working company.
 */
import { bootstrap } from './harness';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { User } from '../../src/modules/users/entities/user.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Team } from '../../src/domain/core/team.entity';

describe('Company sign-up', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const signup = (over: Record<string, unknown> = {}) =>
    h.http().post('/api/auth/register-company').send({
      company_name: 'مطابخ النور',
      industry: 'kitchens',
      owner_name: 'أحمد النور',
      phone: '01012345678',
      email: 'Owner@Nour.test',
      password: 'Nour#Kitchens1',
      ...over,
    });
  const cookieOf = (res: any) => (res.headers['set-cookie'] as string[]).find((c) => c.startsWith('access_token='))!.split(';')[0];

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    // two plans: the trial goes on the cheapest active monthly price
    const cheap = await h.db.getRepository(Plan).save({ name: 'Starter', slug: 'starter', is_active: true } as any);
    const pricey = await h.db.getRepository(Plan).save({ name: 'Pro', slug: 'pro', is_active: true } as any);
    const off = await h.db.getRepository(Plan).save({ name: 'Old', slug: 'old', is_active: false } as any);
    await h.db.getRepository(PlanPrice).save([
      { plan_id: cheap.id, amount: 199, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true },
      { plan_id: cheap.id, amount: 99, currency: 'EGP', interval: PriceInterval.YEAR, is_active: true },
      { plan_id: pricey.id, amount: 499, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true },
      { plan_id: off.id, amount: 10, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true },
    ] as any);
  });
  afterAll(async () => {
    delete process.env.TRIAL_DAYS;
    await h.app?.close();
  });

  it('creates a working company in one step and signs its owner in', async () => {
    const res = await signup();
    expect(res.status).toBe(201);
    const me = (await h.http().get('/api/auth/me').set('Cookie', cookieOf(res))).body;
    expect(me).toMatchObject({ name: 'أحمد النور', email: 'owner@nour.test', role: 'owner', company: { name: 'مطابخ النور', industry: 'kitchens' } });
    expect(me.company.terms.unit).toBe('فرع');
    expect(me.permissions).toContain('billing.manage');
    expect(me.entitlement).toMatchObject({ state: 'trial', allowed: { read: true, write: true } });

    const company = await h.db.getRepository(Company).findOneByOrFail({ id: me.company_id });
    expect(company.owner_user_id).toBe(me.id);
    expect(await h.db.getRepository(Team).find({ where: { company_id: company.id } })).toMatchObject([{ code: 'A' }]);
    const sub = await h.db.getRepository(Subscription).findOneOrFail({ where: { company_id: company.id }, relations: ['plan_price'] });
    expect(sub.status).toBe(SubscriptionStatus.TRIALING);
    expect(Number(sub.plan_price.amount)).toBe(199); // cheapest active monthly price of an active plan
    const days = (new Date(sub.trial_ends_at).getTime() - Date.now()) / 864e5;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.001); // the column keeps whole seconds, rounded
  });

  it('the owner signs in afterwards with the phone, typed any common way', async () => {
    const res = await h.http().post('/api/auth/login').send({ phone: '+20 101 234 5678', password: 'Nour#Kitchens1' });
    expect(res.status).toBe(200);
  });

  it('a taken email or phone is refused in Arabic, and nothing is half-made', async () => {
    const companies = await h.db.getRepository(Company).count();
    const users = await h.db.getRepository(User).count();
    const e = await signup({ phone: '01099999999', email: 'owner@NOUR.test' });
    expect(e.status).toBe(409);
    expect(e.body).toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(e.body.message).toMatch(/الإيميل/);
    const p = await signup({ email: 'other@nour.test', phone: '+201012345678' });
    expect(p.status).toBe(409);
    expect(p.body).toMatchObject({ code: 'PHONE_TAKEN' });
    expect(await h.db.getRepository(Company).count()).toBe(companies);
    expect(await h.db.getRepository(User).count()).toBe(users);
  });

  it('refuses bad input: unknown industry, short password, password = phone, bad phone, missing names', async () => {
    const fresh = (over: Record<string, unknown>) => signup({ email: `x${Math.random().toString(36).slice(2, 8)}@nour.test`, phone: '01155555555', ...over });
    expect((await fresh({ industry: 'pharma' })).status).toBe(400);
    expect((await fresh({ password: 'short' })).status).toBe(400);
    const same = await fresh({ password: '01155555555' });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe('WEAK_PASSWORD');
    const bad = await fresh({ phone: '12' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_PHONE');
    expect((await fresh({ company_name: ' ' })).status).toBe(400);
    expect((await fresh({ company_id: 'x' })).status).toBe(400); // nothing else is accepted
  });

  it('with TRIAL_DAYS=0 the company starts without a subscription (it lands on billing)', async () => {
    process.env.TRIAL_DAYS = '0';
    const res = await signup({ email: 'notrial@nour.test', phone: '01177777777', company_name: 'بدون تجربة' });
    expect(res.status).toBe(201);
    const me = (await h.http().get('/api/auth/me').set('Cookie', cookieOf(res))).body;
    expect(me.entitlement.state).toBe('none');
    expect(me.entitlement.allowed.billing).toBe(true);
    expect(await h.db.getRepository(Subscription).count({ where: { company_id: me.company_id } })).toBe(0);
  });
});
