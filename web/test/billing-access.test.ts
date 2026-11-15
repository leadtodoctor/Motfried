import { describe, expect, it } from 'vitest';
import { billingOnly, type Me } from '../lib/me';
import { NAV, SAAS_NAV, navFor } from '../lib/nav';

const owner = (state: { read: boolean; billing: boolean }, over: Partial<Me> = {}): Me => ({
  id: 'u1', name: 'Owner', email: 'o@x.t', company_id: 'c1', role: 'owner', platform_role: null, team_id: null,
  permissions: ['dashboard.view', 'billing.view', 'billing.manage'], must_change_password: false, view_as: false, company: null,
  entitlement: { state: 'expired', allowed: { read: state.read, write: false, billing: state.billing, work: false }, read_only: false },
  ...over,
});

describe('a company that cannot work is led to billing, not to a dead end', () => {
  it('lapsed or unpaid, with billing open: the billing page alone', () => {
    expect(billingOnly(owner({ read: false, billing: true }))).toBe(true);
  });
  it('working (or the owner\'s read-only mode): the normal dashboard', () => {
    expect(billingOnly(owner({ read: true, billing: true }))).toBe(false);
  });
  it('suspended by the platform (billing closed), a rep without billing.view, a platform admin: not billing', () => {
    expect(billingOnly(owner({ read: false, billing: false }))).toBe(false);
    expect(billingOnly(owner({ read: false, billing: true }, { permissions: ['leads.work'] }))).toBe(false);
    expect(billingOnly(owner({ read: false, billing: true }, { platform_role: 'platform_admin', company_id: null }))).toBe(false);
  });
  it('the billing item needs billing.view; the original menu is unchanged', () => {
    const billing = SAAS_NAV.find((n) => n.id === 'billing')!;
    expect(billing).toMatchObject({ href: '/billing', permission: 'billing.view' });
    expect(navFor(SAAS_NAV, ['dashboard.view']).some((n) => n.id === 'billing')).toBe(false);
    expect(NAV.some((n) => n.id === 'billing')).toBe(false);
  });
});
