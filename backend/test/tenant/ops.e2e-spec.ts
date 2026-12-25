/** Phase 3d: the team call log (+ export), the "مفيش شغل" feed and stream, and the end-of-day pool-return sweep. */
import * as http from 'node:http';
import { IsNull } from 'typeorm';
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { CompanySetting } from '../../src/modules/company-settings/entities/company-setting.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { CallLogEntry } from '../../src/domain/history/call-log-entry.entity';
import { ClaimAttempt } from '../../src/domain/history/claim-attempt.entity';
import { LeadHandover } from '../../src/domain/history/lead-handover.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';
import { PoolReturnService } from '../../src/features/distribution/pool-return.service';

describe('Ops: call log, no-work feed, pool return', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const yesterday = addDays(today, -1);
  const at = (day: string, time: string) => cairoDateTime(day, time);
  let dev = 0;

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Ops A');
    const B = await h.mkCompany('Ops B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    ids.A = A.id; ids.B = B.id;
    for (const r of ['owner', 'admin']) { ids[`${r}_A`] = (await h.mkUser(r, `${r}-a@o.test`, A.id, r)).id; h.tokenFor(`${r}_A`, ids[`${r}_A`]); }
    ids.owner_B = (await h.mkUser('owner', 'owner-b@o.test', B.id, 'owner')).id;
    h.tokenFor('owner_B', ids.owner_B);
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [key, role, team] of [['tl1', 'team_lead', 1], ['tl2', 'team_lead', 2], ['s1', 'sales', 1], ['s2', 'sales', 1], ['s4', 'sales', 2]] as const) {
      ids[key] = (await h.mkUser(key, `${key}@o.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[key] }, { team_id: team === 1 ? ids.t1 : ids.t2 });
      h.tokenFor(key, ids[key]);
    }
    ids.d1 = await fx.mkDoctor(A.id, 'د. واحد', { team_id: ids.t1 });
    ids.c1 = await fx.mkCampaign(A.id, ids.d1);
  });
  afterAll(async () => { await h.app?.close(); });

  const call = (user: string, phone: string, direction: string, seconds: number, when: Date, lead: number | null = null, name: string | null = null) =>
    h.db.getRepository(CallLogEntry).save({ company_id: ids.A, user_id: ids[user], phone_number: phone, lead_id: lead, direction, duration_seconds: seconds, occurred_at: when.getTime(), device_call_id: ++dev, cached_name: name } as any);

  describe('call log', () => {
    beforeAll(async () => {
      const lead = await fx.mkLead(ids.A, ids.c1, 'سامي علي', { phone: '01011112222' });
      ids.callLead = lead.id;
      await call('s1', '01011112222', 'outbound', 0, at(today, '10:00'), lead.id);
      await call('s1', '01011112222', 'outbound', 120, at(today, '10:05'), lead.id);
      await call('s1', '01099998888', 'outbound', 30, at(today, '11:00'), null, 'مجهول');
      await call('s1', '01011112222', 'inbound', 45, at(today, '12:00'), lead.id);
      await call('s4', '01077776666', 'missed', 0, at(today, '09:00'));
      await call('s4', '01077776666', 'outbound', 60, at(yesterday, '13:00'));
    });

    it('needs leads.manage', async () => {
      expect((await h.get('s1', '/call-log')).status).toBe(403);
      expect((await h.get('s1', '/call-log/export')).status).toBe(403);
      expect((await h.get('tl1', '/call-log')).status).toBe(200);
    });
    it('totals, per-rep split and classified rows for a day', async () => {
      const res = await h.get('admin_A', `/call-log?from=${today}`);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(5);
      // the two calls with numbers that are no lead are listed and counted apart, out of every work figure
      expect(res.body.totals).toMatchObject({ listed: 5, calls: 3, rings: 1, answered: 1, inbound: 1, missed: 0, talkSeconds: 165, unmatched: 2, unmatchedSeconds: 30 });
      expect(res.body.byRep.map((r: any) => [r.repName, r.calls, r.answered])).toEqual([['s1', 3, 1]]);
      expect(res.body.rows[0]).toMatchObject({ repName: 's1', kind: 'inbound', kindLabel: 'واردة', leadName: 'سامي علي', doctorName: 'د. واحد' });
      expect(res.body.rows.map((r: any) => r.kind)).toEqual(['inbound', 'answered', 'answered', 'ring', 'missed']);
    });
    it('filters by type, rep, range and text; validates bad input', async () => {
      expect((await h.get('admin_A', `/call-log?from=${today}&type=ring`)).body.total).toBe(1);
      expect((await h.get('admin_A', `/call-log?from=${today}&repId=${ids.s4}`)).body.total).toBe(1);
      expect((await h.get('admin_A', `/call-log?from=${yesterday}&to=${today}`)).body.total).toBe(6);
      expect((await h.get('admin_A', `/call-log?from=${today}&q=${encodeURIComponent('سامي')}`)).body.total).toBe(3);
      expect((await h.get('admin_A', `/call-log?from=${today}&q=0109999`)).body.total).toBe(1);
      expect((await h.get('admin_A', `/call-log?from=${today}&q=${encodeURIComponent('مجهول')}`)).body.total).toBe(1);
      expect((await h.get('admin_A', `/call-log?from=${today}&type=bogus`)).status).toBe(400);
      expect((await h.get('admin_A', `/call-log?from=${today}&to=${yesterday}`)).status).toBe(400);
      const page = await h.get('admin_A', `/call-log?from=${today}&pageSize=2&page=2`);
      expect(page.body.rows).toHaveLength(2);
      expect(page.body.total).toBe(5);
    });
    it('every manager sees the whole company (teams are gone); another company sees nothing', async () => {
      expect((await h.get('tl2', `/call-log?from=${yesterday}&to=${today}`)).body.total).toBe(6);
      expect((await h.get('tl1', `/call-log?from=${yesterday}&to=${today}`)).body.total).toBe(6);
      expect((await h.get('owner_B', `/call-log?from=${yesterday}&to=${today}`)).body.total).toBe(0);
    });
    it('exports the filtered rows as .xlsx', async () => {
      const res = await h.http().get(`/api/call-log/export?from=${today}`).set(h.as('admin_A')).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = []; r.on('data', (c: Buffer) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
      expect(res.headers['content-disposition']).toContain(`calls-${today}-${today}.xlsx`);
      expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    });
  });

  describe('no-work feed and stream', () => {
    beforeAll(async () => {
      const repo = h.db.getRepository(ClaimAttempt);
      await repo.save({ company_id: ids.A, user_id: ids.s1, result: 'no_work', created_at: new Date(Date.now() - 3 * 3600e3) } as any);
      await repo.save({ company_id: ids.A, user_id: ids.s1, result: 'no_work', created_at: new Date(Date.now() - 2 * 3600e3) } as any);
      await repo.save({ company_id: ids.A, user_id: ids.s4, result: 'no_work', created_at: new Date(Date.now() - 1 * 3600e3) } as any);
      await repo.save({ company_id: ids.A, user_id: ids.s4, result: 'claimed', created_at: new Date() } as any);
    });
    it('lists presses newest first with the day tally; scoped by company', async () => {
      const res = await h.get('admin_A', '/no-work/recent');
      expect(res.status).toBe(200);
      expect(res.body.required).toBe(5);
      expect(res.body.presses.map((p: any) => [p.repName, p.countToday])).toEqual([['s4', 1], ['s1', 2], ['s1', 1]]);
      expect((await h.get('tl2', '/no-work/recent')).body.presses.map((p: any) => p.repName)).toEqual(['s4', 's1', 's1']);
      expect((await h.get('owner_B', '/no-work/recent')).body.presses).toEqual([]);
      expect((await h.get('s1', '/no-work/recent')).status).toBe(403);
      const since = new Date(Date.now() - 90 * 60e3).toISOString().slice(0, 19).replace('T', ' ');
      expect((await h.get('admin_A', `/no-work/recent?since=${encodeURIComponent(since)}`)).body.presses).toHaveLength(1);
    });
    it('the stream rings when a rep of that company presses the button, and only then', async () => {
      const server = h.app.getHttpServer();
      if (!server.listening) await new Promise<void>((ok) => server.listen(0, ok));
      const port = (server.address() as any).port;
      const chunks: string[] = [];
      const req = http.get({ port, path: '/api/no-work/stream', headers: h.as('admin_A') });
      const res: http.IncomingMessage = await new Promise((ok, bad) => { req.on('response', ok); req.on('error', bad); });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.headers['content-encoding']).toBeUndefined(); // compressed, the events would wait in a buffer
      res.setEncoding('utf8');
      res.on('data', (c) => chunks.push(c));
      const wait = async (pred: () => boolean) => { for (let i = 0; i < 60 && !pred(); i++) await new Promise((r) => setTimeout(r, 50)); };
      await wait(() => chunks.join('').includes(': open'));
      // a rep of another company pressing does not ring this dashboard
      const bell = h.app.get(require('../../src/features/no-work/no-work-bell').NoWorkBell);
      bell.ring(ids.B);
      await new Promise((r) => setTimeout(r, 200));
      expect(chunks.join('')).not.toContain('data: press');
      // a real press through the app does
      const press = await h.post('s1', '/mobile/my/no-work');
      expect(press.status).toBe(201);
      await wait(() => chunks.join('').includes('data: press'));
      expect(chunks.join('')).toContain('data: press');
      req.destroy();
    });
  });

  describe('pool return', () => {
    const run = (who: string) => h.post(who, '/distribution/pool-return/run');
    const mk = (label: string, claimed: Date, extra: any = {}, owner = 's1') =>
      fx.mkLead(ids.A, ids.c1, label, { owner_user_id: ids[owner], status: 'new', claimed_at: claimed, first_claimed_at: claimed, ...extra }).then((l: Lead) => (ids[label] = l.id));
    const result = (lead: number, when: Date, user = 's1') => fx.mkResult(ids.A, lead, ids[user], 'no_answer', when);
    const owner = async (label: string) => (await h.db.getRepository(Lead).findOneByOrFail({ id: ids[label] })).owner_user_id;

    beforeAll(async () => {
      await h.db.getRepository(CompanyMembership).update({ company_id: ids.A, user_id: ids.s2 }, { unrestricted: true });
      const old = at(addDays(today, -2), '10:00');
      await mk('idle', old);
      await mk('twice', at(yesterday, '09:00'));
      await result(ids.twice, at(yesterday, '11:00')); await result(ids.twice, at(yesterday, '15:00'));
      await mk('once', at(yesterday, '09:00'));
      await result(ids.once, at(yesterday, '11:00'));
      await mk('held2', at(addDays(today, -4), '09:00'));
      await result(ids.held2, at(addDays(today, -3), '11:00')); await result(ids.held2, at(addDays(today, -2), '11:00'));
      await mk('today', old);
      await result(ids.today, new Date());
      // silent before, pulled again today: today's rep has not had their day with it yet
      await mk('pulledToday', new Date(), { status: 'no_answer', first_claimed_at: old });
      await result(ids.pulledToday, at(addDays(today, -2), '11:00'));
      // closed by its last «لم يرد» today: waits for the rep's WhatsApp message until today's hours end
      await mk('lockedToday', old, { status: 'unreachable' });
      await h.db.query('UPDATE leads SET locked_at = ? WHERE id = ?', [new Date(), ids.lockedToday]);
      await mk('lockedBefore', old, { status: 'unreachable' });
      await h.db.query('UPDATE leads SET locked_at = ? WHERE id = ?', [at(yesterday, '15:00'), ids.lockedBefore]);
      await mk('promise', old);
      await h.db.getRepository(Reminder).save({ company_id: ids.A, lead_id: ids.promise, user_id: ids.s1, remind_at: new Date(Date.now() + 86400e3), reason: 'follow_up' } as any);
      await mk('free', old, {}, 's2');
      await mk('open', old, { status: 'interested' });
    });

    it('only the admin may run it', async () => {
      expect((await run('s1')).status).toBe(403);
      expect((await run('tl1')).status).toBe(403);
    });
    it('sends back the leads chased before today and the idle-day one; keeps the rest, today\'s work included', async () => {
      const res = await run('admin_A');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, day: yesterday, returned: 5, idle: 1 });
      const kept: string[] = [];
      for (const k of ['idle', 'twice', 'once', 'held2', 'lockedBefore', 'today', 'pulledToday', 'lockedToday', 'promise', 'free', 'open']) if (await owner(k)) kept.push(k);
      expect(kept).toEqual(['today', 'pulledToday', 'lockedToday', 'promise', 'free', 'open']);
      const lead = await h.db.getRepository(Lead).findOneByOrFail({ id: ids.twice });
      expect(lead.claimed_at).toBeNull();
      expect(lead.first_claimed_at).not.toBeNull();
      const why = async (k: string) => (await h.db.getRepository(LeadHandover).findOneByOrFail({ lead_id: ids[k], to_user_id: IsNull() })).reason;
      expect([await why('idle'), await why('twice'), await why('once'), await why('held2')]).toEqual(['idle_day', 'work_end', 'work_end', 'work_end']);
    });
    it('is idempotent, remembers its day, and a scheduled sweep skips a day already done', async () => {
      expect((await run('admin_A')).body.returned).toBe(0);
      const marker = await h.db.getRepository(CompanySetting).findOneByOrFail({ company_id: ids.A, key: 'pool_return_last_day' });
      expect(marker.value).toBe(today);
      expect(await h.app.get(PoolReturnService).sweep(ids.A)).toMatchObject({ skipped: true, returned: 0 });
    });
    it('never touches another company', async () => {
      expect((await run('owner_B')).body).toMatchObject({ ok: true, returned: 0 });
      expect(await owner('today')).not.toBeNull();
    });
  });
});
