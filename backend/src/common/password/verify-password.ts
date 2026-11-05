import * as argon2 from 'argon2';
import * as bcrypt from 'bcryptjs';

/** Hashes written by the legacy Node app (bcryptjs) start with $2a$ / $2b$ / $2y$. */
export const isBcryptHash = (hash: string): boolean => /^\$2[aby]\$/.test(hash ?? '');

/**
 * Checks a password against either an argon2 hash (everything created here) or a bcrypt hash (accounts imported
 * from the old app), so imported reps keep their existing passwords. Never throws; a malformed hash is "no".
 */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    if (isBcryptHash(hash)) return await bcrypt.compare(password, hash);
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}
