import { Logger, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { ReportErrorsFilter } from './common/report-errors.filter';
import { captureError, flushMonitoring, initMonitoring } from './monitoring';
import { assertEnvironment } from './config/env.validation';
import { isWebOriginAllowed } from './web-origins';

async function bootstrap(): Promise<void> {
  // Error monitoring first, so failures during start-up are reported too (no-op without SENTRY_DSN).
  initMonitoring();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: process.env.NODE_ENV === 'production'
      ? ['log', 'warn', 'error']
      : ['log', 'warn', 'error', 'debug'],
  });
  // ConfigModule has loaded .env files by now, so validate the effective configuration.
  assertEnvironment();

  // Render, Vercel and most PaaS hosts terminate TLS at one proxy hop.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  app.disable('x-powered-by');
  app.use(helmet({
    // The API serves JSON (and signed PDF previews in local development), never HTML.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));
  // gzip JSON responses (not the live event stream, which must flush each message immediately).
  app.use(compression({ threshold: 1024, filter: (req, res) => !String(res.getHeader('Content-Type') ?? '').startsWith('text/event-stream') && !String(req.headers.accept ?? '').includes('text/event-stream') && compression.filter(req, res) }));
  app.setGlobalPrefix('api/v1');
  // Upload routes take the raw file whatever content type the browser reports; the storage
  // service checks the bytes against the expected format.
  app.use('/api/v1/storage/local', express.raw({ type: () => true, limit: '25mb' }));
  app.use('/api/v1/storage/upload', express.raw({ type: () => true, limit: '25mb' }));
  // Shop profile pictures arrive as raw image bytes; the controller checks the format.
  app.use('/api/v1/shop/me/logo', express.raw({ type: () => true, limit: '1mb' }));
  app.use('/api/v1/riders/me/photo', express.raw({ type: () => true, limit: '1mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  const origins = (process.env.WEB_ORIGINS ?? process.env.WEB_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => callback(
      null,
      isWebOriginAllowed(origin, origins, process.env.NODE_ENV === 'production'),
    ),
    maxAge: 600,
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  const httpAdapter = app.get(HttpAdapterHost).httpAdapter;
  // Catch-all first, then the specific filter, so database errors keep their friendly responses.
  app.useGlobalFilters(new ReportErrorsFilter(httpAdapter), new PrismaExceptionFilter(httpAdapter));
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3001);
  await app.listen(port);
  new Logger('Bootstrap').log(`Tabibi API listening on port ${port}`);
}

bootstrap().catch(async (error: unknown) => {
  new Logger('Bootstrap').error(error instanceof Error ? error.message : 'API failed to start');
  captureError(error, { extra: { phase: 'startup' } });
  await flushMonitoring();
  process.exit(1);
});
