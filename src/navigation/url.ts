'use client'

import { sanitizeRedirectTarget as sanitizeSharedRedirectTarget } from '../shared/utils/redirect-target'
import { canonicalizeTrailingSlash, type TrailingSlashOption } from '../shared/utils/trailing-slash'

declare const __HEDHOP_TRAILING_SLASH__: TrailingSlashOption | undefined

type UrlLocation = Pick<Location, 'href'>
type LocationParts = Pick<Location, 'pathname' | 'search'>
type LocationHrefParts = Pick<Location, 'pathname' | 'search' | 'hash'>

const SAFE_PROTOCOLS = new Set(['http:', 'https:'])
const SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const UNSAFE_HREF_CHARS = /[\u0000-\u001F\u007F\\]/

const isSafeProtocol = (url: URL): boolean => SAFE_PROTOCOLS.has(url.protocol)

const configuredTrailingSlash = (): TrailingSlashOption | null =>
    typeof __HEDHOP_TRAILING_SLASH__ !== 'undefined' ? __HEDHOP_TRAILING_SLASH__ : null

export const isSafeRelativeHref = (href: string): boolean => {
    if (!href || href !== href.trim()) return false
    if (UNSAFE_HREF_CHARS.test(href)) return false
    if (href.startsWith('#') || href.startsWith('//')) return false
    if (SCHEME_PATTERN.test(href)) return false
    try {
        return isSafeProtocol(new URL(href, 'https://hedhop.invalid/'))
    } catch {
        return false
    }
}

export const resolveUrl = (href: string, location: UrlLocation = window.location): URL => {
    const url = new URL(href, location.href)
    if (!isSafeProtocol(url)) {
        throw new TypeError(`Unsafe URL protocol: ${url.protocol}`)
    }
    const mode = configuredTrailingSlash()
    if (mode !== null) {
        const canonical = canonicalizeTrailingSlash(url.pathname, mode)
        if (canonical) url.pathname = canonical
    }
    return url
}

export const toLocationHref = (location: LocationHrefParts): string =>
    `${location.pathname}${location.search}${location.hash}`;

export const locationKey = (href: string, location: UrlLocation = window.location): string => {
    const url = resolveUrl(href, location);
    return `${url.pathname}${url.search}`;
};

export const currentLocationKey = (location: LocationParts = window.location): string =>
    `${location.pathname}${location.search}`;

export const sanitizeRedirectTarget = (
    target: string,
    location: { href: string; origin: string } = window.location
): string | null => sanitizeSharedRedirectTarget(target, location);
