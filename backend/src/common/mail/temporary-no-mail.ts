import { DataSource } from 'typeorm';

/**
 * TEMPORARY (2026-12-19), for Paymob's test of the system: no email goes to any account of the company whose owner
 * signs in with one of these addresses (the «test» company), and its accounts sign in without the emailed code and
 * without confirming their email, since no code or link would reach them.
 * Remove this file and its uses (MailService.send, EmailCodesService.loginOtpOnFor and .isVerified) when the
 * «test» company is deleted.
 */
export const TEMP_NO_MAIL_OWNER_EMAILS = ['paymob-test@gmail.com'];

/** True when `email` (or the account `userId`) belongs to a company listed above. */
export async function isTemporarilyMuted(ds: DataSource | null | undefined, by: { email?: string; userId?: string }): Promise<boolean> {
  if (!ds || !TEMP_NO_MAIL_OWNER_EMAILS.length || (!by.email && !by.userId)) return false;
  try {
    const rows = await ds.query(
      `SELECT 1 FROM users u
         JOIN companies c ON c.id = u.company_id
         JOIN users o ON o.id = c.owner_user_id
        WHERE ${by.userId ? 'u.id = ?' : 'LOWER(u.email) = LOWER(?)'}
          AND LOWER(o.email) IN (${TEMP_NO_MAIL_OWNER_EMAILS.map(() => '?').join(', ')})
        LIMIT 1`,
      [by.userId ?? by.email, ...TEMP_NO_MAIL_OWNER_EMAILS.map((e) => e.toLowerCase())],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}
