import { describe, expect, it } from 'vitest'
import {
    isSafeRedirectTarget,
    normalizeBase,
    normalizeTrailingSlash,
    stripBasePath,
} from '../../../src/router/path'

describe('router path helpers', () => {
    it('normalizes base prefixes', () => {
        expect(normalizeBase(undefined)).toBe('/')
        expect(normalizeBase('/')).toBe('/')
        expect(normalizeBase('app')).toBe('/app')
        expect(normalizeBase('/app/')).toBe('/app')
    })

    it('strips base prefixes only on segment boundaries', () => {
        expect(stripBasePath('/app/users', '/app')).toBe('/users')
        expect(stripBasePath('/app', '/app')).toBe('/')
        expect(stripBasePath('/application', '/app')).toBe('/application')
        expect(stripBasePath('/users', '/')).toBe('/users')
    })

    it('normalizes trailing slashes for each mode', () => {
        expect(normalizeTrailingSlash('')).toBe('/')
        expect(normalizeTrailingSlash('/users/', false)).toBe('/users')
        expect(normalizeTrailingSlash('/users/', 'remove')).toBe('/users')
        expect(normalizeTrailingSlash('/users/', true)).toBe('/users/')
        expect(normalizeTrailingSlash('/users/', 'add')).toBe('/users/')
        expect(normalizeTrailingSlash('/users/', 'preserve')).toBe('/users/')
        expect(normalizeTrailingSlash('/')).toBe('/')
    })

    it('accepts safe relative redirect targets and rejects external absolute URLs', () => {
        expect(isSafeRedirectTarget('/login')).toBe(true)
        expect(isSafeRedirectTarget('https://example.com/path')).toBe(false)
        expect(isSafeRedirectTarget('http://example.com')).toBe(false)
        expect(isSafeRedirectTarget('relative/path')).toBe(true)
        expect(isSafeRedirectTarget('a/b:c')).toBe(true)
        expect(isSafeRedirectTarget('./a:b')).toBe(true)
    })

    it('rejects malformed absolute URLs with scheme-like prefixes', () => {
        expect(isSafeRedirectTarget('http://[')).toBe(false)
        expect(isSafeRedirectTarget('a://[')).toBe(false)
    })

    it('rejects unsafe redirect targets', () => {
        expect(isSafeRedirectTarget(undefined)).toBe(false)
        expect(isSafeRedirectTarget('')).toBe(false)
        expect(isSafeRedirectTarget('//evil.test')).toBe(false)
        expect(isSafeRedirectTarget('/\\evil.test')).toBe(false)
        expect(isSafeRedirectTarget('/ok\r\nX-Injected: 1')).toBe(false)
        expect(isSafeRedirectTarget('/ok\0')).toBe(false)
        expect(isSafeRedirectTarget('javascript:alert(1)')).toBe(false)
        expect(isSafeRedirectTarget('mailto:user@example.com')).toBe(false)
    })
})
