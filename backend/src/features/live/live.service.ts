import { Injectable, OnModuleDestroy } from '@nestjs/common';

/** The socket room every signed-in member of a company joins (web dashboard and the call-center app alike). */
export const companyRoom = (companyId: string) => `company:${companyId}`;

/** The one event the app listens for: "the leads of your company changed, fetch your lists again". */
export const LEADS_CHANGED = 'leads:changed';

/** Changes inside this window are sent as one event, so a bulk edit or a pull of 15 leads is one refresh, not fifteen. */
const QUIET_MS = 700;
/** ...but a steady stream of changes still goes out at least this often. */
const MAX_WAIT_MS = 3000;

/**
 * Announces lead changes to the company's live sockets (status, owner, a pull, a return to the pool, new leads in the pool).
 * It only says that something changed and why; the screens fetch what they show over HTTP as before, so the
 * permissions and the shapes stay where they are. `emit` is set by the socket gateway once it is up; until then (and under
 * test) nothing is sent and nothing fails.
 */
@Injectable()
export class LiveService implements OnModuleDestroy {
  emit: ((room: string, event: string, payload: unknown) => void) | null = null;
  private readonly pending = new Map<string, { timer: NodeJS.Timeout; reasons: Set<string>; since: number }>();

  leadsChanged(companyId: string | null | undefined, reason: string) {
    if (!companyId) return;
    const p = this.pending.get(companyId);
    if (!p) {
      this.pending.set(companyId, { timer: this.arm(companyId), reasons: new Set([reason]), since: Date.now() });
      return;
    }
    p.reasons.add(reason);
    if (Date.now() - p.since < MAX_WAIT_MS) {
      clearTimeout(p.timer);
      p.timer = this.arm(companyId);
    }
  }

  private arm(companyId: string) {
    const t = setTimeout(() => this.flush(companyId), QUIET_MS);
    t.unref?.();
    return t;
  }

  private flush(companyId: string) {
    const p = this.pending.get(companyId);
    this.pending.delete(companyId);
    if (!p || !this.emit) return;
    try {
      this.emit(companyRoom(companyId), LEADS_CHANGED, { reasons: [...p.reasons], at: new Date().toISOString() });
    } catch {
      // a live note is a nicety: the apps still refresh on their own
    }
  }

  onModuleDestroy() {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }
}
