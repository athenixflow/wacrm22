import { afterEach, describe, expect, it, vi } from 'vitest'
import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { POST } from './route'

afterEach(() => {
  __resetRateLimitForTests()
  vi.restoreAllMocks()
})

/** A body streamed in chunks with NO content-length header. */
function streamedRequest(totalBytes: number, chunkBytes = 4096) {
  let sent = 0
  const pulls = { count: 0 }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls.count++
      if (sent >= totalBytes) return controller.close()
      const size = Math.min(chunkBytes, totalBytes - sent)
      sent += size
      controller.enqueue(new Uint8Array(size).fill(0x61))
    },
  })
  const request = new Request('https://crm.example/api/csp-report', {
    method: 'POST',
    body,
    // @ts-expect-error — Node's fetch requires duplex for streamed bodies.
    duplex: 'half',
  })
  return { request, pulls }
}

describe('POST /api/csp-report', () => {
  it('logs a legacy report as a templated, query-free csp.violation', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res = await POST(
      new Request('https://crm.example/api/csp-report', {
        method: 'POST',
        headers: { 'content-type': 'application/csp-report' },
        body: JSON.stringify({
          'csp-report': {
            'document-uri': 'https://crm.example/join/SECRET-INVITE-TOKEN-1234567890?x=SECRET',
            'effective-directive': 'script-src-elem',
            'blocked-uri': 'https://evil.example/a.js?s=SECRET',
          },
        }),
      })
    )
    expect(res.status).toBe(204)
    const line = String(warn.mock.calls[0][0])
    expect(JSON.parse(line)).toMatchObject({
      event: 'csp.violation',
      documentPath: '/join/:token',
      blocked: 'https://evil.example',
    })
    expect(line).not.toContain('SECRET')
  })

  it('rejects an oversized body even without a content-length header, and stops reading early', async () => {
    const { request, pulls } = streamedRequest(10 * 1024 * 1024)
    const res = await POST(request)
    expect(res.status).toBe(413)
    // 16 KB cap / 4 KB chunks: it must stop after a handful of chunks,
    // not drain all 10 MB (2 560 chunks).
    expect(pulls.count).toBeLessThan(20)
  })

  it('rejects a body whose declared length is over the cap', async () => {
    const res = await POST(
      new Request('https://crm.example/api/csp-report', {
        method: 'POST',
        headers: { 'content-length': String(1024 * 1024) },
        body: '{}',
      })
    )
    expect(res.status).toBe(413)
  })

  it('rejects malformed JSON', async () => {
    const res = await POST(
      new Request('https://crm.example/api/csp-report', { method: 'POST', body: 'nope' })
    )
    expect(res.status).toBe(400)
  })

  it('acknowledges but drops reports once an IP is over its rate limit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const report = () =>
      new Request('https://crm.example/api/csp-report', {
        method: 'POST',
        headers: { 'x-real-ip': '198.51.100.9' },
        body: JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src' } }),
      })
    for (let i = 0; i < 60; i++) await POST(report())
    const logged = warn.mock.calls.length
    const res = await POST(report())
    expect(res.status).toBe(204)
    expect(warn.mock.calls.length).toBe(logged)
  })
})
