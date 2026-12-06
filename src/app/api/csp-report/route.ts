import { NextResponse } from 'next/server'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { log } from '@/lib/observability/logger'
import { parseCspReports } from '@/lib/security/csp-report'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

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
  const limit = await checkRateLimit(`csp-report:${getClientIp(request)}`, CSP_REPORT_LIMIT)
  // Over the limit: acknowledge and drop. A 429 makes browsers retry.
  if (!limit.success) return accepted()

  // Streamed with a running byte count: stops reading as soon as the
  // cap is passed, whatever Content-Length claims (or if it is absent).
  const raw = await readCappedBody(request, MAX_BODY_BYTES)
  if (raw === null) {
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
