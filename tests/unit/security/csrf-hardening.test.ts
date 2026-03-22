import { describe, expect, it } from 'vitest'
import { isOriginExemptPath, validateRequestOrigin } from '../../../src/security/csrf'

const post = (url: string, headers: Record<string, string> = {}): Request =>
    new Request(url, { method: 'POST', headers })

describe('origin validation hardening', () => {
    it('allows an explicitly listed origin even when Fetch Metadata reports cross-site', () => {
        const request = post('https://app.test/api', {
            origin: 'https://trusted.test',
            'sec-fetch-site': 'cross-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(request)).toBe(false)
        expect(validateRequestOrigin(request, { allowedOrigins: ['https://trusted.test'] })).toBe(true)
    })

    it('still rejects an unlisted cross-site origin or null origin when allowedOrigins is configured', () => {
        const unlisted = post('https://app.test/api', {
            origin: 'https://evil.test',
            'sec-fetch-site': 'cross-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(unlisted, { allowedOrigins: ['https://trusted.test'] })).toBe(false)

        const nullOrigin = post('https://app.test/api', {
            origin: 'null',
            'sec-fetch-site': 'cross-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(nullOrigin, { allowedOrigins: ['https://trusted.test'] })).toBe(false)
    })

    it('matches exact and prefix exempt path patterns with normalization', () => {
        expect(isOriginExemptPath('/api/webhook', ['/api/webhook'])).toBe(true)
        expect(isOriginExemptPath('/api/webhook/', ['/api/webhook'])).toBe(true)
        expect(isOriginExemptPath('/api/webhook/events', ['/api/webhook'])).toBe(false)
        expect(isOriginExemptPath('/api/webhook/events', ['/api/webhook/*'])).toBe(true)
        expect(isOriginExemptPath('/api/webhook', ['/api/webhook/*'])).toBe(true)
        expect(isOriginExemptPath('/api/webhooks', ['/api/webhook/*'])).toBe(false)
        expect(isOriginExemptPath('/api/action.rsc', ['/api/action'])).toBe(true)
        expect(isOriginExemptPath('/api/other', ['/api/webhook/*'])).toBe(false)
        expect(isOriginExemptPath('/api/action', [])).toBe(false)
        expect(isOriginExemptPath('/api/action', undefined)).toBe(false)
        expect(isOriginExemptPath('/any/path', ['/*'])).toBe(true)
        expect(isOriginExemptPath('/any/path.rsc', ['/*'])).toBe(true)
    })

    it('skips production origin requirements for exempt API/webhook paths only', () => {
        const webhook = post('https://app.test/api/webhook/events', { host: 'app.test' })
        expect(validateRequestOrigin(webhook, { requireOrigin: true })).toBe(false)
        expect(validateRequestOrigin(webhook, {
            requireOrigin: true,
            exemptPaths: ['/api/webhook/*'],
        })).toBe(true)

        const other = post('https://app.test/api/other', { host: 'app.test' })
        expect(validateRequestOrigin(other, {
            requireOrigin: true,
            exemptPaths: ['/api/webhook/*'],
        })).toBe(false)
    })
})
