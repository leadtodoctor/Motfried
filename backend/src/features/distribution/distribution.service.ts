import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { cairoDay, cairoDayRange } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';
import { DEFAULT_WEEKLY_OFF, parseWeeklyOffDays, WEEKLY_OFF_KEY } from '../../modules/mobile/lifecycle/lifecycle';
import { FRESH_POOL_SQL, PULLABLE_POOL_SQL, WORKED_SINCE_CLAIM_SQL } from '../../modules/mobile/claim/claim.constants';
import { CallPolicyDto, RedistributeDto, ReturnToPoolDto, WORKLOAD_KINDS, WorkloadKind } from './dto/distribution.dto';
import { CALL_POLICY_KEY, CALL_POLICY_LIMITS, CALL_RETENTION_KEY, CALL_RETENTION_LIMITS, callPolicyError, DEFAULT_CALL_POLICY, loadCallPolicy, loadCallRetentionDays } from '../../modules/mobile/lifecycle/call-policy';
import { CLAIM_CLOSE_KEY, CLAIM_OPEN_KEY, DEFAULT_CLAIM_CLOSE_HOUR, DEFAULT_CLAIM_OPEN_HOUR } from '../../modules/mobile/claim/claim.constants';
import { liveUser } from '../../common/users/live-user';

/** Everything a rep may still be working: the statuses that are not a final answer. */
export const OPEN_LEAD_STATUSES = ['new', 'no_answer', 'interested', 'very_interested', 'follow_up', 'booked'];
const KIND_OF_STATUS: Record<string, WorkloadKind> = Object.fromEntries(Object.entries(WORKLOAD_KINDS).flatMap(([k, ss]) => ss.map((s) => [s, k as WorkloadKind])));
const marks = (a: unknown[]) => a.map(() => '?').join(',');

interface Scope { companyId: string; all: boolean; teamId: number | null }

@Injectable()
export class DistributionService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private scope(user: TenantPrincipal): Scope {
    return { companyId: tenantScope(user) as string, all: hasPermission(user, 'scope.all_teams'), teamId: user.team_id ?? null };
  }
  /** SQL fragment + params that confine a query on membership alias `cm` to the caller's team. */
  private teamSql(s: Scope, alias = 'cm'): { sql: string; params: any[] } {
    if (s.all) return { sql: '', params: [] };
    return s.teamId === null ? { sql: ' AND 1 = 0', params: [] } : { sql: ` AND ${alias}.team_id = ?`, params: [s.teamId] };
  }

  /** Every rep with their primary doctor and how much open work they hold: the "who is loaded up" view. */
  async workload(user: TenantPrincipal) {
    const s = this.scope(user);
    const t = this.teamSql(s);
    const { start, end } = cairoDayRange(cairoDay());
    const open = marks(OPEN_LEAD_STATUSES);
    const reps: any[] = await this.ds.query(
      `SELECT u.id, u.name, u.phone, cm.team_id AS teamId, (cm.status = 'active') AS active, pd.name AS primaryDoctorName, pc.name AS primaryCampaignName,
         (SELECT COUNT(*) FROM leads l WHERE l.company_id = cm.company_id AND l.owner_user_id = u.id AND l.status IN (${open})) AS activeCount,
         (SELECT COUNT(*) FROM leads l WHERE l.company_id = cm.company_id AND l.owner_user_id = u.id AND l.claimed_at >= ? AND l.claimed_at < ?) AS todayCount,
         (SELECT COUNT(*) FROM leads l WHERE l.company_id = cm.company_id AND l.owner_user_id = u.id) AS totalCount
       FROM company_memberships cm
       JOIN users u ON u.id = cm.user_id
       LEFT JOIN user_doctors ud ON ud.company_id = cm.company_id AND ud.user_id = u.id AND ud.\`rank\` = 'primary'
       LEFT JOIN doctors pd ON pd.company_id = ud.company_id AND pd.id = ud.doctor_id
       LEFT JOIN campaigns pc ON pc.company_id = ud.company_id AND pc.id = ud.campaign_id
       WHERE cm.company_id = ? AND cm.role = 'sales' AND ${liveUser('u')}${t.sql}
         AND (cm.status = 'active' OR EXISTS (SELECT 1 FROM leads l WHERE l.company_id = cm.company_id AND l.owner_user_id = u.id AND l.status IN (${open})))
       ORDER BY (cm.status = 'active') DESC, cm.team_id, u.name`,
      [...OPEN_LEAD_STATUSES, start, end, s.companyId, ...t.params, ...OPEN_LEAD_STATUSES],
    );
    const byKind = new Map<string, Record<string, number>>();
    const rows: any[] = reps.length
      ? await this.ds.query(
          `SELECT l.owner_user_id AS userId, l.status, COUNT(*) AS c FROM leads l WHERE l.company_id = ? AND l.owner_user_id IN (${marks(reps)}) AND l.status IN (${open}) GROUP BY l.owner_user_id, l.status`,
          [s.companyId, ...reps.map((r) => r.id), ...OPEN_LEAD_STATUSES],
        )
      : [];
    for (const r of rows) {
      const kind = KIND_OF_STATUS[r.status];
      const e = byKind.get(r.userId) ?? {};
      e[kind] = (e[kind] ?? 0) + Number(r.c);
      byKind.set(r.userId, e);
    }
    return {
      reps: reps.map((r) => ({
        id: r.id, name: r.name, phone: r.phone, teamId: r.teamId === null ? null : Number(r.teamId), active: !!Number(r.active), primaryDoctorName: r.primaryDoctorName ?? null, primaryCampaignName: r.primaryCampaignName ?? null,
        activeCount: Number(r.activeCount), todayCount: Number(r.todayCount), totalCount: Number(r.totalCount), activeByKind: byKind.get(r.id) ?? {},
      })),
    };
  }

  /** What waits in each active doctor's pool and who could draw from it (a doctor with leads and nobody linked is the alarm). */
  /**
   * What waits unowned in each campaign's pool and who draws from it: reps link to campaigns (an older whole-doctor link
   * reaches every campaign of that doctor). Several-doctor campaigns belong to no team, so a team lead sees their team's.
   */
  async pool(user: TenantPrincipal) {
    const s = this.scope(user);
    const team = s.all ? { sql: '', params: [] as any[] } : s.teamId === null ? { sql: ' AND 1 = 0', params: [] as any[] } : { sql: ' AND d.team_id = ?', params: [s.teamId] };
    // What the app can pull is the same rule as the app's own pull (PULLABLE_POOL_SQL), so the numbers here and on the
    // phone agree: `unowned` is all of it, `returned` the part already called that came back to be followed up.
    const inCampaign = 'l.company_id = c.company_id AND l.campaign_id = c.id';
    const waiting = `${inCampaign} AND ${PULLABLE_POOL_SQL}`;
    const returned = `${inCampaign} AND ${PULLABLE_POOL_SQL} AND NOT (${FRESH_POOL_SQL})`;
    const campaigns: any[] = await this.ds.query(
      `SELECT c.id, c.name, c.doctor_id AS doctorId, d.name AS doctorName, d.team_id AS teamId,
         (SELECT COUNT(*) FROM leads l WHERE ${waiting}) AS unowned,
         (SELECT COUNT(*) FROM leads l WHERE ${returned}) AS returned,
         (SELECT MIN(l.created_at) FROM leads l WHERE ${waiting}) AS oldestCreatedAt
       FROM campaigns c LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
       WHERE c.company_id = ? AND (c.doctor_id IS NULL OR d.active = 1)${team.sql} ORDER BY unowned DESC, c.id DESC`,
      [s.companyId, ...team.params],
    );
    const links: any[] = campaigns.length
      ? await this.ds.query(
          `SELECT ud.campaign_id AS campaignId, ud.doctor_id AS doctorId, ud.\`rank\` AS userRank, u.id AS userId, u.name FROM user_doctors ud
           JOIN company_memberships cm ON cm.company_id = ud.company_id AND cm.user_id = ud.user_id AND cm.status = 'active'
           JOIN users u ON u.id = ud.user_id WHERE ud.company_id = ? AND ${liveUser('u')} ORDER BY ud.\`rank\`, u.name`,
          [s.companyId],
        )
      : [];
    const reaches = (l: any, c: any) => (l.campaignId != null ? Number(l.campaignId) === Number(c.id) : c.doctorId != null && Number(l.doctorId) === Number(c.doctorId));
    return {
      campaigns: campaigns.map((c) => ({
        id: Number(c.id), name: c.name, doctorId: c.doctorId == null ? null : Number(c.doctorId), doctorName: c.doctorName ?? null,
        teamId: c.teamId == null ? null : Number(c.teamId), unowned: Number(c.unowned), returned: Number(c.returned), oldestCreatedAt: c.oldestCreatedAt,
        linkedReps: links.filter((l) => reaches(l, c)).map((l) => ({ id: l.userId, name: l.name, rank: l.userRank })),
      })),
    };
  }

  private async repOf(em: EntityManager, s: Scope, userId: string) {
    const rows: any[] = await em.query(
      `SELECT u.id, u.name, cm.team_id AS teamId, cm.status FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.user_id = ? AND cm.role = 'sales'`,
      [s.companyId, userId],
    );
    return rows[0] ?? null;
  }
  private assertInTeam(s: Scope, rep: { teamId: any }) {
    if (!s.all && (s.teamId === null || Number(rep.teamId) !== s.teamId)) throw new ForbiddenException('الموظف ليس في فريقك');
  }

  /**
   * Hands one rep's open work out evenly (round robin, oldest first) across named colleagues of the same team. A new claimed_at
   * restarts the receiver's clock while first_claimed_at keeps the original date; the lead's promised calls and the
   * reminder call of a scheduled booking follow the lead.
   */
  async redistribute(user: TenantPrincipal, dto: RedistributeDto) {
    const s = this.scope(user);
    const from = await this.repOf(this.ds.manager, s, dto.fromUserId);
    if (!from) throw new NotFoundException('الموظف غير موجود');
    this.assertInTeam(s, from);
    if (dto.toUserIds.includes(from.id)) throw new BadRequestException('لا يمكن التوزيع من الموظف على نفسه');
    const toIds = [...new Set(dto.toUserIds)];
    const targets: any[] = [];
    for (const id of toIds) {
      const t = await this.repOf(this.ds.manager, s, id);
      if (!t || t.status !== 'active') throw new BadRequestException('أحد الموظفين المختارين غير موجود');
      targets.push(t);
    }
    if (targets.some((t) => Number(t.teamId) !== Number(from.teamId))) throw new BadRequestException('يجب أن يكون الموظفون في فريق الموظف الموزَّع منه نفسه');
    targets.sort((a, b) => (a.id < b.id ? -1 : 1));

    let statuses = OPEN_LEAD_STATUSES;
    if (dto.kinds !== undefined) {
      if (dto.kinds.some((k) => !(k in WORKLOAD_KINDS))) throw new BadRequestException(`kinds لازم تكون قايمة من: ${Object.keys(WORKLOAD_KINDS).join('، ')}`);
      statuses = [...new Set(dto.kinds.flatMap((k) => [...WORKLOAD_KINDS[k as WorkloadKind]]))];
    }
    return this.ds.transaction(async (em) => {
      const all: any[] = await em.query(`SELECT id FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${marks(statuses)}) ORDER BY id FOR UPDATE`, [s.companyId, from.id, ...statuses]);
      if (!all.length) throw new BadRequestException('لا توجد لدى الموظف ليدز نشطة من هذا النوع');
      const take = dto.count ? Math.min(dto.count, all.length) : all.length;
      const leads = all.slice(0, take);
      const now = new Date();
      for (const [i, lead] of leads.entries()) {
        const to = targets[i % targets.length].id;
        await em.query('UPDATE leads SET first_claimed_at = COALESCE(first_claimed_at, claimed_at, ?), claimed_at = ?, owner_user_id = ? WHERE company_id = ? AND id = ?', [now, now, to, s.companyId, lead.id]);
        await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,?,?,0)', [s.companyId, lead.id, from.id, to, 'redistributed']);
        await em.query("UPDATE bookings SET reminder_owner_user_id = ? WHERE company_id = ? AND lead_id = ? AND status = 'scheduled' AND reminder_call_at IS NULL", [to, s.companyId, lead.id]);
        await em.query('UPDATE reminders SET user_id = ? WHERE company_id = ? AND lead_id = ? AND user_id = ?', [to, s.companyId, lead.id, from.id]);
      }
      return {
        ok: true, movedCount: leads.length, remainingCount: all.length - leads.length, fromName: from.name,
        perRep: targets.map((t, i) => ({ id: t.id, name: t.name, count: Math.floor(leads.length / targets.length) + (i < leads.length % targets.length ? 1 : 0) })),
      };
    });
  }

  /** Puts a rep's untouched ("new" / "no answer") leads back into their doctor's pool; interested and booked ones stay with the rep. */
  async returnToPool(user: TenantPrincipal, dto: ReturnToPoolDto) {
    const s = this.scope(user);
    const from = await this.repOf(this.ds.manager, s, dto.fromUserId);
    if (!from) throw new NotFoundException('الموظف غير موجود');
    this.assertInTeam(s, from);
    const statuses = dto.kinds ? [...new Set(dto.kinds)] : ['new', 'no_answer'];
    const open = marks(OPEN_LEAD_STATUSES);
    const [{ c: keptRaw }] = await this.ds.query(`SELECT COUNT(*) AS c FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${open}) AND status NOT IN ('new','no_answer')`, [s.companyId, from.id, ...OPEN_LEAD_STATUSES]);
    const kept = Number(keptRaw);
    const keptNote = 'تبقى الليدز المهتمة والمحجوزة مع الموظف؛ انقلها بالاسم من التوزيع أو من إعادة تعيين الحجز';
    return this.ds.transaction(async (em) => {
      const all: any[] = await em.query(`SELECT id FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${marks(statuses)}) ORDER BY id FOR UPDATE`, [s.companyId, from.id, ...statuses]);
      if (!all.length) {
        throw new BadRequestException({
          message: kept > 0 ? `لا توجد لدى الموظف ليدز جديدة أو «لم يرد» تعود إلى المخزون (لديه ${kept} ليد مهتم أو محجوز)` : 'لا توجد لدى الموظف ليدز نشطة',
          keptCount: kept, note: kept > 0 ? keptNote : undefined,
        });
      }
      const leads = all.slice(0, dto.count ? Math.min(dto.count, all.length) : all.length);
      for (const l of leads) {
        await em.query('UPDATE leads SET owner_user_id = NULL, claimed_at = NULL, whatsapp_sent_at = NULL WHERE company_id = ? AND id = ?', [s.companyId, l.id]);
        await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,NULL,?,0)', [s.companyId, l.id, from.id, 'returned']);
      }
      return { ok: true, returnedCount: leads.length, remainingCount: all.length - leads.length, keptCount: kept, note: kept > 0 ? keptNote : null, fromName: from.name };
    });
  }

  /** Reps sitting on leads they claimed today and never called, live (not only at close of business). */
  async unworkedClaims(user: TenantPrincipal) {
    const s = this.scope(user);
    const t = this.teamSql(s);
    const day = cairoDay();
    const { start, end } = cairoDayRange(day);
    const reps: any[] = await this.ds.query(
      `SELECT u.id, u.name, cm.team_id AS teamId, COUNT(l.id) AS uncalled, MIN(l.claimed_at) AS oldestClaimedAt
       FROM company_memberships cm JOIN users u ON u.id = cm.user_id JOIN leads l ON l.company_id = cm.company_id AND l.owner_user_id = u.id
       WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')}${t.sql}
         AND l.claimed_at >= ? AND l.claimed_at < ? AND l.status IN ('new','no_answer') AND NOT ${WORKED_SINCE_CLAIM_SQL}
       GROUP BY u.id, u.name, cm.team_id ORDER BY uncalled DESC`,
      [s.companyId, ...t.params, start, end],
    );
    return { date: day, reps: reps.map((r) => ({ id: r.id, name: r.name, teamId: r.teamId === null ? null : Number(r.teamId), uncalled: Number(r.uncalled), oldestClaimedAt: r.oldestClaimedAt })) };
  }

  private async upsertSetting(companyId: string, key: string, value: string) {
    const repo = this.ds.getRepository(CompanySetting);
    const row = await repo.findOne({ where: { company_id: companyId, key } });
    await repo.save(row ? Object.assign(row, { value }) : repo.create({ company_id: companyId, key, value }));
  }

  private async hour(companyId: string, key: string, fallback: number) {
    const row = await this.ds.getRepository(CompanySetting).findOne({ where: { company_id: companyId, key } });
    const n = row?.value == null || String(row.value).trim() === '' ? NaN : Number(String(row.value).trim());
    return Number.isInteger(n) && n >= 0 && n <= 24 ? n : fallback;
  }

  /** The company's chase rules and the hours its reps may draw leads, as one object (the settings page's view of it). */
  async callPolicy(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    let openHour = await this.hour(companyId, CLAIM_OPEN_KEY, DEFAULT_CLAIM_OPEN_HOUR);
    let closeHour = await this.hour(companyId, CLAIM_CLOSE_KEY, DEFAULT_CLAIM_CLOSE_HOUR);
    if (openHour >= closeHour) { openHour = DEFAULT_CLAIM_OPEN_HOUR; closeHour = DEFAULT_CLAIM_CLOSE_HOUR; }
    return {
      ...(await loadCallPolicy(this.ds, companyId)),
      openHour,
      closeHour,
      unmatchedRetentionDays: await loadCallRetentionDays(this.ds, companyId),
      limits: { ...CALL_POLICY_LIMITS, unmatchedRetentionDays: CALL_RETENTION_LIMITS },
      defaults: DEFAULT_CALL_POLICY,
    };
  }

  async setCallPolicy(user: TenantPrincipal, dto: CallPolicyDto) {
    const companyId = tenantScope(user) as string;
    const bad = callPolicyError(dto);
    if (bad) throw new BadRequestException(bad);
    if (dto.openHour >= dto.closeHour) throw new BadRequestException('ساعة نهاية العمل لازم تكون بعد ساعة البداية');
    await this.upsertSetting(companyId, CALL_POLICY_KEY, JSON.stringify({ callsPerDay: dto.callsPerDay, windowDays: dto.windowDays, finalAction: dto.finalAction, releaseAfterDays: dto.releaseAfterDays }));
    await this.upsertSetting(companyId, CLAIM_OPEN_KEY, String(dto.openHour));
    await this.upsertSetting(companyId, CLAIM_CLOSE_KEY, String(dto.closeHour));
    if (dto.unmatchedRetentionDays !== undefined) await this.upsertSetting(companyId, CALL_RETENTION_KEY, String(dto.unmatchedRetentionDays));
    return this.callPolicy(user);
  }

  async weeklyOff(user: TenantPrincipal) {
    const row = await this.ds.getRepository(CompanySetting).findOne({ where: { company_id: tenantScope(user) as string, key: WEEKLY_OFF_KEY } });
    return { days: parseWeeklyOffDays(row?.value) };
  }

  async setWeeklyOff(user: TenantPrincipal, days: number[]) {
    const companyId = tenantScope(user) as string;
    const clean = [...new Set(days)].sort((a, b) => a - b);
    const repo = this.ds.getRepository(CompanySetting);
    const row = await repo.findOne({ where: { company_id: companyId, key: WEEKLY_OFF_KEY } });
    await repo.save(row ? Object.assign(row, { value: JSON.stringify(clean) }) : repo.create({ company_id: companyId, key: WEEKLY_OFF_KEY, value: JSON.stringify(clean) }));
    return { days: clean };
  }
}
export { DEFAULT_WEEKLY_OFF };
