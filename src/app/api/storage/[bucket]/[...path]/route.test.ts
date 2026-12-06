import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ACCOUNT_ID = '11111111-2222-3333-4444-555555555555'
const OTHER_ACCOUNT_ID = '99999999-8888-7777-6666-555555555555'
const MEMBER_USER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

const h = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  signStorageObject: vi.fn(),
  profileAccount: null as string | null,
}))

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>('@/lib/auth/account')
  return { ...actual, getCurrentAccount: h.getCurrentAccount }
})
// Real ownership gate (isObjectOwnedByAccount, backed by the mocked
// supabase client below); only the actual signing is stubbed.
vi.mock('@/lib/storage/signed-media', async () => {
  const actual = await vi.importActual<typeof import('@/lib/storage/signed-media')>(
    '@/lib/storage/signed-media'
  )
  return { ...actual, signStorageObject: h.signStorageObject }
})
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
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
  }),
}))

import { UnauthorizedError } from '@/lib/auth/account'
import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { GET } from './route'

function call(bucket: string, path: string[]) {
  return GET(new Request(`https://crm.example/api/storage/${bucket}/${path.join('/')}`), {
    params: Promise.resolve({ bucket, path }),
  })
}

beforeEach(() => {
  __resetRateLimitForTests()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role'
  h.profileAccount = null
  h.getCurrentAccount.mockResolvedValue({ accountId: ACCOUNT_ID, userId: 'user-1' })
  h.signStorageObject.mockImplementation(async ({ bucket, path }) =>
    `https://proj.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=t`
  )
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('GET /api/storage/[bucket]/[...path]', () => {
  it('redirects a member to a short-lived signed URL for their own account media', async () => {
    const res = await call('chat-media', [`account-${ACCOUNT_ID}`, '1-photo.jpg'])
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toContain(`/object/sign/chat-media/account-${ACCOUNT_ID}/1-photo.jpg`)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(h.signStorageObject).toHaveBeenCalledWith(
      { bucket: 'chat-media', path: `account-${ACCOUNT_ID}/1-photo.jpg` },
      300
    )
  })

  it("returns 404 (not 403) for another account's media and never signs it", async () => {
    const res = await call('chat-media', [`account-${OTHER_ACCOUNT_ID}`, 'secret.pdf'])
    expect(res.status).toBe(404)
    expect(h.signStorageObject).not.toHaveBeenCalled()
  })

  it('rejects unknown buckets and traversal', async () => {
    expect((await call('avatars', [`account-${ACCOUNT_ID}`, 'a.png'])).status).toBe(404)
    expect(
      (await call('chat-media', [`account-${ACCOUNT_ID}`, '..', `account-${OTHER_ACCOUNT_ID}`, 'a.jpg'])).status
    ).toBe(404)
    expect(h.signStorageObject).not.toHaveBeenCalled()
  })

  it('requires a signed-in user', async () => {
    h.getCurrentAccount.mockRejectedValueOnce(new UnauthorizedError())
    const res = await call('chat-media', [`account-${ACCOUNT_ID}`, 'a.jpg'])
    expect(res.status).toBe(401)
    expect(h.signStorageObject).not.toHaveBeenCalled()
  })

  it('allows legacy flow-media folders only for users in the same account', async () => {
    h.profileAccount = ACCOUNT_ID
    expect((await call('flow-media', [MEMBER_USER_ID, 'old.png'])).status).toBe(302)

    h.profileAccount = OTHER_ACCOUNT_ID
    expect((await call('flow-media', [MEMBER_USER_ID, 'old.png'])).status).toBe(404)

    // The legacy rule never applies to chat-media.
    h.profileAccount = ACCOUNT_ID
    expect((await call('chat-media', [MEMBER_USER_ID, 'old.png'])).status).toBe(404)
  })
})
