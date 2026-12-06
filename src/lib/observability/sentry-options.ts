// ============================================================
// Shared Sentry configuration (RelayOS phase 0.5).
//
// One source of truth for the Next.js server, edge and browser SDKs and
// the future background worker (@sentry/node, Phase 1B), so every
// runtime applies the same environment naming and the same scrubbing.
//
// Privacy posture — collect the minimum needed to debug:
//   - `dataCollection` turns off user info, cookies, request/response
//     bodies, query strings, response headers, DB query data, queue
//     arguments, AI/MCP/GraphQL payloads and stack-frame local variables
//     (locals can hold tokens or message text). Request headers are an
//     allow-list.
//   - `beforeSend` / `beforeBreadcrumb` then strip anything that slipped
//     through: query strings and fragments from URLs, user identity down
//     to an opaque id, and sensitive keys anywhere in extra / contexts /
//     breadcrumb data (same key rules as the structured logger).
//   - No Session Replay or user-feedback widgets.
//
// Disabled entirely (no events sent) when no DSN is configured.
// ============================================================

import type { Breadcrumb, ErrorEvent } from '@sentry/nextjs'
import { redact, scrubText } from './redact'
import { templateUrl } from './url-template'

export const SENTRY_ENVIRONMENTS = ['development', 'staging', 'production'] as const
export type SentryEnvironment = (typeof SENTRY_ENVIRONMENTS)[number]

export type SentryRuntime = 'server' | 'edge' | 'client' | 'worker'

/** SDK-populated contexts with no customer data; left intact for debugging. */
const STANDARD_CONTEXTS = new Set([
  'runtime', 'os', 'device', 'app', 'browser', 'culture', 'trace', 'cloud_resource', 'nextjs',
])

/** Request headers worth keeping on an error event; everything else is dropped. */
const ALLOWED_REQUEST_HEADERS = ['user-agent', 'content-type', 'accept', 'x-request-id', 'referer']

/**
 * Resolve the Sentry environment. An explicit, valid value wins;
 * otherwise production builds report "production" and everything else
 * "development". "staging" must be set explicitly on the staging deploy.
 */
export function resolveSentryEnvironment(
  explicit: string | undefined,
  nodeEnv: string | undefined
): SentryEnvironment {
  const value = explicit?.trim().toLowerCase()
  if (value && (SENTRY_ENVIRONMENTS as readonly string[]).includes(value)) {
    return value as SentryEnvironment
  }
  return nodeEnv === 'production' ? 'production' : 'development'
}

/** Parse a 0..1 sample rate; anything else falls back to `fallback`. */
export function parseSampleRate(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback
}

/**
 * URLs leave the process only as route templates: no query string or
 * fragment, and variable path segments (invite tokens, ids, emails,
 * token-like strings) replaced with placeholders.
 */
export const scrubUrl = templateUrl

function scrubHeaders(headers: Record<string, string> | undefined) {
  if (!headers) return headers
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (ALLOWED_REQUEST_HEADERS.includes(name.toLowerCase())) {
      kept[name] = name.toLowerCase() === 'referer' ? (scrubUrl(value) ?? '') : value
    }
  }
  return kept
}

/** Remove personal data and secrets from an error event before it leaves the process. */
export function scrubSentryEvent<T extends ErrorEvent>(event: T): T {
  if (event.exception?.values) {
    for (const value of event.exception.values) {
      if (value.value) value.value = scrubText(value.value)
    }
  }
  if (typeof event.message === 'string') event.message = scrubText(event.message)
  if (event.logentry?.message) event.logentry.message = scrubText(event.logentry.message)
  if (event.transaction?.includes('/')) {
    // "GET /join/abc" → "GET /join/:token"; Next's route names ("[token]") pass through.
    event.transaction = event.transaction.replace(/\/[^\s]*/, (path) => scrubUrl(path) ?? path)
  }
  if (event.request) {
    event.request.url = scrubUrl(event.request.url)
    delete event.request.cookies
    delete event.request.data
    delete event.request.query_string
    event.request.headers = scrubHeaders(event.request.headers)
  }
  if (event.user) {
    // Keep only an opaque id (our auth user UUID) for "how many users hit this".
    event.user = event.user.id !== undefined ? { id: event.user.id } : {}
  }
  if (event.extra) event.extra = redact(event.extra) as Record<string, unknown>
  if (event.contexts) {
    const contexts: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(event.contexts)) {
      contexts[key] = STANDARD_CONTEXTS.has(key) ? value : redact(value)
    }
    event.contexts = contexts as NonNullable<T['contexts']>
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map((b) => scrubBreadcrumb(b))
      .filter((b): b is Breadcrumb => b !== null)
  }
  return event
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const data = breadcrumb.data ? { ...breadcrumb.data } : undefined
  if (data) {
    for (const key of ['url', 'to', 'from']) {
      if (typeof data[key] === 'string') data[key] = scrubUrl(data[key] as string)
    }
  }
  return {
    ...breadcrumb,
    ...(breadcrumb.message ? { message: scrubText(breadcrumb.message) } : {}),
    ...(data ? { data: redact(data) as Record<string, unknown> } : {}),
  }
}

interface SentryEnv {
  dsn: string | undefined
  environment: string | undefined
  tracesSampleRate: string | undefined
  nodeEnv: string | undefined
  release?: string | undefined
}

/**
 * Init options for one runtime. Values are passed in (not read from
 * process.env here) because the browser bundle only sees NEXT_PUBLIC_*
 * variables, inlined at build time.
 */
export function sentryOptions(runtime: SentryRuntime, env: SentryEnv) {
  const dsn = env.dsn?.trim() || undefined
  return {
    dsn,
    enabled: Boolean(dsn),
    environment: resolveSentryEnvironment(env.environment, env.nodeEnv),
    release: env.release || undefined,
    // Errors only by default; tracing is opt-in per environment.
    tracesSampleRate: parseSampleRate(env.tracesSampleRate, 0),
    initialScope: { tags: { runtime } },
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ALLOWED_REQUEST_HEADERS }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    beforeSend: (event: ErrorEvent) => scrubSentryEvent(event),
    beforeBreadcrumb: (breadcrumb: Breadcrumb) => scrubBreadcrumb(breadcrumb),
  }
}
