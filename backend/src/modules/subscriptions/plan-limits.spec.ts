import { PlanLimitReached, PlanLimitsService, planLimitOf } from './plan-limits.service';

describe('planLimitOf', () => {
  it('reads the cap from the plan features', () => {
    expect(planLimitOf({ max_users: 5 }, 'users')).toBe(5);
    expect(planLimitOf({ max_doctors: '3' }, 'doctors')).toBe(3);
    expect(planLimitOf({ max_campaigns: 0 }, 'campaigns')).toBe(0);
  });

  it('treats missing, empty, -1 and "unlimited" as no limit', () => {
    expect(planLimitOf(null, 'users')).toBeNull();
    expect(planLimitOf({}, 'users')).toBeNull();
    expect(planLimitOf({ max_users: '' }, 'users')).toBeNull();
    expect(planLimitOf({ max_users: -1 }, 'users')).toBeNull();
    expect(planLimitOf({ max_users: 'unlimited' }, 'users')).toBeNull();
    expect(planLimitOf({ max_sheet_links: 'abc' }, 'sheets')).toBeNull();
  });
});

describe('PlanLimitsService.assertRoom', () => {
  const make = (features: Record<string, unknown> | null, used: number) => {
    const ds: any = {
      query: jest.fn(async () => (features ? [{ name: 'Pro', status: 'active', features: JSON.stringify(features) }] : [])),
      manager: { query: jest.fn(async () => [{ n: used }]) },
    };
    const entitlements: any = { resolve: jest.fn(async () => ({ subscription_id: features ? 'sub-1' : undefined })) };
    return new PlanLimitsService(ds, entitlements);
  };

  it('lets a company add while it is under its cap', async () => {
    await expect(make({ max_users: 3 }, 2).assertRoom('c1', 'users')).resolves.toBeUndefined();
  });

  it('refuses at the cap with a clear Arabic message and a stable code', async () => {
    const err = await make({ max_users: 3 }, 3).assertRoom('c1', 'users').catch((e) => e);
    expect(err).toBeInstanceOf(PlanLimitReached);
    expect(err.getStatus()).toBe(403);
    expect(err.getResponse()).toMatchObject({ code: 'PLAN_LIMIT_REACHED', limit_key: 'users', limit: 3, used: 3 });
    expect(err.message).toMatch(/الأقصى/);
  });

  it('refuses a company already over its cap after a downgrade, without touching what it has', async () => {
    await expect(make({ max_campaigns: 2 }, 5).assertRoom('c1', 'campaigns')).rejects.toBeInstanceOf(PlanLimitReached);
  });

  it('a cap of 0 refuses the first one', async () => {
    await expect(make({ max_sheet_links: 0 }, 0).assertRoom('c1', 'sheets')).rejects.toThrow(/لا تشمل/);
  });

  it('no limit set: never refuses', async () => {
    await expect(make({}, 999).assertRoom('c1', 'doctors')).resolves.toBeUndefined();
    await expect(make(null, 999).assertRoom('c1', 'doctors')).resolves.toBeUndefined();
  });

  it('the platform admin is not held to a company cap, but a platform admin viewing as the company is', async () => {
    await expect(make({ max_users: 1 }, 1).assertRoom('c1', 'users', { platform_role: 'platform_admin' })).resolves.toBeUndefined();
    await expect(make({ max_users: 1 }, 1).assertRoom('c1', 'users', { platform_role: 'platform_admin', view_as: true })).rejects.toBeInstanceOf(PlanLimitReached);
  });
});
