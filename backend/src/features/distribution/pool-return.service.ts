import { Injectable, Logger, Optional } from '@nestjs/common';
import { LiveService } from '../live/live.service';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayRange, toInstant } from '../../common/clock/cairo-clock';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';
import { summarizeAttempts } from '../../modules/mobile/lifecycle/lifecycle';
import { loadAttemptHistory } from '../../modules/mobile/lifecycle/attempt-history';
import { loadCallPolicy, maxAttempts } from '../../modules/mobile/lifecycle/call-policy';

export const POOL_RETURN_LAST_DAY_KEY = 'pool_return_last_day';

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

    const day = addDays(today, -1);
    const y = cairoDayRange(day);
    const candidates: any[] = await this.ds.query(
      `SELECT l.id, l.owner_user_id AS rep, l.claimed_at AS claimedAt, l.first_claimed_at AS firstClaimedAt
       FROM leads l
       JOIN company_memberships cm ON cm.company_id = l.company_id AND cm.user_id = l.owner_user_id
       WHERE l.company_id = ? AND l.owner_user_id IS NOT NULL AND l.status IN ('new','no_answer') AND cm.unrestricted = 0
         AND NOT EXISTS (SELECT 1 FROM reminders hp WHERE hp.company_id = l.company_id AND hp.lead_id = l.id AND hp.user_id = l.owner_user_id AND hp.remind_at >= ?)`,
      [companyId, y.start],
    );
    // every caller's outcomes, phone dials and app-started calls, counted as the app counts them (summarizeAttempts)
    const history = await loadAttemptHistory(this.ds, companyId, candidates.map((c) => Number(c.id)));
    const yesterdayNoon = new Date((y.start.getTime() + y.end.getTime()) / 2);

    const sweep = candidates.flatMap((c) => {
      const h = history.get(Number(c.id))!;
      const all = { results: h.results, dials: h.dials, starts: h.starts };
      const claimed = c.claimedAt ? toInstant(c.claimedAt) ?? undefined : undefined;
      if (summarizeAttempts(all, now).today > 0) return [];
      const calls = summarizeAttempts(all, yesterdayNoon).today;
      const held = summarizeAttempts({ ...all, firstClaimedAt: claimed }, now).total;
      let why: 'day_done' | 'two_calls' | 'idle_day' | null = null;
      // A lead that was called stays with its rep whatever its calls (the person's rule, 2026-12-09): it goes back to the
      // pool only when the rep presses «إرجاع للنظام». Only a lead held a whole day without a single call comes back here.
      if (calls > 0 || held > 0) return [];
      if (c.claimedAt && new Date(c.claimedAt).getTime() < y.start.getTime()) why = 'idle_day';
      if (!why) return [];
      const attempts = summarizeAttempts({ ...all, firstClaimedAt: c.firstClaimedAt ? toInstant(c.firstClaimedAt) ?? undefined : undefined }, now).total;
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
    const history = await loadAttemptHistory(this.ds, companyId, candidates.map((c) => Number(c.id)));
    const due = candidates.filter((c) => {
      const h = history.get(Number(c.id))!;
      const floor = c.firstClaimedAt ? toInstant(c.firstClaimedAt) : null;
      const tries = summarizeAttempts({ results: h.results, dials: h.dials, starts: h.starts, firstClaimedAt: floor ?? undefined }, now);
      if (tries.total < maxAttempts(policy)) return false;
      const stamps = [
        ...h.results.filter((r) => (r.kind ?? 'lead') === 'lead').map((r) => toInstant(r.at)?.getTime() ?? 0),
        ...h.dials.map((d) => toInstant((d as any)?.at ?? d)?.getTime() ?? 0),
        ...(h.starts ?? []).map((x) => toInstant(x.at)?.getTime() ?? 0),
      ];
      const last = Math.max(0, ...stamps);
      // `releaseAfterDays` whole quiet days must pass after the day of the last call: never the same night as that call
      // (the sweep runs just after midnight, so `<=` released a lead a few hours after its last ring, with a fresh 0 of 4)
      return last > 0 && cairoDay(new Date(last)) < cutoff;
    });
    if (!due.length) return 0;
    return this.ds.transaction(async (em) => {
      let released = 0;
      for (const c of due) {
        const res: any = await em.query(
          // a fresh chase starts from «لم يُتصل به بعد», not the old chase's «لم يرد» beside «محاولة 0 من 4»; its calls stay in its story
          "UPDATE leads SET owner_user_id = NULL, claimed_at = NULL, first_claimed_at = NULL, whatsapp_sent_at = NULL, status = 'new', status_id = NULL WHERE company_id = ? AND id = ? AND status IN ('new','no_answer')",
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
