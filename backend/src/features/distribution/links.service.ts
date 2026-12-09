import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { addDays, cairoDay, cairoDayRange } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { UserDoctor } from '../../domain/core/user-doctor.entity';
import { permissionMinutes } from '../performance/performance.service';
import { SetLinksDto } from './dto/distribution.dto';
import { PULLABLE_POOL_SQL } from '../../modules/mobile/claim/claim.constants';
import { liveUser, liveUserId } from '../../common/users/live-user';

export const PERFORMANCE_WINDOW_DAYS = 7;
export const SUGGEST_WINDOW_DAYS = 28;
/** A permission this long is an absence in all but name (the badge window). */
export const PERMISSION_AS_ABSENCE_MINUTES = 360;
const RANKS = ['primary', 'secondary', 'tertiary'] as const;
type Rank = (typeof RANKS)[number];
const RANK_LABEL: Record<Rank, string> = { primary: 'الأساسية', secondary: 'الاحتياطية الأولى', tertiary: 'الاحتياطية الثانية' };

export interface RepRow {
  id: string; name: string; phone: string | null; teamId: number | null; primary: number | null; secondary: number | null; tertiary: number | null;
  /** The campaign of each slot. Null with a doctor is an older link to the doctor's every campaign, kept until it is changed. */
  campaigns: Record<Rank, number | null>;
}
/** A campaign a rep can be linked to: its doctor (none for a several-doctor campaign) must be active. */
export interface CampaignRow { id: number; name: string; doctorId: number | null; doctorName: string | null; waiting: number }
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Which campaigns each rep draws from: one primary and two backups, chosen by campaign (التوزيع والربط). A rep draws the
 * waiting leads of the primary campaign first, then the backups. The doctor of a campaign is stored alongside it, so the
 * reports that group by doctor keep working; it is never chosen on its own any more.
 */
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
       WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')}${teamId === null ? '' : ' AND cm.team_id = ?'}
       GROUP BY u.id, u.name, u.phone, cm.team_id ORDER BY cm.team_id, u.name, u.id`,
      teamId === null ? [companyId] : [companyId, teamId],
    );
    return rows.map((r: any) => ({ id: r.id, name: r.name, phone: r.phone, teamId: r.teamId === null ? null : Number(r.teamId), primary: num(r.pr), secondary: num(r.se), tertiary: num(r.te), campaigns: { primary: num(r.prc), secondary: num(r.sec), tertiary: num(r.tec) } }));
  }

  /** The campaigns a rep can be linked to, with what waits in each: several-doctor campaigns, and those of active doctors. */
  private async campaigns(companyId: string): Promise<CampaignRow[]> {
    return (await this.ds.query(
      `SELECT c.id, c.name, c.doctor_id AS doctorId, d.name AS doctorName,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id AND ${PULLABLE_POOL_SQL}) AS waiting
         FROM campaigns c LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
        WHERE c.company_id = ? AND (c.doctor_id IS NULL OR d.active = 1) ORDER BY c.id DESC`,
      [companyId],
    )).map((c: any) => ({ id: Number(c.id), name: c.name, doctorId: num(c.doctorId), doctorName: c.doctorName ?? null, waiting: Number(c.waiting) }));
  }

  /** The "who works which campaign" table, with the last week's calls and bookings and who is away today. */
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
    const campaigns = await this.campaigns(s.companyId);
    // a link may point at a campaign whose doctor was switched off since: its name still shows
    const campaignName = new Map<number, string>((await this.ds.query('SELECT id, name FROM campaigns WHERE company_id = ?', [s.companyId])).map((c: any) => [Number(c.id), c.name]));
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

  /**
   * Sets a rep's three campaigns in one go. Each slot names a campaign (its doctor, when it has one, must be active), a
   * campaign takes one slot only, and an older whole-doctor link may stay as it is but cannot be newly chosen. Says out
   * loud when a campaign with waiting leads is left with nobody to draw them.
   */
  async setLinks(user: TenantPrincipal, repId: string, dto: SetLinksDto) {
    const s = this.scope(user);
    const [rep] = await this.reps(this.ds.manager, s.companyId, null).then((all) => all.filter((r) => r.id === repId));
    if (!rep) throw new NotFoundException('الموظف غير موجود');
    const camp: Record<Rank, number | null> = { primary: dto.primaryCampaignId ?? null, secondary: dto.secondaryCampaignId ?? null, tertiary: dto.tertiaryCampaignId ?? null };
    const docOf: Record<Rank, number | null> = { primary: dto.primaryDoctorId ?? null, secondary: dto.secondaryDoctorId ?? null, tertiary: dto.tertiaryDoctorId ?? null };
    const current: Record<Rank, number | null> = { primary: rep.primary, secondary: rep.secondary, tertiary: rep.tertiary };
    const doctor: Record<Rank, number | null> = { primary: null, secondary: null, tertiary: null };

    for (const rank of RANKS) {
      const id = camp[rank];
      if (id === null) {
        if (docOf[rank] === null) continue;
        // a whole-doctor slot is only kept as it was (older links), never chosen anew
        if (docOf[rank] === current[rank] && rep.campaigns[rank] === null) {
          doctor[rank] = docOf[rank];
          continue;
        }
        throw new BadRequestException(`اختر حملة للخانة ${RANK_LABEL[rank]}؛ الربط أصبح بالحملات فقط`);
      }
      const [c] = await this.ds.query(
        'SELECT c.id, c.doctor_id AS doctorId, d.active FROM campaigns c LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id WHERE c.company_id = ? AND c.id = ?',
        [s.companyId, id],
      );
      if (!c) throw new NotFoundException(`الحملة ${RANK_LABEL[rank]} غير موجودة`);
      if (c.doctorId != null && !Number(c.active)) throw new BadRequestException(`الحملة ${RANK_LABEL[rank]} تابعة لطبيب متوقف؛ فعّله أولًا من صفحة الأطباء`);
      doctor[rank] = num(c.doctorId);
    }
    for (const a of RANKS) for (const b of RANKS) {
      if (RANKS.indexOf(a) >= RANKS.indexOf(b)) continue;
      if (camp[a] !== null && camp[a] === camp[b]) throw new BadRequestException('لا يمكن إضافة الحملة نفسها في خانتين');
      // an older whole-doctor slot already covers every campaign of that doctor
      const whole = (x: Rank, y: Rank) => camp[x] === null && doctor[x] !== null && doctor[x] === doctor[y];
      if (whole(a, b) || whole(b, a)) throw new BadRequestException('هذه الحملة مشمولة بالفعل بخانة «كل حملات الطبيب»؛ غيّر تلك الخانة إلى حملة أولًا');
    }

    const before = await this.reachOf(s.companyId, rep);
    await this.ds.transaction(async (em) => {
      await em.getRepository(UserDoctor).delete({ company_id: s.companyId, user_id: repId });
      for (const rank of RANKS) {
        if (camp[rank] !== null || doctor[rank] !== null) {
          await em.getRepository(UserDoctor).insert({ company_id: s.companyId, user_id: repId, doctor_id: doctor[rank]!, campaign_id: camp[rank], rank } as any);
        }
      }
    });

    // campaigns this rep no longer reaches that now nobody reaches, while leads wait in them
    const after = await this.reachOf(s.companyId, { ...rep, primary: doctor.primary, secondary: doctor.secondary, tertiary: doctor.tertiary, campaigns: camp });
    const warnings: { campaignId: number; campaignName: string; unowned: number; message: string }[] = [];
    for (const campaignId of [...before].filter((id) => !after.has(id))) {
      const [row] = await this.ds.query(
        `SELECT c.name,
                (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id AND ${PULLABLE_POOL_SQL}) AS unowned,
                (SELECT COUNT(*) FROM user_doctors ud JOIN company_memberships cm ON cm.company_id = ud.company_id AND cm.user_id = ud.user_id AND cm.status = 'active'
                  WHERE ud.company_id = c.company_id AND ${liveUserId('ud.user_id')} AND (ud.campaign_id = c.id OR (ud.campaign_id IS NULL AND ud.doctor_id = c.doctor_id))) AS linked
           FROM campaigns c WHERE c.company_id = ? AND c.id = ?`,
        [s.companyId, campaignId],
      );
      if (row && Number(row.linked) === 0 && Number(row.unowned) > 0) {
        warnings.push({ campaignId, campaignName: row.name, unowned: Number(row.unowned), message: `أصبحت حملة ${row.name} دون موظف مرتبط، ولديها ${row.unowned} ليد في المخزون لن يسحبها أحد` });
      }
    }
    return {
      ok: true,
      primaryCampaignId: camp.primary, secondaryCampaignId: camp.secondary, tertiaryCampaignId: camp.tertiary,
      primaryDoctorId: doctor.primary, secondaryDoctorId: doctor.secondary, tertiaryDoctorId: doctor.tertiary,
      warnings, warning: warnings.length ? warnings.map((w) => w.message).join(' - ') : null,
    };
  }

  /** Every campaign a rep's links reach (a whole-doctor link reaches all of that doctor's campaigns). */
  private async reachOf(companyId: string, rep: Pick<RepRow, 'primary' | 'secondary' | 'tertiary' | 'campaigns'>) {
    const out = new Set<number>();
    for (const rank of RANKS) {
      const c = rep.campaigns[rank];
      if (c !== null) out.add(c);
      else if (rep[rank] !== null) {
        for (const r of await this.ds.query('SELECT id FROM campaigns WHERE company_id = ? AND doctor_id = ?', [companyId, rep[rank]])) out.add(Number(r.id));
      }
    }
    return out;
  }

  // ───────────────────────────── the suggestion ─────────────────────────────

  /** Leads each campaign received over the window. */
  private async volumes(companyId: string, from: string, to: string) {
    const rows = await this.ds.query(
      'SELECT l.campaign_id AS id, COUNT(*) AS c FROM leads l WHERE l.company_id = ? AND l.created_at >= ? AND l.created_at < ? GROUP BY l.campaign_id',
      [companyId, cairoDayRange(from).start, cairoDayRange(to).end],
    );
    return new Map<number, number>(rows.map((r: any) => [Number(r.id), Number(r.c)]));
  }

  /**
   * Proposes backups from what campaigns actually produce over four weeks. Primary links stay exactly as they are; only the two
   * backup slots are proposed: the poorest-reach rep picks first, each takes the biggest campaign that still has room for one
   * more rep (volume / a rep's fair share), and a campaign that produces nothing is never attached for its own sake.
   */
  async suggest(user: TenantPrincipal) {
    const { companyId } = this.scope(user);
    const reps = await this.reps(this.ds.manager, companyId, null);
    const campaigns = await this.campaigns(companyId);
    if (!reps.length || !campaigns.length) return { changes: [], campaigns: [] };

    const today = cairoDay();
    const volumes = await this.volumes(companyId, addDays(today, -(SUGGEST_WINDOW_DAYS - 1)), today);
    const volumeOf = (id: number) => volumes.get(id) ?? 0;
    // a rep's primary reaches one campaign, or (an older link) every campaign of its doctor
    const primaryReach = new Map<string, number[]>();
    for (const r of reps) {
      primaryReach.set(r.id, r.campaigns.primary !== null ? [r.campaigns.primary] : r.primary !== null ? campaigns.filter((c) => c.doctorId === r.primary).map((c) => c.id) : []);
    }
    const proposed = new Map(reps.map((r) => [r.id, { secondary: null as number | null, tertiary: null as number | null }]));
    const slotsUsed = new Map(campaigns.map((c) => [c.id, reps.filter((r) => primaryReach.get(r.id)!.includes(c.id)).length]));
    const totalVolume = campaigns.reduce((sum, c) => sum + volumeOf(c.id), 0);
    const fairShare = totalVolume / reps.length || 1;
    const capacityOf = (id: number) => Math.max(1, Math.min(reps.length, Math.ceil(volumeOf(id) / fairShare)));
    const reach = (rep: RepRow) => {
      const p = proposed.get(rep.id)!;
      return [...primaryReach.get(rep.id)!, p.secondary, p.tertiary].filter((x): x is number => !!x).reduce((sum, id) => sum + volumeOf(id) / Math.max(1, slotsUsed.get(id) ?? 1), 0);
    };
    for (const slot of ['secondary', 'tertiary'] as const) {
      for (const rep of [...reps].sort((a, b) => reach(a) - reach(b))) {
        const p = proposed.get(rep.id)!;
        const taken = new Set([...primaryReach.get(rep.id)!, p.secondary, p.tertiary].filter((x): x is number => !!x));
        const candidate = campaigns.filter((c) => !taken.has(c.id) && (slotsUsed.get(c.id) ?? 0) < capacityOf(c.id)).sort((a, b) => volumeOf(b.id) - volumeOf(a.id))[0];
        if (!candidate || volumeOf(candidate.id) === 0) continue;
        p[slot] = candidate.id;
        slotsUsed.set(candidate.id, (slotsUsed.get(candidate.id) ?? 0) + 1);
      }
    }
    const byId = new Map(campaigns.map((c) => [c.id, c]));
    const changes = reps.map((rep) => {
      const p = proposed.get(rep.id)!;
      const now = { secondary: rep.campaigns.secondary, tertiary: rep.campaigns.tertiary };
      return {
        repId: rep.id, repName: rep.name, primaryCampaignName: rep.campaigns.primary ? byId.get(rep.campaigns.primary)?.name ?? null : null,
        currentSecondary: now.secondary, currentTertiary: now.tertiary, secondaryCampaignId: p.secondary, tertiaryCampaignId: p.tertiary,
        secondaryCampaignName: p.secondary ? byId.get(p.secondary)?.name ?? null : null, tertiaryCampaignName: p.tertiary ? byId.get(p.tertiary)?.name ?? null : null,
        reachEstimate: Math.round(reach(rep)),
        // an older whole-doctor backup is always replaced by a campaign
        changed: p.secondary !== now.secondary || p.tertiary !== now.tertiary || (now.secondary === null && rep.secondary !== null) || (now.tertiary === null && rep.tertiary !== null),
      };
    }).sort((a, b) => a.reachEstimate - b.reachEstimate);
    return { changes, campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, doctorName: c.doctorName, volume: volumeOf(c.id), reps: slotsUsed.get(c.id) ?? 0 })) };
  }

  /** Applies a suggestion, recomputed here (never trusting a plan posted back). Primary links are never touched. */
  async apply(user: TenantPrincipal) {
    const { companyId } = this.scope(user);
    const { changes } = await this.suggest(user);
    const applied = changes.filter((c) => c.changed);
    const doctorOf = new Map((await this.campaigns(companyId)).map((c) => [c.id, c.doctorId]));
    await this.ds.transaction(async (em) => {
      for (const c of applied) {
        await em.getRepository(UserDoctor).delete({ company_id: companyId, user_id: c.repId, rank: 'secondary' } as any);
        await em.getRepository(UserDoctor).delete({ company_id: companyId, user_id: c.repId, rank: 'tertiary' } as any);
        for (const [rank, id] of [['secondary', c.secondaryCampaignId], ['tertiary', c.tertiaryCampaignId]] as const) {
          if (id) await em.getRepository(UserDoctor).insert({ company_id: companyId, user_id: c.repId, doctor_id: doctorOf.get(id) ?? null, campaign_id: id, rank } as any);
        }
      }
    });
    return { ok: true, changedCount: applied.length };
  }
}
