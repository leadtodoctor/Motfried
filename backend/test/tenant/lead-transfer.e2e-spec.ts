/**
 * «نقل» (the person's rule 2026-12-28): the rep holding a lead hands it to a call center colleague of the same company,
 * with its booking's reminder call and its promised calls. A colleague's lead opened from the call log says whose it is
 * instead of «لم يعد هذا الليد في قائمتك», and the call log names the colleague.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;

describe('Handing a lead to a colleague («نقل»)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const PHONE = '01024000001';
  const repo = (e: any) => h.db.getRepository(e);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${Date.now()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const mkCo = async (name: string) => {
      const co = (await repo(Company).save(repo(Company).create({ name, status: 'active' } as any))) as any;
      await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), status: SubscriptionStatus.ACTIVE, current_period_end: new Date(Date.now() + 30 * DAY) } as any);
      return co;
    };
    const co = await mkCo('Transfer Co');
    const other = await mkCo('Other Co');
    ids.co = co.id;
    for (const [k, c] of [['hanan', co], ['shorouq', co], ['stopped', co], ['outsider', other]] as const) {
      ids[k] = (await h.mkUser(k, `tr-${k}@t.test`, c.id, 'sales')).id;
      await h.db.query('UPDATE company_memberships SET created_at = ? WHERE user_id = ?', [new Date(Date.now() - 30 * DAY), ids[k]]);
      h.tokenFor(k, ids[k]);
    }
    await h.db.query("UPDATE company_memberships SET status = 'inactive' WHERE user_id = ?", [ids.stopped]);
    const doc = await f.mkDoctor(co.id, 'Dr T');
    const camp = await f.mkCampaign(co.id, doc, 'Camp T');
    const then = new Date(Date.now() - 5 * DAY);
    const lead = await f.mkLead(co.id, camp, 'Dr:Esraa', { phone: PHONE, status: 'follow_up', owner_user_id: ids.hanan, claimed_at: then, first_claimed_at: then });
    ids.lead = Number(lead.id);
  });
  afterAll(async () => { await h.app?.close(); });

  it('a colleague\'s lead, opened from the call log, says whose it is', async () => {
    await h.post('shorouq', '/mobile/call-log/sync', {
      entries: [{ deviceCallId: 7001, phoneNumber: PHONE, direction: 'inbound', durationSeconds: 27, occurredAt: Date.now() - 10 * 60e3, cachedName: null, phoneAccountId: null }],
    });
    const recent = await h.get('shorouq', '/mobile/call-log/recent');
    expect(recent.body.entries[0]).toMatchObject({ leadId: ids.lead, leadMine: false, leadOwnerName: 'hanan' });
    const open = await h.get('shorouq', `/mobile/leads/${ids.lead}`);
    expect(open.status).toBe(404);
    expect(open.body).toMatchObject({ code: 'HELD_BY_COLLEAGUE', ownerName: 'hanan' });
    expect(open.body.error).toContain('مع hanan');
  });

  it('lists the call center colleagues of the company only, active, never the rep', async () => {
    const res = await h.get('hanan', `/mobile/leads/${ids.lead}/transfer-targets`);
    expect(res.status).toBe(200);
    expect(res.body.reps.map((r: any) => r.id)).toEqual([ids.shorouq]);
    expect((await h.get('shorouq', `/mobile/leads/${ids.lead}/transfer-targets`)).status).toBe(404); // not hers
  });

  it('refuses a colleague of another company, a stopped one, or no one', async () => {
    for (const to of [ids.outsider, ids.stopped]) expect((await h.post('hanan', `/mobile/leads/${ids.lead}/transfer`, { toUserId: to })).status).toBe(400);
    expect((await h.post('hanan', `/mobile/leads/${ids.lead}/transfer`, {})).status).toBe(400);
    expect((await h.post('shorouq', `/mobile/leads/${ids.lead}/transfer`, { toUserId: ids.hanan })).status).toBe(404); // not hers to hand
  });

  it('hands the lead over, with its promised calls, and it opens for the receiver', async () => {
    await h.db.query('INSERT INTO reminders (company_id, lead_id, user_id, remind_at) VALUES (?,?,?,?)', [ids.co, ids.lead, ids.hanan, new Date(Date.now() + DAY)]).catch(() => undefined);
    const res = await h.post('hanan', `/mobile/leads/${ids.lead}/transfer`, { toUserId: ids.shorouq });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, toUserId: ids.shorouq, toName: 'shorouq' });
    const lead = await repo(Lead).findOneBy({ id: ids.lead });
    expect(lead.owner_user_id).toBe(ids.shorouq);
    expect(new Date(lead.first_claimed_at).getTime()).toBeLessThan(Date.now() - 4 * DAY); // the first pull is kept
    const [h1] = await h.db.query('SELECT from_user_id, to_user_id, reason FROM lead_handovers WHERE lead_id = ? ORDER BY id DESC LIMIT 1', [ids.lead]);
    expect(h1).toMatchObject({ from_user_id: ids.hanan, to_user_id: ids.shorouq, reason: 'rep_transfer' });
    const reminders: any[] = await h.db.query('SELECT user_id FROM reminders WHERE lead_id = ?', [ids.lead]);
    for (const r of reminders) expect(r.user_id).toBe(ids.shorouq);
    expect((await h.get('shorouq', `/mobile/leads/${ids.lead}`)).status).toBe(200);
    expect((await h.get('hanan', `/mobile/leads/${ids.lead}`)).status).toBe(404);
    const recent = await h.get('shorouq', '/mobile/call-log/recent');
    expect(recent.body.entries[0]).toMatchObject({ leadMine: true, leadOwnerName: null });
  });
});
