import { describe, expect, it } from 'vitest'
import { parseCookies, serializeCookie } from '../../../src/shared/utils/cookies'
import { createSessionCookie, readSessionToken } from '../../../src/security/session'

describe('cookie serialization hardening', () => {
    it('round-trips encoded names and values symmetrically', () => {
        const value = 'hello world/✓;=a,b'
        const header = serializeCookie('theme', value, { path: '/', httpOnly: true, secure: true })
        const pair = header.split(';')[0]
        expect(parseCookies(pair)).toEqual({ theme: value })

        const request = new Request('https://app.test/', { headers: { cookie: pair } })
        expect(readSessionToken(request, { name: 'theme', secure: false })).toBe(value)
    })

    it('rejects invalid names, values and option shapes', () => {
        expect(() => serializeCookie('bad name', 'value')).toThrow(/Invalid cookie name/)
        expect(() => serializeCookie('', 'value')).toThrow(/Invalid cookie name/)
        expect(() => serializeCookie('name', 123 as unknown as string)).toThrow(/Invalid cookie value/)
        expect(() => serializeCookie('name', 'value', null as never)).toThrow(/Invalid cookie options/)
        expect(() => serializeCookie('name', 'value', [] as never)).toThrow(/Invalid cookie options/)
        expect(() => serializeCookie('name', 'value', { secure: 'yes' as unknown as boolean }))
            .toThrow(/Invalid cookie secure flag/)
        expect(() => serializeCookie('name', 'value', { httpOnly: 1 as unknown as boolean }))
            .toThrow(/Invalid cookie httpOnly flag/)
    })

    it('rejects invalid cookie attribute values', () => {
        expect(() => serializeCookie('name', 'value', { path: 'relative' })).toThrow(/Invalid cookie path/)
        expect(() => serializeCookie('name', 'value', { path: '/bad;path' })).toThrow(/Invalid cookie path/)
        expect(() => serializeCookie('name', 'value', { domain: 'bad domain' })).toThrow(/Invalid cookie domain/)
        expect(() => serializeCookie('name', 'value', { maxAge: 1.5 })).toThrow(/Invalid cookie maxAge/)
        expect(() => serializeCookie('name', 'value', { expires: new Date('invalid') })).toThrow(/Invalid cookie expires/)
        expect(serializeCookie('name', 'value', { sameSite: 'None', path: '/' }))
            .toBe('name=value; Path=/; SameSite=None')
        expect(() => serializeCookie('name', 'value', { sameSite: 'Other' as never }))
            .toThrow(/Invalid cookie sameSite/)
    })

    it('enforces __Host- prefix requirements', () => {
        expect(serializeCookie('__Host-session', 'value', {
            secure: true,
            path: '/',
        })).toBe('__Host-session=value; Path=/; Secure')

        expect(() => serializeCookie('__Host-session', 'value', { path: '/' }))
            .toThrow(/must set Secure/)
        expect(() => serializeCookie('__Host-session', 'value', { secure: true }))
            .toThrow(/must use Path=\//)
        expect(() => serializeCookie('__Host-session', 'value', { secure: true, path: '/app' }))
            .toThrow(/must use Path=\//)
        expect(() => serializeCookie('__Host-session', 'value', {
            secure: true,
            path: '/',
            domain: 'app.test',
        })).toThrow(/must not set Domain/)
    })

    it('enforces __Secure- prefix requirements', () => {
        expect(() => serializeCookie('__Secure-session', 'value')).toThrow(/must set Secure/)
        expect(serializeCookie('__Secure-session', 'value', { secure: true, path: '/' }))
            .toBe('__Secure-session=value; Path=/; Secure')
    })

    it('propagates cookie validation through createSessionCookie', () => {
        expect(() => createSessionCookie('token', { name: 'bad name' })).toThrow(/Invalid cookie name/)
        expect(() => createSessionCookie('token', {
            name: 'session',
            sameSite: 'None' as never,
        })).toThrow(/Invalid session sameSite/)
        expect(() => createSessionCookie('token', { name: 'session', maxAge: -1.5 }))
            .toThrow(/Invalid cookie maxAge/)
    })
})
