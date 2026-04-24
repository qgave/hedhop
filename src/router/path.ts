import { sanitizeRedirectTarget } from '../shared/utils/redirect-target'
import { normalizeTrailingSlash, type TrailingSlashOption } from '../shared/utils/trailing-slash'

export { normalizeTrailingSlash }
export type { TrailingSlashOption }

export const normalizeBase = (base: string | undefined): string => {
    if (!base || base === '/') return '/'
    const withLeading = base.startsWith('/') ? base : `/${base}`
    const withoutTrailing = withLeading.replace(/\/+$/, '')
    return withoutTrailing || '/'
}

/** Strip base only on a segment boundary: '/application' must never match '/app'; other paths are returned unchanged. */
export const stripBasePath = (pathname: string, base?: string): string => {
    const normalizedBase = normalizeBase(base)
    if (normalizedBase === '/') return pathname || '/'
    if (pathname === normalizedBase) return '/'
    if (pathname.startsWith(`${normalizedBase}/`)) return pathname.slice(normalizedBase.length)
    return pathname
}

const SAFE_REDIRECT_BASE = {
    href: 'http://hedhop.local/',
    origin: 'http://hedhop.local',
} as const

export const isSafeRedirectTarget = (target: unknown): target is string =>
    typeof target === 'string' &&
    target.length > 0 &&
    sanitizeRedirectTarget(target, SAFE_REDIRECT_BASE) !== null
