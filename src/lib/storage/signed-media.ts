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

/**
 * A fetchable URL for `url`: a signed URL for our private media,
 * otherwise `url` itself.
 */
export async function signStorageMediaUrl(url: string, ttlSeconds: number): Promise<string> {
  const ref = parseStorageMediaUrl(url)
  return ref ? signStorageObject(ref, ttlSeconds) : url
}

/** Test-only: drop the cached client so env changes take effect. */
export function __resetSignedMediaForTests() {
  admin = null
}
