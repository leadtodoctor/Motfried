import { freeSlug, pathSlug, RESERVED_TOP, typedSlug, withPrev } from './path-slug';

describe('readable registration link parts', () => {
  it('is always English: Latin kept, Arabic translated, everything else one dash', () => {
    expect(pathSlug('Lead to Doctor')).toBe('lead-to-doctor');
    expect(pathSlug('حملة تقويم - 2026-12-06')).toBe('orthodontics-campaign-2026-12-06');
    expect(pathSlug('  عيادات مركز الطارق!! ')).toBe('clinics-center-eltarek');
    expect(pathSlug('تَقْوِيـــم')).toBe('orthodontics');
  });

  it('keeps earlier addresses newest first, without the current one', () => {
    expect(withPrev(null, 'حملة-تقويم', 'orthodontics-campaign')).toBe('حملة-تقويم');
    expect(withPrev('b|c', 'a', 'c')).toBe('a|b');
    expect(withPrev(null, null, 'x')).toBeNull();
  });

  it('checks an address part an admin types', () => {
    expect(typedSlug(' Orthodontics Campaign ')).toEqual({ slug: 'orthodontics-campaign' });
    expect('error' in typedSlug('حملة')).toBe(true);
    expect('error' in typedSlug('ab')).toBe(true);
    expect('error' in typedSlug('a/b!')).toBe(true);
  });

  it('takes the first free form and never a site address', async () => {
    const used = new Set(['lead-to-doctor', 'lead-to-doctor-2']);
    expect(await freeSlug('lead-to-doctor', async (x) => used.has(x))).toBe('lead-to-doctor-3');
    expect(await freeSlug('login', async () => false, RESERVED_TOP)).toBe('login-2');
    expect(await freeSlug('', async () => false)).toBe('link');
  });
});
