import { stableStringify } from './stable-stringify'
import { getRequest } from '../request/context'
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

type CacheStore =
    | { kind: 'global' }
    | { kind: 'request'; map: Map<string, unknown> }

interface InFlightRecord {
    promise: Promise<unknown> | null
    tags: string[]
    active: boolean
}

const globalStore: CacheStore = { kind: 'global' }
const requestCaches = new WeakMap<Request, Map<string, unknown>>()
const globalInFlight = new Map<string, InFlightRecord>()
const requestInFlight = new WeakMap<Map<string, unknown>, Map<string, InFlightRecord>>()

const invalidateGlobalInFlight = (key: string): void => {
    const record = globalInFlight.get(key)
    if (!record) return
    record.active = false
    globalInFlight.delete(key)
}

class GlobalMemoryCache extends MemoryCache {
    override delete(key: string): boolean {
        invalidateGlobalInFlight(key)
        return super.delete(key)
    }

    override invalidateTag(tag: string): number {
        for (const [key, record] of [...globalInFlight]) {
            if (!record.tags.includes(tag)) continue
            record.active = false
            globalInFlight.delete(key)
        }
        return super.invalidateTag(tag)
    }

    override clear(): void {
        for (const record of globalInFlight.values()) record.active = false
        globalInFlight.clear()
        super.clear()
    }

    override set<T>(key: string, data: T, options: CacheOptions = {}): void {
        // a manual write (or a new load) supersedes any in-flight load for this key
        invalidateGlobalInFlight(key)
        super.set(key, data, options)
    }
}

const globalCache = new GlobalMemoryCache()

const requestCache = (): Map<string, unknown> | null => {
    try {
        const request = getRequest()
        let cache = requestCaches.get(request)
        if (!cache) {
            cache = new Map()
            requestCaches.set(request, cache)
        }
        return cache
    } catch {
        return null
    }
}

const resolveStore = (scope: CacheScope | undefined): CacheStore | null => {
    if (scope === 'global') return globalStore
    const map = requestCache()
    return map ? { kind: 'request', map } : null
}

const inFlightFor = (store: CacheStore): Map<string, InFlightRecord> => {
    if (store.kind === 'global') return globalInFlight
    let map = requestInFlight.get(store.map)
    if (!map) {
        map = new Map()
        requestInFlight.set(store.map, map)
    }
    return map
}

type StoreRead<T> =
    | { found: true; value: T }
    | { found: false }

const readStore = <T>(store: CacheStore, key: string): StoreRead<T> => {
    if (store.kind === 'global') return globalCache.lookup<T>(key)
    if (!store.map.has(key)) return { found: false }
    return { found: true, value: store.map.get(key) as T }
}

const writeStore = <T>(
    store: CacheStore,
    key: string,
    data: T,
    options: CacheOptions | undefined
): void => {
    if (store.kind === 'global') globalCache.set(key, data, options)
    else store.map.set(key, data)
}

const runCached = async <T>(
    store: CacheStore | null,
    key: string,
    options: CacheOptions | undefined,
    load: () => Promise<T>
): Promise<T> => {
    if (!store) return load()

    const hit = readStore<T>(store, key)
    if (hit.found) return hit.value

    const inFlight = inFlightFor(store)
    const existing = inFlight.get(key)
    if (existing?.active && existing.promise) return existing.promise as Promise<T>
    if (existing && !existing.active) inFlight.delete(key)

    const record: InFlightRecord = {
        promise: null,
        tags: uniqueTags(options?.tags),
        active: true,
    }
    // register before calling load so sync invalidations (e.g. cache.delete(key)) mark this record stale
    inFlight.set(key, record)
    const promise = (async () => {
        try {
            const data = await load()
            if (record.active && inFlight.get(key) === record) {
                writeStore(store, key, data, options)
            }
            return data
        } finally {
            if (inFlight.get(key) === record) inFlight.delete(key)
            record.active = false
        }
    })()
    record.promise = promise
    return promise
}

const identityIds = new WeakMap<object, number>()
let nextIdentityId = 1

const identityId = (value: object): number => {
    let id = identityIds.get(value)
    if (!id) {
        id = nextIdentityId++
        identityIds.set(value, id)
    }
    return id
}

const bytesToHex = (bytes: Uint8Array): string => {
    let hex = ''
    for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
    return hex
}

const fallbackHash = (bytes: Uint8Array): string => {
    let first = 0x811c9dc5
    let second = 0x9e3779b9
    let third = 0x85ebca6b
    let fourth = 0xc2b2ae35
    for (const byte of bytes) {
        first = Math.imul(first ^ byte, 0x01000193)
        second = Math.imul(second ^ byte, 0x9e3779b1)
        third = Math.imul(third ^ byte, 0x85ebca77)
        fourth = Math.imul(fourth ^ byte, 0xc2b2ae3d)
    }
    const hex = (value: number): string => (value >>> 0).toString(16).padStart(8, '0')
    return `fallback:${hex(first)}${hex(second)}${hex(third)}${hex(fourth)}:${bytes.byteLength.toString(16)}`
}

const hashBytes = async (bytes: Uint8Array): Promise<string> => {
    const subtle = globalThis.crypto?.subtle
    if (subtle) {
        try {
            const digest = await subtle.digest('SHA-256', bytes as BufferSource)
            return bytesToHex(new Uint8Array(digest))
        } catch {
            // fall back to the plain deterministic cache-key hash
        }
    }
    return fallbackHash(bytes)
}

const hashBlob = async (blob: Blob): Promise<string> =>
    hashBytes(new Uint8Array(await blob.arrayBuffer()))

const compareHeaderEntries = (
    [a, av]: [string, string],
    [b, bv]: [string, string]
): number =>
    a === b ? av.localeCompare(bv) : a.localeCompare(b)

const normalizeHeaders = (headers: HeadersInit | undefined): [string, string][] => {
    if (!headers) return []
    const normalized = new Headers(headers)
    const entries: [string, string][] = []
    normalized.forEach((value, key) => entries.push([key.toLowerCase(), value]))
    return entries.sort(compareHeaderEntries)
}

const normalizeBody = async (body: BodyInit | null | undefined): Promise<unknown> => {
    if (body === undefined || body === null) return undefined
    if (typeof body === 'string') return body
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
        return { type: 'urlsearchparams', entries: [...body.entries()] }
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
        const entries = await Promise.all([...body.entries()].map(async ([key, value]) => {
            if (typeof value === 'string') return [key, value]
            const hash = await hashBlob(value)
            return [key, {
                name: value.name,
                size: value.size,
                type: value.type,
                hash,
            }]
        }))
        return { type: 'formdata', entries }
    }
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
        const hash = await hashBlob(body)
        return {
            type: 'blob',
            size: body.size,
            mime: body.type,
            hash,
        }
    }
    if (typeof ArrayBuffer !== 'undefined' && (body instanceof ArrayBuffer || ArrayBuffer.isView(body))) {
        let bytes: Uint8Array
        if (body instanceof ArrayBuffer) {
            bytes = new Uint8Array(body)
        } else {
            const view = body as ArrayBufferView
            bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
        }
        const hash = await hashBytes(bytes)
        return {
            type: 'bytes',
            size: bytes.byteLength,
            hash,
        }
    }
    return { type: 'body', id: identityId(body) }
}

const fetchOptionsKey = async (fetchOpts: Record<string, unknown>): Promise<string> => {
    const normalized: Record<string, unknown> = { ...fetchOpts }
    delete normalized.headers
    delete normalized.signal
    delete normalized.body
    normalized.headers = normalizeHeaders(fetchOpts.headers as HeadersInit | undefined)
    normalized.body = await normalizeBody(fetchOpts.body as BodyInit | null | undefined)
    return stableStringify(normalized)
}

const createAbortError = (): Error => {
    const error = new Error('The operation was aborted.')
    error.name = 'AbortError'
    return error
}

const abortReason = (signal: AbortSignal): unknown =>
    signal.reason !== undefined ? signal.reason : createAbortError()

const awaitWithSignal = <T,>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
    if (!signal) return promise
    if (signal.aborted) {
        void promise.catch(() => {})
        return Promise.reject(abortReason(signal))
    }
    return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => {
            reject(abortReason(signal))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort)
                resolve(value)
            },
            (error) => {
                signal.removeEventListener('abort', onAbort)
                reject(error)
            }
        )
    })
}

export const cachedFetch = async <T = unknown>(
    url: string,
    options: Omit<RequestInit, 'cache'> & { cache?: CacheOptions } = {}
): Promise<T> => {
    const { cache: cacheOpts, signal, ...fetchOpts } = options
    const callerSignal = signal ?? undefined
    if (callerSignal?.aborted) throw abortReason(callerSignal)
    const key = cacheOpts?.key
        ?? `fetch:${JSON.stringify([url, await fetchOptionsKey(fetchOpts)])}`
    const store = resolveStore(cacheOpts?.scope)

    const pending = runCached(store, key, cacheOpts, async () => {
        const res = await fetch(url, fetchOpts)
        if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status}`)
        return await res.json() as T
    })
    return awaitWithSignal(pending, callerSignal)
}

export const cachedOperation = async <T>(
    key: string,
    operation: () => Promise<T>,
    options: CacheOptions = {}
): Promise<T> => {
    const store = resolveStore(options.scope)
    return runCached(store, key, options, operation)
}

export const defineCache = <Args extends unknown[], Return>(
    fn: (...args: Args) => Promise<Return>,
    keyParts: string[],
    options: CacheOptions = {}
): (...args: Args) => Promise<Return> => {
    return async (...args: Args): Promise<Return> => {
        const store = resolveStore(options.scope)
        if (!store) return fn(...args)

        const key = `cache:${JSON.stringify(keyParts)}:${stableStringify(args)}`
        return runCached(store, key, options, () => fn(...args))
    }
}

const escapeKeyPart = (value: string): string =>
    value.replace(/%/g, '%25').replace(/:/g, '%3A')

type TypedCache<K extends string, T> = {
    get: (key: K) => T | undefined
    set: (key: K, data: T, opts?: CacheOptions) => void
    delete: (key: K) => boolean
}

export const createTypedCache = <K extends string, T>(prefix: string): TypedCache<K, T> => {
    const namespace = escapeKeyPart(prefix)
    const keyFor = (key: K): string => `${namespace}:${escapeKeyPart(key)}`
    return {
        get: (key) => globalCache.get<T>(keyFor(key)),
        set: (key, data, opts) => globalCache.set(keyFor(key), data, opts),
        delete: (key) => globalCache.delete(keyFor(key)),
    }
}

export { globalCache as cache }
