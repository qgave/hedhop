export type TrailingSlashOption = boolean | 'remove' | 'add' | 'preserve'

const hasStaticFileSegment = (pathname: string): boolean => {
    const clean = pathname.replace(/\/+$/, '') || '/'
    const last = clean.slice(clean.lastIndexOf('/') + 1)
    return /\.[^/]+$/.test(last)
}

const isWellKnownPath = (pathname: string): boolean =>
    pathname === '/.well-known' ||
    pathname.startsWith('/.well-known/') ||
    pathname.includes('/.well-known/')

export const normalizeTrailingSlash = (
    pathname: string,
    mode: TrailingSlashOption = false
): string => {
    if (!pathname) return '/'
    const withLeading = pathname.startsWith('/') ? pathname : `/${pathname}`
    if (mode === 'preserve') return withLeading
    const clean = withLeading.length > 1 ? withLeading.replace(/\/+$/, '') || '/' : '/'
    if (mode === true || mode === 'add') return clean === '/' ? '/' : `${clean}/`
    return clean
}

/** Canonical pathname to redirect to, or null if already canonical or excluded (static files, .well-known). */
export const canonicalizeTrailingSlash = (
    pathname: string,
    mode: TrailingSlashOption = false
): string | null => {
    if (!pathname || mode === 'preserve') return null
    const withLeading = pathname.startsWith('/') ? pathname : `/${pathname}`
    const clean = withLeading.length > 1 ? withLeading.replace(/\/+$/, '') || '/' : '/'
    if (hasStaticFileSegment(clean) || isWellKnownPath(clean)) return null
    const canonical = normalizeTrailingSlash(clean, mode)
    return canonical === withLeading ? null : canonical
}
