import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export const FEEDBACK_MAX = 2000;

const ms = (d: Date | string | null) => (d ? new Date(d).getTime() : null);

/**
 * The CRM Admin's notes on a recording, delivered to the Setter who made the call (the app's «ملاحظات الإدارة»), and
 * the alerts for answered lead calls whose recording never reached the server (RecordingAlertsJob makes them).
 * Everything is looked up inside one company.
 */
@Injectable()
export class RecordingFeedbackService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Writes a note on one recording of the company; it goes to the Setter who uploaded it. */
  async add(companyId: string, recordingId: number, authorId: string, raw: unknown) {
    const body = String(raw ?? '').trim();
    if (!body) throw new BadRequestException('اكتب الملاحظة');
    if (body.length > FEEDBACK_MAX) throw new BadRequestException(`الملاحظة أطول من ${FEEDBACK_MAX} حرف`);
    const [rec] = await this.ds.query('SELECT id, user_id, lead_id FROM call_recordings WHERE id = ? AND company_id = ?', [recordingId, companyId]);
    if (!rec) throw new NotFoundException('التسجيل غير موجود');
    const res: any = await this.ds.query(
      'INSERT INTO recording_feedback (company_id, recording_id, author_user_id, setter_user_id, lead_id, body) VALUES (?, ?, ?, ?, ?, ?)',
      [companyId, recordingId, authorId, rec.user_id, rec.lead_id ?? null, body],
    );
    return (await this.forRecording(companyId, recordingId)).find((f) => f.id === Number(res.insertId));
  }

  /** The notes written on one recording, oldest first, with who wrote them and whether the Setter has read them. */
  async forRecording(companyId: string, recordingId: number) {
    const rows = await this.ds.query(
      `SELECT f.id, f.body, f.created_at, f.read_at, u.name AS author_name
         FROM recording_feedback f LEFT JOIN users u ON u.id = f.author_user_id
        WHERE f.company_id = ? AND f.recording_id = ? ORDER BY f.id`,
      [companyId, recordingId],
    );
    return rows.map((r: any) => ({ id: Number(r.id), body: r.body, author_name: r.author_name ?? '—', created_at: ms(r.created_at), read_at: ms(r.read_at) }));
  }

  /** The Setter's own notes, newest first, with the call and the lead they are about. */
  async mine(companyId: string, userId: string) {
    const rows = await this.ds.query(
      `SELECT f.id, f.body, f.created_at, f.read_at, u.name AS author_name,
              r.id AS recording_id, r.phone_number, r.direction, r.duration_seconds, r.occurred_at,
              l.id AS lead_id, l.name AS lead_name
         FROM recording_feedback f
         JOIN call_recordings r ON r.id = f.recording_id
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
      call: { recordingId: Number(r.recording_id), phone: r.phone_number, direction: r.direction, durationSeconds: Number(r.duration_seconds), occurredAt: Number(r.occurred_at) },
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

  /** Open alerts: answered lead calls with no recording, not yet marked seen; newest first. */
  async alerts(companyId: string) {
    const rows = await this.ds.query(
      `SELECT a.id, a.user_id, u.name AS rep_name, a.lead_id, l.name AS lead_name, l.status AS lead_status,
              a.phone_number, a.occurred_at, a.duration_seconds
         FROM recording_alerts a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN leads l ON l.company_id = a.company_id AND l.id = a.lead_id
        WHERE a.company_id = ? AND a.resolved_at IS NULL AND a.seen_at IS NULL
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
    }));
  }

  async alertCount(companyId: string) {
    const [{ n }] = await this.ds.query('SELECT COUNT(*) AS n FROM recording_alerts WHERE company_id = ? AND resolved_at IS NULL AND seen_at IS NULL', [companyId]);
    return { count: Number(n) };
  }

  async markSeen(companyId: string, id: number, userId: string) {
    const res: any = await this.ds.query('UPDATE recording_alerts SET seen_at = NOW(3), seen_by = ? WHERE id = ? AND company_id = ? AND seen_at IS NULL', [userId, id, companyId]);
    if (!Number(res?.affectedRows ?? 0)) {
      const [row] = await this.ds.query('SELECT id FROM recording_alerts WHERE id = ? AND company_id = ?', [id, companyId]);
      if (!row) throw new NotFoundException('التنبيه غير موجود');
    }
    return { ok: true };
  }
}
