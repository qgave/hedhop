import { describe, expect, it } from 'vitest'
import {
    currentLocationKey,
    isSafeRelativeHref,
    locationKey,
    resolveUrl,
    sanitizeRedirectTarget,
    toLocationHref,
} from '../../../src/navigation/url'

const location = {
    href: 'https://app.test/courses/1?tab=overview#top',
    origin: 'https://app.test',
    pathname: '/courses/1',
    search: '?tab=overview',
    hash: '#top',
}

describe('sanitizeRedirectTarget', () => {
    it('keeps safe same-origin targets', () => {
        expect(sanitizeRedirectTarget('/notes/1?x=1#a', location)).toBe('/notes/1?x=1#a')
        expect(sanitizeRedirectTarget('notes/2', location)).toBe('notes/2')
    })

    it('rejects empty, padded and control-character targets', () => {
        const targets = [
            '',
            ' /notes',
            '/notes ',
            '/a\nb',
            '/a\tb',
            '/a\u0000b',
            '/a\\b',
        ]
        for (const target of targets) {
            expect(sanitizeRedirectTarget(target, location)).toBeNull()
        }
    })

    it('rejects protocol-relative and scheme targets', () => {
        const targets = [
            '//evil.test/notes',
            'https://app.test/notes',
            'http://app.test/notes',
            'javascript:alert(1)',
            'data:text/html,<p>hi</p>',
            'mailto:user@app.test',
        ]
        for (const target of targets) {
            expect(sanitizeRedirectTarget(target, location)).toBeNull()
        }
    })

    it('rejects targets resolved to a different origin', () => {
        const mismatched = {
            href: 'https://cdn.test/base',
            origin: 'https://app.test',
        }
        expect(sanitizeRedirectTarget('/notes', mismatched)).toBeNull()
    })

    it('rejects targets that cannot be parsed', () => {
        const invalidLocation = { href: 'not a valid base', origin: 'https://app.test' }
        expect(sanitizeRedirectTarget('/notes', invalidLocation)).toBeNull()
    })
})

describe('location helpers', () => {
    it('resolves URLs against the provided location', () => {
        expect(resolveUrl('notes/2', location).href).toBe('https://app.test/courses/notes/2')
        expect(resolveUrl('/about?x=1#team', location).href).toBe('https://app.test/about?x=1#team')
        expect(resolveUrl('https://other.test/page', location).href).toBe('https://other.test/page')
    })

    it('rejects non-http(s) protocols', () => {
        const unsafe = [
            'javascript:alert(1)',
            'data:text/html,<p>hi</p>',
            'vbscript:msgbox(1)',
            'file:///etc/passwd',
            'blob:https://app.test/id',
            'ftp://app.test/file',
        ]
        for (const href of unsafe) {
            expect(() => resolveUrl(href, location)).toThrow(/Unsafe URL protocol/)
        }
    })

    it('allows only safe relative hrefs', () => {
        expect(isSafeRelativeHref('/notes?a=1#frag')).toBe(true)
        expect(isSafeRelativeHref('notes/2')).toBe(true)
        for (const href of [
            '',
            ' /notes',
            '/notes ',
            '/a\nb',
            '/a\\b',
            '#hash',
            '//evil.test/notes',
            'http://app.test/notes',
            'javascript:alert(1)',
            'data:text/html,<p>hi</p>',
            'mailto:user@app.test',
            'blob:https://app.test/id',
        ]) {
            expect(isSafeRelativeHref(href)).toBe(false)
        }
    })

    it('builds location keys from pathname and search without the hash', () => {
        expect(locationKey('/notes?a=1#frag', location)).toBe('/notes?a=1')
        expect(locationKey('?page=2', location)).toBe('/courses/1?page=2')
        expect(locationKey('https://app.test/other?z=1#h', location)).toBe('/other?z=1')
        expect(currentLocationKey(location)).toBe('/courses/1?tab=overview')
    })

    it('formats a location href with pathname, search and hash', () => {
        expect(toLocationHref(location)).toBe('/courses/1?tab=overview#top')
        expect(toLocationHref(new URL('https://app.test/a?b=1#c'))).toBe('/a?b=1#c')
    })
})
