import * as argon2 from 'argon2';
import * as bcrypt from 'bcryptjs';
import { isBcryptHash, verifyPassword } from './verify-password';

describe('verifyPassword', () => {
  it('accepts an argon2 hash', async () => {
    const h = await argon2.hash('pass-one-123');
    expect(await verifyPassword(h, 'pass-one-123')).toBe(true);
    expect(await verifyPassword(h, 'nope')).toBe(false);
  });
  it('accepts a legacy bcrypt hash', async () => {
    const h = bcrypt.hashSync('test1234', 4);
    expect(isBcryptHash(h)).toBe(true);
    expect(await verifyPassword(h, 'test1234')).toBe(true);
    expect(await verifyPassword(h, 'wrong')).toBe(false);
  });
  it('treats garbage as a mismatch', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await verifyPassword('', 'x')).toBe(false);
  });
});
