import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { MessageTemplate } from '../../modules/message-templates/entities/message-template.entity';
import { DEFAULT_TEMPLATES, PLACEHOLDER_KEYS, unknownPlaceholders } from '../../modules/mobile/messages/templates';
import { companyDefaultTemplates } from '../../modules/mobile/messages/company-templates';

export const MAX_TITLE = 60;
export const MAX_BODY = 4000;

export const PLACEHOLDER_HELP: Record<string, string> = {
  lead_name: 'اسم العميل المسجّل',
  case_name: 'اسم الحالة (أو اسم العميل إن لم تختلف)',
  lead_phone: 'رقم هاتف العميل',
  lead_whatsapp: 'رقم واتساب العميل',
  lead_phone_intl: 'رقم الواتساب بصيغة دولية (+20…)',
  doctor_name: 'اسم الدكتور',
  campaign_name: 'اسم الحملة اللي جه منها العميل',
  rep_name: 'اسم الموظف',
  service_name: 'الخدمة',
  scheduled_date: 'تاريخ الموعد',
  scheduled_time: 'ساعة الموعد',
  scheduled_weekday: 'يوم الموعد (الثلاثاء، الأربعاء…)',
  contacted_date: 'تاريخ التواصل',
  contacted_time: 'ساعة التواصل',
  booking_notes: 'ملاحظات الحجز (تُحذف إن لم توجد)',
};
const placeholderList = () => PLACEHOLDER_KEYS.map((key) => ({ key, help: PLACEHOLDER_HELP[key] || key }));
const unknownError = (unknown: string[]) =>
  `متغير غير معروف: ${unknown.map((k) => `{{${k}}}`).join('، ')}. المتاح: ${PLACEHOLDER_KEYS.map((k) => `{{${k}}}`).join(' ')}`;
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);

/**
 * The wording reps send to customers. A company rewords the shipped system templates (every rep picks it up on the next
 * refresh, no app release) and writes each doctor's own set of ready-made messages. Both are checked against the known
 * {{placeholders}} at save time, while the admin is there to fix a typo, rather than blanked at send time.
 */
@Injectable()
export class MessagesAdminService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  // ───────────────────────────── system templates ─────────────────────────────

  async templates(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    const own = await this.ds.getRepository(MessageTemplate).find({ where: { company_id: companyId } });
    const byKey = new Map(own.map((t) => [t.key, t]));
    // what «استرجاع الأصلي» puts back: the shipped wording in this company's own words
    const shipped = await companyDefaultTemplates(this.ds, companyId);
    return {
      templates: shipped.map((d) => {
        const mine = byKey.get(d.key);
        return { key: d.key, label: d.label, body: mine ? mine.body : d.body, shippedBody: d.body, custom: Boolean(mine), updatedAt: iso(mine?.updated_at) };
      }),
      placeholders: placeholderList(),
    };
  }

  async setTemplate(user: TenantPrincipal, key: string, body: unknown) {
    const companyId = tenantScope(user) as string;
    const shipped = DEFAULT_TEMPLATES.find((t) => t.key === key);
    if (!shipped) throw new NotFoundException('القالب غير موجود');
    if (typeof body !== 'string' || !body.trim()) throw new BadRequestException('لا يمكن أن يكون النص فارغًا');
    if (body.length > MAX_BODY) throw new BadRequestException('النص طويل جدًا');
    const unknown = unknownPlaceholders(body);
    if (unknown.length) throw new BadRequestException({ message: unknownError(unknown), unknown });
    const repo = this.ds.getRepository(MessageTemplate);
    const mine = await repo.findOne({ where: { company_id: companyId, key } });
    if (mine) await repo.update({ id: mine.id }, { body, updated_by: user.id });
    else await repo.save(repo.create({ company_id: companyId, key, label: shipped.label, body, updated_by: user.id }));
    return { ok: true, key };
  }

  /** Back to the shipped wording. */
  async resetTemplate(user: TenantPrincipal, key: string) {
    const companyId = tenantScope(user) as string;
    if (!DEFAULT_TEMPLATES.some((t) => t.key === key)) throw new NotFoundException('القالب غير موجود');
    await this.ds.getRepository(MessageTemplate).delete({ company_id: companyId, key });
    return { ok: true, key };
  }

  // ───────────────────────────── a doctor's own messages ─────────────────────────────

  private async doctorOf(companyId: string, doctorId: number) {
    const [d] = await this.ds.query('SELECT id, name, team_id AS teamId FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (!d) throw new NotFoundException('الطبيب غير موجود');
    return d;
  }
  private rows(companyId: string, doctorId: number) {
    return this.ds.query(
      'SELECT id, doctor_id AS doctorId, title, body, sort_order AS sortOrder, created_at AS createdAt FROM doctor_messages WHERE company_id = ? AND doctor_id = ? ORDER BY sort_order, id',
      [companyId, doctorId]).then((r: any[]) => r.map((m) => ({ ...m, id: Number(m.id), doctorId: Number(m.doctorId), createdAt: iso(m.createdAt) })));
  }
  private problem(title: string, body: string): string | null {
    if (!title) return 'أدخل عنوان الرسالة الذي يظهر في التطبيق';
    if (!body) return 'أدخل نص الرسالة';
    const unknown = unknownPlaceholders(body);
    return unknown.length ? unknownError(unknown) : null;
  }

  async list(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    const d = await this.doctorOf(companyId, doctorId);
    if (!hasPermission(user, 'scope.all_teams') && (d.teamId == null || Number(d.teamId) !== Number(user.team_id))) throw new ForbiddenException('الطبيب ليس من فريقك');
    return { doctorId, doctorName: d.name, messages: await this.rows(companyId, doctorId), placeholders: PLACEHOLDER_KEYS, placeholderHelp: placeholderList() };
  }

  async create(user: TenantPrincipal, doctorId: number, dto: { title?: unknown; body?: unknown }) {
    const companyId = tenantScope(user) as string;
    await this.doctorOf(companyId, doctorId);
    const title = text(dto?.title, MAX_TITLE); const body = text(dto?.body, MAX_BODY);
    const problem = this.problem(title, body);
    if (problem) throw new BadRequestException(problem);
    const [{ n }] = await this.ds.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM doctor_messages WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
    const r: any = await this.ds.query('INSERT INTO doctor_messages (company_id, doctor_id, title, body, sort_order) VALUES (?,?,?,?,?)', [companyId, doctorId, title, body, Number(n)]);
    return { ok: true, id: Number(r.insertId), doctorId, title, body, sortOrder: Number(n) };
  }

  async update(user: TenantPrincipal, id: number, dto: { title?: unknown; body?: unknown }) {
    const companyId = tenantScope(user) as string;
    const [cur] = await this.ds.query('SELECT id, title, body FROM doctor_messages WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!cur) throw new NotFoundException('الرسالة غير موجودة');
    const title = dto?.title !== undefined ? text(dto.title, MAX_TITLE) : cur.title;
    const body = dto?.body !== undefined ? text(dto.body, MAX_BODY) : cur.body;
    const problem = this.problem(title, body);
    if (problem) throw new BadRequestException(problem);
    await this.ds.query('UPDATE doctor_messages SET title = ?, body = ? WHERE company_id = ? AND id = ?', [title, body, companyId, id]);
    return { ok: true, id, title, body };
  }

  async remove(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const r: any = await this.ds.query('DELETE FROM doctor_messages WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!Number(r.affectedRows)) throw new NotFoundException('الرسالة غير موجودة');
    return { ok: true };
  }

  /**
   * Another doctor's messages as a starting point: most units send the same few (hours, address, confirmation), so a new one
   * starts from a set that works and only the details are rewritten. The source's name becomes the new one's wherever it appears
   * verbatim, and a title the doctor already has is skipped, so copying twice does not double the list on the reps' phones.
   */
  async copy(user: TenantPrincipal, doctorId: number, fromDoctorId: unknown) {
    const companyId = tenantScope(user) as string;
    const doctor = await this.doctorOf(companyId, doctorId);
    const fromId = Number(fromDoctorId);
    if (!Number.isInteger(fromId) || fromId < 1) throw new BadRequestException('اختار دكتور تنسخ منه');
    const [source] = await this.ds.query('SELECT id, name FROM doctors WHERE company_id = ? AND id = ?', [companyId, fromId]);
    if (!source) throw new NotFoundException('الطبيب المنسوخ منه غير موجود');
    if (Number(source.id) === Number(doctor.id)) throw new BadRequestException('اختر طبيبًا آخر للنسخ منه');
    const rename = (t: string) => String(t).split(source.name).join(doctor.name);
    return this.ds.transaction(async (m) => {
      const have = new Set<string>((await m.query('SELECT title FROM doctor_messages WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId])).map((r: any) => r.title));
      const [{ n }] = await m.query('SELECT COALESCE(MAX(sort_order), 0) AS n FROM doctor_messages WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      let next = Number(n); let copied = 0; let skipped = 0;
      for (const msg of await m.query('SELECT title, body FROM doctor_messages WHERE company_id = ? AND doctor_id = ? ORDER BY sort_order, id', [companyId, fromId])) {
        const title = rename(msg.title).slice(0, MAX_TITLE);
        if (have.has(title)) { skipped++; continue; }
        await m.query('INSERT INTO doctor_messages (company_id, doctor_id, title, body, sort_order) VALUES (?,?,?,?,?)', [companyId, doctorId, title, rename(msg.body).slice(0, MAX_BODY), ++next]);
        have.add(title); copied++;
      }
      return { ok: true, copied, skipped, from: source.name };
    });
  }
}
