import { describe, expect, it } from 'vitest';
import { inView, isDashboardPage, outOfView, parseViewPath, viewBase, viewFromReferer } from '../lib/view';

const ID = '0b6f1c1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f';
const BASE = `/platform/view/${ID}`;

describe('company view addresses', () => {
  it('reads the company and the page from the address', () => {
    expect(parseViewPath(BASE)).toEqual({ companyId: ID, inner: '/' });
    expect(parseViewPath(`${BASE}/`)).toEqual({ companyId: ID, inner: '/' });
    expect(parseViewPath(`${BASE}/leads`)).toEqual({ companyId: ID, inner: '/leads' });
    expect(parseViewPath(`/platform/view/${ID.toUpperCase()}/reps/`)).toEqual({ companyId: ID, inner: '/reps' });
  });

  it('ignores anything that is not a view address', () => {
    expect(parseViewPath('/platform/companies')).toBeNull();
    expect(parseViewPath('/platform/view/not-a-uuid/leads')).toBeNull();
    expect(parseViewPath(`/leads${BASE}`)).toBeNull();
  });

  it('takes the company from a same-site Referer only', () => {
    expect(viewFromReferer(`https://app.example.com${BASE}/leads?x=1`, 'https://app.example.com')).toBe(ID);
    expect(viewFromReferer(`https://evil.example.com${BASE}/leads`, 'https://app.example.com')).toBeNull();
    expect(viewFromReferer('https://app.example.com/platform/companies', 'https://app.example.com')).toBeNull();
    expect(viewFromReferer('not a url', 'https://app.example.com')).toBeNull();
    expect(viewFromReferer(null, 'https://app.example.com')).toBeNull();
  });

  it('knows which addresses are dashboard pages', () => {
    for (const p of ['/', '/leads', '/reps/12', '/settings']) expect(isDashboardPage(p)).toBe(true);
    for (const p of ['/platform', '/platform/companies', '/api/auth/me', '/login', '/change-password', '/_next/static/x.js', '/icon.png', '/brand/logo.svg']) expect(isDashboardPage(p)).toBe(false);
  });

  it('writes links inside the view and reads them back', () => {
    expect(viewBase(ID.toUpperCase())).toBe(BASE);
    expect(inView(BASE, '/')).toBe(BASE);
    expect(inView(BASE, '/leads?q=1')).toBe(`${BASE}/leads?q=1`);
    expect(inView(BASE, '/?tab=2')).toBe(`${BASE}?tab=2`);
    expect(inView(BASE, '/platform/companies')).toBe('/platform/companies');
    expect(inView(undefined, '/leads')).toBe('/leads');
    expect(outOfView(BASE, `${BASE}/leads`)).toBe('/leads');
    expect(outOfView(BASE, BASE)).toBe('/');
    expect(outOfView(undefined, '/leads')).toBe('/leads');
  });
});
