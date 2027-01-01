import { Injectable, NotFoundException } from '@nestjs/common';
import { callWindowFor } from '../claim/work-window';
import { DataSource, EntityManager, In } from 'typeorm';
import { companyTerms, outcomeLabelsOf, withAl } from '../../../common/terms/company-wording';
import { doctorChanges } from '../../../domain/core/lead-doctor';
import { cairoDay, cairoDayRange } from '../../../common/clock/cairo-clock';
import { escapeLike, foldSql, foldText } from '../../../common/text/arabic-fold';
import { Lead } from '../../../domain/core/lead.entity';
import { Campaign } from '../../../domain/core/campaign.entity';
import { Doctor } from '../../../domain/core/doctor.entity';
import { Service } from '../../../domain/core/service.entity';
import { UserDoctor } from '../../../domain/core/user-doctor.entity';
import { Booking } from '../../../domain/history/booking.entity';
import { CallResult } from '../../../domain/history/call-result.entity';
import { LeadHandover } from '../../../domain/history/lead-handover.entity';
import { UserStatus } from '../../users/entities/user.entity';
import { MobileCallLogService } from '../call-log/mobile-call-log.service';
import { POOL_LEAD_STATUSES, WORKED_SINCE_CLAIM_SQL } from '../claim/claim.constants';
import { decorateLeads } from '../lifecycle/lifecycle';
import { lockedAmong, lockedHeldIds } from '../lifecycle/lead-lock';
import { loadAttemptHistory } from '../lifecycle/attempt-history';
import { loadLastContact } from './last-contact';
import { repeatInfo } from '../../../features/leads/lead-returns';
import { decodeCursor, encodeCursor } from '../../../common/pagination/cursor';
import { loadCallPolicy } from '../lifecycle/call-policy';
import {
  HISTORY_PAGE_SIZE_MAX, LEAD_GONE_MESSAGE, LiveBooking, TERMINAL_LEAD_STATUSES, isWorkNow,
  orderForCalling, stamp, toWireLead, toWirePhoneCall, wallTime,
} from './mobile-lead.wire';

const DOCTOR_SLOT_ORDER = ['primary', 'secondary', 'tertiary'];

export const ACTIVITY_OUTCOME_LABELS: Record<string, string> = {
  no_answer: 'لم يرد', very_interested: 'مهتم جداً', interested: 'مهتم', not_interested: 'غير مهتم',
  booked: 'تم الحجز', examined: 'تم الكشف', no_show: 'لم يحضر', follow_up: 'متابعة لاحقة',
  unreachable: 'مغلق - لا يرد', reopened: 'أُعيد إلى قائمة العمل', reminder_confirmed: 'تأكيد حضور', reminder_no_answer: 'تذكير - لم يرد',
  reminder_cancelled: 'تذكير - إلغاء', reminder_rescheduled: 'تذكير - تأجيل',
};
/** Why a lead went back to the pool, as the rep reads it in the lead's story. */
const HANDOVER_BACK_LABELS: Record<string, string> = {
  returned: 'رجع للمخزون', day_done: 'رجع للمخزون (خلصت مكالمات اليوم)', work_end: 'رجع للمخزون (انتهى موعد العمل)', idle_day: 'رجع للمخزون (يوم من غير شغل)',
  two_calls: 'رجع للمخزون (بعد مكالمتين)', promise_back: 'رجع للمخزون (وعد يرجع يكلمنا)', no_show: 'رجع للمخزون (محضرش)',
  recycled: 'رجع للمخزون (إعادة توزيع)', redistributed: 'اتسحب منه',
};
const BOOKING_STATUS_SUFFIX: Record<string, string> = { examined: ' (اتكشف)', no_show: ' (محضرش)', cancelled: ' (اتلغى)' };
const WRITTEN_CONTACT_LABELS: Record<string, string> = {
  whatsapp: 'العميل رد على واتساب', callback: 'اتصل بنا العميل', called_in: 'اتصل بنا العميل وأُضيف من مكالمته', second_number: 'أعطانا العميل رقمًا آخر',
};

/**
 * The rep-facing lead reads of the mobile API, on the unified lead model. Everything is scoped by the verified company
 * AND the caller's own ownership: a lead id from the app only ever resolves among this rep's leads (history search
 * additionally includes leads this rep has called), never another rep's or another company's.
 */
@Injectable()
export class MobileLeadsService {
  constructor(private readonly dataSource: DataSource, private readonly callLog: MobileCallLogService) {}

  /** Leads with their campaign's doctor and service, as `l`, `c`, `d`, `s`. */
  baseQuery(em: EntityManager = this.dataSource.manager) {
    return em
      .getRepository(Lead)
      .createQueryBuilder('l')
      .leftJoinAndSelect('l.campaign', 'c')
      .leftJoinAndSelect('c.doctor', 'd')
      .leftJoinAndSelect('l.doctor', 'ld')
      .leftJoinAndSelect('l.service', 's')
      // the campaign's own service, for a lead that came in without one
      .leftJoinAndMapOne('c.serviceRef', Service, 'cs', 'cs.id = c.service_id AND cs.company_id = c.company_id');
  }

  /**
   * Gives leads read without their joins what baseQuery would have joined. A rep holds up to a few thousand leads of a few
   * dozen campaigns, doctors and services: those are read once each, instead of once more on every lead's row.
   */
  private async withNames(companyId: string, rows: Lead[]): Promise<Lead[]> {
    if (!rows.length) return rows;
    const of = <T extends { id: number }>(list: T[]) => new Map(list.map((x) => [Number(x.id), x]));
    const ids = (xs: (number | null | undefined)[]) => [...new Set(xs.filter((x) => x != null).map(Number))];
    const find = async <T extends { id: number }>(entity: new () => T, wanted: number[]) =>
      of(wanted.length ? await this.dataSource.getRepository<T>(entity).find({ where: { company_id: companyId, id: In(wanted) } as any }) : []);
    const campaigns = await find(Campaign, ids(rows.map((l) => l.campaign_id)));
    const inUse = [...campaigns.values()];
    const [doctors, services] = await Promise.all([
      find(Doctor, ids([...inUse.map((c) => c.doctor_id), ...rows.map((l) => l.doctor_id)])),
      find(Service, ids([...inUse.map((c) => c.service_id), ...rows.map((l) => l.service_id)])),
    ]);
    const get = <T>(m: Map<number, T>, id: number | null | undefined) => (id == null ? null : m.get(Number(id)) ?? null);
    for (const c of inUse) Object.assign(c, { doctor: get(doctors, c.doctor_id), serviceRef: get(services, c.service_id) });
    for (const l of rows) Object.assign(l, { campaign: get(campaigns, l.campaign_id), doctor: get(doctors, l.doctor_id), service: get(services, l.service_id) });
    return rows;
  }

  /** The live booking of each lead, in one query. */
  async liveBookings(companyId: string, leadIds: number[]) {
    const map = new Map<number, LiveBooking>();
    if (!leadIds.length) return map;
    const rows = await this.dataSource.getRepository(Booking).find({ where: { company_id: companyId, lead_id: In(leadIds), status: 'scheduled' } });
    for (const b of rows) map.set(Number(b.lead_id), { id: Number(b.id), scheduled_for: b.scheduled_for, case_name: b.case_name });
    return map;
  }

  /**
   * Call history for a batch of leads in a few batched queries (never one query per lead): outcomes, the phones' dials and
   * the calls started from the app, each with its caller, so one call's traces are counted once and colleagues' add up.
   */
  private historyFor(companyId: string, rows: Lead[], em: DataSource | EntityManager = this.dataSource) {
    return loadAttemptHistory(em, companyId, rows.map((l) => Number(l.id)), new Map(rows.map((l) => [Number(l.id), l.first_claimed_at])));
  }

  async decorate(companyId: string, rows: Lead[], em: DataSource | EntityManager = this.dataSource) {
    // none of these needs another's answer (but the last contact, which reads the history), so they are asked for together
    const historyRead = this.historyFor(companyId, rows, em);
    const [history, bookings, names, lastContact, repeats, locked, policy] = await Promise.all([
      historyRead,
      this.liveBookings(companyId, rows.map((l) => Number(l.id))),
      this.statusNames(companyId),
      historyRead.then((h) => loadLastContact(em, companyId, rows, h)),
      repeatInfo(em, companyId, rows.map((l) => ({ id: Number(l.id), version: Number(l.version ?? 1), root_lead_id: l.root_lead_id == null ? null : Number(l.root_lead_id), campaign_id: l.campaign_id == null ? null : Number(l.campaign_id) }))),
      lockedAmong(em, companyId, rows.map((l) => Number(l.id))),
      loadCallPolicy(this.dataSource, companyId),
    ]);
    const wire = rows.map((l) => ({
      ...toWireLead(l, history.get(Number(l.id))!.outcomes, bookings.get(Number(l.id)) ?? null),
      // a later version: how many times the client registered in this campaign, and their live booking on an earlier one
      registrations: repeats.get(Number(l.id))?.registrations ?? 1,
      bookedBeforeAt: wallTime(repeats.get(Number(l.id))?.bookedAt ?? null),
      // the client's registrations in other campaigns (another doctor's ad): «د فلان · حملة … (مع فلانة، مهتم)»
      alsoRegistered: repeats.get(Number(l.id))?.alsoIn ?? [],
      // «آخر متابعة»: the last call, note, result or message on the lead, by anyone (UTC, as the other stamps)
      lastContactAt: stamp(lastContact.get(Number(l.id))),
      ...names(l),
    }));
    // `locked`: closed by its last «لم يرد», kept in the list for the WhatsApp message until the rep closes it
    return decorateLeads(wire, history, new Date(), policy).map((l) => ({ ...l, locked: locked.has(Number(l.id)) }));
  }

  /**
   * The badge beside a lead, named as «حالات العملاء» names it: the status the last call ended on while it still
   * describes the lead, otherwise the company's first status of that kind. Null leaves the app's own word (statuses the
   * page has no kind for: new, booked, examined, no-show).
   */
  private async statusNames(companyId: string) {
    const rows: { id: string; kind: string; label: string; color: string | null; active: number }[] = await this.dataSource.query(
      'SELECT id, kind, label, color, active FROM lead_statuses WHERE company_id = ? ORDER BY sort_order ASC, id ASC',
      [companyId],
    );
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const firstOfKind = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (Number(r.active) && !firstOfKind.has(r.kind)) firstOfKind.set(r.kind, r);
    return (l: Lead) => {
      if (l.status === 'archived') return { statusLabel: 'محذوف', statusColor: null };
      const own = l.status_id != null ? byId.get(Number(l.status_id)) : undefined;
      const s = own && own.kind === l.status ? own : firstOfKind.get(l.status);
      return { statusLabel: s?.label ?? null, statusColor: s?.color ?? null };
    };
  }

  /** Whether this Setter may call and record results now (the company's working hours), for the app to lock its call buttons. */
  callWindow(companyId: string, userId: string) {
    return callWindowFor(this.dataSource, companyId, userId);
  }

  /**
   * The rep's work list, as the old app had it: every lead they hold and have not finished, each with its status and
   * its next step under the call policy. There is no separate drafts list: a lead that answered stays in the list with
   * its status, and the ones owed a call now come first. A silent lead whose calls today are used up (wait_tomorrow)
   * stays below them until the working hours end (the person's rule, 2026-12-12): PoolReturnService.workEnd then puts it
   * back in the pool, and it is pulled again the next day with the new leads, its history kept. Once its last day's calls are used up it stays,
   * locked, for the WhatsApp step and the close.
   */
  async list(companyId: string, userId: string, newestFirst = false) {
    const back = await this.reopenedUntouched(companyId, userId);
    // A lead pulled and not yet called is always in the work list, whatever the call policy says of it now (its dials
    // used today's calls, the hours closed…): it is what holds the next pull back («لم تتصل بهم»), so it must be reachable.
    const [all, uncalled, callWindow] = await Promise.all([this.held(companyId, userId, back, newestFirst), this.uncalledHeld(companyId, userId), this.callWindow(companyId, userId)]);
    // a lead brought back from the history («إعادة») waits at the top of the work list until the rep records something on it
    const reopened = all.filter((l) => back.has(Number(l.id)));
    // A silent lead stays with its rep for the rest of the working day (callable, the auto-dial included) and goes back to
    // the pool on its own when the hours end (PoolReturnService.workEnd; the person's rule, 2026-12-12).
    const rest = all.filter((l) => !back.has(Number(l.id)));
    // owed something now (a call, the WhatsApp, the close, or not called yet) first, then the rest with their status
    const owed = (l: (typeof rest)[number]) => isWorkNow(l) || uncalled.has(Number(l.id)) || l.locked;
    const now = rest.filter(owed);
    const later = rest.filter((l) => !owed(l));
    return { leads: [...reopened, ...orderForCalling(now), ...later], draftCount: 0, callWindow };
  }

  /** Kept for app versions before 1.0.55: the drafts list is gone (everything is in the work list), so it is empty. */
  async drafts(companyId: string, userId: string) {
    return { leads: [], callWindow: await this.callWindow(companyId, userId) };
  }

  /**
   * Leads the rep brought back from the history (reopen stamps client_contact_via 'callback') with nothing recorded on
   * them since: they belong in the work list whatever their status or calls left, so the rep calls again or sets a status.
   */
  /** The leads the claim engine counts as pulled and not called (the same rule as its hold limit). */
  private async uncalledHeld(companyId: string, userId: string): Promise<Set<number>> {
    const rows: { id: number }[] = await this.dataSource.query(
      `SELECT l.id FROM leads l
        WHERE l.company_id = ? AND l.owner_user_id = ? AND l.claimed_at IS NOT NULL
          AND l.status IN (${POOL_LEAD_STATUSES.map(() => '?').join(',')}) AND NOT ${WORKED_SINCE_CLAIM_SQL}`,
      [companyId, userId, ...POOL_LEAD_STATUSES],
    );
    return new Set(rows.map((r) => Number(r.id)));
  }

  private async reopenedUntouched(companyId: string, userId: string): Promise<Set<number>> {
    const rows: { id: number }[] = await this.dataSource.query(
      `SELECT l.id FROM leads l
        WHERE l.company_id = ? AND l.owner_user_id = ? AND l.client_contact_via = 'callback' AND l.client_contact_at IS NOT NULL
          AND l.status NOT IN ('booked', 'archived')
          AND NOT EXISTS (SELECT 1 FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id
                          AND cr.created_at > DATE_ADD(l.client_contact_at, INTERVAL 5 SECOND))
          AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id
                          AND b.created_at > DATE_ADD(l.client_contact_at, INTERVAL 5 SECOND))`,
      [companyId, userId],
    );
    return new Set(rows.map((r) => Number(r.id)));
  }

  /** Every lead the rep holds that is still open (not closed, not booked), decorated with its attempts and next action. */
  private async held(companyId: string, userId: string, back: Set<number>, newestFirst = false) {
    // and the ones locked by their last «لم يرد», until the rep closes them (lead-lock.ts)
    // and the ones brought back from the history: they keep their status (examined, closed…), so they are let in by id
    const locked = [...new Set([...(await lockedHeldIds(this.dataSource, companyId, userId)), ...back])];
    const rows = await this.dataSource
      .getRepository(Lead)
      .createQueryBuilder('l')
      .where('l.company_id = :companyId AND l.owner_user_id = :userId AND l.claimed_at IS NOT NULL', { companyId, userId })
      .andWhere(locked.length ? '(l.status NOT IN (:...done) OR l.id IN (:...locked))' : 'l.status NOT IN (:...done)', { done: [...TERMINAL_LEAD_STATUSES, 'booked'], locked })
      // oldest first by default (the person's rule, 2026-12-14); the rep may turn it to newest first in the app
      .orderBy('l.created_at', newestFirst ? 'DESC' : 'ASC')
      .addOrderBy('l.id', newestFirst ? 'DESC' : 'ASC')
      .getMany();
    return this.decorate(companyId, await this.withNames(companyId, rows));
  }

  async ownLead(companyId: string, userId: string, leadId: number, withOwner = false, em?: EntityManager) {
    const qb = this.baseQuery(em).where('l.company_id = :companyId AND l.owner_user_id = :userId AND l.id = :leadId', { companyId, userId, leadId });
    if (withOwner) qb.leftJoinAndSelect('l.owner', 'm').leftJoinAndSelect('m.user', 'owner');
    const row = await qb.getOne();
    if (!row) throw new NotFoundException(LEAD_GONE_MESSAGE);
    return row;
  }

  /**
   * A lead of the company that a colleague holds (the rep opened it from a call the client made to them, say): said with
   * the colleague's name, not «لم يعد في قائمتك», since it may never have been the rep's (the person's rule 2026-12-28).
   * Still a 404, so older apps treat it as before.
   */
  private async heldByColleague(companyId: string, userId: string, leadId: number): Promise<NotFoundException | null> {
    const [l]: { name: string }[] = await this.dataSource.query(
      `SELECT u.name FROM leads l JOIN users u ON u.id = l.owner_user_id
        WHERE l.company_id = ? AND l.id = ? AND l.owner_user_id <> ? AND u.status IN ('active','pending')`,
      [companyId, leadId, userId],
    );
    if (!l) return null;
    return new NotFoundException({ message: `هذا العميل مع ${l.name}؛ اطلب منه نقله إليك من زر «نقل» داخل الليد، أو اطلب ذلك من المسؤول`, ownerName: l.name, code: 'HELD_BY_COLLEAGUE' });
  }

  /** One of the rep's own leads, fresh, in the same shape the list sends. */
  async get(companyId: string, userId: string, leadId: number) {
    const row = await this.ownLead(companyId, userId, leadId).catch(async (e) => {
      throw (await this.heldByColleague(companyId, userId, leadId)) ?? e;
    });
    return { lead: (await this.decorate(companyId, [row]))[0], callWindow: await this.callWindow(companyId, userId) };
  }

  /**
   * The rep's record of today: every lead they called today, with its status; a query narrows it by name
   * (Arabic-folded) or by number digits.
   */
  async history(companyId: string, userId: string, params: { q?: unknown; page?: unknown; pageSize?: unknown; scope?: unknown; cursor?: unknown; order?: unknown }) {
    // ?cursor= (app 1.0.142+): keyset pages, the next one from after the last row of the previous one, with no OFFSET and
    // no count of everything; the first page is asked with cursor= empty. ?page= stays for older builds.
    const cursorMode = params.cursor !== undefined;
    const cursor = decodeCursor(params.cursor);
    // ?order=oldest with a cursor: the rep reads the list oldest first, and the pages follow that order
    const asc = cursorMode && String(params.order ?? '') === 'oldest';
    const page = Math.max(1, Math.floor(Number(params.page) || 1));
    const pageSize = Math.min(HISTORY_PAGE_SIZE_MAX, Math.max(1, Math.floor(Number(params.pageSize) || 50)));
    const q = String(params.q ?? '').trim().slice(0, 60);
    // «سجل الليدز»: a search over every lead the rep ever worked, closed ones too, as the original app had it, newest first.
    // Only a search (two characters at least), never a list of everything.
    const all = String(params.scope ?? '') === 'all';
    if (all && q.length < 2) return { leads: [], page, pageSize, total: 0, hasMore: false, nextCursor: null, q: q || null };

    const qb = this.baseQuery()
      .leftJoinAndSelect('l.owner', 'm')
      .leftJoinAndSelect('m.user', 'owner')
      .where('l.company_id = :companyId', { companyId });

    // The rep's record is today's calls only (numbers + their status); nothing older stays reachable from the app.
    const todayStart = cairoDayRange(cairoDay(new Date())).start;
    if (all) {
      qb.andWhere('(l.owner_user_id = :userId OR EXISTS (SELECT 1 FROM call_results cr WHERE cr.lead_id = l.id AND cr.company_id = l.company_id AND cr.user_id = :userId))', { userId });
    } else {
      qb.andWhere('EXISTS (SELECT 1 FROM call_results cr WHERE cr.lead_id = l.id AND cr.company_id = l.company_id AND cr.user_id = :userId AND cr.created_at >= :todayStart)', { userId, todayStart });
    }
    if (q) {
      // Arabic digits count as digits, and a number is matched on its national part: "010…", "+2010…" and "002010…"
      // all find the same client, however the number was stored.
      const ascii = q.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
      const raw = ascii.replace(/\D/g, '');
      const national = raw.replace(/^(00)?20(?=1\d{6,})/, '').replace(/^0(?=1)/, '');
      const digits = national.length >= 3 ? national : raw;
      const like = `%${escapeLike(foldText(q))}%`;
      // the client's name, the second name, and the case name a booking was made under
      const nameMatch = `${foldSql('l.name')} LIKE :like ESCAPE '\\\\' OR ${foldSql('l.alt_name')} LIKE :like ESCAPE '\\\\'
        OR EXISTS (SELECT 1 FROM bookings bq WHERE bq.company_id = l.company_id AND bq.lead_id = l.id AND ${foldSql('bq.case_name')} LIKE :like ESCAPE '\\\\')`;
      if (digits.length >= 3) {
        qb.andWhere(
          `(${nameMatch} OR l.phone LIKE :digits OR l.whatsapp_phone LIKE :digits OR l.alt_phone LIKE :digits
            OR EXISTS (SELECT 1 FROM lead_phones p WHERE p.company_id = l.company_id AND p.lead_id = l.id AND p.phone_key LIKE :digits))`,
          { like, digits: `%${digits}%` },
        );
      } else {
        qb.andWhere(`(${nameMatch})`, { like });
      }
    }

    const total = cursorMode ? null : await qb.getCount();
    if (cursor) {
      const op = asc ? '>' : '<';
      qb.andWhere(`(COALESCE(l.claimed_at, l.created_at) ${op} :cAt OR (COALESCE(l.claimed_at, l.created_at) = :cAt AND l.id ${op} :cId))`, {
        cAt: new Date(cursor.at),
        cId: cursor.id,
      });
    }
    const dir = asc ? 'ASC' : 'DESC';
    qb.addSelect('COALESCE(l.claimed_at, l.created_at)', 'sort_at').orderBy('sort_at', dir).addOrderBy('l.id', dir);
    // one row past the page tells whether another page follows
    const fetched = cursorMode ? await qb.limit(pageSize + 1).getMany() : await qb.offset((page - 1) * pageSize).limit(pageSize).getMany();
    const more = cursorMode && fetched.length > pageSize;
    const rows = more ? fetched.slice(0, pageSize) : fetched;
    const last = rows[rows.length - 1];
    const nextCursor = more && last ? encodeCursor(last.claimed_at ?? last.created_at, last.id) : null;

    const decorated = await this.decorate(companyId, rows);
    const byId = new Map(rows.map((l) => [Number(l.id), l]));
    const leads = decorated.map((lead) => {
      const row = byId.get(lead.id)!;
      const owner = row.owner?.user;
      return {
        ...lead,
        mine: row.owner_user_id === userId,
        ownerName: owner ? owner.name : null,
        ownerActive: owner ? [UserStatus.ACTIVE, UserStatus.PENDING].includes(owner.status) : null,
      };
    });
    if (cursorMode) return { leads, pageSize, hasMore: more, nextCursor, q: q || null };
    return { leads, page, pageSize, total, hasMore: page * pageSize < (total ?? 0), q: q || null };
  }

  /** The lead's story: every recorded call, the WhatsApp, the client's written contact, the phone's own calls. */
  async activity(companyId: string, userId: string, leadId: number) {
    const lead = await this.ownLead(companyId, userId, leadId);
    const calls = await this.dataSource
      .getRepository(CallResult)
      .createQueryBuilder('cr')
      .leftJoinAndSelect('cr.user', 'm')
      .leftJoinAndSelect('m.user', 'u')
      .where('cr.company_id = :companyId AND cr.lead_id = :id', { companyId, id: lead.id })
      .orderBy('cr.created_at', 'ASC')
      .addOrderBy('cr.id', 'ASC')
      .getMany();

    const terms = await companyTerms(this.dataSource, companyId);
    const outcomeLabels = outcomeLabelsOf(terms);
    const events: { type: string; time: string | null; label: string; repName: string | null; status?: string }[] = [];
    for (const call of calls) {
      events.push({
        type: call.kind === 'reminder' ? 'reminder_call' : call.kind === 'manual' ? 'status_update' : 'call',
        time: stamp(call.created_at),
        label: outcomeLabels[call.outcome] || ACTIVITY_OUTCOME_LABELS[call.outcome] || call.outcome,
        repName: call.user?.user?.name ?? null,
      });
    }
    if (lead.whatsapp_sent_at) {
      events.push({ type: 'whatsapp', time: stamp(lead.whatsapp_sent_at), label: 'أُرسلت رسالة واتساب', repName: null });
    }
    if (lead.client_contact_at) {
      events.push({
        type: 'written_contact',
        time: stamp(lead.client_contact_at),
        label: `${WRITTEN_CONTACT_LABELS[lead.client_contact_via ?? ''] || 'العميل تواصل معانا'}${lead.client_contact_note ? ` — ${lead.client_contact_note}` : ''}`,
        repName: null,
      });
    }
    // Who had it when: pulled from the pool, handed to a colleague, sent back.
    const handovers = await this.dataSource
      .getRepository(LeadHandover)
      .createQueryBuilder('h')
      .leftJoinAndSelect('h.from', 'fm')
      .leftJoinAndSelect('fm.user', 'fu')
      .leftJoinAndSelect('h.to', 'tm')
      .leftJoinAndSelect('tm.user', 'tu')
      .where('h.company_id = :companyId AND h.lead_id = :id', { companyId, id: lead.id })
      .orderBy('h.id', 'ASC')
      .take(100)
      .getMany();
    for (const h of handovers) {
      const from = h.from?.user?.name ?? null;
      const to = h.to?.user?.name ?? null;
      const label = h.reason === 'booked_before' ? 'وصل تلقائيًا لصاحب الحجز السابق'
        : h.reason === 'same_client' ? 'وصل تلقائيًا للمسؤول عن نفس العميل في حملة أخرى'
        : h.reason === 'rep_transfer' ? `نُقل${from ? ` من ${from}` : ''}${to ? ` إلى ${to}` : ''}`
        : h.to_user_id && !h.from_user_id ? 'استلمه من المخزون'
        : h.to_user_id && h.from_user_id ? `اتحوّل${from ? ` من ${from}` : ''}${to ? ` لـ ${to}` : ''}`
        : HANDOVER_BACK_LABELS[h.reason] || 'رجع للمخزون';
      events.push({ type: 'handover', time: stamp(h.created_at), label, repName: to ?? from });
    }
    // moved to another doctor («تغيير الطبيب»); sent as a hand-over, which every app version draws
    for (const c of await doctorChanges(this.dataSource, companyId, Number(lead.id))) {
      const [by] = await this.dataSource.query('SELECT name FROM users WHERE id = ?', [c.userId]);
      events.push({ type: 'handover', time: stamp(c.at), label: `تغيّر ${withAl(terms.unit)}${c.from ? ` من ${c.from}` : ''} إلى ${c.to}`, repName: by?.name ?? null });
    }
    // The bookings: the service and the appointment, what became of it, and the note written with it.
    const bookings = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .leftJoinAndSelect('b.service', 's')
      .leftJoinAndSelect('b.booked_by', 'bm')
      .leftJoinAndSelect('bm.user', 'bu')
      .where('b.company_id = :companyId AND b.lead_id = :id', { companyId, id: lead.id })
      .orderBy('b.id', 'ASC')
      .take(50)
      .getMany();
    for (const b of bookings) {
      const what = b.service?.name || b.case_name || '';
      const label = `حجز: ${what ? `${what} — ` : ''}${wallTime(b.scheduled_for) ?? ''}${BOOKING_STATUS_SUFFIX[b.status] ?? ''}`;
      const repName = b.booked_by?.user?.name ?? null;
      events.push({ type: 'booking', time: stamp(b.contacted_at ?? b.created_at), label, repName });
      if (b.notes?.trim()) events.push({ type: 'note', time: stamp(b.contacted_at ?? b.created_at), label: `ملاحظة: ${b.notes.trim()}`, repName });
    }
    // The person's other versions (registered before, or since): their calls and bookings, marked with the version and
    // campaign, so a rep on v2 sees the earlier calls and an appointment already booked.
    const root = lead.root_lead_id ?? lead.id;
    const others: { id: number; version: number; campaign: string }[] = (
      await this.dataSource.query(
        `SELECT l.id, l.version, c.name AS campaign FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
          WHERE l.company_id = ? AND (l.id = ? OR l.root_lead_id = ?) AND l.id <> ?`,
        [companyId, root, root, lead.id],
      )
    ).map((r: any) => ({ id: Number(r.id), version: Number(r.version ?? 1), campaign: r.campaign }));
    if (others.length) {
      const tag = new Map(others.map((o) => [o.id, `v${o.version} «${o.campaign}» — `]));
      const ids = others.map((o) => o.id);
      const oldCalls = await this.dataSource
        .getRepository(CallResult)
        .createQueryBuilder('cr')
        .leftJoinAndSelect('cr.user', 'm')
        .leftJoinAndSelect('m.user', 'u')
        .where('cr.company_id = :companyId AND cr.lead_id IN (:...ids)', { companyId, ids })
        .orderBy('cr.id', 'ASC')
        .take(200)
        .getMany();
      for (const call of oldCalls) {
        events.push({
          type: call.kind === 'reminder' ? 'reminder_call' : call.kind === 'manual' ? 'status_update' : 'call',
          time: stamp(call.created_at),
          label: `${tag.get(Number(call.lead_id)) ?? ''}${outcomeLabels[call.outcome] || ACTIVITY_OUTCOME_LABELS[call.outcome] || call.outcome}`,
          repName: call.user?.user?.name ?? null,
        });
      }
      const oldBookings = await this.dataSource
        .getRepository(Booking)
        .createQueryBuilder('b')
        .leftJoinAndSelect('b.service', 's')
        .leftJoinAndSelect('b.booked_by', 'bm')
        .leftJoinAndSelect('bm.user', 'bu')
        .where('b.company_id = :companyId AND b.lead_id IN (:...ids)', { companyId, ids })
        .orderBy('b.id', 'ASC')
        .take(50)
        .getMany();
      for (const b of oldBookings) {
        const what = b.service?.name || b.case_name || '';
        const label = `${tag.get(Number(b.lead_id)) ?? ''}حجز: ${what ? `${what} — ` : ''}${wallTime(b.scheduled_for) ?? ''}${BOOKING_STATUS_SUFFIX[b.status] ?? ''}`;
        events.push({ type: 'booking', time: stamp(b.contacted_at ?? b.created_at), label, repName: b.booked_by?.user?.name ?? null });
      }
    }
    const phoneCalls = (await this.callLog.phoneCallsFor(companyId, lead)).map((e) =>
      toWirePhoneCall({ id: Number(e.id), phoneNumber: e.phone_number, direction: e.direction, durationSeconds: e.duration_seconds, occurredAt: Number(e.occurred_at), repName: e.user?.user?.name ?? null, leadId: e.lead_id }),
    );
    // The client ringing us: answered or not, once the call is linked to the lead.
    for (const e of phoneCalls.filter((c) => c.matched && (c.direction === 'inbound' || c.direction === 'missed'))) {
      const talked = e.direction === 'inbound' && e.durationSeconds > 0;
      const minutes = Math.floor(e.durationSeconds / 60);
      const length = talked ? ` (${minutes ? `${minutes}د ` : ''}${e.durationSeconds % 60}ث)` : '';
      events.push({ type: 'inbound_call', time: stamp(new Date(e.occurredAt)), label: talked ? `العميل اتصل واترد عليه${length}` : 'العميل اتصل ومحدش رد', repName: e.repName });
    }
    events.sort((a, b) => ((a.time ?? '') < (b.time ?? '') ? -1 : (a.time ?? '') > (b.time ?? '') ? 1 : 0));

    return {
      events,
      phoneCalls,
      counts: { outcomes: calls.filter((c) => c.kind === 'lead').length, dials: phoneCalls.filter((c) => c.direction === 'outbound' && c.matched).length },
    };
  }

  /** The rep's linked doctors in slot order (primary first); a doctor switched off drops out as if unlinked. */
  async linkedDoctors(companyId: string, userId: string) {
    const rows = await this.dataSource
      .getRepository(UserDoctor)
      .createQueryBuilder('ud')
      .innerJoinAndSelect('ud.doctor', 'd')
      .where('ud.company_id = :companyId AND ud.user_id = :userId AND d.active = 1', { companyId, userId })
      .getMany();
    return rows.sort((a, b) => DOCTOR_SLOT_ORDER.indexOf(a.rank) - DOCTOR_SLOT_ORDER.indexOf(b.rank)).map((l) => l.doctor);
  }

  /** The doctors this rep can add a lead under, primary first. */
  async doctors(companyId: string, userId: string) {
    return { doctors: (await this.linkedDoctors(companyId, userId)).map((d) => ({ id: Number(d.id), name: d.name })) };
  }

  /**
   * The campaigns this Call Center employee is linked to (distribution / the campaign wizard), newest first. An app before
   * addTargets offers only these for a lead added by hand. An employee with only older doctor links has none here and adds under the doctor.
   */
  async myCampaigns(companyId: string, userId: string): Promise<{ id: number; name: string; serviceId: number | null; serviceName: string | null }[]> {
    const rows: any[] = await this.dataSource.query(
      // a link made in the campaign wizard names the campaign; an older link names only the doctor, and then every
      // campaign of that doctor is the employee's too
      `SELECT DISTINCT c.id, c.name, c.service_id AS serviceId, s.name AS serviceName
         FROM user_doctors ud
         JOIN campaigns c ON c.company_id = ud.company_id
                         AND (c.id = ud.campaign_id OR (ud.campaign_id IS NULL AND ud.doctor_id IS NOT NULL AND c.doctor_id = ud.doctor_id))
         LEFT JOIN services s ON s.company_id = c.company_id AND s.id = c.service_id
        WHERE ud.company_id = ? AND ud.user_id = ?
        ORDER BY c.id DESC`,
      [companyId, userId],
    );
    return rows.map((r) => ({ id: Number(r.id), name: r.name, serviceId: r.serviceId == null ? null : Number(r.serviceId), serviceName: r.serviceName ?? null }));
  }

  async campaigns(companyId: string, userId: string) {
    return { campaigns: await this.myCampaigns(companyId, userId) };
  }

  /**
   * Where a rep may add a lead by hand (the person's rule 2027-01-01): any campaign and any active doctor of the company,
   * linked to the rep or not. `mine` marks the rep's own campaigns, which come first. What a rep may pull from the pool
   * still goes by their links only. A stopped doctor's campaign is offered only to the reps linked to it.
   */
  async addTargets(companyId: string, userId: string) {
    const mine = new Set((await this.myCampaigns(companyId, userId)).map((c) => c.id));
    const [campaigns, doctors]: any[][] = await Promise.all([
      this.dataSource.query(
        `SELECT c.id, c.name, c.service_id AS serviceId, s.name AS serviceName, c.doctor_id AS doctorId, d.name AS doctorName, d.active AS doctorActive
           FROM campaigns c
           LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
           LEFT JOIN services s ON s.company_id = c.company_id AND s.id = c.service_id
          WHERE c.company_id = ?
          ORDER BY c.active DESC, c.id DESC`,
        [companyId],
      ),
      this.dataSource.query('SELECT id, name, city FROM doctors WHERE company_id = ? AND active = 1 ORDER BY name', [companyId]),
    ]);
    const num = (v: any) => (v == null ? null : Number(v));
    const open = campaigns
      .map((c) => ({ ...c, id: Number(c.id), mine: mine.has(Number(c.id)) }))
      .filter((c) => c.mine || c.doctorId == null || Number(c.doctorActive))
      .map((c) => ({ id: c.id as number, name: c.name as string, serviceId: num(c.serviceId), serviceName: (c.serviceName ?? null) as string | null, doctorId: num(c.doctorId), doctorName: (c.doctorName ?? null) as string | null, mine: c.mine as boolean }));
    return {
      campaigns: [...open.filter((c) => c.mine), ...open.filter((c) => !c.mine)],
      doctors: doctors.map((d) => ({ id: Number(d.id), name: d.name as string, city: (d.city ?? null) as string | null })),
    };
  }

  async servicesList(companyId: string) {
    const rows = await this.dataSource.getRepository(Service).find({ where: { company_id: companyId, active: true }, order: { id: 'ASC' } });
    return { services: rows.map((s) => ({ id: Number(s.id), name: s.name })) };
  }
}

export { LEAD_GONE_MESSAGE };
