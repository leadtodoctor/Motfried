import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { pullablePoolSql } from '../../modules/mobile/claim/claim.constants';

/** The socket room every signed-in member of a company joins (web dashboard and the call-center app alike). */
export const companyRoom = (companyId: string) => `company:${companyId}`;
/** Each member's own room (ChatService.roomsFor puts every socket in it). */
export const userRoom = (userId: string) => `user:${userId}`;

/**
 * "The leads of your company changed, fetch your lists again": to the whole company, for the changes nobody can pin to
 * a few leads (a bulk edit, a distribution, an import, the end-of-hours return). Older app builds only know this one.
 */
export const LEADS_CHANGED = 'leads:changed';
/** To one member only: "these leads of yours changed (or left you)", `leads: [{ id, owner }]`. */
export const LEADS_MINE = 'leads:mine';
/** To the company: the pools' counts that moved, `doctors: { id: n }` and `campaigns: { id: n }` (doctor "none": no doctor). */
export const POOL_CHANGED = 'pool:changed';

/** Changes inside this window are sent as one event, so a bulk edit or a pull of 15 leads is one refresh, not fifteen. */
const QUIET_MS = 700;
/** ...but a steady stream of changes still goes out at least this often. */
const MAX_WAIT_MS = 3000;

export type OwnerChange = { id: number; before: string | null | undefined; after: string | null | undefined };
type PoolCounts = { doctors: Record<string, number>; campaigns: Record<string, number> };

type Pending = {
  timer: NodeJS.Timeout;
  since: number;
  reasons: Set<string>;
  /** Somebody's change could not be pinned down: everyone in the company refreshes. */
  all: boolean;
  /** The members whose own leads changed, and to whom each lead now belongs. */
  users: Map<string, Map<number, string | null>>;
  pool: boolean;
  by: Set<string>;
};

/**
 * Announces lead changes to the live sockets. A change to known leads goes only to the reps who held them before or hold
 * them now, never to the rep who made it (their app already shows it); the pools' counts go to the company as numbers, so
 * a rep's app asks again only when a pool it draws from moved. Only a change nobody can pin to its leads still asks every
 * phone of the company to fetch its lists (`leads:changed`). The screens still fetch what they show over HTTP, so the
 * permissions and the shapes stay where they are. `emit` is set by the socket gateway once it is up; until then (and
 * under test) nothing is sent and nothing fails.
 */
@Injectable()
export class LiveService implements OnModuleDestroy {
  emit: ((room: string, event: string, payload: unknown) => void) | null = null;
  private readonly log = new Logger('LiveService');
  private readonly pending = new Map<string, Pending>();
  /** The pools' counts last sent to each company, so only the ones that moved go out. */
  private readonly lastPools = new Map<string, PoolCounts>();
  /** Under test: the pools' counts without a database. */
  countPools: ((companyId: string) => Promise<PoolCounts>) | null = null;

  constructor(@Optional() @InjectDataSource() private readonly ds?: DataSource) {}

  /** Everyone in the company refreshes (the old behaviour): for changes that cannot be pinned to their leads. */
  leadsChanged(companyId: string | null | undefined, reason: string, by?: string | null) {
    const p = this.note(companyId, reason, by);
    if (p) p.all = true;
  }

  /** Known leads changed: their reps before and after are told (not [by]), and the pools are counted again. */
  leadsTouched(companyId: string | null | undefined, reason: string, by: string | null | undefined, changes: OwnerChange[]) {
    const p = this.note(companyId, reason, by);
    if (!p) return;
    p.pool = true;
    for (const c of changes) {
      for (const u of new Set([c.before, c.after])) {
        if (!u || u === by) continue;
        let mine = p.users.get(u);
        if (!mine) p.users.set(u, (mine = new Map()));
        mine.set(c.id, c.after ?? null);
      }
    }
  }

  /** A pool may have grown or shrunk (a pull, a new registration, a rep's own write): its count goes out if it moved. */
  poolMayHaveChanged(companyId: string | null | undefined, reason: string, by?: string | null) {
    const p = this.note(companyId, reason, by);
    if (p) p.pool = true;
  }

  private note(companyId: string | null | undefined, reason: string, by?: string | null): Pending | null {
    if (!companyId) return null;
    let p = this.pending.get(companyId);
    if (!p) {
      p = { timer: this.arm(companyId), since: Date.now(), reasons: new Set(), all: false, users: new Map(), pool: false, by: new Set() };
      this.pending.set(companyId, p);
    } else if (Date.now() - p.since < MAX_WAIT_MS) {
      clearTimeout(p.timer);
      p.timer = this.arm(companyId);
    }
    p.reasons.add(reason);
    if (by) p.by.add(by);
    return p;
  }

  private arm(companyId: string) {
    const t = setTimeout(() => void this.flush(companyId), QUIET_MS);
    t.unref?.();
    return t;
  }

  private async flush(companyId: string) {
    const p = this.pending.get(companyId);
    this.pending.delete(companyId);
    if (!p || !this.emit) return;
    const at = new Date().toISOString();
    const by = [...p.by];
    try {
      if (p.all) {
        // every phone fetches its lists, its pools' counts included: the next count is sent whole
        this.lastPools.delete(companyId);
        this.emit(companyRoom(companyId), LEADS_CHANGED, { reasons: [...p.reasons], by, at });
        return;
      }
      for (const [user, leads] of p.users) {
        this.emit(userRoom(user), LEADS_MINE, { leads: [...leads].map(([id, owner]) => ({ id, owner })), by, at });
      }
      if (p.pool) await this.sendPools(companyId, by, at);
    } catch (e: any) {
      // a live note is a nicety: the apps still refresh on their own
      this.log.debug(`live note for ${companyId} not sent: ${e?.message ?? e}`);
    }
  }

  private async sendPools(companyId: string, by: string[], at: string) {
    const now = await (this.countPools ?? ((c: string) => this.poolCounts(c)))(companyId);
    if (!now || !this.emit) return;
    const last = this.lastPools.get(companyId);
    this.lastPools.set(companyId, now);
    const moved = (a: Record<string, number>, b: Record<string, number> | undefined) => {
      const out: Record<string, number> = {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b ?? {})])) {
        const n = a[k] ?? 0;
        if (!b || (b[k] ?? 0) !== n) out[k] = n;
      }
      return out;
    };
    const doctors = moved(now.doctors, last?.doctors);
    const campaigns = moved(now.campaigns, last?.campaigns);
    if (!Object.keys(doctors).length && !Object.keys(campaigns).length) return;
    this.emit(companyRoom(companyId), POOL_CHANGED, { doctors, campaigns, by, at });
  }

  /** What every pull tier counts (ClaimService.tiers): the pullable leads per doctor and per campaign. */
  private async poolCounts(companyId: string): Promise<PoolCounts> {
    if (!this.ds) return { doctors: {}, campaigns: {} };
    const rows: { doctorId: number | null; campaignId: number; n: number | string }[] = await this.ds.query(
      `SELECT c.doctor_id AS doctorId, l.campaign_id AS campaignId, COUNT(*) AS n
         FROM leads l INNER JOIN campaigns c ON c.id = l.campaign_id AND c.company_id = l.company_id
        WHERE l.company_id = ? AND ${pullablePoolSql()}
        GROUP BY c.doctor_id, l.campaign_id`,
      [companyId],
    );
    const out: PoolCounts = { doctors: {}, campaigns: {} };
    for (const r of rows) {
      const n = Number(r.n) || 0;
      const d = r.doctorId == null ? 'none' : String(r.doctorId);
      out.doctors[d] = (out.doctors[d] ?? 0) + n;
      out.campaigns[String(r.campaignId)] = n;
    }
    return out;
  }

  onModuleDestroy() {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }
}
