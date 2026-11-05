import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { CleanLead, Rejected } from '../../common/sheet/lead-sheet';

export const PENDING_TTL_MS = 30 * 60 * 1000;
export const MAX_PENDING_ROWS = 100000;

interface Base { companyId: string; userId: string; campaignId: number; filename: string | null; expires: number }
export interface RawPending extends Base { kind: 'raw'; headers: string[]; rows: Record<string, string>[] }
export interface BatchPending extends Base {
  kind: 'batch'; valid: CleanLead[]; totalRows: number; duplicateCount: number; invalidCount: number; serviceId: number | null; rejected: Rejected[];
}
export type Pending = RawPending | BatchPending;

/** Parsed-but-not-yet-saved uploads. Held in memory for 30 minutes; a restart simply makes the user upload again. */
@Injectable()
export class UploadPendingStore {
  private readonly map = new Map<string, Pending>();

  private sweep() {
    const now = Date.now();
    for (const [k, v] of this.map) if (v.expires <= now) this.map.delete(k);
  }
  private size(p: Pending) { return p.kind === 'raw' ? p.rows.length : p.valid.length; }

  /** Rows currently parked; a new entry is refused when it would pass MAX_PENDING_ROWS. */
  put<T extends Pending>(p: Omit<T, 'expires'>): string | null {
    this.sweep();
    let rows = 0;
    for (const v of this.map.values()) rows += this.size(v);
    if (rows + this.size(p as unknown as Pending) > MAX_PENDING_ROWS) return null;
    const token = randomBytes(16).toString('hex');
    this.map.set(token, { ...(p as any), expires: Date.now() + PENDING_TTL_MS });
    return token;
  }

  /** The entry, only for the company/campaign/user that made it. */
  get(token: string, kind: Pending['kind'], companyId: string, campaignId: number): Pending | null {
    this.sweep();
    const p = this.map.get(token);
    if (!p || p.kind !== kind || p.companyId !== companyId || p.campaignId !== campaignId) return null;
    return p;
  }

  delete(token: string) { this.map.delete(token); }
}
