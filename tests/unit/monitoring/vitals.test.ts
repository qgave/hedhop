import { afterEach, describe, expect, it, vi } from 'vitest'

type EntryLike = Record<string, unknown> & { name?: string; startTime?: number }

class FakePerformanceObserver {
    static supportedEntryTypes: string[] | undefined = [
        'paint',
        'largest-contentful-paint',
        'layout-shift',
        'event',
        'first-input',
        'navigation',
    ]
    static instances: FakePerformanceObserver[] = []
    readonly callback: (list: { getEntries: () => PerformanceEntry[] }) => void
    readonly observed: Array<Record<string, unknown>> = []
    disconnected = false

    constructor(callback: (list: { getEntries: () => PerformanceEntry[] }) => void) {
        this.callback = callback
        FakePerformanceObserver.instances.push(this)
    }

    observe(options: Record<string, unknown>) {
        this.observed.push(options)
    }

    disconnect() {
        this.disconnected = true
    }

    emit(entries: EntryLike[]) {
        this.callback({ getEntries: () => entries as unknown as PerformanceEntry[] })
    }

    static reset() {
        this.instances = []
        this.supportedEntryTypes = [
            'paint',
            'largest-contentful-paint',
            'layout-shift',
            'event',
            'first-input',
            'navigation',
        ]
    }

    static forType(type: string): FakePerformanceObserver | undefined {
        return this.instances.find((observer) => observer.observed.some((option) => option.type === type))
    }
}

const createFakeWindow = () => {
    const listeners = new Map<string, Set<() => void>>()
    return {
        addEventListener(type: string, listener: () => void) {
            const set = listeners.get(type) ?? new Set()
            set.add(listener)
            listeners.set(type, set)
        },
        removeEventListener(type: string, listener: () => void) {
            listeners.get(type)?.delete(listener)
        },
        dispatch(type: string) {
            for (const listener of [...(listeners.get(type) ?? [])]) listener()
        },
        listenerCount(type: string) {
            return listeners.get(type)?.size ?? 0
        },
    }
}

const createFakeDocument = () => {
    const listeners = new Map<string, Set<() => void>>()
    return {
        visibilityState: 'visible' as 'visible' | 'hidden',
        addEventListener(type: string, listener: () => void) {
            const set = listeners.get(type) ?? new Set()
            set.add(listener)
            listeners.set(type, set)
        },
        removeEventListener(type: string, listener: () => void) {
            listeners.get(type)?.delete(listener)
        },
        dispatch(type: string) {
            for (const listener of [...(listeners.get(type) ?? [])]) listener()
        },
        listenerCount(type: string) {
            return listeners.get(type)?.size ?? 0
        },
    }
}

const setupEnvironment = (options: { navigation?: Record<string, unknown> | null } = {}) => {
    FakePerformanceObserver.reset()
    const fakeWindow = createFakeWindow()
    const fakeDocument = createFakeDocument()
    const navigation = options.navigation === undefined
        ? { responseStart: 120, requestStart: 20, startTime: 0 }
        : options.navigation
    const fakePerformance = {
        now: () => 0,
        getEntriesByType: (type: string) =>
            type === 'navigation' && navigation ? [navigation] : [],
    }
    vi.stubGlobal('window', fakeWindow)
    vi.stubGlobal('document', fakeDocument)
    vi.stubGlobal('performance', fakePerformance)
    vi.stubGlobal('PerformanceObserver', FakePerformanceObserver)
    return { fakeWindow, fakeDocument }
}

const loadVitals = async () => {
    vi.resetModules()
    return import('../../../src/monitoring/vitals')
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    FakePerformanceObserver.reset()
})

describe('web vitals collector', () => {
    it('records TTFB and FCP with web-vitals ratings and ignores duplicate FCP', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string }> = []
        const unsubscribe = trackVitals((metric) => metrics.push(metric))

        expect(metrics).toHaveLength(1)
        expect(metrics[0]).toMatchObject({ name: 'TTFB', value: 100, rating: 'good' })

        const paint = FakePerformanceObserver.forType('paint')
        expect(paint).toBeTruthy()
        paint!.emit([{ name: 'first-contentful-paint', startTime: 3100 }])
        paint!.emit([{ name: 'first-contentful-paint', startTime: 100 }])

        const fcp = metrics.filter((metric) => metric.name === 'FCP')
        expect(fcp).toHaveLength(1)
        expect(fcp[0]).toMatchObject({ value: 3100, rating: 'poor' })
        unsubscribe()
    })

    it('reports the latest LCP value, finalizes once, and disconnects', async () => {
        const { fakeWindow } = setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string; delta?: number }> = []
        trackVitals((metric) => metrics.push(metric))

        const lcp = FakePerformanceObserver.forType('largest-contentful-paint')
        expect(lcp).toBeTruthy()
        lcp!.emit([{ name: 'largest-contentful-paint', startTime: 100, renderTime: 1200 }])
        lcp!.emit([{ name: 'largest-contentful-paint', startTime: 100, renderTime: 1200 }])
        lcp!.emit([{ name: 'largest-contentful-paint', startTime: 100, loadTime: 4200 }])

        const lcpMetrics = metrics.filter((metric) => metric.name === 'LCP')
        expect(lcpMetrics).toHaveLength(2)
        expect(lcpMetrics[0]).toMatchObject({ value: 1200, rating: 'good' })
        expect(lcpMetrics[1]).toMatchObject({ value: 4200, rating: 'poor', delta: 3000 })

        fakeWindow.dispatch('pagehide')
        expect(lcp!.disconnected).toBe(true)
        expect(fakeWindow.listenerCount('pagehide')).toBe(0)

        lcp!.emit([{ name: 'largest-contentful-paint', startTime: 100, renderTime: 5000 }])
        expect(metrics.filter((metric) => metric.name === 'LCP')).toHaveLength(2)
    })

    it('approximates CLS with session windows and ignores recent input', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string; delta?: number }> = []
        trackVitals((metric) => metrics.push(metric))

        const shifts = FakePerformanceObserver.forType('layout-shift')
        expect(shifts).toBeTruthy()
        shifts!.emit([{ startTime: 1000, value: 0.05, hadRecentInput: false }])
        shifts!.emit([{ startTime: 1200, value: 0.5, hadRecentInput: true }])
        shifts!.emit([{ startTime: 2000, value: 0.07, hadRecentInput: false }])
        shifts!.emit([{ startTime: 4000, value: 0.2, hadRecentInput: false }])
        shifts!.emit([{ startTime: 4500, value: 0.1, hadRecentInput: false }])

        const cls = metrics.filter((metric) => metric.name === 'CLS')
        expect(cls).toHaveLength(4)
        expect(cls[0].value).toBeCloseTo(0.05)
        expect(cls[1].value).toBeCloseTo(0.12)
        expect(cls[2].value).toBeCloseTo(0.2)
        expect(cls[3].value).toBeCloseTo(0.3)
        expect(cls.map((metric) => metric.rating)).toEqual([
            'good',
            'needs-improvement',
            'needs-improvement',
            'poor',
        ])
        expect(cls[3].delta).toBeCloseTo(0.1)
    })

    it('tracks INP from event timing, ignores regressions, and finalizes on hidden', async () => {
        const { fakeDocument } = setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string }> = []
        trackVitals((metric) => metrics.push(metric))

        const events = FakePerformanceObserver.forType('event')
        expect(events).toBeTruthy()
        events!.emit([{ duration: 120, interactionId: 1, startTime: 10 }])
        events!.emit([{ duration: 600, interactionId: 2, startTime: 20 }])
        events!.emit([{ duration: 300, interactionId: 3, startTime: 30 }])

        const inp = metrics.filter((metric) => metric.name === 'INP')
        expect(inp).toHaveLength(2)
        expect(inp[0]).toMatchObject({ value: 120, rating: 'good' })
        expect(inp[1]).toMatchObject({ value: 600, rating: 'poor' })

        fakeDocument.visibilityState = 'hidden'
        fakeDocument.dispatch('visibilitychange')
        expect(events!.disconnected).toBe(true)
        events!.emit([{ duration: 900, interactionId: 4, startTime: 40 }])
        expect(metrics.filter((metric) => metric.name === 'INP')).toHaveLength(2)
    })

    it('falls back to first-input when event timing is unavailable', async () => {
        setupEnvironment()
        FakePerformanceObserver.supportedEntryTypes = ['paint', 'navigation', 'first-input']
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string }> = []
        trackVitals((metric) => metrics.push(metric))

        expect(FakePerformanceObserver.forType('event')).toBeUndefined()
        const firstInput = FakePerformanceObserver.forType('first-input')
        expect(firstInput).toBeTruthy()
        firstInput!.emit([{ duration: 90, processingStart: 95, startTime: 10 }])

        const inp = metrics.find((metric) => metric.name === 'INP')
        expect(inp).toMatchObject({ value: 90, rating: 'good' })
    })

    it('is safe during SSR and disconnect cleans up observers and listeners', async () => {
        vi.resetModules()
        const ssrVitals = await loadVitals()
        const callback = vi.fn()
        const unsubscribeSsr = ssrVitals.trackVitals(callback)
        expect(callback).not.toHaveBeenCalled()
        expect(() => unsubscribeSsr()).not.toThrow()

        const { fakeWindow } = setupEnvironment()
        const clientVitals = await loadVitals()
        const unsubscribe = clientVitals.trackVitals(() => {})
        const observers = [...FakePerformanceObserver.instances]
        expect(observers.length).toBeGreaterThan(0)
        expect(fakeWindow.listenerCount('pagehide')).toBe(1)
        unsubscribe()
        expect(observers.every((observer) => observer.disconnected)).toBe(true)
        expect(fakeWindow.listenerCount('pagehide')).toBe(0)
    })

    it('replays existing metrics to late subscribers and isolates throwing callbacks', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const throwing = vi.fn(() => {
            throw new Error('listener failed')
        })
        const unsubscribeThrowing = trackVitals(throwing)
        expect(throwing).toHaveBeenCalledTimes(1)

        const replayed: Array<{ name: string; value: number }> = []
        const broadcast: Array<{ name: string; value: number }> = []
        const unsubscribeLate = trackVitals((metric) => replayed.push(metric))
        const unsubscribeOther = trackVitals((metric) => broadcast.push(metric))
        expect(replayed).toHaveLength(1)
        expect(replayed[0]).toMatchObject({ name: 'TTFB', value: 100 })
        expect(broadcast).toHaveLength(1)
        expect(broadcast[0]).toMatchObject({ name: 'TTFB', value: 100 })

        const paint = FakePerformanceObserver.forType('paint')
        expect(() => paint!.emit([{ name: 'first-contentful-paint', startTime: 3100 }])).not.toThrow()
        expect(throwing).toHaveBeenCalledTimes(2)
        expect(replayed).toHaveLength(2)
        expect(replayed[1]).toMatchObject({ name: 'FCP', value: 3100 })
        expect(broadcast).toHaveLength(2)
        expect(broadcast[1]).toMatchObject({ name: 'FCP', value: 3100 })

        unsubscribeThrowing()
        unsubscribeLate()
        unsubscribeOther()
    })

    it('keeps observers alive until the last subscriber unsubscribes', async () => {
        const { fakeWindow, fakeDocument } = setupEnvironment()
        const { trackVitals } = await loadVitals()
        const first: string[] = []
        const second: string[] = []
        const unsubscribeFirst = trackVitals((metric) => first.push(metric.name))
        const unsubscribeSecond = trackVitals((metric) => second.push(metric.name))
        const observers = [...FakePerformanceObserver.instances]
        expect(observers.length).toBeGreaterThan(0)
        expect(fakeWindow.listenerCount('pagehide')).toBe(1)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(1)

        unsubscribeFirst()
        expect(observers.some((observer) => observer.disconnected)).toBe(false)
        expect(fakeWindow.listenerCount('pagehide')).toBe(1)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(1)

        const lcp = FakePerformanceObserver.forType('largest-contentful-paint')
        lcp!.emit([{ name: 'largest-contentful-paint', startTime: 100, renderTime: 1200 }])
        expect(first).not.toContain('LCP')
        expect(second).toContain('LCP')

        unsubscribeSecond()
        expect(observers.every((observer) => observer.disconnected)).toBe(true)
        expect(fakeWindow.listenerCount('pagehide')).toBe(0)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(0)
    })

    it('starts a new CLS window after 5000ms while keeping the previous maximum', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const clsValues: number[] = []
        trackVitals((metric) => {
            if (metric.name === 'CLS') clsValues.push(metric.value)
        })
        const shifts = FakePerformanceObserver.forType('layout-shift')
        for (const time of [0, 1000, 2000, 3000, 4000, 5000]) {
            shifts!.emit([{ startTime: time, value: 0.02, hadRecentInput: false }])
        }
        expect(clsValues.at(-1)).toBeCloseTo(0.12)

        shifts!.emit([{ startTime: 5001, value: 0.01, hadRecentInput: false }])
        expect(clsValues.at(-1)).toBeCloseTo(0.12)
        shifts!.emit([{ startTime: 5002, value: 0.01, hadRecentInput: false }])
        expect(clsValues.at(-1)).toBeCloseTo(0.12)
        shifts!.emit([{ startTime: 5003, value: 0.2, hadRecentInput: false }])
        expect(clsValues.at(-1)).toBeCloseTo(0.22)
    })

    it('falls back to processingStart minus startTime when INP duration is zero', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string }> = []
        trackVitals((metric) => metrics.push(metric))
        const events = FakePerformanceObserver.forType('event')
        events!.emit([{ duration: 0, interactionId: 1, processingStart: 95, startTime: 10 }])
        expect(metrics.find((metric) => metric.name === 'INP')).toMatchObject({
            value: 85,
            rating: 'good',
        })
    })

    it('uses startTime for LCP entries without renderTime or loadTime', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string }> = []
        trackVitals((metric) => metrics.push(metric))
        const lcp = FakePerformanceObserver.forType('largest-contentful-paint')
        lcp!.emit([{ name: 'largest-contentful-paint', startTime: 1800, renderTime: 0, loadTime: 0 }])
        expect(metrics.find((metric) => metric.name === 'LCP')).toMatchObject({
            value: 1800,
            rating: 'good',
        })
    })

    it('falls back to navigation entries when the navigation timing buffer is empty', async () => {
        setupEnvironment({ navigation: null })
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string }> = []
        trackVitals((metric) => metrics.push(metric))
        expect(metrics).toHaveLength(0)

        const navigation = FakePerformanceObserver.forType('navigation')
        expect(navigation).toBeTruthy()
        navigation!.emit([{ responseStart: 150, requestStart: 50, startTime: 0 }])
        expect(metrics.find((metric) => metric.name === 'TTFB')).toMatchObject({
            value: 100,
            rating: 'good',
        })
        navigation!.emit([{ responseStart: 300, requestStart: 50, startTime: 0 }])
        expect(metrics.filter((metric) => metric.name === 'TTFB')).toHaveLength(1)
    })

    it('uses startTime as the TTFB base when requestStart is zero', async () => {
        setupEnvironment({ navigation: { responseStart: 120, requestStart: 0, startTime: 20 } })
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number; rating: string }> = []
        trackVitals((metric) => metrics.push(metric))
        expect(metrics).toHaveLength(1)
        expect(metrics[0]).toMatchObject({ name: 'TTFB', value: 100, rating: 'good' })
    })

    it('assumes entry types are supported when supportedEntryTypes is unavailable', async () => {
        setupEnvironment()
        FakePerformanceObserver.supportedEntryTypes = undefined
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number }> = []
        trackVitals((metric) => metrics.push(metric))
        expect(FakePerformanceObserver.forType('paint')).toBeTruthy()
        expect(FakePerformanceObserver.forType('largest-contentful-paint')).toBeTruthy()
        expect(FakePerformanceObserver.forType('layout-shift')).toBeTruthy()
        expect(FakePerformanceObserver.forType('event')).toBeTruthy()
        expect(FakePerformanceObserver.forType('first-input')).toBeTruthy()
        expect(metrics[0]).toMatchObject({ name: 'TTFB', value: 100 })
    })

    it('ignores observers whose constructor throws', async () => {
        const { fakeWindow } = setupEnvironment({ navigation: null })
        class ThrowingPerformanceObserver {
            static supportedEntryTypes = [
                'paint',
                'largest-contentful-paint',
                'layout-shift',
                'event',
                'first-input',
                'navigation',
            ]
            constructor() {
                throw new Error('unsupported entry type')
            }
        }
        vi.stubGlobal('PerformanceObserver', ThrowingPerformanceObserver)
        const { trackVitals } = await loadVitals()
        const callback = vi.fn()
        let unsubscribe: (() => void) | undefined
        expect(() => {
            unsubscribe = trackVitals(callback)
        }).not.toThrow()
        expect(callback).not.toHaveBeenCalled()
        expect(fakeWindow.listenerCount('pagehide')).toBe(1)
        expect(() => unsubscribe?.()).not.toThrow()
        expect(fakeWindow.listenerCount('pagehide')).toBe(0)
    })

    it('ignores non-FCP paint entries', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number }> = []
        const unsubscribe = trackVitals((metric) => metrics.push(metric))

        const paint = FakePerformanceObserver.forType('paint')
        expect(paint).toBeTruthy()
        paint!.emit([
            { name: 'first-paint', startTime: 400 },
            { name: 'other-paint', startTime: 600 },
        ])
        expect(metrics.filter((metric) => metric.name === 'FCP')).toHaveLength(0)

        paint!.emit([{ name: 'first-contentful-paint', startTime: 900 }])
        expect(metrics.filter((metric) => metric.name === 'FCP')).toHaveLength(1)
        expect(metrics.find((metric) => metric.name === 'FCP')).toMatchObject({ value: 900 })
        unsubscribe()
    })

    it('does not finalize when visibilitychange fires while still visible', async () => {
        const { fakeWindow, fakeDocument } = setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number }> = []
        const unsubscribe = trackVitals((metric) => metrics.push(metric))

        const lcp = FakePerformanceObserver.forType('largest-contentful-paint')
        expect(lcp).toBeTruthy()

        fakeDocument.visibilityState = 'visible'
        fakeDocument.dispatch('visibilitychange')
        expect(lcp!.disconnected).toBe(false)
        expect(fakeWindow.listenerCount('pagehide')).toBe(1)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(1)

        lcp!.emit([{ name: 'largest-contentful-paint', startTime: 100, renderTime: 1500 }])
        expect(metrics.filter((metric) => metric.name === 'LCP')).toHaveLength(1)

        fakeDocument.visibilityState = 'hidden'
        fakeDocument.dispatch('visibilitychange')
        expect(lcp!.disconnected).toBe(true)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(0)
        unsubscribe()
    })

    it('ignores zero and negative CLS shifts', async () => {
        setupEnvironment()
        const { trackVitals } = await loadVitals()
        const metrics: Array<{ name: string; value: number }> = []
        const unsubscribe = trackVitals((metric) => metrics.push(metric))

        const shifts = FakePerformanceObserver.forType('layout-shift')
        expect(shifts).toBeTruthy()
        shifts!.emit([
            { startTime: 1000, value: 0, hadRecentInput: false },
            { startTime: 1100, value: -0.2, hadRecentInput: false },
        ])
        expect(metrics.filter((metric) => metric.name === 'CLS')).toHaveLength(0)

        shifts!.emit([{ startTime: 1200, value: 0.05, hadRecentInput: false }])
        const cls = metrics.filter((metric) => metric.name === 'CLS')
        expect(cls).toHaveLength(1)
        expect(cls[0].value).toBeCloseTo(0.05)
        unsubscribe()
    })

    it('re-initializes cleanly when re-subscribing after the last unsubscribe', async () => {
        const { fakeWindow, fakeDocument } = setupEnvironment()
        const { trackVitals } = await loadVitals()
        const first: Array<{ name: string; value: number }> = []
        const unsubscribeFirst = trackVitals((metric) => first.push(metric))

        const firstPaint = FakePerformanceObserver.forType('paint')
        firstPaint!.emit([{ name: 'first-contentful-paint', startTime: 1000 }])
        expect(first.map((metric) => metric.name)).toEqual(['TTFB', 'FCP'])

        const firstObservers = [...FakePerformanceObserver.instances]
        unsubscribeFirst()
        expect(firstObservers.every((observer) => observer.disconnected)).toBe(true)
        expect(fakeWindow.listenerCount('pagehide')).toBe(0)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(0)

        const countBeforeResubscribe = FakePerformanceObserver.instances.length
        const second: Array<{ name: string; value: number }> = []
        const unsubscribeSecond = trackVitals((metric) => second.push(metric))

        // Old FCP must not be replayed; only fresh TTFB is emitted on init.
        expect(second.map((metric) => metric.name)).toEqual(['TTFB'])
        expect(FakePerformanceObserver.instances.length).toBeGreaterThan(countBeforeResubscribe)
        expect(fakeWindow.listenerCount('pagehide')).toBe(1)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(1)

        const secondPaint = FakePerformanceObserver.instances
            .slice(countBeforeResubscribe)
            .find((observer) => observer.observed.some((option) => option.type === 'paint'))
        expect(secondPaint).toBeTruthy()
        secondPaint!.emit([{ name: 'first-contentful-paint', startTime: 1400 }])
        expect(second.filter((metric) => metric.name === 'FCP')).toMatchObject([{ value: 1400 }])
        expect(first.filter((metric) => metric.name === 'FCP')).toHaveLength(1)

        unsubscribeSecond()
        expect(fakeWindow.listenerCount('pagehide')).toBe(0)
        expect(fakeDocument.listenerCount('visibilitychange')).toBe(0)
    })
})
