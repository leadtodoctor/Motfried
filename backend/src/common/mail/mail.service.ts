import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

export interface Mail { to: string; subject: string; text: string; html: string }

/**
 * Sends transactional email. SMTP when MAIL_HOST is set (MAIL_PORT, MAIL_USER, MAIL_PASSWORD, MAIL_FROM such as
 * `Motfried <motfried@zohomail.com>`; port 465 is implicit TLS), otherwise the Resend HTTP API (RESEND_API_KEY, EMAIL_FROM,
 * optional EMAIL_FROM_NAME). With neither nothing is sent: production logs an error, other environments log the message so a
 * developer can follow the link.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transport: nodemailer.Transporter | null = null;

  private smtpConfigured(env: NodeJS.ProcessEnv = process.env) {
    return Boolean(env.MAIL_HOST && env.MAIL_USER && env.MAIL_PASSWORD);
  }

  isConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return this.smtpConfigured(env) || Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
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

  /** True when the server accepted the message. Never throws: a mail problem must not break the request that asked for it. */
  async send(mail: Mail): Promise<boolean> {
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
    const key = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!key || !from) {
      if (process.env.NODE_ENV === 'production') this.logger.error('No mail settings (MAIL_HOST or RESEND_API_KEY): the email was NOT sent.');
      else this.logger.warn(`Mail not configured. Would send to ${mail.to}: ${mail.subject}\n${mail.text}`);
      return false;
    }
    const name = process.env.EMAIL_FROM_NAME?.trim();
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: name ? `${name} <${from}>` : from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        this.logger.error(`The mail provider refused the message (HTTP ${res.status}).`);
        return false;
      }
      return true;
    } catch (e: any) {
      this.logger.error(`Sending mail failed: ${e?.message ?? e}`);
      return false;
    }
  }
}
