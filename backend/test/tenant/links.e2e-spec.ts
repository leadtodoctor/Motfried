/** Which campaigns each rep draws from (linking is by campaign only), and the suggested backups. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { UserDoctor } from '../../src/domain/core/user-doctor.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';

describe('Distribution: rep-to-campaign links', () => {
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

  it('links by campaign only: three slots with validation, and refuses outsiders', async () => {
    expect((await put('r1', ids.r1, { primaryCampaignId: ids.cdA })).status).toBe(403);
    expect((await put('admin', ids.r1, { primaryCampaignId: ids.cdA, secondaryCampaignId: ids.cdA })).body.message).toContain('خانتين');
    expect((await put('admin', ids.r1, { primaryCampaignId: ids.cdX })).body.message).toContain('متوقف');
    expect((await put('admin', ids.r1, { primaryDoctorId: ids.dA })).body.message).toContain('بالحملات فقط'); // a doctor alone is no longer a link
    expect((await put('admin', ids.r1, { primaryCampaignId: 999999 })).status).toBe(404);
    expect((await put('admin', ids.tl1, { primaryCampaignId: ids.cdA })).status).toBe(404); // not a sales rep
    const ok = await put('tl1', ids.r1, { primaryCampaignId: ids.cdA, secondaryCampaignId: ids.cdB });
    expect(ok.body).toMatchObject({ ok: true, primaryCampaignId: ids.cdA, secondaryCampaignId: ids.cdB, tertiaryCampaignId: null, primaryDoctorId: ids.dA, warnings: [], warning: null });
    const rows = await h.db.getRepository(UserDoctor).find({ where: { company_id: ids.A, user_id: ids.r1 } });
    expect(rows.map((r) => [r.rank, Number(r.campaign_id), Number(r.doctor_id)]).sort()).toEqual([['primary', ids.cdA, ids.dA], ['secondary', ids.cdB, ids.dB]].sort());
  });

  it('keeps an older whole-doctor link untouched until a campaign is picked for that slot', async () => {
    await h.db.getRepository(UserDoctor).update({ company_id: ids.A, user_id: ids.r1, rank: 'secondary' } as any, { campaign_id: null } as any);
    const kept = await put('admin', ids.r1, { primaryCampaignId: ids.cdA, secondaryDoctorId: ids.dB });
    expect(kept.body).toMatchObject({ ok: true, secondaryCampaignId: null, secondaryDoctorId: ids.dB });
    expect((await put('admin', ids.r1, { primaryCampaignId: ids.cdA, secondaryDoctorId: ids.dC })).status).toBe(400); // a new whole-doctor link is refused
    expect((await put('admin', ids.r1, { primaryCampaignId: ids.cdA, secondaryCampaignId: ids.cdB })).body.secondaryCampaignId).toBe(ids.cdB);
  });

  it('warns when a campaign with waiting leads is left with nobody', async () => {
    const res = await put('admin', ids.r1, { primaryCampaignId: ids.cdB });
    expect(res.body.warnings).toHaveLength(1);
    expect(res.body.warnings[0]).toMatchObject({ campaignId: ids.cdA, unowned: 12 });
    expect(res.body.warning).toContain('لن يسحبها أحد');
  });

  it('lists the assignments with the week\'s activity and who is away today', async () => {
    await put('admin', ids.r2, { primaryCampaignId: ids.cdA });
    await h.post('admin', '/performance/attendance', { userId: ids.r3, kind: 'absent' });
    const res = await h.get('tl1', '/distribution/assignments');
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.reps.map((r: any) => [r.name, r]));
    expect(by.r1).toMatchObject({ primaryCampaignId: ids.cdB, primaryDoctorName: 'د. ب', secondaryCampaignId: null, recentCalls: 0, away: false });
    expect(by.r2.primaryCampaignId).toBe(ids.cdA);
    expect(by.r3.away).toBe(true);
    expect(res.body.windowDays).toBe(7);
    expect(res.body.campaigns.map((c: any) => c.id)).not.toContain(ids.cdX); // a stopped doctor's campaign is not offered
  });

  it('suggests only backup campaigns, proportional to what they produce, and applies exactly that', async () => {
    const sug = await h.get('tl1', '/distribution/links/suggest');
    expect(sug.status).toBe(200);
    expect(sug.body.campaigns.find((c: any) => c.id === ids.cdA).volume).toBe(12);
    expect(sug.body.campaigns.find((c: any) => c.id === ids.cdC).volume).toBe(0);
    for (const c of sug.body.changes) {
      expect([c.secondaryCampaignId, c.tertiaryCampaignId]).not.toContain(ids.cdC); // a campaign with no leads is never attached
      expect(c.secondaryCampaignId === null || c.secondaryCampaignId !== c.tertiaryCampaignId).toBe(true);
    }
    const planned = sug.body.changes.filter((c: any) => c.changed).length;
    const before = await h.db.getRepository(UserDoctor).find({ where: { company_id: ids.A, rank: 'primary' } });
    const applied = await h.post('tl1', '/distribution/links/apply', {});
    expect(applied.body).toEqual({ ok: true, changedCount: planned });
    const after = await h.db.getRepository(UserDoctor).find({ where: { company_id: ids.A, rank: 'primary' } });
    expect(after.map((r) => [r.user_id, r.campaign_id]).sort()).toEqual(before.map((r) => [r.user_id, r.campaign_id]).sort()); // primaries untouched
    for (const r of await h.db.getRepository(UserDoctor).find({ where: { company_id: ids.A } })) expect(r.campaign_id).not.toBeNull(); // every link names a campaign
    const again = await h.get('tl1', '/distribution/links/suggest');
    expect(again.body.changes.every((c: any) => !c.changed)).toBe(true);
    expect((await h.get('r1', '/distribution/links/suggest')).status).toBe(403);
  });
});
