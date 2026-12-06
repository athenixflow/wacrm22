import { describe, expect, it } from 'vitest'
import { templatePath, templateUrl } from './url-template'
import { scrubText } from './redact'

describe('templateUrl', () => {
  it('drops query and fragment and templates variable segments', () => {
    expect(templateUrl('https://crm.example/join/abc?x=1#y')).toBe('https://crm.example/join/:token')
    expect(templateUrl('/automations/550e8400-e29b-41d4-a716-446655440000/logs')).toBe('/automations/:id/logs')
    expect(templateUrl('/flows/42/runs')).toBe('/flows/:n/runs')
    expect(templateUrl('/api/storage/chat-media/account-550e8400-e29b-41d4-a716-446655440000/1700000000000-photo.jpg')).toBe(
      '/api/storage/chat-media/:token/:token'
    )
    expect(templateUrl('/settings/whatsapp')).toBe('/settings/whatsapp')
    expect(templateUrl('/join/[token]')).toBe('/join/:token')
    expect(templateUrl('not a url')).toBe('unknown')
    expect(templateUrl(undefined)).toBeUndefined()
  })

  it('always returns a rooted path', () => {
    expect(templatePath('')).toBe('/')
    expect(templatePath('/')).toBe('/')
  })
})

describe('scrubText', () => {
  it('masks emails, phone-length numbers, key/value secrets and opaque tokens', () => {
    const out = scrubText(
      'user ada@example.com phone +2348012345678 Bearer abc.def password=hunter2 fake_opaque_51HxYzABCdefGHIjkl0123'
    )
    expect(out).toBe('user [email] phone [number] Bearer [redacted] password=[redacted] [token]')
  })

  it('keeps diagnostics: UUIDs, short codes and ordinary words', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000'
    expect(scrubText(`row ${id} failed with (#131047) after 3 retries`)).toBe(
      `row ${id} failed with (#131047) after 3 retries`
    )
    expect(scrubText('the monkey: banana')).toBe('the monkey: banana')
    expect(scrubText('Supabase_service_role_unavailable_temporarily')).toBe(
      'Supabase_service_role_unavailable_temporarily'
    )
  })
})
