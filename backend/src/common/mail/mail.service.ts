import { Injectable, Logger } from '@nestjs/common';

export interface Mail { to: string; subject: string; text: string; html: string }

/**
 * Sends transactional email through the Resend HTTP API (no SMTP library needed).
 * Set RESEND_API_KEY and EMAIL_FROM (a sender on a domain verified at Resend; EMAIL_FROM_NAME is optional).
 * Without them nothing is sent: production logs an error, other environments log the message so a developer can follow the link.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  isConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
  }

  /** True when the provider accepted the message. Never throws: a mail problem must not break the request that asked for it. */
  async send(mail: Mail): Promise<boolean> {
    const key = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!key || !from) {
      if (process.env.NODE_ENV === 'production') this.logger.error('RESEND_API_KEY / EMAIL_FROM are not set: the email was NOT sent.');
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
