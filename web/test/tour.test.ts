import { describe, expect, it } from 'vitest';
import { NAV, PLATFORM_NAV, SAAS_NAV, localizeNav, navFor, withInline } from '../lib/nav';
import { CLINIC_TERMS, ALL_FEATURES, type Terms } from '../lib/terms';
import { companyTour, platformTour } from '../lib/tour';

const full = withInline(NAV).concat(SAAS_NAV);
const ids = (perms: string[]) => navFor(full, perms).map((n) => n.id);
const everything = [...new Set(full.flatMap((n) => (n.permission ? [n.permission] : [])))].concat('dashboard.view');

describe('welcome tour', () => {
  it('the owner gets one window per menu section, in menu order, then the setup order', () => {
    const nav = ids(everything);
    const steps = companyTour(nav, CLINIC_TERMS, { name: 'أحمد مصطفى', owner: true, mediaOnly: false });
    expect(steps[0].id).toBe('intro');
    expect(steps[0].title).toContain('أهلًا أحمد');
    expect(steps.slice(1, -1).map((s) => s.title)).toEqual(['قسم النظرة العامة', 'قسم العمل اليومي', 'قسم الفريق', 'قسم البيانات', 'قسم المالية', 'قسم الإعدادات']);
    expect(steps[1].target).toBe('overview');
    expect(steps[2].group).toBe('العمل اليومي');
    expect(steps.at(-1)!.id).toBe('start');
    for (const s of steps) expect(s.body.length, s.id).toBeGreaterThan(10);
  });

  it('every company page is listed under its section, and every platform page has its own window', () => {
    const company = companyTour(full.map((n) => n.id), CLINIC_TERMS, { owner: true, mediaOnly: false });
    const listed = company.flatMap((s) => s.list?.length ?? (s.target ? 1 : 0)).reduce((a, b) => a + b, 0);
    expect(listed).toBe(full.length);
    const platform = platformTour(PLATFORM_NAV.map((n) => n.id));
    expect(platform.filter((s) => s.target).map((s) => s.target)).toEqual(PLATFORM_NAV.map((n) => n.id));
  });

  it('a role sees only the sections and pages it can open', () => {
    const nav = ids(['dashboard.view']);
    const steps = companyTour(nav, CLINIC_TERMS, { owner: false, mediaOnly: false });
    const pages = steps.flatMap((s) => (s.list ?? []).map((x) => x.title));
    expect(pages).not.toContain('الحسابات والصلاحيات');
    expect(pages).not.toContain('الاشتراك والدفع');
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
    const text = companyTour(nav, kitchens, { owner: true, mediaOnly: false }).map((s) => `${s.title} ${s.body} ${s.tip ?? ''} ${(s.list ?? []).map((x) => `${x.title} ${x.body}`).join(' ')}`).join(' ');
    expect(text).toContain('الفروع');
    expect(text).toContain('المعاينات');
    expect(text).not.toContain('الأطباء');
  });
});
