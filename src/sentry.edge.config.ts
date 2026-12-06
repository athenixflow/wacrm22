// Sentry for the Next.js Edge runtime (only used if a route opts into
// edge). Loaded from src/instrumentation.ts register(). No-op without
// SENTRY_DSN. Options and scrubbing: src/lib/observability/sentry-options.ts.
import * as Sentry from '@sentry/nextjs'
import { sentryOptions } from '@/lib/observability/sentry-options'

Sentry.init(
  sentryOptions('edge', {
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT,
    tracesSampleRate: process.env.SENTRY_TRACES_SAMPLE_RATE,
    nodeEnv: process.env.NODE_ENV,
    release: process.env.SENTRY_RELEASE,
  })
)
