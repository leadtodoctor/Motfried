import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayRange, sqlStamp } from '../../common/clock/cairo-clock';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { AttemptHistory, decorateLeads } from '../../modules/mobile/lifecycle/lifecycle';
import { loadCallPolicy } from '../../modules/mobile/lifecycle/call-policy';
import { idOrNull, isoDateOrNull, reportScope, teamClause } from './scope';

export const OVERDUE_LIMIT = 2000;
export interface OverdueQuery { campaignId?: string; doctorId?: string; repId?: string; fromDate?: string; toDate?: string }

/**
 * Leads that ran past the follow-up window without being closed out. Derived on read from the leads' own dates (no
 * nightly flag): the clock starts at claimed_at, so a lead still in the pool is never overdue, and a lead is overdue from
 * the start of the Cairo day that is FOLLOW_UP_WINDOW_DAYS - 1 days back.
 */
@Injectable()
export class OverdueService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async list(user: TenantPrincipal, q: OverdueQuery) {
    const s = reportScope(user);
    const now = new Date();
    const policy = await loadCallPolicy(this.ds, s.companyId);
    const before = cairoDayRange(addDays(cairoDay(now), -(policy.windowDays - 1))).start;
    const where = ['l.company_id = ?', "l.status IN ('new','no_answer')", 'l.claimed_at < ?'];
    const params: any[] = [s.companyId, before];
    const campaignId = idOrNull(q.campaignId);
    const doctorId = idOrNull(q.doctorId);
    if (campaignId) { where.push('l.campaign_id = ?'); params.push(campaignId); } else if (doctorId) { where.push('COALESCE(l.doctor_id, c.doctor_id) = ?'); params.push(doctorId); }
    if (q.repId) { where.push('l.owner_user_id = ?'); params.push(String(q.repId)); }
    // filtered on when the lead was claimed: the date its follow-up clock started
    const from = isoDateOrNull(q.fromDate);
    const to = isoDateOrNull(q.toDate);
    if (from) { where.push('l.claimed_at >= ?'); params.push(cairoDayRange(from).start); }
    if (to) { where.push('l.claimed_at < ?'); params.push(cairoDayRange(to).end); }
    const t = teamClause(s, 'd.team_id');
    const rows: any[] = await this.ds.query(
      `SELECT l.id, l.name, l.phone, l.status, l.created_at, l.claimed_at, l.first_claimed_at AS firstClaimedAt, l.whatsapp_sent_at, l.notes,
              l.alt_name AS altName, l.alt_phone AS altPhone, l.owner_user_id AS repId, u.name AS repName, d.name AS doctorName
       FROM leads l
       JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
       LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)
       LEFT JOIN users u ON u.id = l.owner_user_id
       WHERE ${where.join(' AND ')}${t.sql} ORDER BY l.claimed_at, l.id LIMIT ${OVERDUE_LIMIT + 1}`,
      [...params, ...t.params],
    );
    const truncated = rows.length > OVERDUE_LIMIT;
    const leads = rows.slice(0, OVERDUE_LIMIT).map((r) => ({ ...r, id: Number(r.id) }));

    const history = new Map<number, AttemptHistory>(leads.map((l) => [l.id, { results: [], dials: [], firstClaimedAt: l.firstClaimedAt ?? undefined }]));
    const ids = [...history.keys()];
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const m = part.map(() => '?').join(',');
      for (const r of await this.ds.query(`SELECT lead_id, created_at, kind, user_id FROM call_results WHERE company_id = ? AND lead_id IN (${m})`, [s.companyId, ...part])) {
        history.get(Number(r.lead_id))!.results.push({ at: new Date(r.created_at), kind: r.kind, user_id: r.user_id });
      }
      for (const r of await this.ds.query(`SELECT lead_id, occurred_at FROM call_log_entries WHERE company_id = ? AND direction = 'outbound' AND lead_id IN (${m})`, [s.companyId, ...part])) {
        history.get(Number(r.lead_id))!.dials.push(new Date(Number(r.occurred_at)));
      }
    }
    const decorated = decorateLeads(
      leads.map((l) => ({ ...l, claimed_at: l.claimed_at ? sqlStamp(new Date(l.claimed_at)) : undefined, whatsapp_sent_at: l.whatsapp_sent_at ? sqlStamp(new Date(l.whatsapp_sent_at)) : undefined })),
      history, now, policy,
    );
    return { leads: decorated, windowDays: policy.windowDays, truncated };
  }
}
