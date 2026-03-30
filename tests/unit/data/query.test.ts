import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearQueries, invalidate, optimistic, query, subscribeQuery } from '../../../src/data/query'

beforeEach(() => {
    vi.stubGlobal('window', {})
    clearQueries()
})

afterEach(() => {
    clearQueries()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

const deferred = <T>() => {
    let resolve!: (value: T) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

describe('query cache', () => {
    it('does not let an invalidated request overwrite newer state', async () => {
        const first = deferred<string>()
        const pending = query(() => first.promise, { cacheKey: 'race' })

        invalidate('race')
        expect(await query(async () => 'fresh', { cacheKey: 'race' })).toBe('fresh')

        first.resolve('stale')
        expect(await pending).toBe('stale')

        let calls = 0
        const current = await query(async () => {
            calls++
            return 'third'
        }, { cacheKey: 'race' })
        expect(current).toBe('fresh')
        expect(calls).toBe(0)
    })

    it('does not let an in-flight request resurrect cleared state', async () => {
        const first = deferred<string>()
        const pending = query(() => first.promise, { cacheKey: 'cleared' })

        clearQueries()
        expect(await query(async () => 'new', { cacheKey: 'cleared' })).toBe('new')

        first.resolve('old')
        await pending

        expect(await query(async () => 'third', { cacheKey: 'cleared' })).toBe('new')
    })

    it('notifies listeners when a query fails and retries on the next call', async () => {
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('failure', listener)

        await expect(query(async () => {
            throw new Error('boom')
        }, { cacheKey: 'failure' })).rejects.toThrow('boom')
        expect(listener).toHaveBeenCalledTimes(1)

        await expect(query(async () => 'recovered', { cacheKey: 'failure' })).resolves.toBe('recovered')
        expect(listener).toHaveBeenCalledTimes(2)
        unsubscribe()
    })

    it('stops notifying unsubscribed listeners', () => {
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('unsub', listener)
        unsubscribe()
        invalidate('unsub')
        expect(listener).not.toHaveBeenCalled()
    })

    it('serves cached values within the TTL', async () => {
        let calls = 0
        const load = async () => ++calls
        expect(await query(load, { cacheKey: 'ttl', ttl: 60_000 })).toBe(1)
        expect(await query(load, { cacheKey: 'ttl', ttl: 60_000 })).toBe(1)
        expect(calls).toBe(1)
    })

    it('deduplicates concurrent calls and invokes the loader once', async () => {
        const pending = deferred<string>()
        let calls = 0
        const load = () => {
            calls++
            return pending.promise
        }

        const first = query(load, { cacheKey: 'dedupe' })
        const second = query(load, { cacheKey: 'dedupe' })
        pending.resolve('value')

        expect(await Promise.all([first, second])).toEqual(['value', 'value'])
        expect(calls).toBe(1)
    })

    it('refetches when the TTL has elapsed', async () => {
        const now = vi.spyOn(performance, 'now')
        try {
            now.mockReturnValue(1_000)
            let calls = 0
            const load = async () => ++calls

            expect(await query(load, { cacheKey: 'ttl-expiry', ttl: 100 })).toBe(1)
            now.mockReturnValue(1_050)
            expect(await query(load, { cacheKey: 'ttl-expiry', ttl: 100 })).toBe(1)
            now.mockReturnValue(1_150)
            expect(await query(load, { cacheKey: 'ttl-expiry', ttl: 100 })).toBe(2)
            expect(calls).toBe(2)
        } finally {
            now.mockRestore()
        }
    })

    it('refetches at the exact TTL boundary (age === ttl)', async () => {
        const now = vi.spyOn(performance, 'now')
        try {
            now.mockReturnValue(1_000)
            let calls = 0
            const load = async () => ++calls

            expect(await query(load, { cacheKey: 'ttl-boundary', ttl: 100 })).toBe(1)
            now.mockReturnValue(1_099)
            expect(await query(load, { cacheKey: 'ttl-boundary', ttl: 100 })).toBe(1)
            expect(calls).toBe(1)

            now.mockReturnValue(1_100)
            expect(await query(load, { cacheKey: 'ttl-boundary', ttl: 100 })).toBe(2)
            expect(calls).toBe(2)
        } finally {
            now.mockRestore()
        }
    })

    it('uses the 5-minute default TTL when ttl is omitted', async () => {
        const defaultTtlMs = 5 * 60 * 1000
        const now = vi.spyOn(performance, 'now')
        try {
            now.mockReturnValue(10_000)
            let calls = 0
            const load = async () => ++calls

            expect(await query(load, { cacheKey: 'ttl-default' })).toBe(1)
            now.mockReturnValue(10_000 + defaultTtlMs - 1)
            expect(await query(load, { cacheKey: 'ttl-default' })).toBe(1)
            expect(calls).toBe(1)

            now.mockReturnValue(10_000 + defaultTtlMs)
            expect(await query(load, { cacheKey: 'ttl-default' })).toBe(2)
            expect(calls).toBe(2)
        } finally {
            now.mockRestore()
        }
    })

    it('applies optimistic updates and notifies subscribers', async () => {
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('optimistic', listener)

        optimistic<number>('optimistic', (current) => {
            expect(current).toBeNull()
            return 7
        })
        expect(listener).toHaveBeenCalledTimes(1)

        let calls = 0
        const load = async () => {
            calls++
            return 99
        }
        expect(await query(load, { cacheKey: 'optimistic', ttl: 60_000 })).toBe(7)
        expect(calls).toBe(0)

        optimistic<number>('optimistic', (current) => {
            expect(current).toBe(7)
            return current + 1
        })
        expect(await query(load, { cacheKey: 'optimistic', ttl: 60_000 })).toBe(8)
        expect(calls).toBe(0)
        unsubscribe()
    })

    it('isolates throwing listeners and still notifies the rest', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const bad = vi.fn(() => {
                throw new Error('listener boom')
            })
            const good = vi.fn()
            const unsubscribeBad = subscribeQuery('listener-error', bad)
            const unsubscribeGood = subscribeQuery('listener-error', good)

            await expect(query(async () => 'ok', { cacheKey: 'listener-error' }))
                .resolves.toBe('ok')
            expect(bad).toHaveBeenCalledTimes(1)
            expect(good).toHaveBeenCalledTimes(1)
            expect(errorSpy).toHaveBeenCalled()

            // The successful result is still cached even though a listener threw.
            expect(await query(async () => 'unused', {
                cacheKey: 'listener-error',
                ttl: 60_000,
            })).toBe('ok')
            unsubscribeBad()
            unsubscribeGood()
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('keeps optimistic values when an earlier in-flight request resolves later', async () => {
        const pending = deferred<string>()
        const inFlight = query(() => pending.promise, { cacheKey: 'optimistic-race' })

        optimistic<string>('optimistic-race', () => 'optimistic')
        pending.resolve('stale-server')

        expect(await inFlight).toBe('stale-server')
        expect(await query(async () => 'fresh', {
            cacheKey: 'optimistic-race',
            ttl: 60_000,
        })).toBe('optimistic')
    })

    it('keeps optimistic values when an earlier in-flight request rejects later', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const pending = deferred<string>()
            const inFlight = query(() => pending.promise, { cacheKey: 'optimistic-reject-race' })
            const listener = vi.fn()
            const unsubscribe = subscribeQuery('optimistic-reject-race', listener)

            optimistic<string>('optimistic-reject-race', () => 'optimistic')
            pending.reject(new Error('stale failure'))

            await expect(inFlight).rejects.toThrow('stale failure')
            expect(await query(async () => 'fresh', {
                cacheKey: 'optimistic-reject-race',
                ttl: 60_000,
            })).toBe('optimistic')
            expect(listener).toHaveBeenCalledTimes(1)
            unsubscribe()
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('invalidates cached values, notifies listeners, and allows a refetch', async () => {
        let calls = 0
        const load = async () => ++calls
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('invalidate', listener)

        expect(await query(load, { cacheKey: 'invalidate', ttl: 60_000 })).toBe(1)
        invalidate('invalidate')
        expect(listener).toHaveBeenCalledTimes(2)
        expect(await query(load, { cacheKey: 'invalidate', ttl: 60_000 })).toBe(2)
        unsubscribe()
    })

    it('notifies listeners when invalidating an unknown key', () => {
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('invalidate-unknown', listener)
        invalidate('invalidate-unknown')
        expect(listener).toHaveBeenCalledTimes(1)
        unsubscribe()
    })

    it('notifies listeners on clear and keeps subscriptions alive', async () => {
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('clear', listener)
        let calls = 0
        const load = async () => ++calls

        expect(await query(load, { cacheKey: 'clear', ttl: 60_000 })).toBe(1)
        clearQueries()
        expect(listener).toHaveBeenCalledTimes(2)
        expect(await query(load, { cacheKey: 'clear', ttl: 60_000 })).toBe(2)
        clearQueries()
        expect(listener).toHaveBeenCalledTimes(4)
        unsubscribe()
    })

    it('wraps non-Error failures and notifies listeners', async () => {
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('non-error', listener)

        const pending = query(async () => {
            throw 'boom'
        }, { cacheKey: 'non-error' })

        await expect(pending).rejects.toBeInstanceOf(Error)
        await expect(pending).rejects.toThrow('boom')
        expect(listener).toHaveBeenCalledTimes(1)
        unsubscribe()
    })

    it('keeps cache mutations and subscriptions inert on the server', async () => {
        vi.stubGlobal('window', undefined)
        const listener = vi.fn()
        const unsubscribe = subscribeQuery('server-guards', listener)
        vi.stubGlobal('window', {})
        invalidate('server-guards')
        expect(listener).not.toHaveBeenCalled()
        vi.stubGlobal('window', undefined)
        optimistic('server-guards', () => 'optimistic')
        invalidate('server-guards')
        clearQueries()
        expect(listener).not.toHaveBeenCalled()
        expect(await query(async () => 'fresh', { cacheKey: 'server-guards' })).toBe('fresh')
        unsubscribe()
    })

    it('evicts the least-recently-used query when the client cache reaches its limit', async () => {
        for (let index = 0; index < 1000; index++) {
            optimistic<number>(`query-lru-${index}`, () => index)
        }
        // Touch the oldest key so it becomes the most recently used.
        expect(await query(async () => -1, { cacheKey: 'query-lru-0' })).toBe(0)
        optimistic<number>('query-lru-1000', () => 1000)

        let refetched = false
        expect(await query(async () => {
            refetched = true
            return 42
        }, { cacheKey: 'query-lru-1' })).toBe(42)
        expect(refetched).toBe(true)
        expect(await query(async () => -1, { cacheKey: 'query-lru-0' })).toBe(0)
        expect(await query(async () => -1, { cacheKey: 'query-lru-1000' })).toBe(1000)
    })

    it('runs directly on the server without caching', async () => {
        vi.stubGlobal('window', undefined)
        let calls = 0
        const load = async () => ++calls

        expect(await query(load, { cacheKey: 'server' })).toBe(1)
        expect(await query(load, { cacheKey: 'server' })).toBe(2)
    })
})
