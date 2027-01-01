import { cairoDay } from '../../common/clock/cairo-clock';
import { escapeHtml as esc, letter } from '../../common/mail/mail-template';
import { PriceInterval } from '../plan-prices/entities/plan-price.entity';

/** The words of the two emails a company gets about its subscription: the reminder before it ends, and the receipt. */

export type ReminderStage = '7d' | '3d' | '1d' | 'ended';
const STAGE_DAYS: [ReminderStage, number][] = [['1d', 1], ['3d', 3], ['7d', 7]];
/** A subscription that ended longer ago than this gets no first notice about it. */
export const ENDED_NOTICE_DAYS = 2;

const DAY = 864e5;

/** Whole Cairo calendar days from `now` to `end`: 0 is today, 1 tomorrow. */
export function daysUntil(end: Date, now: Date): number {
  const noon = (d: string) => Date.parse(`${d}T12:00:00Z`);
  return Math.round((noon(cairoDay(end)) - noon(cairoDay(now))) / DAY);
}

/**
 * The reminder due now for a period that ends at `end`, or null. A reminder only counts when the period is at least
 * twice as long as its notice: a 7-day trial is not told «ends in 7 days» on the day it starts.
 */
export function reminderStage(start: Date, end: Date, now: Date): ReminderStage | null {
  if (now.getTime() > end.getTime()) return now.getTime() - end.getTime() <= ENDED_NOTICE_DAYS * DAY ? 'ended' : null;
  const left = daysUntil(end, now);
  const length = (end.getTime() - start.getTime()) / DAY;
  const due = STAGE_DAYS.find(([, days]) => left <= days);
  return due && length >= due[1] * 2 ? due[0] : null;
}

const PROVIDER: Record<string, string> = {
  instapay: 'InstaPay', paymob: 'بطاقة (Paymob)', stripe: 'بطاقة (Stripe)', cash: 'نقدًا', bank_transfer: 'تحويل بنكي', wallet: 'محفظة إلكترونية', other: 'أخرى',
};
const CURRENCY: Record<string, string> = { EGP: 'ج.م', USD: '$', SAR: 'ر.س', AED: 'د.إ' };
const PER: Record<PriceInterval, string> = { [PriceInterval.MONTH]: 'شهريًا', [PriceInterval.YEAR]: 'سنويًا' };

export const money = (amount: number | string, currency: string) =>
  `${Number(amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${CURRENCY[currency?.toUpperCase()] ?? currency}`;
export const day = (d: Date) =>
  new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }).format(d);
const inDays = (n: number) => (n <= 0 ? 'اليوم' : n === 1 ? 'غدًا' : n === 2 ? 'بعد يومين' : `بعد ${n} أيام`);

const REASON = 'وصلتك هذه الرسالة لأن هذا البريد هو بريد مالك الشركة المسجّل في متفرّد.';
type Row = [string, string];

const plain = (name: string, lines: string[], rows: Row[], action: { label: string; href: string }, note?: string) =>
  [`حضرة ${name}،`, 'تحية طيبة، وبعد،', ...lines, rows.map(([l, v]) => `${l}: ${v}`).join('\n'), `${action.label}:\n${action.href}`, ...(note ? [note] : []), 'مع خالص التحية،\nفريق متفرّد', REASON].join('\n\n');

export interface ReminderFacts {
  name: string;
  company: string;
  stage: ReminderStage;
  end: Date;
  now: Date;
  trial: boolean;
  plan?: string;
  price?: { amount: number | string; currency: string; interval: PriceInterval };
  /** Set while the team still works after the end. */
  graceUntil?: Date;
  billingUrl: string;
}

export function reminderMail(f: ReminderFacts) {
  const ended = f.stage === 'ended';
  const when = inDays(daysUntil(f.end, f.now));
  const title = f.trial ? (ended ? 'انتهت الفترة التجريبية' : `تنتهي الفترة التجريبية ${when}`) : ended ? 'انتهى اشتراك شركتك' : `ينتهي اشتراك شركتك ${when}`;
  const what = f.trial ? `الفترة التجريبية لـ «${f.company}»` : `اشتراك «${f.company}»`;
  const first = ended
    ? `${f.trial ? 'انتهت' : 'انتهى'} ${what} في متفرّد يوم ${day(f.end)}.`
    : `${f.trial ? 'تنتهي' : 'ينتهي'} ${what} في متفرّد ${when}، يوم ${day(f.end)}.`;
  const next = !ended
    ? `${f.trial ? 'اختر باقة وادفع' : 'جدّد الاشتراك'} قبل هذا الموعد حتى يستمر عمل فريقك دون توقف.`
    : f.graceUntil
      ? `يستمر عمل فريقك حتى ${day(f.graceUntil)}، ثم يتوقف إلى أن تجدّد الاشتراك.`
      : `عمل فريقك متوقف الآن إلى أن ${f.trial ? 'تختار باقة وتدفع' : 'تجدّد الاشتراك'}، وبياناتك كلها محفوظة.`;
  const rows: Row[] = [['الشركة', f.company]];
  if (f.plan) rows.push(['الباقة', f.plan]);
  if (!f.trial && f.price) rows.push(['السعر', `${money(f.price.amount, f.price.currency)} ${PER[f.price.interval]}`]);
  rows.push(['تاريخ الانتهاء', day(f.end)]);
  const action = { label: f.trial ? 'اختر باقة وادفع' : 'جدّد الاشتراك وادفع', href: f.billingUrl };
  const note = 'إذا كنت قد دفعت بالفعل، فستصلك رسالة تأكيد فور تسجيل الدفعة.';
  return {
    subject: `${title} — ${f.company}`,
    text: plain(f.name, [first, next], rows, action, note),
    html: letter({ title, preview: first, lines: [`حضرة ${esc(f.name)}،`, 'تحية طيبة، وبعد،', esc(first), esc(next)], rows, action, note, reason: REASON }),
  };
}

export interface ReceiptFacts {
  name: string;
  company: string;
  plan?: string;
  interval?: PriceInterval;
  amount: number | string;
  currency: string;
  provider: string;
  reference?: string | null;
  paidAt: Date;
  start?: Date | null;
  end: Date;
  billingUrl: string;
}

export function receiptMail(f: ReceiptFacts) {
  const title = 'تم شحن اشتراك شركتك';
  const first = `استلمنا دفعة بقيمة ${money(f.amount, f.currency)} لاشتراك «${f.company}» في متفرّد، واشتراكك فعّال حتى ${day(f.end)}.`;
  const rows: Row[] = [['الشركة', f.company]];
  if (f.plan) rows.push(['الباقة', f.interval ? `${f.plan} (${PER[f.interval]})` : f.plan]);
  rows.push(['المبلغ المدفوع', money(f.amount, f.currency)], ['طريقة الدفع', PROVIDER[f.provider] ?? f.provider]);
  if (f.reference) rows.push(['رقم العملية', f.reference]);
  rows.push(['تاريخ الدفع', day(f.paidAt)]);
  if (f.start) rows.push(['بداية المدة', day(f.start)]);
  rows.push(['تاريخ الانتهاء', day(f.end)]);
  const action = { label: 'عرض الاشتراك والمدفوعات', href: f.billingUrl };
  return {
    subject: `${title} حتى ${day(f.end)} — ${f.company}`,
    text: plain(f.name, [first], rows, action),
    html: letter({ title, preview: first, lines: [`حضرة ${esc(f.name)}،`, 'تحية طيبة، وبعد،', esc(first)], rows, action, reason: REASON }),
  };
}
