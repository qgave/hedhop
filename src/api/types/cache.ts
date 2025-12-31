export interface CacheHints {
    shell?: boolean
    maxAge?: number
    swr?: number
    tags?: string[]
}

const DEFAULTS = { maxAge: 3600, swr: 86400 } as const

export function cache(hints: CacheHints = {}): CacheHints {
    if (hints.maxAge !== undefined && hints.maxAge < 0) throw new Error(`maxAge=${hints.maxAge} invalid, must be >= 0`)
    if (hints.swr !== undefined && hints.swr < 0) throw new Error(`swr=${hints.swr} invalid, must be >= 0`)
    return { ...DEFAULTS, ...hints }
}
