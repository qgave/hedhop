import { describe, expect, it } from 'vitest'
import { createIntent, setLinkMeta, shouldIgnoreEvent } from '../../../src/navigation/intent'

function anchor(attributes: Record<string, string>): HTMLAnchorElement {
    return {
        getAttribute: (name: string) => attributes[name] ?? null,
        hasAttribute: (name: string) => name in attributes,
    } as unknown as HTMLAnchorElement
}

function mouseEvent(overrides: Partial<MouseEvent> = {}): MouseEvent {
    return {
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        ...overrides,
    } as MouseEvent
}

describe('createIntent', () => {
    it('creates a push intent for internal links', () => {
        const intent = createIntent(anchor({ href: '/notes' }))
        expect(intent).toEqual({
            type: 'push',
            href: '/notes',
            scroll: true,
            prefetch: true,
        })
    })

    it('leaves target, download and external links to the browser', () => {
        expect(createIntent(anchor({ href: '/file', target: '_blank' }))).toBeNull()
        expect(createIntent(anchor({ href: '/file', download: '' }))).toBeNull()
        expect(createIntent(anchor({ href: '/file', rel: 'external' }))).toBeNull()
        expect(createIntent(anchor({ href: '/file', rel: 'noopener external' }))).toBeNull()
        expect(createIntent(anchor({ href: '/file', rel: 'external noopener' }))).toBeNull()
    })

    it('rejects anchors without an href or with an empty href', () => {
        expect(createIntent(anchor({}))).toBeNull()
        expect(createIntent(anchor({ href: '' }))).toBeNull()
    })

    it('supports an explicit override intent type', () => {
        const element = anchor({ href: '/notes' })
        setLinkMeta(element, { replace: true, scroll: false })

        expect(createIntent(element, 'prefetch')).toEqual({
            type: 'prefetch',
            href: '/notes',
            scroll: false,
            prefetch: true,
        })
    })

    it('rejects external protocols', () => {
        expect(createIntent(anchor({ href: 'https://example.com' }))).toBeNull()
        expect(createIntent(anchor({ href: 'javascript:alert(1)' }))).toBeNull()
        expect(createIntent(anchor({ href: 'mailto:hello@example.com' }))).toBeNull()
    })

    it('uses an allowlist for relative navigation hrefs', () => {
        const unsafeHrefs = [
            'javascript:alert(1)',
            '  javascript:alert(1)',
            'java\nscript:alert(1)',
            'data:text/html,<p>hi</p>',
            'vbscript:msgbox(1)',
            'file:///etc/passwd',
            'blob:https://example.com/id',
            'ftp://example.com/file',
            '//evil.example/path',
            'https://example.com/path',
            '#section',
            '/bad\\path',
        ]
        for (const href of unsafeHrefs) {
            expect(createIntent(anchor({ href }))).toBeNull()
        }
        expect(createIntent(anchor({ href: '/notes?a=1#frag' }))?.href).toBe('/notes?a=1#frag')
        expect(createIntent(anchor({ href: 'notes/relative' }))?.href).toBe('notes/relative')
    })

    it('uses in-memory Link metadata instead of DOM attributes', () => {
        const element = anchor({ href: '/docs' })
        setLinkMeta(element, { replace: true, scroll: false, prefetch: false })

        expect(createIntent(element)).toEqual({
            type: 'replace',
            href: '/docs',
            scroll: false,
            prefetch: false,
        })
    })

    it('defaults omitted Link metadata flags', () => {
        const scrollOnly = anchor({ href: '/docs' })
        setLinkMeta(scrollOnly, { scroll: false })
        expect(createIntent(scrollOnly)).toEqual({
            type: 'push',
            href: '/docs',
            scroll: false,
            prefetch: true,
        })

        const replaceOnly = anchor({ href: '/docs' })
        setLinkMeta(replaceOnly, { replace: true })
        expect(createIntent(replaceOnly)).toEqual({
            type: 'replace',
            href: '/docs',
            scroll: true,
            prefetch: true,
        })
    })
})

describe('shouldIgnoreEvent', () => {
    it('accepts plain left button clicks without modifiers', () => {
        expect(shouldIgnoreEvent(mouseEvent())).toBe(false)
    })

    it('ignores default-prevented events', () => {
        expect(shouldIgnoreEvent(mouseEvent({ defaultPrevented: true }))).toBe(true)
    })

    it('ignores non-primary mouse buttons', () => {
        expect(shouldIgnoreEvent(mouseEvent({ button: 1 }))).toBe(true)
        expect(shouldIgnoreEvent(mouseEvent({ button: 2 }))).toBe(true)
    })

    it('ignores clicks with modifier keys', () => {
        expect(shouldIgnoreEvent(mouseEvent({ metaKey: true }))).toBe(true)
        expect(shouldIgnoreEvent(mouseEvent({ ctrlKey: true }))).toBe(true)
        expect(shouldIgnoreEvent(mouseEvent({ shiftKey: true }))).toBe(true)
        expect(shouldIgnoreEvent(mouseEvent({ altKey: true }))).toBe(true)
    })
})
