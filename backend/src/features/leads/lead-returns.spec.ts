import { recordReturn, REOPEN_AFTER_DAYS, rowKey, rowRegisteredAt } from './lead-returns';

const DAY = 24 * 3600 * 1000;

/** A fake manager: answers the lead lookup and records every write. */
function fakeEm(lead: Record<string, unknown>, seen = false) {
  const writes: { sql: string; params: unknown[] }[] = [];
  return {
    writes,
    em: {
      query: async (sql: string, params: unknown[] = []) => {
        if (/source_key = \?/.test(sql) && /^SELECT/.test(sql.trim())) return seen ? [{ x: 1 }] : [];
        if (/FROM leads l JOIN campaigns/.test(sql)) return [lead];
        if (/SELECT doctor_id AS doctorId FROM campaigns/.test(sql)) return [{ doctorId: 2 }];
        writes.push({ sql, params });
        return { affectedRows: 1 };
      },
    },
  };
}

const base = { companyId: 'co', leadId: 7, campaignId: 20, doctorId: 2, serviceId: null, source: 'sheet' as const, sourceKey: 'k1' };
const lead = (over: Record<string, unknown> = {}) => ({
  id: 7, status: 'interested', campaignId: 10, leadDoctor: null, campaignDoctor: 1, owner: 'rep1',
  createdAt: new Date(Date.now() - 5 * DAY), lastReturn: null, hasBooking: 0, ...over,
});

describe('recordReturn', () => {
  it('moves a lead to the doctor the person registered for, back to new in the pool', async () => {
    const f = fakeEm(lead());
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date() })).toBe('moved');
    const upd = f.writes.find((w) => /UPDATE leads SET campaign_id/.test(w.sql))!;
    expect(upd.sql).toMatch(/status = 'new'/);
    expect(upd.sql).toMatch(/owner_user_id = NULL/);
    expect(upd.params.slice(0, 2)).toEqual([20, null]); // the campaign's own doctor: none on the lead
    expect(f.writes.some((w) => /lead_handovers/.test(w.sql))).toBe(true);
  });

  it('keeps a lead with a booking where it is, so its bookings stay with their doctor', async () => {
    const f = fakeEm(lead({ hasBooking: 1 }));
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date() })).toBe('held');
    expect(f.writes.some((w) => /UPDATE leads SET campaign_id/.test(w.sql))).toBe(false);
    expect(f.writes.some((w) => /UPDATE leads SET notes/.test(w.sql))).toBe(true);
  });

  it('same doctor within the days: only counted; after them: reopened', async () => {
    const same = { campaignDoctor: 2, campaignId: 20 };
    const a = fakeEm(lead(same));
    expect(await recordReturn(a.em as any, { ...base, registeredAt: new Date() })).toBe('repeat');
    expect(a.writes.filter((w) => /UPDATE leads/.test(w.sql))).toHaveLength(0);
    const b = fakeEm(lead({ ...same, createdAt: new Date(Date.now() - (REOPEN_AFTER_DAYS + 1) * DAY) }));
    expect(await recordReturn(b.em as any, { ...base, registeredAt: new Date() })).toBe('reopened');
  });

  it('a registration already kept is skipped, and record-only never touches the lead', async () => {
    expect(await recordReturn(fakeEm(lead(), true).em as any, { ...base, registeredAt: new Date() })).toBeNull();
    const f = fakeEm(lead());
    expect(await recordReturn(f.em as any, { ...base, registeredAt: new Date(), recordOnly: true })).toBe('repeat');
    expect(f.writes.filter((w) => /UPDATE leads/.test(w.sql))).toHaveLength(0);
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
