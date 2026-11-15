import { NextResponse, type NextRequest } from 'next/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "منظور الشركة": opens a company's dashboard for the platform admin, read-only. It only remembers which company
 * in a cookie; the API honours that cookie for a platform admin alone and refuses every change while it is set.
 */
export function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (!UUID.test(params.id)) return NextResponse.redirect(new URL('/platform/companies', req.url));
  const res = NextResponse.redirect(new URL('/', req.url));
  res.cookies.set('view_as_company', params.id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 8 * 60 * 60, secure: process.env.NODE_ENV === 'production' });
  return res;
}
