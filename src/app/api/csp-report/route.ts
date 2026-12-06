import { NextResponse } from 'next/server'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { log } from '@/lib/observability/logger'
import { parseCspReports } from '@/lib/security/csp-report'

// Receives Content-Security-Policy violation reports (see next.config.ts)
// and records them as structured `csp.violation` log lines. Public by
// necessity — browsers send reports without credentials — so the body
// is size-capped, each IP is rate-limited, and only a privacy-safe
// summary of each report is logged.

/** Real reports are a few hundred bytes; batches stay well under this. */
const MAX_BODY_BYTES = 16 * 1024
const CSP_REPORT_LIMIT = { limit: 60, windowMs: 60_000 }

const accepted = () => new NextResponse(null, { status: 204 })

export async function POST(request: Request) {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 })
  }

  const limit = await checkRateLimit(`csp-report:${getClientIp(request)}`, CSP_REPORT_LIMIT)
  // Over the limit: acknowledge and drop. A 429 makes browsers retry.
  if (!limit.success) return accepted()

  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 })
  }

  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return new NextResponse(null, { status: 400 })
  }

  for (const violation of parseCspReports(payload)) {
    log.warn('csp.violation', 'Content-Security-Policy violation', { ...violation })
  }
  return accepted()
}
