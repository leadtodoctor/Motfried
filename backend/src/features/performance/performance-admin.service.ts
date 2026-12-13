import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDay, cairoDayOfStamp, sqlStamp } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { AttendanceRecord, BadgeOverride } from '../../domain/performance/performance.entities';
import { NO_WORK_REQUIRED } from '../../modules/mobile/claim/claim.constants';
import { isWeeklyOff } from '../../modules/mobile/lifecycle/lifecycle';
import { AttendanceDto, BadgeOverrideDto, MONTH_RE, TargetDto, TIME_RE } from './dto/performance.dto';
import { ISO_DATE_RE, parseTargetValue, PerformanceService, TARGET_MAX_CALLS, TARGET_MAX_MINUTES } from './performance.service';
import { liveUser } from '../../common/users/live-user';

interface Rep { id: string; name: string; teamId: number | null }

/** The dashboard side of Phase 3: targets, badges and attendance, for the reps in the caller's scope. */
@Injectable()
export class PerformanceAdminService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly perf: PerformanceService,
  ) {}

  private scope(user: TenantPrincipal) {
    return { companyId: tenantScope(user) as string, all: hasPermission(user, 'scope.all_teams'), teamId: user.team_id ?? null };
  }

  /** Active sales reps the caller may see: everyone with scope.all_teams, otherwise their own team. */
  async repsInScope(user: TenantPrincipal): Promise<Rep[]> {
    const s = this.scope(user);
    if (!s.all && s.teamId === null) return [];
    const rows = await this.ds.query(
      `SELECT u.id, u.name, cm.team_id AS teamId FROM company_memberships cm JOIN users u ON u.id = cm.user_id
       WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')}${s.all ? '' : ' AND cm.team_id = ?'} ORDER BY cm.team_id, u.name`,
      s.all ? [s.companyId] : [s.companyId, s.teamId],
    );
    return rows.map((r: any) => ({ id: r.id, name: r.name, teamId: r.teamId === null ? null : Number(r.teamId) }));
  }

  private async repOrFail(user: TenantPrincipal, userId: string, opts: { activeOnly?: boolean } = { activeOnly: true }) {
    const s = this.scope(user);
    const [row] = await this.ds.query(
      `SELECT u.id, u.name, cm.team_id AS teamId, cm.status FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.user_id = ? AND cm.role = 'sales'`,
      [s.companyId, userId],
    );
    if (!row || (opts.activeOnly && row.status !== 'active')) throw new NotFoundException('الموظف غير موجود');
    if (!s.all && (s.teamId === null || Number(row.teamId) !== s.teamId)) throw new ForbiddenException('الموظف ليس في فريقك');
    return { id: row.id as string, name: row.name as string, teamId: row.teamId === null ? null : Number(row.teamId) };
  }

  private day(v: unknown) {
    return ISO_DATE_RE.test(String(v ?? '')) ? String(v) : cairoDay();
  }

  // ───────────────────────────── targets ─────────────────────────────

  async targets(user: TenantPrincipal) {
    const { companyId } = this.scope(user);
    const today = cairoDay();
    const reps = [];
    for (const rep of await this.repsInScope(user)) {
      const t = await this.perf.targetOf(companyId, rep.id);
      const p = await this.perf.dailyProgress(companyId, rep.id, today);
      reps.push({ ...rep, callsTarget: t?.callsTarget ?? null, minutesTarget: t?.minutesTarget ?? null, todayCalls: p.calls, todayMinutes: p.minutes });
    }
    return { date: today, reps };
  }

  private parseTargets(dto: TargetDto) {
    const calls = parseTargetValue(dto.callsTarget, TARGET_MAX_CALLS);
    const minutes = parseTargetValue(dto.minutesTarget, TARGET_MAX_MINUTES);
    if (calls === undefined || minutes === undefined) {
      throw new BadRequestException(`يجب أن يكون الهدف رقمًا صحيحًا: المكالمات حتى ${TARGET_MAX_CALLS} والدقائق حتى ${TARGET_MAX_MINUTES}`);
    }
    return { calls, minutes };
  }

  async setTarget(user: TenantPrincipal, userId: string, dto: TargetDto) {
    const rep = await this.repOrFail(user, userId);
    const { calls, minutes } = this.parseTargets(dto);
    await this.perf.setTarget(this.scope(user).companyId, rep.id, calls, minutes, user.id);
    return { ok: true, userId: rep.id, callsTarget: calls, minutesTarget: minutes };
  }

  async setTargetForAll(user: TenantPrincipal, dto: TargetDto) {
    const { calls, minutes } = this.parseTargets(dto);
    const reps = await this.repsInScope(user);
    for (const rep of reps) await this.perf.setTarget(this.scope(user).companyId, rep.id, calls, minutes, user.id);
    return { ok: true, updated: reps.length, callsTarget: calls, minutesTarget: minutes };
  }

  // ───────────────────────────── badges ─────────────────────────────

  async badges(user: TenantPrincipal, dateRaw?: string) {
    const { companyId } = this.scope(user);
    const date = this.day(dateRaw);
    const reps = [];
    for (const rep of await this.repsInScope(user)) reps.push({ ...rep, badge: await this.perf.badge(companyId, rep.id, date) });
    return { date, reps };
  }

  async overrideBadge(user: TenantPrincipal, userId: string, dto: BadgeOverrideDto) {
    const rep = await this.repOrFail(user, userId, { activeOnly: false });
    const { companyId } = this.scope(user);
    const date = this.day(dto.date);
    const reason = (dto.reason ?? '').trim();
    if (!reason) throw new BadRequestException('لازم تكتب السبب');
    const repo = this.ds.getRepository(BadgeOverride);
    const row = await repo.findOne({ where: { company_id: companyId, user_id: rep.id, on_date: date } });
    await repo.save(Object.assign(row ?? repo.create({ company_id: companyId, user_id: rep.id, on_date: date }), { reason, status: (dto.status ?? 'exempt') as any, recorded_by: user.id, created_at: new Date() }));
    return { ok: true, badge: await this.perf.badge(companyId, rep.id, date) };
  }

  async clearOverride(user: TenantPrincipal, userId: string, dateRaw?: string) {
    const rep = await this.repOrFail(user, userId, { activeOnly: false });
    const { companyId } = this.scope(user);
    const date = this.day(dateRaw);
    await this.ds.getRepository(BadgeOverride).delete({ company_id: companyId, user_id: rep.id, on_date: date });
    return { ok: true, badge: await this.perf.badge(companyId, rep.id, date) };
  }

  // ───────────────────────────── attendance ─────────────────────────────

  /** Who was in on a day, from what they did (not a clock-in button), with recorded leave laid over it. */
  async attendance(user: TenantPrincipal, dateRaw?: string) {
    const { companyId } = this.scope(user);
    const date = this.day(dateRaw);
    const reps = await this.repsInScope(user);
    const presence = await this.perf.presenceOn(companyId, date);
    const records = new Map((await this.ds.getRepository(AttendanceRecord).find({ where: { company_id: companyId, on_date: date } })).map((r) => [r.user_id, r]));
    const stats = new Map<string, any>((await this.ds.query(
      `SELECT user_id AS uid, active_work_seconds AS work, line_seconds AS line, talk_seconds AS talk, ring_all_seconds AS ring,
         outgoing_line_seconds AS outLine, incoming_line_seconds AS inLine
       FROM daily_stats WHERE company_id = ? AND stat_date = ?`, [companyId, date])).map((r: any) => [r.uid, r]));
    const presses = await this.perf.noWorkPresses(companyId, date);
    const off = await this.perf.weeklyOffDays(companyId);
    return {
      date,
      weeklyOff: isWeeklyOff(date, off),
      noWorkRequired: NO_WORK_REQUIRED,
      reps: reps.map((rep) => {
        const act = presence.get(rep.id);
        const rec = records.get(rep.id);
        const st = stats.get(rep.id);
        return {
          id: rep.id, name: rep.name, teamId: rep.teamId,
          events: act?.events ?? 0, firstAt: act ? sqlStamp(act.first) : null, lastAt: act ? sqlStamp(act.last) : null, present: !!act && act.events > 0,
          activeWorkSeconds: st ? Number(st.work) : null,
          // seconds on the phone (from the app's call log): ring + talk, talk alone, ring alone, and calls placed / received
          lineSeconds: st ? Number(st.line) : null, talkSeconds: st ? Number(st.talk) : null, ringSeconds: st ? Number(st.ring) : null,
          outgoingLineSeconds: st ? Number(st.outLine) : null, incomingLineSeconds: st ? Number(st.inLine) : null,
          noWorkPresses: presses.get(rep.id) ?? [],
          record: rec ? { kind: rec.kind, fromTime: rec.from_time, toTime: rec.to_time, approved: !!rec.approved, note: rec.note } : null,
        };
      }),
    };
  }

  /** One record per rep per day, so recording again replaces. */
  async record(user: TenantPrincipal, dto: AttendanceDto) {
    const { companyId } = this.scope(user);
    const rep = await this.repOrFail(user, dto.userId);
    const date = this.day(dto.date);
    let from: string | null = null;
    let to: string | null = null;
    if (dto.kind === 'permission') {
      from = TIME_RE.test(String(dto.fromTime ?? '')) ? dto.fromTime! : null;
      to = TIME_RE.test(String(dto.toTime ?? '')) ? dto.toTime! : null;
      if (!from || !to) throw new BadRequestException('لازم تحدد الوقت من وإلى بصيغة HH:MM');
      if (from >= to) throw new BadRequestException('وقت النهاية لازم يكون بعد البداية');
    }
    const repo = this.ds.getRepository(AttendanceRecord);
    const row = await repo.findOne({ where: { company_id: companyId, user_id: rep.id, on_date: date } });
    await repo.save(Object.assign(row ?? repo.create({ company_id: companyId, user_id: rep.id, on_date: date }), {
      kind: dto.kind as any, from_time: from, to_time: to, approved: dto.approved !== false, note: dto.note?.trim() || null, recorded_by: user.id,
    }));
    return { ok: true, userId: rep.id, date, kind: dto.kind };
  }

  async removeRecord(user: TenantPrincipal, userId: string, dateRaw?: string) {
    const { companyId } = this.scope(user);
    if (!userId || !ISO_DATE_RE.test(String(dateRaw ?? ''))) throw new BadRequestException('userId و date مطلوبين');
    const rep = await this.repOrFail(user, userId, { activeOnly: false });
    const res = await this.ds.getRepository(AttendanceRecord).delete({ company_id: companyId, user_id: rep.id, on_date: dateRaw });
    return { ok: true, deleted: res.affected ?? 0 };
  }

  /** A month per rep: days worked, recorded absences, leave, permissions, weekly offs, "no work" days and the badge tally. */
  async summary(user: TenantPrincipal, monthRaw?: string) {
    const { companyId } = this.scope(user);
    const month = MONTH_RE.test(String(monthRaw ?? '')) ? String(monthRaw) : cairoDay().slice(0, 7);
    const reps = await this.repsInScope(user);
    const { start, end } = this.perf.monthRange(month);
    const worked = new Map<string, Set<string>>();
    const mark = (uid: string, day: string | null) => { if (day) worked.set(uid, (worked.get(uid) ?? new Set()).add(day)); };
    for (const a of await this.perf.activity(companyId, start, end)) mark(a.uid, cairoDayOfStamp(a.at));
    for (const s of await this.ds.query(
      "SELECT user_id AS uid, stat_date AS d FROM daily_stats WHERE company_id = ? AND stat_date LIKE ? AND answered_count + no_answer_count + outgoing_count + active_work_seconds > 0",
      [companyId, `${month}-%`],
    )) mark(s.uid, s.d);
    const days = this.perf.monthDays(month);
    const off = await this.perf.weeklyOffDays(companyId);
    const weeklyOffCount = days.filter((d) => isWeeklyOff(d, off)).length;
    const recorded = await this.ds.query("SELECT user_id AS uid, kind, COUNT(*) AS n FROM attendance_records WHERE company_id = ? AND on_date LIKE ? GROUP BY user_id, kind", [companyId, `${month}-%`]);
    const out = [];
    for (const rep of reps) {
      const rec: Record<string, number> = {};
      for (const r of recorded) if (r.uid === rep.id) rec[r.kind] = Number(r.n);
      let goodBadges = 0;
      let badBadges = 0;
      for (const d of days) {
        const status = (await this.perf.badge(companyId, rep.id, d)).status;
        if (status === 'good') goodBadges++;
        else if (status === 'bad') badBadges++;
      }
      out.push({
        id: rep.id, name: rep.name, teamId: rep.teamId, workedDays: worked.get(rep.id)?.size ?? 0, absent: rec.absent ?? 0, leave: rec.leave ?? 0, permission: rec.permission ?? 0,
        weeklyOff: weeklyOffCount, noWorkDays: await this.perf.noWorkDays(companyId, rep.id, month), goodBadges, badBadges,
      });
    }
    return { month, reps: out };
  }
}
