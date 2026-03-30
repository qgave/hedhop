const DEFAULT_TTL_MS = 5 * 60 * 1000
const MAX_CLIENT_QUERIES = 1000

export interface QueryOptions {
    ttl?: number
    cacheKey: string
}

type Status = 'idle' | 'loading' | 'success' | 'error'

interface QueryState<T = unknown> {
    status: Status
    data: T | null
    error: Error | null
    updatedAt: number
    promise: Promise<T> | null
    requestId: number
}

const clientCache = new Map<string, QueryState>()
const listeners = new Map<string, Set<() => void>>()

const createState = <T>(): QueryState<T> => ({
    status: 'idle',
    data: null,
    error: null,
    updatedAt: 0,
    promise: null,
    requestId: 0,
})

const getState = <T>(key: string): QueryState<T> => {
    const existing = clientCache.get(key) as QueryState<T> | undefined
    if (existing) {
        clientCache.delete(key)
        clientCache.set(key, existing)
        return existing
    }
    const state = createState<T>()
    if (clientCache.size >= MAX_CLIENT_QUERIES) {
        const oldest = clientCache.keys().next().value
        if (oldest !== undefined) {
            const evicted = clientCache.get(oldest)
            if (evicted) evicted.requestId++
            clientCache.delete(oldest)
        }
    }
    clientCache.set(key, state)
    return state
}

const notify = (key: string): void => {
    const set = listeners.get(key)
    if (!set) return
    for (const listener of set) {
        try {
            listener()
        } catch (error) {
            console.error('[Hedhop] Query listener failed:', error)
        }
    }
}

export const subscribeQuery = (key: string, listener: () => void): () => void => {
    if (isServer()) return () => {}
    let set = listeners.get(key)
    if (!set) {
        set = new Set()
        listeners.set(key, set)
    }
    set.add(listener)
    return () => {
        set.delete(listener)
        if (set.size === 0) listeners.delete(key)
    }
}

const isServer = (): boolean => typeof window === 'undefined'

const isCurrent = <T>(key: string, state: QueryState<T>, requestId: number): boolean =>
    state.requestId === requestId && clientCache.get(key) === state

const toError = (err: unknown): Error =>
    err instanceof Error ? err : new Error(String(err))

const commitSuccess = <T>(key: string, state: QueryState<T>, data: T): void => {
    state.data = data
    state.status = 'success'
    state.updatedAt = performance.now()
    state.error = null
    state.promise = null
    notify(key)
}

const commitError = <T>(key: string, state: QueryState<T>, error: Error): void => {
    state.error = error
    state.status = 'error'
    state.promise = null
    notify(key)
}

const resetState = <T>(state: QueryState<T>): void => {
    state.requestId++
    state.updatedAt = 0
    state.status = 'idle'
    state.error = null
    state.promise = null
}

export const query = async <T>(
    queryFn: () => Promise<T>,
    options: QueryOptions
): Promise<T> => {
    if (isServer()) return queryFn()

    const { cacheKey, ttl = DEFAULT_TTL_MS } = options
    const state = getState<T>(cacheKey)
    const now = performance.now()
    const age = now - state.updatedAt

    if (state.status === 'success' && age < ttl) return state.data as T
    if (state.status === 'loading' && state.promise) return state.promise

    const requestId = ++state.requestId
    state.status = 'loading'
    state.error = null

    const promise = Promise.resolve()
        .then(queryFn)
        .then(data => {
            if (isCurrent(cacheKey, state, requestId)) {
                commitSuccess(cacheKey, state, data)
            }
            return data
        })
        .catch((err: unknown) => {
            const error = toError(err)
            if (isCurrent(cacheKey, state, requestId)) {
                commitError(cacheKey, state, error)
            }
            throw error
        })

    state.promise = promise
    return promise
}

export const optimistic = <T>(cacheKey: string, updater: (current: T | null) => T): void => {
    if (isServer()) return
    const state = getState<T>(cacheKey)
    const next = updater(state.data)
    state.data = next
    state.status = 'success'
    state.error = null
    state.updatedAt = performance.now()
    // bump requestId so a stale in-flight response can't overwrite the optimistic value later
    state.requestId++
    state.promise = null
    notify(cacheKey)
}

export const invalidate = (key: string): void => {
    if (isServer()) return
    const state = clientCache.get(key)
    if (state) resetState(state)
    notify(key)
}

export const clearQueries = (): void => {
    if (isServer()) return
    clientCache.forEach((state) => {
        state.requestId++
        state.promise = null
    })
    clientCache.clear()
    for (const key of [...listeners.keys()]) notify(key)
}
