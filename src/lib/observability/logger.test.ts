import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildLogRecord,
  currentRequestId,
  log,
  redact,
  requestIdFrom,
  withRequestContext,
} from './logger'

afterEach(() => vi.restoreAllMocks())

describe('redact', () => {
  it('replaces credential and customer-content fields at any depth', () => {
    const out = redact({
      accountId: 'acc-1',
      access_token: 'EAAG-secret',
      apiKey: 'wacrm_live_x',
      headers: { Authorization: 'Bearer x', cookie: 'sb=1', 'x-request-id': 'r' },
      message: { id: 'wamid.1', content_text: 'hello', text: { body: 'hi' } },
      contact: { phone: '15551230000', email: 'a@b.c', name: 'Ada', id: 'c-1' },
    })
    expect(out).toEqual({
      accountId: 'acc-1',
      access_token: '[redacted]',
      apiKey: '[redacted]',
      headers: { Authorization: '[redacted]', cookie: '[redacted]', 'x-request-id': 'r' },
      message: { id: 'wamid.1', content_text: '[redacted]', text: '[redacted]' },
      contact: { phone: '[redacted]', email: '[redacted]', name: '[redacted]', id: 'c-1' },
    })
  })

  it('reduces errors to name and message (no stack)', () => {
    expect(redact(new TypeError('boom'))).toEqual({ name: 'TypeError', message: 'boom' })
  })

  it('truncates very long strings and deep nesting', () => {
    const long = redact('x'.repeat(5000)) as string
    expect(long.length).toBeLessThan(2100)
    expect(long).toMatch(/…\[\+3000\]$/)
    const deep = redact({ a: { b: { c: { d: { e: { f: 1 } } } } } })
    expect(JSON.stringify(deep)).toContain('[truncated]')
  })
})

describe('request context', () => {
  it('carries the request id through awaits and into log records', async () => {
    await withRequestContext('req-12345678', async () => {
      await new Promise((r) => setTimeout(r, 1))
      expect(currentRequestId()).toBe('req-12345678')
      expect(buildLogRecord('info', 'test.event', 'hi')).toMatchObject({
        requestId: 'req-12345678',
        event: 'test.event',
        level: 'info',
      })
    })
    expect(currentRequestId()).toBeUndefined()
  })

  it('accepts a well-formed upstream x-request-id and replaces anything else', () => {
    expect(requestIdFrom(new Headers({ 'x-request-id': 'lb-abc-123456' }))).toBe('lb-abc-123456')
    const generated = requestIdFrom(new Headers({ 'x-request-id': 'bad id <with spaces>' }))
    expect(generated).toMatch(/^[0-9a-f-]{36}$/)
    expect(requestIdFrom(null)).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('log', () => {
  it('writes one redacted JSON line to the level-appropriate stream', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    log.error('webhook.change_failed', 'failed', { accountId: 'acc-1', access_token: 'x' })
    expect(error).toHaveBeenCalledTimes(1)
    const record = JSON.parse(String(error.mock.calls[0][0]))
    expect(record).toMatchObject({
      level: 'error',
      event: 'webhook.change_failed',
      accountId: 'acc-1',
      access_token: '[redacted]',
    })
  })

  it('never throws on unserialisable fields', () => {
    const info = vi.spyOn(console, 'log').mockImplementation(() => {})
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(() => log.info('x', 'y', { circular, big: BigInt(1) })).not.toThrow()
    expect(info).toHaveBeenCalledTimes(1)
  })
})
