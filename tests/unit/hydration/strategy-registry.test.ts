// @vitest-environment jsdom

import type { RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let getHydrationStrategy: typeof import('../../../src/hydration/strategy-registry').getHydrationStrategy
let registerHydrationStrategy: typeof import('../../../src/hydration/strategy-registry').registerHydrationStrategy

const refFor = (element: HTMLElement | null) => ({ current: element }) as RefObject<HTMLElement | null>

beforeEach(async () => {
    vi.resetModules()
    ;({ getHydrationStrategy, registerHydrationStrategy } = await import(
        '../../../src/hydration/strategy-registry'
    ))
})

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
})

describe('hydration strategy registry', () => {
    it('provides the built-in strategies', () => {
        expect(typeof getHydrationStrategy('eager')).toBe('function')
        expect(typeof getHydrationStrategy('visible')).toBe('function')
        expect(typeof getHydrationStrategy('idle')).toBe('function')
        expect(typeof getHydrationStrategy('interaction')).toBe('function')
        expect(getHydrationStrategy('media')).toBeUndefined()
    })

    it('registers and returns custom strategies', () => {
        const handler = () => {}
        registerHydrationStrategy('test-custom', handler)

        expect(getHydrationStrategy('test-custom')).toBe(handler)
    })

    it('ignores invalid registrations', () => {
        registerHydrationStrategy('', () => {})
        expect(getHydrationStrategy('')).toBeUndefined()
        expect(getHydrationStrategy('missing')).toBeUndefined()
    })

    it('does not register a strategy with an invalid handler', () => {
        const eager = getHydrationStrategy('eager')

        registerHydrationStrategy('invalid-handler', null as unknown as () => void)
        expect(getHydrationStrategy('invalid-handler')).toBeUndefined()

        registerHydrationStrategy('invalid-handler', undefined as unknown as () => void)
        expect(getHydrationStrategy('invalid-handler')).toBeUndefined()

        registerHydrationStrategy(
            'invalid-handler',
            {} as unknown as () => void
        )
        expect(getHydrationStrategy('invalid-handler')).toBeUndefined()

        registerHydrationStrategy('eager', null as unknown as () => void)
        expect(getHydrationStrategy('eager')).toBe(eager)
    })

    it('runs the eager strategy immediately', () => {
        const load = vi.fn()

        getHydrationStrategy('eager')!(load, refFor(null))

        expect(load).toHaveBeenCalledTimes(1)
    })

    it('runs the visible strategy with IntersectionObserver and cleans up', () => {
        let callback: IntersectionObserverCallback | null = null
        const observed: Element[] = []
        const unobserved: Element[] = []

        class MockIntersectionObserver {
            root = null
            rootMargin = ''
            thresholds = []

            constructor(cb: IntersectionObserverCallback) {
                callback = cb
            }

            observe = vi.fn((element: Element) => {
                observed.push(element)
            })

            unobserve = vi.fn((element: Element) => {
                unobserved.push(element)
            })

            disconnect = vi.fn()
            takeRecords = () => []
        }

        vi.stubGlobal('IntersectionObserver', MockIntersectionObserver as unknown as typeof IntersectionObserver)
        const handler = getHydrationStrategy('visible')!

        expect(handler(vi.fn(), refFor(null))).toBeUndefined()

        const firstElement = document.createElement('div')
        const secondElement = document.createElement('div')
        const firstLoad = vi.fn()
        const secondLoad = vi.fn()

        const cleanupFirst = handler(firstLoad, refFor(firstElement))
        expect(typeof cleanupFirst).toBe('function')
        expect(observed).toContain(firstElement)

        cleanupFirst?.()
        expect(unobserved).toContain(firstElement)
        callback!([{ target: firstElement, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
        expect(firstLoad).not.toHaveBeenCalled()

        const cleanupSecond = handler(secondLoad, refFor(secondElement))
        expect(typeof cleanupSecond).toBe('function')
        expect(observed).toContain(secondElement)

        callback!(
            [{ target: secondElement, isIntersecting: false } as IntersectionObserverEntry],
            {} as IntersectionObserver
        )
        expect(secondLoad).not.toHaveBeenCalled()

        callback!(
            [{ target: secondElement, isIntersecting: true } as IntersectionObserverEntry],
            {} as IntersectionObserver
        )
        expect(secondLoad).toHaveBeenCalledTimes(1)
        expect(unobserved).toContain(secondElement)

        cleanupSecond?.()
    })

    it('runs the idle strategy with requestIdleCallback and cancels it on cleanup', () => {
        const idleCallbacks: Array<() => void> = []
        const requestIdleCallback = vi.fn((callback: IdleRequestCallback) => {
            idleCallbacks.push(() => callback({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline))
            return idleCallbacks.length
        })
        const cancelIdleCallback = vi.fn()
        vi.stubGlobal('requestIdleCallback', requestIdleCallback)
        vi.stubGlobal('cancelIdleCallback', cancelIdleCallback)
        const handler = getHydrationStrategy('idle')!
        const ref = refFor(null)

        const firstLoad = vi.fn()
        const cleanupFirst = handler(firstLoad, ref)
        expect(typeof cleanupFirst).toBe('function')
        expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 })

        idleCallbacks[0]()
        expect(firstLoad).toHaveBeenCalledTimes(1)
        cleanupFirst?.()
        expect(cancelIdleCallback).toHaveBeenCalledWith(1)

        const secondLoad = vi.fn()
        const cleanupSecond = handler(secondLoad, ref)
        expect(requestIdleCallback).toHaveBeenCalledTimes(2)
        cleanupSecond?.()
        expect(cancelIdleCallback).toHaveBeenCalledWith(2)
        expect(secondLoad).not.toHaveBeenCalled()
    })

    it('runs the idle strategy with a timeout fallback and clears it on cleanup', () => {
        vi.useFakeTimers()
        vi.stubGlobal('requestIdleCallback', undefined)
        const handler = getHydrationStrategy('idle')!
        const ref = refFor(null)

        const firstLoad = vi.fn()
        const cleanupFirst = handler(firstLoad, ref)
        expect(typeof cleanupFirst).toBe('function')
        expect(vi.getTimerCount()).toBe(1)

        vi.advanceTimersByTime(1)
        expect(firstLoad).toHaveBeenCalledTimes(1)
        cleanupFirst?.()

        const canceledLoad = vi.fn()
        const cleanupCanceled = handler(canceledLoad, ref)
        expect(vi.getTimerCount()).toBe(1)
        cleanupCanceled?.()
        expect(vi.getTimerCount()).toBe(0)

        vi.advanceTimersByTime(10)
        expect(canceledLoad).not.toHaveBeenCalled()
    })

    it('runs the interaction strategy once for each supported event', () => {
        const handler = getHydrationStrategy('interaction')!
        const events = ['click', 'touchstart', 'mouseenter', 'focus'] as const

        expect(handler(vi.fn(), refFor(null))).toBeUndefined()

        for (const eventName of events) {
            const element = document.createElement('div')
            document.body.appendChild(element)
            const addSpy = vi.spyOn(element, 'addEventListener')
            const removeSpy = vi.spyOn(element, 'removeEventListener')
            const load = vi.fn()
            const cleanup = handler(load, refFor(element))

            expect(typeof cleanup).toBe('function')
            expect(addSpy).toHaveBeenCalledTimes(4)
            for (const event of events) {
                expect(addSpy).toHaveBeenCalledWith(event, expect.any(Function), { passive: true, once: true })
            }
            const listeners = new Map(
                addSpy.mock.calls.map(([event, listener]) => [event as string, listener as EventListener])
            )

            element.dispatchEvent(new Event(eventName))
            expect(load).toHaveBeenCalledTimes(1)
            for (const event of events) {
                expect(removeSpy).toHaveBeenCalledWith(event, listeners.get(event))
            }

            for (const event of events) element.dispatchEvent(new Event(event))
            expect(load).toHaveBeenCalledTimes(1)

            cleanup?.()
            element.remove()
        }
    })

    it('removes interaction listeners on cleanup without loading', () => {
        const element = document.createElement('div')
        document.body.appendChild(element)
        const addSpy = vi.spyOn(element, 'addEventListener')
        const removeSpy = vi.spyOn(element, 'removeEventListener')
        const load = vi.fn()
        const handler = getHydrationStrategy('interaction')!
        const cleanup = handler(load, refFor(element))

        expect(typeof cleanup).toBe('function')
        const listeners = new Map(
            addSpy.mock.calls.map(([event, listener]) => [event as string, listener as EventListener])
        )

        cleanup?.()
        expect(removeSpy).toHaveBeenCalledTimes(4)
        for (const [event, listener] of listeners) {
            expect(removeSpy).toHaveBeenCalledWith(event, listener)
        }

        for (const event of ['click', 'touchstart', 'mouseenter', 'focus']) {
            element.dispatchEvent(new Event(event))
        }
        expect(load).not.toHaveBeenCalled()
    })
})
