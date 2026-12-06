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

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type LogFields = Record<string, unknown>

interface RequestContext {
  requestId: string
}

const storage = new AsyncLocalStorage<RequestContext>()

/**
 * Keys whose values are never logged: credentials, and personal or
 * customer content (message bodies, phone numbers, emails, names).
 * Matched case-insensitively against each key, at any depth.
 */
const SENSITIVE_KEY =
  /(token|secret|password|passwd|api[_-]?key|authorization|cookie|signature|private|credential|session|^key$|encryption|content|body|text|message_text|caption|phone|email|^name$|full_name|address)/i

const MAX_DEPTH = 5
const MAX_STRING = 2000
const REDACTED = '[redacted]'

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

/** Recursively copy `value`, replacing sensitive keys and trimming size. */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (value instanceof Error) {
    // Messages from our own code are safe; stacks stay out of logs by
    // default (they can embed request data in some libraries).
    return { name: value.name, message: truncate(value.message) }
  }
  if (typeof value === 'string') return truncate(value)
  if (typeof value !== 'object') return value
  if (depth >= MAX_DEPTH) return '[truncated]'
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(v, depth + 1)
  }
  return out
}

function truncate(s: string): string {
  return s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}…[+${s.length - MAX_STRING}]` : s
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

function write(level: LogLevel, event: string, msg: string, fields?: LogFields) {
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
