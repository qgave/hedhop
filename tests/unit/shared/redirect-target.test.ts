import { describe, expect, it } from 'vitest'
import { sanitizeRedirectTarget } from '../../../src/shared/utils/redirect-target'

const location = {
    href: 'https://app.test/courses/1?tab=overview#top',
    origin: 'https://app.test',
}

describe('sanitizeRedirectTarget', () => {
    it('accepts same-origin relative targets', () => {
        expect(sanitizeRedirectTarget('/notes/1?x=1#a', location)).toBe('/notes/1?x=1#a')
        expect(sanitizeRedirectTarget('notes/2', location)).toBe('notes/2')
    })

    it.each([
        '',
        ' /notes',
        '/notes ',
        '/a\nb',
        '/a\tb',
        '/a\u0000b',
        '/a\\b',
        '//evil.test/notes',
        '//user@evil.test/notes',
        'https://evil.test/notes',
        'http://app.test/notes',
        'javascript:alert(1)',
        'data:text/html,<p>hi</p>',
        'mailto:user@app.test',
    ])('rejects unsafe or non-canonical target %j', (target) => {
        expect(sanitizeRedirectTarget(target, location)).toBeNull()
    })

    it('rejects targets that resolve to another origin or invalid base', () => {
        expect(sanitizeRedirectTarget('/notes', {
            href: 'https://cdn.test/base',
            origin: 'https://app.test',
        })).toBeNull()
        expect(sanitizeRedirectTarget('/notes', {
            href: 'not a valid base',
            origin: 'https://app.test',
        })).toBeNull()
    })
})
