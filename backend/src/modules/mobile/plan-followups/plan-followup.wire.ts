/** One examined client as the Android app reads it (PlanFollowUpCase in ApiClient.kt). */
export interface PlanFollowupCaseWire {
  caseId: number;
  caseName: string | null;
  phone: string | null;
  /** Every number the case carries, clean. */
  phones: string[];
  clinicName: string | null;
  /** What was booked («تقويم», «زراعة»…): the booking's service, else the lead's. */
  serviceName: string | null;
  visitDay: string;
  daysSinceVisit: number | null;
  /** "pending", "started" or "closed". */
  state: string;
  /** The day the next ring is due, 'YYYY-MM-DD'. */
  nextOn: string | null;
  due: boolean;
  tries: number;
  maxTries: number;
  lastOutcomeLabel: string | null;
  lastNote: string | null;
  /** Every note written on the case, with a ring or on its own, newest first. */
  notes: { note: string; byName: string | null; day: string | null; outcomeLabel: string | null }[];
  lastAt: string | null;
  /** Days since the last ring, note or the visit; [stale] from a week on. */
  daysSinceContact: number | null;
  stale: boolean;
  leadId: number | null;
  planStartedOn: string | null;
  closedReasonLabel: string | null;
}

/** The fields of a shaped case the app reads, and nothing of the dashboard's. */
export function toPlanWire(c: Record<string, any> | null | undefined): PlanFollowupCaseWire | null {
  if (!c) return null;
  return {
    caseId: c.caseId,
    caseName: c.caseName ?? null,
    phone: c.phone ?? null,
    phones: c.phones ?? [],
    clinicName: c.clinicName ?? null,
    serviceName: c.serviceName ?? null,
    visitDay: c.visitDay,
    daysSinceVisit: c.daysSinceVisit ?? null,
    state: c.state,
    nextOn: c.nextOn ?? null,
    due: Boolean(c.due),
    tries: c.tries ?? 0,
    maxTries: c.maxTries,
    lastOutcomeLabel: c.lastOutcomeLabel ?? null,
    lastNote: c.lastNote ?? null,
    notes: (c.notes ?? []).map((n: Record<string, any>) => ({ note: n.note, byName: n.byName ?? null, day: n.day ?? null, outcomeLabel: n.outcomeLabel ?? null })),
    lastAt: c.lastAt ?? null,
    daysSinceContact: c.daysSinceContact ?? null,
    stale: Boolean(c.stale),
    leadId: c.leadId ?? null,
    planStartedOn: c.planStartedOn ?? null,
    closedReasonLabel: c.closedReasonLabel ?? null,
  };
}
