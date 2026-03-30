'use client'

type MetricName = 'FCP' | 'LCP' | 'CLS' | 'TTFB' | 'INP'
type MetricRating = 'good' | 'needs-improvement' | 'poor'

export interface Metric {
    name: MetricName
    value: number
    rating: MetricRating
    delta?: number
    id: string
    entries?: PerformanceEntry[]
}

const THRESHOLDS: Record<MetricName, [number, number]> = {
    FCP: [1800, 3000],
    LCP: [2500, 4000],
    CLS: [0.1, 0.25],
    TTFB: [800, 1800],
    INP: [200, 500],
}

const METRIC_NAMES: MetricName[] = ['FCP', 'LCP', 'CLS', 'TTFB', 'INP']

const MAX_INTERACTION_WINDOW_MS = 5000
const MAX_INTERACTION_GAP_MS = 1000

type ClsWindow = { start: number; last: number; value: number }
type LcpCandidate = { value: number; entries: PerformanceEntry[] }

type VitalsState = {
    metrics: Map<MetricName, Metric>
    listeners: Set<(metric: Metric) => void>
    observers: PerformanceObserver[]
    pageCleanups: Array<() => void>
    finalized: Set<MetricName>
    ids: Map<MetricName, string>
    initialized: boolean
    stopped: boolean
    lcpCandidate: LcpCandidate | null
    clsWindow: ClsWindow | null
    clsMax: number
    inpMax: number
    inpEntries: PerformanceEntry[]
}

const createState = (): VitalsState => ({
    metrics: new Map(),
    listeners: new Set(),
    observers: [],
    pageCleanups: [],
    finalized: new Set(),
    ids: new Map(),
    initialized: false,
    stopped: false,
    lcpCandidate: null,
    clsWindow: null,
    clsMax: 0,
    inpMax: 0,
    inpEntries: [],
})

const isFiniteNonNegative = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0

const safeCall = (fn: () => void): void => {
    try {
        fn()
    } catch {
        // telemetry must never break the app
    }
}

const supportsEntryType = (type: string): boolean => {
    if (typeof PerformanceObserver === 'undefined') return false
    const supported = (PerformanceObserver as typeof PerformanceObserver & { supportedEntryTypes?: readonly string[] })
        .supportedEntryTypes
    return !Array.isArray(supported) || supported.includes(type)
}

const ratingFor = (name: MetricName, value: number): MetricRating => {
    const [good, poor] = THRESHOLDS[name]
    if (value <= good) return 'good'
    if (value <= poor) return 'needs-improvement'
    return 'poor'
}

const readLcpValue = (entry: PerformanceEntry): number => {
    const lcp = entry as PerformanceEntry & { renderTime?: number; loadTime?: number }
    return lcp.renderTime || lcp.loadTime || lcp.startTime
}

const readTtfbValue = (entry: PerformanceEntry & { responseStart?: number; requestStart?: number }): number => {
    const base = entry.requestStart && entry.requestStart > 0 ? entry.requestStart : entry.startTime
    return Number(entry.responseStart) - Number(base)
}

const readInpValue = (entry: PerformanceEntry & { processingStart?: number }): number => {
    const duration = Number(entry.duration)
    if (isFiniteNonNegative(duration) && duration > 0) return duration
    if (isFiniteNonNegative(entry.processingStart) && isFiniteNonNegative(entry.startTime)) {
        return entry.processingStart - entry.startTime
    }
    return Number.NaN
}

const createVitalsCollector = () => {
    const state = createState()

    const disconnectObservers = (): void => {
        for (const observer of state.observers) {
            safeCall(() => observer.disconnect())
        }
        state.observers = []
        for (const cleanup of state.pageCleanups) safeCall(cleanup)
        state.pageCleanups = []
        state.initialized = false
    }

    const record = (
        name: MetricName,
        value: number,
        entries?: PerformanceEntry[],
        final = false
    ): void => {
        if (!isFiniteNonNegative(value)) return
        if (state.finalized.has(name)) return
        const existing = state.metrics.get(name)
        if (existing && existing.value === value) {
            if (final) state.finalized.add(name)
            return
        }
        const id = state.ids.get(name) ?? `${name}-${Date.now()}`
        state.ids.set(name, id)
        const metric: Metric = {
            name,
            value,
            rating: ratingFor(name, value),
            delta: existing ? value - existing.value : value,
            id,
            entries,
        }
        state.metrics.set(name, metric)
        if (final) state.finalized.add(name)
        for (const listener of state.listeners) {
            safeCall(() => listener(metric))
        }
    }

    const observe = (
        type: string,
        cb: (entry: PerformanceEntry) => void,
        opts?: PerformanceObserverInit & { durationThreshold?: number }
    ): void => {
        if (!supportsEntryType(type)) return
        try {
            const observer = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    safeCall(() => cb(entry))
                }
            })
            observer.observe({ type, buffered: true, ...opts })
            state.observers.push(observer)
        } catch {
            // Unsupported entry type/options: ignore.
        }
    }

    const handleLcp = (entry: PerformanceEntry): void => {
        if (state.finalized.has('LCP')) return
        const value = readLcpValue(entry)
        if (!isFiniteNonNegative(value)) return
        state.lcpCandidate = { value, entries: [entry] }
        record('LCP', value, [entry])
    }

    const handleLayoutShift = (entry: PerformanceEntry): void => {
        if (state.finalized.has('CLS')) return
        const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean }
        if (shift.hadRecentInput) return
        const value = Number(shift.value)
        if (!isFiniteNonNegative(value) || value === 0) return

        const time = isFiniteNonNegative(entry.startTime) ? entry.startTime : 0
        const window = state.clsWindow
        if (
            !window ||
            time - window.last > MAX_INTERACTION_GAP_MS ||
            time - window.start > MAX_INTERACTION_WINDOW_MS
        ) {
            state.clsWindow = { start: time, last: time, value: 0 }
        }
        const current = state.clsWindow as ClsWindow
        current.last = time
        current.value += value
        if (current.value > state.clsMax) state.clsMax = current.value
        record('CLS', state.clsMax, [entry])
    }

    const recordTtfb = (entry: PerformanceEntry & { responseStart?: number; requestStart?: number }): void => {
        if (state.finalized.has('TTFB')) return
        const value = readTtfbValue(entry)
        if (!isFiniteNonNegative(value)) return
        record('TTFB', value, [entry], true)
    }

    const observeNavigation = (): void => {
        if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return
        const nav = performance.getEntriesByType('navigation')[0] as
            | (PerformanceEntry & { responseStart?: number; requestStart?: number })
            | undefined
        if (nav) {
            recordTtfb(nav)
            return
        }
        observe('navigation', (entry) => recordTtfb(entry))
    }

    const updateInp = (entry: PerformanceEntry & { processingStart?: number }): void => {
        const value = readInpValue(entry)
        if (!isFiniteNonNegative(value) || value === 0 || value <= state.inpMax) return
        state.inpMax = value
        state.inpEntries = [entry]
        record('INP', value, [entry])
    }

    const handleEvent = (entry: PerformanceEntry): void => {
        if (state.finalized.has('INP')) return
        const event = entry as PerformanceEntry & { interactionId?: number; processingStart?: number }
        if (event.interactionId && event.interactionId > 0) {
            updateInp(event)
            return
        }
        if (state.inpMax === 0) updateInp(event)
    }

    const handleFirstInput = (entry: PerformanceEntry): void => {
        if (state.finalized.has('INP') || state.inpMax > 0) return
        updateInp(entry)
    }

    const observeInteractions = (): void => {
        if (supportsEntryType('event')) {
            observe('event', handleEvent, { durationThreshold: 40 })
        }
        if (supportsEntryType('first-input')) {
            observe('first-input', handleFirstInput)
        }
    }

    const finalize = (): void => {
        if (!state.initialized || state.stopped) return
        if (state.lcpCandidate && !state.finalized.has('LCP')) {
            record('LCP', state.lcpCandidate.value, state.lcpCandidate.entries, true)
        }
        if (state.clsMax > 0 && !state.finalized.has('CLS')) {
            record('CLS', state.clsMax, undefined, true)
        }
        if (state.inpMax > 0 && !state.finalized.has('INP')) {
            record('INP', state.inpMax, state.inpEntries, true)
        }
        for (const name of METRIC_NAMES) state.finalized.add(name)
        state.stopped = true
        disconnectObservers()
    }

    const observeFinalization = (): void => {
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            const onPageHide = () => finalize()
            window.addEventListener('pagehide', onPageHide)
            state.pageCleanups.push(() => window.removeEventListener('pagehide', onPageHide))
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            const onVisibilityChange = () => {
                if (document.visibilityState === 'hidden') finalize()
            }
            document.addEventListener('visibilitychange', onVisibilityChange)
            state.pageCleanups.push(() => document.removeEventListener('visibilitychange', onVisibilityChange))
        }
    }

    const init = (): void => {
        if (state.initialized || state.stopped) return
        if (typeof window === 'undefined') return

        state.initialized = true
        observe('paint', (entry) => {
            if (entry.name === 'first-contentful-paint') {
                record('FCP', entry.startTime, [entry], true)
            }
        })
        observe('largest-contentful-paint', handleLcp)
        observe('layout-shift', handleLayoutShift)
        observeNavigation()
        observeInteractions()
        observeFinalization()
    }

    const disconnect = (): void => {
        disconnectObservers()
        state.metrics.clear()
        state.finalized.clear()
        state.ids.clear()
        state.lcpCandidate = null
        state.clsWindow = null
        state.clsMax = 0
        state.inpMax = 0
        state.inpEntries = []
        state.stopped = false
    }

    const subscribe = (cb: (metric: Metric) => void) => {
        init()
        state.listeners.add(cb)
        for (const metric of state.metrics.values()) {
            safeCall(() => cb(metric))
        }
        return () => {
            state.listeners.delete(cb)
            if (state.listeners.size === 0) disconnect()
        }
    }

    return { subscribe }
}

const vitals = createVitalsCollector()
export const trackVitals = (cb: (metric: Metric) => void) => vitals.subscribe(cb)
