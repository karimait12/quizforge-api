import * as Sentry from '@sentry/nextjs';

const dsn = process.env.SENTRY_DSN;
if (dsn) {
  const parsedRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.1);
  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development',
    tracesSampleRate: Number.isFinite(parsedRate) ? parsedRate : 0.1,
  });
}
