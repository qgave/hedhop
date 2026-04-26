import { normalizeBase, type TrailingSlashOption } from './path'
import type { RouterConfig } from '../types'
import { normalizeErrorStatus } from '../shared/errors/http'

export { sanitizeStatusText } from '../shared/errors/http'

declare const __HEDHOP_DEBUG__: boolean | undefined
declare const __HEDHOP_BASE__: string | undefined
declare const __HEDHOP_TRAILING_SLASH__: TrailingSlashOption | undefined

export type MatchOptions = {
    url?: string
    request?: Request
    skipApi?: boolean
    method?: string
    resolveProgressiveForm?: (request: Request) => Promise<FormData | undefined>
}

type RouterSettings = {
    base: string
    trailingSlash: TrailingSlashOption
}

type CompatibleRouterConfig = RouterConfig & {
    base?: string
    trailingSlash?: TrailingSlashOption
    routing?: {
        base?: string
        trailingSlash?: TrailingSlashOption
    }
}

type GlobalRouterFlags = {
    __HEDHOP_BASE__?: unknown
    __HEDHOP_TRAILING_SLASH__?: unknown
}

export const MAX_REWRITE_DEPTH = 10

const isProductionRuntime = (): boolean => {
    if (typeof process !== 'undefined' && process.env?.NODE_ENV) {
        return process.env.NODE_ENV === 'production'
    }
    if (typeof __HEDHOP_DEBUG__ !== 'undefined') return !__HEDHOP_DEBUG__
    return false
}

export const isValidStatus = (status: number): boolean =>
    normalizeErrorStatus(status) === status

export const shouldShowErrorDetails = (config: RouterConfig): boolean =>
    Boolean(config.debug) || !isProductionRuntime()

export const logDebugError = (config: RouterConfig, message: string, error: unknown): void => {
    if (config.debug) {
        console.error(`[Hedhop Router] ${message}:`, error)
    }
}

const isTrailingSlashOption = (value: unknown): value is TrailingSlashOption =>
    typeof value === 'boolean' || value === 'remove' || value === 'add' || value === 'preserve'

const readGlobalBase = (): string | undefined => {
    if (typeof __HEDHOP_BASE__ !== 'undefined') return __HEDHOP_BASE__
    const value = (globalThis as GlobalRouterFlags).__HEDHOP_BASE__
    return typeof value === 'string' ? value : undefined
}

const readGlobalTrailingSlash = (): TrailingSlashOption | undefined => {
    if (typeof __HEDHOP_TRAILING_SLASH__ !== 'undefined') return __HEDHOP_TRAILING_SLASH__
    const value = (globalThis as GlobalRouterFlags).__HEDHOP_TRAILING_SLASH__
    return isTrailingSlashOption(value) ? value : undefined
}

const readConfiguredBase = (config: CompatibleRouterConfig): string => {
    if (config.base) return config.base
    if (config.routing?.base) return config.routing.base
    return readGlobalBase() ?? '/'
}

const readConfiguredTrailingSlash = (config: CompatibleRouterConfig): TrailingSlashOption => {
    if (config.trailingSlash !== undefined) return config.trailingSlash
    if (config.routing?.trailingSlash !== undefined) return config.routing.trailingSlash
    return readGlobalTrailingSlash() ?? false
}

export const readRouterSettings = (config: RouterConfig): RouterSettings => {
    const compat = config as CompatibleRouterConfig
    return {
        base: normalizeBase(readConfiguredBase(compat)),
        trailingSlash: readConfiguredTrailingSlash(compat),
    }
}
