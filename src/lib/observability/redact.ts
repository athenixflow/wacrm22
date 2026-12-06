// ============================================================
// Key-based redaction shared by the structured logger and Sentry.
// Pure and runtime-agnostic (browser, edge, Node) — no imports.
// ============================================================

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

const EMAIL_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
/** 8–15 digit runs (optionally +-prefixed): phone numbers, WhatsApp ids. */
const PHONE_TEXT = /(?<![\w-])\+?\d{8,15}(?![\w-])/g
// (Hyphen-adjacent digits are excluded so UUID groups stay intact.)
const BEARER_TEXT = /\b(bearer|token|key|secret|password)([\s:=]+)\S+/gi
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Long opaque strings (keys, tokens, hashes) — UUIDs are kept as ids. */
const TOKEN_TEXT = /[A-Za-z0-9_\-]{24,}/g

/**
 * Scrub free text (error messages) that may quote customer data or
 * credentials: emails, phone-length digit runs, "token: …"-style pairs
 * and long opaque strings. UUIDs survive so record ids stay traceable.
 */
export function scrubText(text: string): string {
  return text
    .replace(EMAIL_TEXT, '[email]')
    .replace(BEARER_TEXT, '$1$2[redacted]')
    .replace(TOKEN_TEXT, (m) => (UUID_TEXT.test(m) || !/\d/.test(m) ? m : '[token]'))
    .replace(PHONE_TEXT, '[number]')
}

/** Recursively copy `value`, replacing sensitive keys and trimming size. */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (value instanceof Error) {
    // Messages from our own code are safe; stacks stay out of logs by
    // default (they can embed request data in some libraries).
    return { name: value.name, message: truncate(scrubText(value.message)) }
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

