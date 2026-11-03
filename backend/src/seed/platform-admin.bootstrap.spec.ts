import * as argon2 from 'argon2';
import { PlatformAdminBootstrap } from './platform-admin.bootstrap';

function repo(existing: { admins?: number; emails?: string[] } = {}) {
  const saved: any[] = [];
  return {
    saved,
    count: jest.fn(async ({ where }: any) => (where.platform_role ? existing.admins ?? 0 : (existing.emails ?? []).includes(where.email) ? 1 : 0)),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => (saved.push(x), x)),
  };
}

const ok = { PLATFORM_ADMIN_EMAIL: ' Owner@Example.com ', PLATFORM_ADMIN_PASSWORD: 'a-long-enough-pass' };

describe('PlatformAdminBootstrap', () => {
  it('creates the first administrator, with a hashed password', async () => {
    const r = repo();
    expect(await new PlatformAdminBootstrap(r as any).run({ ...ok, PLATFORM_ADMIN_NAME: 'Mossad' })).toBe('created');
    expect(r.saved[0]).toMatchObject({ email: 'owner@example.com', name: 'Mossad', platform_role: 'platform_admin', status: 'active', must_change_password: false });
    expect(r.saved[0].password_hash).not.toContain('a-long-enough-pass');
    expect(await argon2.verify(r.saved[0].password_hash, 'a-long-enough-pass')).toBe(true);
  });

  it('does nothing when one already exists, or when not asked', async () => {
    const r = repo({ admins: 1 });
    expect(await new PlatformAdminBootstrap(r as any).run(ok)).toBe('exists');
    expect(await new PlatformAdminBootstrap(r as any).run({})).toBe('not_configured');
    expect(r.save).not.toHaveBeenCalled();
  });

  it('refuses a weak password or a malformed email', async () => {
    const r = repo();
    expect(await new PlatformAdminBootstrap(r as any).run({ ...ok, PLATFORM_ADMIN_PASSWORD: 'short' })).toBe('invalid');
    expect(await new PlatformAdminBootstrap(r as any).run({ ...ok, PLATFORM_ADMIN_EMAIL: 'nobody' })).toBe('invalid');
    expect(r.save).not.toHaveBeenCalled();
  });

  it('never promotes an existing account', async () => {
    const r = repo({ emails: ['owner@example.com'] });
    expect(await new PlatformAdminBootstrap(r as any).run(ok)).toBe('email_taken');
    expect(r.save).not.toHaveBeenCalled();
  });
});
