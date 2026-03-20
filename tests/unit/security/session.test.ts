import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    createSessionCookie,
    expireSessionCookie,
    generateSessionToken,
    hashSessionToken,
    readSessionToken,
    SESSION_COOKIE_BASE,
    SESSION_MAX_AGE,
    sessionCookieName,
} from '../../../src/security/session'

const parseSetCookie = (header: string): { pair: string; attrs: Set<string> } => {
    const [pair, ...rest] = header.split(';').map((part) => part.trim()).filter(Boolean)
    return { pair: pair ?? '', attrs: new Set(rest) }
}

beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'test')
})

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('sessionCookieName', () => {
    it('defines the 30-day default max age', () => {
        expect(SESSION_MAX_AGE).toBe(2_592_000)
        expect(SESSION_MAX_AGE).toBe(30 * 24 * 60 * 60)
    })

    it('uses the base name outside production and the host prefix in production', () => {
        vi.stubEnv('NODE_ENV', 'development')
        expect(sessionCookieName()).toBe(SESSION_COOKIE_BASE)
        expect(sessionCookieName(false)).toBe(SESSION_COOKIE_BASE)

        vi.stubEnv('NODE_ENV', 'production')
        expect(sessionCookieName()).toBe(`__Host-${SESSION_COOKIE_BASE}`)
        expect(sessionCookieName(true)).toBe(`__Host-${SESSION_COOKIE_BASE}`)
        expect(sessionCookieName(false)).toBe(SESSION_COOKIE_BASE)
    })
})

describe('session tokens', () => {
    it('generates unique url-safe 32-byte base64url tokens', () => {
        const first = generateSessionToken()
        const second = generateSessionToken()

        expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(Buffer.from(first, 'base64url')).toHaveLength(32)
        expect(first).not.toBe(second)
    })

    it('hashes tokens with SHA-256 as lowercase hex', () => {
        expect(hashSessionToken('abc')).toBe(
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
        )
        expect(hashSessionToken('')).toBe(
            'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
        )
        expect(hashSessionToken('session-token')).toMatch(/^[0-9a-f]{64}$/)
    })
})

describe('readSessionToken', () => {
    const requestWithCookie = (cookie?: string): Request =>
        new Request('https://app.test/', cookie === undefined ? undefined : { headers: { cookie } })

    it('returns undefined when there is no cookie header or no matching cookie', () => {
        expect(readSessionToken(requestWithCookie())).toBeUndefined()
        expect(readSessionToken(requestWithCookie(''))).toBeUndefined()
        expect(readSessionToken(requestWithCookie('theme=dark; lang=es'))).toBeUndefined()
    })

    it('parses the session cookie from a multi-cookie header', () => {
        expect(readSessionToken(requestWithCookie('theme=dark; hedhop_session=abc123; lang=es')))
            .toBe('abc123')
    })

    it('supports a custom cookie name', () => {
        const request = requestWithCookie('hedhop_session=base; my_session=custom')
        expect(readSessionToken(request, { name: 'my_session' })).toBe('custom')
        expect(readSessionToken(request)).toBe('base')
    })

    it('selects the secure cookie name from options or NODE_ENV', () => {
        const header = `__Host-${SESSION_COOKIE_BASE}=secure-token; ${SESSION_COOKIE_BASE}=dev-token`

        vi.stubEnv('NODE_ENV', 'production')
        expect(readSessionToken(requestWithCookie(header))).toBe('secure-token')
        expect(readSessionToken(requestWithCookie(header), { secure: true })).toBe('secure-token')
        expect(readSessionToken(requestWithCookie(header), { secure: false })).toBe('dev-token')

        vi.stubEnv('NODE_ENV', 'development')
        expect(readSessionToken(requestWithCookie(header))).toBe('dev-token')
        expect(readSessionToken(requestWithCookie(header), { secure: true })).toBe('secure-token')
    })

    it('decodes URI-encoded values', () => {
        const request = requestWithCookie('hedhop_session=hello%20world%2F%E2%9C%93')
        expect(readSessionToken(request)).toBe('hello world/✓')
    })

    it('falls back to the raw value for malformed percent encoding', () => {
        const request = requestWithCookie('hedhop_session=bad%E0%A4%Avalue')
        expect(readSessionToken(request)).toBe('bad%E0%A4%Avalue')
    })

    it('preserves = characters in cookie values and empty values', () => {
        expect(readSessionToken(requestWithCookie('hedhop_session=a=b=c'))).toBe('a=b=c')
        expect(readSessionToken(requestWithCookie('hedhop_session='))).toBe('')
    })

    it('does not leak inherited object properties for missing custom names', () => {
        const request = requestWithCookie('theme=dark')
        expect(readSessionToken(request, { name: 'constructor' })).toBeUndefined()
        expect(readSessionToken(request, { name: '__proto__' })).toBeUndefined()
        expect(readSessionToken(request, { name: 'toString' })).toBeUndefined()
    })

    it('uses the first matching duplicate cookie value', () => {
        const request = requestWithCookie('hedhop_session=first; hedhop_session=second')
        expect(readSessionToken(request)).toBe('first')
    })
})

describe('createSessionCookie', () => {
    it('includes the default attributes for a development cookie', () => {
        vi.stubEnv('NODE_ENV', 'development')
        const cookie = parseSetCookie(createSessionCookie('abc'))
        expect(cookie.pair).toBe(`${SESSION_COOKIE_BASE}=abc`)
        expect(cookie.attrs).toEqual(new Set([
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            `Max-Age=${SESSION_MAX_AGE}`,
        ]))
    })

    it('adds Secure and the host prefix in production by default', () => {
        vi.stubEnv('NODE_ENV', 'production')
        const cookie = parseSetCookie(createSessionCookie('abc'))
        expect(cookie.pair).toBe(`__Host-${SESSION_COOKIE_BASE}=abc`)
        expect(cookie.attrs).toEqual(new Set([
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            'Secure',
            `Max-Age=${SESSION_MAX_AGE}`,
        ]))
    })

    it('supports custom name, sameSite, maxAge, secure and encodes the token', () => {
        const cookie = parseSetCookie(createSessionCookie('a b;c=d', {
            name: 'custom_session',
            sameSite: 'Strict',
            maxAge: 60,
            secure: true,
        }))
        expect(cookie.pair).toBe('custom_session=a%20b%3Bc%3Dd')
        expect(cookie.attrs).toEqual(new Set([
            'Path=/',
            'HttpOnly',
            'SameSite=Strict',
            'Secure',
            'Max-Age=60',
        ]))
    })

    it('honours an explicit secure: false in production', () => {
        vi.stubEnv('NODE_ENV', 'production')
        const cookie = parseSetCookie(createSessionCookie('abc', { secure: false }))
        expect(cookie.pair).toBe(`${SESSION_COOKIE_BASE}=abc`)
        expect(cookie.attrs).toEqual(new Set([
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            `Max-Age=${SESSION_MAX_AGE}`,
        ]))
    })
})

describe('expireSessionCookie', () => {
    it('expires the cookie immediately for the same options', () => {
        vi.stubEnv('NODE_ENV', 'development')
        const dev = parseSetCookie(expireSessionCookie())
        expect(dev.pair).toBe(`${SESSION_COOKIE_BASE}=`)
        expect(dev.attrs).toEqual(new Set([
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            'Max-Age=0',
        ]))

        const secure = parseSetCookie(expireSessionCookie({ secure: true, sameSite: 'Strict' }))
        expect(secure.pair).toBe(`__Host-${SESSION_COOKIE_BASE}=`)
        expect(secure.attrs).toEqual(new Set([
            'Path=/',
            'HttpOnly',
            'SameSite=Strict',
            'Secure',
            'Max-Age=0',
        ]))
    })
})

describe('session cookie round-trip', () => {
    it('reads back a token produced by createSessionCookie', () => {
        const token = 'token with =/chars'
        const cookie = createSessionCookie(token)
        const request = new Request('https://app.test/', {
            headers: { cookie: `theme=dark; ${cookie}` },
        })

        expect(readSessionToken(request)).toBe(token)
    })
})
