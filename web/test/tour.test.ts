import { describe, expect, it } from 'vitest';
import { NAV, PLATFORM_NAV, SAAS_NAV, localizeNav, navFor, withInline } from '../lib/nav';
import { CLINIC_TERMS, ALL_FEATURES, type Terms } from '../lib/terms';
import { companyTour, platformTour } from '../lib/tour';

const full = withInline(NAV).concat(SAAS_NAV);
const ids = (perms: string[]) => navFor(full, perms).map((n) => n.id);
const everything = [...new Set(full.flatMap((n) => (n.permission ? [n.permission] : [])))].concat('dashboard.view');

describe('welcome tour', () => {
  it('the owner gets a window for every page of the menu, in menu order, then the setup order', () => {
    const nav = ids(everything);
    const steps = companyTour(nav, CLINIC_TERMS, { name: 'أحمد مصطفى', owner: true, mediaOnly: false });
    expect(steps[0].id).toBe('intro');
    expect(steps[0].title).toContain('أهلًا أحمد');
    expect(steps.slice(1, -1).map((s) => s.target)).toEqual(nav);
    expect(steps.at(-1)!.id).toBe('start');
    for (const s of steps) expect(s.body.length, s.id).toBeGreaterThan(10);
  });

  it('every menu page, company and platform, has its own window', () => {
    const company = companyTour(full.map((n) => n.id), CLINIC_TERMS, { owner: true, mediaOnly: false });
    expect(company.filter((s) => s.target).map((s) => s.target)).toEqual(full.map((n) => n.id));
    const platform = platformTour(PLATFORM_NAV.map((n) => n.id));
    expect(platform.filter((s) => s.target).map((s) => s.target)).toEqual(PLATFORM_NAV.map((n) => n.id));
  });

  it('a role sees only the windows of the pages it can open', () => {
    const nav = ids(['dashboard.view']);
    const steps = companyTour(nav, CLINIC_TERMS, { owner: false, mediaOnly: false });
    expect(steps.some((s) => s.target === 'accounts' || s.target === 'billing')).toBe(false);
    expect(steps.at(-1)!.id).toBe('done'); // no setup checklist for someone who cannot set up
  });

  it('the media buyer gets a short tour of the media dashboard', () => {
    const steps = companyTour(['media'], CLINIC_TERMS, { owner: false, mediaOnly: true });
    expect(steps.map((s) => s.id)).toEqual(['intro', 'media', 'done']);
    expect(steps[0].body).toContain('ميديا باير');
  });

  it('speaks the company\'s own words', () => {
    const kitchens: Terms = { ...CLINIC_TERMS, unit: 'فرع', units: 'الفروع', leads: 'الطلبات', booking: 'معاينة', bookings: 'المعاينات' };
    const nav = localizeNav(full, { terms: kitchens, features: ALL_FEATURES }).map((n) => n.id);
    const text = companyTour(nav, kitchens, { owner: true, mediaOnly: false }).map((s) => `${s.title} ${s.body} ${s.tip ?? ''}`).join(' ');
    expect(text).toContain('الفروع');
    expect(text).toContain('المعاينات');
    expect(text).not.toContain('الأطباء');
  });
});
