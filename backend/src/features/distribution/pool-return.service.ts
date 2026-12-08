import { Injectable, Logger, Optional } from '@nestjs/common';
import { LiveService } from '../live/live.service';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayRange, toInstant } from '../../common/clock/cairo-clock';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';
import { summarizeAttempts } from '../../modules/mobile/lifecycle/lifecycle';
import { loadCallPolicy, maxAttempts } from '../../modules/mobile/lifecycle/call-policy';

export const POOL_RETURN_LAST_DAY_KEY = 'pool_return_last_day';
const marks = (a: unknown[]) => a.map(() => '?').join(',');
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export interface PoolReturnResult { day: string | null; returned: number; idle: number; released?: number; skipped?: boolean }

/**
 * The end-of-day sweep. Once per Cairo day, for the day that just ended, a lead a rep held and chased (or never
 * rang at all) goes back to the pool: two calls on the day, two calls since the rep took it, or a whole day with
 * nobody ringing it. A lead already rung today is left alone (the sweep is late, not the rep), as is one carrying
 * the holder's own follow-up promise from that day on, and anything held by an "unrestricted" account.
 * The day it ran is remembered per company so a restart does not sweep twice.
 */
@Injectable()
export class PoolReturnService {
  private readonly log = new Logger('PoolReturn');
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Optional() private readonly live?: LiveService,
  ) {}

  async sweepAll(now = new Date()) {
    const companies: { id: string }[] = await this.ds.query('SELECT id FROM companies');
    for (const c of companies) {
      try { await this.sweep(c.id, now); } catch (err: any) { this.log.error(`company ${c.id}: ${err.message}`); }
    }
  }

  async sweep(companyId: string, now = new Date(), force = false): Promise<PoolReturnResult> {
    const today = cairoDay(now);
    const settings = this.ds.getRepository(CompanySetting);
    const marker = await settings.findOne({ where: { company_id: companyId, key: POOL_RETURN_LAST_DAY_KEY } });
    if (!force && marker?.value === today) return { day: null, returned: 0, idle: 0, skipped: true };

    const policy = await loadCallPolicy(this.ds, companyId);
    const CALLS_PER_DAY = policy.callsPerDay;
    const day = addDays(today, -1);
    const y = cairoDayRange(day);
    const t = cairoDayRange(today);
    const candidates: any[] = await this.ds.query(
      `SELECT l.id, l.owner_user_id AS rep, l.claimed_at AS claimedAt, l.first_claimed_at AS firstClaimedAt
       FROM leads l
       JOIN company_memberships cm ON cm.company_id = l.company_id AND cm.user_id = l.owner_user_id
       WHERE l.company_id = ? AND l.owner_user_id IS NOT NULL AND l.status IN ('new','no_answer') AND cm.unrestricted = 0
         AND NOT EXISTS (SELECT 1 FROM reminders hp WHERE hp.company_id = l.company_id AND hp.lead_id = l.id AND hp.user_id = l.owner_user_id AND hp.remind_at >= ?)`,
      [companyId, y.start],
    );
    const ids = candidates.map((c) => Number(c.id));
    const results = new Map<number, number[]>();
    const dials = new Map<number, number[]>();
    for (const part of chunks(ids, 500)) {
      const rs: any[] = await this.ds.query(`SELECT lead_id, created_at FROM call_results WHERE company_id = ? AND kind = 'lead' AND lead_id IN (${marks(part)})`, [companyId, ...part]);
      for (const r of rs) results.set(Number(r.lead_id), [...(results.get(Number(r.lead_id)) ?? []), new Date(r.created_at).getTime()]);
      const ds: any[] = await this.ds.query(`SELECT lead_id, occurred_at FROM call_log_entries WHERE company_id = ? AND direction = 'outbound' AND lead_id IN (${marks(part)})`, [companyId, ...part]);
      for (const d of ds) dials.set(Number(d.lead_id), [...(dials.get(Number(d.lead_id)) ?? []), Number(d.occurred_at)]);
    }
    const between = (xs: number[], a: number, b: number) => xs.filter((x) => x >= a && x < b).length;
    const from = (xs: number[], a: number) => xs.filter((x) => x >= a).length;

    const sweep = candidates.flatMap((c) => {
      const rs = results.get(Number(c.id)) ?? [];
      const ds = dials.get(Number(c.id)) ?? [];
      const claimed = c.claimedAt ? new Date(c.claimedAt).getTime() : 0;
      const yo = between(rs, y.start.getTime(), y.end.getTime()), yd = between(ds, y.start.getTime(), y.end.getTime());
      if (from(rs, t.start.getTime()) + from(ds, t.start.getTime()) > 0) return [];
      const calls = Math.max(yo, yd);
      const held = Math.max(from(rs, claimed), from(ds, claimed));
      let why: 'day_done' | 'two_calls' | 'idle_day' | null = null;
      if (calls >= CALLS_PER_DAY) why = 'day_done';
      else if (held >= CALLS_PER_DAY) why = 'two_calls';
      else if (calls === 0 && c.claimedAt && new Date(c.claimedAt).getTime() < y.start.getTime()) why = 'idle_day';
      if (!why) return [];
      const attempts = summarizeAttempts({ results: rs.map((x) => ({ at: new Date(x) })), dials: ds.map((x) => new Date(x)), firstClaimedAt: c.firstClaimedAt ? toInstant(c.firstClaimedAt) ?? undefined : undefined }, now).total;
      return [{ id: Number(c.id), rep: c.rep as string, why, attempts }];
    });

    const result = await this.ds.transaction(async (em) => {
      let returned = 0;
      let idle = 0;
      for (const r of sweep) {
        // claimed_at goes so the badge stops counting it against the rep; first_claimed_at and whatsapp_sent_at stay: the chase is the lead's.
        const res: any = await em.query('UPDATE leads SET owner_user_id = NULL, claimed_at = NULL WHERE company_id = ? AND id = ? AND owner_user_id = ?', [companyId, r.id, r.rep]);
        if (!(res.affectedRows ?? res.changedRows)) continue;
        await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,NULL,?,?)', [companyId, r.id, r.rep, r.why, r.attempts]);
        returned += 1;
        if (r.why === 'idle_day') idle += 1;
      }
      const repo = em.getRepository(CompanySetting);
      const row = await repo.findOne({ where: { company_id: companyId, key: POOL_RETURN_LAST_DAY_KEY } });
      await repo.save(row ? Object.assign(row, { value: today }) : repo.create({ company_id: companyId, key: POOL_RETURN_LAST_DAY_KEY, value: today }));
      if (returned) this.log.log(`${companyId} ${day}: ${returned} lead(s) back in the pool (${idle} untouched all day)`);
      return { day, returned, idle };
    });
    const released = await this.release(companyId, now);
    // the leads are back in the pool: the call center's counts go up without a refresh
    if (result.returned || released) this.live?.leadsChanged(companyId, 'pool-return');
    return { ...result, released };
  }

  /**
   * For a company whose last step is `release`: a lead whose whole chase is behind it (every call of the policy made and
   * the WhatsApp message sent) and that nobody has rung for `releaseAfterDays` days goes back to the pool with a fresh
   * chase, so it can be drawn and called again. A company that closes finished leads as unreachable is untouched.
   */
  async release(companyId: string, now = new Date()): Promise<number> {
    const policy = await loadCallPolicy(this.ds, companyId);
    if (policy.finalAction !== 'release') return 0;
    const cutoff = addDays(cairoDay(now), -policy.releaseAfterDays);
    const candidates: any[] = await this.ds.query(
      `SELECT id, owner_user_id AS rep, first_claimed_at AS firstClaimedAt FROM leads
       WHERE company_id = ? AND status IN ('new','no_answer') AND first_claimed_at IS NOT NULL AND whatsapp_sent_at IS NOT NULL`,
      [companyId],
    );
    const ids = candidates.map((c) => Number(c.id));
    const results = new Map<number, number[]>();
    const dials = new Map<number, number[]>();
    for (const part of chunks(ids, 500)) {
      for (const r of await this.ds.query(`SELECT lead_id, created_at FROM call_results WHERE company_id = ? AND kind = 'lead' AND lead_id IN (${marks(part)})`, [companyId, ...part])) {
        results.set(Number(r.lead_id), [...(results.get(Number(r.lead_id)) ?? []), new Date(r.created_at).getTime()]);
      }
      for (const d of await this.ds.query(`SELECT lead_id, occurred_at FROM call_log_entries WHERE company_id = ? AND direction = 'outbound' AND lead_id IN (${marks(part)})`, [companyId, ...part])) {
        dials.set(Number(d.lead_id), [...(dials.get(Number(d.lead_id)) ?? []), Number(d.occurred_at)]);
      }
    }
    const due = candidates.filter((c) => {
      const rs = results.get(Number(c.id)) ?? [];
      const ds = dials.get(Number(c.id)) ?? [];
      const floor = c.firstClaimedAt ? toInstant(c.firstClaimedAt) : null;
      const tries = summarizeAttempts({ results: rs.map((x) => ({ at: new Date(x) })), dials: ds.map((x) => new Date(x)), firstClaimedAt: floor ?? undefined }, now);
      if (tries.total < maxAttempts(policy)) return false;
      const last = Math.max(0, ...rs, ...ds);
      return last > 0 && cairoDay(new Date(last)) <= cutoff;
    });
    if (!due.length) return 0;
    return this.ds.transaction(async (em) => {
      let released = 0;
      for (const c of due) {
        const res: any = await em.query(
          'UPDATE leads SET owner_user_id = NULL, claimed_at = NULL, first_claimed_at = NULL, whatsapp_sent_at = NULL WHERE company_id = ? AND id = ? AND status IN (\'new\',\'no_answer\')',
          [companyId, c.id],
        );
        if (!(res.affectedRows ?? res.changedRows)) continue;
        await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,NULL,?,?)', [companyId, c.id, c.rep ?? null, 'recycled', maxAttempts(policy)]);
        released += 1;
      }
      if (released) this.log.log(`${companyId}: ${released} finished lead(s) released back to the pool`);
      return released;
    });
  }
}
