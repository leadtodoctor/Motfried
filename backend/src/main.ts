import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { getAllowedOrigins } from './common/security/origins';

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