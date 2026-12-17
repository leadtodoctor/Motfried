import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export const STATUSES = ['new', 'confirmed', 'done', 'cancelled'] as const;
export type MeetingStatus = (typeof STATUSES)[number];
/** Still waiting for the meeting: a company has at most one of these at a time. */
const OPEN: MeetingStatus[] = ['new', 'confirmed'];
export const NOTE_MAX = 1000;
/** How far ahead a meeting can be booked. */
export const MAX_DAYS_AHEAD = 60;
/** The times offered, Cairo time: every half hour from 10:00 to 20:00. */
export const SLOTS: string[] = Array.from({ length: 21 }, (_, i) => `${String(10 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Now in Cairo, as «YYYY-MM-DD» and «HH:MM». */
export function cairoNow(at = new Date()): { day: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Why this day and time cannot be booked, or null. */
export function slotProblem(day: string, time: string, at = new Date()): string | null {
  if (!DAY.test(day) || Number.isNaN(new Date(`${day}T00:00:00Z`).getTime()) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return 'اختر يوم الموعد';
  if (!SLOTS.includes(time)) return 'اختر ساعة الموعد';
  const now = cairoNow(at);
  if (day < now.day || (day === now.day && time <= now.time)) return 'هذا الموعد مضى، اختر موعدًا قادمًا';
  if (day > addDays(now.day, MAX_DAYS_AHEAD)) return `اختر موعدًا خلال ${MAX_DAYS_AHEAD} يومًا`;
  if (new Date(`${day}T00:00:00Z`).getUTCDay() === 5) return 'لا نحدد مواعيد يوم الجمعة، اختر يومًا آخر';
  return null;
}

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
const dayOf = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);

/**
 * «احجز موعدًا»: when no plan on the billing page fits a company, its admin books a meeting with the platform instead
 * of messaging support. The platform admin sees every company's requests with who asked and how to reach them,
 * confirms, holds the meeting, and then makes the company a plan of its own.
 */
@Injectable()
export class MeetingsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private mapCompanyRow(r: any) {
    return {
      id: Number(r.id),
      meeting_date: dayOf(r.meeting_date),
      meeting_time: r.meeting_time,
      contact_phone: r.contact_phone ?? null,
      note: r.note ?? null,
      status: r.status as MeetingStatus,
      admin_note: r.admin_note ?? null,
      created_at: iso(r.created_at)!,
    };
  }

  /** The company's requests, newest first, and the times it can pick from. */
  async mine(companyId: string) {
    const rows: any[] = await this.ds.query(
      'SELECT id, meeting_date, meeting_time, contact_phone, note, status, admin_note, created_at FROM meeting_requests WHERE company_id = ? ORDER BY id DESC LIMIT 20',
      [companyId],
    );
    return { items: rows.map((r) => this.mapCompanyRow(r)), slots: SLOTS, max_days_ahead: MAX_DAYS_AHEAD };
  }

  /** Books a meeting; a company waiting on one already must cancel it first. */
  async create(companyId: string, userId: string, raw: Record<string, unknown>) {
    const day = String(raw?.meeting_date ?? '').trim();
    const time = String(raw?.meeting_time ?? '').trim();
    const problem = slotProblem(day, time);
    if (problem) throw new BadRequestException(problem);
    const phone = String(raw?.contact_phone ?? '').replace(/[^\d+]/g, '').slice(0, 30) || null;
    if (phone && phone.replace(/\D/g, '').length < 8) throw new BadRequestException('رقم التواصل غير صحيح');
    const note = String(raw?.note ?? '').trim() || null;
    if (note && note.length > NOTE_MAX) throw new BadRequestException(`الملاحظة أطول من ${NOTE_MAX} حرف`);
    const [open] = await this.ds.query(`SELECT id FROM meeting_requests WHERE company_id = ? AND status IN (${OPEN.map(() => '?').join(', ')}) LIMIT 1`, [companyId, ...OPEN]);
    if (open) throw new ConflictException('لديك موعد محجوز بالفعل. ألغه أولًا إن أردت موعدًا آخر');
    const res: any = await this.ds.query('INSERT INTO meeting_requests (company_id, user_id, meeting_date, meeting_time, contact_phone, note) VALUES (?, ?, ?, ?, ?, ?)', [
      companyId,
      userId,
      day,
      time,
      phone,
      note,
    ]);
    const [row] = await this.ds.query('SELECT id, meeting_date, meeting_time, contact_phone, note, status, admin_note, created_at FROM meeting_requests WHERE id = ?', [Number(res.insertId)]);
    return { item: this.mapCompanyRow(row), message: 'حُجز الموعد، وسنتواصل معك لتأكيده' };
  }

  /** The company cancels its own open request. */
  async cancel(companyId: string, id: number) {
    const [row] = await this.ds.query('SELECT id, status FROM meeting_requests WHERE id = ? AND company_id = ?', [id, companyId]);
    if (!row) throw new NotFoundException('الموعد غير موجود');
    if (!OPEN.includes(row.status)) throw new BadRequestException('لا يمكن إلغاء هذا الموعد');
    await this.ds.query("UPDATE meeting_requests SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?", [id]);
    return { message: 'أُلغي الموعد' };
  }

  /** Every company's requests for the platform admin, the coming ones first, with the company's and the asker's contacts. */
  async list(filter: { status?: string; company_id?: string }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.status && (STATUSES as readonly string[]).includes(filter.status)) {
      where.push('m.status = ?');
      args.push(filter.status);
    }
    if (filter.company_id && UUID.test(filter.company_id)) {
      where.push('m.company_id = ?');
      args.push(filter.company_id);
    }
    const rows: any[] = await this.ds.query(
      `SELECT m.id, m.meeting_date, m.meeting_time, m.contact_phone, m.note, m.status, m.admin_note, m.created_at, m.updated_at,
              m.company_id, co.name AS company_name, co.phone_whatsapp AS company_whatsapp, co.phone_telephone AS company_phone,
              m.user_id, u.name AS user_name, u.email AS user_email, u.phone AS user_phone
         FROM meeting_requests m
         JOIN companies co ON co.id = m.company_id
         LEFT JOIN users u ON u.id = m.user_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY (m.status IN ('new', 'confirmed')) DESC, m.meeting_date ASC, m.meeting_time ASC, m.id DESC
        LIMIT 500`,
      args,
    );
    const [counts]: any[] = await this.ds.query(
      "SELECT SUM(status = 'new') AS n, SUM(status = 'confirmed') AS c, SUM(status = 'done') AS d, SUM(status = 'cancelled') AS x, COUNT(*) AS t FROM meeting_requests",
    );
    return {
      items: rows.map((r) => ({
        ...this.mapCompanyRow(r),
        updated_at: iso(r.updated_at),
        company: { id: r.company_id, name: r.company_name, whatsapp: r.company_whatsapp ?? null, phone: r.company_phone ?? null },
        user: { id: r.user_id, name: r.user_name ?? null, email: r.user_email ?? null, phone: r.user_phone ?? null },
      })),
      counts: { new: Number(counts?.n ?? 0), confirmed: Number(counts?.c ?? 0), done: Number(counts?.d ?? 0), cancelled: Number(counts?.x ?? 0), total: Number(counts?.t ?? 0) },
    };
  }

  /** The platform admin moves a request along and/or writes a note the company sees. */
  async update(id: number, raw: Record<string, unknown>) {
    const [row] = await this.ds.query('SELECT id FROM meeting_requests WHERE id = ?', [id]);
    if (!row) throw new NotFoundException('الموعد غير موجود');
    const sets: string[] = [];
    const args: unknown[] = [];
    if (raw?.status !== undefined) {
      if (!(STATUSES as readonly string[]).includes(String(raw.status))) throw new BadRequestException('حالة غير معروفة');
      sets.push('status = ?');
      args.push(String(raw.status));
    }
    if (raw?.admin_note !== undefined) {
      const note = String(raw.admin_note ?? '').trim();
      if (note.length > NOTE_MAX) throw new BadRequestException(`الملاحظة أطول من ${NOTE_MAX} حرف`);
      sets.push('admin_note = ?');
      args.push(note || null);
    }
    if (!sets.length) throw new BadRequestException('لا يوجد ما يُحفظ');
    await this.ds.query(`UPDATE meeting_requests SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [...args, id]);
    const [r] = await this.ds.query('SELECT id, status, admin_note, updated_at FROM meeting_requests WHERE id = ?', [id]);
    return { id: Number(r.id), status: r.status, admin_note: r.admin_note ?? null, updated_at: iso(r.updated_at) };
  }
}
