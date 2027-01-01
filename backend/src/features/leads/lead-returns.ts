import { EntityManager } from 'typeorm';
import { cairoWallStamp } from '../../common/clock/cairo-clock';

/**
 * A person who registers again with a number the company already has. Each such registration is kept in lead_returns, and
 * one that should be called again becomes a lead of its own: the same person's next version (v2, v3…) in the campaign
 * registered for, «new» in that campaign's pool. The earlier versions stay where they are, with their reps, calls and
 * bookings, so the call center sees both and which campaign each came from (the person's rule 2026-12-13).
 *
 * A new version is a new lead in everything: nobody's, pulled from the pool in its turn, with its own attempts. It is
 * never handed to a rep who held an earlier version, booked or not (the person's rule 2026-12-23, in place of the ones of
 * 2026-12-20); its note and the warning on it say the client is booked or registered elsewhere. Only a version a rep adds
 * by hand is that rep's from the start (repAddExisting).
 *
 *  - version:  registered in another campaign; or in the same campaign when the latest version has a booking, a visit or
 *              a closed outcome, or was registered REOPEN_AFTER_DAYS ago or more. A new lead is made: version + 1.
 *  - repeat:   the same campaign while its latest version is still open and recent (a double submit, a second ad):
 *              recorded and counted, nothing else.
 *
 * The person's numbers (lead_phones) move to the newest version, so the next registration, the phone's call log and a
 * search by number find the one being worked now. `moved`, `reopened` and `held` are the kinds written before versions.
 *
 * The dashboard and the doctor's report count a version above 1 and a repeat as «مسترجع» for the doctor registered for,
 * on the day of the registration, so those numbers sit close to the ad platform's own count of form fills.
 */
export const REOPEN_AFTER_DAYS = 30;
/** On a sheet's first read with this feature, rows older than this are history: counted, but no lead is made. */
export const FIRST_READ_ACTS_ON_DAYS = 3;

/** `seen` marks a row found on a sheet's first read with no date to place it: never counted, only not read again. */
export type ReturnAction = 'version' | 'repeat' | 'seen' | 'held' | 'moved' | 'reopened';
/** The kept registrations that count as «مسترجع». A `version`'s lead (version > 1) is not counted again as a new lead. */
export const COUNTED_RETURNS = ['version', 'repeat', 'held', 'moved', 'reopened'];
/** Outcomes after which the same campaign's registration starts a new version. */
const CLOSED = ['booked', 'examined', 'no_show', 'not_interested', 'unreachable', 'won'];

export interface ReturnInput {
  companyId: string;
  leadId: number;
  campaignId: number;
  /** The doctor registered for (the sheet's or the campaign's); null for a campaign of several doctors. */
  doctorId: number | null;
  serviceId: number | null;
  source: 'sheet' | 'public_form';
  sheetId?: number | null;
  /** The sheet row of this registration: where the new version's state is written back. */
  sheetRow?: number | null;
  /** Identifies the registration across reads (a sheet row); a key already kept is skipped. */
  sourceKey?: string | null;
  registeredAt: Date;
  /** Record and count only, never make a lead. */
  recordOnly?: boolean;
  /** Remember the row only (not counted, no lead). */
  seenOnly?: boolean;
  /** The name and note given this time (a form); the earlier version's name otherwise. */
  name?: string | null;
  note?: string | null;
  /** Where the person registered, for the new version's note. */
  campaignName?: string | null;
  doctorName?: string | null;
}

const DAY_MS = 24 * 3600 * 1000;
const stamp = (d: Date) => d.toISOString().slice(0, 23).replace('T', ' ');
const cairoDate = (d: Date) => new Date(d.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v).replace(' ', 'T') + (String(v).endsWith('Z') ? '' : 'Z')));

/**
 * Makes the person's next version in `campaignId`, takes their numbers over from `fromLeadId` and returns its id. Shared
 * by a live registration and the one-off rewrite of the registrations kept before versions.
 */
export async function makeVersion(
  em: Pick<EntityManager, 'query'>,
  v: {
    companyId: string; fromLeadId: number; campaignId: number; doctorId: number | null; serviceId: number | null; source: 'sheet' | 'public_form' | 'manual_rep';
    sheetId?: number | null; sheetRow?: number | null; registeredAt: Date; name?: string | null; note?: string | null; campaignName?: string | null;
    /** The rep who added the person by hand: the new version is theirs from the start (they reached the person). */
    ownerUserId?: string | null;
  },
): Promise<number> {
  const [l] = await em.query(
    `SELECT l.id, l.name, l.phone, l.whatsapp_phone AS whatsapp, l.alt_phone AS altPhone, l.version, COALESCE(l.root_lead_id, l.id) AS root, c.name AS campaignName
       FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id WHERE l.company_id = ? AND l.id = ?`,
    [v.companyId, v.fromLeadId],
  );
  const root = Number(l.root);
  const [m] = await em.query('SELECT MAX(version) AS n FROM leads WHERE company_id = ? AND (id = ? OR root_lead_id = ?)', [v.companyId, root, root]);
  const version = Math.max(Number(m?.n ?? 1), Number(l.version ?? 1)) + 1;
  // the campaign's own doctor needs no doctor on the lead; a campaign of several doctors keeps the one registered for
  const [c] = await em.query('SELECT doctor_id AS doctorId, service_id AS serviceId FROM campaigns WHERE company_id = ? AND id = ?', [v.companyId, v.campaignId]);
  const leadDoctor = c?.doctorId != null && Number(c.doctorId) === v.doctorId ? null : v.doctorId;
  const via = v.source === 'manual_rep' ? 'أضافه الكول سنتر' : v.source === 'public_form' ? 'سجّل من لينك الطبيب' : 'سجّل من الشيت';
  const line = `v${version}: ${via} بتاريخ ${cairoDate(v.registeredAt)}. نسخته السابقة v${Number(l.version ?? 1)} في «${l.campaignName}»`;
  // «تم التواصل معه من قبل»: a rep reached the person (this add, or a call on any earlier version)
  const [talked] = v.ownerUserId
    ? [{ x: 1 }]
    : await em.query(
        "SELECT 1 AS x FROM call_results cr JOIN leads p ON p.company_id = cr.company_id AND p.id = cr.lead_id WHERE cr.company_id = ? AND cr.kind = 'lead' AND (p.id = ? OR p.root_lead_id = ?) LIMIT 1",
        [v.companyId, root, root],
      );
  const owned = v.ownerUserId ? stamp(new Date()) : null;
  const res: any = await em.query(
    `INSERT INTO leads (company_id, campaign_id, doctor_id, service_id, name, phone, whatsapp_phone, alt_phone, status, source, source_sheet_id, source_sheet_row, notes, version, root_lead_id, contacted_before,
                        owner_user_id, claimed_at, first_claimed_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,'new',?,?,?,?,?,?,?,?,?,?,?)`,
    [
      v.companyId, v.campaignId, leadDoctor, v.serviceId ?? (c?.serviceId != null ? Number(c.serviceId) : null), (v.name || l.name || '').slice(0, 255), l.phone, l.whatsapp, l.altPhone,
      v.source, v.sheetId ?? null, v.sheetRow ?? null, [line, v.note].filter(Boolean).join('\n'), version, root, talked ? 1 : 0,
      v.ownerUserId ?? null, owned, owned, stamp(v.registeredAt),
    ],
  );
  const id = Number(res.insertId);
  await em.query('UPDATE lead_phones SET lead_id = ? WHERE company_id = ? AND lead_id = ?', [id, v.companyId, v.fromLeadId]);
  return id;
}

/** Cairo wall time "2026-12-20 05:00" of a stored instant. */
const wallStamp = (d: Date) => cairoWallStamp(d).slice(0, 16);
const marks = (xs: unknown[]) => xs.map(() => '?').join(',');

/** When the person's live (scheduled) booking is, on any of their versions. Null when nothing is booked. */
async function liveBookingAt(em: Pick<EntityManager, 'query'>, companyId: string, root: number): Promise<Date | null> {
  const [b] = await em.query(
    `SELECT b.scheduled_for AS at
       FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
      WHERE b.company_id = ? AND b.status = 'scheduled' AND (l.id = ? OR l.root_lead_id = ?)
      ORDER BY b.scheduled_for DESC LIMIT 1`,
    [companyId, root, root],
  );
  return b ? toDate(b.at) : null;
}

/** Fallback words for a status in the «also registered» line (lead-returns is below the reports that hold the company's words). */
const STATUS_WORDS: Record<string, string> = {
  new: 'جديد', no_answer: 'لم يرد', very_interested: 'مهتم جداً', interested: 'مهتم', not_interested: 'غير مهتم', follow_up: 'متابعة لاحقة',
  booked: 'تم الحجز', examined: 'تم الكشف', no_show: 'لم يحضر', unreachable: 'مغلق - لا يرد', won: 'تم',
};

export interface RepeatInfo {
  /** How many times the person registered in this lead's campaign up to it (versions and repeats). */
  registrations: number;
  /** The live booking on another of the person's versions. */
  bookedAt: Date | null;
  /** The person's versions in other campaigns: «فلان · حملة … (مع فلانة، مهتم)». */
  alsoIn: string[];
}

/**
 * For each lead of a person who registered more than once: how many times they registered in that lead's campaign up to
 * it, their live booking on another version, and their versions in other campaigns (another doctor's ad). What the
 * dashboard and the app show as «سجّل للمرة الثانية في هذه الحملة · محجوز بالفعل · مسجّل أيضًا مع د …»: the client
 * registered again, the system did not duplicate them.
 */
export async function repeatInfo(
  em: Pick<EntityManager, 'query'>,
  companyId: string,
  leads: { id: number; version: number; root_lead_id: number | null; campaign_id: number | null }[],
): Promise<Map<number, RepeatInfo>> {
  const out = new Map<number, RepeatInfo>();
  if (!leads.length) return out;
  const rootOf = (l: { id: number; root_lead_id: number | null }) => Number(l.root_lead_id ?? l.id);
  // most clients registered once: the ones with a later version are found first, and only their versions are read
  const all = [...new Set(leads.map(rootOf))];
  const roots = (await em.query(`SELECT DISTINCT root_lead_id AS root FROM leads WHERE company_id = ? AND root_lead_id IN (${marks(all)})`, [companyId, ...all])).map((x: any) => Number(x.root));
  if (!roots.length) return out;
  const chain: { id: number; version: number; campaignId: number; root: number; status: string; campaign: string; doctor: string | null; rep: string | null; moved: boolean }[] = (
    await em.query(
      `SELECT l.id, l.version, l.campaign_id AS campaignId, COALESCE(l.root_lead_id, l.id) AS root, l.status, c.name AS campaign, COALESCE(ld.name, cd.name) AS doctor, u.name AS rep,
              EXISTS (SELECT 1 FROM lead_doctor_changes dc WHERE dc.company_id = l.company_id AND dc.new_lead_id = l.id) AS moved
         FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
         LEFT JOIN doctors ld ON ld.company_id = l.company_id AND ld.id = l.doctor_id
         LEFT JOIN doctors cd ON cd.company_id = c.company_id AND cd.id = c.doctor_id
         LEFT JOIN users u ON u.id = l.owner_user_id
        WHERE l.company_id = ? AND (l.id IN (${marks(roots)}) OR l.root_lead_id IN (${marks(roots)}))`,
      [companyId, ...roots, ...roots],
    )
  ).map((x: any) => ({ id: Number(x.id), version: Number(x.version ?? 1), campaignId: Number(x.campaignId), root: Number(x.root), status: x.status, campaign: x.campaign, doctor: x.doctor ?? null, rep: x.rep ?? null, moved: !!Number(x.moved ?? 0) }));
  const byRoot = new Map<number, typeof chain>();
  for (const x of chain) byRoot.set(x.root, [...(byRoot.get(x.root) ?? []), x]);
  const ids = chain.filter((x) => (byRoot.get(x.root)?.length ?? 0) > 1).map((x) => x.id);
  if (!ids.length) return out;
  const repeats = new Map<number, number>();
  for (const x of await em.query(`SELECT lead_id AS id, COUNT(*) AS n FROM lead_returns WHERE company_id = ? AND action = 'repeat' AND lead_id IN (${marks(ids)}) GROUP BY lead_id`, [companyId, ...ids])) {
    repeats.set(Number(x.id), Number(x.n));
  }
  const booked = new Map<number, Date>();
  for (const x of await em.query(`SELECT lead_id AS id, MAX(scheduled_for) AS at FROM bookings WHERE company_id = ? AND status = 'scheduled' AND lead_id IN (${marks(ids)}) GROUP BY lead_id`, [companyId, ...ids])) {
    booked.set(Number(x.id), toDate(x.at));
  }
  for (const l of leads) {
    const mine = byRoot.get(rootOf(l)) ?? [];
    if (mine.length < 2) continue;
    const before = mine.filter((x) => x.campaignId === Number(l.campaign_id) && x.version <= Number(l.version ?? 1));
    // a version made by «تغيير الطبيب» is the rep's move, not the client registering again
    const registrations = before.filter((x) => !x.moved).length + before.reduce((n, x) => n + (repeats.get(x.id) ?? 0), 0);
    const other = mine.filter((x) => x.id !== Number(l.id) && booked.has(x.id)).map((x) => booked.get(x.id)!);
    const bookedAt = other.length ? new Date(Math.max(...other.map((d) => d.getTime()))) : null;
    const alsoIn = mine
      .filter((x) => x.campaignId !== Number(l.campaign_id) && x.status !== 'archived')
      .sort((a, b) => a.version - b.version)
      .map((x) => {
        const who = [x.rep ? `مع ${x.rep}` : 'في المخزون', STATUS_WORDS[x.status] ?? x.status].join('، ');
        return `${x.doctor ? `${x.doctor} · ` : ''}${x.campaign} (${who})`;
      });
    out.set(Number(l.id), { registrations, bookedAt, alsoIn });
  }
  return out;
}

/** Keeps one repeat registration and applies it. Returns null when that registration was already kept. */
export async function recordReturn(em: Pick<EntityManager, 'query'>, r: ReturnInput): Promise<ReturnAction | null> {
  if (r.sourceKey) {
    const [seen] = await em.query('SELECT 1 AS x FROM lead_returns WHERE company_id = ? AND source_key = ? LIMIT 1', [r.companyId, r.sourceKey]);
    if (seen) return null;
  }
  const [l] = await em.query(
    `SELECT l.id, l.status, l.campaign_id AS campaignId, l.doctor_id AS leadDoctor, c.doctor_id AS campaignDoctor, l.created_at AS createdAt, COALESCE(l.root_lead_id, l.id) AS root,
            (SELECT MAX(x.registered_at) FROM lead_returns x WHERE x.company_id = l.company_id AND x.lead_id = l.id) AS lastReturn,
            EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id) AS hasBooking,
            c.name AS campaignName
       FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
      WHERE l.company_id = ? AND l.id = ? FOR UPDATE`,
    [r.companyId, r.leadId],
  );
  if (!l) return null;
  const curDoctor = l.leadDoctor != null ? Number(l.leadDoctor) : l.campaignDoctor != null ? Number(l.campaignDoctor) : null;
  const otherCampaign = r.campaignId !== Number(l.campaignId);
  const last = Math.max(toDate(l.createdAt).getTime(), l.lastReturn ? toDate(l.lastReturn).getTime() : 0);
  const stale = r.registeredAt.getTime() - last >= REOPEN_AFTER_DAYS * DAY_MS;
  const closed = Number(l.hasBooking) > 0 || CLOSED.includes(l.status);

  let action: ReturnAction;
  if (r.seenOnly) action = 'seen';
  else if (r.recordOnly || l.status === 'archived') action = 'repeat';
  else if (otherCampaign || closed || stale) action = 'version';
  else action = 'repeat';

  let newLead: number | null = null;
  if (action === 'version') {
    // whoever pulls it learns from the note that the client is booked already, or registered in another campaign too
    const bookedAt = await liveBookingAt(em, r.companyId, Number(l.root));
    const warn = bookedAt
      ? `تنبيه: سجّل العميل مرة أخرى وهو محجوز بالفعل (${wallStamp(bookedAt)})؛ التكرار من العميل لا من النظام`
      : otherCampaign
        ? `تنبيه: العميل مسجّل أيضًا في «${l.campaignName}»؛ التكرار من العميل لا من النظام`
        : null;
    newLead = await makeVersion(em, {
      companyId: r.companyId, fromLeadId: r.leadId, campaignId: r.campaignId, doctorId: r.doctorId, serviceId: r.serviceId, source: r.source,
      sheetId: r.sheetId, sheetRow: r.sheetRow, registeredAt: r.registeredAt, name: r.name, note: [warn, r.note].filter(Boolean).join('\n') || null,
      campaignName: r.campaignName,
    });
  }
  try {
    await em.query(
      `INSERT INTO lead_returns (company_id, lead_id, campaign_id, doctor_id, source, sheet_id, source_key, action, prev_campaign_id, prev_doctor_id, prev_status, registered_at, new_lead_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [r.companyId, r.leadId, r.campaignId, r.doctorId, r.source, r.sheetId ?? null, r.sourceKey ?? null, action, Number(l.campaignId), curDoctor, l.status, stamp(r.registeredAt), newLead],
    );
  } catch (e: any) {
    // another read kept it first: throwing rolls the new version back with it
    if (e?.code === 'ER_DUP_ENTRY' || e?.errno === 1062) throw Object.assign(new Error('registration already kept'), { alreadyKept: true });
    throw e;
  }
  return action;
}

/** When a sheet row was filled in: the ad platform's `created_time`, or a form's timestamp column. Null when none reads. */
export function rowRegisteredAt(row: Record<string, string>): Date | null {
  for (const k of ['created_time', 'Timestamp', 'timestamp', 'الطابع الزمني', 'created_at', 'Date']) {
    const v = row[k];
    if (!v) continue;
    const t = Date.parse(String(v).trim());
    if (!isNaN(t)) return new Date(t);
  }
  return null;
}

/** A sheet row's identity across reads: the ad platform's lead id, else the number and when it was filled in, else its row. */
export function rowKey(spreadsheet: string, row: Record<string, string>, phone: string, rowNo: number): string {
  const id = String(row.id ?? '').trim();
  if (/^l:\d+$/.test(id) || /^\d{8,}$/.test(id)) return `g:${spreadsheet}:${id}`.slice(0, 191);
  const at = rowRegisteredAt(row);
  return (at ? `g:${spreadsheet}:${phone}:${at.getTime()}` : `g:${spreadsheet}:${phone}:r${rowNo}`).slice(0, 191);
}

/**
 * A rep adds by hand a number the company already has (the person reached them on WhatsApp, say), into any of the company's
 * campaigns. The same rules as a registration, with the rep first in line because they reached the person:
 *  - the same campaign, service and doctor, latest version still open and recent: that lead. Unowned (in the pool, or its rep left) it becomes
 *    the rep's at once; already theirs it is simply opened; with another active rep it stays there (`taken`),
 *    unless the client is being booked now (`forBooking`): then the next version, as below, so the booking is not lost.
 *  - another campaign, another service (the person's rule 2026-12-25), another doctor, or the latest version closed, booked or REOPEN_AFTER_DAYS old: the person's next version, the rep's.
 * `serviceId` is the one the rep picked, null when none was: only a service picked against a known one is another service.
 * `doctorId` is a doctor picked instead of the campaign's own, null when none was; a lead with no doctor yet takes it.
 * Kept in lead_returns (source `rep`), so it counts as «مسترجع» like any return.
 */
export async function repAddExisting(
  em: Pick<EntityManager, 'query'>,
  a: { companyId: string; userId: string; leadId: number; campaignId: number; doctorId?: number | null; serviceId: number | null; name: string; note?: string | null; ownerActive: boolean; forBooking?: boolean },
): Promise<{ action: 'version' | 'claimed' | 'mine' | 'taken'; leadId: number }> {
  const [l] = await em.query(
    `SELECT l.id, l.status, l.campaign_id AS campaignId, l.owner_user_id AS owner, l.doctor_id AS leadDoctor, c.doctor_id AS campaignDoctor, l.created_at AS createdAt,
            COALESCE(l.service_id, c.service_id) AS serviceId,
            (SELECT MAX(x.registered_at) FROM lead_returns x WHERE x.company_id = l.company_id AND x.lead_id = l.id) AS lastReturn,
            EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id) AS hasBooking
       FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
      WHERE l.company_id = ? AND l.id = ? FOR UPDATE`,
    [a.companyId, a.leadId],
  );
  const now = new Date();
  const last = Math.max(toDate(l.createdAt).getTime(), l.lastReturn ? toDate(l.lastReturn).getTime() : 0);
  const stale = now.getTime() - last >= REOPEN_AFTER_DAYS * DAY_MS;
  const closed = Number(l.hasBooking) > 0 || CLOSED.includes(l.status) || l.status === 'archived';
  const otherService = a.serviceId != null && l.serviceId != null && Number(l.serviceId) !== a.serviceId;
  const curDoctor = l.leadDoctor != null ? Number(l.leadDoctor) : l.campaignDoctor != null ? Number(l.campaignDoctor) : null;
  const otherDoctor = a.doctorId != null && curDoctor != null && curDoctor !== a.doctorId;
  const withColleague = !!l.owner && l.owner !== a.userId && a.ownerActive;
  if (Number(l.campaignId) === a.campaignId && !otherService && !otherDoctor && !closed && !stale && !(withColleague && a.forBooking)) {
    if (l.owner === a.userId) return { action: 'mine', leadId: a.leadId };
    if (withColleague) return { action: 'taken', leadId: a.leadId };
    await em.query(
      `UPDATE leads SET owner_user_id = ?, claimed_at = ?, first_claimed_at = COALESCE(first_claimed_at, ?), contacted_before = 1,
              doctor_id = COALESCE(doctor_id, ?), notes = CONCAT_WS('\n', NULLIF(notes, ''), ?) WHERE company_id = ? AND id = ?`,
      [a.userId, stamp(now), stamp(now), curDoctor == null ? a.doctorId ?? null : null, `أضافه الكول سنتر بتاريخ ${cairoDate(now)} بعد تواصل العميل`, a.companyId, a.leadId],
    );
    if (l.owner) {
      await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,?,?,0)', [a.companyId, a.leadId, l.owner, a.userId, 'rep_added']);
    }
    return { action: 'claimed', leadId: a.leadId };
  }
  const [c] = await em.query('SELECT doctor_id AS doctorId FROM campaigns WHERE company_id = ? AND id = ?', [a.companyId, a.campaignId]);
  const doctorId = a.doctorId ?? (c?.doctorId != null ? Number(c.doctorId) : null);
  const newLead = await makeVersion(em, {
    companyId: a.companyId, fromLeadId: a.leadId, campaignId: a.campaignId, doctorId, serviceId: a.serviceId, source: 'manual_rep',
    registeredAt: now, name: a.name, note: a.note, ownerUserId: a.userId,
  });
  await em.query(
    `INSERT INTO lead_returns (company_id, lead_id, campaign_id, doctor_id, source, action, prev_campaign_id, prev_doctor_id, prev_status, registered_at, new_lead_id)
     VALUES (?,?,?,?,'rep','version',?,?,?,?,?)`,
    [a.companyId, a.leadId, a.campaignId, doctorId, Number(l.campaignId), curDoctor, l.status, stamp(now), newLead],
  );
  return { action: 'version', leadId: newLead };
}
