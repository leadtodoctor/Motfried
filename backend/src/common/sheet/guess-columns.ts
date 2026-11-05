import { ColumnMap } from './lead-sheet';

const has = (h: string, words: RegExp) => words.test(h.toLowerCase());
const PHONE = /(رقم|موبايل|تليفون|تلفون|هاتف|جوال|phone|mobile|tel|number|contact)/i;
const WHATSAPP = /(واتس|whats)/i;
const NAME = /(اسم|الاسم|name)/i;

/** A first guess of which column is which, from the header names; the admin confirms or changes it. */
export function guessSheetColumns(headers: string[]): Partial<ColumnMap> {
  const used = new Set<string>();
  const pick = (test: (h: string) => boolean) => {
    const h = headers.find((x) => !used.has(x) && test(x));
    if (h) used.add(h);
    return h;
  };
  const whatsapp = pick((h) => has(h, WHATSAPP));
  const phone = pick((h) => has(h, PHONE) && !has(h, WHATSAPP));
  const phoneBackup = pick((h) => has(h, PHONE) && !has(h, WHATSAPP));
  const name = pick((h) => has(h, NAME));
  const nameBackup = pick((h) => has(h, NAME));
  const out: Partial<ColumnMap> = {};
  if (phone) out.phone = phone;
  if (phoneBackup) out.phoneBackup = phoneBackup;
  if (name) out.name = name;
  if (nameBackup) out.nameBackup = nameBackup;
  if (whatsapp) out.whatsapp = whatsapp;
  return out;
}
