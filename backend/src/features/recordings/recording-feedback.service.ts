import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { liveUserId } from '../../common/users/live-user';
import { callRecordingOn } from '../../common/terms/company-wording';

export const FEEDBACK_MAX = 2000;
export const SEEN_NOTE_MAX = 500;
/** Only the company's CRM Admin closes an alert: it is the one warning nobody else may dismiss. */
export const SEEN_ONLY_ADMIN = 'يغلق هذا التنبيه الـ CRM Admin فقط بكتابة «تم الاطلاع»';

const ms = (d: Date | string | null) => (d ? new Date(d).getTime() : null);

/**
 * The CRM Admin's notes on a recording, delivered to the Setter who made the call (the app's «ملاحظات الإدارة»), and
 * the alerts for answered lead calls whose recording never reached the server (RecordingAlertsJob makes them).
 * Everything is looked up inside one company.
 */
@Injectable()
export class RecordingFeedbackService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private body(raw: unknown) {
    const body = String(raw ?? '').trim();
    if (!body) throw new BadRequestException('اكتب الملاحظة');
    if (body.length > FEEDBACK_MAX) throw new BadRequestException(`الملاحظة أطول من ${FEEDBACK_MAX} حرف`);
    return body;
  }

  /** Writes a note on one recording of the company; it goes to the Setter who uploaded it. */
  async add(companyId: string, recordingId: number, authorId: string, raw: unknown) {
    const body = this.body(raw);
    const [rec] = await this.ds.query('SELECT id, user_id, lead_id FROM call_recordings WHERE id = ? AND company_id = ?', [recordingId, companyId]);
    if (!rec) throw new NotFoundException('التسجيل غير موجود');
    const res: any = await this.ds.query(
      'INSERT INTO recording_feedback (company_id, recording_id, author_user_id, setter_user_id, lead_id, body) VALUES (?, ?, ?, ?, ?, ?)',
      [companyId, recordingId, authorId, rec.user_id, rec.lead_id ?? null, body],
    );
    return (await this.forRecording(companyId, recordingId)).find((f) => f.id === Number(res.insertId));
  }

  /** A note on a call that reached the server with no recording; it goes to the Setter like any other note. */
  async addForAlert(companyId: string, alertId: number, authorId: string, raw: unknown) {
    const body = this.body(raw);
    const [a] = await this.ds.query('SELECT id, user_id, lead_id FROM recording_alerts WHERE id = ? AND company_id = ?', [alertId, companyId]);
    if (!a) throw new NotFoundException('التنبيه غير موجود');
    const res: any = await this.ds.query(
      'INSERT INTO recording_feedback (company_id, recording_id, alert_id, author_user_id, setter_user_id, lead_id, body) VALUES (?, NULL, ?, ?, ?, ?, ?)',
      [companyId, alertId, authorId, a.user_id, a.lead_id ?? null, body],
    );
    return (await this.forAlert(companyId, alertId)).find((f) => f.id === Number(res.insertId));
  }

  /** The notes written on one recording, oldest first, with who wrote them and whether the Setter has read them. */
  async forRecording(companyId: string, recordingId: number) {
    return this.notes(companyId, 'recording_id', recordingId);
  }

  /** The notes written on one alert (a call with no recording). */
  async forAlert(companyId: string, alertId: number) {
    return this.notes(companyId, 'alert_id', alertId);
  }

  private async notes(companyId: string, column: 'recording_id' | 'alert_id', id: number) {
    const rows = await this.ds.query(
      `SELECT f.id, f.body, f.created_at, f.read_at, u.name AS author_name
         FROM recording_feedback f LEFT JOIN users u ON u.id = f.author_user_id
        WHERE f.company_id = ? AND f.${column} = ? ORDER BY f.id`,
      [companyId, id],
    );
    return rows.map((r: any) => ({ id: Number(r.id), body: r.body, author_name: r.author_name ?? '—', created_at: ms(r.created_at), read_at: ms(r.read_at) }));
  }

  /** The Setter's own notes, newest first, with the call and the lead they are about. */
  async mine(companyId: string, userId: string) {
    const rows = await this.ds.query(
      `SELECT f.id, f.body, f.created_at, f.read_at, u.name AS author_name,
              r.id AS recording_id, f.alert_id,
              COALESCE(r.phone_number, a.phone_number) AS phone_number,
              COALESCE(r.direction, e.direction) AS direction,
              COALESCE(r.duration_seconds, a.duration_seconds) AS duration_seconds,
              COALESCE(r.occurred_at, a.occurred_at) AS occurred_at,
              l.id AS lead_id, l.name AS lead_name
         FROM recording_feedback f
         LEFT JOIN call_recordings r ON r.id = f.recording_id
         LEFT JOIN recording_alerts a ON a.id = f.alert_id
         LEFT JOIN call_log_entries e ON e.id = a.call_log_id
         LEFT JOIN users u ON u.id = f.author_user_id
         LEFT JOIN leads l ON l.company_id = f.company_id AND l.id = f.lead_id
        WHERE f.company_id = ? AND f.setter_user_id = ?
        ORDER BY f.id DESC LIMIT 200`,
      [companyId, userId],
    );
    const items = rows.map((r: any) => ({
      id: Number(r.id),
      body: r.body,
      authorName: r.author_name ?? '—',
      createdAt: ms(r.created_at),
      read: r.read_at != null,
      // «missing_recording»: the note is about a call whose recording never reached the company
      kind: r.recording_id == null ? 'missing_recording' : 'recording',
      call: { recordingId: r.recording_id == null ? null : Number(r.recording_id), phone: r.phone_number, direction: r.direction, durationSeconds: Number(r.duration_seconds), occurredAt: Number(r.occurred_at) },
      lead: r.lead_id == null ? null : { id: Number(r.lead_id), name: r.lead_name ?? '' },
    }));
    return { unread: items.filter((i: any) => !i.read).length, items };
  }

  /** Marks the Setter's notes read (all of them, or the ones named). */
  async markRead(companyId: string, userId: string, ids?: unknown) {
    const list = Array.isArray(ids) ? ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500) : [];
    const extra = list.length ? ` AND id IN (${list.map(() => '?').join(',')})` : '';
    await this.ds.query(
      `UPDATE recording_feedback SET read_at = NOW(3) WHERE company_id = ? AND setter_user_id = ? AND read_at IS NULL${extra}`,
      [companyId, userId, ...list],
    );
    return { ok: true };
  }

  /**
   * Open alerts: answered lead calls with no recording, newest first. One stays open until the CRM Admin closes it with
   * «تم الاطلاع»; a recording that arrives later is shown on it (recording_arrived_at) but does not close it.
   */
  async alerts(companyId: string) {
    // «تسجيل المكالمات» switched off: the company records no calls, so no alert is shown (old ones stay stored)
    if (!(await callRecordingOn(this.ds, companyId))) return [];
    const rows = await this.ds.query(
      `SELECT a.id, a.user_id, u.name AS rep_name, a.lead_id, l.name AS lead_name, l.status AS lead_status,
              a.phone_number, a.occurred_at, a.duration_seconds, a.resolved_at,
              (SELECT COUNT(*) FROM recording_feedback f WHERE f.alert_id = a.id) AS feedback_count
         FROM recording_alerts a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN leads l ON l.company_id = a.company_id AND l.id = a.lead_id
        WHERE a.company_id = ? AND a.seen_at IS NULL AND ${liveUserId('a.user_id')}
        ORDER BY a.occurred_at DESC LIMIT 300`,
      [companyId],
    );
    return rows.map((r: any) => ({
      id: Number(r.id),
      user_id: r.user_id,
      rep_name: r.rep_name ?? '—',
      lead_id: r.lead_id == null ? null : Number(r.lead_id),
      lead_name: r.lead_name ?? null,
      lead_status: r.lead_status ?? null,
      phone_number: r.phone_number,
      occurred_at: Number(r.occurred_at),
      duration_seconds: Number(r.duration_seconds),
      recording_arrived_at: ms(r.resolved_at),
      feedback_count: Number(r.feedback_count ?? 0),
    }));
  }

  /**
   * How many alerts are open, and the newest one, so the dashboard announces each new alert once (a notification on
   * the screen and in the browser) and keeps the number on «تسجيلات المكالمات» right.
   */
  async alertCount(companyId: string) {
    if (!(await callRecordingOn(this.ds, companyId))) return { count: 0, latest: null };
    const [{ n, latest }] = await this.ds.query('SELECT COUNT(*) AS n, MAX(id) AS latest FROM recording_alerts WHERE company_id = ? AND seen_at IS NULL', [companyId]);
    let newest: unknown = null;
    if (latest != null) {
      const [r] = await this.ds.query(
        `SELECT a.id, u.name AS rep_name, l.name AS lead_name, a.phone_number, a.occurred_at
           FROM recording_alerts a LEFT JOIN users u ON u.id = a.user_id
           LEFT JOIN leads l ON l.company_id = a.company_id AND l.id = a.lead_id
          WHERE a.id = ?`,
        [latest],
      );
      if (r) newest = { id: Number(r.id), rep_name: r.rep_name ?? '—', lead_name: r.lead_name ?? null, phone_number: r.phone_number, occurred_at: Number(r.occurred_at) };
    }
    return { count: Number(n), latest: newest };
  }

  /**
   * «تم الاطلاع»: closes the alert. Only the company's CRM Admin may, and only by writing it: a manager who can see the
   * recordings cannot make the warning go away.
   */
  async markSeen(companyId: string, id: number, user: { id: string; role: string | null }, rawNote?: unknown) {
    if (user.role !== 'owner') throw new ForbiddenException({ message: SEEN_ONLY_ADMIN, code: 'ALERT_ADMIN_ONLY' });
    const note = String(rawNote ?? '').trim().replace(/\s+/g, ' ');
    // «تم الإطلاع» or «تم الاطلاع»: the hamza is spelled either way; anything the admin adds after it is kept
    if (!note.replace(/[إأآ]/g, 'ا').startsWith('تم الاطلاع')) throw new BadRequestException('اكتب «تم الاطلاع» لإغلاق التنبيه');
    if (note.length > SEEN_NOTE_MAX) throw new BadRequestException(`النص أطول من ${SEEN_NOTE_MAX} حرف`);
    const userId = user.id;
    const res: any = await this.ds.query('UPDATE recording_alerts SET seen_at = NOW(3), seen_by = ?, seen_note = ? WHERE id = ? AND company_id = ? AND seen_at IS NULL', [userId, note, id, companyId]);
    if (!Number(res?.affectedRows ?? 0)) {
      const [row] = await this.ds.query('SELECT id FROM recording_alerts WHERE id = ? AND company_id = ?', [id, companyId]);
      if (!row) throw new NotFoundException('التنبيه غير موجود');
    }
    return { ok: true };
  }
}
