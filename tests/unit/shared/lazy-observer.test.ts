import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ObserverCallback = (entries: IntersectionObserverEntry[], observer: IntersectionObserver) => void

class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = []
    readonly callback: ObserverCallback
    readonly options: IntersectionObserverInit | undefined
    readonly observed = new Set<Element>()
    readonly unobserved: Element[] = []

    constructor(callback: ObserverCallback, options?: IntersectionObserverInit) {
        this.callback = callback
        this.options = options
        FakeIntersectionObserver.instances.push(this)
    }

    observe(target: Element) {
        this.observed.add(target)
    }

    unobserve(target: Element) {
        this.observed.delete(target)
        this.unobserved.push(target)
    }

    disconnect() {}

    takeRecords(): IntersectionObserverEntry[] {
        return []
    }

    trigger(entries: Array<{ target: Element; isIntersecting: boolean }>) {
        this.callback(entries as unknown as IntersectionObserverEntry[], this as unknown as IntersectionObserver)
    }

    static reset() {
        this.instances = []
    }
}

const element = (id: string): Element => ({ id }) as unknown as Element

const loadLazyObserver = async () => {
    vi.resetModules()
    return import('../../../src/shared/utils/lazy-observer')
}

beforeEach(() => {
    FakeIntersectionObserver.reset()
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
})

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
    FakeIntersectionObserver.reset()
})

describe('lazyObserve', () => {
    it('creates one shared observer with a 200px rootMargin and observes elements', async () => {
        const { lazyObserve } = await loadLazyObserver()
        const first = element('first')
        const second = element('second')
        const cleanupFirst = lazyObserve(first, vi.fn())
        const cleanupSecond = lazyObserve(second, vi.fn())

        expect(FakeIntersectionObserver.instances).toHaveLength(1)
        const observer = FakeIntersectionObserver.instances[0]
        expect(observer.options).toEqual({ rootMargin: '200px' })
        expect(observer.observed.has(first)).toBe(true)
        expect(observer.observed.has(second)).toBe(true)

        cleanupFirst()
        cleanupSecond()
    })

    it('calls the callback once when intersecting and ignores non-intersecting entries', async () => {
        const { lazyObserve } = await loadLazyObserver()
        const target = element('target')
        const callback = vi.fn()
        lazyObserve(target, callback)
        const observer = FakeIntersectionObserver.instances[0]

        observer.trigger([{ target, isIntersecting: false }])
        expect(callback).not.toHaveBeenCalled()
        expect(observer.observed.has(target)).toBe(true)

        observer.trigger([{ target, isIntersecting: true }])
        expect(callback).toHaveBeenCalledTimes(1)
        expect(observer.observed.has(target)).toBe(false)
        expect(observer.unobserved).toEqual([target])

        observer.trigger([{ target, isIntersecting: true }])
        expect(callback).toHaveBeenCalledTimes(1)
    })

    it('unobserves without calling the callback when cleaned up before intersecting', async () => {
        const { lazyObserve } = await loadLazyObserver()
        const target = element('target')
        const callback = vi.fn()
        const cleanup = lazyObserve(target, callback)
        const observer = FakeIntersectionObserver.instances[0]

        expect(observer.observed.has(target)).toBe(true)
        cleanup()
        expect(observer.observed.has(target)).toBe(false)
        expect(observer.unobserved).toEqual([target])

        observer.trigger([{ target, isIntersecting: true }])
        expect(callback).not.toHaveBeenCalled()
    })

    it('handles multiple observed elements independently', async () => {
        const { lazyObserve } = await loadLazyObserver()
        const first = element('first')
        const second = element('second')
        const firstCallback = vi.fn()
        const secondCallback = vi.fn()
        lazyObserve(first, firstCallback)
        lazyObserve(second, secondCallback)
        const observer = FakeIntersectionObserver.instances[0]

        observer.trigger([
            { target: first, isIntersecting: false },
            { target: second, isIntersecting: true },
        ])

        expect(firstCallback).not.toHaveBeenCalled()
        expect(secondCallback).toHaveBeenCalledTimes(1)
        expect(observer.observed.has(first)).toBe(true)
        expect(observer.observed.has(second)).toBe(false)

        observer.trigger([{ target: first, isIntersecting: true }])
        expect(firstCallback).toHaveBeenCalledTimes(1)
    })

    it('unobserves a throwing callback once and still runs other entries', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { lazyObserve } = await loadLazyObserver()
        const first = element('first')
        const second = element('second')
        const firstCallback = vi.fn(() => {
            throw new Error('callback failed')
        })
        const secondCallback = vi.fn()
        lazyObserve(first, firstCallback)
        lazyObserve(second, secondCallback)
        const observer = FakeIntersectionObserver.instances[0]

        observer.trigger([
            { target: first, isIntersecting: true },
            { target: second, isIntersecting: true },
        ])

        expect(firstCallback).toHaveBeenCalledTimes(1)
        expect(secondCallback).toHaveBeenCalledTimes(1)
        expect(observer.observed.has(first)).toBe(false)
        expect(observer.observed.has(second)).toBe(false)
        expect(errorSpy).toHaveBeenCalled()

        observer.trigger([{ target: first, isIntersecting: true }])
        expect(firstCallback).toHaveBeenCalledTimes(1)
    })

    it('does not let an old cleanup remove a re-registered callback', async () => {
        const { lazyObserve } = await loadLazyObserver()
        const target = element('target')
        const oldCallback = vi.fn()
        const newCallback = vi.fn()
        const cleanupOld = lazyObserve(target, oldCallback)
        const cleanupNew = lazyObserve(target, newCallback)
        const observer = FakeIntersectionObserver.instances[0]

        cleanupOld()
        expect(observer.observed.has(target)).toBe(true)

        observer.trigger([{ target, isIntersecting: true }])
        expect(oldCallback).not.toHaveBeenCalled()
        expect(newCallback).toHaveBeenCalledTimes(1)
        expect(observer.observed.has(target)).toBe(false)

        cleanupNew()
        const third = vi.fn()
        lazyObserve(target, third)
        cleanupOld()
        expect(observer.observed.has(target)).toBe(true)
        observer.trigger([{ target, isIntersecting: true }])
        expect(third).toHaveBeenCalledTimes(1)
    })

    it('supports re-registering the same element from inside its callback', async () => {
        const { lazyObserve } = await loadLazyObserver()
        const target = element('target')
        const second = vi.fn()
        const first = vi.fn(() => {
            lazyObserve(target, second)
        })
        lazyObserve(target, first)
        const observer = FakeIntersectionObserver.instances[0]

        observer.trigger([{ target, isIntersecting: true }])
        expect(first).toHaveBeenCalledTimes(1)
        expect(observer.observed.has(target)).toBe(true)

        observer.trigger([{ target, isIntersecting: true }])
        expect(second).toHaveBeenCalledTimes(1)
        expect(observer.observed.has(target)).toBe(false)
    })

    it('runs the callback immediately when IntersectionObserver is unavailable', async () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        const { lazyObserve } = await loadLazyObserver()
        const callback = vi.fn()

        const cleanup = lazyObserve(element('fallback'), callback)
        expect(callback).toHaveBeenCalledTimes(1)
        expect(FakeIntersectionObserver.instances).toHaveLength(0)

        expect(() => cleanup()).not.toThrow()
        expect(callback).toHaveBeenCalledTimes(1)
    })
})
