import { freeSlug, pathSlug, RESERVED_TOP } from './path-slug';

describe('readable registration link parts', () => {
  it('keeps Arabic and Latin letters and digits, everything else becomes one dash', () => {
    expect(pathSlug('Lead to Doctor')).toBe('lead-to-doctor');
    expect(pathSlug('حملة تقويم - 2026-12-06')).toBe('حملة-تقويم-2026-12-06');
    expect(pathSlug('  عيادات مركز الطارق!! ')).toBe('عيادات-مركز-الطارق');
    expect(pathSlug('تَقْوِيـــم')).toBe('تقويم');
  });

  it('takes the first free form and never a site address', async () => {
    const used = new Set(['lead-to-doctor', 'lead-to-doctor-2']);
    expect(await freeSlug('lead-to-doctor', async (x) => used.has(x))).toBe('lead-to-doctor-3');
    expect(await freeSlug('login', async () => false, RESERVED_TOP)).toBe('login-2');
    expect(await freeSlug('', async () => false)).toBe('link');
  });
});
