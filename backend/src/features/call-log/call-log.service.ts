import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDateTime, cairoWallStamp } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { liveUser } from '../../common/users/live-user';
import { MAX_EXPORT_ROWS } from '../leads/leads-bulk.service';
import { companyTerms, outcomeLabelsOf } from '../../common/terms/company-wording';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const CALL_LOG_PAGE_MAX = 200;
const KIND_SQL: Record<string, string> = {
  ring: "e.direction = 'outbound' AND e.duration_seconds = 0",
  answered: "e.direction = 'outbound' AND e.duration_seconds > 0",
  inbound: "e.direction = 'inbound'",
  missed: "e.direction = 'missed'",
};
export const CALL_KIND_LABELS: Record<string, string> = { ring: 'رنين دون رد', answered: 'تم الرد', inbound: 'واردة', missed: 'فائتة' };
const callKindOf = (row: { direction: string; durationSeconds: number }) =>
  row.direction === 'outbound' ? (Number(row.durationSeconds) > 0 ? 'answered' : 'ring') : row.direction;

export interface CallLogQuery { from?: string; to?: string; type?: string; repId?: string; q?: string; page?: string; pageSize?: string; match?: string; recording?: string; notes?: string }

const HAS_REC = 'EXISTS (SELECT 1 FROM call_recordings r WHERE r.company_id = e.company_id AND r.user_id = e.user_id AND r.device_call_id = e.device_call_id)';

const SELECT = `
  SELECT e.id, e.occurred_at AS occurredAt, e.direction, e.duration_seconds AS durationSeconds,
         e.phone_number AS phoneNumber, e.cached_name AS cachedName, e.note, e.note_at AS noteAt,
         (SELECT r.id FROM call_recordings r WHERE r.company_id = e.company_id AND r.user_id = e.user_id AND r.device_call_id = e.device_call_id LIMIT 1) AS recordingId,
         e.user_id AS repId, u.name AS repName,
         l.id AS leadId, l.name AS leadName, l.status AS leadStatus, doc.name AS doctorName
  FROM call_log_entries e
  JOIN company_memberships cm ON cm.company_id = e.company_id AND cm.user_id = e.user_id
  JOIN users u ON u.id = e.user_id
  LEFT JOIN leads l ON l.company_id = e.company_id AND l.id = e.lead_id
  LEFT JOIN campaigns camp ON camp.company_id = l.company_id AND camp.id = l.campaign_id
  LEFT JOIN doctors doc ON doc.company_id = camp.company_id AND doc.id = COALESCE(l.doctor_id, camp.doctor_id)`;
/** A call with one of the company's leads: the only calls that count as work. */
const LED = 'e.lead_id IS NOT NULL';
const FROM_ONLY = `FROM call_log_entries e
  JOIN company_memberships cm ON cm.company_id = e.company_id AND cm.user_id = e.user_id
  JOIN users u ON u.id = e.user_id
  LEFT JOIN leads l ON l.company_id = e.company_id AND l.id = e.lead_id`;

/** The team's synced phone call log: who rang whom, for how long, and which calls matched no lead. */
@Injectable()
export class CallLogService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private filter(user: TenantPrincipal, q: CallLogQuery) {
    const today = cairoDay();
    const from = ISO_DATE_RE.test(String(q.from || '')) ? (q.from as string) : today;
    const to = ISO_DATE_RE.test(String(q.to || '')) ? (q.to as string) : from;
    if (to < from) throw new BadRequestException('تاريخ النهاية قبل البداية');
    const kind = String(q.type || '');
    if (kind && !KIND_SQL[kind]) throw new BadRequestException('نوع المكالمة غير معروف');
    const companyId = tenantScope(user) as string;
    // stopped staff (and their calls) are left out of the log, its per-rep table and its rep filter
    const clauses = ['e.company_id = ?', 'e.occurred_at >= ?', 'e.occurred_at < ?', liveUser('u')];
    const params: any[] = [companyId, cairoDateTime(from, '00:00').getTime(), cairoDateTime(addDays(to, 1), '00:00').getTime()];
    if (q.repId) { clauses.push('e.user_id = ?'); params.push(q.repId); }
    if (!hasPermission(user, 'scope.all_teams')) {
      if (user.team_id == null) clauses.push('1 = 0');
      else { clauses.push('cm.team_id = ?'); params.push(user.team_id); }
    }
    if (kind) clauses.push(KIND_SQL[kind]);
    if (q.match === 'matched') clauses.push('e.lead_id IS NOT NULL');
    else if (q.match === 'unmatched') clauses.push('e.lead_id IS NULL');
    else if (q.match) throw new BadRequestException('فلتر الربط غير معروف');
    if (q.recording === 'with') clauses.push(HAS_REC);
    else if (q.recording === 'without') clauses.push(`e.duration_seconds > 0 AND e.direction <> 'missed' AND NOT ${HAS_REC}`);
    else if (q.recording) throw new BadRequestException('فلتر التسجيل غير معروف');
    if (q.notes === 'with') clauses.push('e.note IS NOT NULL');
    const text = String(q.q || '').trim();
    const digits = text.replace(/\D/g, '');
    if (text) {
      const like = `%${text}%`;
      const parts = ['l.name LIKE ?', 'e.cached_name LIKE ?', 'e.note LIKE ?', 'EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = e.company_id AND b.lead_id = l.id AND b.case_name LIKE ?)'];
      const ps: any[] = [like, like, like, like];
      if (digits) { parts.unshift('e.phone_number LIKE ?'); ps.unshift(`%${digits}%`); }
      clauses.push(`(${parts.join(' OR ')})`);
      params.push(...ps);
    }
    return { where: clauses.join(' AND '), params, from, to };
  }

  async list(user: TenantPrincipal, q: CallLogQuery) {
    const f = this.filter(user, q);
    const page = Math.max(1, Math.floor(Number(q.page) || 1));
    const pageSize = Math.min(CALL_LOG_PAGE_MAX, Math.max(1, Math.floor(Number(q.pageSize) || 100)));
    const [t] = await this.ds.query(
      // Calls with a number that is no lead are listed (who rang whom, for how long) but are no work: every figure
      // below counts lead calls only, and the unmatched ones are counted apart.
      `SELECT COUNT(*) AS listed, SUM(${LED} AND e.direction <> 'missed') AS calls,
              SUM(${LED} AND e.direction = 'outbound' AND e.duration_seconds = 0) AS rings,
              SUM(${LED} AND e.direction = 'outbound' AND e.duration_seconds > 0) AS answered,
              SUM(${LED} AND e.direction = 'inbound') AS inbound, SUM(${LED} AND e.direction = 'missed') AS missed,
              SUM(CASE WHEN ${LED} THEN e.duration_seconds ELSE 0 END) AS talkSeconds,
              SUM(e.lead_id IS NULL) AS unmatched, SUM(CASE WHEN e.lead_id IS NULL THEN e.duration_seconds ELSE 0 END) AS unmatchedSeconds
       ${FROM_ONLY} WHERE ${f.where}`,
      f.params,
    );
    // Per-Setter stats, all in whole seconds as the phone reported them. «كل المكالمات» = outgoing + incoming
    // (missed ones are counted apart); «اترد عليه» = an outgoing call with any talk time; the average divides the
    // talk time by the calls that had talk time (outgoing answered + incoming), so rings do not pull it down.
    const byRep: any[] = await this.ds.query(
      `SELECT e.user_id AS repId, u.name AS repName, SUM(e.direction <> 'missed') AS calls,
              SUM(e.direction = 'outbound') AS outbound,
              SUM(e.direction = 'outbound' AND e.duration_seconds > 0) AS answered,
              SUM(e.direction = 'outbound' AND e.duration_seconds = 0) AS rings,
              SUM(e.direction = 'inbound') AS inbound, SUM(e.direction = 'missed') AS missed,
              SUM(CASE WHEN e.direction <> 'missed' THEN e.duration_seconds ELSE 0 END) AS talkSeconds,
              SUM(e.direction <> 'missed' AND e.duration_seconds > 0) AS connected,
              MAX(CASE WHEN e.direction <> 'missed' THEN e.duration_seconds ELSE 0 END) AS longestSeconds,
              COUNT(DISTINCT CASE WHEN e.direction <> 'missed' THEN e.phone_number END) AS distinctNumbers,
              MIN(CASE WHEN e.direction <> 'missed' THEN e.occurred_at END) AS firstCallAt,
              MAX(CASE WHEN e.direction <> 'missed' THEN e.occurred_at END) AS lastCallAt
       ${FROM_ONLY} WHERE ${f.where} AND ${LED} GROUP BY e.user_id, u.name ORDER BY calls DESC`,
      f.params,
    );
    // «آخر رفع من التليفون»: the latest of the last call row the phone uploaded (any day) and the last sync it reported.
    const companyId = tenantScope(user) as string;
    const uploads = new Map<string, number>();
    if (byRep.length) {
      const ids = byRep.map((r) => r.repId);
      const marks = ids.map(() => '?').join(',');
      const [lastRows, devRows]: any[][] = await Promise.all([
        this.ds.query(`SELECT user_id AS repId, MAX(created_at) AS at FROM call_log_entries WHERE company_id = ? AND user_id IN (${marks}) GROUP BY user_id`, [companyId, ...ids]),
        this.ds.query(`SELECT user_id AS repId, last_sync_at AS at FROM device_status WHERE company_id = ? AND user_id IN (${marks})`, [companyId, ...ids]),
      ]);
      const keep = (id: string, at: number) => { if (Number.isFinite(at) && at > 0 && at > (uploads.get(id) ?? 0)) uploads.set(id, at); };
      for (const r of lastRows) if (r.at) keep(r.repId, new Date(r.at).getTime());
      for (const r of devRows) if (r.at != null) keep(r.repId, Number(r.at));
    }
    const rows: any[] = await this.ds.query(`${SELECT} WHERE ${f.where} ORDER BY e.occurred_at DESC, e.id DESC LIMIT ? OFFSET ?`, [...f.params, pageSize, (page - 1) * pageSize]);
    const n = (v: any) => Number(v) || 0;
    return {
      from: f.from, to: f.to, page, pageSize,
      total: n(t.listed),
      totals: { listed: n(t.listed), calls: n(t.calls), rings: n(t.rings), answered: n(t.answered), inbound: n(t.inbound), missed: n(t.missed), talkSeconds: n(t.talkSeconds), unmatched: n(t.unmatched), unmatchedSeconds: n(t.unmatchedSeconds) },
      byRep: byRep.map((r) => {
        const outbound = n(r.outbound), answered = n(r.answered), talkSeconds = n(r.talkSeconds), connected = n(r.connected);
        return {
          repId: r.repId, repName: r.repName, calls: n(r.calls), outbound, answered, rings: n(r.rings), inbound: n(r.inbound), missed: n(r.missed),
          answerRate: outbound ? (answered * 100) / outbound : 0,
          talkSeconds, connected, avgSeconds: connected ? Math.round(talkSeconds / connected) : 0, longestSeconds: n(r.longestSeconds),
          distinctNumbers: n(r.distinctNumbers),
          firstCallAt: r.firstCallAt == null ? null : Number(r.firstCallAt), lastCallAt: r.lastCallAt == null ? null : Number(r.lastCallAt),
          lastUploadAt: uploads.get(r.repId) ?? null,
        };
      }),
      rows: rows.map((r) => {
        const kind = callKindOf(r);
        return { ...r, id: Number(r.id), occurredAt: Number(r.occurredAt), durationSeconds: Number(r.durationSeconds), leadId: r.leadId === null ? null : Number(r.leadId), recordingId: r.recordingId == null ? null : Number(r.recordingId), kind, kindLabel: CALL_KIND_LABELS[kind] };
      }),
      kinds: CALL_KIND_LABELS,
    };
  }

  async export(user: TenantPrincipal, q: CallLogQuery): Promise<{ file: Buffer; name: string }> {
    const f = this.filter(user, q);
    const [{ c }] = await this.ds.query(`SELECT COUNT(*) AS c ${FROM_ONLY} WHERE ${f.where}`, f.params);
    if (Number(c) > MAX_EXPORT_ROWS) throw new BadRequestException({ message: `التصدير يتجاوز ${MAX_EXPORT_ROWS} صف؛ ضيّق الفلتر وحاول مرة أخرى`, code: 'EXPORT_TOO_BIG', rows: Number(c) });
    const rows: any[] = await this.ds.query(`${SELECT} WHERE ${f.where} ORDER BY e.occurred_at DESC, e.id DESC`, f.params);
    const statusAr = outcomeLabelsOf(await companyTerms(this.ds, tenantScope(user) as string));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Calls', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    const heads = ['الوقت', 'الموظف', 'النوع', 'المدة (ثواني)', 'الرقم', 'العميل', 'حالة الليد', 'الدكتور', 'تسجيل', 'ملاحظة'];
    ws.columns = heads.map((header) => ({ header, width: 18 }));
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow([
        cairoWallStamp(new Date(Number(r.occurredAt))), r.repName, CALL_KIND_LABELS[callKindOf(r)], Number(r.durationSeconds), r.phoneNumber,
        r.leadName || r.cachedName || '', r.leadStatus ? statusAr[r.leadStatus] || r.leadStatus : '', r.doctorName || '', r.recordingId ? 'نعم' : '', r.note || '',
      ]);
    }
    return { file: Buffer.from(await wb.xlsx.writeBuffer()), name: `calls-${f.from}-${f.to}.xlsx` };
  }
}
