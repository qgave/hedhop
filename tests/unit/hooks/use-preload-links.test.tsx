// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { prefetch, invalidationListeners } = vi.hoisted(() => ({
    prefetch: vi.fn(),
    invalidationListeners: new Set<() => void>(),
}))

vi.mock('../../../src/navigation', () => ({
    prefetch,
    onPrefetchCacheInvalidated: (listener: () => void) => {
        invalidationListeners.add(listener)
        return () => invalidationListeners.delete(listener)
    },
}))

let usePreloadLinks: typeof import('../../../src/hooks/use-preload-links').usePreloadLinks

let intersectionCallback: IntersectionObserverCallback | null = null
let currentObserver: MockIntersectionObserver | null = null
let mutationCallback: MutationCallback | null = null

const observe = vi.fn()
const unobserve = vi.fn()
const disconnect = vi.fn()
const mutationObserve = vi.fn()
const mutationDisconnect = vi.fn()

class MockIntersectionObserver {
    root = null
    rootMargin = ''
    thresholds = []
    connected = true
    observed = new Set<Element>()
    callback: IntersectionObserverCallback

    constructor(callback: IntersectionObserverCallback) {
        this.callback = callback
        intersectionCallback = callback
        currentObserver = this
    }

    observe = (el: Element) => {
        if (this.connected) this.observed.add(el)
        observe(el)
    }

    unobserve = (el: Element) => {
        this.observed.delete(el)
        unobserve(el)
    }

    disconnect = () => {
        this.connected = false
        this.observed.clear()
        disconnect()
    }

    takeRecords = () => []
}

class MockMutationObserver {
    constructor(callback: MutationCallback) {
        mutationCallback = callback
    }

    observe = mutationObserve
    disconnect = mutationDisconnect
    takeRecords = () => []
}

const createLink = (href: string) => {
    const link = document.createElement('a')
    link.setAttribute('href', href)
    document.body.appendChild(link)
    return link
}

const entryFor = (target: Element, isIntersecting: boolean) =>
    ({ target, isIntersecting }) as IntersectionObserverEntry

const flushMicrotasks = async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
}

beforeEach(async () => {
    intersectionCallback = null
    currentObserver = null
    mutationCallback = null
    observe.mockClear()
    unobserve.mockClear()
    disconnect.mockClear()
    mutationObserve.mockClear()
    mutationDisconnect.mockClear()
    prefetch.mockReset()
    invalidationListeners.clear()
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver as unknown as typeof IntersectionObserver)
    vi.stubGlobal('MutationObserver', MockMutationObserver as unknown as typeof MutationObserver)
    document.body.innerHTML = ''
    vi.resetModules()
    ;({ usePreloadLinks } = await import('../../../src/hooks/use-preload-links'))
})

afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
})

describe('usePreloadLinks', () => {
    it('ref-counts shared elements across hook instances', () => {
        const link = createLink('/about')
        const first = renderHook(() => usePreloadLinks())
        const second = renderHook(() => usePreloadLinks())

        expect(observe).toHaveBeenCalledTimes(1)
        expect(observe).toHaveBeenCalledWith(link)

        first.unmount()
        expect(unobserve).not.toHaveBeenCalledWith(link)

        second.unmount()
        expect(unobserve).toHaveBeenCalledWith(link)
    })

    it('reconciles removed links from mutations', () => {
        const link = createLink('/about')
        const { unmount } = renderHook(() => usePreloadLinks())
        expect(observe).toHaveBeenCalledWith(link)

        link.remove()
        act(() => {
            mutationCallback?.([{ removedNodes: [link] } as unknown as MutationRecord], {} as MutationObserver)
        })
        expect(unobserve).toHaveBeenCalledWith(link)

        const next = createLink('/next')
        act(() => {
            mutationCallback?.([{ removedNodes: [] } as unknown as MutationRecord], {} as MutationObserver)
        })
        expect(observe).toHaveBeenCalledWith(next)
        unmount()
    })

    it('re-observes the link and retries through the active observer after a failed prefetch', async () => {
        const link = createLink('/retry-active')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        expect(observer.observed.has(link)).toBe(true)

        vi.mocked(prefetch)
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(undefined)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
            await flushMicrotasks()
        })

        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(prefetch).toHaveBeenCalledWith('/retry-active')
        expect(observer.connected).toBe(true)
        expect(observer.observed.has(link)).toBe(true)
        expect(observe).toHaveBeenCalledTimes(2)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
            await flushMicrotasks()
        })

        expect(prefetch).toHaveBeenCalledTimes(2)
        expect(observer.connected).toBe(false)
        expect(observer.observed.size).toBe(0)
        unmount()
    })

    it('keeps a pending target from triggering prefetch twice and keeps the observer connected until it resolves', async () => {
        const link = createLink('/pending')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        let resolvePrefetch!: () => void
        const pendingPrefetch = new Promise<void>(resolve => {
            resolvePrefetch = resolve
        })
        vi.mocked(prefetch).mockReturnValueOnce(pendingPrefetch)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
        })
        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(prefetch).toHaveBeenCalledWith('/pending')
        expect(observer.connected).toBe(true)
        expect(observer.observed.has(link)).toBe(false)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
        })
        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(observe).toHaveBeenCalledTimes(1)
        expect(observer.connected).toBe(true)

        await act(async () => {
            resolvePrefetch()
            await pendingPrefetch
            await flushMicrotasks()
        })
        expect(observer.connected).toBe(false)
        expect(observer.observed.size).toBe(0)
        unmount()
    })

    it('stops observing without retrying when a pending prefetch rejects after the link is removed', async () => {
        const link = createLink('/removed-while-pending')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        let rejectPrefetch!: (reason?: unknown) => void
        const pendingPrefetch = new Promise<void>((_, reject) => {
            rejectPrefetch = reject
        })
        vi.mocked(prefetch).mockReturnValueOnce(pendingPrefetch)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
        })
        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(observer.connected).toBe(true)

        link.remove()
        await act(async () => {
            rejectPrefetch(new Error('late failure'))
            await pendingPrefetch.catch(() => {})
            await flushMicrotasks()
        })

        expect(observer.connected).toBe(false)
        expect(observer.observed.size).toBe(0)
        expect(observe).toHaveBeenCalledTimes(1)
        unmount()
    })

    it('does not throw or re-observe when a pending prefetch rejects after unmount', async () => {
        const link = createLink('/unmounted-while-pending')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        let rejectPrefetch!: (reason?: unknown) => void
        const pendingPrefetch = new Promise<void>((_, reject) => {
            rejectPrefetch = reject
        })
        vi.mocked(prefetch).mockReturnValueOnce(pendingPrefetch)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
        })
        expect(prefetch).toHaveBeenCalledTimes(1)

        unmount()
        expect(observer.connected).toBe(false)

        await act(async () => {
            rejectPrefetch(new Error('late failure'))
            await pendingPrefetch.catch(() => {})
            await flushMicrotasks()
        })

        expect(observer.connected).toBe(false)
        expect(observer.observed.size).toBe(0)
        expect(observe).toHaveBeenCalledTimes(1)
        expect(link.isConnected).toBe(true)
    })

    it('prefetches a shared href only once for multiple links', async () => {
        const first = createLink('/shared-href')
        const second = createLink('/shared-href')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        vi.mocked(prefetch).mockResolvedValue(undefined)

        await act(async () => {
            observer.callback(
                [entryFor(first, true), entryFor(second, true)],
                observer as unknown as IntersectionObserver
            )
            await flushMicrotasks()
        })

        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(prefetch).toHaveBeenCalledWith('/shared-href')
        expect(unobserve).toHaveBeenCalledWith(first)
        expect(unobserve).toHaveBeenCalledWith(second)
        expect(observer.connected).toBe(false)
        unmount()
    })

    it('re-observes linked elements and prefetches again after cache invalidation', async () => {
        const link = createLink('/after-mutation')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        vi.mocked(prefetch).mockResolvedValue(undefined)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
            await flushMicrotasks()
        })
        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(observer.connected).toBe(false)

        act(() => {
            invalidationListeners.forEach((listener) => listener())
        })
        const nextObserver = currentObserver!
        expect(nextObserver).not.toBe(observer)
        expect(nextObserver.observed.has(link)).toBe(true)

        await act(async () => {
            nextObserver.callback([entryFor(link, true)], nextObserver as unknown as IntersectionObserver)
            await flushMicrotasks()
        })
        expect(prefetch).toHaveBeenCalledTimes(2)
        unmount()
    })

    it('re-observes a link when cache invalidation happens during a pending prefetch', async () => {
        const link = createLink('/pending-invalidated')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        let resolvePrefetch!: () => void
        const pendingPrefetch = new Promise<void>((resolve) => {
            resolvePrefetch = resolve
        })
        vi.mocked(prefetch)
            .mockReturnValueOnce(pendingPrefetch)
            .mockResolvedValueOnce(undefined)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
        })
        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(observer.observed.has(link)).toBe(false)

        act(() => {
            invalidationListeners.forEach((listener) => listener())
        })

        await act(async () => {
            resolvePrefetch()
            await pendingPrefetch
            await flushMicrotasks()
        })
        expect(observer.observed.has(link)).toBe(true)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
            await flushMicrotasks()
        })
        expect(prefetch).toHaveBeenCalledTimes(2)
        unmount()
    })

    it('does not prefetch non-intersecting entries until a later intersection', async () => {
        const link = createLink('/not-visible')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!
        vi.mocked(prefetch).mockResolvedValue(undefined)

        await act(async () => {
            observer.callback([entryFor(link, false)], observer as unknown as IntersectionObserver)
            await flushMicrotasks()
        })
        expect(prefetch).not.toHaveBeenCalled()
        expect(observer.observed.has(link)).toBe(true)

        await act(async () => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
            await flushMicrotasks()
        })
        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(prefetch).toHaveBeenCalledWith('/not-visible')
        unmount()
    })

    it('does not throw when observers are unavailable', () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        vi.stubGlobal('MutationObserver', undefined)
        const link = createLink('/no-observers')

        const result = renderHook(() => usePreloadLinks())
        expect(link.isConnected).toBe(true)
        expect(observe).not.toHaveBeenCalled()
        expect(prefetch).not.toHaveBeenCalled()
        expect(() => result.unmount()).not.toThrow()
    })

    it('unobserves old links and observes new ones when the selector changes', () => {
        const oldLink = createLink('/selector-old')
        oldLink.className = 'old'
        const newLink = createLink('/selector-new')
        newLink.className = 'new'

        const { rerender, unmount } = renderHook(
            ({ selector }) => usePreloadLinks({ selector }),
            { initialProps: { selector: 'a.old' } }
        )
        const firstObserver = currentObserver!
        expect(firstObserver.observed.has(oldLink)).toBe(true)
        expect(firstObserver.observed.has(newLink)).toBe(false)
        expect(observe).toHaveBeenCalledWith(oldLink)

        rerender({ selector: 'a.new' })

        expect(unobserve).toHaveBeenCalledWith(oldLink)
        expect(firstObserver.connected).toBe(false)
        const secondObserver = currentObserver!
        expect(secondObserver).not.toBe(firstObserver)
        expect(secondObserver.observed.has(newLink)).toBe(true)
        expect(secondObserver.observed.has(oldLink)).toBe(false)
        expect(observe).toHaveBeenCalledWith(newLink)
        unmount()
    })

    it('does not prefetch protocol-relative hrefs', () => {
        const link = createLink('//cdn.example.test/app.js')
        const { unmount } = renderHook(() => usePreloadLinks())
        const observer = currentObserver!

        act(() => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
        })

        expect(prefetch).not.toHaveBeenCalled()
        unmount()
    })

    it('ignores links without an href attribute', () => {
        const link = document.createElement('a')
        document.body.appendChild(link)
        const { unmount } = renderHook(() => usePreloadLinks({ selector: 'a' }))
        const observer = currentObserver!

        act(() => {
            observer.callback([entryFor(link, true)], observer as unknown as IntersectionObserver)
        })

        expect(prefetch).not.toHaveBeenCalled()
        unmount()
    })

    it('ignores non-prefetchable hrefs in the intersection callback', () => {
        const external = createLink('https://example.com/notes')
        renderHook(() => usePreloadLinks({ selector: 'a' }))
        const callback = intersectionCallback!

        act(() => {
            callback([entryFor(external, true)], {} as IntersectionObserver)
        })
        expect(prefetch).not.toHaveBeenCalled()
    })
})
