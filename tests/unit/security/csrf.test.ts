import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    csrfProtection,
    generateSignedCsrfToken,
    getCsrfTokenFromRequest,
    isSameOrigin,
    validateCsrfToken,
    validateRequestOrigin,
    verifyCsrfToken,
    setCsrfCookie,
} from '../../../src/security/csrf'

function request(headers: Record<string, string>, method = 'POST'): Request {
    return new Request('https://app.test/action', { method, headers })
}

const parseSetCookie = (header: string): { pair: string; attrs: Set<string> } => {
    const [pair, ...rest] = header.split(';').map((part) => part.trim()).filter(Boolean)
    return { pair: pair ?? '', attrs: new Set(rest) }
}

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('CSRF', () => {
    it('validates signed tokens bound to a session', () => {
        const token = generateSignedCsrfToken('session-1')
        expect(verifyCsrfToken(token, 'session-1')).toBe(true)
        expect(verifyCsrfToken(token, 'session-2')).toBe(false)
        expect(verifyCsrfToken(token, '')).toBe(false)
    })

    it('rejects cross-site unsafe requests', () => {
        const req = request({
            origin: 'https://evil.test',
            'sec-fetch-site': 'cross-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(req)).toBe(false)
    })

    it('rejects same-site by default and allows it when trusted', () => {
        const req = request({
            origin: 'https://sub.app.test',
            'sec-fetch-site': 'same-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(req)).toBe(false)
        expect(validateRequestOrigin(req, { trustSameSite: true })).toBe(true)
    })

    it('falls back to Referer when Origin is missing', () => {
        const req = request({
            referer: 'https://app.test/previous',
            host: 'app.test',
        })
        expect(validateRequestOrigin(req)).toBe(true)

        const bad = request({
            referer: 'https://evil.test/previous',
            host: 'app.test',
        })
        expect(validateRequestOrigin(bad)).toBe(false)
    })

    it('allows safe methods without origin', () => {
        expect(validateRequestOrigin(request({}, 'GET'))).toBe(true)
    })

    it('compares origins against the request host', () => {
        expect(isSameOrigin('https://app.test', 'app.test')).toBe(true)
        expect(isSameOrigin('https://sub.app.test', 'app.test')).toBe(false)
        expect(isSameOrigin('https://app.test', undefined)).toBe(false)
        expect(isSameOrigin('not a url', 'app.test')).toBe(false)
    })

    it('sets a readable double-submit cookie', () => {
        const response = setCsrfCookie(new Response('ok'), { sessionId: 's1' })
        const cookie = parseSetCookie(response.headers.get('set-cookie') ?? '')
        expect(cookie.pair.startsWith('hedhop_csrf=')).toBe(true)
        expect(cookie.attrs).toContain('Path=/')
        expect(cookie.attrs).toContain('SameSite=Strict')
        expect(cookie.attrs).not.toContain('HttpOnly')
    })

    it('supports an explicit token, preserves non-200 status, and appends to existing Set-Cookie headers', async () => {
        const original = new Response('created', { status: 201, statusText: 'Created' })
        original.headers.append('Set-Cookie', 'existing=1; Path=/; HttpOnly')

        const response = setCsrfCookie(original, { token: 'explicit token/1' })
        expect(response.status).toBe(201)
        expect(response.statusText).toBe('Created')
        expect(await response.text()).toBe('created')

        const cookies = response.headers.getSetCookie()
        expect(cookies).toHaveLength(2)
        expect(cookies[0]).toBe('existing=1; Path=/; HttpOnly')

        const csrfCookie = parseSetCookie(cookies[1])
        expect(csrfCookie.pair).toBe(`hedhop_csrf=${encodeURIComponent('explicit token/1')}`)
        expect(csrfCookie.attrs).toContain('Path=/')
        expect(csrfCookie.attrs).toContain('SameSite=Strict')
        expect(csrfCookie.attrs).not.toContain('HttpOnly')
    })

    it('rejects a null Origin', () => {
        const req = request({ origin: 'null', host: 'app.test' })
        expect(validateRequestOrigin(req)).toBe(false)
    })

    it('requires matching scheme, host, and port', () => {
        expect(validateRequestOrigin(request({
            origin: 'http://app.test',
            host: 'app.test',
        }))).toBe(false)
        expect(validateRequestOrigin(request({
            origin: 'https://app.test:8443',
            host: 'app.test',
        }))).toBe(false)
        expect(validateRequestOrigin(request({
            origin: 'https://app.test:443',
            host: 'app.test',
        }))).toBe(true)
        expect(validateRequestOrigin(request({
            origin: 'https://app.test',
            host: 'app.test:8443',
        }))).toBe(false)
    })

    it('falls back to Referer when Origin is empty and can require an origin', () => {
        const req = request({
            origin: '',
            referer: 'https://app.test/previous',
            host: 'app.test',
        })
        expect(validateRequestOrigin(req)).toBe(true)
        expect(validateRequestOrigin(request({}, 'POST'), { requireOrigin: true })).toBe(false)
        expect(validateRequestOrigin(request({}, 'POST'))).toBe(true)
    })

    it('honours allowedOrigins, HEDHOP_ORIGIN, and protocol-aware isSameOrigin', () => {
        expect(validateRequestOrigin(request({ origin: 'https://trusted.test' }), {
            allowedOrigins: ['https://trusted.test'],
        })).toBe(true)

        vi.stubEnv('HEDHOP_ORIGIN', 'https://proxy.test')
        expect(validateRequestOrigin(request({ origin: 'https://proxy.test' }))).toBe(true)
        expect(validateRequestOrigin(request({ origin: 'http://proxy.test' }))).toBe(false)

        expect(isSameOrigin('http://app.test', 'app.test', 'https:')).toBe(false)
        expect(isSameOrigin('https://app.test:443', 'app.test', 'https:')).toBe(true)
    })

    it('rejects malformed signed tokens', () => {
        const token = generateSignedCsrfToken('session-1')
        expect(verifyCsrfToken(`${token}.extra`, 'session-1')).toBe(false)
        expect(verifyCsrfToken('', 'session-1')).toBe(false)
        const [rawToken] = token.split('.')
        expect(verifyCsrfToken(`${rawToken}.${'g'.repeat(64)}`, 'session-1')).toBe(false)
        expect(verifyCsrfToken(`${rawToken}.${'0'.repeat(63)}`, 'session-1')).toBe(false)
        expect(verifyCsrfToken(`${rawToken}.short`, 'session-1')).toBe(false)
    })

    it('trusts same-site subdomains only on the same effective port', () => {
        const subSamePort = request({
            origin: 'https://sub.app.test:8443',
            'sec-fetch-site': 'same-site',
            host: 'app.test:8443',
        })
        expect(validateRequestOrigin(subSamePort, { trustSameSite: true })).toBe(true)
        expect(validateRequestOrigin(subSamePort)).toBe(false)

        const subDifferentPort = request({
            origin: 'https://sub.app.test:9443',
            'sec-fetch-site': 'same-site',
            host: 'app.test:8443',
        })
        expect(validateRequestOrigin(subDifferentPort, { trustSameSite: true })).toBe(false)

        const parentSamePort = request({
            origin: 'https://app.test:8443',
            'sec-fetch-site': 'same-site',
            host: 'sub.app.test:8443',
        })
        expect(validateRequestOrigin(parentSamePort, { trustSameSite: true })).toBe(true)

        const defaultPortNormalized = request({
            origin: 'https://sub.app.test',
            'sec-fetch-site': 'same-site',
            host: 'app.test:443',
        })
        expect(validateRequestOrigin(defaultPortNormalized, { trustSameSite: true })).toBe(true)
    })

    it('parses IPv6 hosts and ports for same-origin and same-site checks', () => {
        const sameOriginIPv6 = new Request('http://[::1]:3000/action', {
            method: 'POST',
            headers: {
                origin: 'http://[::1]:3000',
                host: '[::1]:3000',
            },
        })
        expect(validateRequestOrigin(sameOriginIPv6)).toBe(true)

        const sameIPv6 = new Request('http://[::1]:3000/action', {
            method: 'POST',
            headers: {
                origin: 'http://[::1]:3000',
                'sec-fetch-site': 'same-site',
                host: '[::1]:3000',
            },
        })
        expect(validateRequestOrigin(sameIPv6, { trustSameSite: true })).toBe(true)

        const differentPortIPv6 = new Request('http://[::1]:4000/action', {
            method: 'POST',
            headers: {
                origin: 'http://[::1]:4000',
                'sec-fetch-site': 'same-site',
                host: '[::1]:3000',
            },
        })
        expect(validateRequestOrigin(differentPortIPv6, { trustSameSite: true })).toBe(false)

        const expandedIPv6 = new Request('http://[::1]:3000/action', {
            method: 'POST',
            headers: {
                origin: 'http://[0:0:0:0:0:0:0:1]:3000',
                host: '[::1]:3000',
            },
        })
        expect(validateRequestOrigin(expandedIPv6)).toBe(true)
    })

    it('reads CSRF headers case-insensitively and validates tokens safely', () => {
        const token = generateSignedCsrfToken('session-1')
        const withToken = request({ 'x-csrf-token': token })
        expect(getCsrfTokenFromRequest(withToken)).toBe(token)
        expect(validateCsrfToken(withToken, 'session-1')).toBe(true)
        expect(validateCsrfToken(withToken, 'session-2')).toBe(false)
        expect(validateCsrfToken(request({}), 'session-1')).toBe(false)
        expect(validateCsrfToken(request({}, 'GET'), 'session-1')).toBe(true)
    })

    it('csrfProtection blocks cross-site origins and invalid or missing required tokens', async () => {
        const handler = vi.fn(async () => new Response('ok'))

        const crossSite = await csrfProtection(
            request({ origin: 'https://evil.test', host: 'app.test' }),
            handler
        )
        expect(crossSite.status).toBe(403)
        expect(await crossSite.text()).toBe('CSRF origin validation failed')
        expect(handler).not.toHaveBeenCalled()

        const missing = await csrfProtection(
            request({ origin: 'https://app.test', host: 'app.test' }),
            handler,
            { requireToken: true, sessionId: 'session-1' }
        )
        expect(missing.status).toBe(403)
        expect(await missing.text()).toBe('CSRF token validation failed')

        const wrong = await csrfProtection(
            request({
                origin: 'https://app.test',
                host: 'app.test',
                'x-csrf-token': generateSignedCsrfToken('other-session'),
            }),
            handler,
            { requireToken: true, sessionId: 'session-1' }
        )
        expect(wrong.status).toBe(403)
        expect(handler).not.toHaveBeenCalled()

        const validRequest = request({
            origin: 'https://app.test',
            host: 'app.test',
            'x-csrf-token': generateSignedCsrfToken('session-1'),
        })
        const ok = await csrfProtection(validRequest, handler, {
            requireToken: true,
            sessionId: 'session-1',
        })
        expect(ok.status).toBe(200)
        expect(await ok.text()).toBe('ok')
        expect(handler).toHaveBeenCalledTimes(1)
        expect(handler).toHaveBeenCalledWith(validRequest)
    })

    it('csrfProtection allows safe methods without an origin header', async () => {
        const handler = vi.fn(async () => new Response('ok'))
        const response = await csrfProtection(request({}, 'GET'), handler)
        expect(response.status).toBe(200)
        expect(handler).toHaveBeenCalledTimes(1)
    })

    it('requires a >=32 char CSRF_SECRET in production and signs/verifies with a valid secret', () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv('CSRF_SECRET', undefined)
        expect(() => generateSignedCsrfToken()).toThrow(/CSRF_SECRET/)
        expect(() => verifyCsrfToken(`${'a'.repeat(64)}.${'0'.repeat(64)}`)).toThrow(/CSRF_SECRET/)

        vi.stubEnv('CSRF_SECRET', 'x'.repeat(31))
        expect(() => generateSignedCsrfToken('session-1')).toThrow(/CSRF_SECRET/)
        expect(() => verifyCsrfToken(`${'a'.repeat(64)}.${'0'.repeat(64)}`, 'session-1')).toThrow(/CSRF_SECRET/)

        vi.stubEnv('CSRF_SECRET', 'k'.repeat(32))
        const token = generateSignedCsrfToken('session-1')
        expect(verifyCsrfToken(token, 'session-1')).toBe(true)
        expect(verifyCsrfToken(token, 'session-2')).toBe(false)
        const [rawToken] = token.split('.')
        expect(verifyCsrfToken(`${rawToken}.${'0'.repeat(64)}`, 'session-1')).toBe(false)

        vi.stubEnv('CSRF_SECRET', 'z'.repeat(32))
        expect(verifyCsrfToken(token, 'session-1')).toBe(false)
    })

    it('uses the __Host- cookie prefix and Secure flag in production', async () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv('CSRF_SECRET', 'k'.repeat(32))
        const response = setCsrfCookie(new Response('ok'), { sessionId: 's1' })
        const cookie = parseSetCookie(response.headers.get('set-cookie') ?? '')

        expect(cookie.pair).toMatch(/^__Host-hedhop_csrf=[^;]+$/)
        expect(cookie.attrs).toContain('Path=/')
        expect(cookie.attrs).toContain('SameSite=Strict')
        expect(cookie.attrs).toContain('Secure')
        expect([...cookie.attrs].some((attr) => attr.startsWith('Domain='))).toBe(false)
        expect(cookie.attrs).not.toContain('HttpOnly')
        expect(await response.text()).toBe('ok')
    })

    it('csrfProtection allows a valid Origin without a token when requireToken is false', async () => {
        const handler = vi.fn(async () => new Response('allowed'))
        const req = request({
            origin: 'https://app.test',
            host: 'app.test',
        })
        const response = await csrfProtection(req, handler, { requireToken: false })
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('allowed')
        expect(handler).toHaveBeenCalledTimes(1)
        expect(handler).toHaveBeenCalledWith(req)
    })

    it('supports the X-XSRF-Token fallback and prefers X-CSRF-Token when both exist', () => {
        const token = generateSignedCsrfToken('session-1')
        const fallback = request({ 'x-xsrf-token': token })
        expect(getCsrfTokenFromRequest(fallback)).toBe(token)
        expect(validateCsrfToken(fallback, 'session-1')).toBe(true)

        const other = generateSignedCsrfToken('session-2')
        const preferred = request({ 'x-csrf-token': token, 'x-xsrf-token': other })
        expect(getCsrfTokenFromRequest(preferred)).toBe(token)
        expect(validateCsrfToken(preferred, 'session-1')).toBe(true)
        expect(validateCsrfToken(preferred, 'session-2')).toBe(false)

        const badPrimary = request({ 'x-csrf-token': 'invalid', 'x-xsrf-token': token })
        expect(getCsrfTokenFromRequest(badPrimary)).toBe('invalid')
        expect(validateCsrfToken(badPrimary, 'session-1')).toBe(false)
    })

    it('csrfProtection rejects an invalid token whenever one is present even without requireToken', async () => {
        const handler = vi.fn(async () => new Response('ok'))
        const invalid = request({
            origin: 'https://app.test',
            host: 'app.test',
            'x-xsrf-token': 'not-a-valid-token',
        })
        const rejected = await csrfProtection(invalid, handler)
        expect(rejected.status).toBe(403)
        expect(await rejected.text()).toBe('CSRF token validation failed')
        expect(handler).not.toHaveBeenCalled()

        const valid = request({
            origin: 'https://app.test',
            host: 'app.test',
            'x-xsrf-token': generateSignedCsrfToken(''),
        })
        const ok = await csrfProtection(valid, handler)
        expect(ok.status).toBe(200)
        expect(handler).toHaveBeenCalledTimes(1)
        expect(handler).toHaveBeenCalledWith(valid)
    })

    it('trustSameSite rejects prefixed hosts, scheme mismatches, and malformed hosts', () => {
        const prefixed = request({
            origin: 'https://evilapp.test',
            'sec-fetch-site': 'same-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(prefixed, { trustSameSite: true })).toBe(false)

        const sibling = request({
            origin: 'https://sub.app.test',
            'sec-fetch-site': 'same-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(sibling, { trustSameSite: true })).toBe(true)

        const schemeMismatch = request({
            origin: 'http://sub.app.test',
            'sec-fetch-site': 'same-site',
            host: 'app.test',
        })
        expect(validateRequestOrigin(schemeMismatch, { trustSameSite: true })).toBe(false)

        const badPortHost = request({
            origin: 'https://sub.app.test',
            'sec-fetch-site': 'same-site',
            host: 'app.test:abc',
        })
        expect(validateRequestOrigin(badPortHost, { trustSameSite: true })).toBe(false)

        const badHost = request({
            origin: 'https://sub.app.test',
            'sec-fetch-site': 'same-site',
            host: 'bad host',
        })
        expect(validateRequestOrigin(badHost, { trustSameSite: true })).toBe(false)
    })
})
