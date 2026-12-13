import { EntityManager } from 'typeorm';

/**
 * A person who registers again with a number the company already has. The number stays one lead (lead_phones), so the
 * registration is kept in lead_returns and acts on that lead:
 *
 *  - held:     the lead has a booking or a visit (now or before). It stays where it is, so its bookings stay credited
 *              to the doctor they were made with; a line in its notes tells its rep that the person registered again.
 *  - moved:    registered for another doctor: the lead goes to that campaign and back to «new» in the pool, so the call
 *              center calls it for the doctor the person wants now. Its old calls stay in its story.
 *  - reopened: same doctor, and the last registration was REOPEN_AFTER_DAYS ago or more: back to «new» in the pool.
 *  - repeat:   same doctor within those days (a double submit, a second ad): recorded and counted, nothing else.
 *
 * Every kind counts on the dashboard and the doctor's report as «رجع سجّل» for the doctor registered for, on the day of
 * the registration, so those numbers sit close to the ad platform's own count of form fills.
 */
export const REOPEN_AFTER_DAYS = 30;
/** On a sheet's first read with this feature, rows older than this are history: counted, but their leads untouched. */
export const FIRST_READ_ACTS_ON_DAYS = 3;

/** `seen` marks a row found on a sheet's first read with no date to place it: never counted, only not read again. */
export type ReturnAction = 'held' | 'moved' | 'reopened' | 'repeat' | 'seen';
/** The actions that count as a registration on the dashboard and the reports. */
export const COUNTED_RETURNS = ['held', 'moved', 'reopened', 'repeat'];

export interface ReturnInput {
  companyId: string;
  leadId: number;
  campaignId: number;
  /** The doctor registered for (the sheet's or the campaign's); null for a campaign of several doctors. */
  doctorId: number | null;
  serviceId: number | null;
  source: 'sheet' | 'public_form';
  sheetId?: number | null;
  /** Identifies the registration across reads (a sheet row); a key already kept is skipped. */
  sourceKey?: string | null;
  registeredAt: Date;
  /** Record and count only, never touch the lead. */
  recordOnly?: boolean;
  /** Remember the row only (not counted, lead untouched). */
  seenOnly?: boolean;
  /** Who registered, for the line in the lead's notes. */
  campaignName?: string | null;
  doctorName?: string | null;
}

const DAY_MS = 24 * 3600 * 1000;
const stamp = (d: Date) => d.toISOString().slice(0, 23).replace('T', ' ');
const cairoDate = (d: Date) => new Date(d.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v).replace(' ', 'T') + (String(v).endsWith('Z') ? '' : 'Z')));

/** Keeps one repeat registration and applies it to the lead. Returns null when that registration was already kept. */
export async function recordReturn(em: Pick<EntityManager, 'query'>, r: ReturnInput): Promise<ReturnAction | null> {
  if (r.sourceKey) {
    const [seen] = await em.query('SELECT 1 AS x FROM lead_returns WHERE company_id = ? AND source_key = ? LIMIT 1', [r.companyId, r.sourceKey]);
    if (seen) return null;
  }
  const [l] = await em.query(
    `SELECT l.id, l.status, l.campaign_id AS campaignId, l.doctor_id AS leadDoctor, c.doctor_id AS campaignDoctor, l.owner_user_id AS owner, l.created_at AS createdAt,
            (SELECT MAX(x.registered_at) FROM lead_returns x WHERE x.company_id = l.company_id AND x.lead_id = l.id) AS lastReturn,
            EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id) AS hasBooking
       FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
      WHERE l.company_id = ? AND l.id = ? FOR UPDATE`,
    [r.companyId, r.leadId],
  );
  if (!l) return null;
  const curDoctor = l.leadDoctor != null ? Number(l.leadDoctor) : l.campaignDoctor != null ? Number(l.campaignDoctor) : null;
  const otherDoctor = r.doctorId != null ? r.doctorId !== curDoctor : r.campaignId !== Number(l.campaignId);
  const last = Math.max(toDate(l.createdAt).getTime(), l.lastReturn ? toDate(l.lastReturn).getTime() : 0);
  const stale = r.registeredAt.getTime() - last >= REOPEN_AFTER_DAYS * DAY_MS;

  let action: ReturnAction;
  if (r.seenOnly) action = 'seen';
  else if (r.recordOnly || l.status === 'archived') action = 'repeat';
  else if (Number(l.hasBooking) || ['booked', 'examined'].includes(l.status)) action = otherDoctor || stale ? 'held' : 'repeat';
  else if (otherDoctor) action = 'moved';
  else if (stale) action = 'reopened';
  else action = 'repeat';

  try {
    await em.query(
      `INSERT INTO lead_returns (company_id, lead_id, campaign_id, doctor_id, source, sheet_id, source_key, action, prev_campaign_id, prev_doctor_id, prev_status, registered_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [r.companyId, r.leadId, r.campaignId, r.doctorId, r.source, r.sheetId ?? null, r.sourceKey ?? null, action, Number(l.campaignId), curDoctor, l.status, stamp(r.registeredAt)],
    );
  } catch (e: any) {
    if (e?.code === 'ER_DUP_ENTRY' || e?.errno === 1062) return null; // another read kept it first
    throw e;
  }

  const who = [r.campaignName ? `«${r.campaignName}»` : null, r.doctorName].filter(Boolean).join(' - ');
  const day = cairoDate(r.registeredAt);
  if (action === 'moved' || action === 'reopened') {
    // the campaign's own doctor needs no doctor on the lead; a campaign of several doctors keeps the one registered for
    const [c] = await em.query('SELECT doctor_id AS doctorId FROM campaigns WHERE company_id = ? AND id = ?', [r.companyId, r.campaignId]);
    const leadDoctor = c?.doctorId != null && Number(c.doctorId) === r.doctorId ? null : r.doctorId;
    const line = action === 'moved' ? `رجع سجّل ${day} لـ ${who || 'حملة أخرى'}، فاتنقل وبقى «جديد» من غير موظف` : `رجع سجّل ${day} لنفس الدكتور بعد أكتر من ${REOPEN_AFTER_DAYS} يوم، فرجع «جديد»`;
    await em.query(
      `UPDATE leads SET campaign_id = ?, doctor_id = ?, service_id = COALESCE(?, service_id), status = 'new', status_id = NULL,
              owner_user_id = NULL, claimed_at = NULL, first_claimed_at = NULL, whatsapp_sent_at = NULL,
              notes = CONCAT_WS('\n', NULLIF(notes, ''), ?)
        WHERE company_id = ? AND id = ?`,
      [r.campaignId, leadDoctor, r.serviceId, line, r.companyId, r.leadId],
    );
    if (l.owner) {
      await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,NULL,?,0)', [r.companyId, r.leadId, l.owner, 'reregistered']);
    }
  } else if (action === 'held') {
    const line = `رجع سجّل ${day} لـ ${who || 'حملة أخرى'} (فضل مكانه لأن عليه حجز)`;
    await em.query(`UPDATE leads SET notes = CONCAT_WS('\n', NULLIF(notes, ''), ?) WHERE company_id = ? AND id = ?`, [line, r.companyId, r.leadId]);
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
