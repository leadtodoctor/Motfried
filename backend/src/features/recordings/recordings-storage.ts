import { randomBytes } from 'crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The file extensions the app may name; the real type is decided later from the file's own first bytes. */
export const AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'amr', 'wav', 'ogg', '3gp'];

/** A key segment must be a uuid: nothing a client sent can ever reach outside the recordings folder of the bucket. */
const segment = (id: string) => {
  if (!UUID.test(id)) throw new Error('Invalid id for a recordings key');
  return id.toLowerCase();
};

/** Object keys in the bucket: recordings/<company>/<rep>/<random>.<ext>. */
export const companyPrefix = (companyId: string) => `recordings/${segment(companyId)}/`;
export const repPrefix = (companyId: string, userId: string) => `${companyPrefix(companyId)}${segment(userId)}/`;
export const newKey = (companyId: string, userId: string, ext: string) => `${repPrefix(companyId, userId)}${randomBytes(16).toString('hex')}.${ext}`;

/** True only for a key this server could have made for this very rep, so one rep cannot register another's file. */
export const isOwnKey = (companyId: string, userId: string, key: string) => {
  const prefix = repPrefix(companyId, userId);
  return typeof key === 'string' && key.startsWith(prefix) && /^[0-9a-f]{32}\.[a-z0-9]{2,4}$/.test(key.slice(prefix.length));
};
