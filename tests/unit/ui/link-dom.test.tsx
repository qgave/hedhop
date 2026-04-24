// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Link } from '../../../src/ui/Link'
import { createIntent } from '../../../src/navigation/intent'
import { updateNavigationState } from '../../../src/navigation/state'

const renderLink = (href: string, pathname: string) => {
    updateNavigationState(false, pathname)
    const { container } = render(
        <Link href={href} activeClass="active">
            link
        </Link>
    )
    return container.querySelector('a')!
}

beforeEach(() => {
    window.history.replaceState({}, '', '/')
    updateNavigationState(false, '/')
})

afterEach(() => {
    cleanup()
    updateNavigationState(false, '/')
    window.history.replaceState({}, '', '/')
})

describe('Link active state', () => {
    it('normalizes query strings, hashes and trailing slashes', () => {
        expect(renderLink('/notes?tab=1#top', '/notes').getAttribute('aria-current')).toBe('page')
        cleanup()
        expect(renderLink('/notes/', '/notes').getAttribute('aria-current')).toBe('page')
        cleanup()
        expect(renderLink('/notes/', '/notes/').getAttribute('aria-current')).toBe('page')
        cleanup()
        expect(renderLink('/notes', '/notes/').getAttribute('aria-current')).toBe('page')
    })

    it('marks nested routes active but not sibling prefixes', () => {
        expect(renderLink('/notes', '/notes/42').getAttribute('aria-current')).toBe('page')
        cleanup()
        expect(renderLink('/note', '/notes').getAttribute('aria-current')).toBeNull()
    })

    it('keeps root links active only on the root path', () => {
        const root = renderLink('/', '/')
        expect(root.getAttribute('aria-current')).toBe('page')
        expect(root.className).toContain('active')
        cleanup()
        expect(renderLink('/', '/about').getAttribute('aria-current')).toBeNull()
        cleanup()
        expect(renderLink('/?tab=1', '/').getAttribute('aria-current')).toBe('page')
    })

    it('does not mark external or hash links active', () => {
        expect(renderLink('https://example.com/notes', '/notes').getAttribute('aria-current')).toBeNull()
        cleanup()
        expect(renderLink('#section', '/notes').getAttribute('aria-current')).toBeNull()
    })

    it.each([
        // Pathnames that would match if the href were naively parsed as a URL.
        ['//example.com/x', '/x'],
        ['mailto:user@example.com', 'user@example.com'],
        ['tel:+123456', '+123456'],
    ])('does not mark protocol-relative or non-http links active (%s)', (href, pathname) => {
        const anchor = renderLink(href, pathname)
        expect(anchor.getAttribute('aria-current')).toBeNull()
        expect(anchor.className).not.toContain('active')
    })
})

describe('Link navigation metadata', () => {
    it('registers replace, scroll and prefetch metadata and updates it', () => {
        const { container, rerender } = render(
            <Link href="/next" replace scroll={false} prefetch={false}>
                Next
            </Link>
        )
        const anchor = container.querySelector('a')!

        expect(createIntent(anchor)).toEqual({
            type: 'replace',
            href: '/next',
            scroll: false,
            prefetch: false,
        })

        rerender(
            <Link href="/next" replace={false} scroll prefetch>
                Next
            </Link>
        )

        expect(createIntent(anchor)).toEqual({
            type: 'push',
            href: '/next',
            scroll: true,
            prefetch: true,
        })
    })

    it('forwards object and callback refs to the anchor element', () => {
        const objectRef = createRef<HTMLAnchorElement>()
        const { container, rerender } = render(
            <Link ref={objectRef} href="/about">
                About
            </Link>
        )
        const anchor = container.querySelector('a')!
        expect(objectRef.current).toBe(anchor)

        const callbackRef = vi.fn()
        rerender(
            <Link ref={callbackRef} href="/about">
                About
            </Link>
        )

        expect(callbackRef).toHaveBeenCalledWith(anchor)
        expect(objectRef.current).toBeNull()
    })
})
