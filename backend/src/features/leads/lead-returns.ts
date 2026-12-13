import { EntityManager } from 'typeorm';

/**
 * A person who registers again with a number the company already has. Each such registration is kept in lead_returns, and
 * one that should be called again becomes a lead of its own: the same person's next version (v2, v3…) in the campaign
 * registered for, «new» in that campaign's pool. The earlier versions stay where they are, with their reps, calls and
 * bookings, so the call center sees both and which campaign each came from (the person's rule 2026-12-13).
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
  v: { companyId: string; fromLeadId: number; campaignId: number; doctorId: number | null; serviceId: number | null; source: 'sheet' | 'public_form'; sheetId?: number | null; sheetRow?: number | null; registeredAt: Date; name?: string | null; note?: string | null; campaignName?: string | null },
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
  const line = `v${version}: سجّل مجددًا بتاريخ ${cairoDate(v.registeredAt)}. نسخته السابقة v${Number(l.version ?? 1)} في «${l.campaignName}»`;
  const res: any = await em.query(
    `INSERT INTO leads (company_id, campaign_id, doctor_id, service_id, name, phone, whatsapp_phone, alt_phone, status, source, source_sheet_id, source_sheet_row, notes, version, root_lead_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,'new',?,?,?,?,?,?,?)`,
    [
      v.companyId, v.campaignId, leadDoctor, v.serviceId ?? (c?.serviceId != null ? Number(c.serviceId) : null), (v.name || l.name || '').slice(0, 255), l.phone, l.whatsapp, l.altPhone,
      v.source, v.sheetId ?? null, v.sheetRow ?? null, [line, v.note].filter(Boolean).join('\n'), version, root, stamp(v.registeredAt),
    ],
  );
  const id = Number(res.insertId);
  await em.query('UPDATE lead_phones SET lead_id = ? WHERE company_id = ? AND lead_id = ?', [id, v.companyId, v.fromLeadId]);
  return id;
}

/** Keeps one repeat registration and applies it. Returns null when that registration was already kept. */
export async function recordReturn(em: Pick<EntityManager, 'query'>, r: ReturnInput): Promise<ReturnAction | null> {
  if (r.sourceKey) {
    const [seen] = await em.query('SELECT 1 AS x FROM lead_returns WHERE company_id = ? AND source_key = ? LIMIT 1', [r.companyId, r.sourceKey]);
    if (seen) return null;
  }
  const [l] = await em.query(
    `SELECT l.id, l.status, l.campaign_id AS campaignId, l.doctor_id AS leadDoctor, c.doctor_id AS campaignDoctor, l.created_at AS createdAt,
            (SELECT MAX(x.registered_at) FROM lead_returns x WHERE x.company_id = l.company_id AND x.lead_id = l.id) AS lastReturn,
            EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id) AS hasBooking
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
    newLead = await makeVersion(em, {
      companyId: r.companyId, fromLeadId: r.leadId, campaignId: r.campaignId, doctorId: r.doctorId, serviceId: r.serviceId, source: r.source,
      sheetId: r.sheetId, sheetRow: r.sheetRow, registeredAt: r.registeredAt, name: r.name, note: r.note, campaignName: r.campaignName,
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
