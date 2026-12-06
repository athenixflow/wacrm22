import { describe, expect, it } from 'vitest'
import { blockedOrigin, documentPath, parseCspReports } from './csp-report'

describe('parseCspReports', () => {
  it('normalises a legacy report-uri payload', () => {
    expect(
      parseCspReports({
        'csp-report': {
          'document-uri': 'https://crm.example/inbox?conversation=123&token=abc',
          'violated-directive': 'script-src-elem',
          'effective-directive': 'script-src-elem',
          'blocked-uri': 'https://evil.example/steal.js?session=xyz',
          disposition: 'report',
        },
      })
    ).toEqual([
      {
        directive: 'script-src-elem',
        blocked: 'https://evil.example',
        documentPath: '/inbox',
        disposition: 'report',
      },
    ])
  })

  it('normalises a Reporting API batch and ignores non-CSP reports', () => {
    const out = parseCspReports([
      {
        type: 'csp-violation',
        body: {
          documentURL: 'https://crm.example/contacts',
          effectiveDirective: 'img-src',
          blockedURL: 'data',
          disposition: 'report',
        },
      },
      { type: 'deprecation', body: { id: 'x' } },
    ])
    expect(out).toEqual([
      { directive: 'img-src', blocked: 'data', documentPath: '/contacts', disposition: 'report' },
    ])
  })

  it('caps the number of reports taken from one batch', () => {
    const report = { type: 'csp-violation', body: { effectiveDirective: 'x' } }
    expect(parseCspReports(Array.from({ length: 100 }, () => report))).toHaveLength(20)
  })

  it('returns nothing for unknown shapes', () => {
    for (const payload of [null, 42, 'x', {}, { foo: 1 }, [{ type: 'csp-violation' }]]) {
      expect(parseCspReports(payload)).toEqual([])
    }
  })
})

describe('privacy helpers', () => {
  it('keeps only the origin of a blocked URL, and keywords as-is', () => {
    expect(blockedOrigin('https://cdn.example/a/b.js?k=1#h')).toBe('https://cdn.example')
    expect(blockedOrigin('inline')).toBe('inline')
    expect(blockedOrigin('eval')).toBe('eval')
    expect(blockedOrigin('')).toBe('unknown')
  })

  it('keeps only the path of the document URL', () => {
    expect(documentPath('https://crm.example/w/acme/inbox?c=1&token=t')).toBe('/w/acme/inbox')
    expect(documentPath('not a url')).toBe('unknown')
  })
})
