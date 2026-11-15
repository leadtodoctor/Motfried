import { rm } from 'fs/promises';
import { join, resolve } from 'path';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const FILE_KEY = /^[0-9a-f]{32}\.[a-z0-9]{2,4}$/;

/** Where the audio lives: a persistent disk (env RECORDINGS_DIR, default ./recordings), one folder per company and one per rep. */
export const recordingsRoot = () => resolve(process.env.RECORDINGS_DIR || join(process.cwd(), 'recordings'));

/** A folder name must be a uuid: nothing a client sent can ever reach outside the recordings root. */
const segment = (id: string) => {
  if (!UUID.test(id)) throw new Error('Invalid id for a recordings folder');
  return id.toLowerCase();
};

export const companyDir = (companyId: string) => join(recordingsRoot(), segment(companyId));
export const repDir = (companyId: string, userId: string) => join(companyDir(companyId), segment(userId));
export const recordingPath = (companyId: string, userId: string, fileKey: string) => {
  if (!FILE_KEY.test(fileKey)) throw new Error('Invalid recording file key');
  return join(repDir(companyId, userId), fileKey);
};

/** Removes a folder and its files; a missing one is fine. Used when a company or a rep is deleted for good. */
export const removeDir = (dir: string) => rm(dir, { recursive: true, force: true });
