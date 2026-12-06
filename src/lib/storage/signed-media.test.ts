import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  createSignedUrl: vi.fn(),
  createClient: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => {
    h.createClient(...args)
    return { storage: { from: (bucket: string) => ({ createSignedUrl: (path: string, ttl: number) => h.createSignedUrl(bucket, path, ttl) }) } }
  },
}))

import { __resetSignedMediaForTests, signStorageMediaUrl, signStorageObject } from './signed-media'

const SB = 'https://proj.supabase.co'
const ACCOUNT = 'account-11111111-2222-3333-4444-555555555555'
const saved = { ...process.env }

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SB
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role'
  __resetSignedMediaForTests()
  h.createSignedUrl.mockImplementation(async (bucket: string, path: string, ttl: number) => ({
    data: { signedUrl: `${SB}/storage/v1/object/sign/${bucket}/${path}?token=t&ttl=${ttl}` },
    error: null,
  }))
})
afterEach(() => {
  process.env = { ...saved }
})

describe('signStorageMediaUrl', () => {
  it('signs a stored public chat-media URL with the requested TTL', async () => {
    const out = await signStorageMediaUrl(
      `${SB}/storage/v1/object/public/chat-media/${ACCOUNT}/1-a.jpg`,
      3600
    )
    expect(h.createSignedUrl).toHaveBeenCalledWith('chat-media', `${ACCOUNT}/1-a.jpg`, 3600)
    expect(out).toContain('/object/sign/chat-media/')
  })

  it('signs the app proxy form too', async () => {
    await signStorageMediaUrl(`/api/storage/flow-media/${ACCOUNT}/f.pdf`, 60)
    expect(h.createSignedUrl).toHaveBeenCalledWith('flow-media', `${ACCOUNT}/f.pdf`, 60)
  })

  it('passes other URLs through without touching storage', async () => {
    expect(await signStorageMediaUrl('https://cdn.example/x.jpg', 60)).toBe('https://cdn.example/x.jpg')
    expect(await signStorageMediaUrl(`${SB}/storage/v1/object/public/avatars/u/a.png`, 60)).toContain('/avatars/')
    expect(h.createSignedUrl).not.toHaveBeenCalled()
    expect(h.createClient).not.toHaveBeenCalled()
  })

  it('throws when storage refuses to sign', async () => {
    h.createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'Object not found' } })
    await expect(
      signStorageObject({ bucket: 'chat-media', path: `${ACCOUNT}/missing.jpg` }, 60)
    ).rejects.toThrow(/Object not found/)
  })

  it('throws (rather than leaking a public URL) when the service role is not configured', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    await expect(
      signStorageMediaUrl(`${SB}/storage/v1/object/public/chat-media/${ACCOUNT}/a.jpg`, 60)
    ).rejects.toThrow(/service role/)
  })
})
