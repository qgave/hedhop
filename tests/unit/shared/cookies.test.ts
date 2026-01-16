import { describe, expect, it } from 'vitest'
import { parseCookies, serializeCookie } from '../../../src/shared/utils/cookies'

describe('parseCookies', () => {
    it('returns an empty object for null, empty and blank headers', () => {
        expect(parseCookies(null)).toEqual({})
        expect(parseCookies('')).toEqual({})
        expect(parseCookies('   ')).toEqual({})
        expect(parseCookies(';;')).toEqual({})
    })

    it('parses multiple trimmed cookies', () => {
        expect(parseCookies('a=1; b=2; theme=dark')).toEqual({ a: '1', b: '2', theme: 'dark' })
        expect(parseCookies(' a = 1 ; b = 2 ')).toEqual({ a: '1', b: '2' })
    })

    it('lets the last duplicate win', () => {
        expect(parseCookies('a=1; b=2; a=3')).toEqual({ a: '3', b: '2' })
    })

    it('preserves = characters and empty values', () => {
        expect(parseCookies('token=abc=def==')).toEqual({ token: 'abc=def==' })
        expect(parseCookies('a=; b=2')).toEqual({ a: '', b: '2' })
    })

    it('handles malformed pairs without dropping valid ones', () => {
        expect(parseCookies('flag')).toEqual({ flag: '' })
        expect(parseCookies('=value')).toEqual({})
        expect(parseCookies('flag; other=1')).toEqual({ flag: '', other: '1' })
    })

    it('decodes percent-encoded values and falls back to raw malformed encodings', () => {
        expect(parseCookies('name=a%20b%2Fc')).toEqual({ name: 'a b/c' })
        expect(parseCookies('name=bad%E0%A4%Avalue')).toEqual({ name: 'bad%E0%A4%Avalue' })
    })
})

describe('serializeCookie', () => {
    it('encodes values and validates RFC 6265 cookie names', () => {
        expect(serializeCookie('session', 'hello world;=/%')).toBe(
            'session=hello%20world%3B%3D%2F%25'
        )
        expect(() => serializeCookie('session id', 'x')).toThrow(TypeError)
        expect(() => serializeCookie('', 'x')).toThrow(TypeError)
        expect(() => serializeCookie('sid; HttpOnly', 'x')).toThrow(TypeError)
        expect(() => serializeCookie('sid=1', 'x')).toThrow(TypeError)
    })

    it('rejects attribute injection in path, domain, maxAge, sameSite, and expires', () => {
        expect(() => serializeCookie('a', 'b', { path: '/app; Domain=evil.test' })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', { path: '/' })).not.toThrow()
        expect(() => serializeCookie('a', 'b', { path: 'relative' })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', { path: '/ok\r\nSet-Cookie: x=1' })).toThrow(TypeError)

        expect(() => serializeCookie('a', 'b', {
            domain: 'app.test; HttpOnly',
        })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', { domain: 'app..test' })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', { domain: 'app.test\r\n' })).toThrow(TypeError)
        expect(serializeCookie('a', 'b', { domain: '.app.test' })).toBe('a=b; Domain=.app.test')

        expect(() => serializeCookie('a', 'b', { maxAge: Number.NaN })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', { maxAge: Number.POSITIVE_INFINITY })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', { maxAge: 1.5 })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', { maxAge: Number.MAX_SAFE_INTEGER + 1 })).toThrow(TypeError)
        expect(serializeCookie('a', 'b', { maxAge: -1 })).toBe('a=b; Max-Age=-1')

        expect(() => serializeCookie('a', 'b', {
            sameSite: 'Strict; HttpOnly' as never,
        })).toThrow(TypeError)
        expect(() => serializeCookie('a', 'b', {
            expires: new Date('invalid'),
        })).toThrow(TypeError)
    })

    it('serializes all supported attributes in order', () => {
        expect(serializeCookie('sid', 'abc', {
            path: '/',
            domain: 'app.test',
            httpOnly: true,
            secure: true,
            sameSite: 'Strict',
            maxAge: 60,
            expires: new Date('2026-01-02T03:04:05.000Z'),
        })).toBe(
            'sid=abc; Path=/; Domain=app.test; HttpOnly; Secure; SameSite=Strict; Max-Age=60; Expires=Fri, 02 Jan 2026 03:04:05 GMT'
        )
    })

    it('omits optional attributes that are not provided or false', () => {
        expect(serializeCookie('a', 'b')).toBe('a=b')
        expect(serializeCookie('a', 'b', {
            path: '',
            domain: '',
            httpOnly: false,
            secure: false,
            sameSite: undefined,
            maxAge: undefined,
            expires: undefined,
        })).toBe('a=b')
    })

    it('keeps zero maxAge and epoch expiry, and supports SameSite=None', () => {
        expect(serializeCookie('a', 'b', {
            maxAge: 0,
            expires: new Date(0),
            sameSite: 'None',
        })).toBe('a=b; SameSite=None; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT')
    })

    it('round-trips safe names and values through a cookie header pair', () => {
        const header = serializeCookie('theme', 'dark', { path: '/', httpOnly: true })
        expect(parseCookies(header.split(';')[0])).toEqual({ theme: 'dark' })
    })
})
