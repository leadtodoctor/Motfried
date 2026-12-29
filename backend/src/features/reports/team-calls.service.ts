import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDayRange } from '../../common/clock/cairo-clock';
import { callPhoneKey } from '../../common/phone/call-phone';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { foldText } from '../../common/text/arabic-fold';
import { liveUser } from '../../common/users/live-user';
import { loadAttemptHistory } from '../../modules/mobile/lifecycle/attempt-history';
import { loadCallPolicy, maxAttempts } from '../../modules/mobile/lifecycle/call-policy';
import { AttemptHistory, LIFECYCLE_STATUSES, summarizeAttempts, UNREACHABLE } from '../../modules/mobile/lifecycle/lifecycle';
import { idOrNull, reportScope, teamClause } from './scope';
import { TeamWatchQuery, watchPeriod } from './team-watch.service';

export const TEAM_CALLS_PAGE_MAX = 200;

/** Where a lead stands against the calls the company's policy gives it (calls a day × days). */
export const LIMIT_STATES = ['done', 'left', 'answered', 'closed_early'] as const;
export type LimitState = (typeof LIMIT_STATES)[number];

/**
 * `done`: every call of the policy was made, whatever came of them. Short of that, a lead still being chased has calls
 * `left`; one that `answered` is on another track and owes none; one closed as unreachable was `closed_early`.
 */
export function limitState(status: string, attempts: number, max: number): LimitState {
  if (attempts >= max) return 'done';
  if (LIFECYCLE_STATUSES.includes(status)) return 'left';
  return status === UNREACHABLE ? 'closed_early' : 'answered';
}

export interface TeamCallsQuery extends TeamWatchQuery { repId?: string; state?: string; q?: string; page?: string; limit?: string }

const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const marks = (a: unknown[]) => a.map(() => '?').join(',');

/**
 * رقابة الفريق ← الرنّات: which leads each rep rang in the period and how many times, and whether each lead's calls are
 * used up. Rings are counted as the app counts attempts (summarizeAttempts): one call's traces once, incoming calls and
 * reminder results not at all. The allowance is the lead's own: every rep's calls since its chase started, up to now.
 */
@Injectable()
export class TeamCallsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async list(user: TenantPrincipal, q: TeamCallsQuery) {
    const s = reportScope(user);
    const { companyId } = s;
    const now = new Date();
    const { from, to } = watchPeriod(q, now);
    const start = cairoDayRange(from).start;
    const end = cairoDayRange(to).end;
    const max = maxAttempts(await loadCallPolicy(this.ds, companyId));

    // stopped staff have no row and no place in the filter
    const users: { id: string; name: string }[] = await this.ds.query(
      `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.status = 'active' AND ${liveUser('u')}`,
      [companyId],
    );
    const names = new Map(users.map((u) => [String(u.id), u.name]));

    // ── each rep's calls in the period, lead by lead
    const pairs = new Map<string, { repId: string; leadId: number; history: Required<Omit<AttemptHistory, 'firstClaimedAt'>>; lastAt: number }>();
    const add = (kind: 'results' | 'dials' | 'starts', r: { leadId: number; repId: string }, at: Date) => {
      const key = `${r.repId}|${r.leadId}`;
      const p = pairs.get(key) ?? { repId: String(r.repId), leadId: Number(r.leadId), history: { results: [], dials: [], starts: [] }, lastAt: 0 };
      pairs.set(key, p);
      p.history[kind].push({ at, user_id: p.repId });
      p.lastAt = Math.max(p.lastAt, at.getTime());
    };
    if (users.length) {
      const ids = users.map((u) => u.id);
      const [results, dials, starts]: any[][] = await Promise.all([
        this.ds.query(`SELECT lead_id AS leadId, user_id AS repId, created_at AS at FROM call_results WHERE company_id = ? AND kind = 'lead' AND user_id IN (${marks(ids)}) AND created_at >= ? AND created_at < ?`, [companyId, ...ids, start, end]),
        this.ds.query(`SELECT lead_id AS leadId, user_id AS repId, occurred_at AS at FROM call_log_entries WHERE company_id = ? AND direction = 'outbound' AND lead_id IS NOT NULL AND user_id IN (${marks(ids)}) AND occurred_at >= ? AND occurred_at < ?`, [companyId, ...ids, start.getTime(), end.getTime()]),
        this.ds.query(`SELECT lead_id AS leadId, user_id AS repId, started_at AS at FROM call_attempts WHERE company_id = ? AND user_id IN (${marks(ids)}) AND started_at >= ? AND started_at < ?`, [companyId, ...ids, start, end]),
      ]);
      for (const r of results) add('results', r, new Date(r.at));
      for (const r of dials) add('dials', r, new Date(Number(r.at)));
      for (const r of starts) add('starts', r, new Date(r.at));
    }

    // ── the leads rung, inside the caller's reach, each with its whole chase
    const doctorId = idOrNull(q.doctorId);
    const team = teamClause(s, 'd.team_id');
    const leads = new Map<number, any>();
    for (const part of chunks([...new Set([...pairs.values()].map((p) => p.leadId))], 500)) {
      const rows: any[] = await this.ds.query(
        `SELECT l.id, l.name, l.phone, l.whatsapp_phone AS whatsappPhone, l.alt_name AS altName, l.alt_phone AS altPhone, l.status, l.version, l.first_claimed_at AS firstClaimedAt,
                l.owner_user_id AS holderId, h.name AS holderName, d.name AS doctorName, c.name AS campaignName, ls.label AS statusLabel
         FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
         LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)
         LEFT JOIN users h ON h.id = l.owner_user_id
         LEFT JOIN lead_statuses ls ON ls.company_id = l.company_id AND ls.id = l.status_id AND ls.kind = l.status
         WHERE l.company_id = ? AND l.id IN (${marks(part)}) AND l.status <> 'archived'${doctorId ? ' AND d.id = ?' : ''}${team.sql}`,
        [companyId, ...part, ...(doctorId ? [doctorId] : []), ...team.params],
      );
      for (const r of rows) leads.set(Number(r.id), r);
    }
    const history = await loadAttemptHistory(this.ds, companyId, [...leads.keys()], new Map([...leads].map(([id, l]) => [id, l.firstClaimedAt ?? undefined])));
    const chase = new Map([...leads].map(([id, l]) => {
      const attempts = summarizeAttempts(history.get(id)!, now).total;
      return [id, { attempts, state: limitState(l.status, attempts, max) }];
    }));

    const all = [...pairs.values()].filter((p) => leads.has(p.leadId)).map((p) => {
      const l = leads.get(p.leadId);
      return {
        repId: p.repId, repName: names.get(p.repId)!, leadId: p.leadId, leadName: l.name as string, phone: l.phone as string | null, version: Number(l.version) || 1,
        status: l.status as string, statusLabel: (l.statusLabel ?? null) as string | null, doctorName: (l.doctorName ?? null) as string | null, campaignName: (l.campaignName ?? null) as string | null,
        holderId: (l.holderId ?? null) as string | null, holderName: (l.holderName ?? null) as string | null,
        rings: summarizeAttempts(p.history, now).total, lastAt: new Date(p.lastAt).toISOString(), ...chase.get(p.leadId)!,
      };
    });

    // ── one row per rep, over everything they rang in the period (the list's own filters do not touch it)
    const byRep = new Map<string, { repId: string; name: string; rings: number; leads: number } & Record<LimitState, number>>();
    for (const r of all) {
      const row = byRep.get(r.repId) ?? { repId: r.repId, name: r.repName, rings: 0, leads: 0, done: 0, left: 0, answered: 0, closed_early: 0 };
      byRep.set(r.repId, row);
      row.rings += r.rings;
      row.leads += 1;
      row[r.state] += 1;
    }
    const total = { rings: all.reduce((n, r) => n + r.rings, 0), leads: leads.size, done: 0, left: 0, answered: 0, closed_early: 0 };
    for (const c of chase.values()) total[c.state] += 1; // a lead two reps rang is one lead here

    // ── the list: a rep, a state, a search, one page
    const words = foldText(String(q.q ?? '').trim().slice(0, 60));
    const digits = callPhoneKey(q.q).replace(/^\+?(?:20)?0*/, '');
    const found = (id: number) => {
      const l = leads.get(id);
      if (digits.length >= 4 && [l.phone, l.whatsappPhone, l.altPhone].some((p) => p && callPhoneKey(p).includes(digits))) return true;
      return [l.name, l.altName].some((n) => foldText(n).includes(words));
    };
    const rows = all
      .filter((r) => (!q.repId || r.repId === q.repId) && (!q.state || r.state === q.state) && (!words || found(r.leadId)))
      .sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : b.leadId - a.leadId));
    const limit = Math.min(TEAM_CALLS_PAGE_MAX, Math.max(1, Math.floor(Number(q.limit) || 50)));
    const pages = Math.max(1, Math.ceil(rows.length / limit));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(q.page) || 1)));
    return {
      from, to, maxAttempts: max,
      reps: [...byRep.values()].sort((a, b) => b.rings - a.rings || a.name.localeCompare(b.name, 'ar')), total,
      rows: rows.slice((page - 1) * limit, page * limit), count: rows.length, page, pages, limit,
    };
  }
}
