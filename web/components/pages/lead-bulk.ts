import { ApiError, apiRequest } from '../../lib/http';
import { withAl, withoutAl, type Terms } from '../../lib/terms';
import type { ToastKind } from '../ui/useToasts';
import type { Rep } from './LeadForm';

export type LeadBulkKind = 'close' | 'delete' | 'assign';

interface Deps {
  terms: Terms;
  reps: Rep[];
  confirmDialog: (title: string, opts?: { sub?: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  promptDialog: (title: string, opts?: { sub?: string; label?: string; options?: { value: string; label: string }[]; confirmLabel?: string }) => Promise<string | null>;
  toast: (message: string, kind?: ToastKind) => void;
}

/**
 * One bulk action on a selection of leads, the original's way (leadBulkActions in app.js, shared by the leads table
 * and the worksheet): ask the API what would happen (dry run), show the counts, then do it and say what was done and
 * what was left and why. Resolves to true when something changed, so the page reloads.
 */
export async function runLeadBulk(kind: LeadBulkKind, ids: number[], { terms: t, reps, confirmDialog, promptDialog, toast }: Deps): Promise<boolean> {
  let userId: string | null = null;
  if (kind === 'assign') {
    userId = await promptDialog(`نقل لـ${t.rep}`, {
      sub: `${ids.length} متحدد. ${t.clients} بتروح لـ${withoutAl(t.reps)} من نفس الفريق بس، والمتابعات بتروح معاهم.`,
      label: t.rep,
      options: reps.map((r) => ({ value: r.user_id, label: r.name })),
      confirmLabel: 'التالي',
    });
    if (!userId) return false;
  }
  const path = `/leads/bulk-${kind}`;
  const body = { ids, ...(userId && { user_id: userId }) };
  try {
    const preview = await apiRequest<{ affected: number; skipped: number; skipped_booked?: number; skipped_worked?: number[]; rep_name?: string }>(path, { method: 'POST', body: { ...body, dry_run: true } });
    const rest = preview.skipped - (preview.skipped_booked ?? 0) - (preview.skipped_worked?.length ?? 0);
    const why = [
      preview.skipped_booked ? `${preview.skipped_booked} عندهم ${t.booking} جاي` : '',
      preview.skipped_worked?.length ? `${preview.skipped_worked.length} ليهم تاريخ (مكالمات أو ${withoutAl(t.bookings)})` : '',
      rest > 0 ? `${rest} مش هيتأثروا (متقفلين أصلًا، أو مع نفس ${withAl(t.rep)}، أو من فريق تاني)` : '',
    ].filter(Boolean);
    if (!preview.affected) {
      toast(`مفيش حاجة تتعمل: ${why.join('، ') || 'كل المتحدد اتعمل قبل كده'}`, 'warning');
      return false;
    }
    const verb = kind === 'close' ? 'هيتقفلوا (مقفول - مبيردش)' : kind === 'delete' ? 'هيتمسحوا نهائي' : `هيروحوا لـ${preview.rep_name ?? t.rep}`;
    const ok = await confirmDialog(kind === 'close' ? 'قفل المتحدد' : kind === 'delete' ? 'مسح المتحدد' : `نقل لـ${preview.rep_name ?? t.rep}`, {
      sub: `${preview.affected} من ${ids.length} ${verb}.${why.length ? `\nومش هيتلمسوا: ${why.join('، ')}.` : ''}`,
      confirmLabel: kind === 'close' ? 'اقفل' : kind === 'delete' ? 'امسح' : 'انقل',
      danger: kind !== 'assign',
    });
    if (!ok) return false;
    const done = await apiRequest<{ affected: number }>(path, { method: 'POST', body });
    toast(`${kind === 'close' ? 'اتقفل' : kind === 'delete' ? 'اتمسح' : 'اتنقل'} ${done.affected}`, 'good');
    return true;
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'حصلت مشكلة، جرّب تاني', 'bad');
    return false;
  }
}
