const DEFAULT_TTL_MS = 5 * 60 * 1000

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
}

const clientCache = new Map<string, QueryState>()

function getState<T>(key: string): QueryState<T> {
    let state = clientCache.get(key) as QueryState<T> | undefined
    if (!state) {
        state = { status: 'idle', data: null, error: null, updatedAt: 0, promise: null }
        clientCache.set(key, state)
    }
    return state
}

const isServer = typeof window === 'undefined'

export async function query<T>(
    queryFn: () => Promise<T>,
    options: QueryOptions
): Promise<T> {
    if (isServer) return queryFn()

    const { cacheKey, ttl = DEFAULT_TTL_MS } = options
    const state = getState<T>(cacheKey)
    const now = performance.now()
    const age = now - state.updatedAt

    if (state.status === 'success' && age < ttl) return state.data as T
    if (state.status === 'loading' && state.promise) return state.promise

    state.status = 'loading'
    state.promise = queryFn()
        .then(data => {
            state.data = data
            state.status = 'success'
            state.updatedAt = performance.now()
            state.error = null
            state.promise = null
            return data
        })
        .catch(err => {
            state.error = err instanceof Error ? err : new Error(String(err))
            state.status = 'error'
            state.promise = null
            throw state.error
        })

    return state.promise
}

export function optimistic<T>(cacheKey: string, updater: (current: T | null) => T): void {
    const state = getState<T>(cacheKey)
    state.data = updater(state.data)
    state.updatedAt = performance.now()
}

export function invalidate(key: string): void {
    const state = clientCache.get(key)
    if (state) state.updatedAt = 0
}

export function clearQueries(): void {
    clientCache.clear()
}


