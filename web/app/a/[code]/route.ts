import { NextResponse } from 'next/server';

/**
 * The short download link a company sends its Setters (/a/<code>): opening it downloads the latest published app.
 * The code only keeps the address short and plain-looking; the build itself is public (phones download it unsigned-in).
 * The redirect is relative on purpose: behind Railway's proxy the server's own URL is its internal address (0.0.0.0:8080),
 * so the browser resolves the path against the address it actually opened.
 */
export function GET(_req: Request, { params }: { params: { code: string } }) {
  if (!/^[a-z0-9]{6,16}$/i.test(params.code)) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(null, { status: 302, headers: { Location: '/api/mobile/downloads/app-latest.apk', 'Cache-Control': 'no-store' } });
}
