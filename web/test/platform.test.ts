import { describe, expect, it } from 'vitest';
import { currentItem, NAV, PLATFORM_NAV, SAAS_NAV } from '../lib/nav';
import { countByCompany, latestSubscriptionByCompany, slugFor, type PlatformSubscription } from '../lib/platform';

describe('platform helpers', () => {
  it('each company\'s latest subscription decides its state', () => {
    const sub = (id: string, company_id: string, created_at: string, status: PlatformSubscription['status']) => ({ id, company_id, created_at, status }) as PlatformSubscription;
    const m = latestSubscriptionByCompany([sub('1', 'a', '2026-01-01', 'expired'), sub('2', 'a', '2026-06-01', 'active'), sub('3', 'b', '2026-02-01', 'past_due')]);
    expect(m.get('a')!.id).toBe('2');
    expect(m.get('b')!.status).toBe('past_due');
    expect(countByCompany([{ company_id: 'a' }, { company_id: 'a' }, { company_id: 'b' }])).toEqual(new Map([['a', 2], ['b', 1]]));
  });

  it('a plan gets a valid slug from any name, unique among the others', () => {
    expect(slugFor('Pro Business', [])).toBe('pro-business');
    expect(slugFor('الباقة الذهبية', [], 1_800_000_000_000)).toMatch(/^plan-[a-z0-9]+$/);
    expect(slugFor('Pro Business', ['pro-business'], 1_800_000_000_000)).not.toBe('pro-business');
  });
});

describe('the current menu item is the most specific match', () => {
  it('/platform/companies/x is "الشركات", not also the platform overview', () => {
    expect(currentItem(PLATFORM_NAV, '/platform/companies/abc')?.id).toBe('platform-companies');
    expect(currentItem(PLATFORM_NAV, '/platform')?.id).toBe('platform');
  });
  it('company pages keep working: / only for the overview, /settings/* for its own item', () => {
    const all = [...NAV, ...SAAS_NAV];
    expect(currentItem(all, '/')?.id).toBe('overview');
    expect(currentItem(all, '/leads')?.id).toBe('leads');
    expect(currentItem(all, '/settings/roles')?.id).toBe('roles');
    expect(currentItem(all, '/nowhere')).toBeUndefined();
  });
});

describe('sign-in box: phone or email', () => {
  it('an @ means email (lower-cased); anything else is a phone number', async () => {
    const { loginIdentifier } = await import('../lib/me');
    expect(loginIdentifier(' Admin@Platform.com ')).toEqual({ email: 'admin@platform.com' });
    expect(loginIdentifier('+20 111 111 1111')).toEqual({ phone: '+20 111 111 1111' });
    expect(loginIdentifier('01111111111')).toEqual({ phone: '01111111111' });
  });
});
