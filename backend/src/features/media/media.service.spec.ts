import { MediaService } from './media.service';

/** A DataSource whose query() answers by what the SQL asks for. */
function fakeDs(data: { leads: { id: number; at: string; status: string; booked?: boolean; examined?: boolean; plan?: boolean }[]; made: string[]; visits: string[] }) {
  const inRange = (at: string, args: unknown[]) => {
    const [start, end] = args.slice(-2) as string[];
    return at >= start && at < end;
  };
  return {
    query: async (sql: string, args: unknown[] = []) => {
      if (sql.includes('SELECT id, name FROM doctors')) return [{ id: 1, name: 'DAMAS' }];
      if (sql.includes('MIN(l.created_at) AS firstAt')) return [{ firstAt: data.leads.map((l) => l.at).sort()[0] ?? null }];
      if (sql.includes('AS plan')) {
        return data.leads.filter((l) => inRange(l.at, args)).map((l) => ({ id: l.id, at: l.at, status: l.status, booked: l.booked ? 1 : 0, examined: l.examined ? 1 : 0, plan: l.plan ? 1 : 0 }));
      }
      if (sql.includes('SELECT l.created_at AS at')) return data.leads.filter((l) => inRange(l.at, args)).map((l) => ({ at: l.at }));
      if (sql.includes('SELECT b.created_at AS at')) return data.made.filter((at) => inRange(at, args)).map((at) => ({ at }));
      if (sql.includes('b.scheduled_for AS at')) return data.visits.filter((at) => inRange(at, args)).map((at) => ({ at }));
      if (sql.includes('FROM companies WHERE id')) return [{ industry: 'clinic', terms: null, features: null }];
      // the company's own status names («حالات العملاء»): none set, so the template's words stand
      if (sql.includes('FROM lead_statuses')) return [];
      throw new Error(`unexpected query: ${sql}`);
    },
  } as any;
}

describe('MediaService', () => {
  beforeAll(() => jest.useFakeTimers().setSystemTime(new Date('2026-11-18T10:00:00Z')));
  afterAll(() => jest.useRealTimers());

  // Cairo is UTC+2 in November: 22:30 UTC on the 1st is already the 2nd in Cairo.
  const leads = [
    { id: 1, at: '2026-11-01 08:00:00', status: 'interested' },
    { id: 2, at: '2026-11-02 09:00:00', status: 'booked', booked: true },
    { id: 3, at: '2026-11-03 09:00:00', status: 'examined', booked: true, examined: true, plan: true },
    { id: 4, at: '2026-11-04 09:00:00', status: 'not_interested' },
    { id: 5, at: '2026-11-05 09:00:00', status: 'unreachable' },
    { id: 6, at: '2026-11-07 22:30:00', status: 'no_answer' }, // Cairo 8 Nov: week two
    { id: 7, at: '2026-11-16 09:00:00', status: 'new' },
  ];

  it('splits the month into weeks, shows results three days after a week ends, and counts by Cairo day', async () => {
    const svc = new MediaService(fakeDs({ leads, made: [], visits: [] }));
    const r = await svc.weekly('c', { doctor_id: '1', month: '2026-11' });
    expect(r.weeks.map((w) => [w.from, w.to, w.state, w.leads])).toEqual([
      ['2026-11-01', '2026-11-07', 'ready', 5],
      ['2026-11-08', '2026-11-14', 'ready', 1],
      ['2026-11-15', '2026-11-21', 'running', 1],
      ['2026-11-22', '2026-11-30', 'future', null],
    ]);
    expect(r.weeks[0].results).toEqual({
      interested: { n: 1, pct: 20 }, notInterested: { n: 1, pct: 20 }, unreached: { n: 1, pct: 20 },
      booked: { n: 2, pct: 40 }, examined: { n: 1, pct: 20 }, plan: { n: 1, pct: 20 },
    });
    expect(r.weeks[2].results).toBeNull();
    expect(r.weeks[2].readyOn).toBe('2026-11-24');
    expect(r.months[0]).toBe('2026-11');
  });

  it('counts the period day by day, never starts before the first lead, and judges the last week', async () => {
    const many = [] as typeof leads;
    let id = 100;
    // ten leads a week for eight weeks before the last one, then twenty in the last week (11-17 Nov)
    let n = 0;
    for (let d = new Date('2026-09-16T09:00:00Z'); d < new Date('2026-11-11T00:00:00Z'); d = new Date(d.getTime() + 86400000)) {
      if (n++ % 2 === 0) many.push({ id: id++, at: d.toISOString().slice(0, 19).replace('T', ' '), status: 'interested' });
    }
    for (let i = 11; i <= 17; i++) for (let k = 0; k < 3; k++) many.push({ id: id++, at: `2026-11-${i} 1${k}:00:00`, status: 'new' });
    const svc = new MediaService(fakeDs({ leads: many, made: ['2026-11-12 10:00:00'], visits: ['2026-11-13 10:00:00'] }));
    const r = await svc.dashboard('c', { doctor_id: '1', from: '2026-01-01' });
    expect(r.from).toBe('2026-09-16'); // clamped to the first lead
    expect(r.to).toBe('2026-11-18');
    expect(r.totals.leads).toBe(many.length);
    expect(r.daily.find((d) => d.day === '2026-11-12')).toMatchObject({ leads: 3, bookings: 1, examined: 0 });
    expect(r.daily.find((d) => d.day === '2026-11-13')).toMatchObject({ examined: 1 });
    expect(r.weeks).toHaveLength(12);
    expect(r.verdict?.from).toBe('2026-11-11');
    expect(r.verdict?.rows[0]).toMatchObject({ key: 'leads', value: 21 });
    expect(r.verdict?.rows[0].change).toBeGreaterThan(0);
    expect(r.statuses.find((s) => s.status === 'new')?.n).toBe(21);
  });

  it('lists every campaign with its results, keeps active ones with no leads, hides idle inactive ones, and stays in the company', async () => {
    const seen: { sql: string; args: unknown[] }[] = [];
    const ds = {
      query: async (sql: string, args: unknown[] = []) => {
        seen.push({ sql, args });
        if (sql.includes('FROM campaigns c\n')) {
          return [
            { id: 1, name: 'Botox', active: 1, doctorId: 1, allDoctors: 0, doctorName: 'DAMAS', serviceName: null, formSlug: 'x', formEnabled: 1, doctorCount: 0, sheets: 2, firstAt: '2026-11-01 08:00:00', lastAt: '2026-11-17 08:00:00' },
            { id: 2, name: 'Quiet', active: 1, doctorId: null, allDoctors: 1, doctorName: null, serviceName: null, formSlug: null, formEnabled: 0, doctorCount: 0, sheets: 0, firstAt: null, lastAt: null },
            { id: 3, name: 'Old', active: 0, doctorId: null, allDoctors: 0, doctorName: null, serviceName: null, formSlug: null, formEnabled: 0, doctorCount: 3, sheets: 0, firstAt: null, lastAt: null },
          ];
        }
        if (sql.includes('AS calls')) return [{ campaignId: 1, calls: 25 }];
        if (sql.includes('GROUP BY l.campaign_id')) {
          return [{ campaignId: 1, leads: 10, called: 8, reached: 6, waiting: 2, interested: 2, notInterested: 1, unreached: 2, booked: 4, examined: 2, noShow: 1, plans: 1 }];
        }
        throw new Error(`unexpected query: ${sql}`);
      },
    } as any;
    const r = await new MediaService(ds).campaigns('co', { from: '2026-11-01', to: '2026-11-30' });
    expect(r.to).toBe('2026-11-18'); // never past today
    expect(r.rows.map((x) => x.id)).toEqual([1, 2]);
    expect(r.rows[0]).toMatchObject({ leads: 10, calls: 25, booked: 4, form: true, sheets: 2, rates: { reached: 60, booked: 40, examined: 20, showUp: 50, plans: 50 } });
    expect(r.rows[1]).toMatchObject({ leads: 0, allDoctors: true, rates: { booked: 0 } });
    expect(r.totals).toMatchObject({ leads: 10, calls: 25, booked: 4 });
    expect(seen.every((q) => q.args[0] === 'co')).toBe(true);
  });
});
