import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  createSignedUrl: vi.fn(),
  createClient: vi.fn(),
  /** profiles.account_id returned for a legacy flow-media user folder. */
  profileAccount: null as string | null,
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => {
    h.createClient(...args)
    return {
      storage: {
        from: (bucket: string) => ({
          createSignedUrl: (path: string, ttl: number) => h.createSignedUrl(bucket, path, ttl),
        }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: h.profileAccount ? { account_id: h.profileAccount } : null,
              error: null,
            }),
          }),
        }),
      }),
    }
  },
}))

import {
  __resetSignedMediaForTests,
  isObjectOwnedByAccount,
  MediaOwnershipError,
  signStorageMediaUrl,
  signStorageObject,
} from './signed-media'

const SB = 'https://proj.supabase.co'
const ACC = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-8888-7777-6666-555555555555'
const USER = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const saved = { ...process.env }

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SB
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role'
  __resetSignedMediaForTests()
  h.profileAccount = null
  h.createSignedUrl.mockImplementation(async (bucket: string, path: string, ttl: number) => ({
    data: { signedUrl: `${SB}/storage/v1/object/sign/${bucket}/${path}?token=t&ttl=${ttl}` },
    error: null,
  }))
})
afterEach(() => {
  process.env = { ...saved }
})

describe('signStorageMediaUrl', () => {
  it("signs the account's own stored chat-media URL with the requested TTL", async () => {
    const out = await signStorageMediaUrl(
      `${SB}/storage/v1/object/public/chat-media/account-${ACC}/1-a.jpg`,
      3600,
      ACC
    )
    expect(h.createSignedUrl).toHaveBeenCalledWith('chat-media', `account-${ACC}/1-a.jpg`, 3600)
    expect(out).toContain('/object/sign/chat-media/')
  })

  it("refuses another account's object and never signs it (no cross-tenant signing oracle)", async () => {
    for (const url of [
      `${SB}/storage/v1/object/public/chat-media/account-${OTHER}/secret.pdf`,
      `/api/storage/flow-media/account-${OTHER}/secret.pdf`,
    ]) {
      await expect(signStorageMediaUrl(url, 3600, ACC)).rejects.toBeInstanceOf(MediaOwnershipError)
    }
    expect(h.createSignedUrl).not.toHaveBeenCalled()
  })

  it('refuses when no account is given', async () => {
    await expect(
      signStorageMediaUrl(`/api/storage/chat-media/account-${ACC}/a.jpg`, 60, '')
    ).rejects.toBeInstanceOf(MediaOwnershipError)
  })

  it('passes non-storage URLs through without touching storage', async () => {
    expect(await signStorageMediaUrl('https://cdn.example/x.jpg', 60, ACC)).toBe(
      'https://cdn.example/x.jpg'
    )
    expect(
      await signStorageMediaUrl(`${SB}/storage/v1/object/public/avatars/u/a.png`, 60, ACC)
    ).toContain('/avatars/')
    expect(h.createSignedUrl).not.toHaveBeenCalled()
    expect(h.createClient).not.toHaveBeenCalled()
  })

  it('throws when storage refuses to sign', async () => {
    h.createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'Object not found' } })
    await expect(
      signStorageObject({ bucket: 'chat-media', path: `account-${ACC}/missing.jpg` }, 60)
    ).rejects.toThrow(/Object not found/)
  })

  it('throws (rather than leaking a public URL) when the service role is not configured', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    await expect(
      signStorageMediaUrl(`${SB}/storage/v1/object/public/chat-media/account-${ACC}/a.jpg`, 60, ACC)
    ).rejects.toThrow(/service role/)
  })
})

describe('isObjectOwnedByAccount', () => {
  it('accepts legacy flow-media user folders only for members of the account', async () => {
    const ref = { bucket: 'flow-media' as const, path: `${USER}/old.png` }
    h.profileAccount = ACC
    expect(await isObjectOwnedByAccount(ref, ACC)).toBe(true)
    h.profileAccount = OTHER
    expect(await isObjectOwnedByAccount(ref, ACC)).toBe(false)
    h.profileAccount = null
    expect(await isObjectOwnedByAccount(ref, ACC)).toBe(false)
  })

  it('never applies the legacy rule to chat-media or non-UUID folders', async () => {
    h.profileAccount = ACC
    expect(await isObjectOwnedByAccount({ bucket: 'chat-media', path: `${USER}/a.png` }, ACC)).toBe(false)
    expect(await isObjectOwnedByAccount({ bucket: 'flow-media', path: 'shared/a.png' }, ACC)).toBe(false)
  })
})
