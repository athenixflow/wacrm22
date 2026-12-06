// ============================================================
// URL → route template, for anything that leaves the process for
// telemetry (logs, CSP reports, Sentry). Pure, runtime-agnostic.
//
// Query strings and fragments are dropped, and variable path segments
// are replaced with placeholders: whatever follows /join/ or /invite(s)/
// (invite tokens live in the path), UUIDs, numbers, emails and any
// token-like segment. "https://app.example/join/9f3k…?x=1" →
// "https://app.example/join/:token".
// ============================================================

/** Path prefixes whose next segment is a credential (invite tokens). */
const SECRET_SEGMENT_AFTER = new Set(['join', 'invitations', 'invite'])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NUMERIC = /^\d+$/
const EMAIL = /@/
const MAX_SEGMENTS = 12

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
  // Next.js route params ("[token]") are already templates.
  return decoded.slice(0, 40)
}

/** "/join/abc/x?y=1" → "/join/:token/x". Always returns a path starting with "/". */
export function templatePath(pathname: string): string {
  const path = pathname.split(/[?#]/)[0]
  const segments = path.split('/').filter(Boolean).slice(0, MAX_SEGMENTS)
  const templated = segments.map((seg, i) => templateSegment(seg, segments[i - 1]))
  return `/${templated.join('/')}`
}

/**
 * Template an absolute or relative URL. Absolute URLs keep their origin;
 * strings that are not URLs at all become "unknown".
 */
export function templateUrl(url: string | undefined): string | undefined {
  if (!url) return url
  if (url.startsWith('/')) return templatePath(url)
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${templatePath(parsed.pathname)}`
  } catch {
    return 'unknown'
  }
}
