// ============================================================
// Server environment validation.
//
// Pure — takes the env object, returns findings. Never includes a
// variable's VALUE in a message (only its name), so the output is safe
// to log. Called once at server start from `src/instrumentation.ts`:
// errors abort startup in production and are logged as warnings in
// development, so a misconfigured deploy fails fast instead of failing
// on the first webhook or encrypted-token read.
//
// Inventory of variables: docs/relayos/DEPLOYMENT_AND_OPERATIONS.md §2.
// ============================================================

export interface EnvReport {
  /** Missing or malformed variables the app cannot run correctly without. */
  errors: string[]
  /** Optional variables set to values that will not work as intended. */
  warnings: string[]
}

type Env = Record<string, string | undefined>

const HEX_64 = /^[0-9a-fA-F]{64}$/
const LOCALES = ['en', 'es', 'ko', 'pt']
const SENTRY_ENVIRONMENTS = ['development', 'staging', 'production']
/** Minimum length for shared secrets we compare against request headers. */
const MIN_SHARED_SECRET_LENGTH = 16

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function present(env: Env, name: string): string | null {
  const value = env[name]?.trim()
  return value ? value : null
}

export function checkServerEnv(env: Env): EnvReport {
  const errors: string[] = []
  const warnings: string[] = []

  const required = (name: string, why: string): string | null => {
    const value = present(env, name)
    if (!value) errors.push(`${name} is not set — ${why}.`)
    return value
  }

  // --- Supabase -------------------------------------------------------
  const supabaseUrl = required('NEXT_PUBLIC_SUPABASE_URL', 'the app cannot reach Supabase')
  if (supabaseUrl && !isHttpUrl(supabaseUrl)) {
    errors.push('NEXT_PUBLIC_SUPABASE_URL is not a valid http(s) URL.')
  }
  required('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'browser and session clients cannot authenticate')
  required(
    'SUPABASE_SERVICE_ROLE_KEY',
    'the WhatsApp webhook, automation engines and public API cannot run'
  )

  // --- Secrets --------------------------------------------------------
  const encryptionKey = required(
    'ENCRYPTION_KEY',
    'stored WhatsApp tokens, AI keys and webhook secrets cannot be decrypted'
  )
  if (encryptionKey && !HEX_64.test(encryptionKey)) {
    errors.push(
      'ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes for AES-256-GCM).'
    )
  }
  const metaSecret = required(
    'META_APP_SECRET',
    'every inbound WhatsApp webhook will be rejected (fail-closed)'
  )
  if (metaSecret && metaSecret.split(',').every((s) => !s.trim())) {
    errors.push('META_APP_SECRET contains no non-empty secret.')
  }

  // --- Optional, validated when present --------------------------------
  const siteUrl = present(env, 'NEXT_PUBLIC_SITE_URL')
  if (siteUrl) {
    if (!isHttpUrl(siteUrl)) {
      warnings.push('NEXT_PUBLIC_SITE_URL is not a valid http(s) URL; invite links may be wrong.')
    } else if (siteUrl.endsWith('/')) {
      warnings.push('NEXT_PUBLIC_SITE_URL should not end with a trailing slash.')
    }
  }

  const locale = present(env, 'NEXT_PUBLIC_APP_LOCALE')
  if (locale && !LOCALES.includes(locale)) {
    warnings.push(
      `NEXT_PUBLIC_APP_LOCALE is not one of ${LOCALES.join(', ')}; the UI falls back to en.`
    )
  }

  const cronSecret = present(env, 'AUTOMATION_CRON_SECRET')
  if (!cronSecret) {
    warnings.push(
      'AUTOMATION_CRON_SECRET is not set — automation waits and flow timeouts will not be processed.'
    )
  } else if (cronSecret.length < MIN_SHARED_SECRET_LENGTH) {
    warnings.push(
      `AUTOMATION_CRON_SECRET is shorter than ${MIN_SHARED_SECRET_LENGTH} characters; use a long random value.`
    )
  }

  for (const name of ['AI_REQUEST_TIMEOUT_MS', 'AI_CONTEXT_MESSAGE_LIMIT']) {
    const value = present(env, name)
    if (value && !(Number.isInteger(Number(value)) && Number(value) > 0)) {
      warnings.push(`${name} must be a positive integer; the default is used instead.`)
    }
  }

  if (
    env.NODE_ENV === 'production' &&
    present(env, 'WHATSAPP_TEMPLATES_DRY_RUN') === 'true'
  ) {
    warnings.push(
      'WHATSAPP_TEMPLATES_DRY_RUN=true in production — template submissions will not reach Meta.'
    )
  }

  // --- Error monitoring (Sentry) ---------------------------------------
  const serverDsn = present(env, 'SENTRY_DSN')
  const browserDsn = present(env, 'NEXT_PUBLIC_SENTRY_DSN')
  if (env.NODE_ENV === 'production' && !serverDsn) {
    warnings.push('SENTRY_DSN is not set — server errors will not reach error monitoring.')
  }
  if (!!serverDsn !== !!browserDsn) {
    warnings.push(
      'Only one of SENTRY_DSN / NEXT_PUBLIC_SENTRY_DSN is set — server and browser error reporting differ.'
    )
  }
  for (const name of ['SENTRY_ENVIRONMENT', 'NEXT_PUBLIC_SENTRY_ENVIRONMENT']) {
    const value = present(env, name)
    if (value && !SENTRY_ENVIRONMENTS.includes(value.toLowerCase())) {
      warnings.push(
        `${name} must be one of ${SENTRY_ENVIRONMENTS.join(', ')}; it is derived from NODE_ENV instead.`
      )
    }
  }

  return { errors, warnings }
}
