import { openLinkPassword, sealLinkPassword } from './link-password';

describe('link password sealing', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('opens what it sealed, and never stores it plain', () => {
    process.env.JWT_SECRET = 'a'.repeat(40);
    const sealed = sealLinkPassword('Clinic-2026');
    expect(sealed).not.toContain('Clinic-2026');
    expect(sealed).not.toBe(sealLinkPassword('Clinic-2026'));
    expect(openLinkPassword(sealed)).toBe('Clinic-2026');
  });

  it('returns null for a missing, broken or foreign value', () => {
    process.env.JWT_SECRET = 'a'.repeat(40);
    const sealed = sealLinkPassword('secret12');
    expect(openLinkPassword(null)).toBeNull();
    expect(openLinkPassword('garbage')).toBeNull();
    expect(openLinkPassword(sealed.slice(0, -2) + 'xx')).toBeNull();
    process.env.LINK_PASSWORD_KEY = 'b'.repeat(40);
    expect(openLinkPassword(sealed)).toBeNull();
  });
});
