/**
 * The dashboard's leads on the rebuilt schema (the original's /admin/leads): list and filters, counts, manual
 * entry with the one-number-one-lead rule, corrections and hand-overs, deletion only without history, the
 * timeline, and isolation between companies and between teams.
 */
import { bootstrap } from './harness';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { LeadHandover } from '../../src/domain/history/lead-handover.entity';

describe('Leads (dashboard)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  const del = (who: string, url: string) => h.http().delete(`/api${url}`).set(h.as(who));
  const team = async (userKey: string, teamId: number | null) =>
    h.db.getRepository(CompanyMembership).update({ user_id: ids[userKey] }, { team_id: teamId });

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Leads A');
    const B = await h.mkCompany('Leads B');
    const X = await h.mkCompany('Leads Expired');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    await h.db.getRepository(Subscription).save({ company_id: X.id, plan_price_id: (await h.subscribe(A.id)).plan_price_id, status: SubscriptionStatus.EXPIRED, starts_at: new Date(Date.now() - 60 * 864e5), current_period_end: new Date(Date.now() - 30 * 864e5) } as any);
    Object.assign(ids, { A: A.id, B: B.id, X: X.id });
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'admin', 'team_lead', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r, `${r}-${t}@leads.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.sales2_A = (await h.mkUser('sales', 'sales2-a@leads.test', A.id, 'sales')).id;
    ids.owner_X = (await h.mkUser('owner', 'owner-x@leads.test', X.id, 'owner')).id;
    h.tokenFor('owner_X', ids.owner_X);

    // company A: two teams, a unit and a campaign in each
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'أ', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'ب', code: 'B' })).body.id;
    ids.d1 = (await h.post('owner_A', '/doctors', { name: 'د. هبة', team_id: ids.t1 })).body.id;
    ids.d2 = (await h.post('owner_A', '/doctors', { name: 'د. كريم', team_id: ids.t2 })).body.id;
    ids.c1 = (await h.post('owner_A', `/doctors/${ids.d1}/campaigns`, { name: 'فيسبوك' })).body.id;
    ids.c2 = (await h.post('owner_A', `/doctors/${ids.d2}/campaigns`, { name: 'تيك توك' })).body.id;
    await team('team_lead_A', ids.t1);
    await team('sales_A', ids.t1);
    await team('sales2_A', ids.t2);
    const tb = (await h.post('owner_B', '/teams', { name: 'B1', code: 'A' })).body.id;
    const db_ = (await h.post('owner_B', '/doctors', { name: 'Other', team_id: tb })).body.id;
    ids.cB = (await h.post('owner_B', `/doctors/${db_}/campaigns`, { name: 'x' })).body.id;
  });
  afterAll(async () => { await h.app?.close(); });

  it('a manager enters a lead by hand; the number is read in any common shape', async () => {
    const res = await h.post('admin_A', '/leads', { name: 'هبة محمد', phone: '+20 100 123 4567', campaign_id: ids.c1, owner_user_id: ids.sales_A, notes: 'كلّمت بنفسها' });
    expect(res.status).toBe(201);
    ids.l1 = res.body.id;
    const lead = (await h.get('admin_A', `/leads/${ids.l1}`)).body;
    expect(lead).toMatchObject({ name: 'هبة محمد', status: 'new', source: 'manual_admin', owner_user_id: ids.sales_A, campaign_id: ids.c1, doctor_id: ids.d1, campaign_name: 'فيسبوك', owner_name: 'sales' });
    expect(lead.claimed_at).toBeTruthy(); // given to a rep by hand = claimed on the spot
    ids.l2 = (await h.post('owner_A', '/leads', { name: 'كريم علي', phone: '01112223334', campaign_id: ids.c2 })).body.id; // into the pool
    ids.l3 = (await h.post('owner_A', '/leads', { name: 'سارة', phone: '01223334445', whatsapp_phone: '01223334445', campaign_id: ids.c1 })).body.id;
    expect(ids.l3).toBeGreaterThan(0); // the same number as phone and WhatsApp is one number, not a clash
  });

  it('one number, one lead per company: any of the three numbers, in any shape; another company may have it', async () => {
    const dup = await h.post('admin_A', '/leads', { name: 'تاني', phone: '01001234567', campaign_id: ids.c1 });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ code: 'PHONE_TAKEN', existing_lead_id: ids.l1 });
    expect((await h.post('admin_A', '/leads', { name: 'تالت', phone: '01099990000', alt_phone: '0100 123 4567', campaign_id: ids.c1 })).status).toBe(409);
    expect((await h.post('owner_B', '/leads', { name: 'B', phone: '01001234567', campaign_id: ids.cB })).status).toBe(201);
    expect((await h.post('admin_A', '/leads', { name: 'غلط', phone: '123', campaign_id: ids.c1 })).body.code).toBe('INVALID_PHONE');
  });

  it('who may enter leads, and where', async () => {
    expect((await h.post('sales_A', '/leads', { name: 'x', phone: '01055550000', campaign_id: ids.c1 })).status).toBe(403);
    // a team lead (team 1) works inside their own team only
    expect((await h.post('team_lead_A', '/leads', { name: 'ف1', phone: '01055550001', campaign_id: ids.c1 })).status).toBe(201);
    expect((await h.post('team_lead_A', '/leads', { name: 'ف2', phone: '01055550002', campaign_id: ids.c2 })).body.code).toBe('OTHER_TEAM');
    // a rep of another team cannot get a lead of this campaign; another company's campaign does not exist here
    expect((await h.post('admin_A', '/leads', { name: 'y', phone: '01055550003', campaign_id: ids.c1, owner_user_id: ids.sales2_A })).body.code).toBe('OWNER_OTHER_TEAM');
    expect((await h.post('admin_A', '/leads', { name: 'z', phone: '01055550004', campaign_id: ids.cB })).body.code).toBe('CAMPAIGN_NOT_FOUND');
    expect((await h.post('admin_A', '/leads', { name: 'z', phone: '01055550005', campaign_id: ids.c1, owner_user_id: ids.sales_B })).body.code).toBe('OWNER_NOT_FOUND');
  });

  it('the list: newest first, paged with a total, filtered, searched the way people type', async () => {
    const all = (await h.get('admin_A', '/leads')).body;
    expect(all.total).toBe(4);
    expect(all.leads.map((l: any) => l.id)).toEqual([...all.leads.map((l: any) => l.id)].sort((a: number, b: number) => b - a));
    const page = (await h.get('admin_A', '/leads?limit=2&offset=2')).body;
    expect(page).toMatchObject({ total: 4, limit: 2, offset: 2 });
    expect(page.leads).toHaveLength(2);
    const names = async (qs: string) => (await h.get('admin_A', `/leads?${qs}`)).body.leads.map((l: any) => l.name).sort();
    expect(await names(`q=${encodeURIComponent('هبه')}`)).toEqual(['هبة محمد']); // ة/ه folded
    expect(await names('q=1234567')).toEqual(['هبة محمد']); // digits match the numbers
    expect(await names('owner=none')).toEqual(['سارة', 'ف1', 'كريم علي'].sort());
    expect(await names(`doctor_id=${ids.d2}`)).toEqual(['كريم علي']);
    expect(await names('status=new,booked')).toHaveLength(4);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    expect((await h.get('admin_A', `/leads?from=${today}&to=${today}`)).body.total).toBe(4);
    expect((await h.get('admin_A', '/leads?to=2000-01-01')).body.total).toBe(0);
    expect((await h.get('admin_A', '/leads?status=bogus')).body.total).toBe(4); // unknown statuses are ignored
    expect((await h.get('admin_A', '/leads?limit=999')).status).toBe(400);
  });

  it('a team lead sees only their team\'s leads; another company sees none of them', async () => {
    const tl = (await h.get('team_lead_A', '/leads')).body.leads.map((l: any) => l.name).sort();
    expect(tl).toEqual(['سارة', 'ف1', 'هبة محمد'].sort());
    expect((await h.get('team_lead_A', `/leads/${ids.l2}`)).status).toBe(404);
    expect((await h.get('owner_B', `/leads/${ids.l1}`)).status).toBe(404);
    expect((await h.patch('owner_B', `/leads/${ids.l1}`, { name: 'hijack' })).status).toBe(404);
    expect(JSON.stringify((await h.get('owner_B', '/leads')).body)).not.toContain('هبة');
  });

  it('counts per status for the same filters, and the pool still to be worked', async () => {
    const c = (await h.get('admin_A', `/leads/counts?doctor_id=${ids.d1}`)).body;
    expect(c).toEqual({ total: 3, by_status: { new: 3 }, unassigned_live: 2 });
  });

  it('corrections: rename, numbers, status; moving to another rep records a hand-over', async () => {
    const res = await h.patch('admin_A', `/leads/${ids.l2}`, { name: 'كريم علي حسن', status: 'interested', owner_user_id: ids.sales2_A });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'كريم علي حسن', status: 'interested', owner_user_id: ids.sales2_A });
    const ho = await h.db.getRepository(LeadHandover).findOneByOrFail({ lead_id: ids.l2 });
    expect(ho).toMatchObject({ from_user_id: null, to_user_id: ids.sales2_A, reason: 'manual' });
    expect((await h.patch('admin_A', `/leads/${ids.l2}`, { phone: '01001234567' })).body.code).toBe('PHONE_TAKEN');
    expect((await h.patch('admin_A', `/leads/${ids.l2}`, { owner_user_id: ids.sales_A })).body.code).toBe('OWNER_OTHER_TEAM');
    expect((await h.patch('admin_A', `/leads/${ids.l2}`, { status: 'archived' })).status).toBe(400);
    expect((await h.patch('sales_A', `/leads/${ids.l1}`, { name: 'x' })).status).toBe(403);
  });

  it('the timeline lists what happened, newest first', async () => {
    const a = (await h.get('admin_A', `/leads/${ids.l2}/activity`)).body;
    expect(a.map((e: any) => e.kind)).toEqual(['handover', 'created']);
    expect(a[0]).toMatchObject({ to: 'sales', from: null });
  });

  it('«حذف» never removes a lead: it is archived with its history, hidden from the list, and can be restored', async () => {
    const gone = await h.http().delete(`/api/leads/${ids.l3}`).set(h.as('admin_A'));
    expect(gone.status).toBe(200);
    expect(await h.db.getRepository(Lead).findOneByOrFail({ id: ids.l3 })).toMatchObject({ status: 'archived', status_before_archive: 'new' });
    expect((await h.get('admin_A', '/leads')).body.leads.map((l: any) => l.id)).not.toContain(ids.l3);
    expect((await h.get('admin_A', '/leads?status=archived')).body.leads.map((l: any) => l.id)).toEqual([ids.l3]);
    expect((await h.get('admin_A', '/leads/counts')).body.by_status.archived).toBe(1);

    // a lead with history is archived too, and keeps it
    expect((await del('admin_A', `/leads/${ids.l2}`)).status).toBe(200);
    expect((await h.get('admin_A', `/leads/${ids.l2}/activity`)).body.map((e: any) => e.kind)).toEqual(expect.arrayContaining(['handover', 'archived']));
    expect((await h.patch('admin_A', `/leads/${ids.l2}`, { name: 'x' })).body.code).toBe('LEAD_ARCHIVED');
    expect((await h.patch('admin_A', `/leads/${ids.l1}`, { status: 'archived' })).body.code).toBe('USE_DELETE');
    expect((await del('sales_A', `/leads/${ids.l1}`)).status).toBe(403);

    // its number is freed: the same client can be added again, and the archived one then cannot come back over it
    const again = await h.post('admin_A', '/leads', { name: 'سارة تاني', phone: '01223334445', campaign_id: ids.c1 });
    expect(again.status).toBe(201);
    expect((await h.post('admin_A', `/leads/${ids.l3}/restore`, {})).body.code).toBe('PHONE_TAKEN');
    const back = await h.post('admin_A', `/leads/${ids.l2}/restore`, {});
    expect(back.status).toBe(200);
    expect(await h.db.getRepository(Lead).findOneByOrFail({ id: ids.l2 })).toMatchObject({ archived_at: null, status_before_archive: null });
    expect((await h.db.getRepository(Lead).findOneByOrFail({ id: ids.l2 })).status).not.toBe('archived');
  });

  it('a lapsed company\'s owner reads but cannot change leads', async () => {
    expect((await h.get('owner_X', '/leads')).status).toBe(200);
    expect((await h.post('owner_X', '/leads', { name: 'x', phone: '01077770000', campaign_id: ids.c1 })).status).toBe(402);
  });
});
