import { NextResponse, type NextRequest } from 'next/server';

/** Old "leave the company view" address: drops the cookie the old view used and returns to the platform's pages. */
export function GET(req: NextRequest) {
  const back = req.nextUrl.searchParams.get('back');
  const to = back && /^[0-9a-f-]{36}$/i.test(back) ? `/platform/companies/${back}` : '/platform/companies';
  const res = NextResponse.redirect(new URL(to, req.url));
  res.cookies.delete('view_as_company');
  return res;
}
