import { DataSource } from 'typeorm';
import { LEADS_PERIOD_HINT } from '../../domain/core/lead-doctor';

export interface DoctorCampaignRow {
  campaignId: number;
  name: string;
  /** The Google Sheets that feed this campaign (their labels), so the doctor sees where the patients came from. */
  sheets: string[];
  leads: number;
  booked: number;
  examined: number;
  noShow: number;
  plans: number;
  won: number;
  /** The company's own statuses on these leads' last call. */
  statuses: { id: number; label: string; color: string | null; count: number }[];
}

/**
 * One doctor's results split by campaign: the leads of each campaign that are this doctor's (its own campaigns, and the
 * leads booked with him from campaigns of several doctors) that arrived in [start, end), and what became of them —
 * booked, examined, no-show, plan started (from the accounts' cases), closed as a success, and the company's statuses.
 */
export async function doctorCampaignBreakdown(ds: DataSource, companyId: string, doctorId: number, start: string, end: string): Promise<DoctorCampaignRow[]> {
  const rows: any[] = await ds.query(
    `SELECT ${LEADS_PERIOD_HINT} c.id, c.name, COUNT(*) AS leads,
            SUM(EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status <> 'cancelled')) AS booked,
            SUM(EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status = 'examined')) AS examined,
            SUM(EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status = 'no_show')) AS noShow,
            SUM(EXISTS (SELECT 1 FROM fin_cases f JOIN bookings b ON b.company_id = f.company_id AND b.id = f.booking_id
                         WHERE f.company_id = l.company_id AND b.lead_id = l.id AND f.plan_started = 1)) AS plans,
            SUM(l.status = 'won') AS won
       FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
      WHERE l.company_id = ? AND COALESCE(l.doctor_id, c.doctor_id) = ? AND l.created_at >= ? AND l.created_at < ?
      GROUP BY c.id, c.name
      ORDER BY leads DESC, c.id DESC`,
    [companyId, doctorId, start, end],
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => Number(r.id));
  const marks = ids.map(() => '?').join(',');
  const statusRows: any[] = await ds.query(
    `SELECT l.campaign_id AS campaignId, s.id, s.label, s.color, s.sort_order AS so, COUNT(*) AS n
       FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
       JOIN lead_statuses s ON s.company_id = l.company_id AND s.id = l.status_id
      WHERE l.company_id = ? AND COALESCE(l.doctor_id, c.doctor_id) = ? AND l.created_at >= ? AND l.created_at < ? AND l.campaign_id IN (${marks})
      GROUP BY l.campaign_id, s.id, s.label, s.color, s.sort_order
      ORDER BY s.sort_order, s.id`,
    [companyId, doctorId, start, end, ...ids],
  );
  const sheetRows: any[] = await ds.query(`SELECT campaign_id AS campaignId, label FROM doctor_sheets WHERE company_id = ? AND campaign_id IN (${marks}) ORDER BY id`, [companyId, ...ids]);
  return rows.map((r) => {
    const id = Number(r.id);
    return {
      campaignId: id,
      name: r.name,
      sheets: sheetRows.filter((s) => Number(s.campaignId) === id).map((s) => s.label),
      leads: Number(r.leads),
      booked: Number(r.booked ?? 0),
      examined: Number(r.examined ?? 0),
      noShow: Number(r.noShow ?? 0),
      plans: Number(r.plans ?? 0),
      won: Number(r.won ?? 0),
      statuses: statusRows.filter((s) => Number(s.campaignId) === id).map((s) => ({ id: Number(s.id), label: s.label, color: s.color ?? null, count: Number(s.n) })),
    };
  });
}
