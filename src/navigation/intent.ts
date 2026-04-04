'use client'

import { isSafeRelativeHref } from './url'

type NavigationIntentType = 'push' | 'replace' | 'prefetch'

interface NavigationIntent {
    type: NavigationIntentType
    href: string
    scroll: boolean
    prefetch: boolean
}

interface LinkMeta {
    replace?: boolean
    scroll?: boolean
    prefetch?: boolean
}

const linkMetadata = new WeakMap<Element, LinkMeta>()

export const setLinkMeta = (element: Element, meta: LinkMeta): void => {
    linkMetadata.set(element, meta)
}

const validateHref = (href: string): boolean => isSafeRelativeHref(href)

export const createIntent = (
    element: HTMLAnchorElement,
    overrideType?: NavigationIntentType
): NavigationIntent | null => {
    if (element.hasAttribute('target') || element.hasAttribute('download')) return null
    if (element.getAttribute('rel')?.split(/\s+/).includes('external')) return null

    const href = element.getAttribute('href')
    if (!href || !validateHref(href)) return null

    const meta = linkMetadata.get(element)
    return {
        type: overrideType || (meta?.replace ? 'replace' : 'push'),
        href,
        scroll: meta?.scroll !== false,
        prefetch: meta?.prefetch !== false,
    }
}

export const shouldIgnoreEvent = (e: MouseEvent): boolean =>
    e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
