// ============================================================
// Customer media URLs (RelayOS phase 0.5) — isomorphic, no I/O.
//
// Customer media lives in the `chat-media` and `flow-media` buckets.
// Those buckets used to be PUBLIC, so the URL stored on a message /
// template / flow node was a permanent, unauthenticated link. Migration
// 062 makes them private. Stored URLs are NOT rewritten; instead every
// consumer converts at the edge:
//
//   - browser display → `toDisplayMediaUrl()` → `/api/storage/<bucket>/<path>`,
//     an authenticated route that checks account membership and
//     redirects to a short-lived signed URL;
//   - server → Meta / API consumers → `signStorageMediaUrl()`
//     (src/lib/storage/signed-media.ts) → a short-lived signed URL.
//
// Both accept every form we have ever stored: Supabase `public`,
// `sign` and `authenticated` object URLs, and the app proxy path. So
// the code works identically before and after migration 062, and
// existing rows need no backfill.
// ============================================================

export const PRIVATE_MEDIA_BUCKETS = ['chat-media', 'flow-media'] as const
export type PrivateMediaBucket = (typeof PRIVATE_MEDIA_BUCKETS)[number]

export const STORAGE_PROXY_PREFIX = '/api/storage/'

export interface StorageObjectRef {
  bucket: PrivateMediaBucket
  /** Object path inside the bucket, e.g. "account-<uuid>/123-photo.jpg". */
  path: string
}

const OBJECT_ROUTE = /^\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/

export function isPrivateMediaBucket(value: string): value is PrivateMediaBucket {
  return (PRIVATE_MEDIA_BUCKETS as readonly string[]).includes(value)
}

/**
 * Validate and normalise an object path. Rejects traversal and empty
 * segments so a crafted URL can never address another folder.
 */
export function normaliseObjectPath(segments: string[]): string | null {
  if (segments.length === 0 || segments.length > 10) return null
  const decoded: string[] = []
  for (const raw of segments) {
    let seg: string
    try {
      seg = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) {
      return null
    }
    decoded.push(seg)
  }
  return decoded.join('/')
}

/**
 * Recognise a URL that points at one of OUR private media objects.
 * Returns null for anything else (Meta proxy paths, third-party URLs,
 * other buckets such as avatars), which callers then pass through.
 */
export function parseStorageMediaUrl(
  url: string | null | undefined,
  supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL
): StorageObjectRef | null {
  if (!url) return null

  let pathname: string
  if (url.startsWith(STORAGE_PROXY_PREFIX)) {
    pathname = url.split(/[?#]/)[0]
    const [bucket, ...rest] = pathname.slice(STORAGE_PROXY_PREFIX.length).split('/')
    if (!bucket || !isPrivateMediaBucket(bucket)) return null
    const path = normaliseObjectPath(rest)
    return path ? { bucket, path } : null
  }

  if (!supabaseUrl) return null
  let parsed: URL
  let base: URL
  try {
    parsed = new URL(url)
    base = new URL(supabaseUrl)
  } catch {
    return null
  }
  if (parsed.origin !== base.origin) return null

  const match = OBJECT_ROUTE.exec(parsed.pathname)
  if (!match) return null
  const [, bucket, rest] = match
  if (!isPrivateMediaBucket(bucket)) return null
  const path = normaliseObjectPath(rest.split('/'))
  return path ? { bucket, path } : null
}

export function storageProxyPath(ref: StorageObjectRef): string {
  return `${STORAGE_PROXY_PREFIX}${ref.bucket}/${ref.path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`
}

/**
 * The URL a browser should load for a stored media URL: our private
 * media goes through the authenticated proxy; everything else is
 * returned unchanged.
 */
export function toDisplayMediaUrl<T extends string | null | undefined>(url: T): T | string {
  const ref = parseStorageMediaUrl(url)
  return ref ? storageProxyPath(ref) : url
}
