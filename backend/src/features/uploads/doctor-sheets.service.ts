import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { LiveService } from '../live/live.service';
import { CompanyCache } from '../../common/cache/company-cache.service';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GOOGLE_CSV_DELIMITER } from '../../common/sheet/google-sheet';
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
import { commitLeadBatch, knownPhoneKeys } from './uploads.service';
import { PlanLimitsService } from '../../modules/subscriptions/plan-limits.service';
import { FIRST_READ_ACTS_ON_DAYS, recordReturn, rowKey, rowRegisteredAt } from '../leads/lead-returns';

const POLL_TICK_MS = 60 * 1000;
/** The longest one sheet may hold the poller: a read that hangs (a dead DB connection, a stuck download) is left behind. */
const SHEET_POLL_LIMIT_MS = 2 * 60 * 1000;
/** A tick still marked running after this long is treated as dead, so one hang can never stop every later tick. */
const STUCK_TICK_MS = 15 * 60 * 1000;

const view = (s: DoctorSheet) => ({
  id: Number(s.id), doctorId: s.doctor_id == null ? null : Number(s.doctor_id), campaignId: Number(s.campaign_id), label: s.label, sheetUrl: s.sheet_url,
  columns: JSON.parse(s.columns_json) as ColumnMap, serviceId: s.service_id === null ? null : Number(s.service_id), intervalMinutes: s.interval_minutes,
  enabled: !!s.enabled, nextPollAt: s.next_poll_at, lastPolledAt: s.last_polled_at, lastStatus: s.last_status, lastMessage: s.last_message,
  lastAdded: s.last_added, totalAdded: s.total_added, createdAt: s.created_at,
});

/** Google Sheets that feed a doctor's pool on their own: setup, "check now", and the background poller. */
@Injectable()
export class DoctorSheetsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DoctorSheets');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private runningSince = 0;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly source: SheetSource,
    private readonly limits: PlanLimitsService,
    @Optional() private readonly live?: LiveService,
    @Optional() private readonly cache?: CompanyCache,
  ) {}

  onApplicationBootstrap() {
    // Off under test (the suites poll by hand) and wherever SHEETS_POLLER=off.
    if (process.env.NODE_ENV === 'test' || process.env.SHEETS_POLLER === 'off') return;
    this.timer = setInterval(() => void this.pollDue().catch((e) => this.log.error(e?.message ?? e)), POLL_TICK_MS);
    this.timer.unref?.();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async doctorFor(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    const doctor = await this.ds.getRepository(Doctor).findOne({ where: { id: doctorId, company_id: companyId } });
    const all = hasPermission(user, 'scope.all_teams');
    if (!doctor || (!all && (user.team_id === null || doctor.team_id !== user.team_id))) throw new NotFoundException('الطبيب غير موجود');
    return { companyId, doctor };
  }

  private async sheetFor(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const sheet = await this.ds.getRepository(DoctorSheet).findOne({ where: { id, company_id: companyId } });
    if (!sheet) throw new NotFoundException('الشيت غير موجود');
    if (sheet.doctor_id != null) await this.doctorFor(user, Number(sheet.doctor_id));
    return sheet;
  }

  /** Headers, a sample and a guess of the mapping, so the admin can pick columns before saving a sheet. */
  async headers(user: TenantPrincipal, sheetUrl: string) {
    tenantScope(user);
    const sheet = await parseLeadSheet(await this.source.fetch(sheetUrl), GOOGLE_CSV_DELIMITER);
    if (!sheet.headers.length) throw new BadRequestException('الشيت فارغ؛ تأكد أن الصف الأول عناوين الأعمدة');
    return { headers: sheet.headers, totalRows: sheet.rows.length, sampleRows: sheet.rows.slice(0, 5), guess: guessSheetColumns(sheet.headers) };
  }

  async list(user: TenantPrincipal, doctorId: number) {
    const { companyId } = await this.doctorFor(user, doctorId);
    const rows = await this.ds.getRepository(DoctorSheet).find({ where: { company_id: companyId, doctor_id: doctorId }, order: { id: 'ASC' } });
    return rows.map(view);
  }

  private async checkColumns(companyId: string, map: ColumnMap, serviceId: number | null | undefined, headers?: string[]) {
    if (!map?.phone) throw new BadRequestException('لازم تختار عمود الرقم');
    if (headers) for (const [k, v] of Object.entries(map)) if (v && !headers.includes(v)) throw new BadRequestException(`العمود "${v}" غير موجود في الشيت (${k})`);
    if (serviceId) {
      const svc = await this.ds.getRepository(Service).findOne({ where: { id: serviceId, company_id: companyId } });
      if (!svc || !svc.active) throw new BadRequestException('الخدمة غير موجودة أو متوقفة');
    }
  }

  /** The doctor's one automatic-sheet campaign, created on first use. */
  private async autoCampaign(companyId: string, doctor: Doctor) {
    const name = `شيت ${doctor.name} (تلقائي)`;
    const repo = this.ds.getRepository(Campaign);
    const found = await repo.findOne({ where: { company_id: companyId, doctor_id: Number(doctor.id), name } });
    return Number((found ?? (await repo.save(repo.create({ company_id: companyId, doctor_id: Number(doctor.id), name })))).id);
  }

  /** The campaign a sheet feeds: the one named (it must be this doctor's), else the doctor's automatic-sheet campaign. */
  private async campaignFor(companyId: string, doctor: Doctor, campaignId?: number) {
    if (!campaignId) return this.autoCampaign(companyId, doctor);
    const found = await this.ds.getRepository(Campaign).findOne({ where: { id: campaignId, company_id: companyId, doctor_id: Number(doctor.id) } });
    if (!found) throw new BadRequestException('الحملة غير موجودة أو لا تتبع هذا الطبيب');
    return Number(found.id);
  }

  /**
   * One Google Sheet feeds one doctor. The same sheet linked again to another doctor's campaign split its rows between
   * the doctors (whichever link read first took the lead), so a doctor's report missed leads that were his.
   * Links of the same doctor are fine (the second just finds every number known); stopped links do not count.
   */
  private async assertSheetFree(companyId: string, sheetUrl: string, doctorId: number | null, exceptId?: number) {
    const key = /\/d\/([A-Za-z0-9_-]{10,})/.exec(sheetUrl)?.[1] ?? sheetUrl.trim();
    const rows = await this.ds.query(
      `SELECT s.id, s.doctor_id AS doctorId, c.name AS campaign, d.name AS doctor FROM doctor_sheets s
       LEFT JOIN campaigns c ON c.company_id = s.company_id AND c.id = s.campaign_id
       LEFT JOIN doctors d ON d.company_id = s.company_id AND d.id = s.doctor_id
       WHERE s.company_id = ? AND s.enabled = 1 AND s.id <> ? AND s.sheet_url LIKE ?`,
      [companyId, exceptId ?? 0, `%${key.replace(/[\\%_]/g, (m) => `\\${m}`)}%`]);
    const other = rows.find((r: any) => (r.doctorId == null ? null : Number(r.doctorId)) !== doctorId);
    if (other) {
      throw new BadRequestException(`الشيت ده مربوط بالفعل على حملة «${other.campaign ?? ''}»${other.doctor ? ` للدكتور ${other.doctor}` : ''}، ومينفعش نفس الشيت يتربط على دكتور تاني. أوقف الربط القديم الأول.`);
    }
  }

  async create(user: TenantPrincipal, doctorId: number, dto: CreateSheetDto) {
    const { companyId, doctor } = await this.doctorFor(user, doctorId);
    await this.limits.assertRoom(companyId, 'sheets', user); // the plan's max_sheet_links
    const bytes = await this.source.fetch(dto.sheetUrl);
    const sheet = await parseLeadSheet(bytes, GOOGLE_CSV_DELIMITER);
    const map = this.mapOf(dto.columns);
    await this.checkColumns(companyId, map, dto.serviceId, sheet.headers);
    await this.assertSheetFree(companyId, dto.sheetUrl, doctorId);
    const repo = this.ds.getRepository(DoctorSheet);
    const saved = await repo.save(
      repo.create({
        company_id: companyId, doctor_id: doctorId, campaign_id: await this.campaignFor(companyId, doctor, dto.campaignId), label: dto.label, sheet_url: dto.sheetUrl.trim(),
        columns_json: JSON.stringify(map), service_id: dto.serviceId ?? null, interval_minutes: dto.intervalMinutes ?? 30, enabled: true, next_poll_at: new Date(),
      }),
    );
    const firstPoll = await this.poll(await repo.findOneByOrFail({ id: saved.id }), bytes);
    return { ...view(await repo.findOneByOrFail({ id: saved.id })), firstPoll };
  }

  /** A campaign's sheets (the campaign wizard's sheet step). */
  async listForCampaign(user: TenantPrincipal, campaignId: number) {
    const companyId = tenantScope(user) as string;
    const rows = await this.ds.getRepository(DoctorSheet).find({ where: { company_id: companyId, campaign_id: campaignId }, order: { id: 'ASC' } });
    return rows.map(view);
  }

  /** Adds a sheet straight to a campaign, of one doctor or several; its leads take the campaign's service unless one is named. */
  async createForCampaign(user: TenantPrincipal, campaignId: number, dto: CreateSheetDto) {
    const companyId = tenantScope(user) as string;
    const campaign = await this.ds.getRepository(Campaign).findOne({ where: { id: campaignId, company_id: companyId } });
    if (!campaign) throw new NotFoundException('الحملة غير موجودة');
    if (campaign.doctor_id != null) await this.doctorFor(user, Number(campaign.doctor_id));
    await this.limits.assertRoom(companyId, 'sheets', user); // the plan's max_sheet_links
    const bytes = await this.source.fetch(dto.sheetUrl);
    const sheet = await parseLeadSheet(bytes, GOOGLE_CSV_DELIMITER);
    const map = this.mapOf(dto.columns);
    const serviceId = dto.serviceId ?? (campaign.service_id == null ? null : Number(campaign.service_id));
    await this.checkColumns(companyId, map, serviceId, sheet.headers);
    await this.assertSheetFree(companyId, dto.sheetUrl, campaign.doctor_id == null ? null : Number(campaign.doctor_id));
    const repo = this.ds.getRepository(DoctorSheet);
    const saved = await repo.save(
      repo.create({
        company_id: companyId, doctor_id: campaign.doctor_id == null ? null : Number(campaign.doctor_id), campaign_id: Number(campaign.id), label: dto.label,
        sheet_url: dto.sheetUrl.trim(), columns_json: JSON.stringify(map), service_id: serviceId, interval_minutes: dto.intervalMinutes ?? 30, enabled: true, next_poll_at: new Date(),
      }),
    );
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
    if (dto.label !== undefined) sheet.label = dto.label;
    if (dto.intervalMinutes !== undefined && dto.intervalMinutes !== sheet.interval_minutes) {
      // the new period counts from the last check, so shortening it takes effect at once instead of after the old wait
      sheet.interval_minutes = dto.intervalMinutes;
      sheet.next_poll_at = new Date((sheet.last_polled_at ?? new Date()).getTime() + dto.intervalMinutes * 60000);
    }
    if (dto.enabled !== undefined) {
      if (dto.enabled && !sheet.enabled) await this.assertSheetFree(sheet.company_id, sheet.sheet_url, sheet.doctor_id == null ? null : Number(sheet.doctor_id), Number(sheet.id));
      sheet.enabled = dto.enabled;
      if (dto.enabled) sheet.next_poll_at = new Date();
    }
    return view(await this.ds.getRepository(DoctorSheet).save(sheet));
  }

  async remove(user: TenantPrincipal, id: number) {
    const sheet = await this.sheetFor(user, id);
    await this.ds.query('UPDATE leads SET source_sheet_id = NULL, source_sheet_row = NULL WHERE company_id = ? AND source_sheet_id = ?', [sheet.company_id, id]);
    await this.ds.getRepository(DoctorSheet).delete({ company_id: sheet.company_id, id });
    return { ok: true };
  }

  /** Moves one sheet to another campaign of the company: its next reads feed that campaign (leads already in stay put). */
  async move(user: TenantPrincipal, id: number, campaignId: unknown) {
    const sheet = await this.sheetFor(user, id);
    const toId = Number(campaignId);
    if (!Number.isInteger(toId) || toId <= 0) throw new BadRequestException('اختر الحملة التي يُنقل إليها الشيت');
    const to = await this.ds.getRepository(Campaign).findOne({ where: { id: toId, company_id: sheet.company_id } });
    if (!to) throw new NotFoundException('الحملة غير موجودة');
    if (to.doctor_id != null) await this.doctorFor(user, Number(to.doctor_id));
    if (sheet.enabled) await this.assertSheetFree(sheet.company_id, sheet.sheet_url, to.doctor_id == null ? null : Number(to.doctor_id), Number(sheet.id));
    // a service that is the old campaign's gives way to the new campaign's; one of the sheet's own goes along
    const from = await this.ds.getRepository(Campaign).findOne({ where: { id: Number(sheet.campaign_id), company_id: sheet.company_id } });
    const follows = sheet.service_id != null && from?.service_id != null && Number(sheet.service_id) === Number(from.service_id);
    await this.ds.getRepository(DoctorSheet).update({ company_id: sheet.company_id, id }, { campaign_id: toId, doctor_id: to.doctor_id == null ? null : Number(to.doctor_id), ...(follows ? { service_id: to.service_id ?? null } : {}) } as any);
    return { ...view(await this.ds.getRepository(DoctorSheet).findOneByOrFail({ id })), campaignName: to.name };
  }

  /** "Check now". */
  async pollNow(user: TenantPrincipal, id: number) {
    const sheet = await this.sheetFor(user, id);
    const result = await this.poll(sheet);
    return { ...result, sheet: view(await this.ds.getRepository(DoctorSheet).findOneByOrFail({ id })) };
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
      const parsed = await parseLeadSheet(bytes ?? (await this.source.fetch(sheet.sheet_url)), GOOGLE_CSV_DELIMITER);
      const map = JSON.parse(sheet.columns_json) as ColumnMap;
      const missing = [map.phone].filter((c) => !parsed.headers.includes(c));
      if (missing.length) throw new BadRequestException(`عمود الرقم "${missing[0]}" اختفى من الشيت`);
      // Every row is checked against the database by phone: numbers the company already has (in any status, with any rep)
      // are never inserted again, so they can never reach the call center twice. Unknown numbers enter as 'new' (not called yet).
      const rows = parsed.rows;
      const rowNumbers = parsed.rowNumbers;
      const keys = new Set<string>();
      for (const r of rows) for (const c of [map.phone, map.phoneBackup]) { const p = c ? extractPhone(r[c]) : null; if (p) keys.add(p); }
      const known = await knownPhoneKeys(this.ds.manager, sheet.company_id, [...keys]);
      const cleaned = cleanLeadRows(rows, map, (k) => known.has(k), rowNumbers);
      if (cleaned.valid.length) {
        const res = await this.ds.transaction(async (em) => {
          // the sheet's own service (an implants sheet in an orthodontics campaign), else its campaign's as it is now
          const [c] = sheet.service_id === null ? await em.query('SELECT service_id AS serviceId FROM campaigns WHERE company_id = ? AND id = ?', [sheet.company_id, sheet.campaign_id]) : [];
          const serviceId = sheet.service_id ?? c?.serviceId ?? null;
          const r = await commitLeadBatch(em, {
            companyId: sheet.company_id, campaignId: Number(sheet.campaign_id), userId: null, filename: sheet.label, totalRows: parsed.rows.length,
            duplicateCount: cleaned.duplicateCount, invalidCount: cleaned.invalidCount, serviceId: serviceId === null ? null : Number(serviceId),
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
      // what the read found, kept on the sheet: a sheet whose rows are all numbers the company already has reads as
      // "nothing new", and the admin needs to see that this is why
      // ...and which rows those are, so a lead "missing" from the system can be found in the sheet by its row number
      const rowsFor = (reason: string) => {
        const rs = cleaned.rejected.filter((x) => x.reason === reason).map((x) => x.row);
        return ` (صفوف ${rs.slice(0, 10).join(' ')}${rs.length > 10 ? ' …' : ''})`;
      };
      // a repeat registration that cannot be kept must not fail the read that added the new leads
      const returned = await this.keepReturns(sheet, rows, rowNumbers, cleaned.rejected, known, now).catch((e) => {
        this.log.error(`sheet ${sheet.id}: repeat registrations not kept: ${e?.message ?? e}`);
        return 0;
      });
      const parts = [`في الشيت ${rows.length} صف`, `أُضيف ${added}`];
      if (returned) parts.push(`${returned} مسترجع (رقم موجود سجّل مجددًا)`);
      if (cleaned.duplicateCount) parts.push(`${cleaned.duplicateCount} رقم موجود في النظام من قبل فلم يُضف${rowsFor('مكرر')}`);
      if (cleaned.invalidCount) parts.push(`${cleaned.invalidCount} صف بلا رقم صالح${rowsFor('رقم غير صحيح')}`);
      message = parts.join('، ').slice(0, 500);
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
    if (added > 0) await this.cache?.changed(sheet.company_id);
    // new rows wait in the pool: only the pools' counts move, nobody's list
    if (added > 0) this.live?.poolMayHaveChanged(sheet.company_id, 'sheet');
    return { status, added, message };
  }

  /**
   * Rows whose number the company already has: a person registering again. Each row is kept once in lead_returns (by
   * the ad platform's lead id, or its number and time) and acts on the lead (recordReturn). A row older than its lead
   * is that lead's own registration, or one before it, and is skipped. On a sheet's first read with this feature, rows
   * older than FIRST_READ_ACTS_ON_DAYS are counted on their own day without touching their leads, and rows with no
   * date are only remembered. Returns how many registrations were kept now.
   */
  private async keepReturns(sheet: DoctorSheet, rows: Record<string, string>[], rowNumbers: number[] | undefined, rejected: { row: number; phone: string; reason: string }[], known: Set<string>, now: Date) {
    const dups = rejected.filter((x) => x.reason === 'مكرر' && known.has(x.phone));
    const firstRead = !sheet.returns_since;
    if (!dups.length) {
      if (firstRead) await this.ds.getRepository(DoctorSheet).update({ id: sheet.id }, { returns_since: now } as any);
      return 0;
    }
    const spreadsheet = /\/d\/([A-Za-z0-9_-]+)/.exec(sheet.sheet_url)?.[1] ?? `s${sheet.id}`;
    const byRow = new Map<number, Record<string, string>>();
    rows.forEach((r, i) => byRow.set(rowNumbers?.[i] ?? i + 2, r));
    const items = dups.map((d) => {
      const row = byRow.get(d.row) ?? {};
      return { ...d, at: rowRegisteredAt(row), key: rowKey(spreadsheet, row, d.phone, d.row) };
    });
    const seen = new Set<string>();
    for (let i = 0; i < items.length; i += 500) {
      const part = items.slice(i, i + 500);
      for (const r of await this.ds.query(`SELECT source_key AS k FROM lead_returns WHERE company_id = ? AND source_key IN (${part.map(() => '?').join(',')})`, [sheet.company_id, ...part.map((x) => x.key)])) seen.add(r.k);
    }
    const fresh = items.filter((x) => !seen.has(x.key));
    if (!fresh.length) {
      if (firstRead) await this.ds.getRepository(DoctorSheet).update({ id: sheet.id }, { returns_since: now } as any);
      return 0;
    }
    const leads = new Map<string, { id: number; createdAt: number; sheetId: number | null; row: number | null; sheetUrl: string | null; root: number }>();
    for (let i = 0; i < fresh.length; i += 500) {
      const part = fresh.slice(i, i + 500);
      const found: any[] = await this.ds.query(
        `SELECT p.phone_key AS k, l.id, l.created_at AS createdAt, l.source_sheet_id AS sheetId, l.source_sheet_row AS rowNo, s.sheet_url AS sheetUrl, COALESCE(l.root_lead_id, l.id) AS root
           FROM lead_phones p JOIN leads l ON l.company_id = p.company_id AND l.id = p.lead_id
           LEFT JOIN doctor_sheets s ON s.company_id = l.company_id AND s.id = l.source_sheet_id
          WHERE p.company_id = ? AND p.phone_key IN (${part.map(() => '?').join(',')})`,
        [sheet.company_id, ...part.map((x) => x.phone)],
      );
      for (const f of found) {
        const created = f.createdAt instanceof Date ? f.createdAt : new Date(String(f.createdAt).replace(' ', 'T') + 'Z');
        leads.set(f.k, { id: Number(f.id), createdAt: created.getTime(), sheetId: f.sheetId == null ? null : Number(f.sheetId), row: f.rowNo == null ? null : Number(f.rowNo), sheetUrl: f.sheetUrl, root: Number(f.root) });
      }
    }
    // the rows the person's earlier versions came from: once the numbers move to a later version, an earlier version's own
    // row (above all one with no date to tell it apart) is still that version's registration, never a new one
    const ownRows = new Set<string>();
    const roots = [...new Set([...leads.values()].map((l) => l.root))];
    for (let i = 0; i < roots.length; i += 500) {
      const part = roots.slice(i, i + 500);
      const marks = part.map(() => '?').join(',');
      for (const r of await this.ds.query(
        `SELECT COALESCE(l.root_lead_id, l.id) AS root, l.source_sheet_row AS rowNo, l.source_sheet_id AS sheetId, s.sheet_url AS sheetUrl
           FROM leads l LEFT JOIN doctor_sheets s ON s.company_id = l.company_id AND s.id = l.source_sheet_id
          WHERE l.company_id = ? AND (l.id IN (${marks}) OR l.root_lead_id IN (${marks})) AND l.source_sheet_row IS NOT NULL`,
        [sheet.company_id, ...part, ...part],
      )) {
        if (Number(r.sheetId) === Number(sheet.id) || String(r.sheetUrl ?? '').includes(spreadsheet)) ownRows.add(`${Number(r.root)}:${Number(r.rowNo)}`);
      }
    }
    const [c] = await this.ds.query(
      'SELECT c.name, c.doctor_id AS doctorId, c.service_id AS serviceId, d.name AS doctorName FROM campaigns c LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = ? WHERE c.company_id = ? AND c.id = ?',
      [sheet.doctor_id ?? null, sheet.company_id, sheet.campaign_id],
    );
    const doctorId = sheet.doctor_id != null ? Number(sheet.doctor_id) : c?.doctorId != null ? Number(c.doctorId) : null;
    let doctorName: string | null = c?.doctorName ?? null;
    if (!doctorName && doctorId != null) {
      const [d] = await this.ds.query('SELECT name FROM doctors WHERE company_id = ? AND id = ?', [sheet.company_id, doctorId]);
      doctorName = d?.name ?? null;
    }
    const actsFrom = now.getTime() - FIRST_READ_ACTS_ON_DAYS * 24 * 3600 * 1000;
    let kept = 0;
    for (const x of fresh) {
      const lead = leads.get(x.phone);
      if (!lead) continue;
      // the lead's own row (read from this sheet, or from another link of the same sheet)
      if (lead.row === x.row && (lead.sheetId === Number(sheet.id) || (lead.sheetUrl ?? '').includes(spreadsheet))) continue;
      if (ownRows.has(`${lead.root}:${x.row}`)) continue;
      // a row filled in before the lead existed is its first registration (or one before it), not a return
      if (x.at && x.at.getTime() <= lead.createdAt) continue;
      const seenOnly = !x.at && firstRead;
      const recordOnly = firstRead && !!x.at && x.at.getTime() < actsFrom;
      const action = await this.ds.transaction((em) => recordReturn(em, {
        companyId: sheet.company_id, leadId: lead.id, campaignId: Number(sheet.campaign_id), doctorId,
        serviceId: sheet.service_id != null ? Number(sheet.service_id) : c?.serviceId != null ? Number(c.serviceId) : null,
        source: 'sheet', sheetId: Number(sheet.id), sheetRow: x.row, sourceKey: x.key, registeredAt: x.at ?? now, recordOnly, seenOnly,
        campaignName: c?.name ?? null, doctorName,
      })).catch((e) => (e?.alreadyKept ? null : Promise.reject(e)));
      if (action && action !== 'seen') kept++;
    }
    if (firstRead) await this.ds.getRepository(DoctorSheet).update({ id: sheet.id }, { returns_since: now } as any);
    if (kept) {
      await this.cache?.changed(sheet.company_id);
      this.live?.leadsChanged(sheet.company_id, 'sheet');
    }
    return kept;
  }

  /** Polls every enabled sheet that is due, one at a time. A second tick never overlaps a running one. */
  async pollDue(at = new Date(), limit = 20) {
    // Before, a single read that never returned left `running` true for good: no sheet was read again until a restart,
    // while "check now" (which skips this flag) kept working.
    if (this.running && Date.now() - this.runningSince < STUCK_TICK_MS) return 0;
    if (this.running) this.log.error('the previous sheets tick never finished; starting a new one');
    this.running = true;
    this.runningSince = Date.now();
    try {
      const due = await this.ds
        .getRepository(DoctorSheet)
        .createQueryBuilder('s')
        .where('s.enabled = 1 AND (s.next_poll_at IS NULL OR s.next_poll_at <= :at)', { at })
        .orderBy('s.next_poll_at', 'ASC')
        .limit(limit)
        .getMany();
      for (const s of due) {
        // one sheet that hangs or throws must not hold back the others (they are read in next_poll_at order, so a sheet
        // that fails before its next_poll_at moves would otherwise stay first in line on every tick)
        let timer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            this.poll(s),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), SHEET_POLL_LIMIT_MS); }),
          ]);
        } catch (e: any) {
          this.log.error(`sheet ${s.id}: ${e?.message ?? e}`);
          await this.ds.getRepository(DoctorSheet)
            .update({ id: s.id }, { next_poll_at: new Date(Date.now() + s.interval_minutes * 60000) })
            .catch(() => undefined);
        } finally {
          clearTimeout(timer);
        }
      }
      return due.length;
    } finally {
      this.running = false;
    }
  }
}
