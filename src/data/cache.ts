import type { CacheScope } from '../types/cache'
export interface CacheOptions {
    /** Time-to-live in seconds. Applied to global entries. */
    ttl?: number
    /** Tags for invalidation. Applied to global entries. */
    tags?: string[]
    key?: string
    /** `request` (default) is per-Request, safe for user data; `global` is process-wide, public data only. */
    scope?: CacheScope
}

interface Entry<T> {
    data: T
    expires: number
    tags: string[]
}

const resolveExpiry = (ttl: number | undefined): number =>
    ttl ? Date.now() + ttl * 1000 : 0

const uniqueTags = (tags: string[] | undefined): string[] =>
    [...new Set(tags ?? [])]

const isExpired = (entry: Entry<unknown>, now: number): boolean =>
    entry.expires > 0 && now > entry.expires

const linkTags = (
    tagIndex: Map<string, Set<string>>,
    key: string,
    tags: string[]
): void => {
    for (const tag of tags) {
        let keys = tagIndex.get(tag)
        if (!keys) {
            keys = new Set()
            tagIndex.set(tag, keys)
        }
        keys.add(key)
    }
}

const unlinkTags = (
    tagIndex: Map<string, Set<string>>,
    key: string,
    tags: string[]
): void => {
    for (const tag of tags) {
        const keys = tagIndex.get(tag)
        if (!keys) continue
        keys.delete(key)
        if (keys.size === 0) tagIndex.delete(tag)
    }
}

export class MemoryCache {
    private store = new Map<string, Entry<unknown>>()
    private tagIndex = new Map<string, Set<string>>()
    private maxItems: number

    constructor(maxItems = 1000) {
        this.maxItems = maxItems
    }

    lookup<T>(key: string): { found: true; value: T } | { found: false } {
        const entry = this.store.get(key) as Entry<T> | undefined
        if (!entry) return { found: false }
        if (isExpired(entry, Date.now())) {
            this.delete(key)
            return { found: false }
        }
        return { found: true, value: entry.data }
    }

    get<T>(key: string): T | undefined {
        const result = this.lookup<T>(key)
        return result.found ? result.value : undefined
    }

    has(key: string): boolean {
        const entry = this.store.get(key)
        if (!entry) return false
        if (isExpired(entry, Date.now())) {
            this.delete(key)
            return false
        }
        return true
    }

    set<T>(key: string, data: T, options: CacheOptions = {}): void {
        if (this.store.has(key)) this.delete(key)
        if (this.store.size >= this.maxItems) {
            const oldest = this.store.keys().next().value
            if (oldest) this.delete(oldest)
        }

        const tags = uniqueTags(options.tags)
        this.store.set(key, {
            data,
            expires: resolveExpiry(options.ttl),
            tags,
        })
        linkTags(this.tagIndex, key, tags)
    }

    delete(key: string): boolean {
        const entry = this.store.get(key)
        if (entry) unlinkTags(this.tagIndex, key, entry.tags)
        return this.store.delete(key)
    }

    invalidateTag(tag: string): number {
        const keys = this.tagIndex.get(tag)
        if (!keys) return 0
        let count = 0
        for (const key of [...keys]) {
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

