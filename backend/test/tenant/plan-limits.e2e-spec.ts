/** The plan's caps (max_users, max_doctors, max_campaigns, max_sheet_links) are enforced by the server, not only shown. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice } from '../../src/modules/plan-prices/entities/plan-price.entity';
import { Subscription } from '../../src/modules/subscriptions/entities/subscription.entity';
import { SheetSource } from '../../src/features/uploads/sheet-source';

const URL1 = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0';
const sheet = (label: string) => ({ sheetUrl: URL1, label, columns: { phone: 'الرقم', name: 'الاسم' } });

describe('Plan limits', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};

  /** Sets the caps on the plan of company A's subscription. */
  const caps = async (features: Record<string, unknown>) => {
    const sub = await h.db.getRepository(Subscription).findOneByOrFail({ id: ids.sub });
    const price = await h.db.getRepository(PlanPrice).findOneByOrFail({ id: sub.plan_price_id });
    await h.db.getRepository(Plan).update(price.plan_id, { features } as any);
  };
  const refused = (res: any) => {
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PLAN_LIMIT_REACHED');
    expect(res.body.message).toMatch(/الأقصى|لا تشمل/);
  };

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    jest.spyOn(h.app.get(SheetSource, { strict: false }), 'fetch').mockImplementation(async () => Buffer.from('الاسم,الرقم\nأحمد,01011110001\n', 'utf8'));
    const A = await h.mkCompany('Lim A');
    ids.A = A.id;
    ids.sub = (await h.subscribe(A.id)).id;
    ids.owner = (await h.mkUser('owner', 'owner@lim.test', A.id, 'owner')).id;
    h.tokenFor('owner', ids.owner);
    ids.admin = (await h.mkUser('padmin', 'padmin@lim.test', null, undefined, 'platform_admin')).id;
    h.tokenFor('padmin', ids.admin);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('accounts (max_users)', () => {
    it('adds accounts up to the cap, then refuses with a clear message', async () => {
      await caps({ max_users: 2 }); // the owner already takes one
      const a = await h.post('owner', '/users', { name: 'rep1', email: 'rep1@lim.test', password: 'Strong#Pass1', role: 'sales' });
      expect(a.status).toBe(201);
      ids.rep1 = a.body.id;
      refused(await h.post('owner', '/users', { name: 'rep2', email: 'rep2@lim.test', password: 'Strong#Pass1', role: 'sales' }));
    });

    it('the usage page counts the same and shows the cap', async () => {
      const res = await h.get('owner', '/company-usage');
      expect(res.status).toBe(200);
      expect(res.body.lines.find((l: any) => l.key === 'users')).toEqual({ key: 'users', used: 2, limit: 2 });
    });

    it('a stopped employee frees the seat; turning them back on needs it again', async () => {
      expect((await h.patch('owner', `/users/${ids.rep1}/status`, { status: 'inactive' })).status).toBe(200);
      expect((await h.get('owner', '/company-usage')).body.lines.find((l: any) => l.key === 'users').used).toBe(1);
      const b = await h.post('owner', '/users', { name: 'rep2', email: 'rep2@lim.test', password: 'Strong#Pass1', role: 'sales' });
      expect(b.status).toBe(201);
      refused(await h.patch('owner', `/users/${ids.rep1}/status`, { status: 'active' }));
      await caps({ max_users: 3 });
      expect((await h.patch('owner', `/users/${ids.rep1}/status`, { status: 'active' })).status).toBe(200);
    });

    it('the platform admin is not held to the cap', async () => {
      await caps({ max_users: 1 });
      const r = await h.post('padmin', '/users', { name: 'sup', email: 'sup@lim.test', password: 'Strong#Pass1', company_id: ids.A, role: 'sales' });
      expect(r.status).toBe(201);
    });
  });

  describe('doctors (max_doctors)', () => {
    it('adds up to the cap; an inactive doctor frees a place and needs it back to be switched on', async () => {
      await caps({ max_doctors: 1 });
      const d1 = await h.post('owner', '/doctors', { name: 'د. واحد' });
      expect(d1.status).toBe(201);
      ids.doc = d1.body.id;
      refused(await h.post('owner', '/doctors', { name: 'د. اتنين' }));
      // adding one already switched off takes no place
      const off = await h.post('owner', '/doctors', { name: 'د. موقوف', active: false });
      expect(off.status).toBe(201);
      refused(await h.patch('owner', `/doctors/${off.body.id}`, { active: true }));
      expect((await h.patch('owner', `/doctors/${ids.doc}`, { active: false })).status).toBe(200);
      expect((await h.patch('owner', `/doctors/${off.body.id}`, { active: true })).status).toBe(200);
      // editing a doctor that is already on is never refused
      expect((await h.patch('owner', `/doctors/${off.body.id}`, { city: 'القاهرة' })).status).toBe(200);
      ids.doc = off.body.id;
    });
  });

  describe('campaigns (max_campaigns)', () => {
    it('counts only the campaigns a company makes; the system ones are never refused', async () => {
      await caps({ max_campaigns: 1 });
      const c1 = await h.post('owner', '/campaigns', { name: 'حملة 1' });
      expect(c1.status).toBe(201);
      ids.camp = c1.body.id;
      refused(await h.post('owner', '/campaigns', { name: 'حملة 2' }));
      refused(await h.post('owner', `/doctors/${ids.doc}/campaigns`, { name: 'حملة دكتور' }));
      // the general pool is plumbing: still made at the cap
      expect((await h.post('owner', '/campaigns/general')).status).toBe(200);
      expect((await h.get('owner', '/company-usage')).body.lines.find((l: any) => l.key === 'campaigns')).toEqual({ key: 'campaigns', used: 1, limit: 1 });
    });
  });

  describe('sheets (max_sheet_links)', () => {
    it('links up to the cap (its automatic campaign is not counted), then refuses', async () => {
      await caps({ max_sheet_links: 1, max_campaigns: 1 });
      const s1 = await h.post('owner', `/doctors/${ids.doc}/sheets`, sheet('شيت 1'));
      expect(s1.status).toBe(201);
      refused(await h.post('owner', `/doctors/${ids.doc}/sheets`, sheet('شيت 2')));
      refused(await h.post('owner', `/campaigns/${ids.camp}/sheets`, sheet('شيت 3')));
      expect((await h.get('owner', '/company-usage')).body.lines.find((l: any) => l.key === 'sheets')).toEqual({ key: 'sheets', used: 1, limit: 1 });
    });
  });

  describe('a plan moved down', () => {
    it('keeps everything the company has, and only stops new ones', async () => {
      await caps({ max_users: 1, max_doctors: 0, max_campaigns: 0, max_sheet_links: 0 });
      expect((await h.get('owner', '/doctors')).status).toBe(200);
      expect((await h.patch('owner', `/doctors/${ids.doc}`, { city: 'الجيزة' })).status).toBe(200);
      refused(await h.post('owner', '/doctors', { name: 'د. جديد' }));
      refused(await h.post('owner', '/users', { name: 'rep9', email: 'rep9@lim.test', password: 'Strong#Pass1', role: 'sales' }));
    });

    it('no limit set means no cap', async () => {
      await caps({});
      expect((await h.post('owner', '/doctors', { name: 'د. بلا حد' })).status).toBe(201);
      expect((await h.get('owner', '/company-usage')).body.lines.every((l: any) => l.limit === null)).toBe(true);
    });
  });
});
