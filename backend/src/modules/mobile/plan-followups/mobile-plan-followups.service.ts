import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDay } from '../../../common/clock/cairo-clock';
import { MAX_TRIES, REP_TABS, STALE_AFTER_DAYS } from '../../../features/plan-followup/plan-followup.logic';
import { PlanFollowupService } from '../../../features/plan-followup/plan-followup.service';
import { EvidenceService } from '../evidence/evidence.service';
import { toPlanWire } from './plan-followup.wire';

const ZERO = { pending: 0, due: 0, started: 0, closed: 0 };
/**
 * The whole of a rep's list, not its first 300, and the whole of a search's results: the app turns the order and counts
 * its filters over what it is given, so a client left out would be missing from every order, the oldest visits included.
 */
const LIST_LIMIT = 3000;

/**
 * After the visit, for the rep's phone: the examined clients who have not started the plan, one ring to such a client,
 * and "started" said outright. The rows are the accounts' cases (see features/plan-followup); a company whose industry
 * does not use the chase gets empty lists.
 */
@Injectable()
export class MobilePlanFollowupsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly plan: PlanFollowupService,
    private readonly evidence: EvidenceService,
  ) {}

  async list(companyId: string, userId: string, tabRaw: string, qRaw: string) {
    const tab = (REP_TABS as readonly string[]).includes(String(tabRaw)) ? String(tabRaw) : 'pending';
    const q = String(qRaw ?? '').trim();
    if (!(await this.plan.enabled(companyId))) return { tab, q, cases: [], counts: ZERO, maxTries: MAX_TRIES };
    await this.plan.finance.syncCases(companyId);
    const today = cairoDay();
    return {
      tab, q,
      cases: (q ? await this.plan.searchForRep(companyId, userId, q, today, LIST_LIMIT) : await this.plan.listForRep(companyId, userId, tab, today, LIST_LIMIT)).map(toPlanWire),
      counts: await this.plan.countsForRep(companyId, userId, today),
      maxTries: MAX_TRIES,
    };
  }

  /** The morning-notification and tab numbers the todo counts carry. */
  async todoCounts(companyId: string, userId: string) {
    if (!(await this.plan.enabled(companyId))) return { due: 0, pending: 0 };
    const c = await this.plan.countsForRep(companyId, userId);
    return { due: c.due, pending: c.pending };
  }

  /**
   * One ring. "هيبدأ", "بدأ الخطة" and "مش هيكمل" say the client answered, so they need what every such claim needs: a
   * connected call to one of the client's numbers in the last day, or the rep's word that the client wrote, with the reason.
   */
  async outcome(companyId: string, userId: string, caseId: number, body: Record<string, any>) {
    await this.plan.assertEnabled(companyId);
    const checked = await this.plan.checkOutcome(companyId, caseId, userId, body ?? {});
    const written = this.evidence.written(body);
    if (written.error) throw new BadRequestException(written.error);
    let evidence = 'manual';
    if (checked.guarded) {
      const phones: unknown[] = [...checked.case.phones];
      if (checked.case.leadId) {
        const [lead] = await this.ds.query('SELECT phone, whatsapp_phone, alt_phone FROM leads WHERE company_id = ? AND id = ?', [companyId, checked.case.leadId]);
        if (lead) phones.push(lead.phone, lead.whatsapp_phone, lead.alt_phone);
      }
      if (await this.evidence.hasRecentConnectedCall(companyId, userId, phones)) evidence = 'call';
      else if (written.via) evidence = written.via;
      else if (!(await this.evidence.isUnrestricted(companyId, userId))) this.evidence.refuse();
    }
    if (written.via && evidence === written.via) checked.note = [checked.note, `رد مكتوب: ${written.note}`].filter(Boolean).join(' — ').slice(0, 600);
    const result = await this.plan.recordOutcome(companyId, checked, userId, evidence);
    return { case: toPlanWire(result.case), counts: await this.plan.countsForRep(companyId, userId) };
  }

  /** The open cases with no word for [STALE_AFTER_DAYS] days, newest silence last; the phone notifies each once. */
  async stale(companyId: string, userId: string) {
    if (!(await this.plan.enabled(companyId))) return { afterDays: STALE_AFTER_DAYS, cases: [] };
    await this.plan.finance.syncCases(companyId);
    const cases = await this.plan.staleForRep(companyId, userId);
    return {
      afterDays: STALE_AFTER_DAYS,
      cases: cases.map((c) => ({ caseId: c.caseId, caseName: c.caseName ?? null, leadId: c.leadId ?? null, clinicName: c.clinicName ?? null, lastContactDay: c.lastContactDay, daysSinceContact: c.daysSinceContact })),
    };
  }

  async reminded(companyId: string, userId: string, caseIds: unknown) {
    if (!(await this.plan.enabled(companyId))) return { ok: true, marked: 0 };
    return this.plan.markReminded(companyId, userId, caseIds);
  }

  /** A note on one of the rep's cases, from the card or after a call: no try spent, no date moved. */
  async note(companyId: string, userId: string, caseId: number, text: unknown) {
    await this.plan.assertEnabled(companyId);
    const result = await this.plan.addNote(companyId, caseId, userId, text, { forUserId: userId });
    return { case: toPlanWire(result.case), counts: await this.plan.countsForRep(companyId, userId) };
  }

  /** "بدأت الخطة" / back to "مركّبش", said outright: the case must be the rep's - chased by them, or credited to them. */
  async started(companyId: string, userId: string, caseId: number, started: unknown) {
    await this.plan.assertEnabled(companyId);
    if (typeof started !== 'boolean') throw new BadRequestException('started لازم يكون true أو false');
    const result = await this.plan.setPlanStarted(companyId, caseId, started, userId, { forUserId: userId });
    return { case: toPlanWire(result.case), counts: await this.plan.countsForRep(companyId, userId) };
  }
}
