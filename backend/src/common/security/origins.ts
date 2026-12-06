/**
 * The browser origins this API trusts: CORS (main.ts) and the CSRF check (csrf.ts) read the same list.
 */

/** The site a frontend address belongs to: app.motafaredcrm.com → motafaredcrm.com. Null for shared platform hosts. */
export function siteOf(url: string): string | null {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  if (!host || host === 'localhost' || /^[0-9.]+$/.test(host)) return null;
  if (/(^|\.)(railway\.app|up\.railway\.app|vercel\.app|netlify\.app|herokuapp\.com|onrender\.com)$/.test(host)) return null;
  const parts = host.split('.');
  return parts.length > 2 ? parts.slice(-2).join('.') : host;
}

/**
 * Build the list of allowed CORS origins from environment variables.
 * Supports both web frontend and mobile apps simultaneously.
 */
export function getAllowedOrigins(): (string | RegExp)[] {
  const origins: (string | RegExp)[] = [];

  const production = process.env.NODE_ENV === 'production';

  // 1. The web frontend: its own address, set per deployment, and every https address of the same site
  //    (motafaredcrm.com, www., app., landing.…), so moving the frontend to another subdomain, or a tab still open on
  //    the old address, never breaks sign-in. Only that one site's own addresses; never a shared platform's domain.
  for (const raw of [process.env.FRONTEND_URL, process.env.PUBLIC_BASE_URL]) {
    if (!raw) continue;
    origins.push(raw.replace(/\/+$/, ''));
    const site = siteOf(raw);
    if (site) origins.push(new RegExp(`^https://([a-z0-9-]+\\.)?${site.replace(/\./g, '\\.')}$`, 'i'));
  }

  // 2. Local development only. In production nothing on localhost, and no wildcard host of a shared platform
  //    (any other app on *.railway.app could otherwise call this API with a user's cookies): every allowed
  //    origin is named in FRONTEND_URL / ALLOWED_ORIGINS. The Android app is native and sends no Origin.
  if (!production) {
    origins.push('http://localhost:3001', 'http://localhost:3000');
    origins.push('capacitor://localhost', 'ionic://localhost', 'http://localhost', 'https://localhost');
    origins.push('exp://127.0.0.1:8081', 'exp://10.0.2.2:8081');
  }

  // 3. Custom domains from env (comma-separated)
  if (process.env.ALLOWED_ORIGINS) {
    process.env.ALLOWED_ORIGINS.split(',').forEach((o) => {
      const trimmed = o.trim();
      if (trimmed) origins.push(trimmed);
    });
  }

  // 4. Mobile-specific origins from env (comma-separated)
  if (process.env.MOBILE_CORS_ORIGINS) {
    process.env.MOBILE_CORS_ORIGINS.split(',').forEach((o) => {
      const trimmed = o.trim();
      if (trimmed) origins.push(trimmed);
    });
  }

  return origins;
}

/** Whether a browser origin (scheme://host[:port]) is one of the trusted ones. */
export function isAllowedOrigin(origin: string, allowed: (string | RegExp)[] = getAllowedOrigins()): boolean {
  return allowed.some((a) => (a instanceof RegExp ? a.test(origin) : a === origin));
}
