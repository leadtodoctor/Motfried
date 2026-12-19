import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { archiveLeads } from '../../domain/core/lead-archive';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { GOOGLE_CSV_DELIMITER } from '../../common/sheet/google-sheet';
import { cleanLeadRows, ColumnMap, parseLeadSheet } from '../../common/sheet/lead-sheet';
import { extractPhone } from '../../common/phone/phone';
import { SheetSource } from './sheet-source';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { Lead } from '../../domain/core/lead.entity';
import { LeadPhone } from '../../domain/core/lead-phone.entity';
import { Service } from '../../domain/core/service.entity';
import { Upload } from '../../domain/core/upload.entity';
import { UserDoctor } from '../../domain/core/user-doctor.entity';
import { ColumnsDto } from './dto/uploads.dto';
import { BatchPending, RawPending, UploadPendingStore } from './upload-pending.store';
import { linkToArchived } from '../../domain/core/lead-archived-link';

export const NO_LINKED_REPS_WARNING =
  'لا يوجد موظف مرتبط بهذا الطبيب؛ ستبقى الليدز في المخزون حتى تربط موظفًا من صفحة التوزيع';
export const SHEET_TAB_WARNING = (n: number) => `يحتوي الملف على ${n} أوراق، وتُقرأ الأولى فقط`;
const CHUNK = 500;

const chunks = <T>(a: T[], n = CHUNK): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Existing canonical keys among `keys` for the company. */
export async function knownPhoneKeys(em: EntityManager, companyId: string, keys: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunks(keys, 1000)) {
    if (!part.length) continue;
    const rows = await em.getRepository(LeadPhone).createQueryBuilder('p').select('p.phone_key', 'k').where('p.company_id = :c AND p.phone_key IN (:...ks)', { c: companyId, ks: part }).getRawMany<{ k: string }>();
    rows.forEach((r) => found.add(r.k));
  }
  return found;
}

export interface CommitInput {
  companyId: string;
  campaignId: number;
  userId: string | null;
  filename: string | null;
  totalRows: number;
  duplicateCount: number;
  invalidCount: number;
  serviceId: number | null;
  source: 'upload' | 'sheet';
  leads: { name: string; phone: string; whatsapp: string | null }[];
}

/**
 * Saves a cleaned batch as one `uploads` row plus unowned leads waiting in the doctor's pool. The duplicate check is
 * repeated here (another upload may have landed since the preview); those rows are counted as stale duplicates.
 * A WhatsApp number that another lead already owns is dropped from the new lead instead of rejecting it.
 */
export async function commitLeadBatch(em: EntityManager, input: CommitInput) {
  const { companyId } = input;
  const known = await knownPhoneKeys(em, companyId, input.leads.map((l) => l.phone));
  const fresh = input.leads.filter((l) => !known.has(l.phone));
  const staleDuplicateCount = input.leads.length - fresh.length;

  const phoneKeys = new Set(fresh.map((l) => l.phone));
  const waWanted = fresh.map((l) => l.whatsapp).filter((x): x is string => !!x);
  const waKnown = await knownPhoneKeys(em, companyId, waWanted);
  const waTaken = new Set<string>();
  for (const l of fresh) {
    if (l.whatsapp && (phoneKeys.has(l.whatsapp) || waKnown.has(l.whatsapp) || waTaken.has(l.whatsapp))) l.whatsapp = null;
    else if (l.whatsapp) waTaken.add(l.whatsapp);
  }

  const upload = await em.getRepository(Upload).save(
    em.getRepository(Upload).create({
      company_id: companyId, campaign_id: input.campaignId, uploaded_by: input.userId, filename: input.filename?.slice(0, 500) ?? null,
      total_rows: input.totalRows, valid_count: fresh.length, duplicate_count: input.duplicateCount + staleDuplicateCount, invalid_count: input.invalidCount,
    }),
  );
  const uploadId = Number(upload.id);

  for (const part of chunks(fresh)) {
    await em.createQueryBuilder().insert().into(Lead).values(
      part.map((l) => ({
        company_id: companyId, campaign_id: input.campaignId, upload_id: uploadId, service_id: input.serviceId, name: l.name, phone: l.phone,
        whatsapp_phone: l.whatsapp, status: 'new' as const, source: input.source,
      })),
    ).execute();
  }
  if (fresh.length) {
    const byPhone = new Map<string, number>();
    const rows = await em.getRepository(Lead).createQueryBuilder('l').select(['l.id', 'l.phone']).where('l.company_id = :c AND l.upload_id = :u', { c: companyId, u: uploadId }).getMany();
    rows.forEach((r) => byPhone.set(r.phone, Number(r.id)));
    const phones: Partial<LeadPhone>[] = [];
    for (const l of fresh) {
      const id = byPhone.get(l.phone);
      if (!id) continue;
      phones.push({ company_id: companyId, lead_id: id, kind: 'phone', phone_key: l.phone });
      if (l.whatsapp) phones.push({ company_id: companyId, lead_id: id, kind: 'whatsapp', phone_key: l.whatsapp });
    }
    for (const part of chunks(phones)) await em.createQueryBuilder().insert().into(LeadPhone).values(part as any).execute();
    // a person deleted before and back now: their next version, tied to what was done with them
    for (const part of chunks([...byPhone.values()])) await linkToArchived(em, companyId, part);
  }
  return { uploadId, validCount: fresh.length, staleDuplicateCount };
}

@Injectable()
export class UploadsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly pending: UploadPendingStore,
    private readonly source: SheetSource,
  ) {}

  /** The campaign and its doctor, if the caller's scope reaches that doctor. Anything else is a 404. */
  private async campaignFor(user: TenantPrincipal, campaignId: number, opts: { needActive?: boolean } = {}) {
    const companyId = tenantScope(user) as string;
    const campaign = await this.ds.getRepository(Campaign).findOne({ where: { id: campaignId, company_id: companyId } });
    if (!campaign) throw new NotFoundException('الحملة غير موجودة');
    // a campaign of several doctors has no doctor of its own: the whole company's reach is needed for it
    if (campaign.doctor_id == null) {
      if (!hasPermission(user, 'scope.all_teams')) throw new NotFoundException('الحملة غير موجودة');
      return { companyId, campaign, doctor: null as Doctor | null };
    }
    const doctor = await this.ds.getRepository(Doctor).findOne({ where: { id: campaign.doctor_id, company_id: companyId } });
    const all = hasPermission(user, 'scope.all_teams');
    if (!doctor || (!all && (user.team_id === null || doctor.team_id !== user.team_id))) throw new NotFoundException('الحملة غير موجودة');
    if (opts.needActive && !doctor.active) throw new BadRequestException({ message: 'الطبيب متوقف؛ فعّله أولًا من صفحة الأطباء', code: 'DOCTOR_INACTIVE' });
    return { companyId, campaign, doctor: doctor as Doctor | null };
  }

  /** Setters who can draw this campaign's leads: linked to its doctor, or (several doctors) to the campaign itself. */
  private linkedReps(companyId: string, campaign: Campaign) {
    if (campaign.doctor_id == null) return this.ds.getRepository(UserDoctor).count({ where: { company_id: companyId, campaign_id: Number(campaign.id) } });
    return this.ds.getRepository(UserDoctor).count({ where: { company_id: companyId, doctor_id: Number(campaign.doctor_id) } });
  }

  /** Step 1: read the file or sheet link; the rows wait in memory and the caller gets the headers and a sample. */
  async start(user: TenantPrincipal, campaignId: number, file: { buffer: Buffer; originalname?: string } | undefined, sheetUrl?: string) {
    const { companyId } = await this.campaignFor(user, campaignId, { needActive: true });
    const url = (sheetUrl || '').trim();
    if (!file && !url) throw new BadRequestException('ارفع ملفًا أو أضف رابط Google Sheets');
    const buffer = file ? file.buffer : await this.source.fetch(url);
    const sheet = await parseLeadSheet(buffer, file ? undefined : GOOGLE_CSV_DELIMITER);
    if (!sheet.rows.length) throw new BadRequestException('لا توجد صفوف في الملف؛ تأكد أن الصف الأول عناوين الأعمدة وتحته البيانات');
    const filename = file ? (file.originalname ?? null) : url.slice(0, 500);
    const rawToken = this.pending.put<RawPending>({ kind: 'raw', companyId, userId: user.id, campaignId, filename, headers: sheet.headers, rows: sheet.rows });
    if (!rawToken) throw new HttpException('توجد عمليات رفع كثيرة حاليًا، حاول بعد دقائق', HttpStatus.TOO_MANY_REQUESTS);
    return {
      rawToken,
      headers: sheet.headers,
      totalRows: sheet.rows.length,
      sampleRows: sheet.rows.slice(0, 5),
      sheetWarning: sheet.tabCount > 1 ? SHEET_TAB_WARNING(sheet.tabCount) : null,
      sheetTabCount: file ? sheet.tabCount : null,
      sourceEncoding: sheet.sourceEncoding,
    };
  }

  /** Step 2: apply the column mapping and preview what would be saved. */
  async columns(user: TenantPrincipal, campaignId: number, rawToken: string, dto: ColumnsDto) {
    const { companyId, campaign } = await this.campaignFor(user, campaignId, { needActive: true });
    const raw = this.pending.get(rawToken, 'raw', companyId, campaignId) as RawPending | null;
    if (!raw) throw new NotFoundException({ message: 'انتهت صلاحية الرفع، ارفع الملف مرة أخرى', code: 'UPLOAD_EXPIRED' });
    if (!dto.phone) throw new BadRequestException('لازم تختار عمود الرقم');
    const map: ColumnMap = { phone: dto.phone, name: dto.name, nameBackup: dto.nameBackup, phoneBackup: dto.phoneBackup, whatsapp: dto.whatsapp, whatsappBackup: dto.whatsappBackup };
    for (const [k, v] of Object.entries(map)) if (v && !raw.headers.includes(v)) throw new BadRequestException(`العمود "${v}" غير موجود في الملف (${k})`);
    let serviceId: number | null = null;
    if (dto.serviceId !== undefined && dto.serviceId !== null) {
      const svc = await this.ds.getRepository(Service).findOne({ where: { id: dto.serviceId, company_id: companyId } });
      if (!svc || !svc.active) throw new BadRequestException('الخدمة غير موجودة أو متوقفة');
      serviceId = Number(svc.id);
    } else if (campaign.service_id != null) {
      serviceId = Number(campaign.service_id); // the campaign's own service, when the upload names none
    }

    // which numbers the company already has: one lookup for every candidate phone in the file
    const candidates = new Set<string>();
    for (const r of raw.rows) {
      for (const c of [map.phone, map.phoneBackup]) {
        const p = c ? extractPhone(r[c]) : null;
        if (p) candidates.add(p);
      }
    }
    const known = await knownPhoneKeys(this.ds.manager, companyId, [...candidates]);
    const cleaned = cleanLeadRows(raw.rows, map, (k) => known.has(k));

    const batchToken = this.pending.put<BatchPending>({
      kind: 'batch', companyId, userId: user.id, campaignId, filename: raw.filename, valid: cleaned.valid, totalRows: raw.rows.length,
      duplicateCount: cleaned.duplicateCount, invalidCount: cleaned.invalidCount, serviceId, rejected: cleaned.rejected,
    });
    if (!batchToken) throw new HttpException('توجد عمليات رفع كثيرة حاليًا، حاول بعد دقائق', HttpStatus.TOO_MANY_REQUESTS);
    const linkedRepCount = await this.linkedReps(companyId, campaign);
    return {
      batchToken,
      columnsUsed: map,
      totalRows: raw.rows.length,
      validCount: cleaned.valid.length,
      duplicateCount: cleaned.duplicateCount,
      invalidCount: cleaned.invalidCount,
      rejected: cleaned.rejected.slice(0, 100),
      linkedRepCount,
      noLinkedReps: linkedRepCount === 0,
      warning: linkedRepCount === 0 ? NO_LINKED_REPS_WARNING : null,
    };
  }

  /** Step 3: save. Without any linked rep the leads would sit unclaimable, so that needs `force`. */
  async confirm(user: TenantPrincipal, campaignId: number, token: string, force: boolean) {
    const { companyId, campaign } = await this.campaignFor(user, campaignId, { needActive: true });
    const batch = this.pending.get(token, 'batch', companyId, campaignId) as BatchPending | null;
    if (!batch) throw new NotFoundException({ message: 'انتهت صلاحية الرفع، ارفع الملف مرة أخرى', code: 'UPLOAD_EXPIRED' });
    if (!force && (await this.linkedReps(companyId, campaign)) === 0) {
      throw new ConflictException({ message: NO_LINKED_REPS_WARNING, code: 'NO_LINKED_REPS' });
    }
    this.pending.delete(token); // a double tap on "confirm" must not save twice
    const res = await this.ds.transaction((em) =>
      commitLeadBatch(em, {
        companyId, campaignId, userId: user.id, filename: batch.filename, totalRows: batch.totalRows, duplicateCount: batch.duplicateCount,
        invalidCount: batch.invalidCount, serviceId: batch.serviceId, source: 'upload', leads: batch.valid.map((l) => ({ name: l.name, phone: l.phone, whatsapp: l.whatsapp })),
      }),
    );
    return { ok: true, uploadId: res.uploadId, validCount: res.validCount, staleDuplicateCount: res.staleDuplicateCount };
  }

  async cancel(user: TenantPrincipal, campaignId: number, token: string) {
    const { companyId } = await this.campaignFor(user, campaignId);
    for (const kind of ['raw', 'batch'] as const) if (this.pending.get(token, kind, companyId, campaignId)) this.pending.delete(token);
    return { ok: true };
  }

  /** A campaign's uploads, newest first, with how many of their leads are still waiting and how many were worked. */
  async list(user: TenantPrincipal, campaignId: number) {
    const { companyId } = await this.campaignFor(user, campaignId);
    const rows = await this.ds
      .getRepository(Upload)
      .createQueryBuilder('u')
      .leftJoin('users', 'usr', 'usr.id = u.uploaded_by')
      .select(['u.id AS id', 'u.filename AS filename', 'u.total_rows AS total_rows', 'u.valid_count AS valid_count', 'u.duplicate_count AS duplicate_count', 'u.invalid_count AS invalid_count', 'u.created_at AS created_at', 'u.uploaded_by AS uploaded_by', 'usr.name AS uploaded_by_name'])
      .addSelect((q) => q.select('COUNT(*)').from(Lead, 'l').where("l.company_id = u.company_id AND l.upload_id = u.id AND l.owner_user_id IS NULL AND l.first_claimed_at IS NULL AND l.status <> 'archived'"), 'remaining')
      .addSelect(
        (q) => q.select('COUNT(*)').from(Lead, 'l').where("l.company_id = u.company_id AND l.upload_id = u.id AND l.status <> 'archived' AND (l.status <> :fresh OR l.first_claimed_at IS NOT NULL)", { fresh: 'new' }),
        'contacted',
      )
      .where('u.company_id = :c AND u.campaign_id = :camp', { c: companyId, camp: campaignId })
      // an upload that was undone in full (every lead archived) leaves the list, as it did when its leads were deleted
      .andWhere("(EXISTS (SELECT 1 FROM leads la WHERE la.company_id = u.company_id AND la.upload_id = u.id AND la.status <> 'archived') OR NOT EXISTS (SELECT 1 FROM leads lb WHERE lb.company_id = u.company_id AND lb.upload_id = u.id))")
      .orderBy('u.created_at', 'DESC')
      .addOrderBy('u.id', 'DESC')
      .getRawMany();
    return rows.map((r) => ({
      id: Number(r.id), filename: r.filename, totalRows: Number(r.total_rows), validCount: Number(r.valid_count), duplicateCount: Number(r.duplicate_count),
      invalidCount: Number(r.invalid_count), createdAt: r.created_at, uploadedBy: r.uploaded_by, uploadedByName: r.uploaded_by_name ?? null,
      remainingLeadCount: Number(r.remaining), contactedCount: Number(r.contacted),
    }));
  }

  /**
   * Undoes an upload: its leads that nobody touched move to the archived ones (nothing is removed from the database,
   * and their numbers are freed so a corrected file can be uploaded again). Leads with a call result, a booking or a
   * handover stay as they are.
   */
  async undo(user: TenantPrincipal, campaignId: number, uploadId: number) {
    const { companyId } = await this.campaignFor(user, campaignId);
    const upload = await this.ds.getRepository(Upload).findOne({ where: { id: uploadId, company_id: companyId, campaign_id: campaignId } });
    if (!upload) throw new NotFoundException('عملية الرفع غير موجودة');
    return this.ds.transaction(async (em) => {
      const all = await em.query('SELECT id FROM leads WHERE company_id = ? AND upload_id = ? FOR UPDATE', [companyId, uploadId]);
      const ids: number[] = all.map((r: any) => Number(r.id));
      if (!ids.length) return { ok: true, deletedCount: 0, skippedCount: 0 };
      const used = new Set<number>();
      for (const part of chunks(ids, 1000)) {
        for (const table of ['call_results', 'bookings', 'lead_handovers']) {
          const r = await em.query(`SELECT DISTINCT lead_id FROM ${table} WHERE company_id = ? AND lead_id IN (${part.map(() => '?').join(',')})`, [companyId, ...part]);
          r.forEach((x: any) => used.add(Number(x.lead_id)));
        }
      }
      const doomed = ids.filter((i) => !used.has(i));
      let archived = 0;
      for (const part of chunks(doomed, 1000)) archived += await archiveLeads(em, companyId, part, user.id);
      // the upload row stays: its archived leads still point at it
      return { ok: true, deletedCount: archived, archived: true, skippedCount: ids.length - doomed.length };
    });
  }
}
