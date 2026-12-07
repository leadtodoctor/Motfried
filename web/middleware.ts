import { NextResponse, type NextRequest } from 'next/server';
import { gate } from './lib/redirect';
import { isDashboardPage, parseViewPath, viewBase, viewFromReferer, VIEW_HEADER } from './lib/view';

/**
 * No session cookie, no page: visitors are sent to sign in. The API still checks every request itself.
 * It also serves the platform admin's view of a company: /platform/view/<company>/<page> renders the company's
 * <page> with the company named in a request header (the API decides whether this user may see it).
 */
/** Old addresses of the site and the one they now move to. */
const APP_HOST_FOR: Record<string, string> = { 'motafaredcrm.com': 'app.motafaredcrm.com', 'www.motafaredcrm.com': 'app.motafaredcrm.com' };

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  // one address for everyone: motafaredcrm.com and www.motafaredcrm.com move permanently to app.motafaredcrm.com,
  // keeping the path, so every link sent before (forms, results pages, e-mails) still lands where it pointed
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  const moved = APP_HOST_FOR[host];
  if (moved) return NextResponse.redirect(`https://${moved}${pathname}${search}`, 308);
  if (host.startsWith('www.')) {
    return NextResponse.redirect(`https://${host.slice(4)}${pathname}${search}`, 308);
  }
  // The public homepage lives at motafaredcrm.com (the landing service serves /welcome from here); the CRM's own address
  // opens on the sign-in for a visitor without a session, and on the dashboard for a signed-in one as before.
  if (pathname === '/' && !req.cookies.has('access_token')) {
    return NextResponse.redirect(new URL(`/login${search}`, req.url));
  }
  const decision = gate({ pathname, search, hasSession: req.cookies.has('access_token') });
  if (decision) return NextResponse.redirect(new URL(decision.redirect, req.url));

  const headers = new Headers(req.headers);
  headers.delete(VIEW_HEADER); // only this middleware decides it, never the browser

  const view = parseViewPath(pathname);
  if (view) {
    if (!isDashboardPage(view.inner)) return NextResponse.redirect(new URL(view.inner + search, req.url));
    headers.set(VIEW_HEADER, view.companyId);
    headers.set('x-pathname', view.inner);
    return NextResponse.rewrite(new URL(view.inner + search, req.url), { request: { headers } });
  }

  // A dashboard link followed from inside the view that was written without the view's prefix: stay in the view.
  const from = isDashboardPage(pathname) ? viewFromReferer(req.headers.get('referer'), req.nextUrl.origin) : null;
  if (from) return NextResponse.redirect(new URL(`${viewBase(from)}${pathname === '/' ? '' : pathname}${search}`, req.url));

  // Server layouts read the address from this header to guard pages the menu hides from the signed-in role.
  headers.set('x-pathname', pathname);
  return NextResponse.next({ request: { headers } });
}

// /api/* is left out: it goes straight to the API through the rewrite, streaming (a request that passes the middleware is
// held in memory first, which stalled large uploads such as the APK). The API reads the company view from the Referer.
export const config = { matcher: ['/((?!api/|_next/static|_next/image|favicon.ico).*)'] };
