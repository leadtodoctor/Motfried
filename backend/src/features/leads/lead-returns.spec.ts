import { recordReturn, repAddExisting, REOPEN_AFTER_DAYS, rowKey, rowRegisteredAt } from './lead-returns';

const DAY = 24 * 3600 * 1000;

/** A fake manager: answers the lookups and records every write. */
function fakeEm(lead: Record<string, unknown>, seen = false, liveBooking: { at: Date; repId: string | null } | null = null, activeUsers: string[] = []) {
  const writes: { sql: string; params: unknown[] }[] = [];
  return {
    writes,
    em: {
      query: async (sql: string, params: unknown[] = []) => {
        if (/source_key = \?/.test(sql) && /^SELECT/.test(sql.trim())) return seen ? [{ x: 1 }] : [];
        if (/FOR UPDATE/.test(sql)) return [lead];
        if (/FROM bookings b JOIN leads l/.test(sql)) return liveBooking ? [liveBooking] : [];
        if (/^SELECT id FROM users WHERE id = \?/.test(sql)) return activeUsers.includes(String(params[0])) ? [{ id: params[0] }] : [];
        if (/COALESCE\(l\.root_lead_id, l\.id\) AS root/.test(sql)) return [{ id: 7, name: 'Ali', phone: '010', whatsapp: null, altPhone: null, version: lead.version ?? 1, root: 7, campaignName: 'A' }];
        if (/SELECT MAX\(version\)/.test(sql)) return [{ n: lead.version ?? 1 }];
        if (/FROM call_results cr/.test(sql)) return [];
        if (/^SELECT doctor_id AS doctorId FROM campaigns/.test(sql)) return [{ doctorId: 2 }];
        if (/SELECT doctor_id AS doctorId, service_id AS serviceId FROM campaigns/.test(sql)) return [{ doctorId: 2, serviceId: 5 }];
        writes.push({ sql, params });
        return /^\s*INSERT INTO leads/.test(sql) ? { insertId: 99 } : { affectedRows: 1 };
      },
    },
  };
}

const base = { companyId: 'co', leadId: 7, campaignId: 20, doctorId: 2, serviceId: null, source: 'sheet' as const, sourceKey: 'k1' };
const lead = (over: Record<string, unknown> = {}) => ({
  id: 7, status: 'interested', campaignId: 10, leadDoctor: null, campaignDoctor: 1,
  createdAt: new Date(Date.now() - 5 * DAY), lastReturn: null, hasBooking: 0, ...over,
});
const madeLead = (f: ReturnType<typeof fakeEm>) => f.writes.find((w) => /^\s*INSERT INTO leads/.test(w.sql));

describe('recordReturn', () => {
  it('another campaign: a new lead, v2, in that campaign; the first stays as it is and the numbers move to v2', async () => {
    const f = fakeEm(lead());
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date() })).toBe('version');
    const ins = madeLead(f)!;
    expect(ins.params[1]).toBe(20); // campaign
    expect(ins.params[2]).toBeNull(); // the campaign's own doctor: none on the lead
    expect(ins.params.slice(12, 14)).toEqual([2, 7]); // version, root
    expect(f.writes.some((w) => /UPDATE leads/.test(w.sql))).toBe(false);
    expect(f.writes.find((w) => /UPDATE lead_phones/.test(w.sql))!.params.slice(0, 1)).toEqual([99]);
    expect(f.writes.find((w) => /INSERT INTO lead_returns/.test(w.sql))!.params.at(-1)).toBe(99);
  });

  it('booked, even in the same campaign: a new version', async () => {
    const f = fakeEm(lead({ campaignId: 20, hasBooking: 1, version: 2 }));
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date() })).toBe('version');
    expect(madeLead(f)!.params.slice(12, 14)).toEqual([3, 7]);
  });

  it('booked and registering again: the new version goes to the rep of the booking, with a warning, never to the pool', async () => {
    const f = fakeEm(lead({ campaignId: 20, hasBooking: 1, status: 'booked' }), false, { at: new Date('2026-12-20T03:00:00Z'), repId: 'rep1' });
    expect(await recordReturn(f.em as any, { ...base, source: 'public_form', registeredAt: new Date() })).toBe('version');
    const ins = madeLead(f)!;
    expect(ins.params[15]).toBe('rep1'); // owner
    expect(String(ins.params[11])).toMatch(/محجوز بالفعل \(2026-12-20 05:00\)/);
    expect(f.writes.find((w) => /INSERT INTO lead_handovers/.test(w.sql))!.params).toEqual(['co', 99, 'rep1', 'booked_before']);
  });

  it('another doctor\'s ad while the first is still worked: the new version goes to the same rep, marked as the client\'s repeat', async () => {
    const f = fakeEm(lead({ owner: 'rep2', campaignName: 'حملة داماس' }), false, null, ['rep2']);
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date() })).toBe('version');
    const ins = madeLead(f)!;
    expect(ins.params[15]).toBe('rep2');
    expect(String(ins.params[11])).toMatch(/مسجّل أيضًا في «حملة داماس»/);
    expect(f.writes.find((w) => /INSERT INTO lead_handovers/.test(w.sql))!.params).toEqual(['co', 99, 'rep2', 'same_client']);
  });

  it('another doctor\'s ad, the first rep gone or the first lead closed: the pool', async () => {
    const gone = fakeEm(lead({ owner: 'old' }));
    await recordReturn(gone.em as any, { ...base, registeredAt: new Date() });
    expect(madeLead(gone)!.params[15]).toBeNull();
    const done = fakeEm(lead({ owner: 'rep2', status: 'not_interested' }), false, null, ['rep2']);
    await recordReturn(done.em as any, { ...base, registeredAt: new Date() });
    expect(madeLead(done)!.params[15]).toBeNull();
  });

  it('a new version with nothing booked waits in the pool', async () => {
    const f = fakeEm(lead({ status: 'not_interested', campaignId: 20 }));
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date() })).toBe('version');
    expect(madeLead(f)!.params[15]).toBeNull();
    expect(f.writes.some((w) => /lead_handovers/.test(w.sql))).toBe(false);
  });

  it('same campaign, still open: only counted; after the days: a new version', async () => {
    const a = fakeEm(lead({ campaignId: 20 }));
    expect(await recordReturn(a.em as any, { ...base, registeredAt: new Date() })).toBe('repeat');
    expect(madeLead(a)).toBeUndefined();
    const b = fakeEm(lead({ campaignId: 20, createdAt: new Date(Date.now() - (REOPEN_AFTER_DAYS + 1) * DAY) }));
    expect(await recordReturn(b.em as any, { ...base, registeredAt: new Date() })).toBe('version');
  });

  it('a registration already kept is skipped, and record-only makes no lead', async () => {
    expect(await recordReturn(fakeEm(lead(), true).em as any, { ...base, registeredAt: new Date() })).toBeNull();
    const f = fakeEm(lead());
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date(), recordOnly: true })).toBe('repeat');
    expect(madeLead(f)).toBeUndefined();
  });
});

describe('repAddExisting', () => {
  const add = { companyId: 'co', userId: 'me', leadId: 7, campaignId: 20, serviceId: null, name: 'Ali', ownerActive: false };
  it('same campaign, still in the pool: becomes the rep\'s at once, marked contacted', async () => {
    const f = fakeEm(lead({ campaignId: 20, owner: null }));
    expect(await repAddExisting(f.em as any, add)).toEqual({ action: 'claimed', leadId: 7 });
    expect(f.writes.find((w) => /UPDATE leads SET owner_user_id/.test(w.sql))!.sql).toMatch(/contacted_before = 1/);
    expect(madeLead(f)).toBeUndefined();
  });
  it('same campaign with another active rep: left with them', async () => {
    const f = fakeEm(lead({ campaignId: 20, owner: 'other' }));
    expect((await repAddExisting(f.em as any, { ...add, ownerActive: true })).action).toBe('taken');
    expect(f.writes).toHaveLength(0);
  });
  it('another campaign: the rep\'s own new version, from the call center', async () => {
    const f = fakeEm(lead({ owner: 'other' }));
    expect(await repAddExisting(f.em as any, { ...add, ownerActive: true })).toEqual({ action: 'version', leadId: 99 });
    const ins = madeLead(f)!;
    expect(ins.params).toContain('manual_rep');
    expect(ins.params).toContain('me');
    expect(f.writes.find((w) => /INSERT INTO lead_returns/.test(w.sql))!.sql).toMatch(/'rep','version'/);
  });
});

describe('sheet rows', () => {
  it('reads the ad platform time and keys a row by its lead id', () => {
    const row = { id: 'l:123456789', created_time: '2026-12-13T04:01:47-05:00' };
    expect(rowRegisteredAt(row)?.toISOString()).toBe('2026-12-13T09:01:47.000Z');
    expect(rowKey('S', row, '01000000000', 9)).toBe('g:S:l:123456789');
    expect(rowKey('S', { name: 'x' }, '01000000000', 9)).toBe('g:S:01000000000:r9');
  });
});
