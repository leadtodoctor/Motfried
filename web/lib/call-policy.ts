/** The company's call policy as the settings API sends it (GET/PUT /api/settings/call-policy) and the words around it. */

export interface CallPolicySettings {
  callsPerDay: number;
  windowDays: number;
  finalAction: 'unreachable' | 'release';
  releaseAfterDays: number;
  /** Cairo hours the claim window is open: from openHour up to closeHour. */
  openHour: number;
  closeHour: number;
  /** Days calls that matched no lead are kept before they are deleted for good; 0 keeps them. */
  unmatchedRetentionDays?: number;
  limits: { callsPerDay: Range; windowDays: Range; releaseAfterDays: Range; unmatchedRetentionDays?: Range };
}

interface Range {
  min: number;
  max: number;
}

/** The form's values as typed (strings), so an empty box is not silently a zero. */
export interface CallPolicyForm {
  callsPerDay: string;
  windowDays: string;
  finalAction: 'unreachable' | 'release';
  releaseAfterDays: string;
  openHour: string;
  closeHour: string;
  /** "" or "0" keeps every call; a number of days deletes calls with no lead after that long. */
  retentionDays?: string;
}

const RETENTION: Range = { min: 0, max: 365 };

const whole = (v: string, r: Range) => /^\d+$/.test(v.trim()) && Number(v) >= r.min && Number(v) <= r.max;

/** Why the form cannot be saved yet, in the words the page shows, or null. */
export function callPolicyProblem(f: CallPolicyForm, limits: CallPolicySettings['limits']): string | null {
  if (!whole(f.callsPerDay, limits.callsPerDay)) return `المكالمات في اليوم: رقم من ${limits.callsPerDay.min} إلى ${limits.callsPerDay.max}`;
  if (!whole(f.windowDays, limits.windowDays)) return `أيام المتابعة: رقم من ${limits.windowDays.min} إلى ${limits.windowDays.max}`;
  if (f.finalAction === 'release' && !whole(f.releaseAfterDays, limits.releaseAfterDays)) {
    return `أيام العودة للسحب: رقم من ${limits.releaseAfterDays.min} إلى ${limits.releaseAfterDays.max}`;
  }
  if (Number(f.openHour) >= Number(f.closeHour)) return 'ساعة النهاية لازم تكون بعد ساعة البداية';
  const keep = f.retentionDays?.trim() ?? '';
  const r = limits.unmatchedRetentionDays ?? RETENTION;
  if (keep !== '' && !whole(keep, r)) return `مدة الاحتفاظ بالمكالمات: رقم من ${r.min} إلى ${r.max} يوم (0 = تُحفظ دائمًا)`;
  return null;
}

const times = (n: number) => (n === 1 ? 'مرة واحدة' : n === 2 ? 'مرتين' : `${n} مرات`);
const days = (n: number) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : `${n} أيام`);
const hh = (h: string) => `${String(Number(h)).padStart(2, '0')}:00`;

/** The policy in plain sentences, so the owner sees what their call centre will actually do. Assumes a valid form. */
export function describePolicy(f: CallPolicyForm): string[] {
  const perDay = Number(f.callsPerDay);
  const window = Number(f.windowDays);
  const lines = [
    `العمل من ${hh(f.openHour)} إلى ${hh(f.closeHour)} بتوقيت القاهرة: خارجها لا يسحب أحد ليدًا ولا يتصل به ولا يسجّل نتيجة مكالمة.`,
    `كل ليد يُتصل به ${times(perDay)} في اليوم على مدى ${days(window)}، أي ${perDay * window} مكالمة على الأكثر.`,
    'بعد آخر مكالمة بلا رد يرسل الموظف رسالة واتساب.',
  ];
  lines.push(
    f.finalAction === 'release'
      ? `ثم لا يُغلق الليد: بعد ${days(Number(f.releaseAfterDays))} من آخر مكالمة يعود للمخزون بمتابعة جديدة ويمكن سحبه مرة أخرى.`
      : 'ثم يُغلق الليد «تعذّر الوصول» ولا يُسحب مرة أخرى.',
  );
  const keep = Number(f.retentionDays?.trim() || 0);
  lines.push(
    keep > 0
      ? `المكالمات مع أرقام ليست ليدز تُحذف نهائيًا بعد ${days(keep)} ولا تعود للنظام. مكالمات الليدز تبقى دائمًا.`
      : 'كل المكالمات المرفوعة تُحفظ دائمًا.',
  );
  return lines;
}
