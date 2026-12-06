// ============================================================
// Sentry for the background worker process (RelayOS Phase 1B).
//
// The worker is a plain Node.js process, not Next.js, so it uses
// @sentry/node with the SAME options and scrubbing as the web app
// (sentry-options.ts) and the same logger → Sentry forwarding. Call
// initWorkerSentry() first thing in the worker entry point.
// ============================================================

import * as Sentry from '@sentry/node'
import type { ErrorEvent as NodeErrorEvent } from '@sentry/node'
import { setErrorReporter } from './logger'
import { sentryOptions } from './sentry-options'

export function initWorkerSentry(env: NodeJS.ProcessEnv = process.env): boolean {
  const options = sentryOptions('worker', {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    nodeEnv: env.NODE_ENV,
    release: env.SENTRY_RELEASE,
  })
  Sentry.init({
    ...options,
    beforeSend: (event: NodeErrorEvent) => options.beforeSend(event as never) as NodeErrorEvent,
  })
  if (options.enabled) {
    setErrorReporter((error, event, fields) => {
      Sentry.captureException(error, { tags: { log_event: event }, extra: fields })
    })
  }
  return options.enabled
}

/** Flush pending events before the worker exits (graceful shutdown). */
export function flushWorkerSentry(timeoutMs = 2000): Promise<boolean> {
  return Sentry.flush(timeoutMs)
}
