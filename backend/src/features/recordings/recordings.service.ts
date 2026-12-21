import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { callPhoneKey } from '../../common/phone/call-phone';
import { leadForCall } from '../../domain/core/lead-for-call';
import { detectAudio } from './audio-type';
import { BucketConfig, bucketConfig, deleteObject, headObject, presign, readHead } from './bucket';
import { AUDIO_EXTS, isOwnKey, newKey } from './recordings-storage';
import { liveUserId } from '../../common/users/live-user';

export const MAX_RECORDING_BYTES = 60 * 1024 * 1024;
const UPLOAD_LINK_SECONDS = 900;
const LISTEN_LINK_SECONDS = 600;
const FK_DUP = 1062; // ER_DUP_ENTRY
const errno = (e: any) => e?.errno ?? e?.driverError?.errno;

export interface RecordingMeta {
  deviceCallId: number;
  phoneNumber: string;
  direction: string;
  durationSeconds: number;
  occurredAt: number;
}

const int = (body: Record<string, unknown>, k: string, min = 0) => {
  const n = Number(body?.[k]);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min) throw new BadRequestException(`الحقل ${k} غير صحيح`);
  return n;
};

/** Reads the call details the app sends with the confirmation; anything unusable is refused with the field's name. */
export function parseMeta(body: Record<string, unknown>): RecordingMeta {
  const phone = String(body?.phoneNumber ?? '').trim();
  if (!phone || phone.length > 30) throw new BadRequestException('الحقل phoneNumber غير صحيح');
  const dir = String(body?.direction ?? '');
  if (!['outbound', 'inbound', 'missed'].includes(dir)) throw new BadRequestException('الحقل direction غير صحيح');
  return { deviceCallId: int(body, 'deviceCallId', 1), phoneNumber: phone, direction: dir, durationSeconds: int(body, 'durationSeconds'), occurredAt: int(body, 'occurredAt', 1) };
}

/** What the app says before uploading: which call, what kind of file, how big. */
export function parseUploadRequest(body: Record<string, unknown>) {
  const ext = String(body?.ext ?? '').toLowerCase().replace(/^\./, '');
  if (!AUDIO_EXTS.includes(ext)) throw new BadRequestException('نوع الملف غير مدعوم');
  const size = int(body, 'size', 1);
  if (size > MAX_RECORDING_BYTES) throw new PayloadTooLargeException('ملف التسجيل أكبر من الحد المسموح');
  return { deviceCallId: int(body, 'deviceCallId', 1), ext, size };
}

export interface ListFilters {
  userId?: string;
  from?: number;
  to?: number;
  phone?: string;
  leadId?: number;
  limit?: number;
  offset?: number;
}

/**
 * Call recordings. The audio never passes through this server: the app uploads straight to a private Railway Bucket
 * with a short-lived signed link, the row here keeps the object key and the call's details, and the admin's player
 * gets a short-lived signed link to listen. Everything is kept per company and per rep (the key's folders).
 */
@Injectable()
export class RecordingsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Keeps the first time the rep accepted the recording notice (a later acceptance does not move it). */
  async recordConsent(userId: string) {
    await this.ds.query('UPDATE users SET recording_consent_at = NOW(3) WHERE id = ? AND recording_consent_at IS NULL', [userId]);
    const [row] = await this.ds.query('SELECT recording_consent_at AS at FROM users WHERE id = ?', [userId]);
    return { ok: true, consentAt: row?.at ?? null };
  }

  private bucket(): BucketConfig {
    const cfg = bucketConfig();
    if (!cfg) throw new ServiceUnavailableException('تخزين التسجيلات غير مهيأ على الخادم');
    return cfg;
  }

  private async existing(companyId: string, userId: string, deviceCallId: number): Promise<number | null> {
    const [dup] = await this.ds.query('SELECT id FROM call_recordings WHERE company_id = ? AND user_id = ? AND device_call_id = ?', [companyId, userId, deviceCallId]);
    return dup ? Number(dup.id) : null;
  }

  /** Step 1: a call already uploaded is answered with its id; otherwise the app gets a one-time upload link and the key to confirm with. */
  async prepare(companyId: string, userId: string, body: Record<string, unknown>) {
    const req = parseUploadRequest(body ?? {});
    const cfg = this.bucket();
    const id = await this.existing(companyId, userId, req.deviceCallId);
    if (id) return { duplicate: true, id };
    const key = newKey(companyId, userId, req.ext);
    return { duplicate: false, key, uploadUrl: presign(cfg, 'PUT', key, { expires: UPLOAD_LINK_SECONDS }), expiresIn: UPLOAD_LINK_SECONDS };
  }

  /** Step 2: after the app's upload, the file is checked in the bucket (exists, size, really audio) and only then recorded. */
  async confirm(companyId: string, userId: string, body: Record<string, unknown>) {
    const meta = parseMeta(body ?? {});
    const key = String(body?.key ?? '');
    if (!isOwnKey(companyId, userId, key)) throw new BadRequestException('مفتاح الملف غير صحيح');
    const cfg = this.bucket();

    const id = await this.existing(companyId, userId, meta.deviceCallId);
    if (id) {
      await deleteObject(cfg, key).catch(() => undefined);
      return { id, duplicate: true };
    }
    const head = await headObject(cfg, key);
    if (!head) throw new BadRequestException('لم يُرفع الملف بعد');
    const reject = async (e: Error) => {
      await deleteObject(cfg, key).catch(() => undefined);
      throw e;
    };
    if (head.size <= 0) return reject(new BadRequestException('لا يوجد ملف صوتي في الطلب'));
    if (head.size > MAX_RECORDING_BYTES) return reject(new PayloadTooLargeException('ملف التسجيل أكبر من الحد المسموح'));
    const kind = detectAudio(await readHead(cfg, key));
    if (!kind) return reject(new BadRequestException('الملف ليس ملفًا صوتيًا معروفًا'));

    // the app names the lead when it uploads right after the rep recorded the call's result; it is taken only when the
    // lead is this company's and this rep holds it or has worked it; otherwise the number decides
    const named = Number(body?.leadId);
    const own = Number.isInteger(named) && named > 0
      ? (
          await this.ds.query(
            `SELECT l.id FROM leads l
              WHERE l.company_id = ? AND l.id = ?
                AND (l.owner_user_id = ? OR EXISTS (SELECT 1 FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id AND cr.user_id = ?))`,
            [companyId, named, userId, userId],
          )
        )[0]
      : null;
    const leadId = own ? Number(own.id) : await this.leadFor(companyId, userId, meta.phoneNumber);
    try {
      const res: any = await this.ds.query(
        `INSERT INTO call_recordings (company_id, user_id, device_call_id, phone_number, lead_id, direction, duration_seconds, occurred_at, file_key, mime, size_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [companyId, userId, meta.deviceCallId, meta.phoneNumber, leadId, meta.direction, meta.durationSeconds, meta.occurredAt, key, kind.mime, head.size],
      );
      return { id: Number(res.insertId), duplicate: false };
    } catch (e) {
      await deleteObject(cfg, key).catch(() => undefined);
      if (errno(e) === FK_DUP) {
        const again = await this.existing(companyId, userId, meta.deviceCallId);
        if (again) return { id: again, duplicate: true };
      }
      throw e;
    }
  }

  /** The company's lead this rep's call with the number was about (the rep's own version of the person first), or null. */
  private async leadFor(companyId: string, userId: string, phone: string): Promise<number | null> {
    const key = callPhoneKey(phone);
    if (!key) return null;
    return leadForCall(this.ds, companyId, userId, key);
  }

  /** Newest first, with the rep's name; `companyId` is always applied (a platform admin must name one). */
  async list(companyId: string, f: ListFilters) {
    const where = ['r.company_id = ?'];
    const args: unknown[] = [companyId];
    if (f.userId) { where.push('r.user_id = ?'); args.push(f.userId); }
    if (f.from) { where.push('r.occurred_at >= ?'); args.push(f.from); }
    if (f.to) { where.push('r.occurred_at < ?'); args.push(f.to); }
    if (f.leadId) { where.push('r.lead_id = ?'); args.push(f.leadId); }
    // the recordings page leaves stopped staff out; a lead's own recordings keep every call
    else where.push(liveUserId('r.user_id'));
    if (f.phone) { where.push('r.phone_number LIKE ?'); args.push(`%${f.phone.replace(/[%_\\]/g, '')}%`); }
    const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
    const offset = Math.max(f.offset ?? 0, 0);
    const rows = await this.ds.query(
      `SELECT r.id, r.user_id, u.name AS rep_name, r.phone_number, r.lead_id, l.name AS lead_name, r.direction, r.duration_seconds, r.occurred_at, r.size_bytes, r.mime,
              (SELECT COUNT(*) FROM recording_feedback f WHERE f.recording_id = r.id) AS feedback_count
         FROM call_recordings r LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN leads l ON l.company_id = r.company_id AND l.id = r.lead_id
        WHERE ${where.join(' AND ')} ORDER BY r.occurred_at DESC, r.id DESC LIMIT ${limit} OFFSET ${offset}`,
      args,
    );
    const [{ total }] = await this.ds.query(`SELECT COUNT(*) AS total FROM call_recordings r WHERE ${where.join(' AND ')}`, args);
    return {
      total: Number(total),
      items: rows.map((r: any) => ({ id: Number(r.id), user_id: r.user_id, rep_name: r.rep_name ?? '—', phone_number: r.phone_number, lead_id: r.lead_id == null ? null : Number(r.lead_id), lead_name: r.lead_name ?? null, feedback_count: Number(r.feedback_count ?? 0), direction: r.direction, duration_seconds: Number(r.duration_seconds), occurred_at: Number(r.occurred_at), size_bytes: Number(r.size_bytes), mime: r.mime })),
    };
  }

  private async one(id: number, companyId: string | undefined) {
    const [row] = await this.ds.query(`SELECT id, company_id, user_id, file_key, mime FROM call_recordings WHERE id = ?${companyId ? ' AND company_id = ?' : ''}`, companyId ? [id, companyId] : [id]);
    if (!row) throw new NotFoundException('التسجيل غير موجود');
    return row as { id: string; company_id: string; user_id: string; file_key: string; mime: string };
  }

  /** A signed link to listen, valid for ten minutes. The row is looked up inside the caller's company first. */
  async listenLink(id: number, companyId: string | undefined) {
    const row = await this.one(id, companyId);
    const url = presign(this.bucket(), 'GET', row.file_key, { expires: LISTEN_LINK_SECONDS, query: { 'response-content-type': row.mime, 'response-content-disposition': 'inline' } });
    return { url, expiresIn: LISTEN_LINK_SECONDS };
  }

  async remove(id: number, companyId: string | undefined) {
    const row = await this.one(id, companyId);
    await deleteObject(this.bucket(), row.file_key);
    await this.ds.query('DELETE FROM call_recordings WHERE id = ?', [id]);
    return { message: 'حُذف التسجيل' };
  }
}
