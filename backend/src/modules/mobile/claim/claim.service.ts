import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { cairoDay, cairoDayRange, cairoHour, sqlStamp } from '../../../common/clock/cairo-clock';
import { Campaign } from '../../../domain/core/campaign.entity';
import { Doctor } from '../../../domain/core/doctor.entity';
import { Lead } from '../../../domain/core/lead.entity';
import { UserDoctor } from '../../../domain/core/user-doctor.entity';
import { CallResult } from '../../../domain/history/call-result.entity';
import { ClaimAttempt } from '../../../domain/history/claim-attempt.entity';
import { LeadHandover } from '../../../domain/history/lead-handover.entity';
import { CompanyMembership } from '../../company-memberships/entities/company-membership.entity';
import { CompanySetting } from '../../company-settings/entities/company-setting.entity';
import {
  CLAIM_BATCH_SIZES, CLAIM_CLOSE_KEY, CLAIM_HOLD_LIMIT, CLAIM_OPEN_KEY, DEFAULT_CLAIM_CLOSE_HOUR, DEFAULT_CLAIM_OPEN_HOUR,
  NO_WORK_GAP_MINUTES, NO_WORK_REQUIRED, POOL_LEAD_STATUSES, UNRESTRICTED_HOLD_LIMIT, WORKED_SINCE_CLAIM_SQL,
} from './claim.constants';
import { RepTodoService } from './rep-todo.service';
import { NoWorkBell } from '../../../features/no-work/no-work-bell';

const hh = (n: number) => `${String(n).padStart(2, '0')}:00`;

export interface ClaimTier {
  tier: number;
  doctorId: number | null;
  doctorName: string | null;
  /** The campaign the link is narrowed to (null = the whole doctor). */
  campaignId: number | null;
  campaignName: string | null;
  available: number;
}

/**
 * The claim engine (the original's /my/claim-status, /my/claim and /my/no-work) on the unified lead model.
 *
 * Leads wait unowned (owner_user_id NULL) in their doctor's pool; every rep linked to that doctor, as primary,
 * secondary or tertiary, draws from the same pool, oldest first and mid-chase leads before fresh ones. The rules
 * live here and not in the app, so they hold for every build: the Cairo-hours window, the hold limit (every lead of
 * the last batch needs an outcome before the next one), the batch sizes, the doctor tiers and the audit trail of every
 * attempt in `claim_attempts`. An account marked `unrestricted` is exempt from the window and the hold limit.
 */
@Injectable()
export class ClaimService {
  constructor(private readonly dataSource: DataSource, private readonly todo: RepTodoService, private readonly bell: NoWorkBell) {}

  // ───────────────────────────── rules ─────────────────────────────

  private async hourSetting(em: EntityManager, companyId: string, key: string, fallback: number) {
    const row = await em.getRepository(CompanySetting).findOne({ where: { company_id: companyId, key } });
    const n = row?.value === undefined || row?.value === null || String(row.value).trim() === '' ? NaN : Number(String(row.value).trim());
    return Number.isInteger(n) && n >= 0 && n <= 24 ? n : fallback;
  }

  /** Whether claiming is open right now, in Cairo hours. An inverted or empty setting falls back to the defaults, never to "always closed". */
  async window(companyId: string, now: Date = new Date()) {
    let open = await this.hourSetting(this.dataSource.manager, companyId, CLAIM_OPEN_KEY, DEFAULT_CLAIM_OPEN_HOUR);
    let close = await this.hourSetting(this.dataSource.manager, companyId, CLAIM_CLOSE_KEY, DEFAULT_CLAIM_CLOSE_HOUR);
    if (open >= close) {
      open = DEFAULT_CLAIM_OPEN_HOUR;
      close = DEFAULT_CLAIM_CLOSE_HOUR;
    }
    const hour = cairoHour(now);
    return { open: hour >= open && hour < close, from: hh(open), to: hh(close) };
  }

  /** Read per request, not carried in the token, so switching it off takes effect on the next tap. */
  async isUnrestricted(companyId: string, userId: string) {
    const m = await this.dataSource.getRepository(CompanyMembership).findOne({ where: { company_id: companyId, user_id: userId } });
    return !!m?.unrestricted;
  }

  /** What is left in each of the rep's linked doctors' shared pools, in tier order. A doctor switched off drops out as if unlinked. */
  async tiers(companyId: string, userId: string, em: EntityManager = this.dataSource.manager): Promise<ClaimTier[]> {
    const links = await em
      .getRepository(UserDoctor)
      .createQueryBuilder('ud')
      .leftJoinAndSelect('ud.doctor', 'd')
      // a link to a several-doctor campaign has no doctor: it stays while the campaign exists
      .where('ud.company_id = :c AND ud.user_id = :u AND (ud.doctor_id IS NULL OR d.active = 1)', { c: companyId, u: userId })
      .getMany();
    const order = ['primary', 'secondary', 'tertiary'];
    links.sort((a, b) => order.indexOf(a.rank) - order.indexOf(b.rank));
    const out: ClaimTier[] = [];
    for (const [i, link] of links.entries()) {
      // Only leads nobody has an opinion on: a returned 'booked' or 'interested' lead stays with its rep and is never handed out as new.
      const qb = em
        .getRepository(Lead)
        .createQueryBuilder('l')
        .innerJoin(Campaign, 'c', 'c.id = l.campaign_id AND c.company_id = l.company_id')
        .where('l.company_id = :c AND l.owner_user_id IS NULL AND l.status IN (:...pool)', { c: companyId, pool: POOL_LEAD_STATUSES });
      if (link.doctor_id != null) qb.andWhere('c.doctor_id = :d', { d: link.doctor_id });
      // a link narrowed to one campaign draws that campaign only (a link with no doctor always names one)
      if (link.campaign_id) qb.andWhere('l.campaign_id = :camp', { camp: link.campaign_id });
      else if (link.doctor_id == null) continue;
      const available = await qb.getCount();
      const campaignName = link.campaign_id ? (await em.getRepository(Campaign).findOne({ where: { company_id: companyId, id: link.campaign_id } as any }))?.name ?? null : null;
      out.push({ tier: i + 1, doctorId: link.doctor_id == null ? null : Number(link.doctor_id), doctorName: link.doctor?.name ?? null, campaignId: link.campaign_id ? Number(link.campaign_id) : null, campaignName, available });
    }
    return out;
  }

  private heldQuery(em: EntityManager, companyId: string, userId: string) {
    return em
      .getRepository(Lead)
      .createQueryBuilder('l')
      .where('l.company_id = :c AND l.owner_user_id = :u AND l.claimed_at IS NOT NULL AND l.status IN (:...pool)', { c: companyId, u: userId, pool: POOL_LEAD_STATUSES })
      .andWhere(`NOT ${WORKED_SINCE_CLAIM_SQL}`);
  }

  /** Leads this rep still holds from an earlier claim without having called them. */
  uncalledHeld(companyId: string, userId: string, em: EntityManager = this.dataSource.manager) {
    return this.heldQuery(em, companyId, userId).getCount();
  }

  /** The same leads by id, so "لسه معاك 6 ليد مكلمتهمش" opens onto exactly those six. */
  async uncalledHeldIds(companyId: string, userId: string) {
    const rows = await this.heldQuery(this.dataSource.manager, companyId, userId).select('l.id', 'id').orderBy('l.claimed_at').addOrderBy('l.id').getRawMany();
    return rows.map((r) => Number(r.id));
  }

  /** The leads the rep's last pull actually took, read off the 'claimed' hand-over rows (one pull = one transaction = one stamp). */
  async lastBatch(companyId: string, userId: string) {
    const last = await this.dataSource
      .getRepository(LeadHandover)
      .createQueryBuilder('h')
      .select('MAX(h.created_at)', 'at')
      .where("h.company_id = :c AND h.to_user_id = :u AND h.reason = 'claimed'", { c: companyId, u: userId })
      .getRawOne();
    if (!last?.at) return null;
    const at = new Date(last.at);
    const rows = await this.dataSource
      .getRepository(LeadHandover)
      .createQueryBuilder('h')
      .select('h.lead_id', 'id')
      .where("h.company_id = :c AND h.to_user_id = :u AND h.reason = 'claimed' AND h.created_at >= :from", { c: companyId, u: userId, from: new Date(at.getTime() - 5000) })
      .orderBy('h.lead_id')
      .getRawMany();
    return { at: sqlStamp(at), leadIds: rows.map((r) => Number(r.id)) };
  }

  // ───────────────────────────── no-work ─────────────────────────────

  async noWorkStatus(companyId: string, userId: string, now: Date = new Date()) {
    const { start, end } = this.dayRange(now);
    const rows = await this.dataSource
      .getRepository(ClaimAttempt)
      .createQueryBuilder('a')
      .select('a.created_at', 'at')
      .where("a.company_id = :c AND a.user_id = :u AND a.result = 'no_work' AND a.created_at >= :start AND a.created_at < :end", { c: companyId, u: userId, start, end })
      .orderBy('a.created_at')
      .getRawMany();
    const last = rows.length ? new Date(rows[rows.length - 1].at).getTime() : null;
    const nextAllowed = last ? last + NO_WORK_GAP_MINUTES * 60000 : null;
    return {
      pressesToday: rows.length,
      required: NO_WORK_REQUIRED,
      gapMinutes: NO_WORK_GAP_MINUTES,
      nextAllowedAt: nextAllowed && nextAllowed > now.getTime() ? new Date(nextAllowed).toISOString() : null,
      done: rows.length >= NO_WORK_REQUIRED,
    };
  }

  private dayRange(now: Date) {
    return cairoDayRange(cairoDay(now));
  }

  private log(em: EntityManager, companyId: string, userId: string, result: string, requested: number | null = null, claimed: number | null = null) {
    return em.getRepository(ClaimAttempt).insert({ company_id: companyId, user_id: userId, result, requested, claimed });
  }

  // ───────────────────────────── endpoints ─────────────────────────────

  async status(companyId: string, userId: string) {
    const now = new Date();
    const [tiers, free, realWindow, holding, uncalledIds, lastBatch, todo, noWork] = await Promise.all([
      this.tiers(companyId, userId),
      this.isUnrestricted(companyId, userId),
      this.window(companyId, now),
      this.uncalledHeld(companyId, userId),
      this.uncalledHeldIds(companyId, userId),
      this.lastBatch(companyId, userId),
      this.todo.counts(companyId, userId, now),
      this.noWorkStatus(companyId, userId, now),
    ]);
    // The app hides the pull buttons on a closed window or a held lead, so an unrestricted account is told the window is open.
    const window = free ? { ...realWindow, open: true } : realWindow;
    const totalAvailable = tiers.reduce((sum, t) => sum + t.available, 0);
    return {
      window,
      batchSizes: CLAIM_BATCH_SIZES,
      holdLimit: free ? UNRESTRICTED_HOLD_LIMIT : CLAIM_HOLD_LIMIT,
      unrestricted: free,
      uncalledHeld: holding,
      uncalledIds,
      lastBatch,
      // Owed reminder messages are a nudge, never a gate: the count goes out as messagesPending; messagesOwed stays 0
      // because older app builds hide the pull buttons whenever it is above zero.
      messagesOwed: 0,
      messagesPending: todo.messages,
      canClaim: window.open && (free || holding <= CLAIM_HOLD_LIMIT) && totalAvailable > 0,
      totalAvailable,
      tiers,
      todo,
      noWork: { ...noWork, available: totalAvailable === 0 && todo.total === 0 },
    };
  }

  /**
   * Pulls the next batch into the rep's working list: primary doctor's pool first, then secondary, then tertiary (only when
   * the tier above is empty); inside a tier the leads already mid-chase first, then oldest first (id breaks the tie).
   */
  async claim(companyId: string, userId: string, countRaw: unknown) {
    const free = await this.isUnrestricted(companyId, userId);
    const window = await this.window(companyId);
    if (!window.open && !free) {
      await this.log(this.dataSource.manager, companyId, userId, 'blocked_window');
      throw new BadRequestException(`استلام الليدز متاح من ${window.from} إلى ${window.to} فقط`);
    }
    const count = Number(countRaw);
    if (!CLAIM_BATCH_SIZES.includes(count)) throw new BadRequestException(`العدد لازم يكون ${CLAIM_BATCH_SIZES.join(' أو ')}`);

    const holding = await this.uncalledHeld(companyId, userId);
    if (holding > CLAIM_HOLD_LIMIT && !free) {
      await this.log(this.dataSource.manager, companyId, userId, 'blocked_hold', count);
      throw new BadRequestException({ message: `لديك ${holding} ليد لم تتصل بهم. اتصل بهم أولًا ثم اطلب المزيد.`, uncalledHeld: holding });
    }

    // The links regardless of the doctor's active flag decide "linked at all"; only active doctors are drawn from.
    const linkedAny = await this.dataSource.getRepository(UserDoctor).count({ where: { company_id: companyId, user_id: userId } });
    if (!linkedAny) {
      await this.log(this.dataSource.manager, companyId, userId, 'blocked_nolink', count);
      throw new BadRequestException('لا يوجد طبيب مرتبط بك؛ تواصل مع المسؤول');
    }

    const result = await this.dataSource.transaction(async (em) => {
      const tiers = await this.tiers(companyId, userId, em);
      const picked: number[] = [];
      for (const t of tiers) {
        if (picked.length >= count) break;
        const pick = em
          .getRepository(Lead)
          .createQueryBuilder('l')
          .innerJoin(Campaign, 'c', 'c.id = l.campaign_id AND c.company_id = l.company_id')
          .select('l.id', 'id')
          .where('l.company_id = :c AND l.owner_user_id IS NULL AND l.status IN (:...pool)', { c: companyId, pool: POOL_LEAD_STATUSES });
        if (t.doctorId != null) pick.andWhere('c.doctor_id = :d', { d: t.doctorId });
        if (t.campaignId) pick.andWhere('l.campaign_id = :camp', { camp: t.campaignId });
        const rows = await pick
          // a lead mid-chase goes out before a fresh one; then oldest first, id breaking the tie inside one upload
          .orderBy('(l.first_claimed_at IS NOT NULL)', 'DESC')
          .addOrderBy('l.created_at', 'ASC')
          .addOrderBy('l.id', 'ASC')
          .limit(count - picked.length)
          .getRawMany();
        for (const r of rows) picked.push(Number(r.id));
      }
      if (!picked.length) {
        // This is the case the badge exemption is built on: the rep asked and there really was nothing across any of their doctors.
        await this.log(em, companyId, userId, 'empty', count);
        return { claimed: 0, picked: 0 };
      }

      const now = new Date();
      let claimed = 0;
      for (const id of picked) {
        // The owner IS NULL guard is what makes this a claim rather than a reassignment: a lead another rep took between the
        // SELECT and here is simply skipped. `affected` is the number reported, not picked.length, so the race is honest.
        const upd = await em
          .getRepository(Lead)
          .createQueryBuilder()
          .update()
          .set({ owner_user_id: userId, claimed_at: now, first_claimed_at: () => 'COALESCE(first_claimed_at, :now)' } as any)
          .where('company_id = :c AND id = :id AND owner_user_id IS NULL', { c: companyId, id, now })
          .execute();
        if (!upd.affected) continue;
        claimed += 1;
        // Written for every pull, with the calls already behind the lead, so its story says who picked it up.
        const behind = await em.getRepository(CallResult).count({ where: { company_id: companyId, lead_id: id, kind: 'lead' } });
        await em.getRepository(LeadHandover).insert({ company_id: companyId, lead_id: id, from_user_id: null, to_user_id: userId, reason: 'claimed', attempts: behind, created_at: now });
      }
      await this.log(em, companyId, userId, claimed > 0 ? 'claimed' : 'empty', count, claimed);
      return { claimed, picked: picked.length };
    });

    if (result.claimed === 0) throw new BadRequestException('لا توجد ليدز متاحة حاليًا');
    return { ok: true, claimed: result.claimed, requested: count, remaining: await this.tiers(companyId, userId) };
  }

  /**
   * The rep says there is nothing to do. Accepted only when that is true right now - nothing to pull and every tab empty -
   * and not sooner than the gap after the last press. Recorded with the claim attempts, where the badge looks for it.
   */
  async noWork(companyId: string, userId: string) {
    const now = new Date();
    const totalAvailable = (await this.tiers(companyId, userId)).reduce((s, t) => s + t.available, 0);
    const todo = await this.todo.counts(companyId, userId, now);
    if (totalAvailable > 0) throw new BadRequestException({ message: `توجد ${totalAvailable} ليد بانتظارك؛ اسحبها أولًا`, todo });
    if (todo.total > 0) throw new BadRequestException({ message: 'لديك مهام في التبويبات؛ أنجزها أولًا', todo });
    const status = await this.noWorkStatus(companyId, userId, now);
    if (status.nextAllowedAt) throw new BadRequestException({ message: 'لم يحن وقت الضغطة التالية؛ انتظر انتهاء المؤقت', noWork: { ...status, available: true } });
    await this.log(this.dataSource.manager, companyId, userId, 'no_work');
    this.bell.ring(companyId);
    return { ok: true, noWork: { ...(await this.noWorkStatus(companyId, userId, now)), available: true } };
  }
}
