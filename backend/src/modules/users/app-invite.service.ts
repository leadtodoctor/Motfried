import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { MailService } from '../../common/mail/mail.service';
import { escapeHtml, letter } from '../../common/mail/mail-template';
import { isPlatformAdmin, tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { AppReleaseService } from '../../features/app-release/app-release.service';

/** A second mail to the same Setter this soon is refused: a double click, or a button pressed again and again. */
const RESEND_GAP_MS = 60 * 1000;

/**
 * «إرسال التطبيق»: emails a Setter the download link of the published Android app, so the owner does not have to pass the
 * link around by hand. The link is the platform's public download (the same one the app's update check uses); the mail
 * carries no password, only the phone number the Setter signs in with.
 */
@Injectable()
export class AppInviteService {
  private readonly logger = new Logger(AppInviteService.name);
  private readonly lastSent = new Map<string, number>();

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly mail: MailService,
    private readonly releases: AppReleaseService,
  ) {}

  async send(userId: string, actor: TenantPrincipal, baseUrl: string) {
    const companyId = isPlatformAdmin(actor) ? null : (tenantScope(actor) as string);
    const [u] = await this.ds.query(
      `SELECT u.id, u.name, u.email, u.phone, u.status, u.company_id, m.role, c.name AS company_name
         FROM users u
         LEFT JOIN company_memberships m ON m.user_id = u.id AND m.company_id = u.company_id
         LEFT JOIN companies c ON c.id = u.company_id
        WHERE u.id = ?${companyId ? ' AND u.company_id = ?' : ''}`,
      companyId ? [userId, companyId] : [userId],
    );
    if (!u) throw new NotFoundException('الحساب غير موجود');
    if (u.role !== 'sales') throw new BadRequestException({ message: 'التطبيق لحسابات الـ Call Center فقط', code: 'NOT_A_SETTER' });
    if (u.status !== 'active' && u.status !== 'pending') throw new BadRequestException({ message: 'الحساب متوقف؛ فعّله أولًا ثم أرسل التطبيق', code: 'ACCOUNT_STOPPED' });
    if (!u.email) throw new BadRequestException({ message: 'لا يوجد بريد إلكتروني لهذا الحساب؛ أضفه من «تعديل» ثم أرسل التطبيق', code: 'NO_EMAIL' });
    const release = await this.releases.current();
    if (!release) throw new BadRequestException({ message: 'لا توجد نسخة منشورة من التطبيق بعد', code: 'NO_RELEASE' });
    if (!this.mail.isConfigured()) throw new ServiceUnavailableException({ message: 'إرسال البريد غير مفعّل على الخادم حاليًا', code: 'MAIL_OFF' });
    const last = this.lastSent.get(u.id);
    if (last && Date.now() - last < RESEND_GAP_MS) {
      throw new HttpException({ message: 'أُرسل التطبيق لهذا الحساب منذ لحظات؛ انتظر دقيقة ثم أعد المحاولة', code: 'TOO_SOON' }, HttpStatus.TOO_MANY_REQUESTS);
    }

    const link = `${baseUrl}/api/mobile/downloads/app-latest.apk`;
    const company = String(u.company_name || 'شركتك');
    const name = String(u.name || '');
    const phone = String(u.phone || '');
    const steps = [
      'افتح هذه الرسالة من موبايل Android واضغط «تحميل التطبيق».',
      'لو ظهرت رسالة «تثبيت تطبيقات غير معروفة»، اسمح للمتصفح بالتثبيت ثم ارجع واضغط «تثبيت».',
      `افتح التطبيق وادخل برقم موبايلك${phone ? ` (${phone})` : ''} وكلمة السر التي أعطتها لك إدارة ${company}.`,
    ];
    const ok = await this.mail.send({
      to: u.email,
      subject: `تطبيق ${company} للمكالمات — رابط التحميل`,
      text: `مرحبًا ${name}،\n\nأرسلت لك إدارة ${company} تطبيق العمل على متفرّد (الإصدار ${release.versionName}). حمّله من الرابط التالي على موبايل Android:\n${link}\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nالتطبيق يعمل على موبايل واحد لكل حساب. لو غيّرت موبايلك اطلب من الإدارة إلغاء ربط الهاتف.\n\nمع التحية،\nفريق متفرّد\n\nوصلتك هذه الرسالة لأن إدارة ${company} أرسلت لك التطبيق من لوحة التحكم.`,
      html: letter({
        title: 'تطبيق العمل جاهز للتحميل',
        preview: `رابط تحميل تطبيق ${company} للمكالمات.`,
        lines: [
          `مرحبًا ${escapeHtml(name)}،`,
          `أرسلت لك إدارة ${escapeHtml(company)} تطبيق العمل على متفرّد (الإصدار ${escapeHtml(release.versionName)}). افتح هذه الرسالة من موبايل Android واضغط الزر لتحميله.`,
          steps.map((s, i) => `${i + 1}. ${escapeHtml(s)}`).join('<br>'),
        ],
        action: { label: 'تحميل التطبيق', href: link },
        note: 'التطبيق يعمل على موبايل واحد لكل حساب. لو غيّرت موبايلك اطلب من الإدارة «إلغاء ربط الهاتف».',
        reason: `وصلتك هذه الرسالة لأن إدارة ${escapeHtml(company)} أرسلت لك التطبيق من لوحة التحكم.`,
      }),
    });
    if (!ok) {
      this.logger.warn(`app link mail to ${u.id} was not sent`);
      throw new ServiceUnavailableException({ message: 'تعذّر إرسال البريد الآن؛ حاول مرة أخرى بعد قليل', code: 'MAIL_FAILED' });
    }
    this.lastSent.set(u.id, Date.now());
    return { ok: true, email: u.email, versionName: release.versionName };
  }
}
