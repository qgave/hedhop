import { AsyncLocalStorage } from 'node:async_hooks'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryCache, cache, cachedFetch, cachedOperation, createTypedCache, defineCache } from '../../../src/data/cache'
import { requestContext, setContextStorage } from '../../../src/request/context'
import { unstable_cache } from '../../../src/public/server'

const noopContextStorage = {
    getStore: () => undefined,
    run: <R>(_: unknown, callback: () => R): R => callback(),
}

afterEach(() => {
    cache.clear()
    setContextStorage(noopContextStorage)
    vi.useRealTimers()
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

describe('MemoryCache', () => {
    it('expires entries by TTL', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('key', 'value', { ttl: 1 })
        expect(cache.get('key')).toBe('value')

        vi.advanceTimersByTime(1_100)
        expect(cache.get('key')).toBeUndefined()
    })

    it('invalidates by tag', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['notes'] })
        cache.set('b', 2, { tags: ['notes'] })
        cache.set('c', 3, { tags: ['other'] })

        expect(cache.invalidateTag('notes')).toBe(2)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.get('c')).toBe(3)
    })

    it('evicts the oldest entry when full', () => {
        const cache = new MemoryCache(2)
        cache.set('a', 1)
        cache.set('b', 2)
        cache.set('c', 3)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.get('b')).toBe(2)
        expect(cache.get('c')).toBe(3)
    })

    it('does not evict when overwriting an existing key at capacity', () => {
        const cache = new MemoryCache(2)
        cache.set('a', 1)
        cache.set('b', 2)
        cache.set('b', 3)
        expect(cache.get('a')).toBe(1)
        expect(cache.get('b')).toBe(3)
    })

    it('removes old tag links when overwriting a key', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['old'] })
        cache.set('a', 2, { tags: ['new'] })

        expect(cache.invalidateTag('old')).toBe(0)
        expect(cache.get('a')).toBe(2)
        expect(cache.invalidateTag('new')).toBe(1)
        expect(cache.get('a')).toBeUndefined()
    })

    it('deduplicates tags and invalidates through any linked tag', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['one', 'one', 'two'] })
        cache.set('b', 2, { tags: ['two'] })

        expect(cache.invalidateTag('one')).toBe(1)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.get('b')).toBe(2)
        expect(cache.invalidateTag('two')).toBe(1)
        expect(cache.get('b')).toBeUndefined()
        expect(cache.invalidateTag('missing')).toBe(0)
    })

    it('treats ttl as seconds and ttl 0 as no expiry', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('seconds', 'v', { ttl: 2 })
        cache.set('forever', 'v', { ttl: 0 })

        vi.advanceTimersByTime(1_500)
        expect(cache.get('seconds')).toBe('v')
        vi.advanceTimersByTime(600)
        expect(cache.get('seconds')).toBeUndefined()
        expect(cache.get('forever')).toBe('v')
    })

    it('drops tag links when an entry expires', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('a', 1, { ttl: 1, tags: ['expiring'] })

        vi.advanceTimersByTime(1_100)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.invalidateTag('expiring')).toBe(0)
    })

    it('removes tag links on delete and clear', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['shared'] })
        expect(cache.delete('a')).toBe(true)
        expect(cache.delete('a')).toBe(false)
        expect(cache.invalidateTag('shared')).toBe(0)

        cache.set('b', 2, { tags: ['shared'] })
        cache.clear()
        expect(cache.get('b')).toBeUndefined()
        expect(cache.invalidateTag('shared')).toBe(0)
    })

    it('evicts entries in insertion order and refreshes an overwritten key', () => {
        const cache = new MemoryCache(2)
        cache.set('a', 1)
        cache.set('b', 2)
        cache.set('a', 3)
        cache.set('c', 4)

        expect(cache.get('a')).toBe(3)
        expect(cache.get('b')).toBeUndefined()
        expect(cache.get('c')).toBe(4)
    })

    it('tracks stored undefined values with has()', () => {
        const cache = new MemoryCache()
        cache.set('missing', undefined)
        expect(cache.has('missing')).toBe(true)
        expect(cache.get('missing')).toBeUndefined()
        expect(cache.delete('missing')).toBe(true)
        expect(cache.has('missing')).toBe(false)
    })

    it('expires exactly one millisecond after the TTL boundary', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('key', 'value', { ttl: 1 })
        vi.advanceTimersByTime(1000)
        expect(cache.has('key')).toBe(true)
        expect(cache.get('key')).toBe('value')
        vi.advanceTimersByTime(1)
        expect(cache.has('key')).toBe(false)
        expect(cache.get('key')).toBeUndefined()
    })
})

describe('createTypedCache', () => {
    it('namespaces keys by prefix', () => {
        const prefix = `typed-${Date.now()}-${Math.random()}`
        const typed = createTypedCache<'item', number>(prefix)
        typed.set('item', 42)
        expect(typed.get('item')).toBe(42)
        expect(cache.get(`${prefix}:item`)).toBe(42)
        expect(typed.delete('item')).toBe(true)
        expect(typed.get('item')).toBeUndefined()
    })

    it('escapes colons so prefix/key concatenation cannot collide', () => {
        const base = `typed-escape-${Date.now()}-${Math.random()}`
        const first = createTypedCache<'b', number>(`${base}:a`)
        const second = createTypedCache<'a:b', number>(base)

        first.set('b', 1)
        expect(second.get('a:b')).toBeUndefined()
        second.set('a:b', 2)
        expect(first.get('b')).toBe(1)
        expect(second.get('a:b')).toBe(2)
        expect(cache.get(`${base}:a:b`)).toBeUndefined()
        first.delete('b')
        second.delete('a:b')
    })
})

describe('cachedOperation scope', () => {
    it('does not leak across requests by default', async () => {
        let calls = 0
        const operation = async () => ++calls

        await cachedOperation('request-scope-test', operation)
        await cachedOperation('request-scope-test', operation)

        expect(calls).toBe(2)
    })

    it('caches explicitly global operations', async () => {
        let calls = 0
        const key = `global-scope-test-${Date.now()}-${Math.random()}`
        const operation = async () => ++calls

        await cachedOperation(key, operation, { scope: 'global' })
        await cachedOperation(key, operation, { scope: 'global' })

        expect(calls).toBe(1)
    })

    it('deduplicates concurrent global operations and retries after failures', async () => {
        const key = `global-single-flight-${Date.now()}-${Math.random()}`
        let calls = 0
        const operation = async () => {
            calls++
            await Promise.resolve()
            return calls
        }

        const [first, second] = await Promise.all([
            cachedOperation(key, operation, { scope: 'global' }),
            cachedOperation(key, operation, { scope: 'global' }),
        ])
        expect(calls).toBe(1)
        expect(first).toBe(1)
        expect(second).toBe(1)

        const failingKey = `global-failure-${Date.now()}-${Math.random()}`
        let attempts = 0
        const failing = async () => {
            attempts++
            if (attempts === 1) throw new Error('nope')
            return 'ok'
        }
        await expect(cachedOperation(failingKey, failing, { scope: 'global' })).rejects.toThrow('nope')
        expect(await cachedOperation(failingKey, failing, { scope: 'global' })).toBe('ok')
        expect(attempts).toBe(2)
    })

    it('deduplicates concurrent operations within one request', async () => {
        setContextStorage(new AsyncLocalStorage())
        let calls = 0
        const operation = async () => {
            calls++
            await Promise.resolve()
            return calls
        }
        const request = new Request('https://app.test/request-cache')

        const values = await requestContext.run({ request, config: {} }, () => Promise.all([
            cachedOperation('request-single-flight', operation),
            cachedOperation('request-single-flight', operation),
        ]))

        expect(values).toEqual([1, 1])
        expect(calls).toBe(1)
    })

    it('reuses cached values within one Request and isolates distinct Requests', async () => {
        setContextStorage(new AsyncLocalStorage())
        let calls = 0
        const operation = async () => ++calls
        const first = new Request('https://app.test/request-a')
        const second = new Request('https://app.test/request-b')

        const firstRun = await requestContext.run({ request: first, config: {} }, async () => [
            await cachedOperation('request-scoped-hit', operation),
            await cachedOperation('request-scoped-hit', operation),
        ])
        const secondRun = await requestContext.run({ request: second, config: {} }, () =>
            cachedOperation('request-scoped-hit', operation)
        )

        expect(firstRun).toEqual([1, 1])
        expect(secondRun).toBe(2)
        expect(calls).toBe(2)
    })

    it('cleans up failed in-flight request operations so they can retry', async () => {
        setContextStorage(new AsyncLocalStorage())
        const request = new Request('https://app.test/request-failure')
        let attempts = 0
        const operation = async () => {
            attempts++
            if (attempts === 1) throw new Error('request failed')
            return 'ok'
        }

        await requestContext.run({ request, config: {} }, async () => {
            await expect(cachedOperation('request-failure', operation)).rejects.toThrow('request failed')
            expect(await cachedOperation('request-failure', operation)).toBe('ok')
            expect(await cachedOperation('request-failure', operation)).toBe('ok')
        })
        expect(attempts).toBe(2)
    })

    it('stores global operations with tags and ttl on the shared cache', async () => {
        const suffix = `${Date.now()}-${Math.random()}`
        const key = `global-tags-${suffix}`
        const tag = `global-tag-${suffix}`
        let calls = 0
        const operation = async () => ++calls

        expect(await cachedOperation(key, operation, {
            scope: 'global',
            tags: [tag],
            ttl: 60,
        })).toBe(1)
        expect(cache.get(key)).toBe(1)
        expect(cache.invalidateTag(tag)).toBe(1)
        expect(await cachedOperation(key, operation, { scope: 'global' })).toBe(2)
        cache.delete(key)
    })

    it('caches undefined results without treating them as misses', async () => {
        const key = `global-undefined-${Date.now()}-${Math.random()}`
        let calls = 0
        const operation = async () => {
            calls++
            return undefined
        }

        await expect(cachedOperation(key, operation, { scope: 'global' })).resolves.toBeUndefined()
        await expect(cachedOperation(key, operation, { scope: 'global' })).resolves.toBeUndefined()
        expect(calls).toBe(1)
        cache.delete(key)
    })

    it('caches undefined request results without treating them as misses', async () => {
        setContextStorage(new AsyncLocalStorage())
        const request = new Request('https://app.test/undefined-request')
        let calls = 0
        const operation = async () => {
            calls++
            return undefined
        }

        await requestContext.run({ request, config: {} }, async () => {
            await expect(cachedOperation('request-undefined', operation)).resolves.toBeUndefined()
            await expect(cachedOperation('request-undefined', operation)).resolves.toBeUndefined()
        })
        expect(calls).toBe(1)
    })

    it('ignores and does not let stale in-flight work overwrite after delete', async () => {
        const key = `inflight-delete-${Date.now()}-${Math.random()}`
        const firstGate = deferred<number>()
        const secondGate = deferred<number>()
        let calls = 0

        const first = cachedOperation(key, async () => {
            calls++
            return firstGate.promise
        }, { scope: 'global' })
        expect(calls).toBe(1)

        cache.delete(key)
        const second = cachedOperation(key, async () => {
            calls++
            return secondGate.promise
        }, { scope: 'global' })
        const joined = cachedOperation(key, async () => {
            calls++
            return 999
        }, { scope: 'global' })
        expect(calls).toBe(2)

        firstGate.resolve(1)
        expect(await first).toBe(1)
        expect(cache.has(key)).toBe(false)

        secondGate.resolve(2)
        expect(await Promise.all([second, joined])).toEqual([2, 2])
        expect(calls).toBe(2)
        expect(await cachedOperation(key, async () => 3, { scope: 'global' })).toBe(2)
        cache.delete(key)
    })

    it('does not let stale in-flight work overwrite after invalidateTag or clear', async () => {
        const suffix = `${Date.now()}-${Math.random()}`
        const taggedKey = `inflight-tag-${suffix}`
        const tag = `inflight-tag-${suffix}`
        const tagGate = deferred<string>()
        const tagged = cachedOperation(taggedKey, async () => tagGate.promise, {
            scope: 'global',
            tags: [tag],
        })
        expect(cache.invalidateTag(tag)).toBe(0)
        expect(await cachedOperation(taggedKey, async () => 'fresh', { scope: 'global' })).toBe('fresh')
        tagGate.resolve('stale')
        expect(await tagged).toBe('stale')
        expect(cache.get(taggedKey)).toBe('fresh')
        cache.delete(taggedKey)

        const clearKey = `inflight-clear-${suffix}`
        const clearGate = deferred<string>()
        const cleared = cachedOperation(clearKey, async () => clearGate.promise, { scope: 'global' })
        cache.clear()
        expect(await cachedOperation(clearKey, async () => 'after-clear', { scope: 'global' })).toBe('after-clear')
        clearGate.resolve('before-clear')
        expect(await cleared).toBe('before-clear')
        expect(cache.get(clearKey)).toBe('after-clear')
        cache.delete(clearKey)
    })

    it('lets a manual cache.set supersede an in-flight operation', async () => {
        const key = `inflight-manual-${Date.now()}-${Math.random()}`
        const gate = deferred<string>()
        let calls = 0
        const pending = cachedOperation(key, async () => {
            calls++
            return gate.promise
        }, { scope: 'global' })
        expect(calls).toBe(1)

        cache.set(key, 'manual')
        gate.resolve('stale')
        expect(await pending).toBe('stale')
        expect(cache.get(key)).toBe('manual')
        expect(await cachedOperation(key, async () => {
            calls++
            return 'fresh'
        }, { scope: 'global' })).toBe('manual')
        expect(calls).toBe(1)
        cache.delete(key)
    })

    it('expires global operations after the TTL boundary', async () => {
        vi.useFakeTimers()
        const key = `global-ttl-${Date.now()}-${Math.random()}`
        let calls = 0
        const operation = async () => ++calls

        expect(await cachedOperation(key, operation, { scope: 'global', ttl: 1 })).toBe(1)
        vi.advanceTimersByTime(1000)
        expect(await cachedOperation(key, operation, { scope: 'global', ttl: 1 })).toBe(1)
        vi.advanceTimersByTime(1)
        expect(await cachedOperation(key, operation, { scope: 'global', ttl: 1 })).toBe(2)
        cache.delete(key)
    })

    it('isolates request-scoped fetches per Request and does not cache outside context', async () => {
        setContextStorage(new AsyncLocalStorage())
        const unique = `${Date.now()}-${Math.random()}`
        const url = `https://api.test/${unique}/request-fetch`
        let calls = 0
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
            calls++
            return Response.json({ n: calls })
        })
        const first = new Request('https://app.test/first')
        const second = new Request('https://app.test/second')

        const firstValues = await requestContext.run({ request: first, config: {} }, async () => [
            await cachedFetch<{ n: number }>(url, { cache: { scope: 'request' } }),
            await cachedFetch<{ n: number }>(url, { cache: { scope: 'request' } }),
        ])
        expect(firstValues).toEqual([{ n: 1 }, { n: 1 }])
        expect(fetchMock).toHaveBeenCalledTimes(1)

        const secondValue = await requestContext.run({ request: second, config: {} }, () =>
            cachedFetch<{ n: number }>(url, { cache: { scope: 'request' } })
        )
        expect(secondValue).toEqual({ n: 2 })
        expect(fetchMock).toHaveBeenCalledTimes(2)

        const outsideOne = await cachedFetch<{ n: number }>(url, { cache: { scope: 'request' } })
        const outsideTwo = await cachedFetch<{ n: number }>(url, { cache: { scope: 'request' } })
        expect(outsideOne).toEqual({ n: 3 })
        expect(outsideTwo).toEqual({ n: 4 })
        expect(fetchMock).toHaveBeenCalledTimes(4)
    })
})

describe('cachedFetch keys', () => {
    const cacheOpts = { scope: 'global' as const }

    const mockJsonFetch = () =>
        vi.spyOn(globalThis, 'fetch').mockImplementation(
            async () => Response.json({ ok: true })
        )

    it('normalizes Headers instances, casing, and entry order', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const fetchMock = mockJsonFetch()

        const headersUrl = `https://api.test/${unique}/headers`
        await cachedFetch(headersUrl, {
            cache: cacheOpts,
            headers: new Headers({ 'X-Test': 'one' }),
        })
        await cachedFetch(headersUrl, {
            cache: cacheOpts,
            headers: new Headers({ 'X-Test': 'two' }),
        })
        await cachedFetch(headersUrl, {
            cache: cacheOpts,
            headers: { 'x-test': 'one' },
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)

        const orderUrl = `https://api.test/${unique}/header-order`
        await cachedFetch(orderUrl, {
            cache: cacheOpts,
            headers: { 'X-One': '1', 'X-Two': '2' },
        })
        await cachedFetch(orderUrl, {
            cache: cacheOpts,
            headers: new Headers([['x-two', '2'], ['x-one', '1']]),
        })
        expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it('distinguishes string bodies', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const fetchMock = mockJsonFetch()
        const url = `https://api.test/${unique}/body`

        await cachedFetch(url, { method: 'POST', body: 'a=1', cache: cacheOpts })
        await cachedFetch(url, { method: 'POST', body: 'a=2', cache: cacheOpts })
        await cachedFetch(url, { method: 'POST', body: 'a=1', cache: cacheOpts })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('ignores AbortSignal identity when computing cache keys', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const fetchMock = mockJsonFetch()

        const signalUrl = `https://api.test/${unique}/signal`
        const signalA = new AbortController().signal
        const signalB = new AbortController().signal
        await cachedFetch(signalUrl, { cache: cacheOpts, signal: signalA })
        await cachedFetch(signalUrl, { cache: cacheOpts, signal: signalB })
        await cachedFetch(signalUrl, { cache: cacheOpts, signal: signalA })
        expect(fetchMock).toHaveBeenCalledTimes(1)

        const nullSignalUrl = `https://api.test/${unique}/null-signal`
        await cachedFetch(nullSignalUrl, { cache: cacheOpts })
        await cachedFetch(nullSignalUrl, { cache: cacheOpts, signal: null })
        await cachedFetch(nullSignalUrl, { cache: cacheOpts, signal: null })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('does not couple concurrent callers to the first caller AbortSignal', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const url = `https://api.test/${unique}/concurrent-signals`
        let resolveFetch!: (response: Response) => void
        const pendingFetch = new Promise<Response>((resolve) => {
            resolveFetch = resolve
        })
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockReturnValue(pendingFetch)
        const firstController = new AbortController()
        const secondController = new AbortController()

        const explicitCache = { ...cacheOpts, key: `concurrent-signal-${unique}` }
        const first = cachedFetch<{ ok: boolean }>(url, {
            cache: explicitCache,
            signal: firstController.signal,
        })
        const second = cachedFetch<{ ok: boolean }>(url, {
            cache: explicitCache,
            signal: secondController.signal,
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('signal')

        const reason = new Error('first caller aborted')
        firstController.abort(reason)
        await expect(first).rejects.toBe(reason)

        resolveFetch(Response.json({ ok: true }))
        await expect(second).resolves.toEqual({ ok: true })
        expect(secondController.signal.aborted).toBe(false)
    })

    it('rejects an already-aborted caller even when the URL is cached', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const url = `https://api.test/${unique}/aborted-cache-hit`
        mockJsonFetch()
        await expect(cachedFetch(url, { cache: cacheOpts })).resolves.toEqual({ ok: true })

        const controller = new AbortController()
        const reason = new Error('aborted before call')
        controller.abort(reason)
        await expect(cachedFetch(url, { cache: cacheOpts, signal: controller.signal }))
            .rejects.toBe(reason)
    })

    it('distinguishes Blob bodies by content', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const url = `https://api.test/${unique}/blobs`
        const fetchMock = mockJsonFetch()

        await cachedFetch(url, {
            method: 'POST',
            body: new Blob(['one'], { type: 'text/plain' }),
            cache: cacheOpts,
        })
        await cachedFetch(url, {
            method: 'POST',
            body: new Blob(['two'], { type: 'text/plain' }),
            cache: cacheOpts,
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
        await cachedFetch(url, {
            method: 'POST',
            body: new Blob(['one'], { type: 'text/plain' }),
            cache: cacheOpts,
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('distinguishes FormData file and string bodies', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const fetchMock = mockJsonFetch()

        const fileUrl = `https://api.test/${unique}/form-files`
        const formFileOne = new FormData()
        formFileOne.append('file', new File(['alpha'], 'note.txt', { type: 'text/plain' }))
        const formFileTwo = new FormData()
        formFileTwo.append('file', new File(['beta'], 'note.txt', { type: 'text/plain' }))
        await cachedFetch(fileUrl, { method: 'POST', body: formFileOne, cache: cacheOpts })
        await cachedFetch(fileUrl, { method: 'POST', body: formFileTwo, cache: cacheOpts })
        expect(fetchMock).toHaveBeenCalledTimes(2)

        const stringUrl = `https://api.test/${unique}/form-strings`
        const formOne = new FormData()
        formOne.append('name', 'ada')
        formOne.append('role', 'admin')
        const formTwo = new FormData()
        formTwo.append('name', 'ada')
        formTwo.append('role', 'admin')
        const formDifferent = new FormData()
        formDifferent.append('name', 'adi')
        formDifferent.append('role', 'admin')
        await cachedFetch(stringUrl, { method: 'POST', body: formOne, cache: cacheOpts })
        await cachedFetch(stringUrl, { method: 'POST', body: formTwo, cache: cacheOpts })
        expect(fetchMock).toHaveBeenCalledTimes(3)
        await cachedFetch(stringUrl, { method: 'POST', body: formDifferent, cache: cacheOpts })
        expect(fetchMock).toHaveBeenCalledTimes(4)
    })

    it('normalizes ArrayBuffer, Uint8Array, and subarray byte bodies by content', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const url = `https://api.test/${unique}/bytes`
        const fetchMock = mockJsonFetch()

        const buffer = new Uint8Array([1, 2, 3]).buffer
        const view = new Uint8Array([1, 2, 3])
        const subarray = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4)
        await cachedFetch(url, { method: 'POST', body: buffer, cache: cacheOpts })
        await cachedFetch(url, { method: 'POST', body: view, cache: cacheOpts })
        await cachedFetch(url, { method: 'POST', body: subarray, cache: cacheOpts })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await cachedFetch(url, {
            method: 'POST',
            body: new Uint8Array([1, 2, 4]),
            cache: cacheOpts,
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('normalizes URLSearchParams entries regardless of input form', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const url = `https://api.test/${unique}/params`
        const fetchMock = mockJsonFetch()

        await cachedFetch(url, {
            method: 'POST',
            body: new URLSearchParams('q=a+b&tag=1'),
            cache: cacheOpts,
        })
        await cachedFetch(url, {
            method: 'POST',
            body: new URLSearchParams([['q', 'a b'], ['tag', '1']]),
            cache: cacheOpts,
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await cachedFetch(url, {
            method: 'POST',
            body: new URLSearchParams('q=a+b&tag=2'),
            cache: cacheOpts,
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('uses a deterministic fallback hash without crypto.subtle and still distinguishes content', async () => {
        vi.stubGlobal('crypto', {})
        const unique = `${Date.now()}-${Math.random()}`
        const url = `https://api.test/${unique}/no-subtle`
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
            async () => Response.json({ ok: true })
        )
        const cacheOpts = { scope: 'global' as const }

        await cachedFetch(url, {
            method: 'POST',
            body: new Blob(['same'], { type: 'text/plain' }),
            cache: cacheOpts,
        })
        await cachedFetch(url, {
            method: 'POST',
            body: new Blob(['same'], { type: 'text/plain' }),
            cache: cacheOpts,
        })
        await cachedFetch(url, {
            method: 'POST',
            body: new Blob(['different'], { type: 'text/plain' }),
            cache: cacheOpts,
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('does not cache failed fetch responses and retries', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const fetchMock = vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response('nope', { status: 500 }))
            .mockResolvedValueOnce(Response.json({ ok: true }))

        await expect(cachedFetch(`https://api.test/${unique}/fail`, {
            cache: { scope: 'global' },
        })).rejects.toThrow('failed: 500')
        expect(await cachedFetch(`https://api.test/${unique}/fail`, {
            cache: { scope: 'global' },
        })).toEqual({ ok: true })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('uses an explicit cache key regardless of fetch options', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const key = `explicit-fetch-${unique}`
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
            async () => Response.json({ ok: true })
        )

        await cachedFetch(`https://api.test/${unique}/one`, { cache: { scope: 'global', key } })
        await cachedFetch(`https://api.test/${unique}/two`, {
            headers: { 'x-test': 'other' },
            cache: { scope: 'global', key },
        })

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(cache.get(key)).toEqual({ ok: true })
        cache.delete(key)
    })
})

describe('defineCache and unstable_cache', () => {
    it('caches global-scope calls by args and invalidates by tag', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        const tag = `define-cache-tag-${unique}`
        let calls = 0
        const operation = defineCache(
            async (id: string, bump: number) => {
                calls++
                return `${id}:${bump}:${calls}`
            },
            ['unit', unique],
            { scope: 'global', tags: [tag], ttl: 60 }
        )

        expect(await operation('a', 1)).toBe('a:1:1')
        expect(await operation('a', 1)).toBe('a:1:1')
        expect(calls).toBe(1)

        expect(await operation('b', 1)).toBe('b:1:2')
        expect(calls).toBe(2)
        expect(cache.invalidateTag(tag)).toBe(2)
        expect(await operation('a', 1)).toBe('a:1:3')
        expect(calls).toBe(3)
        cache.invalidateTag(tag)
    })

    it('memoizes request-scope calls through the request store and keyParts', async () => {
        setContextStorage(new AsyncLocalStorage())
        const request = new Request('https://app.test/define-request')
        let calls = 0
        const operation = defineCache(
            async (id: string) => `${id}:${++calls}`,
            ['request-scope', 'one']
        )
        const other = defineCache(
            async (id: string) => `other:${id}:${++calls}`,
            ['request-scope', 'two']
        )

        const values = await requestContext.run({ request, config: {} }, async () => [
            await operation('a'),
            await operation('a'),
            await operation('b'),
            await other('a'),
        ])
        expect(values).toEqual(['a:1', 'a:1', 'b:2', 'other:a:3'])
        expect(calls).toBe(3)
    })

    it('runs request-scope calls directly when no request context is active', async () => {
        let calls = 0
        const operation = defineCache(async (value: string) => `${value}:${++calls}`, ['no-context'])
        expect(await operation('x')).toBe('x:1')
        expect(await operation('x')).toBe('x:2')
    })

    it('avoids global key collisions when keyParts contain separators', async () => {
        const unique = `${Date.now()}-${Math.random()}`
        let calls = 0
        const first = defineCache(
            async (value: string) => `first:${value}:${++calls}`,
            ['a:b', 'c', unique],
            { scope: 'global' }
        )
        const second = defineCache(
            async (value: string) => `second:${value}:${++calls}`,
            ['a', 'b:c', unique],
            { scope: 'global' }
        )

        expect(await first('x')).toBe('first:x:1')
        expect(await second('x')).toBe('second:x:2')
        expect(await first('x')).toBe('first:x:1')
        expect(await second('x')).toBe('second:x:2')
    })

    it('unstable_cache caches repeated calls, invalidates by tag, and expires by TTL', async () => {
        vi.useFakeTimers()
        const unique = `${Date.now()}-${Math.random()}`
        const tag = `unstable-tag-${unique}`
        let calls = 0
        const operation = unstable_cache(
            async (value: string) => `${value}:${++calls}`,
            ['unstable', unique],
            { scope: 'global', tags: [tag], ttl: 1 }
        )

        expect(await operation('x')).toBe('x:1')
        expect(await operation('x')).toBe('x:1')
        expect(calls).toBe(1)

        expect(await operation('y')).toBe('y:2')
        expect(calls).toBe(2)

        expect(cache.invalidateTag(tag)).toBe(2)
        expect(await operation('x')).toBe('x:3')
        expect(calls).toBe(3)

        vi.advanceTimersByTime(1000)
        expect(await operation('x')).toBe('x:3')
        vi.advanceTimersByTime(1)
        expect(await operation('x')).toBe('x:4')
        expect(calls).toBe(4)
    })
})
