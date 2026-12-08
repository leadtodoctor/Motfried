import { BadRequestException } from '@nestjs/common';

const MAX_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 45000;
/** Google's CSV export always separates cells with a comma; guessing it from the first lines can pick `;` or a tab. */
export const GOOGLE_CSV_DELIMITER = ',';

/** The spreadsheet id and (optional) tab id of a Google Sheets link, or null when it is not one. */
export function parseSheetUrl(url: string): { id: string; gid: string | null } | null {
  const m = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(String(url || '').trim());
  if (!m) return null;
  const gid = /[#?&]gid=(\d+)/.exec(String(url));
  return { id: m[1], gid: gid ? gid[1] : null };
}

export const sheetCsvUrl = (id: string, gid: string | null) =>
  `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`;

export const NOT_A_SHEET_LINK = 'هذا ليس رابط Google Sheets صحيحًا';
export const SHEET_NOT_PUBLIC = 'تعذّر فتح الشيت؛ يجب مشاركته بخيار «أي شخص لديه الرابط يمكنه العرض»';
export const SHEET_TIMEOUT = 'Google لم يرد في الوقت (الشيت كبير أو Google بطيء)؛ سيُعاد المحاولة في الموعد القادم';
export const SHEET_UNREACHABLE = 'تعذّر الاتصال بـ Google لقراءة الشيت؛ سيُعاد المحاولة في الموعد القادم';

/** Downloads one tab of a shared Google Sheet as CSV bytes. Only docs.google.com is ever contacted. */
export async function fetchSheetCsv(url: string, fetcher: typeof fetch = fetch): Promise<Buffer> {
  const parsed = parseSheetUrl(url);
  if (!parsed) throw new BadRequestException(NOT_A_SHEET_LINK);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(sheetCsvUrl(parsed.id, parsed.gid), { signal: ctl.signal, redirect: 'follow' });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || /text\/html/i.test(type)) throw new BadRequestException(SHEET_NOT_PUBLIC);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new BadRequestException('الشيت كبير قوي');
    return buf;
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    // a timeout or a network failure is not a sharing problem: saying "share the sheet" sends the admin the wrong way
    throw new BadRequestException(ctl.signal.aborted ? SHEET_TIMEOUT : SHEET_UNREACHABLE);
  } finally {
    clearTimeout(timer);
  }
}
