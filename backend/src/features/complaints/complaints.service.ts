import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { bucketConfig, deleteObject, presign } from '../recordings/bucket';

export const COMPLAINT_MAX = 3000;
export const NOTE_MAX = 2000;
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const KINDS = ['app', 'general', 'suggestion'] as const;
export const STATUSES = ['new', 'reviewing', 'done'] as const;
export type ComplaintKind = (typeof KINDS)[number];
export type ComplaintStatus = (typeof STATUSES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where a company's complaint pictures live in the bucket (removed with the company). */
export const complaintsPrefix = (companyId: string) => {
  if (!UUID.test(companyId)) throw new Error('Invalid company id for a complaints key');
  return `complaints/${companyId.toLowerCase()}/`;
};

/** The picture's real type, read from its first bytes (whatever name or type the phone gave it); null for anything else. */
export function imageTypeOf(buf: Buffer | undefined | null): { ext: string; mime: string } | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return { ext: 'gif', mime: 'image/gif' };
  return null;
}

export interface ComplaintRow {
  id: number;
  kind: ComplaintKind;
  body: string;
  status: ComplaintStatus;
  admin_note: string | null;
  app_version: string | null;
  created_at: string;
  updated_at: string | null;
  image_url: string | null;
  company: { id: string; name: string };
  user: { id: string; name: string | null; email: string | null; phone: string | null; role: string | null; role_name: string | null };
}

/** The system roles' names, when the company has not renamed them (no row in roles). */
const ROLE_NAMES: Record<string, string> = { sales: 'Call Center', media_buyer: 'Media Buyer', owner: 'CRM Admin', team_lead: 'Team Lead', admin: 'Admin' };

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/**
 * «الشكاوى والاقتراحات»: an employee writes from the app what went wrong (in the app, or in general) or what they
 * suggest, with a picture if they like; the platform admin reads every company's in one list and moves each from
 * «جديدة» to «قيد المراجعة» to «تمت».
 */
@Injectable()
export class ComplaintsService {
  private readonly logger = new Logger(ComplaintsService.name);

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Records one complaint from the app; the picture (optional) goes to the bucket first. */
  async create(companyId: string, userId: string, raw: Record<string, unknown>, image: { buffer: Buffer } | undefined, appVersion?: string) {
    const body = String(raw?.body ?? '').trim();
    if (!body) throw new BadRequestException('اكتب المشكلة أو الاقتراح');
    if (body.length > COMPLAINT_MAX) throw new BadRequestException(`النص أطول من ${COMPLAINT_MAX} حرف`);
    const kind = (KINDS as readonly string[]).includes(String(raw?.kind)) ? (String(raw.kind) as ComplaintKind) : 'app';

    let key: string | null = null;
    if (image?.buffer?.length) {
      if (image.buffer.length > IMAGE_MAX_BYTES) throw new BadRequestException('الصورة أكبر من 8 ميجابايت');
      const type = imageTypeOf(image.buffer);
      if (!type) throw new BadRequestException('الملف المرفق ليس صورة (JPG أو PNG أو WEBP)');
      const cfg = bucketConfig();
      if (!cfg) throw new ServiceUnavailableException('تعذّر حفظ الصورة الآن، أرسل الشكوى بدون صورة أو حاول لاحقًا');
      key = `${complaintsPrefix(companyId)}${randomBytes(16).toString('hex')}.${type.ext}`;
      const res = await fetch(presign(cfg, 'PUT', key, { expires: 600 }), { method: 'PUT', body: new Uint8Array(image.buffer), headers: { 'Content-Type': type.mime } }).catch(() => null);
      if (!res?.ok) throw new ServiceUnavailableException('تعذّر حفظ الصورة، حاول مرة أخرى بعد قليل');
    }

    const version = String(appVersion ?? '').trim().slice(0, 30) || null;
    const res: any = await this.ds.query('INSERT INTO complaints (company_id, user_id, kind, body, image_key, app_version) VALUES (?, ?, ?, ?, ?, ?)', [
      companyId,
      userId,
      kind,
      body,
      key,
      version,
    ]);
    return { id: Number(res.insertId), message: 'وصلت رسالتك إلى إدارة المنصة، شكرًا لك' };
  }

  /** What the employee sent, newest first, with where each one stands (no picture links: they only send). */
  async mine(companyId: string, userId: string) {
    const rows: any[] = await this.ds.query(
      'SELECT id, kind, body, status, admin_note, image_key, created_at, updated_at FROM complaints WHERE company_id = ? AND user_id = ? ORDER BY id DESC LIMIT 100',
      [companyId, userId],
    );
    return {
      items: rows.map((r) => ({
        id: Number(r.id),
        kind: r.kind,
        body: r.body,
        status: r.status,
        adminNote: r.admin_note ?? null,
        hasImage: !!r.image_key,
        createdAt: new Date(r.created_at).getTime(),
        updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : null,
      })),
    };
  }

  /** Every company's complaints for the platform admin, newest first, with who sent each and from which company. */
  async list(filter: { status?: string; company_id?: string; kind?: string }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.status && (STATUSES as readonly string[]).includes(filter.status)) {
      where.push('c.status = ?');
      args.push(filter.status);
    }
    if (filter.kind && (KINDS as readonly string[]).includes(filter.kind)) {
      where.push('c.kind = ?');
      args.push(filter.kind);
    }
    if (filter.company_id && UUID.test(filter.company_id)) {
      where.push('c.company_id = ?');
      args.push(filter.company_id);
    }
    const rows: any[] = await this.ds.query(
      `SELECT c.id, c.kind, c.body, c.status, c.admin_note, c.app_version, c.image_key, c.created_at, c.updated_at,
              c.company_id, co.name AS company_name, c.user_id, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
              m.role AS role_key, r.name AS role_name
         FROM complaints c
         JOIN companies co ON co.id = c.company_id
         LEFT JOIN users u ON u.id = c.user_id
         LEFT JOIN company_memberships m ON m.user_id = c.user_id AND m.company_id = c.company_id
         LEFT JOIN roles r ON r.company_id = c.company_id AND r.\`key\` = m.role
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY c.id DESC
        LIMIT 500`,
      args,
    );
    const [counts]: any[] = await this.ds.query(
      "SELECT SUM(status = 'new') AS n, SUM(status = 'reviewing') AS r, SUM(status = 'done') AS d, COUNT(*) AS t FROM complaints",
    );
    const cfg = bucketConfig();
    const items: ComplaintRow[] = rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      body: r.body,
      status: r.status,
      admin_note: r.admin_note ?? null,
      app_version: r.app_version ?? null,
      created_at: iso(r.created_at)!,
      updated_at: iso(r.updated_at),
      image_url: r.image_key && cfg ? presign(cfg, 'GET', r.image_key, { expires: 3600 }) : null,
      company: { id: r.company_id, name: r.company_name },
      user: { id: r.user_id, name: r.user_name ?? null, email: r.user_email ?? null, phone: r.user_phone ?? null, role: r.role_key ?? null, role_name: r.role_name ?? (r.role_key ? ROLE_NAMES[r.role_key] ?? r.role_key : null) },
    }));
    return {
      items,
      counts: { new: Number(counts?.n ?? 0), reviewing: Number(counts?.r ?? 0), done: Number(counts?.d ?? 0), total: Number(counts?.t ?? 0) },
    };
  }

  /** The platform admin moves a complaint along (status) and/or writes their note on it. */
  async update(id: number, raw: Record<string, unknown>) {
    const [row] = await this.ds.query('SELECT id FROM complaints WHERE id = ?', [id]);
    if (!row) throw new NotFoundException('الشكوى غير موجودة');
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
    await this.ds.query(`UPDATE complaints SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [...args, id]);
    const [r] = await this.ds.query('SELECT id, status, admin_note, updated_at FROM complaints WHERE id = ?', [id]);
    return { id: Number(r.id), status: r.status, admin_note: r.admin_note ?? null, updated_at: iso(r.updated_at) };
  }

  /** Deletes a complaint and its picture. */
  async remove(id: number) {
    const [row] = await this.ds.query('SELECT id, image_key FROM complaints WHERE id = ?', [id]);
    if (!row) throw new NotFoundException('الشكوى غير موجودة');
    await this.ds.query('DELETE FROM complaints WHERE id = ?', [id]);
    const cfg = bucketConfig();
    if (cfg && row.image_key) await deleteObject(cfg, row.image_key).catch((e) => this.logger.warn(`Complaint ${id}: picture not removed from the bucket: ${e?.message}`));
    return { message: 'حُذفت الشكوى' };
  }
}
