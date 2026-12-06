// ============================================================
// Server-side signing of private customer media (RelayOS phase 0.5).
//
// Converts a stored media URL (any form accepted by
// parseStorageMediaUrl) into a short-lived signed URL that an
// unauthenticated fetcher — Meta's media downloader, a public-API
// client — can use. Non-storage URLs pass through unchanged, so callers
// can apply this to every outbound link unconditionally.
//
// Server-only: uses the service-role key.
// ============================================================

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { parseStorageMediaUrl, type StorageObjectRef } from './media-url'

/** Meta downloads media when the message is sent; an hour covers retries. */
export const META_SEND_URL_TTL_SECONDS = 60 * 60
/** Template review samples may be fetched by Meta reviewers days later. */
export const TEMPLATE_SAMPLE_URL_TTL_SECONDS = 7 * 24 * 60 * 60
/** Public API responses: long enough to download, short enough to expire. */
export const API_RESPONSE_URL_TTL_SECONDS = 60 * 60
/** Browser redirects from /api/storage: just long enough to load. */
export const BROWSER_REDIRECT_TTL_SECONDS = 5 * 60

let admin: SupabaseClient | null = null
function storageAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new Error('Supabase service role is not configured; cannot sign media URLs')
  }
  admin ??= createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return admin
}

/** Sign an already-parsed (and, for browsers, already-authorised) object. */
export async function signStorageObject(
  ref: StorageObjectRef,
  ttlSeconds: number
): Promise<string> {
  const { data, error } = await storageAdmin()
    .storage.from(ref.bucket)
    .createSignedUrl(ref.path, ttlSeconds)
  if (error || !data?.signedUrl) {
    throw new Error(`Could not sign ${ref.bucket} object: ${error?.message ?? 'no URL returned'}`)
  }
  return data.signedUrl
}

/** Thrown when a URL names private media outside the acting account. */
export class MediaOwnershipError extends Error {
  constructor() {
    super('Media file does not belong to this account')
    this.name = 'MediaOwnershipError'
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Does `ref` sit in `accountId`'s storage? Objects live under
 * `account-<accountId>/`; flow media uploaded before migration 020 lives
 * under `<userId>/`, which counts only if that user belongs to the
 * account. This is the tenant gate for every signature we issue — the
 * service role can sign anything, so nothing may be signed without it.
 */
export async function isObjectOwnedByAccount(
  ref: StorageObjectRef,
  accountId: string
): Promise<boolean> {
  if (!accountId) return false
  const folder = ref.path.split('/')[0]
  if (folder === `account-${accountId}`) return true
  if (ref.bucket !== 'flow-media' || !UUID.test(folder)) return false
  const { data } = await storageAdmin()
    .from('profiles')
    .select('account_id')
    .eq('user_id', folder)
    .maybeSingle()
  return data?.account_id === accountId
}

/**
 * A fetchable URL for `url` on behalf of `accountId`: a signed URL when
 * it names our private media AND that media belongs to the account,
 * `url` itself when it is not our private media. Throws
 * MediaOwnershipError for another account's media — callers must refuse
 * the operation, never fall back to the raw URL.
 */
export async function signStorageMediaUrl(
  url: string,
  ttlSeconds: number,
  accountId: string
): Promise<string> {
  const ref = parseStorageMediaUrl(url)
  if (!ref) return url
  if (!(await isObjectOwnedByAccount(ref, accountId))) throw new MediaOwnershipError()
  return signStorageObject(ref, ttlSeconds)
}

/** Test-only: drop the cached client so env changes take effect. */
export function __resetSignedMediaForTests() {
  admin = null
}
