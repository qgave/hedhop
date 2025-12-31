import { cache as reactCache } from 'react'
import { stableStringify } from '../utils'

export interface CacheOptions {
    ttl?: number
    tags?: string[]
    key?: string
}

interface Entry<T> {
    data: T
    expires: number
    tags: string[]
}

export class MemoryCache {
    private store = new Map<string, Entry<unknown>>()
    private tagIndex = new Map<string, Set<string>>()
    private maxItems: number

    constructor(maxItems = 1000) {
        this.maxItems = maxItems
    }

    get<T>(key: string): T | undefined {
        const entry = this.store.get(key) as Entry<T> | undefined
        if (!entry) return undefined
        if (entry.expires > 0 && Date.now() > entry.expires) {
            this.delete(key)
            return undefined
        }
        return entry.data
    }

    set<T>(key: string, data: T, options: CacheOptions = {}): void {
        if (this.store.size >= this.maxItems) {
            const oldest = this.store.keys().next().value
            if (oldest) this.delete(oldest)
        }

        const tags = options.tags ?? []
        this.store.set(key, {
            data,
            expires: options.ttl ? Date.now() + options.ttl * 1000 : 0,
            tags,
        })

        for (const tag of tags) {
            let set = this.tagIndex.get(tag)
            if (!set) {
                set = new Set()
                this.tagIndex.set(tag, set)
            }
            set.add(key)
        }
    }

    delete(key: string): boolean {
        const entry = this.store.get(key)
        if (entry) {
            for (const tag of entry.tags) this.tagIndex.get(tag)?.delete(key)
        }
        return this.store.delete(key)
    }

    invalidateTag(tag: string): number {
        const keys = this.tagIndex.get(tag)
        if (!keys) return 0
        let count = 0
        for (const key of keys) {
            if (this.delete(key)) count++
        }
        this.tagIndex.delete(tag)
        return count
    }

    clear(): void {
        this.store.clear()
        this.tagIndex.clear()
    }
}

const globalCache = new MemoryCache()

export async function cachedFetch<T = unknown>(
    url: string,
    options: Omit<RequestInit, 'cache'> & { cache?: CacheOptions } = {}
): Promise<T> {
    const { cache: cacheOpts, ...fetchOpts } = options
    const key = cacheOpts?.key ?? `fetch:${url}:${stableStringify(fetchOpts)}`

    const hit = globalCache.get<T>(key)
    if (hit !== undefined) return hit

    const res = await fetch(url, fetchOpts)
    if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status}`)

    const data = await res.json() as T
    globalCache.set(key, data, cacheOpts)
    return data
}

export async function cachedOperation<T>(
    key: string,
    operation: () => Promise<T>,
    options: CacheOptions = {}
): Promise<T> {
    const hit = globalCache.get<T>(key)
    if (hit !== undefined) return hit

    const data = await operation()
    globalCache.set(key, data, options)
    return data
}

export function defineCache<Args extends unknown[], Return>(
    fn: (...args: Args) => Promise<Return>,
    keyParts: string[],
    options: CacheOptions = {}
): (...args: Args) => Promise<Return> {
    const memoized = reactCache(fn)
    return async (...args: Args): Promise<Return> => {
        const key = `cache:${keyParts.join(':')}:${stableStringify(args)}`
        const hit = globalCache.get<Return>(key)
        if (hit !== undefined) return hit

        const result = await memoized(...args)
        globalCache.set(key, result, options)
        return result
    }
}

type TypedCache<K extends string, T> = {
    get: (key: K) => T | undefined
    set: (key: K, data: T, opts?: CacheOptions) => void
    delete: (key: K) => boolean
}

export function createTypedCache<K extends string, T>(prefix: string): TypedCache<K, T> {
    return {
        get: (key) => globalCache.get<T>(`${prefix}:${key}`),
        set: (key, data, opts) => globalCache.set(`${prefix}:${key}`, data, opts),
        delete: (key) => globalCache.delete(`${prefix}:${key}`),
    }
}

export { globalCache as cache }
