import { BadRequestException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import { DataSource } from 'typeorm';
import { resolveJwtSecret } from '../../common/config/jwt-secret';
import { MailService } from '../../common/mail/mail.service';

const LOGIN_PURPOSE = 'login-otp';
const VERIFY_PURPOSE = 'verify-email';
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_GAP_MS = 30_000;
const VERIFY_HOURS = 48;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** a••••@domain: enough for the owner to recognise, not enough to learn the address. */
export const maskEmail = (email: string) => {
  const [local, domain] = String(email).split('@');
  return domain ? `${local.slice(0, Math.min(2, local.length))}${'•'.repeat(Math.max(2, local.length - 2))}@${domain}` : email;
};

/** The look every system email shares (right-to-left, the brand's indigo). */
function letter(title: string, lines: string[], action?: { label: string; href: string }, code?: string) {
  const body = lines.map((l) => `<p style="margin:0 0 12px">${l}</p>`).join('');
  const button = action
    ? `<p style="margin:20px 0"><a href="${escapeHtml(action.href)}" style="display:inline-block;background:#2d1b69;color:#fff;padding:12px 26px;border-radius:10px;text-decoration:none;font-weight:700">${action.label}</a></p>`
    : '';
  const big = code ? `<p style="margin:18px 0;font-size:32px;letter-spacing:8px;font-weight:700;color:#2d1b69;direction:ltr;text-align:center">${code}</p>` : '';
  return `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#1a1433;max-width:520px;margin:auto;padding:24px;border:1px solid #ede9fe;border-radius:14px">
<h2 style="margin:0 0 14px;color:#2d1b69;font-size:20px">${title}</h2>${body}${big}${button}
<p style="margin:18px 0 0;color:#6f6a8f;font-size:12px">متفرّد - Motfried</p></div>`;
}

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
  ) {}

  private secret(purpose: string) { return `${resolveJwtSecret(this.config.get<string>('JWT_SECRET'))}:${purpose}`; }
  private hash(code: string) { return createHash('sha256').update(`${this.secret(LOGIN_PURPOSE)}:${code}`).digest('hex'); }
  private webBase() {
    return (this.config.get<string>('PUBLIC_BASE_URL') || this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000').replace(/\/+$/, '');
  }

  /** On unless LOGIN_OTP=off, and only when mail can be sent (an unconfigured server must not lock everyone out). */
  loginOtpOn(): boolean {
    return String(this.config.get('LOGIN_OTP') ?? '').toLowerCase() !== 'off' && this.mail.isConfigured();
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
      subject: `كود الدخول: ${code} - متفرّد`,
      text: `مرحبًا ${u.name || ''}،\n\nكود الدخول بتاعك: ${code}\nصالح ${OTP_MINUTES} دقايق ولمرة واحدة. لو انت ما حاولتش تدخل، غيّر كلمة السر.`,
      html: letter('كود الدخول', [`مرحبًا ${escapeHtml(u.name || '')}،`, `اكتب الكود ده في صفحة الدخول. صالح ${OTP_MINUTES} دقايق ولمرة واحدة.`], undefined, code)
        + '<p dir="rtl" style="font-family:Tahoma,Arial,sans-serif;color:#6f6a8f;font-size:12px;text-align:center">لو انت ما حاولتش تدخل، غيّر كلمة السر.</p>',
    });
    if (!sent) {
      await this.ds.query('DELETE FROM login_otps WHERE id = ?', [id]);
      throw new ServiceUnavailableException('مقدرناش نبعت كود الدخول على الإيميل - حاول تاني بعد شوية');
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
      throw new UnauthorizedException({ message: 'انتهت صلاحية الكود - سجّل دخول من الأول', code: 'OTP_EXPIRED' });
    }
  }

  /** The code the user typed: right → the user id (the caller signs them in); wrong → how many tries are left. */
  async verifyLogin(token: string, codeRaw: unknown): Promise<string> {
    const t = this.readTicket(token);
    const code = String(codeRaw ?? '').replace(/\D/g, '');
    const [row] = await this.ds.query('SELECT * FROM login_otps WHERE id = ? AND user_id = ?', [t.jti, t.sub]);
    if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
      throw new UnauthorizedException({ message: 'انتهت صلاحية الكود - سجّل دخول من الأول', code: 'OTP_EXPIRED' });
    }
    if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) throw new UnauthorizedException({ message: 'محاولات كتير - سجّل دخول من الأول', code: 'OTP_LOCKED' });
    const a = Buffer.from(this.hash(code));
    const b = Buffer.from(String(row.code_hash));
    if (code.length !== 6 || a.length !== b.length || !timingSafeEqual(a, b)) {
      await this.ds.query('UPDATE login_otps SET attempts = attempts + 1 WHERE id = ?', [row.id]);
      const left = OTP_MAX_ATTEMPTS - Number(row.attempts) - 1;
      throw new BadRequestException({ message: left > 0 ? `الكود غلط - فاضل ${left} محاولات` : 'الكود غلط - سجّل دخول من الأول', code: 'OTP_WRONG', left });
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

  /** Sends the link that confirms the account's email (after sign-up, or when asked again). Never throws. */
  async sendVerification(userId: string): Promise<boolean> {
    const [u] = await this.ds.query('SELECT id, name, email, email_verified_at FROM users WHERE id = ?', [userId]);
    if (!u?.email || u.email_verified_at) return false;
    const token = this.jwt.sign({ sub: u.id, email: u.email, purpose: VERIFY_PURPOSE }, { secret: this.secret(VERIFY_PURPOSE), expiresIn: `${VERIFY_HOURS}h` });
    const link = `${this.webBase()}/verify-email?token=${encodeURIComponent(token)}`;
    const ok = await this.mail.send({
      to: u.email,
      subject: 'أكّد إيميلك - متفرّد',
      text: `مرحبًا ${u.name || ''}،\n\nأهلاً بيك في متفرّد. افتح الرابط ده عشان تأكّد إيميلك (صالح ${VERIFY_HOURS} ساعة):\n${link}`,
      html: letter('أكّد إيميلك', [`مرحبًا ${escapeHtml(u.name || '')}،`, `أهلاً بيك في متفرّد. دوس على الزرار عشان تأكّد إن الإيميل ده بتاعك (الرابط صالح ${VERIFY_HOURS} ساعة).`], { label: 'تأكيد الإيميل', href: link }),
    });
    if (!ok) this.logger.warn(`verification mail for ${u.id} was not sent`);
    return ok;
  }

  async verifyEmail(token: string) {
    let p: any;
    try {
      p = this.jwt.verify(String(token ?? ''), { secret: this.secret(VERIFY_PURPOSE) });
    } catch (e: any) {
      throw new BadRequestException({ message: e?.name === 'TokenExpiredError' ? 'الرابط انتهت صلاحيته - اطلب رابط جديد من الداشبورد' : 'الرابط مش صحيح', code: 'VERIFY_INVALID' });
    }
    if (p?.purpose !== VERIFY_PURPOSE || !p.sub || !p.email) throw new BadRequestException({ message: 'الرابط مش صحيح', code: 'VERIFY_INVALID' });
    const res: any = await this.ds.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP(3)) WHERE id = ? AND LOWER(email) = LOWER(?)', [p.sub, p.email]);
    if (!Number(res?.affectedRows)) throw new BadRequestException({ message: 'الإيميل ده اتغيّر - اطلب رابط جديد', code: 'VERIFY_INVALID' });
    return { ok: true, email: maskEmail(p.email) };
  }

  async isVerified(userId: string): Promise<boolean> {
    const [u] = await this.ds.query('SELECT email_verified_at FROM users WHERE id = ?', [userId]);
    return !!u?.email_verified_at;
  }
}
