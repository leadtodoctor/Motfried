import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDay, cairoDayRange, sqlStamp } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { NO_WORK_REQUIRED } from '../../modules/mobile/claim/claim.constants';
import { liveUser } from '../../common/users/live-user';

const STAMP_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/;

@Injectable()
export class NoWorkService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /**
   * The latest "مفيش شغل" presses (default: the last 24 hours) for the dashboard's notification poll: who, when, and
   * how many that made for the day. A team lead sees their own team only.
   */
  async recent(user: TenantPrincipal, sinceRaw?: string) {
    const companyId = tenantScope(user) as string;
    const all = hasPermission(user, 'scope.all_teams');
    const now = new Date();
    const since = STAMP_RE.test(String(sinceRaw || ''))
      ? new Date(`${String(sinceRaw).slice(0, 19).replace(' ', 'T')}Z`)
      : new Date(now.getTime() - 24 * 3600e3);
    const team = all ? { sql: '', params: [] as any[] } : user.team_id == null ? { sql: ' AND 1 = 0', params: [] as any[] } : { sql: ' AND cm.team_id = ?', params: [user.team_id] };
    const rows: any[] = await this.ds.query(
      `SELECT a.id, a.user_id AS repId, u.name AS repName, cm.team_id AS teamId, a.created_at AS at
       FROM claim_attempts a
       JOIN company_memberships cm ON cm.company_id = a.company_id AND cm.user_id = a.user_id
       JOIN users u ON u.id = a.user_id
       WHERE a.company_id = ? AND a.result = 'no_work' AND a.created_at > ? AND ${liveUser('u')}${team.sql}
       ORDER BY a.created_at DESC LIMIT 50`,
      [companyId, since, ...team.params],
    );
    const presses = [];
    for (const r of rows) {
      const at = new Date(r.at);
      const { start } = cairoDayRange(cairoDay(at));
      const [{ c }] = await this.ds.query(
        "SELECT COUNT(*) AS c FROM claim_attempts WHERE company_id = ? AND user_id = ? AND result = 'no_work' AND created_at >= ? AND created_at <= ?",
        [companyId, r.repId, start, at],
      );
      presses.push({ id: Number(r.id), repId: r.repId, repName: r.repName, teamId: r.teamId === null ? null : Number(r.teamId), at: sqlStamp(at), countToday: Number(c) });
    }
    return { presses, required: NO_WORK_REQUIRED, now: sqlStamp(now) };
  }
}
