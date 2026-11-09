/**
 * Where a company sends a manual payment (GET /billing/payment-methods), read from the environment, and the dates
 * in API responses (they used to arrive as {} after the sensitive-data interceptor rebuilt every object).
 */
import { bootstrap } from './harness';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';

describe('Billing: payment methods and dates', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Pay A');
    const X = await h.mkCompany('Pay Expired');
    await h.subscribe(A.id);
    await h.db.getRepository(Subscription).save({ company_id: X.id, plan_price_id: (await h.subscribe(A.id)).plan_price_id, status: SubscriptionStatus.EXPIRED, starts_at: new Date(Date.now() - 60 * 864e5), current_period_end: new Date(Date.now() - 30 * 864e5) } as any);
    Object.assign(ids, { A: A.id, X: X.id });
    for (const r of ['owner', 'admin', 'sales']) {
      ids[`${r}_A`] = (await h.mkUser(r, `${r}-a@pay.test`, A.id, r)).id;
      h.tokenFor(`${r}_A`, ids[`${r}_A`]);
    }
    ids.owner_X = (await h.mkUser('owner', 'owner-x@pay.test', X.id, 'owner')).id;
    h.tokenFor('owner_X', ids.owner_X);
  });
  afterAll(async () => {
    delete process.env.INSTAPAY_ADDRESS;
    delete process.env.INSTAPAY_ACCOUNT_NAME;
    delete process.env.INSTAPAY_LINK;
    delete process.env.BILLING_SUPPORT_WHATSAPP;
    await h.app?.close();
  });

  it('with nothing configured, there is no address to show (the page asks the customer to contact support)', async () => {
    const res = await h.get('owner_A', '/billing/payment-methods');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ instapay: null, support_whatsapp: null });
  });

  it('shows the configured InstaPay address, account name and support number, trimmed', async () => {
    process.env.INSTAPAY_ADDRESS = '  leadtodoctor@instapay ';
    process.env.INSTAPAY_ACCOUNT_NAME = 'Lead to Doctor';
    process.env.BILLING_SUPPORT_WHATSAPP = '+201000000000';
    const res = await h.get('owner_A', '/billing/payment-methods');
    expect(res.body).toMatchObject({ instapay: { address: 'leadtodoctor@instapay', url: null, account_name: 'Lead to Doctor' }, support_whatsapp: '+201000000000' });
  });

  it('offers the INSTAPAY_LINK as the transfer button, but only if it is a real http(s) link', async () => {
    process.env.INSTAPAY_ADDRESS = 'leadtodoctor@instapay';
    process.env.INSTAPAY_LINK = 'https://ipn.eg/S/leadtodoctor/instapay/abc';
    expect((await h.get('owner_A', '/billing/payment-methods')).body.instapay).toMatchObject({ address: 'leadtodoctor@instapay', url: 'https://ipn.eg/S/leadtodoctor/instapay/abc' });
    process.env.INSTAPAY_LINK = 'javascript:alert(1)';
    expect((await h.get('owner_A', '/billing/payment-methods')).body.instapay.url).toBeNull();
    delete process.env.INSTAPAY_ADDRESS;
    process.env.INSTAPAY_LINK = 'https://ipn.eg/S/leadtodoctor/instapay/abc';
    expect((await h.get('owner_A', '/billing/payment-methods')).body.instapay).toMatchObject({ address: null, url: 'https://ipn.eg/S/leadtodoctor/instapay/abc' });
  });

  it('is open to a lapsed company (it has to pay) but only to those who may see billing', async () => {
    expect((await h.get('owner_X', '/billing/payment-methods')).status).toBe(200);
    expect((await h.get('sales_A', '/billing/payment-methods')).status).toBe(403);
    expect((await h.get('admin_A', '/billing/payment-methods')).status).toBe(403);
  });

  it('dates arrive as ISO strings, not {}', async () => {
    const status = (await h.get('owner_A', '/subscriptions/status')).body;
    expect(typeof status.current_period_end).toBe('string');
    expect(Number.isNaN(Date.parse(status.current_period_end))).toBe(false);
    const subs = (await h.get('owner_A', '/subscriptions')).body;
    expect(typeof subs[0].created_at).toBe('string');
  });
});
