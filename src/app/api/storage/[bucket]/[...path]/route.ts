import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { log } from '@/lib/observability/logger'
import { isPrivateMediaBucket, normaliseObjectPath } from '@/lib/storage/media-url'
import { BROWSER_REDIRECT_TTL_SECONDS, signStorageObject } from '@/lib/storage/signed-media'

// GET /api/storage/<bucket>/<object path>
//
// Authenticated access to private customer media (RelayOS phase 0.5).
// Any signed-in member of an account may view that account's media
// (viewers included — they can read the conversations it belongs to).
// The object must sit under the caller's `account-<id>/` folder, or —
// for flow media uploaded before migration 020 — under the folder of a
// user who belongs to the caller's account. On success the browser is
// redirected to a short-lived signed URL; nothing is proxied in memory.
//
// 404 (not 403) for objects outside the caller's account, so the route
// does not confirm whether another tenant's object exists.

const STORAGE_VIEW_LIMIT = { limit: 600, windowMs: 60_000 }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

async function legacyFolderBelongsToAccount(folder: string, accountId: string): Promise<boolean> {
  if (!UUID.test(folder)) return false
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return false
  const { data } = await createClient(url, key, { auth: { persistSession: false } })
    .from('profiles')
    .select('account_id')
    .eq('user_id', folder)
    .maybeSingle()
  return data?.account_id === accountId
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ bucket: string; path: string[] }> }
) {
  try {
    const { bucket, path: segments } = await params
    if (!isPrivateMediaBucket(bucket)) return notFound()
    const path = normaliseObjectPath(segments ?? [])
    if (!path) return notFound()

    const { accountId, userId } = await getCurrentAccount()

    const limit = await checkRateLimit(`storage-view:${userId}`, STORAGE_VIEW_LIMIT)
    if (!limit.success) return rateLimitResponse(limit)

    const folder = path.split('/')[0]
    const allowed =
      folder === `account-${accountId}` ||
      (bucket === 'flow-media' && (await legacyFolderBelongsToAccount(folder, accountId)))
    if (!allowed) {
      log.warn('storage.access_denied', 'Media request outside the caller account', {
        bucket,
        accountId,
      })
      return notFound()
    }

    const signedUrl = await signStorageObject({ bucket, path }, BROWSER_REDIRECT_TTL_SECONDS)
    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    return toErrorResponse(error)
  }
}
