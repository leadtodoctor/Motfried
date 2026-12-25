import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { callsFloor } from '../../../common/tenant/joined-at';
import { In, IsNull, Repository } from 'typeorm';
import { Lead } from '../../../domain/core/lead.entity';
import { CallLogEntry } from '../../../domain/history/call-log-entry.entity';
import { callPhoneKey, callPhoneTail, phoneMatchSets } from '../../../common/phone/call-phone';
import { extractPhone } from '../../../common/phone/phone';
import { loadCallRetentionDays } from '../lifecycle/call-policy';
import { decodeCursor, encodeCursor } from '../../../common/pagination/cursor';
import { leadDoctor } from '../../../domain/core/lead-doctor';
import { leadForCall } from '../../../domain/core/lead-for-call';

export const CALL_DIRECTIONS = ['outbound', 'inbound', 'missed'];
export const MAX_CALL_DURATION_SECONDS = 6 * 60 * 60;
export const MAX_CALL_LOG_SYNC_ENTRIES = 200;
export const MAX_LEAD_NUMBER_LOOKUP = 500;
/**
 * How far off the server clock a synced entry may be. The call log is self-reported, and a forged entry dated
 * far ahead used to satisfy "a recent connected call" for ever. An hour tolerates the drift of the cheap
 * handsets the reps carry (a phone ten minutes fast had every call refused when this was five minutes) while
 * staying nowhere near the years-ahead forgery the limit exists to stop. Older than two weeks cannot back
 * anything up and is only ever a device with a wrong clock.
 */
export const CALL_LOG_MAX_FUTURE_MS = 60 * 60 * 1000;
export const CALL_LOG_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const isInt = (v: unknown) => Number.isFinite(Number(v));
const cleanText = (value: unknown, max: number): string | null => {
  if (value == null) return null;
  const s = String(value).trim();
  return s ? (s.length > max ? s.slice(0, max) : s) : null;
};

/**
 * The rep's synced phone call log. Everything is scoped by the verified company: a call is only ever linked
 * to a lead of the caller's own company, and `recent` lists only the caller's own calls.
 */
@Injectable()
export class MobileCallLogService {
  private readonly logger = new Logger('CallLogSync');
  constructor(
    @InjectRepository(CallLogEntry) private readonly calls: Repository<CallLogEntry>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
  ) {}

  /**
   * The lead a call on this rep's work line was about, or null. A call on the work line is the lead's whoever
   * holds the lead now; with a person in several versions, the version this rep holds or worked (leadForCall).
   */
  async findLead(companyId: string, userId: string, phoneKey: string): Promise<{ id: number } | null> {
    const id = await leadForCall(this.leads.manager, companyId, userId, phoneKey);
    return id == null ? null : { id };
  }

  /**
   * Who is on the line (app 1.0.148+): the phone asks while a call rings or is placed, and shows the lead's name, its
   * doctor and its campaign over the call. The lead is the one the call will be filed under (findLead), so the screen
   * during the call and the call log afterwards name the same lead. A number that is no lead of the company comes with
   * `addable` (app 1.0.160+): whether it can be added as one, so a hotline or a landline is never offered.
   */
  async caller(companyId: string, userId: string, numberParam: unknown) {
    const key = callPhoneKey(numberParam);
    if (key.length < 7) return { lead: null };
    const found = await this.findLead(companyId, userId, key);
    if (!found) return { lead: null, addable: extractPhone(String(numberParam ?? '')) !== null };
    const lead = await this.leads.findOne({
      where: { id: found.id, company_id: companyId },
      relations: { doctor: true, campaign: { doctor: true } },
    });
    if (!lead) return { lead: null };
    return {
      lead: {
        id: Number(lead.id),
        name: lead.name,
        doctorName: leadDoctor(lead)?.name ?? null,
        campaignName: lead.campaign?.name ?? null,
        mine: lead.owner_user_id === userId,
      },
    };
  }

  /**
   * The stored row this uploaded entry already is. Keyed on the device's own CallLog._ID when sent; without one
   * the (rep, number, start time) key still finds it, but one *row* per matching entry: two genuinely different
   * calls stamped in the same second stay two rows, and a resync of the same window is still idempotent because
   * `consumed` makes the second entry match the second row.
   */
  private async findStored(companyId: string, userId: string, number: string, occurredAt: number, direction: string, deviceCallId: number | null, consumed: Set<number>, byDevice: Map<number, CallLogEntry>) {
    if (deviceCallId != null) {
      // one the batch did not find may have been stored since, by the phone's other upload (the app's and the background's)
      const known = byDevice.get(deviceCallId) ?? (await this.calls.findOne({ where: { company_id: companyId, user_id: userId, device_call_id: deviceCallId } }));
      if (known) return known;
    }
    // A row already carrying a different device id is a different call; an entry that names its id only adopts
    // a row that has none. A build sending no id at all matches whatever is there.
    const rows = await this.calls.find({ where: { company_id: companyId, user_id: userId, phone_number: number, occurred_at: occurredAt as any }, order: { id: 'ASC' } });
    const free = rows.filter((r) => !consumed.has(r.id) && (deviceCallId == null || r.device_call_id == null || r.device_call_id === deviceCallId));
    return free.find((r) => r.direction === direction) || free[0] || null;
  }

  async sync(companyId: string, userId: string, entries: unknown, workLineParam?: unknown) {
    if (!Array.isArray(entries)) throw new BadRequestException('entries لازم تكون مصفوفة');
    // The SIM the rep chose for work. Calls from any other line are the rep's private life: they are not stored, and
    // ones an older build already uploaded (no lead, no recording) are removed below.
    const workLine = cleanText(workLineParam, 100);
    if (entries.length > MAX_CALL_LOG_SYNC_ENTRIES) throw new BadRequestException(`أقصى عدد في المرة الواحدة ${MAX_CALL_LOG_SYNC_ENTRIES}`);

    const now = Date.now();
    // a call to no lead older than the company keeps such calls was deleted on purpose: it does not come back
    const retentionDays = await loadCallRetentionDays(this.calls.manager, companyId);
    const keepAfter = retentionDays > 0 ? now - retentionDays * 86400000 : 0;
    // calls the phone made before this rep joined this company belong to another account or company: never stored here
    const floor = await callsFloor(this.calls.manager, companyId, userId);
    let synced = 0;
    let updated = 0;
    let skipped = 0;
    // Why each refused entry was refused, so "the server threw your calls away" can be diagnosed, not only counted.
    const skippedDetail: { reason: string; occurredAt: number | null }[] = [];
    const consumed = new Set<number>();
    // the phone sends the same window again and again: the calls it already sent are read in one query, not one each,
    // and a number called ten times is looked up once
    const byDevice = new Map<number, CallLogEntry>();
    const sentIds = [...new Set(entries.map((e: any) => Math.floor(Number(e?.deviceCallId))).filter((n) => Number.isSafeInteger(n) && n > 0))];
    if (sentIds.length) for (const c of await this.calls.find({ where: { company_id: companyId, user_id: userId, device_call_id: In(sentIds) } })) byDevice.set(Number(c.device_call_id), c);
    const leadOf = new Map<string, { id: number } | null>();
    const refuse = (reason: string, row: any) => {
      skipped++;
      if (skippedDetail.length < MAX_CALL_LOG_SYNC_ENTRIES) skippedDetail.push({ reason, occurredAt: Number(row?.occurredAt) || null });
    };

    for (const row of entries) {
      // One malformed entry is one skipped row, never a rolled-back batch (the app would resend a poisoned batch for ever).
      try {
        const phoneNumber = callPhoneKey(row?.phoneNumber);
        const direction = CALL_DIRECTIONS.includes(row?.direction) ? row.direction : null;
        const occurredAt = Number(row?.occurredAt);
        if (!phoneNumber || !direction || !Number.isFinite(occurredAt)) { refuse('malformed', row); continue; }
        if (occurredAt > now + CALL_LOG_MAX_FUTURE_MS) { refuse('future', row); continue; }
        if (occurredAt < now - CALL_LOG_MAX_AGE_MS) { refuse('too_old', row); continue; }
        if (floor && occurredAt < floor) { refuse('before_joined', row); continue; }

        const duration = isInt(row.durationSeconds) && row.durationSeconds !== null && Number(row.durationSeconds) >= 0
          ? Math.min(Math.floor(Number(row.durationSeconds)), MAX_CALL_DURATION_SECONDS)
          : 0;
        const cachedName = cleanText(row.cachedName, 200);
        const phoneAccountId = cleanText(row.phoneAccountId, 100);
        const deviceCallId = isInt(row.deviceCallId) && Number(row.deviceCallId) > 0 ? Math.floor(Number(row.deviceCallId)) : null;

        if (!leadOf.has(phoneNumber)) leadOf.set(phoneNumber, await this.findLead(companyId, userId, phoneNumber));
        const lead = leadOf.get(phoneNumber)!;
        // a call on another SIM is kept only when it was to a lead (a CRM interaction, not the rep's private life)
        if (workLine && phoneAccountId && phoneAccountId !== workLine && !lead) { refuse('other_line', row); continue; }
        if (!lead && keepAfter && occurredAt < keepAfter) { refuse('retention', row); continue; }
        const stored = await this.findStored(companyId, userId, phoneNumber, occurredAt, direction, deviceCallId, consumed, byDevice);
        if (stored) {
          consumed.add(stored.id);
          // Last write wins: the device is the source of truth and its later report is its better one. A lead link
          // already made is never dropped by a resync that happens to run while the lead is unassigned.
          const changed =
            stored.direction !== direction || stored.duration_seconds !== duration ||
            (!stored.lead_id && !!lead) || (stored.device_call_id == null && deviceCallId != null);
          if (changed) {
            const change = {
              direction,
              duration_seconds: duration,
              // the name the rep's own phonebook gives a number is kept only for a lead's number, never for private contacts
              cached_name: stored.lead_id || lead ? cachedName ?? stored.cached_name : null,
              phone_account_id: phoneAccountId ?? stored.phone_account_id,
              lead_id: stored.lead_id ?? lead?.id ?? null,
              device_call_id: stored.device_call_id ?? deviceCallId,
            };
            await this.calls.update(stored.id, change);
            // the same call later in the batch is compared with what is stored now
            Object.assign(stored, change);
            if (stored.device_call_id != null) byDevice.set(Number(stored.device_call_id), stored);
            updated++;
          }
          continue;
        }
        const saved = await this.calls.save(
          this.calls.create({
            company_id: companyId, user_id: userId, phone_number: phoneNumber, lead_id: lead?.id ?? null, direction,
            duration_seconds: duration, occurred_at: occurredAt, cached_name: lead ? cachedName : null, phone_account_id: phoneAccountId, device_call_id: deviceCallId,
          }),
        );
        consumed.add(saved.id);
        if (deviceCallId != null) byDevice.set(deviceCallId, saved);
        synced++;
      } catch (e: any) {
        // the first failure of a batch is written down: a whole batch refused is otherwise invisible
        if (!skippedDetail.some((d) => d.reason === 'rejected')) this.logger.warn(`company ${companyId} rep ${userId}: entry refused: ${e?.message ?? e}`);
        refuse('rejected', row);
      }
    }
    if (workLine) {
      try {
        const res: any = await this.calls.query(
          `DELETE e FROM call_log_entries e
            WHERE e.company_id = ? AND e.user_id = ? AND e.lead_id IS NULL AND e.phone_account_id IS NOT NULL AND e.phone_account_id <> ?
              AND NOT EXISTS (SELECT 1 FROM call_recordings r WHERE r.company_id = e.company_id AND r.user_id = e.user_id AND r.device_call_id = e.device_call_id)`,
          [companyId, userId, workLine],
        );
        const purged = Number(res?.affectedRows ?? 0);
        if (purged) this.logger.log(`company ${companyId} rep ${userId}: removed ${purged} private-line calls`);
      } catch (e: any) {
        this.logger.warn(`company ${companyId} rep ${userId}: private-line cleanup failed: ${e?.message ?? e}`);
      }
    }
    // one line per batch, so "the call log page is empty" can be answered from the logs
    const reasons = skippedDetail.reduce<Record<string, number>>((m, d) => ({ ...m, [d.reason]: (m[d.reason] ?? 0) + 1 }), {});
    this.logger.log(`company ${companyId} rep ${userId}: got ${entries.length}, new ${synced}, updated ${updated}, skipped ${skipped}${skipped ? ` ${JSON.stringify(reasons)}` : ''}`);
    return { ok: true, synced, updated, skipped, skippedDetail };
  }

  /**
   * Which of these numbers belong to a lead of the company, each answered in the form it was sent. The app counts only
   * those calls in its own figures (the day's calls, minutes and work hours), so a call with anyone else counts nowhere.
   */
  async leadNumbers(companyId: string, numbersParam: unknown): Promise<{ leads: string[] }> {
    if (!Array.isArray(numbersParam) || numbersParam.length > MAX_LEAD_NUMBER_LOOKUP) throw new BadRequestException(`أرسل قائمة من ${MAX_LEAD_NUMBER_LOOKUP} رقم على الأكثر`);
    const sent = [...new Set(numbersParam.map((n) => String(n ?? '').trim()).filter(Boolean))];
    const { keys, tails } = phoneMatchSets(sent);
    if (!keys.length && !tails.length) return { leads: [] };
    const clauses: string[] = [];
    const args: unknown[] = [companyId];
    if (keys.length) { clauses.push(`phone_key IN (${[...keys, ...keys].map(() => '?').join(',')})`); args.push(...keys, ...keys.map((k) => `+${k}`)); }
    if (tails.length) { clauses.push(`RIGHT(phone_key, 10) IN (${tails.map(() => '?').join(',')})`); args.push(...tails); }
    const rows: { k: string }[] = await this.calls.query(`SELECT DISTINCT phone_key AS k FROM lead_phones WHERE company_id = ? AND (${clauses.join(' OR ')})`, args);
    const foundKeys = new Set(rows.map((r) => String(r.k).replace(/^\+/, '')));
    const foundTails = new Set(rows.map((r) => callPhoneTail(r.k)).filter(Boolean));
    return { leads: sent.filter((n) => foundKeys.has(callPhoneKey(n)) || (callPhoneTail(n) != null && foundTails.has(callPhoneTail(n)))) };
  }

  /**
   * The rep's note on one of their own synced calls (empty text clears it). The call must have reached the server
   * first; the app syncs before it sends a note.
   */
  async setNote(companyId: string, userId: string, deviceCallIdParam: unknown, noteParam: unknown) {
    const deviceCallId = Number(deviceCallIdParam);
    if (!Number.isSafeInteger(deviceCallId) || deviceCallId <= 0) throw new BadRequestException('المكالمة غير معروفة');
    if (noteParam != null && typeof noteParam !== 'string') throw new BadRequestException('الملاحظة يجب أن تكون نصًا');
    const note = cleanText(noteParam, 1000);
    const res = await this.calls.update(
      { company_id: companyId, user_id: userId, device_call_id: deviceCallId },
      { note, note_at: note ? new Date() : null },
    );
    if (!res.affected) throw new BadRequestException('لم تصل هذه المكالمة إلى الخادم بعد، زامن السجل ثم حاول مرة أخرى');
    return { ok: true, note };
  }

  /**
   * Removes calls the rep marked private from the company's log. Only the rep's own calls that matched no lead and
   * carry no recording go: a call to a lead is a CRM interaction and stays. Returns how many went and how many stayed.
   */
  async untrack(companyId: string, userId: string, idsParam: unknown) {
    if (!Array.isArray(idsParam) || idsParam.length > MAX_CALL_LOG_SYNC_ENTRIES) throw new BadRequestException(`أرسل قائمة من ${MAX_CALL_LOG_SYNC_ENTRIES} مكالمة على الأكثر`);
    const ids = [...new Set(idsParam.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
    if (!ids.length) return { ok: true, removed: 0, kept: 0 };
    const marks = ids.map(() => '?').join(',');
    const res: any = await this.calls.query(
      `DELETE e FROM call_log_entries e
        WHERE e.company_id = ? AND e.user_id = ? AND e.device_call_id IN (${marks}) AND e.lead_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM call_recordings r WHERE r.company_id = e.company_id AND r.user_id = e.user_id AND r.device_call_id = e.device_call_id)`,
      [companyId, userId, ...ids],
    );
    const removed = Number(res?.affectedRows ?? 0);
    const [{ c }] = await this.calls.query(`SELECT COUNT(*) AS c FROM call_log_entries WHERE company_id = ? AND user_id = ? AND device_call_id IN (${marks})`, [companyId, userId, ...ids]);
    return { ok: true, removed, kept: Number(c) };
  }

  /** The rep's own persisted call log, newest first, joined to the lead's current name, doctor and campaign. */
  /** [cursorParam] (app 1.0.142+): the next page after the one that returned it (keyset, newest first); null when none. */
  async recent(companyId: string, userId: string, limitParam: unknown, cursorParam?: unknown) {
    const limit = Math.min(Math.max(Number(limitParam) || 30, 1), 100);
    const cursor = decodeCursor(cursorParam);
    const qb = this.calls
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.lead', 'lead')
      .leftJoinAndSelect('lead.doctor', 'ld')
      .leftJoinAndSelect('lead.campaign', 'lc')
      .leftJoinAndSelect('lc.doctor', 'lcd')
      .where('e.company_id = :companyId AND e.user_id = :userId', { companyId, userId })
      // rows an older build uploaded from before the rep joined (another company's calls on the same phone) stay hidden
      .andWhere('e.occurred_at >= :floor', { floor: await callsFloor(this.calls.manager, companyId, userId) });
    if (cursor) qb.andWhere('(e.occurred_at < :cAt OR (e.occurred_at = :cAt AND e.id < :cId))', { cAt: cursor.at, cId: cursor.id });
    const fetched = await qb.orderBy('e.occurred_at', 'DESC').addOrderBy('e.id', 'DESC').limit(limit + 1).getMany();
    const rows = fetched.slice(0, limit);
    const last = rows[rows.length - 1];
    const nextCursor = fetched.length > limit && last ? encodeCursor(last.occurred_at, last.id) : null;
    return {
      nextCursor,
      entries: rows.map((e) => ({
        id: Number(e.id),
        phoneNumber: e.phone_number,
        direction: e.direction,
        durationSeconds: e.duration_seconds,
        occurredAt: e.occurred_at,
        cachedName: e.cached_name,
        phoneAccountId: e.phone_account_id,
        leadId: e.lead_id == null ? null : Number(e.lead_id),
        leadName: e.lead?.name ?? null,
        // app 1.0.148+: which doctor and campaign the call's lead belongs to
        doctorName: leadDoctor(e.lead)?.name ?? null,
        campaignName: e.lead?.campaign?.name ?? null,
        deviceCallId: e.device_call_id,
        note: e.note,
      })),
    };
  }

  /**
   * Re-runs the number match over this company's calls that landed on no lead, for one lead. A call is matched
   * once, when the phone first reports it, yet every number a lead has can be learned afterwards (a second number
   * saved, a client typed in after the call). Called wherever a lead's numbers appear or change; idempotent.
   */
  async attachCallsToLead(companyId: string, leadId: number): Promise<number> {
    const lead = await this.leads.findOne({ where: { id: leadId, company_id: companyId } });
    if (!lead) return 0;
    const { keys, tails } = phoneMatchSets([lead.phone, lead.whatsapp_phone, lead.alt_phone]);
    if (!keys.length && !tails.length) return 0;
    const qb = this.calls.createQueryBuilder().update(CallLogEntry).set({ lead_id: lead.id }).where('company_id = :companyId AND lead_id IS NULL', { companyId });
    const clauses: string[] = [];
    if (keys.length) clauses.push('phone_number IN (:...keys)');
    if (tails.length) clauses.push('RIGHT(phone_number, 10) IN (:...tails)');
    qb.andWhere(`(${clauses.join(' OR ')})`, { keys, tails });
    return (await qb.execute()).affected ?? 0;
  }

  /** Outbound dials of each lead (epoch ms), in one query: they raise the attempt counts the cadence reads. */
  async dialsByLead(companyId: string, leadIds: number[]): Promise<Map<number, number[]>> {
    const map = new Map<number, number[]>();
    if (!leadIds.length) return map;
    const rows = await this.calls.find({ where: { company_id: companyId, lead_id: In(leadIds), direction: 'outbound' }, select: { lead_id: true, occurred_at: true } });
    for (const r of rows) {
      const id = Number(r.lead_id);
      map.set(id, [...(map.get(id) ?? []), Number(r.occurred_at)]);
    }
    return map;
  }

  /** Calls on a lead's story: linked to it, or not linked yet but to one of its numbers (up to 100, newest first). */
  async phoneCallsFor(companyId: string, lead: Lead) {
    const { keys, tails } = phoneMatchSets([lead.phone, lead.whatsapp_phone, lead.alt_phone]);
    const qb = this.calls
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.user', 'm')
      .leftJoinAndSelect('m.user', 'u')
      .where('e.company_id = :companyId', { companyId });
    const unlinked: string[] = [];
    if (keys.length) unlinked.push('e.phone_number IN (:...keys)');
    if (tails.length) unlinked.push('RIGHT(e.phone_number, 10) IN (:...tails)');
    qb.andWhere(unlinked.length ? `(e.lead_id = :leadId OR (e.lead_id IS NULL AND (${unlinked.join(' OR ')})))` : 'e.lead_id = :leadId', { leadId: lead.id, keys, tails });
    return qb.orderBy('e.occurred_at', 'DESC').addOrderBy('e.id', 'DESC').limit(100).getMany();
  }
}

export { IsNull };
