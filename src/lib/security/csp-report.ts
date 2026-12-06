// ============================================================
// CSP violation report parsing (RelayOS phase 0.5).
//
// Browsers send violations in two shapes:
//   - legacy `report-uri`:  { "csp-report": { "document-uri", … } }
//                           Content-Type: application/csp-report
//   - Reporting API:        [{ "type": "csp-violation", "body": { "documentURL", … } }]
//                           Content-Type: application/reports+json
//
// Both are normalised to a small, privacy-safe summary: the violated
// directive, the blocked resource reduced to its origin (or keyword
// such as "inline"/"eval"), and the page path without query string.
// URLs can carry tokens or personal data in paths/queries, so nothing
// else from the report is kept.
// ============================================================

export interface CspViolation {
  directive: string
  blocked: string
  documentPath: string
  disposition: string
}

const MAX_REPORTS = 20

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** "https://cdn.example/x.js?t=1" → "https://cdn.example"; keywords pass through. */
export function blockedOrigin(raw: string): string {
  if (!raw) return 'unknown'
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : `${url.protocol}`
  } catch {
    // "inline", "eval", "self", "data", "blob", "wasm-eval", …
    return raw.split(/[\s:/?#]/)[0].slice(0, 40) || 'unknown'
  }
}

/** Path prefixes whose next segment is a credential (invite tokens). */
const SECRET_SEGMENT_AFTER = new Set(['join', 'invitations', 'invite'])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NUMERIC = /^\d+$/
const EMAIL = /@/
/** Long or high-entropy segments: tokens, hashes, base64/base64url ids. */
function looksLikeToken(segment: string): boolean {
  if (segment.length >= 24) return true
  return segment.length >= 12 && /\d/.test(segment) && /[a-z]/i.test(segment)
}

function templateSegment(segment: string, previous: string | undefined): string {
  let decoded = segment
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    // keep the raw segment
  }
  if (previous && SECRET_SEGMENT_AFTER.has(previous.toLowerCase())) return ':token'
  if (UUID.test(decoded)) return ':id'
  if (NUMERIC.test(decoded)) return ':n'
  if (EMAIL.test(decoded)) return ':email'
  if (looksLikeToken(decoded)) return ':token'
  return decoded.slice(0, 40)
}

/**
 * Reduce a document URL to a route template safe to log:
 * "https://app.example/join/9f3k…?x=1" → "/join/:token",
 * "https://app.example/contacts/550e8400-…" → "/contacts/:id".
 * Query string and fragment are dropped; variable segments (ids,
 * numbers, emails, token-like strings, anything after /join/) are
 * replaced with placeholders.
 */
export function documentPath(raw: string): string {
  let pathname: string
  try {
    pathname = new URL(raw).pathname
  } catch {
    return 'unknown'
  }
  const segments = pathname.split('/').filter(Boolean).slice(0, 12)
  const templated = segments.map((seg, i) => templateSegment(seg, segments[i - 1]))
  return `/${templated.join('/')}`
}

function fromLegacy(report: Record<string, unknown>): CspViolation {
  return {
    directive: str(report['effective-directive']) || str(report['violated-directive']) || 'unknown',
    blocked: blockedOrigin(str(report['blocked-uri'])),
    documentPath: documentPath(str(report['document-uri'])),
    disposition: str(report.disposition) || 'report',
  }
}

function fromReportingApi(body: Record<string, unknown>): CspViolation {
  return {
    directive: str(body.effectiveDirective) || 'unknown',
    blocked: blockedOrigin(str(body.blockedURL)),
    documentPath: documentPath(str(body.documentURL)),
    disposition: str(body.disposition) || 'report',
  }
}

/** Parse a report request body; unknown shapes yield no violations. */
export function parseCspReports(payload: unknown): CspViolation[] {
  if (Array.isArray(payload)) {
    return payload
      .filter(
        (r): r is { type: string; body: Record<string, unknown> } =>
          !!r && typeof r === 'object' && (r as { type?: unknown }).type === 'csp-violation' &&
          !!(r as { body?: unknown }).body && typeof (r as { body?: unknown }).body === 'object'
      )
      .slice(0, MAX_REPORTS)
      .map((r) => fromReportingApi(r.body))
  }
  if (payload && typeof payload === 'object') {
    const legacy = (payload as Record<string, unknown>)['csp-report']
    if (legacy && typeof legacy === 'object') {
      return [fromLegacy(legacy as Record<string, unknown>)]
    }
  }
  return []
}
