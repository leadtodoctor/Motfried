'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { NAV, NAV_ICON, SAAS_NAV, groupedNav, localizeNav, withInline } from '../../lib/nav';
import type { CompanyProfileDetails } from '../../lib/types';
import { IconPicker } from '../ui/IconPicker';
import { useToasts } from '../ui/useToasts';

/**
 * «أيقونات القائمة»: every page of the company's menu with the icon it shows, in the menu's own groups and order.
 * Choosing an icon saves at once (PATCH /company-profile { nav_icons }), separately from the form above, and the
 * menu follows for the whole team.
 */
export function NavIconsSection({ profile, canWrite }: { profile: CompanyProfileDetails; canWrite: boolean }) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const [icons, setIcons] = useState<Record<string, string>>(profile.nav_icons ?? {});
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => groupedNav(localizeNav([...withInline(NAV), ...SAAS_NAV], { terms: profile.terms, features: profile.features })), [profile]);
  const page = groups.flatMap((g) => g.items).find((n) => n.id === editing);
  const changed = Object.keys(icons).length;

  async function save(changes: Record<string, string | null>, done: string) {
    setBusy(true);
    try {
      const next = await apiRequest<CompanyProfileDetails>('/company-profile', { method: 'PATCH', body: { nav_icons: changes } });
      setIcons(next.nav_icons ?? {});
      setEditing(null);
      toast(done, 'good');
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'لم تُحفظ الأيقونة، حاول مرة أخرى', 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="nav-icons">
      <div className="nav-icons-head">
        <div>
          <h3>أيقونات القائمة</h3>
          <p className="hint">اضغط على أي صفحة لتختار لها أيقونة. التغيير يُحفظ فورًا ويظهر لكل الفريق.</p>
        </div>
        {canWrite && changed > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => save(Object.fromEntries(Object.keys(icons).map((k) => [k, null])), 'رجعت كل الأيقونات الأصلية')}
          >
            أعد كل الأيقونات الأصلية
          </button>
        )}
      </div>
      <div className="card nav-icons-card">
        {groups.map((g, i) => (
          <div key={g.title ?? `g${i}`} className="nav-icons-group">
            {g.title && <h4>{g.title}</h4>}
            <div className="nav-icons-list">
              {g.items.map((n) => {
                const icon = icons[n.id] ?? NAV_ICON[n.id] ?? 'circle';
                const custom = !!icons[n.id];
                return (
                  <button key={n.id} type="button" className="nav-icon-row" disabled={!canWrite} onClick={() => setEditing(n.id)} aria-label={`غيّر أيقونة «${n.label}»`}>
                    <span className={`nav-icon-tile${custom ? ' custom' : ''}`}>
                      <span className="material-symbols-outlined" aria-hidden="true">
                        {icon}
                      </span>
                    </span>
                    <span className="nav-icon-label">{n.label}</span>
                    {custom && <span className="nav-icon-badge">مخصّصة</span>}
                    <span className="material-symbols-outlined nav-icon-edit" aria-hidden="true">
                      edit
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <IconPicker
        open={!!page}
        label={page?.label ?? ''}
        current={page ? icons[page.id] ?? NAV_ICON[page.id] ?? 'circle' : 'circle'}
        original={page ? NAV_ICON[page.id] ?? 'circle' : 'circle'}
        busy={busy}
        onClose={() => !busy && setEditing(null)}
        onPick={(icon) => page && save({ [page.id]: icon }, icon ? `تغيّرت أيقونة «${page.label}»` : `رجعت أيقونة «${page.label}» الأصلية`)}
      />
      {toasts}
    </section>
  );
}
