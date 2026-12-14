import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { configuredSecret } from '../config/secrets';
import { resolveJwtSecret } from '../config/jwt-secret';

/**
 * A results link's password, kept so the admin can see it again (sign-in still checks the argon2 hash beside it).
 * Sealed with AES-256-GCM under LINK_PASSWORD_KEY, or a key derived from JWT_SECRET when that is not set.
 * Stored as `v1:<iv>:<tag>:<data>` (base64url). If the key changes, open() returns null and the page asks
 * for a new password instead of showing a wrong one.
 */
function key(): Buffer {
  const base = configuredSecret(process.env.LINK_PASSWORD_KEY) ?? resolveJwtSecret(process.env.JWT_SECRET);
  return createHash('sha256').update(`${base}:link-password`).digest();
}

export function sealLinkPassword(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join(':');
}

export function openLinkPassword(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  const [v, iv, tag, data] = String(sealed).split(':');
  if (v !== 'v1' || !iv || !tag || data === undefined) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
