import { NextResponse, type NextRequest } from 'next/server';

/**
 * The short download link a company sends its Setters (/a/<code>): opening it downloads the latest published app.
 * The code only keeps the address short and plain-looking; the build itself is public (phones download it unsigned-in).
 */
export function GET(req: NextRequest, { params }: { params: { code: string } }) {
  if (!/^[a-z0-9]{6,16}$/i.test(params.code)) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(new URL('/api/mobile/downloads/app-latest.apk', req.url), 302);
}
