/**
 * The dashboard's in-page search (the original's readQuery / rowMatchesQuery): Arabic spelling variants and case do
 * not matter, and four or more digits are matched against the phone numbers however they were pasted.
 */

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const digitsOf = (s: string) => s.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/\D/g, '');
/** The national part of an Egyptian number, so "+20 100…", "0100…" and "100…" are the same number. */
const national = (digits: string) => digits.replace(/^(?:0020|20)(?=1\d{9}$)/, '').replace(/^0+/, '');

/** Arabic spelling variants a search should not care about (أ/إ/آ/ا, ة/ه, ى/ي), diacritics, and case. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[ً-ْـ]/g, '');
}

/** Whether a row whose words are `texts` and numbers are `phones` matches what was typed. An empty query matches. */
export function matchesQuery(query: string, texts: (string | null | undefined)[], phones: (string | null | undefined)[] = []): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const digits = digitsOf(query);
  if (digits.length >= 4) {
    const needle = national(digits);
    if (phones.some((p) => p && national(digitsOf(p)).includes(needle))) return true;
  }
  return texts.map((v) => fold(String(v || ''))).join(' | ').includes(q);
}

/** How long a server-side search waits after the last key before it is sent (worksheet, overdue follow-ups, campaigns). */
export const SEARCH_DELAY_MS = 1000;
/** The same wait in words, for the hints under the search boxes. */
export const SEARCH_DELAY_TEXT = 'ثانية واحدة';
