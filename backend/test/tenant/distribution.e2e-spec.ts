/** Phase 3a: workload, pool, manual redistribution, return to pool, unworked claims, weekly day off. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Lead } from '../../src/domain/core/lead.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';
import { LeadHandover } from '../../src/domain/history/lead-handover.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';

describe('Distribution: workload, pool, redistribute, return to pool', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const hoursAgo = (n: number) => new Date(Date.now() - n * 3600e3);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Dist A');
    const B = await h.mkCompany('Dist B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    ids.A = A.id;
    for (const r of ['owner', 'admin']) {
      ids[`${r}_A`] = (await h.mkUser(r, `${r}-a@d.test`, A.id, r)).id;
      h.tokenFor(`${r}_A`, ids[`${r}_A`]);
    }
    ids.owner_B = (await h.mkUser('owner', 'owner-b@d.test', B.id, 'owner')).id;
    h.tokenFor('owner_B', ids.owner_B);
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    const mem = (userId: string, team: number) => h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: userId }, { team_id: team });
    for (const [key, role, team] of [['tl1', 'team_lead', 1], ['tl2', 'team_lead', 2], ['s1', 'sales', 1], ['s2', 'sales', 1], ['s3', 'sales', 1], ['s4', 'sales', 2]] as const) {
      ids[key] = (await h.mkUser(key, `${key}@d.test`, A.id, role)).id;
      await mem(ids[key], team === 1 ? ids.t1 : ids.t2);
      h.tokenFor(key, ids[key]);
    }
    ids.d1 = await fx.mkDoctor(A.id, 'د. واحد', { team_id: ids.t1 });
    ids.c1 = await fx.mkCampaign(A.id, ids.d1);
    ids.d2 = await fx.mkDoctor(A.id, 'د. اتنين', { team_id: ids.t2 });
    ids.c2 = await fx.mkCampaign(A.id, ids.d2);
    await fx.link(A.id, ids.s2, ids.d1, 'primary');
    const mk = async (label: string, owner: string | null, status: string, extra: any = {}) =>
      (ids[label] = (await fx.mkLead(A.id, ids.c1, label, { owner_user_id: owner ? ids[owner] : null, status, claimed_at: owner ? hoursAgo(1) : null, ...extra })).id);
    await mk('n1', 's1', 'new'); await mk('n2', 's1', 'new'); await mk('na1', 's1', 'no_answer');
    await mk('int1', 's1', 'interested'); await mk('fu1', 's1', 'follow_up'); await mk('bk1', 's1', 'booked');
    await mk('done1', 's1', 'not_interested');
    await mk('p1', null, 'new'); await mk('p2', null, 'no_answer'); await mk('p3', null, 'interested');
    await h.db.getRepository(Booking).save({ company_id: A.id, lead_id: ids.bk1, booked_by_user_id: ids.s1, reminder_owner_user_id: ids.s1, contacted_at: hoursAgo(1), scheduled_for: new Date(Date.now() + 86400e3), status: 'scheduled' } as any);
    await h.db.getRepository(Reminder).save({ company_id: A.id, lead_id: ids.fu1, user_id: ids.s1, remind_at: new Date(Date.now() + 3600e3), reason: 'follow_up' } as any);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('access', () => {
    it('needs leads.manage; sales are refused, other companies see nothing', async () => {
      for (const p of ['workload', 'pool', 'unworked-claims']) {
        expect((await h.get('s1', `/distribution/${p}`)).status).toBe(403);
        expect((await h.get('tl1', `/distribution/${p}`)).status).toBe(200);
      }
      expect((await h.get('owner_B', '/distribution/workload')).body.reps).toEqual([]);
      expect((await h.post('s1', '/distribution/return-to-pool', { fromUserId: ids.s1 })).status).toBe(403);
    });
  });

  describe('workload and pool', () => {
    it('lists reps with open counts split by kind; a team lead sees only their team', async () => {
      const res = await h.get('admin_A', '/distribution/workload');
      expect(res.status).toBe(200);
      expect(res.body.reps.map((r: any) => r.name).sort()).toEqual(['s1', 's2', 's3', 's4']);
      const s1 = res.body.reps.find((r: any) => r.id === ids.s1);
      expect(s1).toMatchObject({ activeCount: 6, todayCount: 7, totalCount: 7, active: true, activeByKind: { new: 2, no_answer: 1, interested: 1, follow_up: 1, booked: 1 } });
      expect(res.body.reps.find((r: any) => r.id === ids.s2).primaryDoctorName).toBe('د. واحد');
      const tl = await h.get('tl2', '/distribution/workload');
      expect(tl.body.reps.map((r: any) => r.name)).toEqual(['s4']);
    });
    it('shows what waits per campaign and who is linked (an older whole-doctor link reaches its campaigns)', async () => {
      const res = await h.get('admin_A', '/distribution/pool');
      const c1 = res.body.campaigns.find((c: any) => c.id === ids.c1);
      expect(c1).toMatchObject({ unowned: 2, doctorName: 'د. واحد', linkedReps: [{ id: ids.s2, name: 's2', rank: 'primary' }] });
      const c2 = res.body.campaigns.find((c: any) => c.id === ids.c2);
      expect(c2).toMatchObject({ unowned: 0, linkedReps: [] });
      expect((await h.get('tl2', '/distribution/pool')).body.campaigns.map((c: any) => c.id)).toEqual([ids.c2]);
    });
  });

  describe('redistribute', () => {
    const redistribute = (who: string, body: any) => h.post(who, '/distribution/redistribute', body);
    it('validates the people involved', async () => {
      expect((await redistribute('admin_A', { fromUserId: ids.s1, toUserIds: [] })).status).toBe(400);
      expect((await redistribute('admin_A', { fromUserId: ids.s1, toUserIds: [ids.s1] })).status).toBe(400);
      expect((await redistribute('admin_A', { fromUserId: ids.s1, toUserIds: [ids.s4] })).status).toBe(400); // another team
      expect((await redistribute('admin_A', { fromUserId: ids.owner_A, toUserIds: [ids.s2] })).status).toBe(404);
      expect((await redistribute('tl2', { fromUserId: ids.s1, toUserIds: [ids.s2] })).status).toBe(403); // not their team
      expect((await redistribute('admin_A', { fromUserId: ids.s1, toUserIds: [ids.s2], kinds: ['bogus'] })).status).toBe(400);
    });
    it('hands the chosen kinds out round-robin, restarting the clock, with the reminder call and the promised call following', async () => {
      const before = await h.db.getRepository(Lead).findOneByOrFail({ id: ids.n1 });
      const res = await redistribute('tl1', { fromUserId: ids.s1, toUserIds: [ids.s2, ids.s3], kinds: ['new', 'follow_up', 'booked'] });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, movedCount: 4, remainingCount: 0, fromName: 's1' });
      expect(res.body.perRep.map((p: any) => p.count)).toEqual([2, 2]);
      const moved = await h.db.getRepository(Lead).find({ where: [{ id: ids.n1 }, { id: ids.n2 }, { id: ids.fu1 }, { id: ids.bk1 }] });
      expect(moved.every((l) => l.owner_user_id === ids.s2 || l.owner_user_id === ids.s3)).toBe(true);
      expect(moved.find((l) => l.id === ids.n1)!.first_claimed_at!.getTime()).toBe(before.claimed_at!.getTime());
      expect(moved[0].claimed_at!.getTime()).toBeGreaterThan(before.claimed_at!.getTime());
      const holderOf = (id: number) => moved.find((l) => l.id === id)!.owner_user_id;
      expect((await h.db.getRepository(Booking).findOneByOrFail({ lead_id: ids.bk1 })).reminder_owner_user_id).toBe(holderOf(ids.bk1));
      expect((await h.db.getRepository(Reminder).findOneByOrFail({ lead_id: ids.fu1 })).user_id).toBe(holderOf(ids.fu1));
      expect(await h.db.getRepository(LeadHandover).count({ where: { company_id: ids.A, reason: 'redistributed' } })).toBe(4);
      // what was not named stays
      expect((await h.db.getRepository(Lead).findOneByOrFail({ id: ids.int1 })).owner_user_id).toBe(ids.s1);
    });
    it('count limits a partial hand-over; nothing of that kind left is a 400', async () => {
      const res = await redistribute('admin_A', { fromUserId: ids.s1, toUserIds: [ids.s3], count: 1 });
      expect(res.body).toMatchObject({ movedCount: 1, remainingCount: 1 });
      expect((await redistribute('admin_A', { fromUserId: ids.s1, toUserIds: [ids.s3], kinds: ['new'] })).status).toBe(400);
    });
  });

  describe('return to pool', () => {
    it('sends back only new / no-answer leads, keeps interested ones and says so', async () => {
      await h.db.getRepository(Lead).update({ id: ids.n1 }, { owner_user_id: ids.s2, status: 'new', whatsapp_sent_at: new Date() });
      await h.db.getRepository(Lead).update({ id: ids.n2 }, { owner_user_id: ids.s2, status: 'no_answer' });
      await h.db.getRepository(Lead).update({ id: ids.int1 }, { owner_user_id: ids.s2 });
      expect((await h.post('admin_A', '/distribution/return-to-pool', { fromUserId: ids.s2, kinds: ['interested'] })).status).toBe(400);
      const res = await h.post('admin_A', '/distribution/return-to-pool', { fromUserId: ids.s2 });
      expect(res.status).toBe(200);
      expect(res.body.returnedCount).toBeGreaterThanOrEqual(2);
      expect(res.body.keptCount).toBeGreaterThanOrEqual(1);
      expect(res.body.note).toContain('بتفضل');
      const n1 = await h.db.getRepository(Lead).findOneByOrFail({ id: ids.n1 });
      expect(n1).toMatchObject({ owner_user_id: null, claimed_at: null, whatsapp_sent_at: null });
      expect((await h.db.getRepository(Lead).findOneByOrFail({ id: ids.int1 })).owner_user_id).toBe(ids.s2);
      expect(await h.db.getRepository(LeadHandover).count({ where: { company_id: ids.A, reason: 'returned' } })).toBeGreaterThanOrEqual(2);
      const again = await h.post('admin_A', '/distribution/return-to-pool', { fromUserId: ids.s2 });
      expect(again.status).toBe(400);
      expect(again.body.keptCount).toBeGreaterThanOrEqual(1);
    });
  });

  describe('unworked claims and the weekly day off', () => {
    it('lists reps holding leads claimed today with no real call since', async () => {
      await h.db.getRepository(Lead).update({ id: ids.p1 }, { owner_user_id: ids.s3, status: 'new', claimed_at: new Date() });
      await fx.mkResult(ids.A, ids.p1, ids.s3, 'interested', new Date(Date.now() + 1000));
      await h.db.getRepository(Lead).update({ id: ids.p2 }, { owner_user_id: ids.s3, status: 'no_answer', claimed_at: new Date() });
      const res = await h.get('admin_A', '/distribution/unworked-claims');
      expect(res.status).toBe(200);
      const s3 = res.body.reps.find((r: any) => r.id === ids.s3);
      expect(s3.uncalled).toBeGreaterThanOrEqual(1);
      expect(res.body.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
    it('weekly off defaults to Friday, is readable by managers and changed only with settings.manage', async () => {
      expect((await h.get('tl1', '/settings/weekly-off')).body).toEqual({ days: [5] });
      expect((await h.http().put('/api/settings/weekly-off').set(h.as('tl1')).send({ days: [4, 5] })).status).toBe(403);
      const put = await h.http().put('/api/settings/weekly-off').set(h.as('admin_A')).send({ days: [5, 4, 5] });
      expect(put.body).toEqual({ days: [4, 5] });
      expect((await h.get('tl1', '/settings/weekly-off')).body).toEqual({ days: [4, 5] });
      expect((await h.http().put('/api/settings/weekly-off').set(h.as('admin_A')).send({ days: [0, 1, 2, 3, 4, 5, 6] })).status).toBe(400);
      expect((await h.http().put('/api/settings/weekly-off').set(h.as('admin_A')).send({ days: [9] })).status).toBe(400);
      expect((await h.get('owner_B', '/settings/weekly-off')).body).toEqual({ days: [5] });
    });
  });
});
