/** Phase 3e: the management overview (counts + the day) and the per-rep reports (team page, monthly, daily). */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDateTime, cairoDay, cairoMonth } from '../../src/common/clock/cairo-clock';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { CallLogEntry } from '../../src/domain/history/call-log-entry.entity';
import { DoctorSheet } from '../../src/domain/core/doctor-sheet.entity';
import { DailyStat } from '../../src/domain/performance/performance.entities';

describe('Reports: overview and rep reports', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const secsAgo = (s: number) => new Date(Date.now() - s * 1000);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Rep A');
    const B = await h.mkCompany('Rep B');
    await h.subscribe(A.id); await h.subscribe(B.id);
    ids.A = A.id;
    for (const r of ['owner', 'admin']) { ids[`${r}_A`] = (await h.mkUser(r, `${r}-a@r.test`, A.id, r)).id; h.tokenFor(`${r}_A`, ids[`${r}_A`]); }
    ids.owner_B = (await h.mkUser('owner', 'owner-b@r.test', B.id, 'owner')).id; h.tokenFor('owner_B', ids.owner_B);
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [key, role, team] of [['tl1', 'team_lead', 1], ['tl2', 'team_lead', 2], ['s1', 'sales', 1], ['s2', 'sales', 1], ['s4', 'sales', 2]] as const) {
      ids[key] = (await h.mkUser(key, `${key}@r.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[key] }, { team_id: team === 1 ? ids.t1 : ids.t2 });
      h.tokenFor(key, ids[key]);
    }
    ids.d1 = await fx.mkDoctor(A.id, 'د. واحد', { team_id: ids.t1 });
    ids.d2 = await fx.mkDoctor(A.id, 'د. اتنين', { team_id: ids.t2 });
    ids.c1 = await fx.mkCampaign(A.id, ids.d1);
    ids.c2 = await fx.mkCampaign(A.id, ids.d2);
    await fx.link(A.id, ids.s1, ids.d1, 'primary');

    const mk = async (label: string, camp: string, owner: string | null, status: string, source: string | null) =>
      (ids[label] = (await fx.mkLead(A.id, ids[camp], label, { owner_user_id: owner ? ids[owner] : null, status, source, claimed_at: owner ? secsAgo(600) : null })).id);
    await mk('a1', 'c1', null, 'new', 'sheet');
    await mk('a2', 'c1', 's1', 'no_answer', 'sheet');
    await mk('a3', 'c1', 's1', 'interested', 'public_form');
    await mk('a4', 'c1', 's2', 'booked', 'manual_rep');
    await mk('a5', 'c1', 's1', 'follow_up', null);
    await mk('b1', 'c2', 's4', 'new', 'upload');

    await fx.mkResult(A.id, ids.a3, ids.s1, 'no_answer', secsAgo(60));
    await fx.mkResult(A.id, ids.a3, ids.s1, 'interested', secsAgo(30));
    await fx.mkResult(A.id, ids.a2, ids.s1, 'no_answer', secsAgo(20), 'reminder');
    await fx.mkResult(A.id, ids.b1, ids.s4, 'no_answer', secsAgo(10));

    const bk = (lead: string, by: string, scheduled: Date, status: string, extra: any = {}) =>
      h.db.getRepository(Booking).save({ company_id: A.id, lead_id: ids[lead], booked_by_user_id: ids[by], reminder_owner_user_id: ids[by], contacted_at: secsAgo(100), scheduled_for: scheduled, status, ...extra } as any);
    await bk('a4', 's2', cairoDateTime(addDays(today, 1), '12:00'), 'scheduled');
    await bk('a3', 's1', cairoDateTime(today, '10:00'), 'examined');
    await bk('a5', 's1', cairoDateTime(addDays(today, -1), '12:00'), 'no_show', { reminder_outcome: 'reminder_confirmed', created_at: new Date(Date.now() - 5 * 86400e3) });

    const call = (direction: string, seconds: number, lead: number | null, dev: number) =>
      h.db.getRepository(CallLogEntry).save({ company_id: A.id, user_id: ids.s1, phone_number: '01011112222', lead_id: lead, direction, duration_seconds: seconds, occurred_at: Date.now() - dev * 1000, device_call_id: dev } as any);
    await call('outbound', 60, ids.a3, 1); await call('outbound', 0, ids.a3, 2); await call('outbound', 30, null, 3);

    await h.db.getRepository(DoctorSheet).save({ company_id: A.id, doctor_id: ids.d1, campaign_id: ids.c1, label: 'شيت د. واحد', sheet_url: 'https://docs.google.com/spreadsheets/d/x', columns_json: '{}', enabled: true } as any);
    await h.db.getRepository(DailyStat).save({ company_id: A.id, user_id: ids.s1, stat_date: today, answered_count: 10, no_answer_count: 5, talk_seconds: 600, incoming_count: 2, missed_count: 1, incoming_talk_seconds: 100 } as any);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('access', () => {
    it('sales are refused; team leads and admins are in; other companies see nothing', async () => {
      for (const p of ['/overview', '/overview/day', '/reps']) {
        expect((await h.get('s1', p)).status).toBe(403);
        expect((await h.get('tl1', p)).status).toBe(200);
      }
      expect((await h.get('owner_B', '/overview')).body).toMatchObject({ total: 0, totalCalls: 0, repCount: 0 });
    });
  });

  describe('overview', () => {
    it('counts leads by status, real calls only, and the active reps', async () => {
      const res = await h.get('admin_A', '/overview');
      expect(res.body.total).toBe(6);
      const by = Object.fromEntries(res.body.statusCounts.map((s: any) => [s.status, s.count]));
      expect(by).toEqual({ new: 2, no_answer: 1, interested: 1, booked: 1, follow_up: 1 });
      expect(res.body.totalCalls).toBe(3);
      expect(res.body.repCount).toBe(3);
    });
    it('narrows by doctor, campaign and rep; a team lead sees the whole company (teams are gone)', async () => {
      expect((await h.get('admin_A', `/overview?doctorId=${ids.d2}`)).body.total).toBe(1);
      expect((await h.get('admin_A', `/overview?campaignId=${ids.c1}`)).body).toMatchObject({ total: 5, repCount: 2 });
      expect((await h.get('admin_A', `/overview?repId=${ids.s1}`)).body.total).toBe(3);
      const tl = await h.get('tl1', '/overview');
      expect(tl.body).toMatchObject({ total: 6, totalCalls: 3, repCount: 3 });
      expect((await h.get('tl2', '/overview')).body.total).toBe(6);
    });
  });

  describe('overview/day', () => {
    it('arrivals split by where the leads came from and by doctor', async () => {
      const res = await h.get('admin_A', '/overview/day');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ date: today, isToday: true, lowWorkCalls: 20 });
      expect(res.body.leadsToday.total).toBe(6);
      expect(res.body.leadsToday.bySource).toEqual({ sheet: 2, link: 1, rep: 1, import: 0, upload: 1, manual: 1 });
      expect(res.body.leadsToday.byDoctor.map((d: any) => [d.doctorName, d.n])).toEqual([['د. واحد', 5], ['د. اتنين', 1]]);
      expect((await h.get('admin_A', `/overview/day?doctorId=${ids.d2}`)).body.leadsToday.total).toBe(1);
      expect((await h.get('admin_A', `/overview/day?date=${addDays(today, -3)}`)).body.leadsToday.total).toBe(0);
      expect((await h.get('tl2', '/overview/day')).body.leadsToday.total).toBe(6);
    });
    it('activity: bookings made, visits by outcome, and the last result per lead', async () => {
      const a = (await h.get('admin_A', '/overview/day')).body.activity;
      expect(a).toMatchObject({ bookingsMade: 2, bookingsMadeCancelled: 0, planStarted: 0, outcomesLeads: 2 });
      expect(a.visits).toEqual({ total: 1, examined: 1, noShow: 0, cancelled: 0, unrecorded: 0 });
      expect(a.outcomes).toMatchObject({ interested: 1, no_answer: 1, follow_up: 0 });
      expect(a.services).toEqual([{ name: 'غير محدد', made: 2, visits: 1, examined: 1 }]);
      const mine = (await h.get('admin_A', `/overview/day?repId=${ids.s1}`)).body.activity;
      expect(mine).toMatchObject({ bookingsMade: 1, outcomesLeads: 1 });
    });
    it('reps carry the day\'s outbound calls and the barely-worked flag; sheets and no-shows are listed', async () => {
      const res = (await h.get('admin_A', '/overview/day')).body;
      expect(res.reps.map((r: any) => r.name).sort()).toEqual(['s1', 's2', 's4']);
      const s1 = res.reps.find((r: any) => r.name === 's1');
      expect(s1).toMatchObject({ callsToday: 3, low: true, noWorkPresses: 0 });
      expect(s1.todo).toHaveProperty('total');
      expect(res.reps.find((r: any) => r.name === 's2')).toMatchObject({ callsToday: 0, low: true });
      expect((await h.get('tl1', '/overview/day')).body.reps.map((r: any) => r.name).sort()).toEqual(['s1', 's2', 's4']);
      expect(res.sheets).toEqual([expect.objectContaining({ label: 'شيت د. واحد', doctorName: 'د. واحد', enabled: true, leads7d: 2 })]);
      expect(res.noShowAfterConfirm.rows).toEqual([expect.objectContaining({ leadName: 'a5', doctorName: 'د. واحد', repName: 's1', rebooked: false })]);
      expect((await h.get('tl2', '/overview/day')).body.noShowAfterConfirm.rows).toHaveLength(1);
      expect((await h.get('owner_B', '/overview/day')).body.noShowAfterConfirm.rows).toEqual([]);
    });
  });

  describe('rep reports', () => {
    it('the team page lists each rep with lead counts, outcomes and today\'s calls from the log', async () => {
      const res = await h.get('admin_A', '/reps');
      const s1 = res.body.reps.find((r: any) => r.name === 's1');
      expect(s1).toMatchObject({ leadCount: 3, outcomeCount: 2, callCount: 2 });
      expect(s1.statusBreakdown).toEqual(expect.arrayContaining([{ status: 'interested', c: 1 }, { status: 'no_answer', c: 1 }, { status: 'follow_up', c: 1 }]));
      expect(s1.todayCalls).toEqual({ outboundAnswered: 2, outboundRings: 1, inbound: 0, outboundTalk: 90, inboundTalk: 0 });
      expect(s1.todayStats).toMatchObject({ answered_count: 10 });
      expect(res.body.reps.find((r: any) => r.name === 's2').todayCalls).toBeNull();
      expect((await h.get('tl2', '/reps')).body.reps.map((r: any) => r.name).sort()).toEqual(['s1', 's2', 's4']);
    });
    it('monthly: real calls by outcome, the phone\'s totals split into outbound, and the rep\'s doctors', async () => {
      const res = await h.get('admin_A', `/reps/${ids.s1}/monthly`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ month: cairoMonth(), totalCalls: 2, doctors: [{ id: ids.d1, name: 'د. واحد' }], rep: { id: ids.s1, name: 's1' } });
      expect(res.body.dailyTotals).toMatchObject({ answeredCount: 10, daysActive: 1, outboundAnswered: 8, outboundUnanswered: 4, inbound: 2, outboundTalkSeconds: 500 });
      expect((await h.get('admin_A', `/reps/${ids.s1}/monthly?month=2026-5`)).status).toBe(400);
      expect((await h.get('admin_A', `/reps/${ids.s1}/monthly?month=2020-01`)).body).toMatchObject({ totalCalls: 0, dailyTotals: { daysActive: 0 } });
    });
    it('daily: every day in the range, newest first, with the phone figures and the badge', async () => {
      const res = await h.get('admin_A', `/reps/${ids.s1}/daily?from=${addDays(today, -2)}&to=${today}`);
      expect(res.status).toBe(200);
      expect(res.body.days.map((d: any) => d.date)).toEqual([today, addDays(today, -1), addDays(today, -2)]);
      expect(res.body.days[0]).toMatchObject({ reported: true, calls: 14, answered: 10, outboundAnswered: 8, inbound: 2, bookingsMade: 1, achievedPct: null });
      expect(res.body.days[1]).toMatchObject({ reported: false, calls: 0 });
      expect(res.body.days[0].badge.status).toBe('exempt');
      expect(res.body.totals).toMatchObject({ daysReported: 1, calls: 14, bookingsMade: 1, goodDays: 0, badDays: 0 });
      expect(res.body.target).toBeNull();
    });
    it('validates ranges; any manager of the company reaches every rep, another company none', async () => {
      expect((await h.get('admin_A', `/reps/${ids.s1}/daily?from=${addDays(today, -100)}&to=${today}`)).status).toBe(400);
      expect((await h.get('admin_A', `/reps/${ids.s1}/daily?from=${today}&to=${addDays(today, -1)}`)).status).toBe(400);
      expect((await h.get('tl2', `/reps/${ids.s1}/daily`)).status).toBe(200);
      expect((await h.get('tl2', `/reps/${ids.s1}/monthly`)).status).toBe(200);
      expect((await h.get('admin_A', `/reps/${ids.admin_A}/daily`)).status).toBe(404);
      expect((await h.get('owner_B', `/reps/${ids.s1}/daily`)).status).toBe(404);
    });
  });
  describe('overdue leads', () => {
    beforeAll(async () => {
      const at = (daysAgo: number) => cairoDateTime(addDays(today, -daysAgo), '10:00');
      const mk = async (label: string, camp: string, owner: string, status: string, claimed: Date | null) =>
        (ids[label] = (await fx.mkLead(ids.A, ids[camp], label, { owner_user_id: ids[owner], status, claimed_at: claimed, first_claimed_at: claimed })).id);
      await mk('o1', 'c1', 's1', 'new', at(3));
      await mk('o2', 'c1', 's2', 'no_answer', at(2));
      await mk('o3', 'c1', 's1', 'new', at(1));
      await mk('o4', 'c1', 's1', 'new', null);
      await mk('o5', 'c1', 's1', 'interested', at(5));
      await mk('o6', 'c2', 's4', 'new', at(4));
      await fx.mkResult(ids.A, ids.o1, ids.s1, 'no_answer', at(3));
      await fx.mkResult(ids.A, ids.o1, ids.s1, 'no_answer', new Date(at(3).getTime() + 3600e3));
    });
    const list = async (who: string, qs = '') => (await h.get(who, `/overdue-leads${qs}`)).body.leads.map((l: any) => l.id);

    it('lists claimed new / no-answer leads past the window, oldest claim first, with their attempts', async () => {
      expect((await h.get('s1', '/overdue-leads')).status).toBe(403);
      const res = await h.get('admin_A', '/overdue-leads');
      expect(res.body.windowDays).toBe(2);
      expect(res.body.leads.map((l: any) => l.id)).toEqual([ids.o6, ids.o1, ids.o2]);
      const o1 = res.body.leads.find((l: any) => l.id === ids.o1);
      expect(o1).toMatchObject({ repName: 's1', doctorName: 'د. واحد', attemptsTotal: 2, attemptDays: 1 });
      expect(res.body.leads.find((l: any) => l.id === ids.o2)).toMatchObject({ attemptsTotal: 0 });
    });
    it('narrows by rep, doctor and claim date; every manager sees the whole company', async () => {
      expect(await list('admin_A', `?repId=${ids.s2}`)).toEqual([ids.o2]);
      expect(await list('admin_A', `?doctorId=${ids.d2}`)).toEqual([ids.o6]);
      expect(await list('admin_A', `?fromDate=${addDays(today, -3)}&toDate=${addDays(today, -3)}`)).toEqual([ids.o1]);
      expect(await list('tl1')).toEqual([ids.o6, ids.o1, ids.o2]);
      expect(await list('tl2')).toEqual([ids.o6, ids.o1, ids.o2]);
      expect(await list('owner_B')).toEqual([]);
    });
  });
});
