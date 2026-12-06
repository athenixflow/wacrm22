import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ErrorEvent } from '@sentry/nextjs'
import {
  parseSampleRate,
  resolveSentryEnvironment,
  scrubBreadcrumb,
  scrubSentryEvent,
  sentryOptions,
  stripQuery,
} from './sentry-options'
import { log, setErrorReporter } from './logger'

describe('environment and options', () => {
  it('uses an explicit development/staging/production value, else derives from NODE_ENV', () => {
    expect(resolveSentryEnvironment('staging', 'production')).toBe('staging')
    expect(resolveSentryEnvironment('PRODUCTION', 'development')).toBe('production')
    expect(resolveSentryEnvironment('qa', 'production')).toBe('production')
    expect(resolveSentryEnvironment(undefined, 'production')).toBe('production')
    expect(resolveSentryEnvironment(undefined, 'development')).toBe('development')
    expect(resolveSentryEnvironment(undefined, undefined)).toBe('development')
  })

  it('parses sample rates defensively', () => {
    expect(parseSampleRate('0.25', 0)).toBe(0.25)
    expect(parseSampleRate('2', 0)).toBe(0)
    expect(parseSampleRate('abc', 0.1)).toBe(0.1)
    expect(parseSampleRate(undefined, 0)).toBe(0)
  })

  it('is disabled without a DSN and collects the minimum when enabled', () => {
    expect(
      sentryOptions('server', { dsn: '', environment: undefined, tracesSampleRate: undefined, nodeEnv: 'production' }).enabled
    ).toBe(false)
    const opts = sentryOptions('client', {
      dsn: 'https://k@o1.ingest.sentry.io/1',
      environment: 'staging',
      tracesSampleRate: undefined,
      nodeEnv: 'production',
    })
    expect(opts).toMatchObject({
      enabled: true,
      environment: 'staging',
      tracesSampleRate: 0,
      initialScope: { tags: { runtime: 'client' } },
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
        stackFrameVariables: false,
      },
    })
  })
})

describe('scrubSentryEvent', () => {
  it('removes personal data and secrets that reach an event', () => {
    const event = {
      request: {
        url: 'https://crm.example/join/abc?token=SECRET',
        cookies: { 'sb-access-token': 'SECRET' },
        data: { content_text: 'customer message' },
        query_string: 'token=SECRET',
        headers: {
          Authorization: 'Bearer SECRET',
          Cookie: 'sb=SECRET',
          'User-Agent': 'Mozilla/5.0',
          'X-Request-Id': 'req-1',
          Referer: 'https://crm.example/inbox?c=SECRET',
        },
      },
      user: { id: 'user-uuid', email: 'ada@example.com', ip_address: '203.0.113.7', username: 'ada' },
      extra: { accountId: 'acc-1', access_token: 'SECRET', phone: '15551230000' },
      contexts: {
        runtime: { name: 'node', version: 'v22' },
        webhook: { phone: '15551230000', field: 'messages' },
      },
      breadcrumbs: [
        { category: 'fetch', data: { url: 'https://graph.facebook.com/v21.0/x?access_token=SECRET', method: 'POST' } },
      ],
    } as unknown as ErrorEvent

    const out = scrubSentryEvent(event)
    const json = JSON.stringify(out)

    expect(json).not.toContain('SECRET')
    expect(json).not.toContain('ada@example.com')
    expect(json).not.toContain('203.0.113.7')
    expect(json).not.toContain('15551230000')
    expect(json).not.toContain('customer message')
    expect(out.request?.url).toBe('https://crm.example/join/abc')
    expect(out.request?.headers).toEqual({
      'User-Agent': 'Mozilla/5.0',
      'X-Request-Id': 'req-1',
      Referer: 'https://crm.example/inbox',
    })
    expect(out.user).toEqual({ id: 'user-uuid' })
    expect(out.extra).toEqual({ accountId: 'acc-1', access_token: '[redacted]', phone: '[redacted]' })
    // Standard SDK contexts survive intact; custom ones are redacted.
    expect(out.contexts?.runtime).toEqual({ name: 'node', version: 'v22' })
    expect(out.contexts?.webhook).toEqual({ phone: '[redacted]', field: 'messages' })
    expect(out.breadcrumbs?.[0].data).toEqual({ url: 'https://graph.facebook.com/v21.0/x', method: 'POST' })
  })

  it('handles minimal events', () => {
    expect(scrubSentryEvent({} as ErrorEvent)).toEqual({})
    expect(scrubBreadcrumb({ message: 'click' })).toEqual({ message: 'click' })
    expect(stripQuery(undefined)).toBeUndefined()
  })
})

describe('logger → error reporter', () => {
  afterEach(() => {
    setErrorReporter(null)
    vi.restoreAllMocks()
  })

  it('forwards logged errors with redacted fields, and only errors', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const reporter = vi.fn()
    setErrorReporter(reporter)

    const err = new Error('boom')
    log.error('webhook.change_failed', 'failed', { error: err, accountId: 'acc-1', access_token: 'SECRET' })
    log.error('config.invalid', 'no error object here')
    log.warn('x', 'warnings are not reported', { error: new Error('w') })

    expect(reporter).toHaveBeenCalledTimes(1)
    expect(reporter).toHaveBeenCalledWith(err, 'webhook.change_failed', {
      accountId: 'acc-1',
      access_token: '[redacted]',
    })
  })

  it('never lets a failing reporter break the caller', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setErrorReporter(() => {
      throw new Error('sentry down')
    })
    expect(() => log.error('e', 'm', { error: new Error('x') })).not.toThrow()
  })
})
