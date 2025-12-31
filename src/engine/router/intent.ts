export type NavigationIntentType = 'push' | 'replace' | 'prefetch'

export interface NavigationIntent {
    type: NavigationIntentType
    href: string
    scroll: boolean
    prefetch: boolean
}

const BLOCKED_PROTOCOLS = ['javascript:', 'data:', 'vbscript:', 'file:']

export function validateHref(href: string): boolean {
    if (!href) return false
    const lower = href.toLowerCase().trim()
    if (BLOCKED_PROTOCOLS.some(p => lower.startsWith(p))) return false
    return !lower.startsWith('http') &&
        !lower.startsWith('//') &&
        !lower.startsWith('mailto:') &&
        !lower.startsWith('tel:')
}

export function createIntent(
    element: HTMLAnchorElement,
    overrideType?: NavigationIntentType
): NavigationIntent | null {
    const href = element.getAttribute('href')
    if (!href || !validateHref(href)) return null

    return {
        type: overrideType || (element.hasAttribute('data-replace') ? 'replace' : 'push'),
        href,
        scroll: element.getAttribute('data-scroll') !== 'false',
        prefetch: element.getAttribute('data-prefetch') !== 'false',
    }
}

export function shouldIgnoreEvent(e: MouseEvent): boolean {
    return e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
}
