/**
 * Mobile lead read endpoints (/api/mobile): GET /leads, /leads/:id, /leads/history, /leads/:id/activity, /my/doctors,
 * /services, on the unified lead model (leads + lead_phones; a lead's id is the integer the app already uses).
 * Wire shape = the legacy backend's, so the Android parsers keep working unchanged.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const hours = (h: number) => new Date(Date.now() - h * 3600e3);
const days = (d: number) => new Date(Date.now() - d * DAY);

describe('Mobile lead reads (/api/mobile)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const mob: Record<string, number> = {}; // lead ids by label (the app's integer ids are the lead ids)
  let seq = 0;
  const n = () => `${Date.now()}${++seq}`;

  const get = (who: string, url: string) => h.get(who, `/mobile${url}`);
  const repo = (e: any) => h.db.getRepository(e);

  const mkContact = async (label: string, company_id: string, campaign_id: number, extra: any) => {
    const l = await f.mkLead(company_id, campaign_id, label, extra);
    ids[label] = Number(l.id);
    mob[label] = Number(l.id);
    return l;
  };
  const result = (label: string, user: string, outcome: string, at: Date, kind = 'lead', company = ids.A) => f.mkResult(company, ids[label], ids[user], outcome, at, kind);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${n()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const mkCo = async (name: string, sub: any) => {
      const co = await repo(Company).save(repo(Company).create({ name, status: 'active' } as any)) as any;
      if (sub) await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), ...sub } as any);
      return co;
    };
    const active = { status: SubscriptionStatus.ACTIVE, current_period_end: new Date(Date.now() + 30 * DAY) };
    const A = await mkCo('ML A', active);
    const B = await mkCo('ML B', active);
    const X = await mkCo('ML Expired', { status: SubscriptionStatus.EXPIRED, current_period_end: days(40) });
    Object.assign(ids, { A: A.id, B: B.id, X: X.id });
    ids.repA1 = (await h.mkUser('Rep A1', 'ml-a1@t.test', A.id, 'sales')).id;
    ids.repA2 = (await h.mkUser('Rep A2', 'ml-a2@t.test', A.id, 'sales')).id;
    ids.ceoA = (await h.mkUser('CEO A', 'ml-owner@t.test', A.id, 'owner')).id;
    ids.repB = (await h.mkUser('Rep B', 'ml-b@t.test', B.id, 'sales')).id;
    ids.repX = (await h.mkUser('Rep X', 'ml-x@t.test', X.id, 'sales')).id;
    for (const k of ['repA1', 'repA2', 'ceoA', 'repB', 'repX']) h.tokenFor(k, ids[k]);

    mob.docA1 = ids.docA1 = await f.mkDoctor(A.id, 'د. أحمد');
    mob.docA2 = ids.docA2 = await f.mkDoctor(A.id, 'د. سارة');
    mob.docB = ids.docB = await f.mkDoctor(B.id, 'Dr B');
    await f.link(A.id, ids.repA1, ids.docA2, 'secondary');
    await f.link(A.id, ids.repA1, ids.docA1, 'primary');

    ids.srcA = await f.mkCampaign(A.id, ids.docA1, 'Campaign A');
    ids.srcB = await f.mkCampaign(B.id, ids.docB, 'Campaign B');
    mob.svcA1 = ids.svcA1 = await f.mkService(A.id, 'تقويم');
    await f.mkService(A.id, 'Old service', false);
    await f.mkService(B.id, 'B service');

    const claimed = hours(2);
    await mkContact('c1', A.id, ids.srcA, { owner_user_id: ids.repA1, claimed_at: claimed, first_claimed_at: claimed, status: 'new', service_id: ids.svcA1, notes: 'ملاحظة', alt_name: 'أخوه', alt_phone: '01012345678', whatsapp_phone: '01098765432', whatsapp_count: 1, whatsapp_sent_at: hours(1), created_at: days(1) });
    await mkContact('c2', A.id, ids.srcA, { owner_user_id: ids.repA1, claimed_at: claimed, first_claimed_at: claimed, status: 'no_answer', created_at: days(2) });
    await mkContact('c3', A.id, ids.srcA, { owner_user_id: ids.repA1, claimed_at: days(3), first_claimed_at: days(3), status: 'not_interested', created_at: days(4) });
    await mkContact('عبدالله سيد', A.id, ids.srcA, { owner_user_id: ids.repA1, claimed_at: days(20), first_claimed_at: days(20), status: 'unreachable', created_at: days(21) });
    ids.c4 = ids['عبدالله سيد']; mob.c4 = mob['عبدالله سيد'];
    await mkContact('هبة محمد', A.id, ids.srcA, { owner_user_id: ids.repA1, claimed_at: null, status: 'new', created_at: days(1) });
    ids.c5 = ids['هبة محمد']; mob.c5 = mob['هبة محمد'];
    await mkContact('أحمد علي', A.id, ids.srcA, { owner_user_id: ids.repA2, claimed_at: claimed, first_claimed_at: claimed, status: 'no_answer', created_at: days(1) });
    ids.c6 = ids['أحمد علي']; mob.c6 = mob['أحمد علي'];
    await mkContact('Secret B Lead', B.id, ids.srcB, { owner_user_id: ids.repB, claimed_at: claimed, first_claimed_at: claimed, status: 'new', created_at: days(1) });
    ids.c7 = ids['Secret B Lead']; mob.c7 = mob['Secret B Lead'];
    await mkContact('Colleague Old', A.id, ids.srcA, { owner_user_id: ids.repA2, claimed_at: days(30), first_claimed_at: days(30), status: 'not_interested', created_at: days(31) });
    ids.c8 = ids['Colleague Old']; mob.c8 = mob['Colleague Old'];

    // c2: two calls today (quota spent); c6 belongs to rep A2; c4 and c8 were called by rep A1 (c8 is now rep A2's)
    await result('c2', 'repA1', 'no_answer', hours(1.5));
    await result('c2', 'repA1', 'no_answer', hours(1));
    await result('c4', 'repA1', 'unreachable', hours(0.4)); // finished and called today: in today's record, not on the list
    await result('c6', 'repA2', 'no_answer', hours(1));
    await result('c8', 'repA1', 'not_interested', days(30));
    await result('c1', 'repA1', 'follow_up', hours(0.5), 'manual');
    // another company's activity, identical shape, must never be visible
    await result('c7', 'repB', 'no_answer', hours(1), 'lead', B.id);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('GET /leads', () => {
    it("returns the rep's claimed, still-relevant leads in the legacy shape", async () => {
      const res = await get('repA1', '/leads');
      expect(res.status).toBe(200);
      const leads: any[] = res.body.leads;
      // c2's calls today are used up: it stays with its rep, below the ones owed a call, until the working hours end
      expect(leads.map((l) => l.id)).toEqual([mob.c1, mob.c2]);
      const c1 = leads.find((l) => l.id === mob.c1);
      expect(c1).toMatchObject({
        id: mob.c1, name: 'c1', status: 'new', whatsappPhone: '01098765432', whatsappCount: 1, notes: 'ملاحظة',
        altName: 'أخوه', altPhone: '01012345678', doctorId: mob.docA1, doctorName: 'د. أحمد', serviceName: 'تقويم',
        activeBookingId: null, activeBookingAt: null, caseName: null, callCount: 0,
        attemptsToday: 0, attemptsTotal: 0, attemptDays: 0, maxAttempts: 4,
        nextAction: { action: 'call', label: 'اتصل', callsLeftToday: 2, dayIndex: 0 },
      });
      expect(typeof c1.phone).toBe('string');
      expect(c1.claimed_at).toMatch(STAMP);
      expect(c1.whatsapp_sent_at).toMatch(STAMP);
      expect(Number.isInteger(c1.id)).toBe(true);
      expect(Object.keys(c1)).not.toContain('company_id'); // no tenant internals on the wire
    });

    it('derives attempts and the next action from call history', async () => {
      const c2 = (await get('repA1', `/leads/${mob.c2}`)).body.lead;
      expect(c2).toMatchObject({ attemptsToday: 2, attemptsTotal: 2, attemptDays: 1, callCount: 2, outcomeCount: 2 });
      expect(c2.nextAction.action).toBe('wait_tomorrow');
      const c1 = (await get('repA1', '/leads')).body.leads.find((l: any) => l.id === mob.c1);
      expect(c1.callCount).toBe(0); // a manual outcome is not a call
    });

    it('keeps no finished lead past the day it was worked; unclaimed leads are not listed', async () => {
      const list = (await get('repA1', '/leads')).body.leads;
      expect(list.some((l: any) => l.id === mob.c3)).toBe(false); // closed 3 days ago
      expect(list.some((l: any) => l.id === mob.c4)).toBe(false); // closed long ago
      expect(list.some((l: any) => l.id === mob.c5)).toBe(false); // assigned but never claimed
    });

    it('lists the leads owed a call first, whichever way the rep sorts', async () => {
      // c2 is the older one, but it already has its two calls today
      for (const url of ['/leads', '/leads?order=newest']) {
        const order = (await get('repA1', url)).body.leads.map((l: any) => l.id);
        expect(order).toEqual([mob.c1, mob.c2]);
      }
    });

    it('a lead of another company is never listed or reachable, whatever id the app sends', async () => {
      const ids1 = (await get('repA1', '/leads')).body.leads.map((l: any) => l.id);
      expect(ids1).not.toContain(mob.c7);
      expect((await get('repA1', `/leads/${mob.c7}`)).status).toBe(404);
      expect((await get('repA1', `/leads/${mob.c7}/activity`)).status).toBe(404);
      const search = await get('repA1', `/leads/history?q=${encodeURIComponent('Secret B')}`);
      expect(search.body.leads).toEqual([]);
    });

    it('each rep sees only their own; a colleague, a manager and another company see none of them', async () => {
      const a2 = (await get('repA2', '/leads')).body.leads.map((l: any) => l.id);
      expect(a2).toEqual([mob.c6]);
      expect((await get('repB', '/leads')).body.leads.map((l: any) => l.id)).toEqual([mob.c7]);
      expect((await get('ceoA', '/leads')).body.leads).toEqual([]);
    });
  });

  describe('GET /leads/:id', () => {
    it('returns one of my leads as {lead}', async () => {
      const res = await get('repA1', `/leads/${mob.c1}`);
      expect(res.status).toBe(200);
      expect(res.body.lead).toMatchObject({ id: mob.c1, name: 'c1', nextAction: { action: 'call' } });
    });

    it("404 naming the colleague who holds it, for a colleague's lead (2026-12-28)", async () => {
      const res = await get('repA1', `/leads/${mob.c6}`);
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'HELD_BY_COLLEAGUE', ownerName: 'Rep A2' });
      expect(res.body.error).toContain('مع Rep A2');
    });

    it.each([["another company's lead", 'c7'], ['an unknown id', null]])('404 with the legacy message for %s', async (_n, label) => {
      const res = await get('repA1', `/leads/${label ? mob[label] : 999999}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('لم يعد هذا الليد في قائمتك');
      expect(JSON.stringify(res.body)).not.toContain('Secret B Lead');
    });

    it('a non-numeric id is a clean 4xx with an error message', async () => {
      const res = await get('repA1', '/leads/abc');
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(typeof res.body.error).toBe('string');
    });
  });

  describe('GET /leads/history', () => {
    it("without a query: only the leads the rep called today, with their status", async () => {
      const res = await get('repA1', '/leads/history');
      expect(res.status).toBe(200);
      expect(res.body.leads.map((l: any) => l.id).sort()).toEqual([mob.c1, mob.c2, mob.c4].sort());
      expect(res.body.leads.map((l: any) => l.id)).not.toContain(mob.c8); // called 30 days ago
      expect(res.body).toMatchObject({ page: 1, pageSize: 50, total: 3, hasMore: false, q: null });
      expect(res.body.leads.find((l: any) => l.id === mob.c4)).toMatchObject({ mine: true, ownerName: 'Rep A1', status: 'unreachable' });
    });

    it('clamps the page size and treats junk paging as defaults', async () => {
      expect((await get('repA1', '/leads/history?pageSize=100000')).body.pageSize).toBe(200);
      expect((await get('repA1', '/leads/history?pageSize=0')).body.pageSize).toBe(50);
      expect((await get('repA1', '/leads/history?page=abc&pageSize=xyz')).body).toMatchObject({ page: 1, pageSize: 50 });
    });

    it("with a query: narrows today's calls only; an older call is never found", async () => {
      const old = await get('repA1', `/leads/history?q=${encodeURIComponent('Colleague')}`);
      expect(old.body.leads).toEqual([]); // rep A1 called it 30 days ago
      expect(old.body.q).toBe('Colleague');
      const today = await get('repA1', `/leads/history?q=${encodeURIComponent('c2')}`);
      expect(today.body.leads.map((l: any) => l.id)).toContain(mob.c2); // the digit 2 also matches another number called today
    });

    it.each([
      ['عبد الله سيد', 'c4'], // typed with a space
      ['عبدالله', 'c4'],
      ['احمد', 'c6'], // plain alef for أ ... but c6 belongs to rep A2 and was never touched by rep A1
    ])('searches Arabic the way people type it: %s', async (q, label) => {
      const res = await get('repA1', `/leads/history?q=${encodeURIComponent(q)}`);
      const found = res.body.leads.map((l: any) => l.id);
      if (label === 'c6') expect(found).not.toContain(mob.c6);
      else expect(found).toContain(mob[label]);
    });

    it('searches by phone digits in any of the three numbers', async () => {
      const byAlt = await get('repA1', '/leads/history?q=01012345678');
      expect(byAlt.body.leads.map((l: any) => l.id)).toContain(mob.c1);
      const byWa = await get('repA1', '/leads/history?q=98765432');
      expect(byWa.body.leads.map((l: any) => l.id)).toContain(mob.c1);
    });

    it("never searches into another company or a colleague's untouched leads", async () => {
      for (const q of ['Secret', 'B Lead', 'أحمد علي']) {
        const res = await get('repA1', `/leads/history?q=${encodeURIComponent(q)}`);
        expect(JSON.stringify(res.body)).not.toContain('Secret B Lead');
        expect(res.body.leads.map((l: any) => l.id)).not.toContain(mob.c7);
        expect(res.body.leads.map((l: any) => l.id)).not.toContain(mob.c6);
      }
      const b = await get('repB', `/leads/history?q=${encodeURIComponent('عبدالله')}`); // a name that exists only in company A
      expect(b.body.leads).toEqual([]);
      const byDigits = await get('repB', `/leads/history?q=${encodeURIComponent('0105')}`); // digits of company A's numbers
      expect(byDigits.body.leads.map((l: any) => l.id)).toEqual([mob.c7]); // only B's own lead
    });
  });

  describe('GET /leads/:id/activity', () => {
    it("builds the lead's story from calls, the WhatsApp and the written contact", async () => {
      await repo(Lead).update(ids.c2, { client_contact_at: hours(0.2), client_contact_via: 'whatsapp', client_contact_note: 'رد على الرسالة', whatsapp_sent_at: hours(0.9) } as any);
      const res = await get('repA1', `/leads/${mob.c2}/activity`);
      expect(res.status).toBe(200);
      const { events, phoneCalls, counts } = res.body;
      expect(events.map((e: any) => e.type)).toEqual(['call', 'call', 'whatsapp', 'written_contact']);
      expect(events[0]).toMatchObject({ label: 'لم يرد', repName: 'Rep A1' });
      expect(events[0].time).toMatch(STAMP);
      expect(events[2]).toMatchObject({ label: 'أُرسلت رسالة واتساب', repName: null });
      expect(events[3].label).toBe('العميل رد على واتساب — رد على الرسالة');
      expect(phoneCalls).toEqual([]);
      expect(counts.outcomes).toBe(2);
    });

    it('a manual outcome is a status update, not a call', async () => {
      const res = await get('repA1', `/leads/${mob.c1}/activity`);
      expect(res.body.events.some((e: any) => e.type === 'status_update' && e.label === 'متابعة لاحقة')).toBe(true);
    });

    it("404 for a colleague's or another company's lead", async () => {
      expect((await get('repA1', `/leads/${mob.c6}/activity`)).status).toBe(404);
      const other = await get('repA1', `/leads/${mob.c7}/activity`);
      expect(other.status).toBe(404);
      expect(JSON.stringify(other.body)).not.toMatch(/Rep B|Secret/);
    });
  });

  describe('GET /my/doctors and /services', () => {
    it('lists my doctors in slot order, never another company\'s', async () => {
      const res = await get('repA1', '/my/doctors');
      expect(res.status).toBe(200);
      expect(res.body.doctors).toEqual([
        { id: mob.docA1, name: 'د. أحمد' },
        { id: mob.docA2, name: 'د. سارة' },
      ]);
      expect(JSON.stringify(res.body)).not.toContain('Dr B');
      expect((await get('repA2', '/my/doctors')).body.doctors).toEqual([]);
    });

    it("lists only my company's active services, with integer ids", async () => {
      const res = await get('repA1', '/services');
      expect(res.status).toBe(200);
      expect(res.body.services).toEqual([{ id: mob.svcA1, name: 'تقويم' }]);
      const b = await get('repB', '/services');
      expect(b.body.services.map((s: any) => s.name)).toEqual(['B service']);
    });
  });

  describe('subscription and auth rules apply', () => {
    it('an expired company gets the legacy-shaped 402 on every read', async () => {
      for (const url of ['/leads', `/leads/${mob.c1}`, '/leads/history', '/my/doctors', '/services']) {
        const res = await get('repX', url);
        expect(res.status).toBe(402);
        expect(res.body.code).toBe('SUBSCRIPTION_EXPIRED');
        expect(typeof res.body.error).toBe('string');
      }
    });

    it('needs a valid token', async () => {
      for (const url of ['/leads', '/leads/history', '/my/doctors', '/services']) {
        expect((await h.http().get(`/api/mobile${url}`)).status).toBe(401);
      }
    });
  });

  describe('timestamps are UTC text, independent of the server timezone', () => {
    it('writes and reads back the same instant and emits the legacy "YYYY-MM-DD HH:MM:SS" UTC text', async () => {
      const instant = new Date('2026-08-23T06:00:00Z');
      await repo(Lead).update(ids.c1, { claimed_at: instant } as any);
      const stored = await repo(Lead).findOneByOrFail({ id: ids.c1 });
      expect(stored.claimed_at!.getTime()).toBe(instant.getTime());
      const res = await get('repA1', `/leads/${mob.c1}`);
      expect(res.body.lead.claimed_at).toBe('2026-08-23 06:00:00');
    });
  });
});
