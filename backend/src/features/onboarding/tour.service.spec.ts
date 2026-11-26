import { TourService, tourKey } from './tour.service';

/** An in-memory stand-in for the company settings table, enough for the tour flag. */
function fakeDs() {
  const rows: { company_id: string; key: string; value: string | null }[] = [];
  const repo = {
    findOne: async ({ where }: any) => rows.find((r) => r.company_id === where.company_id && r.key === where.key) ?? null,
    create: (v: any) => ({ ...v }),
    save: async (v: any) => { if (!rows.includes(v)) rows.push(v); return v; },
    delete: async (where: any) => { const i = rows.findIndex((r) => r.company_id === where.company_id && r.key === where.key); if (i >= 0) rows.splice(i, 1); },
  };
  return { ds: { getRepository: () => repo } as any, rows };
}

const user = (over: Record<string, unknown> = {}) => ({ id: 'u1', email: 'a@b.c', name: 'A', company_id: 'c1', role: 'owner', permissions: [], platform_role: null, ...over }) as any;

describe('welcome tour flag', () => {
  it('is unseen until marked, then seen with a time, per user and company', async () => {
    const { ds, rows } = fakeDs();
    const s = new TourService(ds);
    expect(await s.status(user())).toEqual({ seen: false, seenAt: null });
    const done = await s.mark(user());
    expect(done.seen).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe(tourKey('u1'));
    expect((await s.status(user())).seen).toBe(true);
    expect((await s.status(user({ id: 'u2' }))).seen).toBe(false);
    await s.mark(user());
    expect(rows).toHaveLength(1);
  });

  it('can be reset so the tour opens again', async () => {
    const { ds, rows } = fakeDs();
    const s = new TourService(ds);
    await s.mark(user());
    expect(await s.mark(user(), false)).toEqual({ seen: false, seenAt: null });
    expect(rows).toHaveLength(0);
  });

  it('a platform admin viewing a company never marks it for the company', async () => {
    const { ds, rows } = fakeDs();
    const s = new TourService(ds);
    expect((await s.mark(user({ view_as: true }))).seen).toBe(false);
    expect(rows).toHaveLength(0);
  });
});
