/**
 * الحملات page on /api/campaigns/browse: searched by name or service, filtered by doctor (a campaign of their own, one
 * they are on, or one for all doctors) and by tab, paged by page/limit, with every tab's count under the same filters.
 */
import { bootstrap } from './harness';

describe('Campaigns page: search, doctor filter, tabs and pages', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  const get = async (query = '', who = 'owner_A') => (await h.get(who, `/campaigns/browse${query}`)).body;
  const put = (url: string, body: any) => h.http().put(`/api${url}`).set(h.as('owner_A')).send(body);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Browse A');
    const B = await h.mkCompany('Browse B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r, `${r}-${t}@browse.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.d1 = (await h.post('owner_A', '/doctors', { name: 'د. حمزة' })).body.id;
    ids.d2 = (await h.post('owner_A', '/doctors', { name: 'د. أحمد' })).body.id;
    const mk = async (name: string) => (await h.post('owner_A', '/campaigns', { name })).body.id as number;
    ids.zr = await mk('حملة الزراعة');
    await put(`/campaigns/${ids.zr}/doctors`, { doctorIds: [ids.d1] });
    ids.tq = await mk('حملة التقويم');
    await put(`/campaigns/${ids.tq}/doctors`, { doctorIds: [ids.d1, ids.d2] });
    ids.all = await mk('حملة للجميع');
    await put(`/campaigns/${ids.all}/doctors`, { allDoctors: true, doctorIds: [] });
    ids.off = await mk('حملة متوقفة');
    await put(`/campaigns/${ids.off}/doctors`, { doctorIds: [ids.d2] });
    await put(`/campaigns/${ids.off}/active`, { active: false });
    for (let i = 0; i < 3; i++) await mk(`إضافية ${i}`);
  });
  afterAll(async () => { await h.app?.close(); });

  it('counts every tab, pages by limit, and keeps the newest first', async () => {
    const all = await get();
    expect(all).toMatchObject({ total: 7, page: 1, pages: 1, limit: 50 });
    expect(all.counts).toEqual({ all: 7, active: 6, inactive: 1, noSheet: 7, noForm: 7 });
    const p2 = await get('?limit=3&page=2');
    expect(p2).toMatchObject({ total: 7, page: 2, pages: 3, limit: 3 });
    expect(p2.items.map((c: any) => c.name)).toEqual(['حملة للجميع', 'حملة التقويم', 'حملة الزراعة']);
    expect((await get('?limit=3&page=9')).page).toBe(3); // past the end: the last page
    expect((await get('?tab=inactive')).items.map((c: any) => c.id)).toEqual([ids.off]);
  });

  it('searches the name, folding alef and taa marbuta, and the tab counts follow the search', async () => {
    const r = await get(`?q=${encodeURIComponent('الزراعه')}`);
    expect(r.items.map((c: any) => c.id)).toEqual([ids.zr]);
    expect(r.counts).toMatchObject({ all: 1, active: 1, inactive: 0 });
    expect((await get(`?q=${encodeURIComponent('اضافيه')}`)).total).toBe(3);
  });

  it('filters by doctor: their own campaign, one they are on, and one for all doctors', async () => {
    const d1 = await get(`?doctor_id=${ids.d1}`);
    expect(d1.items.map((c: any) => c.id).sort()).toEqual([ids.zr, ids.tq, ids.all].sort());
    const d2 = await get(`?doctor_id=${ids.d2}&tab=inactive`);
    expect(d2.items.map((c: any) => c.id)).toEqual([ids.off]);
    expect(d2.counts).toMatchObject({ all: 3, active: 2, inactive: 1 });
  });

  it('refuses a bad tab or a page too big, and keeps companies apart', async () => {
    expect((await h.get('owner_A', '/campaigns/browse?tab=x')).status).toBe(400);
    expect((await h.get('owner_A', '/campaigns/browse?limit=500')).status).toBe(400);
    expect((await get('', 'owner_B')).total).toBe(0);
    expect(Array.isArray((await h.get('owner_A', '/campaigns')).body)).toBe(true); // the plain list stays for every other screen
  });
});
