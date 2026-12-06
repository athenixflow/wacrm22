// Browser instrumentation (Next.js runs this before the app becomes
// interactive). Sentry for the client — no-op without
// NEXT_PUBLIC_SENTRY_DSN. Only NEXT_PUBLIC_* values are visible here and
// they are inlined at build time. No Session Replay or feedback widget:
// the inbox renders customer conversations.
import * as Sentry from '@sentry/nextjs'
import { sentryOptions } from '@/lib/observability/sentry-options'

Sentry.init(
  sentryOptions('client', {
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    tracesSampleRate: process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
    nodeEnv: process.env.NODE_ENV,
  })
)

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart
