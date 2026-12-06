import { describe, expect, it } from 'vitest'
import {
  normaliseObjectPath,
  parseStorageMediaUrl,
  storageProxyPath,
  toDisplayMediaUrl,
} from './media-url'

const SB = 'https://proj.supabase.co'
const ACCOUNT = 'account-11111111-2222-3333-4444-555555555555'

describe('parseStorageMediaUrl', () => {
  it('recognises public, signed and authenticated object URLs for private buckets', () => {
    for (const kind of ['public', 'sign', 'authenticated']) {
      expect(
        parseStorageMediaUrl(
          `${SB}/storage/v1/object/${kind}/chat-media/${ACCOUNT}/1700-photo.jpg?token=abc`,
          SB
        )
      ).toEqual({ bucket: 'chat-media', path: `${ACCOUNT}/1700-photo.jpg` })
    }
    expect(
      parseStorageMediaUrl(`${SB}/storage/v1/object/public/flow-media/${ACCOUNT}/a.pdf`, SB)
    ).toEqual({ bucket: 'flow-media', path: `${ACCOUNT}/a.pdf` })
  })

  it('recognises the app proxy path and decodes segments', () => {
    expect(parseStorageMediaUrl(`/api/storage/chat-media/${ACCOUNT}/my%20file.pdf`, SB)).toEqual({
      bucket: 'chat-media',
      path: `${ACCOUNT}/my file.pdf`,
    })
  })

  it('ignores other buckets, other hosts and non-storage URLs', () => {
    expect(parseStorageMediaUrl(`${SB}/storage/v1/object/public/avatars/u/a.png`, SB)).toBeNull()
    expect(
      parseStorageMediaUrl(`https://evil.example/storage/v1/object/public/chat-media/${ACCOUNT}/a.jpg`, SB)
    ).toBeNull()
    expect(parseStorageMediaUrl('/api/whatsapp/media/123', SB)).toBeNull()
    expect(parseStorageMediaUrl('https://cdn.example/x.jpg', SB)).toBeNull()
    expect(parseStorageMediaUrl('', SB)).toBeNull()
    expect(parseStorageMediaUrl(null, SB)).toBeNull()
    // Without a configured Supabase URL, absolute URLs cannot be ours.
    expect(
      parseStorageMediaUrl(`${SB}/storage/v1/object/public/chat-media/${ACCOUNT}/a.jpg`, undefined)
    ).toBeNull()
  })

  it('rejects traversal and malformed paths', () => {
    expect(parseStorageMediaUrl(`/api/storage/chat-media/${ACCOUNT}/../account-x/a.jpg`, SB)).toBeNull()
    expect(parseStorageMediaUrl(`/api/storage/chat-media/${ACCOUNT}/%2e%2e/a.jpg`, SB)).toBeNull()
    expect(parseStorageMediaUrl(`/api/storage/chat-media/${ACCOUNT}/a%2Fb.jpg`, SB)).toBeNull()
    expect(parseStorageMediaUrl(`/api/storage/chat-media/${ACCOUNT}//a.jpg`, SB)).toBeNull()
    expect(parseStorageMediaUrl('/api/storage/chat-media/', SB)).toBeNull()
    expect(parseStorageMediaUrl(`/api/storage/chat-media/${ACCOUNT}/%E0%A4%A.jpg`, SB)).toBeNull()
  })
})

describe('normaliseObjectPath', () => {
  it('caps depth', () => {
    expect(normaliseObjectPath(Array.from({ length: 11 }, () => 'a'))).toBeNull()
    expect(normaliseObjectPath(['a', 'b'])).toBe('a/b')
  })
})

describe('toDisplayMediaUrl', () => {
  it('routes our media through the proxy and leaves everything else alone', () => {
    const original = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = SB
    try {
      expect(
        toDisplayMediaUrl(`${SB}/storage/v1/object/public/chat-media/${ACCOUNT}/1-my file.jpg`)
      ).toBe(`/api/storage/chat-media/${ACCOUNT}/1-my%20file.jpg`)
      expect(toDisplayMediaUrl('/api/whatsapp/media/9')).toBe('/api/whatsapp/media/9')
      expect(toDisplayMediaUrl('https://cdn.example/x.jpg')).toBe('https://cdn.example/x.jpg')
      expect(toDisplayMediaUrl(undefined)).toBeUndefined()
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = original
    }
  })

  it('round-trips through the proxy path', () => {
    const ref = { bucket: 'flow-media' as const, path: `${ACCOUNT}/a b#c.png` }
    expect(parseStorageMediaUrl(storageProxyPath(ref), SB)).toEqual(ref)
  })
})
