import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

/**
 * Build the list of allowed CORS origins from environment variables.
 * Supports both web frontend and mobile apps simultaneously.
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

function getAllowedOrigins(): (string | RegExp)[] {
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

async function bootstrap() {
  // rawBody: the raw bytes are needed to verify webhook signatures
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  configureApp(app);

  // CORS - Supports Web Frontend + Mobile Apps simultaneously
  const allowedOrigins = getAllowedOrigins();

  app.enableCors({
    origin: (origin, callback) => {
      // Mobile apps and some tools don't send Origin header
      if (!origin) {
        return callback(null, true);
      }

      const isAllowed = allowedOrigins.some((allowed) => {
        if (allowed instanceof RegExp) {
          return allowed.test(origin);
        }
        return allowed === origin;
      });

      if (isAllowed) {
        callback(null, true);
      } else {
        // the refused address is named in the log (one line), so a wrong FRONTEND_URL / ALLOWED_ORIGINS is easy to spot
        console.warn(`[CORS] Blocked origin: ${String(origin).slice(0, 200)}`);
        if (process.env.NODE_ENV !== 'production') {
          console.log(`[CORS] Allowed: ${allowedOrigins.map((a) => (a instanceof RegExp ? a.source : a)).join(', ')}`);
        }
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Accept',
      'Origin',
      'X-Request-ID',
      'X-Device-ID',
      'X-App-Version',
    ],
    exposedHeaders: ['X-Total-Count', 'X-Page-Count', 'X-Request-ID'],
    maxAge: 86400, // 24 hours preflight cache
  });

  const port = process.env.PORT || 3000;
  await app.listen(port);
  console.log(`🚀 Backend running on http://localhost:${port}/api`);
  console.log(`🌐 CORS enabled for: ${allowedOrigins.map((a) => (a instanceof RegExp ? a.source : a)).join(', ')}`);
}
bootstrap();