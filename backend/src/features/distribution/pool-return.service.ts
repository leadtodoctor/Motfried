import { Injectable, Logger, Optional } from '@nestjs/common';
import { LiveService } from '../live/live.service';
import { CompanyCache } from '../../common/cache/company-cache.service';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayRange, cairoHour, toInstant } from '../../common/clock/cairo-clock';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';
import { summarizeAttempts } from '../../modules/mobile/lifecycle/lifecycle';
import { loadAttemptHistory } from '../../modules/mobile/lifecycle/attempt-history';
import { CallPolicy, loadCallPolicy, maxAttempts } from '../../modules/mobile/lifecycle/call-policy';
import { nextAction } from '../../modules/mobile/lifecycle/lifecycle';
import { LOCKED_WAITING_SQL, lockLead } from '../../modules/mobile/lifecycle/lead-lock';
import { WORK_END_REASON } from '../../modules/mobile/claim/claim.constants';
import { WORK_HOURS_GRACE_MS, loadWorkWindow } from '../../modules/mobile/claim/work-window';

export const POOL_RETURN_LAST_DAY_KEY = 'pool_return_last_day';
/** The Cairo day the end-of-hours return last ran, per company, so a restart does not run it twice. */
export const POOL_RETURN_WORK_END_KEY = 'pool_return_work_end_day';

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
    @Optional() private readonly cache?: CompanyCache,
  ) {}

  async sweepAll(now = new Date()) {
    const companies: { id: string }[] = await this.ds.query('SELECT id FROM companies');
    for (const c of companies) {
      try { await this.sweep(c.id, now); } catch (err: any) { this.log.error(`company ${c.id}: ${err.message}`); }
      try { await this.workEnd(c.id, now); } catch (err: any) { this.log.error(`company ${c.id} (work end): ${err.message}`); }
    }
  }

  /**
   * The end of the working hours (the person's rule, 2026-12-12): the rep no longer hands a silent lead back. Half an hour
   * after closing time (the grace for writing up a last call), the silent leads a rep holds leave them by themselves
   * (returnChased): all day long they stayed in the rep's «لم يرد» list, callable. One with calls left waits in the pool
   * until the next Cairo day (a 'work_end' hand-over, pullablePoolSql) and is pulled then with the new leads and the calls
   * it has left; one with every call made is closed and never pulled again. Once a day per company; a company open until
   * midnight is handled by the night sweep instead.
   */
  async workEnd(companyId: string, now = new Date(), force = false): Promise<{ day: string | null; returned: number; skipped?: boolean }> {
    const today = cairoDay(now);
    const w = await loadWorkWindow(this.ds, companyId, now);
    const past = new Date(now.getTime() - WORK_HOURS_GRACE_MS);
    const due = cairoDay(past) === today && cairoHour(past) >= w.closeHour;
    if (!force && !due) return { day: null, returned: 0, skipped: true };
    const settings = this.ds.getRepository(CompanySetting);
    const marker = await settings.findOne({ where: { company_id: companyId, key: POOL_RETURN_WORK_END_KEY } });
    if (!force && marker?.value === today) return { day: null, returned: 0, skipped: true };

    const returned = await this.returnChased(companyId, now, cairoDayRange(today), now);
    await settings.save(marker ? Object.assign(marker, { value: today }) : settings.create({ company_id: companyId, key: POOL_RETURN_WORK_END_KEY, value: today }));
    if (returned) {
      this.log.log(`${companyId} ${today}: ${returned} lead(s) back in the pool at the end of the working hours`);
      await this.cache?.changed(companyId);
      this.live?.leadsChanged(companyId, 'pool-return');
    }
    return { day: today, returned };
  }

  /**
   * Hands back what a rep holds of the chase at the end of the day (the person's rule, 2026-12-12): every lead still being
   * chased, status «لم يرد» (or still «جديد» but already rung). One with calls of its chase left goes back to the pool, to be
   * pulled again from the next day with the calls it has left. One whose calls are all made is never pulled again: it is
   * closed as unreachable (as the last «لم يرد» closes it) and leaves the rep, as does one already closed that way and
   * still waiting on the rep's «إغلاق». Left alone: a live booking, a follow-up promise of its holder from the start of
   * `day` on, an unrestricted account, and (policy `release`) a finished lead, which the release sweep recycles. When the
   * run is late (the night sweep, for a `day` already over), so is a lead pulled, rung or locked since that day ended: it
   * is in its rep's hands until today's hours end. `stamp` is the hand-over's time: the day it belongs to.
   */
  private async returnChased(companyId: string, now: Date, day: { start: Date; end: Date }, stamp: Date): Promise<number> {
    const policy: CallPolicy = await loadCallPolicy(this.ds, companyId);
    const late = now.getTime() >= day.end.getTime();
    const held = (where: string, ...params: unknown[]) =>
      this.ds.query(
        `SELECT l.id, l.owner_user_id AS rep, l.status, l.claimed_at AS claimedAt, l.first_claimed_at AS firstClaimedAt, l.whatsapp_sent_at AS whatsappSentAt
         FROM leads l
         JOIN company_memberships cm ON cm.company_id = l.company_id AND cm.user_id = l.owner_user_id
         WHERE l.company_id = ? AND l.owner_user_id IS NOT NULL AND l.claimed_at < ? AND cm.unrestricted = 0 AND ${where}
           AND NOT EXISTS (SELECT 1 FROM reminders hp WHERE hp.company_id = l.company_id AND hp.lead_id = l.id AND hp.user_id = l.owner_user_id AND hp.remind_at >= ?)
           AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status = 'scheduled')`,
        [companyId, day.end, ...params, day.start],
      ) as Promise<any[]>;
    const candidates = await held("l.status IN ('new','no_answer')");
    let lockedWaiting: any[] = [];
    try {
      lockedWaiting = await held(`${LOCKED_WAITING_SQL} AND l.locked_at < ?`, day.end);
    } catch (e: any) {
      if (!(e?.code === 'ER_BAD_FIELD_ERROR' || e?.errno === 1054)) throw e; // before the locked_at migration
    }
    const history = await loadAttemptHistory(
      this.ds,
      companyId,
      candidates.map((c) => Number(c.id)),
      new Map(candidates.map((c) => [Number(c.id), c.firstClaimedAt ?? undefined])),
    );
    const back: { id: number; rep: string; attempts: number; close: boolean }[] = [];
    for (const c of candidates) {
      const a = summarizeAttempts(history.get(Number(c.id))!, now);
      // a lead pulled and never rung is not this rule's: the night sweep hands it back after a whole idle day
      if (c.status === 'new' && a.total === 0) continue;
      if (late && a.today > 0) continue;
      const next = nextAction({ createdAt: c.claimedAt, status: c.status, whatsappSentAt: c.whatsappSentAt, attemptsToday: a.today, attemptDays: a.days, attemptsTotal: a.total, now, policy });
      if (!next) continue;
      if (next.action === 'call' || next.action === 'wait_tomorrow') back.push({ id: Number(c.id), rep: c.rep, attempts: a.total, close: false });
      else if (policy.finalAction === 'unreachable') back.push({ id: Number(c.id), rep: c.rep, attempts: a.total, close: true });
    }
    for (const c of lockedWaiting) back.push({ id: Number(c.id), rep: c.rep, attempts: 0, close: false });
    if (!back.length) return 0;
    const closedId = back.some((r) => r.close)
      ? ((await this.ds.query("SELECT id FROM lead_statuses WHERE company_id = ? AND kind = 'unreachable' AND active = 1 ORDER BY sort_order ASC, id ASC LIMIT 1", [companyId])) as any[])[0]?.id ?? null
      : null;
    return this.ds.transaction(async (em) => {
      let n = 0;
      for (const r of back) {
        // every call made: closed as unreachable first, so the pool never hands it out again
        if (r.close && !(await lockLead(em, companyId, r.id, closedId, now))) continue;
        const res: any = await em.query(
          'UPDATE leads SET first_claimed_at = COALESCE(first_claimed_at, claimed_at), owner_user_id = NULL, claimed_at = NULL WHERE company_id = ? AND id = ? AND owner_user_id = ?',
          [companyId, r.id, r.rep],
        );
        if (!(res.affectedRows ?? res.changedRows)) continue;
        await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts, created_at) VALUES (?,?,?,NULL,?,?,?)', [companyId, r.id, r.rep, WORK_END_REASON, r.attempts, stamp]);
        n += 1;
      }
      return n;
    });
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
      // A lead that was called goes back at the end of the working hours (workEnd, the person's rule 2026-12-12), not here:
      // only a lead held a whole day without a single call comes back here.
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
    // the end-of-hours return missed (the server was down, or the hours run to midnight): done now for yesterday, the
    // hand-over dated in yesterday so the leads can be pulled today
    const missed = await this.returnChased(companyId, now, y, new Date(y.end.getTime() - 1000));
    if (missed) {
      result.returned += missed;
      this.log.log(`${companyId} ${day}: ${missed} lead(s) back in the pool (end of hours, caught up at night)`);
    }
    const released = await this.release(companyId, now);
    // the leads are back in the pool: the call center's counts go up without a refresh
    if (result.returned || released) {
      await this.cache?.changed(companyId);
      this.live?.leadsChanged(companyId, 'pool-return');
    }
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
