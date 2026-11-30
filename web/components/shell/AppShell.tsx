'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { currentItem, navIcon, type NavGroup } from '../../lib/nav';
import { ShellFooter } from './ShellFooter';
import { inView, outOfView } from '../../lib/view';


/**
 * The Stitch frame: a 252px sidebar (a drawer with a scrim under 860px), a sticky top bar
 * and the content column. Pages render inside; nothing here fetches data.
 */
export function AppShell({
  groups,
  userName,
  brandName = 'متفرّد',
  logoUrl,
  banner,
  roleLabel,
  basePath,
  children,
}: {
  groups: NavGroup[];
  userName?: string;
  /** The company's own name (white-label); the platform's name only when there is none. */
  brandName?: string;
  /** The company's logo (https); the original's mark when there is none. */
  logoUrl?: string | null;
  /** A persistent notice above the page (for example: the subscription has lapsed and the account is read-only). */
  banner?: React.ReactNode;
  /** The signed-in role, shown under the name so each dashboard says whose it is. */
  roleLabel?: string;
  /** Set while a platform admin looks at a company (/platform/view/<company>): every dashboard link stays under it. */
  basePath?: string;
  children: React.ReactNode;
}) {
  const address = usePathname();
  const pathname = outOfView(basePath, address);
  const to = (href: string) => inView(basePath, href);
  const [open, setOpen] = useState(false);
  const indicator = useRef<HTMLSpanElement>(null);
  const all = groups.flatMap((g) => g.items);
  const current = currentItem(all, pathname);
  const title = current?.label ?? '';

  useEffect(() => setOpen(false), [pathname]); // a navigation closes the drawer

  // The highlight behind the current menu item slides to the new one (transform only; it jumps when motion is reduced).
  useEffect(() => {
    const ind = indicator.current;
    const nav = document.getElementById('nav');
    if (!ind || !nav) return;
    const place = (animate: boolean) => {
      const item = nav.querySelector<HTMLElement>('.nav-item[aria-current="page"]');
      if (!item) { ind.style.opacity = '0'; nav.classList.remove('has-indicator'); return; }
      const to = `translateY(${item.offsetTop}px)`;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (animate && !reduce && ind.dataset.ready && ind.style.transform) {
        ind.animate([{ transform: ind.style.transform }, { transform: to }], { duration: 320, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
      }
      ind.style.height = `${item.offsetHeight}px`;
      ind.style.transform = to;
      ind.style.opacity = '1';
      ind.dataset.ready = '1';
      nav.classList.add('has-indicator');
    };
    place(true);
    const again = () => place(false);
    window.addEventListener('resize', again);
    document.fonts?.ready.then(again).catch(() => undefined); // the font changes the row heights once it lands
    return () => window.removeEventListener('resize', again);
  }, [pathname, groups]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const group = (item: (typeof all)[number]) => groups.find((g) => g.items.includes(item));
  // One icon per section; a menu with a single section (the platform's) gets an icon for every page.
  const railItems = groups.length > 1 ? groups.map((g) => g.items[0]).filter(Boolean) : all;
  const activeGroup = current ? group(current) : undefined;

  return (
    <div className="shell">
      <aside className="rail" aria-label="الأقسام">
        <div className="stack">
          <div className="logo" aria-hidden="true"><img src="/brand/logo-mark.svg" alt="" width={36} height={36} /></div>
          <div className="sep" />
          {railItems.map((n) => (
            <Link key={n.id} href={to(n.href)} title={group(n)?.title ?? n.label} aria-current={(groups.length > 1 ? group(n) === activeGroup : n === current) ? 'page' : undefined}>
              <span className="material-symbols-outlined">{navIcon(n)}</span>
            </Link>
          ))}
        </div>
        <div className="stack">
          <Link href="/change-password" title="غيّر كلمة السر"><span className="material-symbols-outlined">tune</span></Link>
        </div>
      </aside>

      <aside className={`sidebar${open ? ' open' : ''}`} id="sidebar">
        <div className="brand">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- a company's own logo from any https host
            <img src={logoUrl} alt="" width={28} height={28} style={{ borderRadius: 6, objectFit: 'contain' }} />
          )}
          <div className="name">{brandName}</div>
          <span className="chip">CRM</span>
        </div>

        <nav className="nav" id="nav" aria-label="القائمة الرئيسية">
          <span className="nav-indicator" ref={indicator} aria-hidden="true" />
          {groups.map((g, i) => (
            <div key={g.title ?? `g${i}`} style={{ display: 'contents' }}>
              {g.title && <div className="nav-group" data-group-title={g.title}>{g.title}</div>}
              {g.items.map((n) => (
                <Link key={n.id} href={to(n.href)} className="nav-item" data-tour={n.id} data-group-title={g.title ?? 'main'} aria-current={n === current ? 'page' : undefined}>
                  <span className="nav-label"><span className="material-symbols-outlined" aria-hidden="true">{navIcon(n)}</span>{n.label}</span>
                  {n.badge && <span className="count hidden" id={`nav-badge-${n.badge}`} />}
                </Link>
              ))}
            </div>
          ))}
        </nav>

        <ShellFooter />
      </aside>

      <div className="main">
        <div className="topbar">
          <button type="button" className="menu-btn icon-only" id="menu-btn" aria-label="القائمة" aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen((v) => !v)}>
            <span className="material-symbols-outlined">menu</span>
          </button>
          <div className="crumb">
            <span>{brandName}</span>
            <span className="material-symbols-outlined" style={{ fontSize: 14 }}>chevron_left</span>
            <h2 id="page-title">{title}</h2>
          </div>
          <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); const q = String(new FormData(e.currentTarget).get('q') || '').trim(); if (q) window.location.href = to(`/leads?q=${encodeURIComponent(q)}`); }}>
            <span className="material-symbols-outlined" style={{ position: 'absolute', top: 6, insetInlineStart: 10, fontSize: 18, color: 'var(--text-muted)' }} aria-hidden="true">search</span>
            <input name="q" type="search" placeholder="بحث في العملاء بالاسم أو الرقم…" aria-label="بحث" style={{ paddingInlineStart: 34, paddingInlineEnd: 12 }} />
          </form>
          <div className="spacer" />
          {roleLabel && <span className="role-chip">{roleLabel}</span>}
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{userName}</span>
          <span className="avatar" aria-hidden="true">{(userName || '؟').trim().charAt(0)}</span>
        </div>

        {banner && (
          <div className="bulk-bar" role="status" style={{ margin: '16px 24px 0' }}>
            {banner}
          </div>
        )}

        <div className="content page-enter" id="content" key={pathname}>
          {children}
        </div>
      </div>

      {open && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
    </div>
  );
}
