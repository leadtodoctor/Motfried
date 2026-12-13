import { BadRequestException } from '@nestjs/common';

/** 'HH:mm', 00:00–23:59: a working-hours bound (Cairo wall time). */
export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const HHMM_MESSAGE = 'الوقت يجب أن يكون بصيغة HH:mm';

/** The hours used when neither the campaign nor the doctor has any. */
export const DEFAULT_WORK_START = '09:00';
export const DEFAULT_WORK_END = '23:00';

/** class-transformer: '' (a cleared time input) becomes null, which clears the column. */
export const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : typeof value === 'string' ? value.trim() : value);

/** Both bounds set and "from" not before "to": refused. One bound alone is kept (the other falls back). */
export function assertWorkHours(start: string | null | undefined, end: string | null | undefined) {
  if (start && end && start >= end) {
    throw new BadRequestException({ message: 'وقت بداية الشغل يجب أن يكون قبل وقت النهاية', code: 'WORK_HOURS_INVALID' });
  }
}

/** The hours that apply to a booking: the campaign's own when it has them, else the doctor's, else the default. */
export function effectiveWorkHours(
  doctor: { work_start?: string | null; work_end?: string | null } | null | undefined,
  campaign: { work_start?: string | null; work_end?: string | null } | null | undefined,
): { workStart: string; workEnd: string; source: 'campaign' | 'doctor' | 'default' } {
  if (campaign?.work_start || campaign?.work_end) {
    return { workStart: campaign.work_start || doctor?.work_start || DEFAULT_WORK_START, workEnd: campaign.work_end || doctor?.work_end || DEFAULT_WORK_END, source: 'campaign' };
  }
  if (doctor?.work_start || doctor?.work_end) {
    return { workStart: doctor.work_start || DEFAULT_WORK_START, workEnd: doctor.work_end || DEFAULT_WORK_END, source: 'doctor' };
  }
  return { workStart: DEFAULT_WORK_START, workEnd: DEFAULT_WORK_END, source: 'default' };
}
