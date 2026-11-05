import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { guessSheetColumns } from '../../common/sheet/guess-columns';
import { cleanLeadRows, ColumnMap, parseLeadSheet } from '../../common/sheet/lead-sheet';
import { extractPhone } from '../../common/phone/phone';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { DoctorSheet } from '../../domain/core/doctor-sheet.entity';
import { Service } from '../../domain/core/service.entity';
import { CreateSheetDto, UpdateSheetDto } from './dto/sheets.dto';
import { SheetSource } from './sheet-source';
import { SheetWriter } from './sheet-writer';
import { MARK_DUPLICATE, MARK_INVALID, SheetWriteBackService } from './sheet-writeback.service';
import { commitLeadBatch, knownPhoneKeys } from './uploads.service';

const POLL_TICK_MS = 60 * 1000;

const view = (s: DoctorSheet) => ({
  id: Number(s.id), doctorId: Number(s.doctor_id), campaignId: Number(s.campaign_id), label: s.label, sheetUrl: s.sheet_url,
  columns: JSON.parse(s.columns_json) as ColumnMap, serviceId: s.service_id === null ? null : Number(s.service_id), intervalMinutes: s.interval_minutes,
  enabled: !!s.enabled, nextPollAt: s.next_poll_at, lastPolledAt: s.last_polled_at, lastStatus: s.last_status, lastMessage: s.last_message,
  lastAdded: s.last_added, totalAdded: s.total_added, createdAt: s.created_at,
  statusColumn: s.status_column, writeBack: !!s.write_back, writeError: s.write_error, lastWrittenAt: s.last_written_at,
});

/** Google Sheets that feed a doctor's pool on their own: setup, "check now", and the background poller. */
@Injectable()
export class DoctorSheetsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DoctorSheets');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly source: SheetSource,
    private readonly writer: SheetWriter,
    private readonly writeBack: SheetWriteBackService,
  ) {}

  onApplicationBootstrap() {
    // Off under test (the suites poll by hand) and wherever SHEETS_POLLER=off.
    if (process.env.NODE_ENV === 'test' || process.env.SHEETS_POLLER === 'off') return;
    this.timer = setInterval(() => void this.pollDue().then(() => this.writeBack.syncDue()).catch((e) => this.log.error(e?.message ?? e)), POLL_TICK_MS);
    this.timer.unref?.();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async doctorFor(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    const doctor = await this.ds.getRepository(Doctor).findOne({ where: { id: doctorId, company_id: companyId } });
    const all = hasPermission(user, 'scope.all_teams');
    if (!doctor || (!all && (user.team_id === null || doctor.team_id !== user.team_id))) throw new NotFoundException('الدكتور ده مش موجود');
    return { companyId, doctor };
  }

  private async sheetFor(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const sheet = await this.ds.getRepository(DoctorSheet).findOne({ where: { id, company_id: companyId } });
    if (!sheet) throw new NotFoundException('الشيت ده مش موجود');
    await this.doctorFor(user, Number(sheet.doctor_id));
    return sheet;
  }

  /** Headers, a sample and a guess of the mapping, so the admin can pick columns before saving a sheet. */
  async headers(user: TenantPrincipal, sheetUrl: string) {
    tenantScope(user);
    const sheet = await parseLeadSheet(await this.source.fetch(sheetUrl));
    if (!sheet.headers.length) throw new BadRequestException('الشيت فاضي - اتأكد إن الصف الأول عناوين الأعمدة');
    return { headers: sheet.headers, totalRows: sheet.rows.length, sampleRows: sheet.rows.slice(0, 5), guess: guessSheetColumns(sheet.headers) };
  }

  async list(user: TenantPrincipal, doctorId: number) {
    const { companyId } = await this.doctorFor(user, doctorId);
    const rows = await this.ds.getRepository(DoctorSheet).find({ where: { company_id: companyId, doctor_id: doctorId }, order: { id: 'ASC' } });
    return rows.map(view);
  }

  private async checkColumns(companyId: string, map: ColumnMap, serviceId: number | null | undefined, headers?: string[]) {
    if (!map?.phone) throw new BadRequestException('لازم تختار عمود الرقم');
    if (headers) for (const [k, v] of Object.entries(map)) if (v && !headers.includes(v)) throw new BadRequestException(`العمود "${v}" مش موجود في الشيت (${k})`);
    if (serviceId) {
      const svc = await this.ds.getRepository(Service).findOne({ where: { id: serviceId, company_id: companyId } });
      if (!svc || !svc.active) throw new BadRequestException('الخدمة دي مش موجودة أو متوقفة');
    }
  }

  /** The doctor's one automatic-sheet campaign, created on first use. */
  private async autoCampaign(companyId: string, doctor: Doctor) {
    const name = `شيت ${doctor.name} (تلقائي)`;
    const repo = this.ds.getRepository(Campaign);
    const found = await repo.findOne({ where: { company_id: companyId, doctor_id: Number(doctor.id), name } });
    return Number((found ?? (await repo.save(repo.create({ company_id: companyId, doctor_id: Number(doctor.id), name })))).id);
  }

  async create(user: TenantPrincipal, doctorId: number, dto: CreateSheetDto) {
    const { companyId, doctor } = await this.doctorFor(user, doctorId);
    const bytes = await this.source.fetch(dto.sheetUrl);
    const sheet = await parseLeadSheet(bytes);
    const map = this.mapOf(dto.columns);
    await this.checkColumns(companyId, map, dto.serviceId, sheet.headers);
    const repo = this.ds.getRepository(DoctorSheet);
    const saved = await repo.save(
      repo.create({
        company_id: companyId, doctor_id: doctorId, campaign_id: await this.autoCampaign(companyId, doctor), label: dto.label, sheet_url: dto.sheetUrl.trim(),
        columns_json: JSON.stringify(map), service_id: dto.serviceId ?? null, interval_minutes: dto.intervalMinutes ?? 30, enabled: true, next_poll_at: new Date(),
        status_column: dto.statusColumn?.trim() || 'حالة النظام', write_back: false,
      }),
    );
    if (dto.writeBack) {
      try { await this.turnOnWriteBack(saved); } catch (e) { await repo.delete({ id: saved.id }); throw e; }
    }
    const firstPoll = await this.poll(await repo.findOneByOrFail({ id: saved.id }), bytes);
    return { ...view(await repo.findOneByOrFail({ id: saved.id })), firstPoll };
  }

  async update(user: TenantPrincipal, id: number, dto: UpdateSheetDto) {
    const sheet = await this.sheetFor(user, id);
    if (dto.columns !== undefined) {
      const map = this.mapOf(dto.columns);
      await this.checkColumns(sheet.company_id, map, undefined);
      sheet.columns_json = JSON.stringify(map);
    }
    if (dto.serviceId !== undefined) {
      await this.checkColumns(sheet.company_id, JSON.parse(sheet.columns_json), dto.serviceId);
      sheet.service_id = dto.serviceId;
    }
    if (dto.statusColumn !== undefined) {
      sheet.status_column = dto.statusColumn.trim() || 'حالة النظام';
      // the leads' states were written under the old column; they are written again under the new one
      await this.ds.query('UPDATE leads SET sheet_synced_status = NULL WHERE company_id = ? AND source_sheet_id = ?', [sheet.company_id, sheet.id]);
    }
    if (dto.writeBack === true && !sheet.write_back) await this.turnOnWriteBack(sheet);
    else if (dto.statusColumn !== undefined && dto.writeBack !== false && sheet.write_back) await this.writeBack.prepare(sheet);
    if (dto.writeBack === false) sheet.write_back = false;
    if (dto.label !== undefined) sheet.label = dto.label;
    if (dto.intervalMinutes !== undefined) sheet.interval_minutes = dto.intervalMinutes;
    if (dto.enabled !== undefined) {
      sheet.enabled = dto.enabled;
      if (dto.enabled) sheet.next_poll_at = new Date();
    }
    return view(await this.ds.getRepository(DoctorSheet).save(sheet));
  }

  async remove(user: TenantPrincipal, id: number) {
    const sheet = await this.sheetFor(user, id);
    await this.ds.query('UPDATE leads SET source_sheet_id = NULL, source_sheet_row = NULL, sheet_synced_status = NULL WHERE company_id = ? AND source_sheet_id = ?', [sheet.company_id, id]);
    await this.ds.getRepository(DoctorSheet).delete({ company_id: sheet.company_id, id });
    return { ok: true };
  }

  /** "Check now". */
  async pollNow(user: TenantPrincipal, id: number) {
    const sheet = await this.sheetFor(user, id);
    const result = await this.poll(sheet);
    return { ...result, sheet: view(await this.ds.getRepository(DoctorSheet).findOneByOrFail({ id })) };
  }

  /** What the sheet screen shows about writing back: whether the platform can, and the address to share the sheet with. */
  writerInfo() { return { configured: this.writer.configured(), email: this.writer.email() }; }

  private async turnOnWriteBack(sheet: DoctorSheet) {
    if (!this.writer.configured()) throw new BadRequestException('الكتابة في الشيتات مش متفعّلة على المنصة');
    await this.writeBack.prepare(sheet);
    sheet.write_back = true;
    sheet.write_error = null;
    if (sheet.id) await this.ds.getRepository(DoctorSheet).update({ id: sheet.id }, { write_back: true, write_error: null });
  }

  private mapOf(c: Partial<ColumnMap>): ColumnMap {
    const out: ColumnMap = { phone: String(c?.phone ?? '') };
    for (const k of ['name', 'nameBackup', 'phoneBackup', 'whatsapp', 'whatsappBackup'] as const) if (c?.[k]) out[k] = c[k];
    return out;
  }

  /** Reads the sheet and adds the numbers the company does not have yet. Failures are recorded on the sheet, never thrown. */
  async poll(sheet: DoctorSheet, bytes?: Buffer): Promise<{ status: 'ok' | 'error'; added: number; message: string | null }> {
    const repo = this.ds.getRepository(DoctorSheet);
    const now = new Date();
    let status: 'ok' | 'error' = 'ok';
    let added = 0;
    let message: string | null = null;
    try {
      const parsed = await parseLeadSheet(bytes ?? (await this.source.fetch(sheet.sheet_url)));
      const map = JSON.parse(sheet.columns_json) as ColumnMap;
      const missing = [map.phone].filter((c) => !parsed.headers.includes(c));
      if (missing.length) throw new BadRequestException(`عمود الرقم "${missing[0]}" اختفى من الشيت`);
      // rows the system already marked (taken, duplicate, wrong number) are never looked at again
      let rows = parsed.rows;
      let rowNumbers = parsed.rowNumbers;
      if (sheet.write_back && parsed.headers.includes(sheet.status_column)) {
        const open = rows.map((r) => !String(r[sheet.status_column] ?? '').trim());
        rows = rows.filter((_, i) => open[i]);
        rowNumbers = rowNumbers.filter((_, i) => open[i]);
      }
      const keys = new Set<string>();
      for (const r of rows) for (const c of [map.phone, map.phoneBackup]) { const p = c ? extractPhone(r[c]) : null; if (p) keys.add(p); }
      const known = await knownPhoneKeys(this.ds.manager, sheet.company_id, [...keys]);
      const cleaned = cleanLeadRows(rows, map, (k) => known.has(k), rowNumbers);
      if (cleaned.valid.length) {
        const res = await this.ds.transaction(async (em) => {
          const r = await commitLeadBatch(em, {
            companyId: sheet.company_id, campaignId: Number(sheet.campaign_id), userId: null, filename: sheet.label, totalRows: parsed.rows.length,
            duplicateCount: cleaned.duplicateCount, invalidCount: cleaned.invalidCount, serviceId: sheet.service_id === null ? null : Number(sheet.service_id),
            source: 'sheet', leads: cleaned.valid.map((l) => ({ name: l.name, phone: l.phone, whatsapp: l.whatsapp })),
          });
          // every lead remembers the sheet and the row it was read from
          for (let i = 0; i < cleaned.valid.length; i += 300) {
            const part = cleaned.valid.slice(i, i + 300);
            await em.query(
              `UPDATE leads l JOIN (${part.map(() => 'SELECT ? AS phone, ? AS row_no').join(' UNION ALL ')}) t ON t.phone = l.phone
               SET l.source_sheet_id = ?, l.source_sheet_row = t.row_no WHERE l.company_id = ? AND l.upload_id = ?`,
              [...part.flatMap((l) => [l.phone, l.row]), sheet.id, sheet.company_id, r.uploadId],
            );
          }
          return r;
        });
        added = res.validCount;
      }
      if (sheet.write_back) {
        await this.writeBack.markRows(sheet, parsed, cleaned.rejected.map((r) => ({ row: r.row, value: r.reason === 'مكرر' ? MARK_DUPLICATE : MARK_INVALID })));
        await this.writeBack.syncSheet(sheet);
      }
    } catch (e: any) {
      status = 'error';
      message = String(e?.response?.message ?? e?.message ?? 'خطأ').slice(0, 500);
    }
    await repo.update(
      { id: sheet.id },
      {
        last_polled_at: now, last_status: status, last_message: message, last_added: added,
        total_added: () => `total_added + ${Math.max(0, Math.floor(added))}` as any,
        next_poll_at: new Date(now.getTime() + sheet.interval_minutes * 60000),
      },
    );
    return { status, added, message };
  }

  /** Polls every enabled sheet that is due, one at a time. A second tick never overlaps a running one. */
  async pollDue(at = new Date(), limit = 20) {
    if (this.running) return 0;
    this.running = true;
    try {
      const due = await this.ds
        .getRepository(DoctorSheet)
        .createQueryBuilder('s')
        .where('s.enabled = 1 AND (s.next_poll_at IS NULL OR s.next_poll_at <= :at)', { at })
        .orderBy('s.next_poll_at', 'ASC')
        .limit(limit)
        .getMany();
      for (const s of due) await this.poll(s);
      return due.length;
    } finally {
      this.running = false;
    }
  }
}
