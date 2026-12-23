/**
 * Each version of a person (v1, v2…) is a lead of its own: a rep's call with the number is filed under the version that
 * rep holds, never under a colleague's newer version (which carries the number in lead_phones), so «افتح الليد» from the
 * call log opens the rep's own lead (lead-for-call.ts; the person's rule 2026-12-21).
 * A new version is nobody's: it waits in the pool like any new lead (lead-returns.ts; the person's rule 2026-12-23).
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { CompanySetting } from '../../src/modules/company-settings/entities/company-setting.entity';
import { CallLogEntry } from '../../src/domain/history/call-log-entry.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';
import { makeVersion, recordReturn } from '../../src/features/leads/lead-returns';

const DAY = 864e5;

describe('Calls on a person in several versions', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const PHONE = '01023000001';
  let deviceSeq = 9000;
  const repo = (e: any) => h.db.getRepository(e);
  const sync = (who: string) =>
    h.post(who, '/mobile/call-log/sync', {
      entries: [{ deviceCallId: ++deviceSeq, phoneNumber: PHONE, direction: 'outbound', durationSeconds: 20, occurredAt: Date.now() - 5 * 60e3, cachedName: null, phoneAccountId: null }],
    });
  const lastCallOf = async (who: string) => (await repo(CallLogEntry).find({ where: { user_id: ids[who] }, order: { id: 'DESC' }, take: 1 }))[0];

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${Date.now()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const co = (await repo(Company).save(repo(Company).create({ name: 'Versions Co', status: 'active' } as any))) as any;
    await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), status: SubscriptionStatus.ACTIVE, current_period_end: new Date(Date.now() + 30 * DAY) } as any);
    ids.co = co.id;
    for (const k of ['repA', 'repB', 'repC']) {
      ids[k] = (await h.mkUser(k, `ver-${k}@t.test`, co.id, 'sales')).id;
      await h.db.query('UPDATE company_memberships SET created_at = ? WHERE user_id = ?', [new Date(Date.now() - 30 * DAY), ids[k]]);
      h.tokenFor(k, ids[k]);
    }
    const doc = await f.mkDoctor(co.id, 'Dr V');
    const c1 = await f.mkCampaign(co.id, doc, 'Camp 1');
    const c2 = await f.mkCampaign(co.id, doc, 'Camp 2');
    const now = new Date(Date.now() - 3600e3);
    const v1 = await f.mkLead(co.id, c1, 'Client', { phone: PHONE, owner_user_id: ids.repA, claimed_at: now, first_claimed_at: now });
    ids.v1 = Number(v1.id);
    // registered again in another campaign; rep B pulled the new version (the number now points at it)
    ids.v2 = await makeVersion(h.db, { companyId: co.id, fromLeadId: ids.v1, campaignId: c2, doctorId: null, serviceId: null, source: 'sheet', registeredAt: new Date(), ownerUserId: ids.repB });
  });
  afterAll(async () => { await h.app?.close(); });

  it('the number now sits on the newest version', async () => {
    const [p] = await h.db.query('SELECT lead_id FROM lead_phones WHERE company_id = ? AND phone_key = ?', [ids.co, PHONE]);
    expect(Number(p.lead_id)).toBe(ids.v2);
  });

  it('a call by the rep of v1 is filed under v1, and v1 opens for them', async () => {
    expect((await sync('repA')).status).toBe(200);
    expect(Number((await lastCallOf('repA')).lead_id)).toBe(ids.v1);
    const open = await h.get('repA', `/mobile/leads/${ids.v1}`);
    expect(open.status).toBe(200);
    expect(open.body.lead.id).toBe(ids.v1);
  });

  it('a call by the rep of v2 is filed under v2', async () => {
    await sync('repB');
    expect(Number((await lastCallOf('repB')).lead_id)).toBe(ids.v2);
  });

  it('a rep holding no version gets the one someone holds, the newest first', async () => {
    await sync('repC');
    expect(Number((await lastCallOf('repC')).lead_id)).toBe(ids.v2);
  });

  it('booked with rep A and registered again: v2 waits in the pool as a new lead, and whoever pulls first takes it', async () => {
    const doc = await f.mkDoctor(ids.co, 'Dr W');
    const camp = await f.mkCampaign(ids.co, doc, 'Camp W');
    await f.link(ids.co, ids.repA, doc, 'primary');
    await f.link(ids.co, ids.repC, doc, 'primary');
    for (const [key, value] of [['claim_open_hour', '0'], ['claim_close_hour', '24']]) await repo(CompanySetting).save({ company_id: ids.co, key, value } as any);
    const at = new Date(Date.now() - 2 * DAY);
    const v1 = await f.mkLead(ids.co, camp, 'Booked', { status: 'booked', owner_user_id: ids.repA, claimed_at: at, first_claimed_at: at, created_at: at });
    await f.mkResult(ids.co, Number(v1.id), ids.repA, 'booked', at);
    await repo(Booking).save({ company_id: ids.co, lead_id: Number(v1.id), booked_by_user_id: ids.repA, reminder_owner_user_id: ids.repA, contacted_at: at, scheduled_for: new Date(Date.now() + DAY), status: 'scheduled' } as any);

    const action = await h.db.transaction((em: any) =>
      recordReturn(em, { companyId: ids.co, leadId: Number(v1.id), campaignId: camp, doctorId: doc, serviceId: null, source: 'public_form', registeredAt: new Date() }));
    expect(action).toBe('version');
    const [v2] = await h.db.query('SELECT * FROM leads WHERE company_id = ? AND root_lead_id = ?', [ids.co, v1.id]);
    expect(v2).toMatchObject({ status: 'new', owner_user_id: null, claimed_at: null, first_claimed_at: null, version: 2 });
    expect(v2.notes).toContain('محجوز بالفعل');
    // the rep of the booking keeps v1 and has no part in v2
    expect((await h.get('repA', '/mobile/my/claim-status')).body.totalAvailable).toBe(1);

    expect((await h.post('repC', '/mobile/my/claim', { count: 5 })).body).toMatchObject({ claimed: 1 });
    const owners = await h.db.query('SELECT version, owner_user_id AS owner, status FROM leads WHERE company_id = ? AND (id = ? OR root_lead_id = ?) ORDER BY version', [ids.co, v1.id, v1.id]);
    expect(owners.map((x: any) => [Number(x.version), x.owner, x.status])).toEqual([[1, ids.repA, 'booked'], [2, ids.repC, 'new']]);
  });
});
