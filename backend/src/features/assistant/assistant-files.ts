import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';

export interface AssistantFile { id: string; companyId: string; userId: string; name: string; buffer: Buffer; headers: string[]; rows: number; expires: number }

const TTL_MS = 60 * 60 * 1000;
const MAX_FILES = 200;

/**
 * Files a member attached in their conversation with the assistant, kept in memory for an hour until a confirmed action
 * reads them. A file is found only by the company and the member who attached it, never by its id alone: the model
 * names a file by id, and an id from someone else's conversation leads nowhere.
 */
@Injectable()
export class AssistantFiles {
  private readonly map = new Map<string, AssistantFile>();

  put(f: Omit<AssistantFile, 'id' | 'expires'>): AssistantFile {
    this.sweep();
    if (this.map.size >= MAX_FILES) this.map.delete(this.map.keys().next().value as string);
    const file = { ...f, id: `f_${randomBytes(6).toString('hex')}`, expires: Date.now() + TTL_MS };
    this.map.set(file.id, file);
    return file;
  }

  get(id: unknown, companyId: string, userId: string): AssistantFile | null {
    this.sweep();
    const f = typeof id === 'string' ? this.map.get(id) : undefined;
    return f && f.companyId === companyId && f.userId === userId ? f : null;
  }

  private sweep() {
    const now = Date.now();
    for (const [k, f] of this.map) if (f.expires < now) this.map.delete(k);
  }
}
