import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// RelayOS phase 0.5: links Meta fetches must be signed when they point
// at our private buckets, and untouched otherwise.
const h = vi.hoisted(() => ({ sign: vi.fn() }))
vi.mock('@/lib/storage/signed-media', () => ({
  META_SEND_URL_TTL_SECONDS: 3600,
  signStorageMediaUrl: h.sign,
}))

import { sendMediaMessage, sendTemplateMessage } from './meta-api'
import type { MessageTemplate } from '@/types'

const STORED = 'https://proj.supabase.co/storage/v1/object/public/chat-media/account-1/1-a.jpg'
const SIGNED = 'https://proj.supabase.co/storage/v1/object/sign/chat-media/account-1/1-a.jpg?token=t'

let bodies: Record<string, unknown>[] = []

beforeEach(() => {
  bodies = []
  h.sign.mockImplementation(async (url: string) => (url === STORED ? SIGNED : url))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return { ok: true, json: async () => ({ messages: [{ id: 'wamid.X' }] }) } as Response
    })
  )
})
afterEach(() => vi.unstubAllGlobals())

const BASE = { phoneNumberId: 'pn', accessToken: 'tok', to: '15551230000', accountId: 'acc-1' }

describe('private media links sent to Meta', () => {
  it('sendMediaMessage hands Meta a signed link for stored chat-media', async () => {
    await sendMediaMessage({ ...BASE, kind: 'image', link: STORED })
    expect(h.sign).toHaveBeenCalledWith(STORED, 3600, 'acc-1')
    expect((bodies[0].image as { link: string }).link).toBe(SIGNED)
  })

  it('sendMediaMessage leaves third-party links unchanged', async () => {
    await sendMediaMessage({ ...BASE, kind: 'document', link: 'https://cdn.example/a.pdf' })
    expect((bodies[0].document as { link: string }).link).toBe('https://cdn.example/a.pdf')
  })

  it("signs a template's stored header image", async () => {
    const template = {
      name: 'promo',
      language: 'en_US',
      header_type: 'image',
      header_media_url: STORED,
      body_text: 'Hi',
      buttons: null,
    } as unknown as MessageTemplate
    await sendTemplateMessage({ ...BASE, templateName: 'promo', template })
    const header = (
      (bodies[0].template as { components: { type: string; parameters: { image: { link: string } }[] }[] })
        .components.find((c) => c.type === 'header')
    )!
    expect(header.parameters[0].image.link).toBe(SIGNED)
  })

  it('refuses to send (no Meta call) when the media belongs to another account', async () => {
    h.sign.mockRejectedValueOnce(new Error('Media file does not belong to this account'))
    await expect(
      sendMediaMessage({ ...BASE, kind: 'image', link: STORED.replace('account-1', 'account-2') })
    ).rejects.toThrow(/does not belong/)
    expect(bodies).toHaveLength(0)
  })

  it('signs a per-send header override, and skips signing when a media id is used', async () => {
    const template = {
      name: 'promo',
      language: 'en_US',
      header_type: 'image',
      header_media_url: 'https://cdn.example/default.jpg',
      body_text: 'Hi',
      buttons: null,
    } as unknown as MessageTemplate

    await sendTemplateMessage({
      ...BASE,
      templateName: 'promo',
      template,
      messageParams: { headerMediaUrl: STORED },
    })
    expect(h.sign).toHaveBeenLastCalledWith(STORED, 3600, 'acc-1')

    h.sign.mockClear()
    await sendTemplateMessage({
      ...BASE,
      templateName: 'promo',
      template,
      messageParams: { headerMediaId: 'meta-media-1' },
    })
    expect(h.sign).not.toHaveBeenCalled()
  })
})
