/** Phase 3c: which doctors each rep draws from, and the suggested backups. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { UserDoctor } from '../../src/domain/core/user-doctor.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';

describe('Distribution: rep-to-doctor links', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const put = (who: string, rep: string, body: any) => h.http().put(`/api/distribution/reps/${rep}/doctors`).set(h.as(who)).send(body);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Links A');
    await h.subscribe(A.id);
    ids.A = A.id;
    ids.admin = (await h.mkUser('admin', 'admin@l.test', A.id, 'admin')).id;
    h.tokenFor('admin', ids.admin);
    ids.t1 = (await h.post('admin', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('admin', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [k, role, team] of [['tl1', 'team_lead', ids.t1], ['tl2', 'team_lead', ids.t2], ['r1', 'sales', ids.t1], ['r2', 'sales', ids.t1], ['r3', 'sales', ids.t1]] as const) {
      ids[k] = (await h.mkUser(k, `${k}@l.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[k] }, { team_id: team });
      h.tokenFor(k, ids[k]);
    }
    for (const [k, name, team, extra] of [['dA', 'أ', ids.t1, {}], ['dB', 'ب', ids.t1, {}], ['dC', 'ج', ids.t1, {}], ['dX', 'موقوف', ids.t1, { active: false }], ['dT2', 'فريق2', ids.t2, {}]] as const) {
      ids[k] = await fx.mkDoctor(A.id, `د. ${name}`, { team_id: team, ...extra });
      ids[`c${k}`] = await fx.mkCampaign(A.id, ids[k]);
    }
    for (let i = 0; i < 12; i++) await fx.mkLead(A.id, ids.cdA, `a${i}`);
    for (let i = 0; i < 4; i++) await fx.mkLead(A.id, ids.cdB, `b${i}`);
  });
  afterAll(async () => { await h.app?.close(); });

  it('sets the three slots with validation, and refuses outsiders', async () => {
    expect((await put('r1', ids.r1, { primaryDoctorId: ids.dA })).status).toBe(403);
    expect((await put('admin', ids.r1, { primaryDoctorId: ids.dA, secondaryDoctorId: ids.dA })).body.message).toContain('أكتر من خانة');
    expect((await put('admin', ids.r1, { primaryDoctorId: ids.dX })).body.message).toContain('متوقف');
    expect((await put('admin', ids.r1, { primaryDoctorId: ids.dT2 })).body.message).toContain('نفس فريق');
    expect((await put('admin', ids.r1, { primaryDoctorId: 999999 })).status).toBe(404);
    expect((await put('tl2', ids.r1, { primaryDoctorId: ids.dA })).status).toBe(403);
    expect((await put('admin', ids.tl1, { primaryDoctorId: ids.dA })).status).toBe(404); // not a sales rep
    const ok = await put('tl1', ids.r1, { primaryDoctorId: ids.dA, secondaryDoctorId: ids.dB });
    expect(ok.body).toMatchObject({ ok: true, primaryDoctorId: ids.dA, secondaryDoctorId: ids.dB, tertiaryDoctorId: null, warnings: [], warning: null });
    expect(await h.db.getRepository(UserDoctor).count({ where: { company_id: ids.A, user_id: ids.r1 } })).toBe(2);
  });

  it('warns when a doctor with waiting leads is left with nobody', async () => {
    const res = await put('admin', ids.r1, { primaryDoctorId: ids.dB });
    expect(res.body.warnings).toHaveLength(1);
    expect(res.body.warnings[0]).toMatchObject({ doctorId: ids.dA, unowned: 12 });
    expect(res.body.warning).toContain('محدش هيقدر يسحبها');
  });

  it('lists the assignments with the week\'s activity and who is away today', async () => {
    await put('admin', ids.r2, { primaryDoctorId: ids.dA });
    await h.post('admin', '/performance/attendance', { userId: ids.r3, kind: 'absent' });
    const res = await h.get('tl1', '/distribution/assignments');
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.reps.map((r: any) => [r.name, r]));
    expect(by.r1).toMatchObject({ primaryDoctorId: ids.dB, primaryDoctorName: 'د. ب', secondaryDoctorId: null, recentCalls: 0, away: false });
    expect(by.r2.primaryDoctorName).toBe('د. أ');
    expect(by.r3.away).toBe(true);
    expect(res.body.windowDays).toBe(7);
    expect((await h.get('tl2', '/distribution/assignments')).body.reps).toEqual([]);
  });

  it('suggests only backups, proportional to what clinics produce, and applies exactly that', async () => {
    expect((await h.get('admin', '/distribution/links/suggest')).status).toBe(400); // an admin must name the team
    const sug = await h.get('admin', `/distribution/links/suggest?teamId=${ids.t1}`);
    expect(sug.status).toBe(200);
    expect(sug.body.doctors.find((d: any) => d.id === ids.dA).volume).toBe(12);
    expect(sug.body.doctors.find((d: any) => d.id === ids.dC).volume).toBe(0);
    for (const c of sug.body.changes) {
      expect([c.secondaryDoctorId, c.tertiaryDoctorId]).not.toContain(ids.dC); // a clinic with no leads is never attached
      expect(c.secondaryDoctorId === null || c.secondaryDoctorId !== c.tertiaryDoctorId).toBe(true);
    }
    const planned = sug.body.changes.filter((c: any) => c.changed).length;
    const before = await h.db.getRepository(UserDoctor).find({ where: { company_id: ids.A, rank: 'primary' } });
    const applied = await h.post('tl1', '/distribution/links/apply', {});
    expect(applied.body).toEqual({ ok: true, changedCount: planned });
    const after = await h.db.getRepository(UserDoctor).find({ where: { company_id: ids.A, rank: 'primary' } });
    expect(after.map((r) => [r.user_id, r.doctor_id]).sort()).toEqual(before.map((r) => [r.user_id, r.doctor_id]).sort()); // primaries untouched
    const again = await h.get('tl1', '/distribution/links/suggest');
    expect(again.body.changes.every((c: any) => !c.changed)).toBe(true);
    expect((await h.get('r1', '/distribution/links/suggest')).status).toBe(403);
  });
});
