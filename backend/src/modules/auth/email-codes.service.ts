import { BadRequestException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import { DataSource } from 'typeorm';
import { resolveJwtSecret } from '../../common/config/jwt-secret';
import { MailService } from '../../common/mail/mail.service';
import { JobsService } from '../../common/queue/jobs.service';
import { escapeHtml, letter } from '../../common/mail/mail-template';
import { isTemporarilyMuted } from '../../common/mail/temporary-no-mail';

const LOGIN_PURPOSE = 'login-otp';
const VERIFY_PURPOSE = 'verify-email';
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_GAP_MS = 30_000;
const VERIFY_HOURS = 48;

/** a••••@domain: enough for the owner to recognise, not enough to learn the address. */
export const maskEmail = (email: string) => {
  const [local, domain] = String(email).split('@');
  return domain ? `${local.slice(0, Math.min(2, local.length))}${'•'.repeat(Math.max(2, local.length - 2))}@${domain}` : email;
};

const VERIFY_MAIL_JOB = 'mail.verify-email';

/**
 * The codes and links sent by email: a one-time code to finish signing in on the dashboard (after the right password), and
 * the link that confirms a new account's email. Codes are stored hashed, expire in ten minutes and allow five tries.
 */
@Injectable()
export class EmailCodesService {
  private readonly logger = new Logger(EmailCodesService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly jobs: JobsService,
  ) {
    this.jobs.handle(VERIFY_MAIL_JOB, async ({ userId }) => {
      if (!(await this.sendVerification(userId)) && !(await this.isVerified(userId))) throw new Error('the verification mail was not accepted');
    });
  }

  private secret(purpose: string) { return `${resolveJwtSecret(this.config.get<string>('JWT_SECRET'))}:${purpose}`; }
  private hash(code: string) { return createHash('sha256').update(`${this.secret(LOGIN_PURPOSE)}:${code}`).digest('hex'); }
  private webBase() {
    return (this.config.get<string>('PUBLIC_BASE_URL') || this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000').replace(/\/+$/, '');
  }

  /** On unless LOGIN_OTP=off, and only when mail can be sent (an unconfigured server must not lock everyone out). */
  loginOtpOn(): boolean {
    return String(this.config.get('LOGIN_OTP') ?? '').toLowerCase() !== 'off' && this.mail.isConfigured();
  }

  /** loginOtpOn() for this account. TEMPORARY (see temporary-no-mail.ts): the Paymob test company gets no code, so it skips it. */
  async loginOtpOnFor(userId: string): Promise<boolean> {
    return this.loginOtpOn() && !(await isTemporarilyMuted(this.ds, { userId }));
  }

  // ───────────────────────────── signing in ─────────────────────────────

  /** The password was right: a code goes to the account's email, and the browser gets a ticket to come back with it. */
  async startLogin(userId: string) {
    const [u] = await this.ds.query('SELECT id, name, email FROM users WHERE id = ?', [userId]);
    if (!u?.email) throw new UnauthorizedException('Invalid credentials');
    const [recent] = await this.ds.query(
      'SELECT id, created_at FROM login_otps WHERE user_id = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP(3) ORDER BY created_at DESC LIMIT 1',
      [userId],
    );
    // pressing "دخول" twice does not send two codes
    if (recent && Date.now() - new Date(recent.created_at).getTime() < OTP_RESEND_GAP_MS) return this.ticket(u, String(recent.id));

    const code = String(randomInt(100000, 1000000));
    const id = randomUUID();
    await this.ds.query('INSERT INTO login_otps (id, user_id, code_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? MINUTE))', [id, userId, this.hash(code), OTP_MINUTES]);
    const sent = await this.mail.send({
      to: u.email,
      // the code stays out of the subject: it shows on the lock screen, and a number in the subject reads like spam
      subject: 'رمز التحقق لتسجيل الدخول إلى حسابك في متفرّد',
      text: `حضرة ${u.name || ''}،\n\nتحية طيبة، وبعد،\n\nرمز التحقق الخاص بتسجيل دخولك إلى منصة متفرّد هو: ${code}\n\nيُرجى إدخال هذا الرمز في صفحة تسجيل الدخول لإتمام العملية. الرمز صالح لمدة ${OTP_MINUTES} دقائق، ويُستخدم مرة واحدة فقط.\n\nإذا لم تكن قد طلبت تسجيل الدخول، فنوصي بتغيير كلمة المرور الخاصة بحسابك حفاظًا على أمانه.\n\nمع خالص التحية،\nفريق متفرّد\n\nأُرسلت هذه الرسالة لأن طلبًا لتسجيل الدخول إلى حسابك في متفرّد قد قُدِّم.`,
      html: letter({
        title: 'رمز التحقق لتسجيل الدخول',
        preview: `رمز التحقق صالح لمدة ${OTP_MINUTES} دقائق.`,
        lines: [`حضرة ${escapeHtml(u.name || '')}،`, 'تحية طيبة، وبعد،', `يُرجى إدخال رمز التحقق التالي في صفحة تسجيل الدخول لإتمام الدخول إلى حسابك في منصة متفرّد. الرمز صالح لمدة ${OTP_MINUTES} دقائق، ويُستخدم مرة واحدة فقط.`],
        code,
        note: 'إذا لم تكن قد طلبت تسجيل الدخول، فنوصي بتغيير كلمة المرور الخاصة بحسابك حفاظًا على أمانه.',
        reason: 'أُرسلت هذه الرسالة لأن طلبًا لتسجيل الدخول إلى حسابك في متفرّد قد قُدِّم.',
      }),
    });
    if (!sent) {
      await this.ds.query('DELETE FROM login_otps WHERE id = ?', [id]);
      throw new ServiceUnavailableException('تعذّر إرسال رمز الدخول إلى بريدك الإلكتروني. يُرجى المحاولة بعد قليل.');
    }
    return this.ticket(u, id);
  }

  private ticket(u: { id: string; email: string }, otpId: string) {
    const otp_token = this.jwt.sign({ sub: u.id, jti: otpId, purpose: LOGIN_PURPOSE }, { secret: this.secret(LOGIN_PURPOSE), expiresIn: `${OTP_MINUTES}m` });
    return { otp_required: true, otp_token, email: maskEmail(u.email), expires_in_minutes: OTP_MINUTES };
  }

  private readTicket(token: string): { sub: string; jti: string } {
    try {
      const p: any = this.jwt.verify(String(token ?? ''), { secret: this.secret(LOGIN_PURPOSE) });
      if (p?.purpose !== LOGIN_PURPOSE || !p.sub || !p.jti) throw new Error('bad');
      return p;
    } catch {
      throw new UnauthorizedException({ message: 'انتهت صلاحية الرمز. يُرجى تسجيل الدخول من جديد.', code: 'OTP_EXPIRED' });
    }
  }

  /** The code the user typed: right → the user id (the caller signs them in); wrong → how many tries are left. */
  async verifyLogin(token: string, codeRaw: unknown): Promise<string> {
    const t = this.readTicket(token);
    const code = String(codeRaw ?? '').replace(/\D/g, '');
    const [row] = await this.ds.query('SELECT * FROM login_otps WHERE id = ? AND user_id = ?', [t.jti, t.sub]);
    if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
      throw new UnauthorizedException({ message: 'انتهت صلاحية الرمز. يُرجى تسجيل الدخول من جديد.', code: 'OTP_EXPIRED' });
    }
    if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) throw new UnauthorizedException({ message: 'محاولات كتير - سجّل دخول من الأول', code: 'OTP_LOCKED' });
    const a = Buffer.from(this.hash(code));
    const b = Buffer.from(String(row.code_hash));
    if (code.length !== 6 || a.length !== b.length || !timingSafeEqual(a, b)) {
      await this.ds.query('UPDATE login_otps SET attempts = attempts + 1 WHERE id = ?', [row.id]);
      const left = OTP_MAX_ATTEMPTS - Number(row.attempts) - 1;
      throw new BadRequestException({ message: left > 0 ? `الرمز خاطئ، تبقّى ${left} محاولات` : 'الرمز خاطئ، سجّل الدخول من جديد', code: 'OTP_WRONG', left });
    }
    await this.ds.query('UPDATE login_otps SET used_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [row.id]);
    // the code reached this inbox, which proves the address as well as the confirmation link would
    await this.ds.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP(3)) WHERE id = ?', [row.user_id]);
    return String(row.user_id);
  }

  /** "ابعت الكود تاني": a fresh code for the same sign-in (the old one stops working). */
  async resendLogin(token: string) {
    const t = this.readTicket(token);
    await this.ds.query('UPDATE login_otps SET used_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND used_at IS NULL', [t.sub]);
    return this.startLogin(t.sub);
  }

  // ───────────────────────────── confirming the email ─────────────────────────────

  /** The confirmation link after a sign-up, sent in the background and tried again when the mail server refuses it. */
  verifyLater(userId: string) {
    return this.jobs.add(VERIFY_MAIL_JOB, { userId }, { attempts: 4 });
  }

  /** Sends the link that confirms the account's email (after sign-up, or when asked again). Never throws. */
  async sendVerification(userId: string): Promise<boolean> {
    const [u] = await this.ds.query('SELECT id, name, email, email_verified_at FROM users WHERE id = ?', [userId]);
    if (!u?.email || u.email_verified_at) return false;
    const token = this.jwt.sign({ sub: u.id, email: u.email, purpose: VERIFY_PURPOSE }, { secret: this.secret(VERIFY_PURPOSE), expiresIn: `${VERIFY_HOURS}h` });
    const link = `${this.webBase()}/verify-email?token=${encodeURIComponent(token)}`;
    const ok = await this.mail.send({
      to: u.email,
      subject: 'تأكيد البريد الإلكتروني لحسابك في متفرّد',
      text: `حضرة ${u.name || ''}،\n\nتحية طيبة، وبعد،\n\nشكرًا لتسجيلك في متفرّد. لإكمال إنشاء حسابك، يُرجى تأكيد بريدك الإلكتروني بفتح الرابط التالي:\n${link}\n\nالرابط صالح لمدة ${VERIFY_HOURS} ساعة.\n\nإذا لم تُنشئ حسابًا في متفرّد، فيمكنك تجاهل هذه الرسالة بأمان.\n\nمع خالص التحية،\nفريق متفرّد\n\nوصلتك هذه الرسالة لأن هذا البريد استُخدم لإنشاء حساب في متفرّد.`,
      html: letter({
        title: 'تأكيد البريد الإلكتروني',
        preview: 'خطوة أخيرة لتفعيل حسابك في متفرّد.',
        lines: [`حضرة ${escapeHtml(u.name || '')}،`, 'تحية طيبة، وبعد،', 'شكرًا لتسجيلك في متفرّد. لإكمال إنشاء حسابك والدخول إلى لوحة التحكم، يُرجى تأكيد بريدك الإلكتروني بالضغط على الزر التالي.', `الرابط صالح لمدة ${VERIFY_HOURS} ساعة.`],
        action: { label: 'تأكيد البريد الإلكتروني', href: link },
        note: 'إذا لم تُنشئ حسابًا في متفرّد، فيمكنك تجاهل هذه الرسالة بأمان.',
        reason: 'وصلتك هذه الرسالة لأن هذا البريد استُخدم لإنشاء حساب في متفرّد.',
      }),
    });
    if (!ok) this.logger.warn(`verification mail for ${u.id} was not sent`);
    return ok;
  }

  async verifyEmail(token: string) {
    let p: any;
    try {
      p = this.jwt.verify(String(token ?? ''), { secret: this.secret(VERIFY_PURPOSE) });
    } catch (e: any) {
      throw new BadRequestException({ message: e?.name === 'TokenExpiredError' ? 'انتهت صلاحية رابط التأكيد. يُرجى طلب رابط جديد بعد تسجيل الدخول.' : 'رابط التأكيد غير صالح.', code: 'VERIFY_INVALID' });
    }
    if (p?.purpose !== VERIFY_PURPOSE || !p.sub || !p.email) throw new BadRequestException({ message: 'رابط التأكيد غير صالح.', code: 'VERIFY_INVALID' });
    const res: any = await this.ds.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP(3)) WHERE id = ? AND LOWER(email) = LOWER(?)', [p.sub, p.email]);
    if (!Number(res?.affectedRows)) throw new BadRequestException({ message: 'تغيّر البريد الإلكتروني لهذا الحساب. يُرجى طلب رابط تأكيد جديد.', code: 'VERIFY_INVALID' });
    return { ok: true, email: maskEmail(p.email) };
  }

  async isVerified(userId: string): Promise<boolean> {
    const [u] = await this.ds.query('SELECT email_verified_at FROM users WHERE id = ?', [userId]);
    // TEMPORARY (see temporary-no-mail.ts): no confirmation link reaches the Paymob test company, so it counts as confirmed
    return !!u?.email_verified_at || (await isTemporarilyMuted(this.ds, { userId }));
  }
}
