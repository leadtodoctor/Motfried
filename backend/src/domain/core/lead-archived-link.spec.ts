import { linkToArchived } from './lead-archived-link';

/** A fake manager: answers the lookups and records every write. */
function fakeEm(worked: { called: number; booked: number }) {
  const writes: { sql: string; params: unknown[] }[] = [];
  return {
    writes,
    em: {
      query: async (sql: string, params: unknown[] = []) => {
        if (/FROM lead_phones p/.test(sql)) return [{ id: '50', archived: '7' }];
        if (/COALESCE\(a\.root_lead_id, a\.id\) AS root/.test(sql)) return [{ root: 3, version: 2, campaign: 'A' }];
        if (/SELECT MAX\(l\.version\)/.test(sql)) return [{ n: 2, ...worked }];
        writes.push({ sql, params });
        return { affectedRows: 1 };
      },
    },
  };
}

describe('linkToArchived', () => {
  it('a new lead on a worked archived person\'s number becomes their next version', async () => {
    const f = fakeEm({ called: 1, booked: 0 });
    expect(await linkToArchived(f.em, 'co', [50])).toBe(1);
    expect(f.writes[0].params.slice(0, 3)).toEqual([3, 3, 1]); // v3, under the person's root, contacted before
    expect(f.writes[0].params.at(-1)).toBe(50);
  });

  it('an archived person nobody called or booked is not linked', async () => {
    const f = fakeEm({ called: 0, booked: 0 });
    expect(await linkToArchived(f.em, 'co', [50])).toBe(0);
    expect(f.writes).toHaveLength(0);
  });
});
