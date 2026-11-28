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
      sub: `${ids.length} محدد. ينتقل ${t.clients} ومتابعاتهم إلى ${withoutAl(t.reps)} المختار.`,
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
      preview.skipped_booked ? `${preview.skipped_booked} لديهم ${t.booking} قادم` : '',
      preview.skipped_worked?.length
        ? kind === 'delete'
          ? `${preview.skipped_worked.length} لديهم ${t.booking} قائم؛ ألغِه أولًا`
          : `${preview.skipped_worked.length} لهم تاريخ (مكالمات أو ${withoutAl(t.bookings)})`
        : '',
      rest > 0 ? `${rest} لن يتأثروا (متقفلين أصلًا، أو مع نفس ${withAl(t.rep)})` : '',
    ].filter(Boolean);
    if (!preview.affected) {
      toast(`لا يوجد ما يمكن تنفيذه: ${why.join('، ') || 'جميع المحدد نُفِّذ عليه ذلك سابقًا'}`, 'warning');
      return false;
    }
    const verb =
      kind === 'close'
        ? 'سيُغلقون (مغلق - لا يرد)'
        : kind === 'delete'
          ? 'سيُنقلون إلى «المحذوفين» بكل تاريخهم، ولا يُمسحون من النظام، ويمكن استرجاعهم'
          : `سيذهبون لـ${preview.rep_name ?? t.rep}`;
    const ok = await confirmDialog(kind === 'close' ? 'قفل المتحدد' : kind === 'delete' ? 'حذف المتحدد' : `نقل لـ${preview.rep_name ?? t.rep}`, {
      sub: `${preview.affected} من ${ids.length} ${verb}.${why.length ? `\nولن يتأثروا: ${why.join('، ')}.` : ''}`,
      confirmLabel: kind === 'close' ? 'أغلق' : kind === 'delete' ? 'احذف' : 'انقل',
      danger: kind !== 'assign',
    });
    if (!ok) return false;
    const done = await apiRequest<{ affected: number }>(path, { method: 'POST', body });
    toast(`${kind === 'close' ? 'أُغلق' : kind === 'delete' ? 'نُقل إلى المحذوفين' : 'نُقل'} ${done.affected}`, 'good');
    return true;
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    return false;
  }
}
