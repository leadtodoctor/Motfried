import { HttpException, HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as argon2 from 'argon2';
import { randomUUID } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import { assertAcceptablePassword } from '../../common/auth/password-policy';
import { resolveJwtSecret } from '../../common/config/jwt-secret';
import { MailService } from '../../common/mail/mail.service';
import { JobsService } from '../../common/queue/jobs.service';
import { escapeHtml as esc, letter } from '../../common/mail/mail-template';
import { User, UserStatus } from '../users/entities/user.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';

const PURPOSE = 'password-reset';
/** A person who asks twice within this window gets one email, not two (stops the form being used to flood an inbox). */
const RESEND_COOLDOWN_MS = 60_000;
const RESET_MAIL_JOB = 'mail.password-reset';

export type ResetFailure = 'invalid' | 'expired' | 'used';
const FAILURES: Record<ResetFailure, { status: HttpStatus; message: string }> = {
  invalid: { status: HttpStatus.BAD_REQUEST, message: 'The reset link is not valid' },
  expired: { status: HttpStatus.GONE, message: 'The reset link has expired' },
  used: { status: HttpStatus.GONE, message: 'The reset link was already used' },
};
const fail = (code: ResetFailure) => new HttpException({ statusCode: FAILURES[code].status, code, message: FAILURES[code].message }, FAILURES[code].status);


/**
 * Forgot password. A link carries a signed token (user id, email, a one-time id, an expiry); before the new-password page
 * is shown, and again before the password is changed, the token is checked: signature, purpose, expiry, that its id was
 * issued and not yet spent, and that the user id + email inside still belong to the same active account.
 * The token is signed with a key derived from the login key, so it can never be used as a login token (or the reverse).
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PasswordResetToken) private readonly tokens: Repository<PasswordResetToken>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    @Optional() private readonly jobs?: JobsService,
  ) {
    this.jobs?.handle(RESET_MAIL_JOB, async ({ jti }) => {
      const row = await this.tokens.findOne({ where: { id: String(jti) } });
      if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) return;
      const user = await this.users.findOne({ where: { id: row.user_id } });
      if (!user?.email || user.status !== UserStatus.ACTIVE) return;
      if (!(await this.sendLink(user, row))) throw new Error('the reset mail was not accepted');
    });
  }

  private secret(): string { return `${resolveJwtSecret(this.config.get<string>('JWT_SECRET'))}:${PURPOSE}`; }
  private ttlMinutes(): number { return Math.min(1440, Math.max(5, Number(this.config.get('PASSWORD_RESET_TTL_MINUTES') ?? 30) || 30)); }

  /** Always answers the same, whether or not the address is registered. */
  async request(rawEmail: string): Promise<void> {
    const email = String(rawEmail ?? '').trim().toLowerCase();
    const user = email ? await this.users.findOne({ where: { email } }) : null;
    if (!user || user.status !== UserStatus.ACTIVE || !user.email) return;

    const latest = await this.tokens.findOne({ where: { user_id: user.id }, order: { created_at: 'DESC' } });
    if (latest && Date.now() - new Date(latest.created_at).getTime() < RESEND_COOLDOWN_MS) return;

    const jti = randomUUID();
    const minutes = this.ttlMinutes();
    const row = await this.tokens.save(this.tokens.create({ id: jti, user_id: user.id, expires_at: new Date(Date.now() + minutes * 60_000), used_at: null }));
    // the queue is given the link's id alone: the link itself, which opens the account, is signed when the mail goes out
    if (this.jobs) await this.jobs.add(RESET_MAIL_JOB, { jti }, { attempts: 4 });
    else void this.sendLink(user, row).catch((e) => this.logger.error(`reset mail failed: ${e?.message ?? e}`));
  }

  private sendLink(user: User, row: PasswordResetToken): Promise<boolean> {
    const left = Math.max(1, Math.round((new Date(row.expires_at).getTime() - Date.now()) / 1000));
    const minutes = Math.ceil(left / 60);
    const token = this.jwt.sign({ sub: user.id, email: user.email, jti: row.id, purpose: PURPOSE }, { secret: this.secret(), expiresIn: left });

    const base = (this.config.get<string>('PUBLIC_BASE_URL') || this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000').replace(/\/+$/, '');
    const link = `${base}/reset-password?token=${encodeURIComponent(token)}`;
    const name = esc(user.name || '');
    return this.mail.send({
      to: user.email,
      subject: 'إعادة تعيين كلمة المرور لحسابك في متفرّد',
      text: `حضرة ${user.name || ''}،\n\nتحية طيبة، وبعد،\n\nتلقّينا طلبًا لإعادة تعيين كلمة المرور الخاصة بحسابك في متفرّد. لاختيار كلمة مرور جديدة، يُرجى فتح الرابط التالي:\n${link}\n\nالرابط صالح لمدة ${minutes} دقيقة، ويُستخدم مرة واحدة فقط.\n\nإذا لم تكن قد طلبت ذلك، فيمكنك تجاهل هذه الرسالة، ولن تتغير كلمة المرور الخاصة بك.\n\nمع خالص التحية،\nفريق متفرّد\n\nأُرسلت هذه الرسالة لأن طلبًا لإعادة تعيين كلمة المرور قد قُدِّم لهذا البريد في متفرّد.`,
      html: letter({
        title: 'إعادة تعيين كلمة المرور',
        preview: `رابط إعادة التعيين صالح لمدة ${minutes} دقيقة.`,
        lines: [`حضرة ${name}،`, 'تحية طيبة، وبعد،', 'تلقّينا طلبًا لإعادة تعيين كلمة المرور الخاصة بحسابك في متفرّد. لاختيار كلمة مرور جديدة، يُرجى الضغط على الزر التالي.', `الرابط صالح لمدة ${minutes} دقيقة، ويُستخدم مرة واحدة فقط.`],
        action: { label: 'إعادة تعيين كلمة المرور', href: link },
        note: 'إذا لم تكن قد طلبت ذلك، فيمكنك تجاهل هذه الرسالة، ولن تتغير كلمة المرور الخاصة بك.',
        reason: 'أُرسلت هذه الرسالة لأن طلبًا لإعادة تعيين كلمة المرور قد قُدِّم لهذا البريد في متفرّد.',
      }),
    });
  }

  /** Every check, in order, before anything is shown or changed. Throws with a `code`: invalid, expired or used. */
  async inspect(token: string): Promise<{ user: User; row: PasswordResetToken }> {
    let payload: any;
    try {
      payload = this.jwt.verify(String(token ?? ''), { secret: this.secret() });
    } catch (e: any) {
      throw fail(e?.name === 'TokenExpiredError' ? 'expired' : 'invalid');
    }
    if (payload?.purpose !== PURPOSE || !payload.sub || !payload.email || !payload.jti) throw fail('invalid');
    const row = await this.tokens.findOne({ where: { id: String(payload.jti) } });
    if (!row || row.user_id !== payload.sub) throw fail('invalid');
    if (row.used_at) throw fail('used');
    if (new Date(row.expires_at).getTime() <= Date.now()) throw fail('expired');
    const user = await this.users.findOne({ where: { id: String(payload.sub) } });
    if (!user || String(user.email).toLowerCase() !== String(payload.email).toLowerCase() || user.status !== UserStatus.ACTIVE) throw fail('invalid');
    return { user, row };
  }

  async check(token: string): Promise<{ valid: true; email: string }> {
    const { user } = await this.inspect(token);
    const [local, domain] = String(user.email).split('@');
    return { valid: true, email: `${local.slice(0, 2)}${'*'.repeat(Math.max(1, local.length - 2))}@${domain}` };
  }

  async reset(token: string, newPassword: string): Promise<{ message: string }> {
    const { user, row } = await this.inspect(token);
    assertAcceptablePassword(newPassword, user);
    const password_hash = await argon2.hash(newPassword);
    await this.tokens.manager.transaction(async (em) => {
      // The link is spent first, by a conditional update: of two simultaneous submissions only one gets through.
      const claimed = await em.update(PasswordResetToken, { id: row.id, used_at: IsNull() }, { used_at: new Date() });
      if (!claimed.affected) throw fail('used');
      await em.update(PasswordResetToken, { user_id: user.id, used_at: IsNull() }, { used_at: new Date() }); // any other open link dies too
      await em.update(User, { id: user.id }, { password_hash, must_change_password: false });
      await em.increment(User, { id: user.id }, 'token_version', 1); // every signed-in session of the account ends
    });
    return { message: 'Password changed successfully' };
  }
}
