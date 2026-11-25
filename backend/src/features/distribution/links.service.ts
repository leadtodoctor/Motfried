import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { addDays, cairoDay, cairoDayRange } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { UserDoctor } from '../../domain/core/user-doctor.entity';
import { permissionMinutes } from '../performance/performance.service';
import { SetLinksDto } from './dto/distribution.dto';

export const PERFORMANCE_WINDOW_DAYS = 7;
export const SUGGEST_WINDOW_DAYS = 28;
/** A permission this long is an absence in all but name (the badge window). */
export const PERMISSION_AS_ABSENCE_MINUTES = 360;
const RANKS = ['primary', 'secondary', 'tertiary'] as const;
type Rank = (typeof RANKS)[number];
const RANK_LABEL: Record<Rank, string> = { primary: 'الأساسي', secondary: 'الاحتياطي الأول', tertiary: 'الاحتياطي التاني' };

interface RepRow {
  id: string; name: string; phone: string | null; teamId: number | null; primary: number | null; secondary: number | null; tertiary: number | null;
  /** The campaign each slot is narrowed to, or null for the whole doctor. */
  campaigns: Record<Rank, number | null>;
}
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Which doctors each rep draws from (primary, then two backups) and the advisory suggestion of backups from what clinics produce. */
@Injectable()
export class LinksService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private scope(user: TenantPrincipal) {
    return { companyId: tenantScope(user) as string, all: hasPermission(user, 'scope.all_teams'), teamId: user.team_id ?? null };
  }

  private async reps(em: EntityManager, companyId: string, teamId: number | null): Promise<RepRow[]> {
    const rows = await em.query(
      `SELECT u.id, u.name, u.phone, cm.team_id AS teamId,
         MAX(CASE WHEN ud.\`rank\` = 'primary' THEN ud.doctor_id END) AS pr,
         MAX(CASE WHEN ud.\`rank\` = 'secondary' THEN ud.doctor_id END) AS se,
         MAX(CASE WHEN ud.\`rank\` = 'tertiary' THEN ud.doctor_id END) AS te,
         MAX(CASE WHEN ud.\`rank\` = 'primary' THEN ud.campaign_id END) AS prc,
         MAX(CASE WHEN ud.\`rank\` = 'secondary' THEN ud.campaign_id END) AS sec,
         MAX(CASE WHEN ud.\`rank\` = 'tertiary' THEN ud.campaign_id END) AS tec
       FROM company_memberships cm JOIN users u ON u.id = cm.user_id
       LEFT JOIN user_doctors ud ON ud.company_id = cm.company_id AND ud.user_id = cm.user_id
       WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active'${teamId === null ? '' : ' AND cm.team_id = ?'}
       GROUP BY u.id, u.name, u.phone, cm.team_id ORDER BY cm.team_id, u.name, u.id`,
      teamId === null ? [companyId] : [companyId, teamId],
    );
    return rows.map((r: any) => ({ id: r.id, name: r.name, phone: r.phone, teamId: r.teamId === null ? null : Number(r.teamId), primary: r.pr === null ? null : Number(r.pr), secondary: r.se === null ? null : Number(r.se), tertiary: r.te === null ? null : Number(r.te), campaigns: { primary: num(r.prc), secondary: num(r.sec), tertiary: num(r.tec) } }));
  }

  /** The "who works which clinic" table, with the last week's calls and bookings and who is away today. */
  async assignments(user: TenantPrincipal) {
    const s = this.scope(user);
    const reps = await this.reps(this.ds.manager, s.companyId, null);
    const today = cairoDay();
    const from = addDays(today, -(PERFORMANCE_WINDOW_DAYS - 1));
    const win = { start: cairoDayRange(from).start, end: cairoDayRange(today).end };
    const ids = reps.map((r) => r.id);
    const names = new Map<number, string>((await this.ds.query('SELECT id, name FROM doctors WHERE company_id = ?', [s.companyId])).map((d: any) => [Number(d.id), d.name]));
    const calls = new Map<string, number>();
    const bookings = new Map<string, number>();
    const todayCounts = new Map<string, number>();
    if (ids.length) {
      const q = ids.map(() => '?').join(',');
      for (const r of await this.ds.query(`SELECT user_id AS id, COUNT(*) AS c FROM call_results WHERE company_id = ? AND user_id IN (${q}) AND kind = 'lead' AND created_at >= ? AND created_at < ? GROUP BY user_id`, [s.companyId, ...ids, win.start, win.end])) calls.set(r.id, Number(r.c));
      for (const r of await this.ds.query(`SELECT booked_by_user_id AS id, COUNT(*) AS c FROM bookings WHERE company_id = ? AND booked_by_user_id IN (${q}) AND created_at >= ? AND created_at < ? GROUP BY booked_by_user_id`, [s.companyId, ...ids, win.start, win.end])) bookings.set(r.id, Number(r.c));
      const day = cairoDayRange(today);
      for (const r of await this.ds.query(`SELECT owner_user_id AS id, COUNT(*) AS c FROM leads WHERE company_id = ? AND owner_user_id IN (${q}) AND claimed_at >= ? AND claimed_at < ? GROUP BY owner_user_id`, [s.companyId, ...ids, day.start, day.end])) todayCounts.set(r.id, Number(r.c));
    }
    const away = await this.awayToday(s.companyId, today);
    const campaigns = (await this.ds.query(
      `SELECT c.id, c.doctor_id AS doctorId, c.name,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id AND l.owner_user_id IS NULL AND l.status IN ('new','no_answer')) AS waiting
         FROM campaigns c LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
        WHERE c.company_id = ? AND (c.doctor_id IS NULL OR d.active = 1) ORDER BY c.doctor_id IS NULL, c.doctor_id, c.id DESC`,
      [s.companyId],
    )).map((c: any) => ({ id: Number(c.id), doctorId: c.doctorId == null ? null : Number(c.doctorId), name: c.name, waiting: Number(c.waiting) }));
    const campaignName = new Map<number, string>(campaigns.map((c: any) => [c.id, c.name]));
    return {
      campaigns,
      day: today, windowDays: PERFORMANCE_WINDOW_DAYS, windowFrom: from,
      reps: reps.map((r) => ({
        id: r.id, name: r.name, phone: r.phone, teamId: r.teamId,
        primaryDoctorId: r.primary, secondaryDoctorId: r.secondary, tertiaryDoctorId: r.tertiary,
        primaryDoctorName: r.primary ? names.get(r.primary) ?? null : null, secondaryDoctorName: r.secondary ? names.get(r.secondary) ?? null : null, tertiaryDoctorName: r.tertiary ? names.get(r.tertiary) ?? null : null,
        primaryCampaignId: r.campaigns.primary, secondaryCampaignId: r.campaigns.secondary, tertiaryCampaignId: r.campaigns.tertiary,
        primaryCampaignName: r.campaigns.primary ? campaignName.get(r.campaigns.primary) ?? null : null,
        secondaryCampaignName: r.campaigns.secondary ? campaignName.get(r.campaigns.secondary) ?? null : null,
        tertiaryCampaignName: r.campaigns.tertiary ? campaignName.get(r.campaigns.tertiary) ?? null : null,
        recentCalls: calls.get(r.id) ?? 0, recentBookings: bookings.get(r.id) ?? 0, leadsToday: todayCounts.get(r.id) ?? 0, away: away.has(r.id),
      })),
    };
  }

  /** Reps who should receive nothing today: recorded absence or leave, or a permission long enough to be one. */
  async awayToday(companyId: string, day: string) {
    const rows = await this.ds.query('SELECT user_id AS id, kind, from_time AS f, to_time AS t FROM attendance_records WHERE company_id = ? AND on_date = ?', [companyId, day]);
    return new Set<string>(rows.filter((r: any) => r.kind === 'absent' || r.kind === 'leave' || (r.kind === 'permission' && permissionMinutes(r.f, r.t) >= PERMISSION_AS_ABSENCE_MINUTES)).map((r: any) => r.id));
  }

  /** Sets a rep's three doctors in one go. A doctor must be active, in the rep's team, and in one slot only. Says out loud when a doctor is left with nobody. */
  async setLinks(user: TenantPrincipal, repId: string, dto: SetLinksDto) {
    const s = this.scope(user);
    const [rep] = await this.reps(this.ds.manager, s.companyId, null).then((all) => all.filter((r) => r.id === repId));
    if (!rep) throw new NotFoundException('الموظف ده مش موجود');
    const chosen: Record<Rank, number | null> = { primary: dto.primaryDoctorId ?? null, secondary: dto.secondaryDoctorId ?? null, tertiary: dto.tertiaryDoctorId ?? null };
    // a slot may also name a several-doctor campaign alone (no doctor)
    const camp: Record<Rank, number | null> = {
      primary: dto.primaryCampaignId ?? null,
      secondary: dto.secondaryCampaignId ?? null,
      tertiary: dto.tertiaryCampaignId ?? null,
    };
    const ids = RANKS.map((r) => chosen[r]).filter((x): x is number => x !== null);
    // the same doctor twice only with two different campaigns; a whole-doctor slot already covers every campaign of it
    for (const a of RANKS) for (const b of RANKS) {
      if (RANKS.indexOf(a) >= RANKS.indexOf(b) || chosen[a] === null || chosen[a] !== chosen[b]) continue;
      if (camp[a] === null || camp[b] === null || camp[a] === camp[b]) throw new BadRequestException('نفس الدكتور مينفعش يتحط مرتين غير بحملتين مختلفتين');
    }
    for (const rank of RANKS) {
      const id = chosen[rank];
      if (id === null) {
        if (camp[rank] === null) continue;
        const [c] = await this.ds.query('SELECT id FROM campaigns WHERE company_id = ? AND id = ? AND doctor_id IS NULL', [s.companyId, camp[rank]]);
        if (!c) throw new BadRequestException(`الحملة ${RANK_LABEL[rank]} مش موجودة`);
        if (RANKS.some((o) => o !== rank && chosen[o] === null && camp[o] === camp[rank])) throw new BadRequestException('نفس الحملة مينفعش تتحط مرتين');
        continue;
      }
      const [doc] = await this.ds.query('SELECT id, active FROM doctors WHERE company_id = ? AND id = ?', [s.companyId, id]);
      if (!doc) throw new NotFoundException(`الدكتور ${RANK_LABEL[rank]} مش موجود`);
      if (!doc.active) throw new BadRequestException(`الدكتور ${RANK_LABEL[rank]} متوقف - فعّله الأول من صفحة الدكاترة`);
      if (camp[rank] !== null) {
        const [c] = await this.ds.query('SELECT id FROM campaigns WHERE company_id = ? AND id = ? AND doctor_id = ?', [s.companyId, camp[rank], id]);
        if (!c) throw new BadRequestException(`الحملة اللي اخترتها مع الدكتور ${RANK_LABEL[rank]} مش من حملاته`);
      }
    }
    const before = [rep.primary, rep.secondary, rep.tertiary].filter((x): x is number => x !== null);
    await this.ds.transaction(async (em) => {
      await em.getRepository(UserDoctor).delete({ company_id: s.companyId, user_id: repId });
      for (const rank of RANKS) if (chosen[rank] !== null || camp[rank] !== null) await em.getRepository(UserDoctor).insert({ company_id: s.companyId, user_id: repId, doctor_id: chosen[rank]!, campaign_id: camp[rank], rank } as any);
    });
    const warnings: { doctorId: number; doctorName: string; unowned: number; message: string }[] = [];
    for (const doctorId of new Set(before.filter((id) => !ids.includes(id)))) {
      const [{ c }] = await this.ds.query('SELECT COUNT(*) AS c FROM user_doctors WHERE company_id = ? AND doctor_id = ?', [s.companyId, doctorId]);
      if (Number(c) > 0) continue;
      const [pool] = await this.ds.query(
        `SELECT d.name, COUNT(l.id) AS unowned FROM doctors d LEFT JOIN campaigns c ON c.company_id = d.company_id AND c.doctor_id = d.id
         LEFT JOIN leads l ON l.company_id = c.company_id AND l.campaign_id = c.id AND l.owner_user_id IS NULL AND l.status IN ('new','no_answer')
         WHERE d.company_id = ? AND d.id = ? GROUP BY d.id, d.name`,
        [s.companyId, doctorId],
      );
      if (pool && Number(pool.unowned) > 0) warnings.push({ doctorId, doctorName: pool.name, unowned: Number(pool.unowned), message: `${pool.name} بقى من غير أي موظف مربوط بيه وعنده ${pool.unowned} ليد في المخزن محدش هيقدر يسحبها` });
    }
    return { ok: true, primaryDoctorId: chosen.primary, secondaryDoctorId: chosen.secondary, tertiaryDoctorId: chosen.tertiary, primaryCampaignId: camp.primary, secondaryCampaignId: camp.secondary, tertiaryCampaignId: camp.tertiary, warnings, warning: warnings.length ? warnings.map((w) => w.message).join(' - ') : null };
  }

  // ───────────────────────────── the suggestion ─────────────────────────────

  private async volumes(companyId: string, from: string, to: string) {
    const rows = await this.ds.query(
      `SELECT d.id AS doctorId, COUNT(*) AS c FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)
       WHERE l.company_id = ? AND l.created_at >= ? AND l.created_at < ? GROUP BY d.id`,
      [companyId, cairoDayRange(from).start, cairoDayRange(to).end],
    );
    return new Map<number, number>(rows.map((r: any) => [Number(r.doctorId), Number(r.c)]));
  }

  /**
   * Proposes backups from what clinics actually produce over four weeks. Primary links stay exactly as they are; only the two
   * backup slots are proposed: the poorest-reach rep picks first, each takes the biggest clinic that still has room for one more
   * rep (volume / a rep's fair share), and a clinic that produces nothing is never attached for its own sake.
   */
  async suggest(user: TenantPrincipal) {
    const { companyId } = this.scope(user);
    const reps = await this.reps(this.ds.manager, companyId, null);
    const doctors: { id: number; name: string }[] = (await this.ds.query('SELECT id, name FROM doctors WHERE company_id = ? AND active = 1 ORDER BY id', [companyId])).map((d: any) => ({ id: Number(d.id), name: d.name }));
    if (!reps.length || !doctors.length) return { changes: [], doctors: [] };

    const today = cairoDay();
    const volumes = await this.volumes(companyId, addDays(today, -(SUGGEST_WINDOW_DAYS - 1)), today);
    const volumeOf = (id: number) => volumes.get(id) ?? 0;
    const proposed = new Map(reps.map((r) => [r.id, { secondary: null as number | null, tertiary: null as number | null }]));
    const slotsUsed = new Map(doctors.map((d) => [d.id, reps.filter((r) => r.primary === d.id).length]));
    const totalVolume = doctors.reduce((sum, d) => sum + volumeOf(d.id), 0);
    const fairShare = totalVolume / reps.length || 1;
    const capacityOf = (id: number) => Math.max(1, Math.min(reps.length, Math.ceil(volumeOf(id) / fairShare)));
    const reach = (rep: RepRow) => {
      const p = proposed.get(rep.id)!;
      return [rep.primary, p.secondary, p.tertiary].filter((x): x is number => !!x).reduce((sum, id) => sum + volumeOf(id) / Math.max(1, slotsUsed.get(id) ?? 1), 0);
    };
    for (const slot of ['secondary', 'tertiary'] as const) {
      for (const rep of [...reps].sort((a, b) => reach(a) - reach(b))) {
        const p = proposed.get(rep.id)!;
        const taken = new Set([rep.primary, p.secondary, p.tertiary].filter((x): x is number => !!x));
        const candidate = doctors.filter((d) => !taken.has(d.id) && (slotsUsed.get(d.id) ?? 0) < capacityOf(d.id)).sort((a, b) => volumeOf(b.id) - volumeOf(a.id))[0];
        if (!candidate || volumeOf(candidate.id) === 0) continue;
        p[slot] = candidate.id;
        slotsUsed.set(candidate.id, (slotsUsed.get(candidate.id) ?? 0) + 1);
      }
    }
    const nameOf = new Map(doctors.map((d) => [d.id, d.name]));
    const changes = reps.map((rep) => {
      const p = proposed.get(rep.id)!;
      return {
        repId: rep.id, repName: rep.name, primaryDoctorName: rep.primary ? nameOf.get(rep.primary) ?? null : null,
        currentSecondary: rep.secondary, currentTertiary: rep.tertiary, secondaryDoctorId: p.secondary, tertiaryDoctorId: p.tertiary,
        secondaryDoctorName: p.secondary ? nameOf.get(p.secondary) ?? null : null, tertiaryDoctorName: p.tertiary ? nameOf.get(p.tertiary) ?? null : null,
        reachEstimate: Math.round(reach(rep)), changed: p.secondary !== rep.secondary || p.tertiary !== rep.tertiary,
      };
    }).sort((a, b) => a.reachEstimate - b.reachEstimate);
    return { changes, doctors: doctors.map((d) => ({ id: d.id, name: d.name, volume: volumeOf(d.id), reps: slotsUsed.get(d.id) ?? 0 })) };
  }

  /** Applies a suggestion, recomputed here (never trusting a plan posted back). Primary links are never touched. */
  async apply(user: TenantPrincipal) {
    const { companyId } = this.scope(user);
    const { changes } = await this.suggest(user);
    const applied = changes.filter((c) => c.changed);
    await this.ds.transaction(async (em) => {
      for (const c of applied) {
        await em.getRepository(UserDoctor).delete({ company_id: companyId, user_id: c.repId, rank: 'secondary' } as any);
        await em.getRepository(UserDoctor).delete({ company_id: companyId, user_id: c.repId, rank: 'tertiary' } as any);
        if (c.secondaryDoctorId) await em.getRepository(UserDoctor).insert({ company_id: companyId, user_id: c.repId, doctor_id: c.secondaryDoctorId, rank: 'secondary' } as any);
        if (c.tertiaryDoctorId) await em.getRepository(UserDoctor).insert({ company_id: companyId, user_id: c.repId, doctor_id: c.tertiaryDoctorId, rank: 'tertiary' } as any);
      }
    });
    return { ok: true, changedCount: applied.length };
  }
}
