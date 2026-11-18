import { NextResponse, type NextRequest } from 'next/server';
import { viewBase } from '../../../../../lib/view';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Old address of the company view (it used to set a cookie): now sends to /platform/view/<id> and drops that cookie. */
export function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  // relative: req.url is the server's internal address behind the proxy
  const res = new NextResponse(null, { status: 307, headers: { Location: UUID.test(params.id) ? viewBase(params.id) : '/platform/companies' } });
  res.cookies.delete('view_as_company');
  return res;
}
