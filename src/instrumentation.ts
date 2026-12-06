// ============================================================
// Next.js server instrumentation (runs once per server instance).
//
// register()       — validate server configuration at startup.
//                    Production servers refuse to start with a broken
//                    config; development logs and continues.
// onRequestError() — one structured, redacted log line for every
//                    server-side error (render, route handler, server
//                    action, proxy). This is the hook to forward to an
//                    error-monitoring service (e.g. Sentry) once one is
//                    chosen — see docs/relayos/DEPLOYMENT_AND_OPERATIONS.md.
// ============================================================

import type { Instrumentation } from 'next'

export async function register() {
  // Node.js only — the proxy / edge bundles must not import node:* here.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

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
    error,
  })
}
