import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { mkdir, rename, rm, writeFile } from 'fs/promises';
import { dirname } from 'path';
import { DataSource } from 'typeorm';
import { detectAudio } from './audio-type';
import { recordingPath, repDir } from './recordings-storage';

export const MAX_RECORDING_BYTES = 60 * 1024 * 1024;
const FK_DUP = 1062; // ER_DUP_ENTRY
const errno = (e: any) => e?.errno ?? e?.driverError?.errno;

export interface RecordingMeta {
  deviceCallId: number;
  phoneNumber: string;
  direction: string;
  durationSeconds: number;
  occurredAt: number;
}

/** Reads the multipart text fields the app sends; anything unusable is refused with the field's name. */
export function parseMeta(body: Record<string, unknown>): RecordingMeta {
  const int = (k: string, min = 0) => {
    const n = Number(body?.[k]);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < min) throw new BadRequestException(`الحقل ${k} مش مظبوط`);
    return n;
  };
  const phone = String(body?.phoneNumber ?? '').trim();
  if (!phone || phone.length > 30) throw new BadRequestException('الحقل phoneNumber مش مظبوط');
  const dir = String(body?.direction ?? '');
  if (!['outbound', 'inbound', 'missed'].includes(dir)) throw new BadRequestException('الحقل direction مش مظبوط');
  return { deviceCallId: int('deviceCallId', 1), phoneNumber: phone, direction: dir, durationSeconds: int('durationSeconds'), occurredAt: int('occurredAt', 1) };
}

export interface ListFilters {
  userId?: string;
  from?: number;
  to?: number;
  phone?: string;
  limit?: number;
  offset?: number;
}

/** Call recordings: stored per company and per rep on disk, one row each, seen only through the admin endpoints. */
@Injectable()
export class RecordingsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Saves one upload. The same call uploaded twice is answered with the first copy's id and stores nothing new. */
  async store(companyId: string, userId: string, file: { buffer: Buffer; size: number } | undefined, meta: RecordingMeta) {
    if (!file?.buffer?.length) throw new BadRequestException('مفيش ملف صوت في الطلب');
    if (file.size > MAX_RECORDING_BYTES) throw new PayloadTooLargeException('ملف التسجيل أكبر من الحد المسموح');
    const kind = detectAudio(file.buffer);
    if (!kind) throw new BadRequestException('الملف مش ملف صوت معروف');

    const [dup] = await this.ds.query('SELECT id FROM call_recordings WHERE company_id = ? AND user_id = ? AND device_call_id = ?', [companyId, userId, meta.deviceCallId]);
    if (dup) return { id: Number(dup.id), duplicate: true };

    const key = `${randomBytes(16).toString('hex')}.${kind.ext}`;
    const path = recordingPath(companyId, userId, key);
    await mkdir(repDir(companyId, userId), { recursive: true });
    const tmp = `${path}.part`;
    await writeFile(tmp, file.buffer, { mode: 0o640 });
    await rename(tmp, path);
    try {
      const res: any = await this.ds.query(
        `INSERT INTO call_recordings (company_id, user_id, device_call_id, phone_number, direction, duration_seconds, occurred_at, file_key, mime, size_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [companyId, userId, meta.deviceCallId, meta.phoneNumber, meta.direction, meta.durationSeconds, meta.occurredAt, key, kind.mime, file.size],
      );
      return { id: Number(res.insertId), duplicate: false };
    } catch (e) {
      await rm(path, { force: true });
      if (errno(e) === FK_DUP) {
        const [again] = await this.ds.query('SELECT id FROM call_recordings WHERE company_id = ? AND user_id = ? AND device_call_id = ?', [companyId, userId, meta.deviceCallId]);
        if (again) return { id: Number(again.id), duplicate: true };
      }
      throw e;
    }
  }

  /** Newest first, with the rep's name; `companyId` is always applied (a platform admin must name one). */
  async list(companyId: string, f: ListFilters) {
    const where = ['r.company_id = ?'];
    const args: unknown[] = [companyId];
    if (f.userId) { where.push('r.user_id = ?'); args.push(f.userId); }
    if (f.from) { where.push('r.occurred_at >= ?'); args.push(f.from); }
    if (f.to) { where.push('r.occurred_at < ?'); args.push(f.to); }
    if (f.phone) { where.push('r.phone_number LIKE ?'); args.push(`%${f.phone.replace(/[%_\\]/g, '')}%`); }
    const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
    const offset = Math.max(f.offset ?? 0, 0);
    const rows = await this.ds.query(
      `SELECT r.id, r.user_id, u.name AS rep_name, r.phone_number, r.direction, r.duration_seconds, r.occurred_at, r.size_bytes, r.mime
         FROM call_recordings r LEFT JOIN users u ON u.id = r.user_id
        WHERE ${where.join(' AND ')} ORDER BY r.occurred_at DESC, r.id DESC LIMIT ${limit} OFFSET ${offset}`,
      args,
    );
    const [{ total }] = await this.ds.query(`SELECT COUNT(*) AS total FROM call_recordings r WHERE ${where.join(' AND ')}`, args);
    return {
      total: Number(total),
      items: rows.map((r: any) => ({ id: Number(r.id), user_id: r.user_id, rep_name: r.rep_name ?? '—', phone_number: r.phone_number, direction: r.direction, duration_seconds: Number(r.duration_seconds), occurred_at: Number(r.occurred_at), size_bytes: Number(r.size_bytes), mime: r.mime })),
    };
  }

  private async one(id: number, companyId: string | undefined) {
    const [row] = await this.ds.query(`SELECT id, company_id, user_id, file_key, mime FROM call_recordings WHERE id = ?${companyId ? ' AND company_id = ?' : ''}`, companyId ? [id, companyId] : [id]);
    if (!row) throw new NotFoundException('التسجيل مش موجود');
    return row as { id: string; company_id: string; user_id: string; file_key: string; mime: string };
  }

  /** Where the file is, for streaming. The row is looked up inside the caller's company first. */
  async fileFor(id: number, companyId: string | undefined) {
    const row = await this.one(id, companyId);
    return { path: recordingPath(row.company_id, row.user_id, row.file_key), mime: row.mime };
  }

  async remove(id: number, companyId: string | undefined) {
    const row = await this.one(id, companyId);
    await rm(recordingPath(row.company_id, row.user_id, row.file_key), { force: true });
    await this.ds.query('DELETE FROM call_recordings WHERE id = ?', [id]);
    return { message: 'اتمسح التسجيل' };
  }
}
