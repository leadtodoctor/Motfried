/** Phase 3b: the phone's daily report, targets, the day's badge, and attendance. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDay, cairoDateTime } from '../../src/common/clock/cairo-clock';
import { ClaimAttempt } from '../../src/domain/history/claim-attempt.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { DailyStat } from '../../src/domain/performance/performance.entities';

describe('Performance: daily stats, targets, badges, attendance', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const yesterday = addDays(today, -1);
  const d3 = addDays(today, -3);
  const d4 = addDays(today, -4);
  const d5 = addDays(today, -5);
  const noon = (day: string) => cairoDateTime(day, '12:00');
  const m = (who: string, url: string, body: any) => h.http().post(`/api/mobile${url}`).set(h.as(who)).send(body);
  const stats = (day: string, extra: any = {}) => ({ date: day, answeredCount: 10, noAnswerCount: 5, talkSeconds: 1200, leadsOnly: true, ...extra });

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Perf A');
    await h.subscribe(A.id);
    ids.A = A.id;
    ids.admin = (await h.mkUser('admin', 'admin@p.test', A.id, 'admin')).id;
    h.tokenFor('admin', ids.admin);
    ids.t1 = (await h.post('admin', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('admin', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [k, role, team] of [['tl1', 'team_lead', ids.t1], ['tl2', 'team_lead', ids.t2], ['r1', 'sales', ids.t1], ['r2', 'sales', ids.t1], ['r3', 'sales', ids.t2]] as const) {
      ids[k] = (await h.mkUser(k, `${k}@p.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[k] }, { team_id: team });
      h.tokenFor(k, ids[k]);
    }
    await h.http().put('/api/settings/weekly-off').set(h.as('admin')).send({ days: [] }); // every day is a working day, so the dates below never hit a Friday
    ids.doc = await fx.mkDoctor(A.id, 'د. أداء');
    ids.camp = await fx.mkCampaign(A.id, ids.doc);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('POST /mobile/daily-stats', () => {
    it('validates the report', async () => {
      expect((await m('r1', '/daily-stats', { date: today })).body.error).toContain('required');
      expect((await m('r1', '/daily-stats', stats('2026/01/01'))).body.error).toContain('YYYY-MM-DD');
      expect((await m('r1', '/daily-stats', stats(addDays(today, 3)))).body.error).toContain('future');
      expect((await m('r1', '/daily-stats', stats(addDays(today, 1)))).status).toBe(200); // a phone clock a day ahead is tolerated
    });
    it('only ever grows within a day, and keeps the earliest start and the latest end', async () => {
      await m('r1', '/daily-stats', stats(yesterday, { activeWorkSeconds: 3600, workStartAt: '2026-01-01T09:00:00Z', workEndAt: '2026-01-01T15:00:00Z', ringSecondsTotal: 40, ringSampleCount: 4 }));
      const res = await m('r1', '/daily-stats', stats(yesterday, { answeredCount: 3, noAnswerCount: 9, talkSeconds: 60, workStartAt: '2026-01-01T10:00:00Z', workEndAt: '2026-01-01T16:00:00Z' }));
      expect(res.body).toEqual({ ok: true });
      const row = await h.db.getRepository(DailyStat).findOneByOrFail({ company_id: ids.A, user_id: ids.r1, stat_date: yesterday });
      expect(row).toMatchObject({ answered_count: 10, no_answer_count: 9, talk_seconds: 1200, active_work_seconds: 3600, work_start_at: '2026-01-01T09:00:00Z', work_end_at: '2026-01-01T16:00:00Z', ring_seconds_total: 40 });
      await m('r1', '/daily-stats', stats(yesterday, { ringSecondsTotal: 7, ringSampleCount: 1 }));
      expect((await h.db.getRepository(DailyStat).findOneByOrFail({ company_id: ids.A, user_id: ids.r1, stat_date: yesterday })).ring_seconds_total).toBe(7);
    });
    it('an older build\'s report (every call on the line) is replaced by the day worked out from its synced lead calls, and never touches a leads-only day', async () => {
      const at = (hhmm: string) => cairoDateTime(d4, hhmm).getTime();
      const lead = await fx.mkLead(ids.A, ids.camp, 'ليد الأداء', { phone: '01021555001' });
      const rows = [
        { direction: 'outbound', occurred_at: at('10:00'), duration_seconds: 60, lead_id: lead.id },
        { direction: 'outbound', occurred_at: at('10:05'), duration_seconds: 0, lead_id: lead.id },
        { direction: 'inbound', occurred_at: at('11:00'), duration_seconds: 120, lead_id: lead.id },
        { direction: 'outbound', occurred_at: at('10:30'), duration_seconds: 900, lead_id: null }, // no lead (an older server kept it)
      ];
      let seq = 9000;
      for (const r of rows) await h.db.query('INSERT INTO call_log_entries (company_id, user_id, phone_number, direction, duration_seconds, occurred_at, lead_id, device_call_id) VALUES (?,?,?,?,?,?,?,?)', [ids.A, ids.r2, '01021555001', r.direction, r.duration_seconds, r.occurred_at, r.lead_id, ++seq]);
      await m('r2', '/daily-stats', { date: d4, answeredCount: 50, noAnswerCount: 50, talkSeconds: 9000, activeWorkSeconds: 20000 });
      const row = await h.db.getRepository(DailyStat).findOneByOrFail({ company_id: ids.A, user_id: ids.r2, stat_date: d4 });
      // 10:00–10:01 and 10:05 are one stretch; 11:00–11:02 starts a new one (55 minutes later)
      expect(row).toMatchObject({ answered_count: 1, no_answer_count: 1, incoming_count: 1, talk_seconds: 180, incoming_talk_seconds: 120, active_work_seconds: 300 + 120, line_seconds: 60 + 120, leads_only: 0 });
      await m('r2', '/daily-stats', stats(d4, { answeredCount: 4, noAnswerCount: 2, talkSeconds: 400 }));
      await m('r2', '/daily-stats', { date: d4, answeredCount: 50, noAnswerCount: 50, talkSeconds: 9000 });
      expect(await h.db.getRepository(DailyStat).findOneByOrFail({ company_id: ids.A, user_id: ids.r2, stat_date: d4 })).toMatchObject({ answered_count: 4, no_answer_count: 2, talk_seconds: 400, leads_only: 1 });
    });
    it('clamps absurd numbers', async () => {
      await m('r3', '/daily-stats', stats(d5, { answeredCount: 99999, talkSeconds: 9e9 }));
      expect(await h.db.getRepository(DailyStat).findOneByOrFail({ company_id: ids.A, user_id: ids.r3, stat_date: d5 })).toMatchObject({ answered_count: 2000, talk_seconds: 86400 });
    });
  });

  describe('GET /mobile/my/bookings-made', () => {
    it('counts the bookings the rep took on a day, not the ones they only hold', async () => {
      const res = await h.get('r1', '/mobile/my/bookings-made');
      expect(res.body).toEqual({ date: today, count: 0 });
      expect((await h.get('r1', `/mobile/my/bookings-made?date=${yesterday}`)).body).toEqual({ date: yesterday, count: 0 });
    });
  });

  describe('targets', () => {
    it('are set per rep or for everybody by managers, across the whole company (teams are gone)', async () => {
      expect((await h.http().put(`/api/performance/targets/${ids.r1}`).set(h.as('r1')).send({ callsTarget: 10 })).status).toBe(403);
      const ok = await h.http().put(`/api/performance/targets/${ids.r1}`).set(h.as('tl1')).send({ callsTarget: 100, minutesTarget: 30 });
      expect(ok.body).toEqual({ ok: true, userId: ids.r1, callsTarget: 100, minutesTarget: 30 });
      expect((await h.http().put(`/api/performance/targets/${ids.r3}`).set(h.as('tl1')).send({ callsTarget: 5 })).status).toBe(200);
      expect((await h.http().put(`/api/performance/targets/${ids.r1}`).set(h.as('tl1')).send({ callsTarget: 5000 })).status).toBe(400);
      expect((await h.http().put(`/api/performance/targets/${ids.r1}`).set(h.as('tl1')).send({ callsTarget: 'x' })).status).toBe(400);
      const all = await h.http().put('/api/performance/targets').set(h.as('tl1')).send({ callsTarget: 20 });
      expect(all.body).toMatchObject({ ok: true, updated: 3, callsTarget: 20, minutesTarget: null });
      const list = await h.get('tl1', '/performance/targets');
      expect(list.body.reps.map((r: any) => [r.name, r.callsTarget])).toEqual([['r1', 20], ['r2', 20], ['r3', 20]]);
      expect((await h.get('admin', '/performance/targets')).body.reps).toHaveLength(3);
      await h.http().put(`/api/performance/targets/${ids.r1}`).set(h.as('tl1')).send({ callsTarget: 0, minutesTarget: '' }); // clears
      expect((await h.get('tl1', '/performance/targets')).body.reps.find((r: any) => r.name === 'r1').callsTarget).toBeNull();
      await h.http().put(`/api/performance/targets/${ids.r3}`).set(h.as('tl1')).send({ callsTarget: 0, minutesTarget: '' }); // r3 stays without a target
    });
  });

  describe('badges', () => {
    const badge = async (who: string, user: string, date: string) => (await h.get(who, `/performance/badges?date=${date}`)).body.reps.find((r: any) => r.id === user).badge;
    const call = async (user: string, day: string) => {
      const lead = await fx.mkLead(ids.A, ids.camp, `lead-${user}-${day}`, { owner_user_id: ids[user], claimed_at: noon(day) });
      await fx.mkResult(ids.A, lead.id, ids[user], 'interested', noon(day));
    };

    it('a rep with no target carries no badge, and says where to set one', async () => {
      const b = await badge('admin', ids.r3, yesterday);
      expect(b).toMatchObject({ status: 'exempt', source: 'config' });
    });
    it('a day short of the target is bad when the rep was working; reaching it is good; unfinished days are pending', async () => {
      await h.http().put(`/api/performance/targets/${ids.r2}`).set(h.as('admin')).send({ callsTarget: 50, minutesTarget: 10 });
      await call('r2', yesterday);
      const bad = await badge('admin', ids.r2, yesterday);
      expect(bad).toMatchObject({ status: 'bad', callsTarget: 50, minutesTarget: 10, calls: 0, minutes: 0 });
    });
    it('good the moment the day\'s calls and minutes reach the target', async () => {
      await m('r2', '/daily-stats', stats(today, { answeredCount: 60, noAnswerCount: 0, talkSeconds: 700 }));
      expect(await badge('admin', ids.r2, today)).toMatchObject({ status: 'good', calls: 60, minutes: 11 });
      const mine = await h.get('r2', '/mobile/my/target');
      expect(mine.body).toMatchObject({ date: today, callsTarget: 50, minutesTarget: 10, badge: { status: 'good' } });
    });
    it('today short of the target is pending; tomorrow is pending', async () => {
      await h.http().put(`/api/performance/targets/${ids.r1}`).set(h.as('admin')).send({ callsTarget: 50 });
      expect(await badge('admin', ids.r1, today)).toMatchObject({ status: 'pending' });
      expect(await badge('admin', ids.r1, addDays(today, 1))).toMatchObject({ status: 'pending', reason: 'يوم لم يأتِ بعد' });
    });
    it('a day without any sign of the rep is an absence, not a shortfall', async () => {
      const b = await badge('admin', ids.r1, d5);
      expect(b).toMatchObject({ status: 'exempt', source: 'attendance' });
    });
    it('the target in force on a day is the one set on or before it', async () => {
      await h.db.query('UPDATE rep_target_history SET effective_from = ? WHERE company_id = ? AND user_id = ?', [d4, ids.A, ids.r1]);
      await h.db.query('INSERT INTO rep_target_history (company_id, user_id, calls_target, minutes_target, effective_from) VALUES (?,?,?,?,?)', [ids.A, ids.r1, 500, null, today]);
      expect((await badge('admin', ids.r1, d3)).callsTarget).toBe(50);
      expect((await badge('admin', ids.r1, today)).callsTarget).toBe(500);
    });
    it('the admin\'s override wins and can be removed; the reason is required', async () => {
      expect((await h.post('admin', `/performance/badges/${ids.r2}/override`, { date: yesterday })).status).toBe(400);
      const set = await h.post('admin', `/performance/badges/${ids.r2}/override`, { date: yesterday, reason: 'عطل في الشبكة', status: 'good' });
      expect(set.body.badge).toMatchObject({ status: 'good', source: 'override', reason: 'عطل في الشبكة' });
      expect((await h.post('r1', `/performance/badges/${ids.r2}/override`, { date: yesterday, reason: 'x' })).status).toBe(403);
      const del = await h.http().delete(`/api/performance/badges/${ids.r2}/override?date=${yesterday}`).set(h.as('admin'));
      expect(del.body.badge.status).toBe('bad');
    });
    it('recorded leave exempts the day; a permission covering the whole window does too, a short one does not', async () => {
      await call('r2', d3);
      expect((await badge('admin', ids.r2, d3)).status).toBe('bad');
      await h.post('admin', '/performance/attendance', { userId: ids.r2, date: d3, kind: 'permission', fromTime: '10:00', toTime: '11:00' });
      expect((await badge('admin', ids.r2, d3)).status).toBe('bad');
      await h.post('admin', '/performance/attendance', { userId: ids.r2, date: d3, kind: 'permission', fromTime: '09:00', toTime: '16:00' });
      expect(await badge('admin', ids.r2, d3)).toMatchObject({ status: 'exempt', source: 'permission' });
      await h.post('admin', '/performance/attendance', { userId: ids.r2, date: d3, kind: 'leave' });
      expect(await badge('admin', ids.r2, d3)).toMatchObject({ status: 'exempt', reason: 'إجازة' });
    });
    it('five "no work" presses on a short day mean no bad badge', async () => {
      await call('r1', yesterday);
      expect((await badge('admin', ids.r1, yesterday)).status).toBe('bad');
      for (let i = 0; i < 5; i++) await h.db.getRepository(ClaimAttempt).save({ company_id: ids.A, user_id: ids.r1, result: 'no_work', created_at: new Date(noon(yesterday).getTime() + i * 3600e3) } as any);
      expect(await badge('admin', ids.r1, yesterday)).toMatchObject({ status: 'exempt', source: 'no_work' });
    });
  });

  describe('attendance', () => {
    it('shows who was seen working (not a clock-in), with recorded leave laid over it', async () => {
      const res = await h.get('admin', `/performance/attendance?date=${yesterday}`);
      expect(res.status).toBe(200);
      const byName = Object.fromEntries(res.body.reps.map((r: any) => [r.name, r]));
      expect(byName.r2).toMatchObject({ present: true, events: expect.any(Number), record: null });
      expect(byName.r1.present).toBe(true);
      expect(byName.r1.noWorkPresses).toHaveLength(5);
      expect(byName.r3).toMatchObject({ present: false, events: 0, firstAt: null });
      expect(res.body).toMatchObject({ date: yesterday, weeklyOff: false, noWorkRequired: 5 });
      expect(res.body.reps.find((r: any) => r.name === 'r2').activeWorkSeconds).toBeNull();
    });
    it('records, replaces and removes; validates kind and times; any manager of the company may record', async () => {
      expect((await h.post('admin', '/performance/attendance', { userId: ids.r3, date: yesterday, kind: 'sick' })).status).toBe(400);
      expect((await h.post('admin', '/performance/attendance', { userId: ids.r3, date: yesterday, kind: 'permission', fromTime: '12:00', toTime: '11:00' })).status).toBe(400);
      expect((await h.post('admin', '/performance/attendance', { userId: ids.r3, date: yesterday, kind: 'permission' })).status).toBe(400);
      expect((await h.post('r1', '/performance/attendance', { userId: ids.r3, date: yesterday, kind: 'absent' })).status).toBe(403);
      expect((await h.post('admin', '/performance/attendance', { userId: ids.admin, date: yesterday, kind: 'absent' })).status).toBe(404);
      expect((await h.post('tl2', '/performance/attendance', { userId: ids.r3, date: yesterday, kind: 'absent', note: 'مريض' })).body).toEqual({ ok: true, userId: ids.r3, date: yesterday, kind: 'absent' });
      await h.post('tl2', '/performance/attendance', { userId: ids.r3, date: yesterday, kind: 'leave' });
      const rec = (await h.get('tl2', `/performance/attendance?date=${yesterday}`)).body.reps.find((r: any) => r.name === 'r3').record;
      expect(rec).toMatchObject({ kind: 'leave', approved: true });
      expect((await h.http().delete(`/api/performance/attendance?userId=${ids.r3}`).set(h.as('tl2'))).status).toBe(400);
      expect((await h.http().delete(`/api/performance/attendance?userId=${ids.r3}&date=${yesterday}`).set(h.as('tl2'))).body).toEqual({ ok: true, deleted: 1 });
    });
    it('sales cannot open the attendance pages', async () => {
      expect((await h.get('r1', '/performance/attendance')).status).toBe(403);
      expect((await h.get('r1', '/performance/badges')).status).toBe(403);
    });
    it('the month summary counts worked days, recorded kinds, no-work days and the badge tally', async () => {
      const month = today.slice(0, 7);
      const res = await h.get('admin', `/performance/attendance/summary?month=${month}`);
      expect(res.status).toBe(200);
      expect(res.body.month).toBe(month);
      const r1 = res.body.reps.find((r: any) => r.name === 'r1');
      expect(r1.workedDays).toBeGreaterThanOrEqual(1);
      expect(r1).toMatchObject({ weeklyOff: 0 });
      const r2 = res.body.reps.find((r: any) => r.name === 'r2');
      expect(r2.leave).toBeGreaterThanOrEqual(1);
      expect(r2.goodBadges).toBeGreaterThanOrEqual(1);
    });
  });
});
