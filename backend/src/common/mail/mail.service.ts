import { Injectable, Logger, Optional } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { DataSource } from 'typeorm';
import { isTemporarilyMuted } from './temporary-no-mail';

export interface Mail { to: string; subject: string; text: string; html: string }

/**
 * Sends transactional email. Resend first when RESEND_API_KEY and EMAIL_FROM are set: the platform's own no-reply address
 * on its verified domain (EMAIL_FROM such as no-reply@motafaredcrm.com, EMAIL_FROM_NAME for the name shown, optional
 * EMAIL_REPLY_TO for where a reader's reply should go), over HTTPS, so Railway's SMTP block does not matter.
 * Otherwise, Gmail when GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN are set: the
 * Gmail API sends from that Google account itself over HTTPS (Railway blocks SMTP on this plan), so the mail leaves from
 * Google's servers and lands like any mail written in Gmail; GMAIL_USER (the account's address) with GMAIL_FROM_NAME names the sender (tools/gmail-token.js makes
 * the refresh token). Then the Brevo HTTP API when BREVO_API_KEY is set (sender from BREVO_SENDER or MAIL_FROM,
 * written `Name <address>`; the address must be a verified sender in Brevo). It goes over HTTPS, so it works on Railway
 * plans that block outbound SMTP. Then SMTP when MAIL_HOST is set (MAIL_PORT, MAIL_USER, MAIL_PASSWORD, MAIL_FROM such as
 * `Motafared <motfried@zohomail.com>`; port 465 is implicit TLS), otherwise the Resend HTTP API (RESEND_API_KEY, EMAIL_FROM,
 * optional EMAIL_FROM_NAME). With neither nothing is sent: production logs an error, other environments log the message so a
 * developer can follow the link.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transport: nodemailer.Transporter | null = null;
  private gmailToken: { value: string; until: number } | null = null;

  constructor(@Optional() private readonly ds?: DataSource) {}

  private gmailConfigured(env: NodeJS.ProcessEnv = process.env) {
    return Boolean(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN);
  }

  private smtpConfigured(env: NodeJS.ProcessEnv = process.env) {
    return Boolean(env.MAIL_HOST && env.MAIL_USER && env.MAIL_PASSWORD);
  }

  isConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return this.resendConfigured(env) || this.gmailConfigured(env) || Boolean(env.BREVO_API_KEY && (env.BREVO_SENDER || env.MAIL_FROM)) || this.smtpConfigured(env);
  }

  private smtp(): nodemailer.Transporter {
    if (!this.transport) {
      const port = Number(process.env.MAIL_PORT) || 465;
      this.transport = nodemailer.createTransport({
        host: process.env.MAIL_HOST,
        port,
        secure: port === 465,
        auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASSWORD },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 20_000,
      });
    }
    return this.transport;
  }

  private resendConfigured(env: NodeJS.ProcessEnv = process.env) {
    return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
  }

  /** True when the server accepted the message. Never throws: a mail problem must not break the request that asked for it. */
  async send(mail: Mail): Promise<boolean> {
    // TEMPORARY (see temporary-no-mail.ts): the Paymob test company gets no email; its callers carry on as if it went
    if (await isTemporarilyMuted(this.ds, { email: mail.to })) {
      this.logger.log(`Not sending "${mail.subject}" to ${MailService.mask(mail.to)}: temporary no-mail company`);
      return true;
    }
    if (this.resendConfigured()) return this.resend(mail);
    if (this.gmailConfigured()) return this.gmail(mail);
    if (process.env.BREVO_API_KEY && (process.env.BREVO_SENDER || process.env.MAIL_FROM)) return this.brevo(mail);
    if (this.smtpConfigured()) {
      try {
        await this.smtp().sendMail({
          from: process.env.MAIL_FROM?.trim() || process.env.MAIL_USER,
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
        });
        return true;
      } catch (e: any) {
        this.logger.error(`SMTP sending failed: ${e?.message ?? e}`);
        return false;
      }
    }
    if (process.env.NODE_ENV === 'production') this.logger.error('No mail settings (RESEND_API_KEY + EMAIL_FROM, Gmail, Brevo or MAIL_HOST): the email was NOT sent.');
    else this.logger.warn(`Mail not configured. Would send to ${mail.to}: ${mail.subject}\n${mail.text}`);
    return false;
  }

  /** The Resend HTTP API: from the no-reply address, plain and HTML parts, no tracking pixels or rewritten links. */
  private async resend(mail: Mail): Promise<boolean> {
    const from = (process.env.EMAIL_FROM as string).trim();
    const name = process.env.EMAIL_FROM_NAME?.trim();
    const replyTo = process.env.EMAIL_REPLY_TO?.trim();
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: name ? `${name} <${from}>` : from,
          to: [mail.to],
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          ...(replyTo ? { reply_to: replyTo } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => '')).slice(0, 300);
        this.logger.error(`Resend refused the message (HTTP ${res.status}): ${body}`);
        return false;
      }
      const sent = (await res.json().catch(() => null)) as { id?: string } | null;
      // the id finds the message in Resend's Emails page (delivered, bounced, complained)
      this.logger.log(`Resend accepted "${mail.subject}" for ${MailService.mask(mail.to)} from ${from} (${sent?.id ?? 'no id'})`);
      return true;
    } catch (e: any) {
      this.logger.error(`Sending mail through Resend failed: ${e?.message ?? e}`);
      return false;
    }
  }

  /** An access token from the refresh token, reused until a minute before it expires. */
  private async gmailAccessToken(): Promise<string> {
    if (this.gmailToken && this.gmailToken.until > Date.now()) return this.gmailToken.value;
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GMAIL_CLIENT_ID as string,
        client_secret: process.env.GMAIL_CLIENT_SECRET as string,
        refresh_token: process.env.GMAIL_REFRESH_TOKEN as string,
        grant_type: 'refresh_token',
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) throw new Error(`Google refused the refresh token (HTTP ${res.status}): ${body.error ?? ''} ${body.error_description ?? ''}`.trim());
    this.gmailToken = { value: body.access_token, until: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60_000 };
    return this.gmailToken.value;
  }

  /** The message as Gmail wants it: an RFC 822 text with a plain and an HTML part, UTF-8 throughout, base64url encoded. */
  static gmailRaw(mail: Mail, from?: { name?: string; email?: string }): string {
    const b64 = (v: string) => Buffer.from(v, 'utf8').toString('base64');
    const word = (v: string) => `=?UTF-8?B?${b64(v)}?=`;
    const wrap = (v: string) => b64(v).replace(/.{76}/g, '$&\r\n');
    const boundary = `mf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    const lines = [
      // without a From line Gmail writes the account's own address
      ...(from?.email ? [`From: ${from.name ? `${word(from.name)} ` : ''}<${from.email}>`] : []),
      `To: ${mail.to}`,
      `Subject: ${word(mail.subject)}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      wrap(mail.text),
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      wrap(mail.html),
      `--${boundary}--`,
      '',
    ];
    return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  private async gmail(mail: Mail): Promise<boolean> {
    try {
      const token = await this.gmailAccessToken();
      const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw: MailService.gmailRaw(mail, { name: process.env.GMAIL_FROM_NAME?.trim() || 'Motafared', email: process.env.GMAIL_USER?.trim() }) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        if (res.status === 401) this.gmailToken = null;
        const body = (await res.text().catch(() => '')).slice(0, 300);
        this.logger.error(`Gmail refused the message (HTTP ${res.status}): ${body}`);
        return false;
      }
      const sent = (await res.json().catch(() => null)) as { id?: string } | null;
      this.logger.log(`Gmail sent "${mail.subject}" to ${MailService.mask(mail.to)} (${sent?.id ?? 'no id'})`);
      return true;
    } catch (e: any) {
      this.logger.error(`Sending mail through Gmail failed: ${e?.message ?? e}`);
      return false;
    }
  }

  static mask(email: string): string {
    const [user, domain] = String(email).split('@');
    return domain ? `${user.slice(0, 2)}***@${domain}` : '***';
  }

  /** `Motafared <a@b.com>` or a bare address. */
  static parseSender(raw: string): { name?: string; email: string } {
    const m = raw.trim().match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
    if (m) return m[1].trim() ? { name: m[1].trim(), email: m[2].trim() } : { email: m[2].trim() };
    return { email: raw.trim() };
  }

  private async brevo(mail: Mail): Promise<boolean> {
    const sender = MailService.parseSender(process.env.BREVO_SENDER || process.env.MAIL_FROM || '');
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': process.env.BREVO_API_KEY as string, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ sender, to: [{ email: mail.to }], subject: mail.subject, htmlContent: mail.html, textContent: mail.text }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => '')).slice(0, 300);
        this.logger.error(`Brevo refused the message (HTTP ${res.status}): ${body}`);
        return false;
      }
      const sent = (await res.json().catch(() => null)) as { messageId?: string } | null;
      // accepted is not delivered: the message id finds it in Brevo's transactional logs (blocked, spam, delivered)
      this.logger.log(`Brevo accepted "${mail.subject}" for ${MailService.mask(mail.to)} from ${sender.email} (${sent?.messageId ?? 'no id'})`);
      return true;
    } catch (e: any) {
      this.logger.error(`Sending mail through Brevo failed: ${e?.message ?? e}`);
      return false;
    }
  }
}
