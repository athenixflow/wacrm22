// Sentry for the Next.js Node.js server runtime. Loaded from
// src/instrumentation.ts register(). No-op (enabled: false) without
// SENTRY_DSN. Options and scrubbing: src/lib/observability/sentry-options.ts.
import * as Sentry from '@sentry/nextjs'
import { setErrorReporter } from '@/lib/observability/logger'
import { sentryOptions } from '@/lib/observability/sentry-options'

const options = sentryOptions('server', {
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT,
  tracesSampleRate: process.env.SENTRY_TRACES_SAMPLE_RATE,
  nodeEnv: process.env.NODE_ENV,
  release: process.env.SENTRY_RELEASE,
})

Sentry.init(options)

if (options.enabled) {
  // Errors that are caught and logged (webhook processing, engines)
  // never reach onRequestError; forward them from the structured logger.
  setErrorReporter((error, event, fields) => {
    Sentry.captureException(error, { tags: { log_event: event }, extra: fields })
  })
}
