import { describe, expect, it } from 'vitest'
import { checkServerEnv } from './env'

const VALID = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  ENCRYPTION_KEY: 'a'.repeat(64),
  META_APP_SECRET: 'meta-secret',
  AUTOMATION_CRON_SECRET: 'a-long-random-cron-secret',
}

describe('checkServerEnv', () => {
  it('accepts a complete, well-formed configuration', () => {
    expect(checkServerEnv(VALID)).toEqual({ errors: [], warnings: [] })
  })

  it('reports every missing required variable by name', () => {
    const { errors } = checkServerEnv({})
    for (const name of [
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'ENCRYPTION_KEY',
      'META_APP_SECRET',
    ]) {
      expect(errors.some((e) => e.startsWith(`${name} is not set`))).toBe(true)
    }
  })

  it('treats whitespace-only values as missing', () => {
    const { errors } = checkServerEnv({ ...VALID, SUPABASE_SERVICE_ROLE_KEY: '   ' })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^SUPABASE_SERVICE_ROLE_KEY is not set/)
  })

  it('rejects an ENCRYPTION_KEY that is not 64 hex characters', () => {
    for (const bad of ['abc', 'z'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
      const { errors } = checkServerEnv({ ...VALID, ENCRYPTION_KEY: bad })
      expect(errors).toEqual([
        'ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes for AES-256-GCM).',
      ])
    }
  })

  it('rejects a Supabase URL that is not http(s)', () => {
    const { errors } = checkServerEnv({ ...VALID, NEXT_PUBLIC_SUPABASE_URL: 'not a url' })
    expect(errors).toContain('NEXT_PUBLIC_SUPABASE_URL is not a valid http(s) URL.')
  })

  it('rejects a META_APP_SECRET made only of separators', () => {
    const { errors } = checkServerEnv({ ...VALID, META_APP_SECRET: ' , ,' })
    expect(errors).toContain('META_APP_SECRET contains no non-empty secret.')
  })

  it('never echoes a secret value in any message', () => {
    const secret = 'SUPER-SECRET-VALUE-1234567890'
    const report = checkServerEnv({
      ...VALID,
      ENCRYPTION_KEY: secret,
      AUTOMATION_CRON_SECRET: 'tiny9q',
      NEXT_PUBLIC_SITE_URL: secret,
    })
    const all = [...report.errors, ...report.warnings].join('\n')
    expect(all).not.toContain(secret)
    expect(all).not.toContain('tiny9q')
  })

  it('warns (not errors) about optional misconfiguration', () => {
    const { errors, warnings } = checkServerEnv({
      ...VALID,
      AUTOMATION_CRON_SECRET: undefined,
      NEXT_PUBLIC_SITE_URL: 'https://crm.example.com/',
      NEXT_PUBLIC_APP_LOCALE: 'fr',
      AI_REQUEST_TIMEOUT_MS: '-5',
    })
    expect(errors).toEqual([])
    expect(warnings).toHaveLength(4)
  })

  it('flags template dry-run mode only in production', () => {
    const dryRun = {
      ...VALID,
      WHATSAPP_TEMPLATES_DRY_RUN: 'true',
      SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1',
      NEXT_PUBLIC_SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1',
    }
    expect(checkServerEnv({ ...dryRun, NODE_ENV: 'development' }).warnings).toEqual([])
    expect(checkServerEnv({ ...dryRun, NODE_ENV: 'production' }).warnings).toHaveLength(1)
  })

  it('warns when production has no Sentry DSN, DSNs are mismatched, or the environment is unknown', () => {
    const prod = { ...VALID, NODE_ENV: 'production' }
    expect(checkServerEnv(prod).warnings).toEqual([
      'SENTRY_DSN is not set — server errors will not reach error monitoring.',
    ])
    expect(
      checkServerEnv({ ...VALID, SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1' }).warnings
    ).toHaveLength(1)
    expect(
      checkServerEnv({
        ...VALID,
        SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1',
        NEXT_PUBLIC_SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1',
        SENTRY_ENVIRONMENT: 'qa',
      }).warnings
    ).toEqual([
      'SENTRY_ENVIRONMENT must be one of development, staging, production; it is derived from NODE_ENV instead.',
    ])
  })
})
