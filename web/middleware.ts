import { NextResponse, type NextRequest } from 'next/server';
import { gate } from './lib/redirect';
import { isDashboardPage, parseViewPath, viewBase, viewFromReferer, VIEW_HEADER } from './lib/view';

/**
 * No session cookie, no page: visitors are sent to sign in. The API still checks every request itself.
 * It also serves the platform admin's view of a company: /platform/view/<company>/<page> renders the company's
 * <page> with the company named in a request header (the API decides whether this user may see it).
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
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

  // The browser's own API calls from a view page: name the company for the API too (it also reads the Referer).
  if (pathname.startsWith('/api/')) {
    const company = viewFromReferer(req.headers.get('referer'), req.nextUrl.origin);
    if (company) headers.set(VIEW_HEADER, company);
    return NextResponse.next({ request: { headers } });
  }

  // A dashboard link followed from inside the view that was written without the view's prefix: stay in the view.
  const from = isDashboardPage(pathname) ? viewFromReferer(req.headers.get('referer'), req.nextUrl.origin) : null;
  if (from) return NextResponse.redirect(new URL(`${viewBase(from)}${pathname === '/' ? '' : pathname}${search}`, req.url));

  // Server layouts read the address from this header to guard pages the menu hides from the signed-in role.
  headers.set('x-pathname', pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
