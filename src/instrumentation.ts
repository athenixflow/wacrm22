// ============================================================
// Next.js server instrumentation (runs once per server instance).
//
// register()       — validate server configuration at startup.
//                    Production servers refuse to start with a broken
//                    config; development logs and continues.
// onRequestError() — every server-side error (render, route handler,
//                    server action, proxy) → one structured, redacted log
//                    line AND Sentry (scrubbed; no-op without SENTRY_DSN).
//                    See docs/relayos/DEPLOYMENT_AND_OPERATIONS.md.
// ============================================================

import * as Sentry from '@sentry/nextjs'
import type { Instrumentation } from 'next'

export async function register() {
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config')
    return
  }
  // Node.js only from here — the edge bundle must not import node:* modules.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  await import('./sentry.server.config')

  const { checkServerEnv } = await import('./lib/env')
  const { log } = await import('./lib/observability/logger')

  const { errors, warnings } = checkServerEnv(process.env)
  for (const warning of warnings) log.warn('config.warning', warning)
  if (errors.length === 0) return

  for (const error of errors) log.error('config.invalid', error)

  // Never abort `next build` (CI builds with placeholder values and no
  // service-role key); only a real production server start.
  const isBuild = process.env.NEXT_PHASE === 'phase-production-build'
  if (process.env.NODE_ENV === 'production' && !isBuild) {
    throw new Error(
      `Invalid server configuration (${errors.length} problem${errors.length === 1 ? '' : 's'}); see the config.invalid log lines above.`
    )
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context
) => {
  // Sentry's own handler; event scrubbing happens in its beforeSend.
  await Sentry.captureRequestError(error, request, context)

  const { log } = await import('./lib/observability/logger')
  const header = request.headers['x-request-id']
  const digest =
    typeof error === 'object' && error !== null && 'digest' in error
      ? String((error as { digest: unknown }).digest)
      : undefined

  log.error('request.error', 'Unhandled server error', {
    // Path only — the query string can carry personal data.
    path: request.path.split('?')[0],
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
    upstreamRequestId: typeof header === 'string' ? header : undefined,
    digest,
    // Name/message only, not the Error object: Sentry already received
    // this error above, and an Error here would be forwarded a second
    // time by the logger's error reporter.
    errorName: error instanceof Error ? error.name : typeof error,
    errorMessage: error instanceof Error ? error.message : String(error),
  })
}
