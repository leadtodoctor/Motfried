import { cairoWallStamp, sqlStamp, toInstant } from '../../../common/clock/cairo-clock';
import { Lead } from '../../../domain/core/lead.entity';
import { leadDoctor } from '../../../domain/core/lead-doctor';

/** Statuses with nothing left for the rep to do: a lead in one of these leaves the working list after a week. */
export const TERMINAL_LEAD_STATUSES = ['not_interested', 'unreachable', 'examined', 'no_show', 'won', 'archived'];
/** A finished lead leaves the rep's list at the end of the day it was worked: the call center keeps no lead data past the day. */
export const LEAD_LIST_RECENT_DAYS = 1;
export const HISTORY_PAGE_SIZE_MAX = 200;
/** «سجل الليدز» finds any of the company's leads that came in within this many days, whoever worked them; never older ones. */
export const LEAD_SEARCH_RECENT_DAYS = 30;
export const LEAD_GONE_MESSAGE = 'لم يعد هذا الليد في قائمتك';

/** A MySQL Date as the legacy backend wrote it ('YYYY-MM-DD HH:MM:SS', UTC): what the app's parser expects. */
export const stamp = (d: Date | null | undefined): string | null => (d ? sqlStamp(d) : null);

/** A visit time as Cairo wall time, "2026-11-05 16:30": how the original stored and the app reads appointments. */
export const wallTime = (d: Date | string | null | undefined): string | null => {
  const at = toInstant(d as any);
  return at ? cairoWallStamp(at).slice(0, 16) : null;
};

/** The lead's one live (scheduled) booking, when it has one: what the card shows beside the lead. */
export interface LiveBooking {
  id: number;
  scheduled_for: Date;
  case_name: string | null;
}

/** How a lead entered the system, in the words the app knows ('rep' lets the rep edit the number and delete the lead). */
const WIRE_SOURCES: Record<string, string> = { manual_rep: 'rep', manual_admin: 'admin', upload: 'upload', sheet: 'sheet', public_form: 'public_form' };
export const wireSource = (source: string | null | undefined): string | null => (source ? WIRE_SOURCES[source] ?? source : null);

/**
 * One lead in the shape the legacy backend sent (REP_LEAD_SELECT), which the Android parsers read. `id` is the lead's own
 * integer id (the rebuilt schema keeps integer ids, so the app's contract needs no mapping). Tenant internals (company_id,
 * owner) never go on the wire.
 */
export function toWireLead(l: Lead, outcomeCount: number, booking: LiveBooking | null = null) {
  return {
    id: Number(l.id),
    name: l.name,
    phone: l.phone,
    whatsappPhone: l.whatsapp_phone ?? null,
    status: l.status,
    created_at: stamp(l.created_at),
    claimed_at: stamp(l.claimed_at),
    whatsapp_sent_at: stamp(l.whatsapp_sent_at),
    whatsappCount: l.whatsapp_count ?? 0,
    notes: l.notes ?? null,
    altName: l.alt_name ?? null,
    altPhone: l.alt_phone ?? null,
    clientContactAt: stamp(l.client_contact_at),
    clientContactVia: l.client_contact_via ?? null,
    source: wireSource(l.source),
    doctorId: leadDoctor(l)?.id == null ? null : Number(leadDoctor(l)!.id),
    doctorName: leadDoctor(l)?.name ?? null,
    campaignId: l.campaign_id == null ? null : Number(l.campaign_id),
    // the campaign the lead came from, shown on its card beside the doctor (when the campaign is loaded with the lead)
    campaignName: l.campaign?.name ?? null,
    // the person's registration this lead is (v1, v2…): a later one is a new lead of its own, shown as «v2» on the card
    version: Number(l.version ?? 1),
    // «تم التواصل معه من قبل»: the call center reached this person before (an earlier version, or a rep added them)
    contactedBefore: !!Number(l.contacted_before ?? 0),
    // a lead of a several-doctor campaign gets its doctor at booking: the booking form must then ask for one
    needsDoctor: l.campaign != null && l.campaign.doctor_id == null && l.doctor_id == null,
    serviceName: l.service?.name ?? (l.campaign as { serviceRef?: { name?: string } } | null)?.serviceRef?.name ?? null,
    caseName: booking?.case_name ?? null,
    callCount: outcomeCount,
    activeBookingId: booking ? Number(booking.id) : null,
    activeBookingAt: booking ? wallTime(booking.scheduled_for) : null,
  };
}

/**
 * Yesterday's silent numbers first: on the second day the leads that did not answer the day before
 * come to the top, ahead of the batch that arrived this morning. "Silent and still owed a call today"
 * is the test. Stable: inside each band the list keeps its newest-first order.
 */
/**
 * Whether a held lead belongs on the work tab now: still being chased and the call policy asks for a call, the
 * WhatsApp message or the close today. A lead that answered, or a silent one whose calls today are used up, waits in the
 * drafts until the policy brings it back.
 */
export const WORK_NOW_ACTIONS = ['call', 'whatsapp', 'close'];
export function isWorkNow(l: { nextAction: { action: string } | null }): boolean {
  return !!l.nextAction && WORK_NOW_ACTIONS.includes(l.nextAction.action);
}

/** A silent lead whose calls today are used up: off the app's list until the next day's pull brings it back. */
export function isDoneForToday(l: { nextAction: { action: string } | null }): boolean {
  return l.nextAction?.action === 'wait_tomorrow';
}

export function orderForCalling<T extends { status: string; attemptsToday: number; nextAction: { action: string } | null }>(leads: T[]): T[] {
  const owedFirst = (l: T) => (l.status === 'no_answer' && l.attemptsToday === 0 && l.nextAction?.action === 'call' ? 0 : 1);
  return leads
    .map((lead, index) => ({ lead, index }))
    .sort((a, b) => owedFirst(a.lead) - owedFirst(b.lead) || a.index - b.index)
    .map((e) => e.lead);
}

/** A phone-call-log row as the activity timeline shows it. */
export const CALL_DIRECTION_LABELS: Record<string, string> = { outbound: 'صادرة', inbound: 'واردة', missed: 'فايتة' };

export function toWirePhoneCall(row: { id?: string | number; phoneNumber?: string; direction: string; durationSeconds: number; occurredAt: number; repName?: string | null; leadId?: unknown }) {
  return {
    id: row.id,
    phoneNumber: row.phoneNumber,
    direction: row.direction,
    directionLabel: CALL_DIRECTION_LABELS[row.direction] || row.direction,
    durationSeconds: row.durationSeconds,
    occurredAt: row.occurredAt, // epoch milliseconds, as the app reads it with optLong
    repName: row.repName ?? null,
    matched: row.leadId != null,
  };
}
