// ============================================================
// Structured server logger.
//
// One JSON object per line on stdout/stderr — the format every log
// pipeline (Railway, Docker, Vercel, Loki, Datadog…) ingests without a
// parser. Each line carries:
//   - `level`, `time`, `event` (a stable, greppable name), `msg`;
//   - `requestId` — the correlation id of the request / background
//     callback the line was written from (see `withRequestContext`);
//   - caller-supplied fields, REDACTED by key name (see SENSITIVE_KEY).
//
// Redaction is by field name, so the rule is: put identifiers (ids,
// counts, codes) in fields, never secrets or message content. Anything
// under a sensitive-looking key is replaced with "[redacted]" even if a
// caller passes it by mistake.
//
// Server-only: uses node:async_hooks (supported by both the Node.js and
// Edge server runtimes). Do not import from client code. IDs use Web
// Crypto, not node:crypto, because instrumentation is also compiled for
// the Edge runtime.
// ============================================================

import { AsyncLocalStorage } from 'node:async_hooks'
import { redact } from './redact'

export { redact }

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type LogFields = Record<string, unknown>

interface RequestContext {
  requestId: string
}

const storage = new AsyncLocalStorage<RequestContext>()

/** A correlation id is accepted from upstream only if it looks like one. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/

/**
 * The correlation id for an incoming request: a well-formed
 * `x-request-id` set by a trusted proxy/load balancer, else a new UUID.
 */
export function requestIdFrom(headers: Headers | null | undefined): string {
  const incoming = headers?.get('x-request-id')?.trim()
  return incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : globalThis.crypto.randomUUID()
}

/**
 * Run `fn` with `requestId` as the active correlation id. Propagates
 * through awaits, timers and Next's `after()` callbacks started inside.
 */
export function withRequestContext<T>(requestId: string, fn: () => T): T {
  return storage.run({ requestId }, fn)
}

/** The active correlation id, if any. */
export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId
}

/** Exposed for tests: the exact object a log call would serialise. */
export function buildLogRecord(
  level: LogLevel,
  event: string,
  msg: string,
  fields: LogFields = {}
): Record<string, unknown> {
  const requestId = currentRequestId()
  return {
    level,
    time: new Date().toISOString(),
    event,
    msg,
    ...(requestId ? { requestId } : {}),
    ...(redact(fields) as Record<string, unknown>),
  }
}

/**
 * Optional sink for errors logged with `log.error(..., { error })` —
 * set by the Sentry server/worker config so caught-and-logged failures
 * (webhook processing, engines) still reach error monitoring. Receives
 * the already-redacted fields.
 */
export type ErrorReporter = (error: Error, event: string, fields: Record<string, unknown>) => void

// Stored on globalThis, not in module scope: Next.js bundles
// instrumentation (where the reporter is registered) separately from
// route handlers (where errors are logged), so each bundle gets its own
// copy of this module. A module-level variable set in one copy is
// invisible to the others — the same reason Sentry keeps its own state
// on a global carrier.
const REPORTER_KEY = Symbol.for('relayos.observability.errorReporter')
type ReporterCarrier = { [REPORTER_KEY]?: ErrorReporter | null }

export function setErrorReporter(reporter: ErrorReporter | null) {
  ;(globalThis as ReporterCarrier)[REPORTER_KEY] = reporter
}

function report(event: string, fields: LogFields | undefined) {
  const errorReporter = (globalThis as ReporterCarrier)[REPORTER_KEY]
  const error = fields?.error
  if (!errorReporter || !(error instanceof Error)) return
  const rest: Record<string, unknown> = { ...fields }
  delete rest.error
  try {
    errorReporter(error, event, redact(rest) as Record<string, unknown>)
  } catch {
    // Monitoring must never break the code path that logged the error.
  }
}

function write(level: LogLevel, event: string, msg: string, fields?: LogFields) {
  if (level === 'error') report(event, fields)
  let line: string
  try {
    line = JSON.stringify(buildLogRecord(level, event, msg, fields))
  } catch {
    // Circular or otherwise unserialisable fields: never let logging throw.
    line = JSON.stringify(buildLogRecord(level, event, msg, { fields: '[unserialisable]' }))
  }
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export const log = {
  debug: (event: string, msg: string, fields?: LogFields) => write('debug', event, msg, fields),
  info: (event: string, msg: string, fields?: LogFields) => write('info', event, msg, fields),
  warn: (event: string, msg: string, fields?: LogFields) => write('warn', event, msg, fields),
  error: (event: string, msg: string, fields?: LogFields) => write('error', event, msg, fields),
}
