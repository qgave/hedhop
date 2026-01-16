export interface RedirectLocation {
    href: string
    origin: string
}

const UNSAFE_REDIRECT_CHARS = /[\u0000-\u001F\u007F\\]/

const hasUnsafeRedirectCharacters = (target: string): boolean =>
    target.length === 0 ||
    target !== target.trim() ||
    UNSAFE_REDIRECT_CHARS.test(target)

export const isSafeRelativeRedirectPath = (target: string): boolean =>
    target.length > 0 &&
    target === target.trim() &&
    !UNSAFE_REDIRECT_CHARS.test(target) &&
    target.startsWith('/') &&
    !target.startsWith('//') &&
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)

export const sanitizeRedirectTarget = (
    target: string,
    location: RedirectLocation
): string | null => {
    if (hasUnsafeRedirectCharacters(target)) return null
    if (target.startsWith('//')) return null
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return null
    try {
        const parsed = new URL(target, location.href)
        if (parsed.origin !== location.origin) return null
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    } catch {
        return null
    }
    return target
}
