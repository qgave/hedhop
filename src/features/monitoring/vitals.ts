export type MetricName = 'FCP' | 'LCP' | 'CLS' | 'TTFB' | 'INP'
export type MetricRating = 'good' | 'needs-improvement' | 'poor'

export interface Metric {
    name: MetricName
    value: number
    rating: MetricRating
    delta?: number
    id: string
    entries?: PerformanceEntry[]
}

export interface VitalsReport {
    metrics: Metric[]
    timestamp: number
    url: string
}

const THRESHOLDS: Record<MetricName, [number, number]> = {
    FCP: [1800, 3000],
    LCP: [2500, 4000],
    CLS: [0.1, 0.25],
    TTFB: [800, 1800],
    INP: [200, 500],
}

export class VitalsCollector {
    private metrics = new Map<MetricName, Metric>()
    private listeners = new Set<(metric: Metric) => void>()
    private initialized = false

    init() {
        if (this.initialized || typeof window === 'undefined' || !('PerformanceObserver' in window)) return
        this.initialized = true

        this.observe('paint', (entry) => {
            if (entry.name === 'first-contentful-paint') {
                this.record('FCP', entry.startTime, [entry])
            }
        })

        this.observe('largest-contentful-paint', (entry) => {
            const e = entry as PerformanceEntry & { renderTime?: number; loadTime?: number }
            this.record('LCP', e.renderTime || e.loadTime || 0, [entry])
        })

        this.observe('layout-shift', (entry) => {
            const e = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
            if (!e.hadRecentInput) {
                const current = this.metrics.get('CLS')?.value || 0
                this.record('CLS', current + e.value, [entry])
            }
        })

        this.observe('event', (entry) => {
            const e = entry as PerformanceEventTiming & { interactionId?: number }
            if (e.interactionId) {
                this.handleINP(e as PerformanceEventTiming)
            }
        }, { durationThreshold: 40 } as PerformanceObserverInit)

        this.observeNavigation()
    }

    subscribe(cb: (metric: Metric) => void) {
        this.listeners.add(cb)
        this.metrics.forEach(m => cb(m))
        return () => { this.listeners.delete(cb) }
    }

    getReport(): VitalsReport {
        return {
            metrics: Array.from(this.metrics.values()),
            timestamp: Date.now(),
            url: window.location.href,
        }
    }

    private handleINP(entry: PerformanceEventTiming) {
        const value = entry.duration
        const current = this.metrics.get('INP')
        if (!current || value > current.value) {
            this.record('INP', value, [entry])
        }
    }

    private record(name: MetricName, value: number, entries?: PerformanceEntry[]) {
        const metric: Metric = {
            name,
            value,
            rating: this.getRating(name, value),
            id: `${name}-${Date.now()}`,
            entries
        }
        this.metrics.set(name, metric)
        this.listeners.forEach(l => l(metric))
    }

    private getRating(name: MetricName, value: number): MetricRating {
        const [good, poor] = THRESHOLDS[name]
        if (value <= good) return 'good'
        if (value <= poor) return 'needs-improvement'
        return 'poor'
    }

    private observe(
        type: string,
        cb: (entry: PerformanceEntry) => void,
        opts?: PerformanceObserverInit
    ) {
        try {
            if (PerformanceObserver.supportedEntryTypes?.includes(type)) {
                const observer = new PerformanceObserver(list => {
                    list.getEntries().forEach(cb)
                })
                observer.observe({ type, buffered: true, ...opts })
            }
        } catch { }
    }

    get(name: MetricName) {
        return this.metrics.get(name)
    }

    clear() {
        this.metrics.clear()
    }

    private observeNavigation() {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
        if (nav) {
            this.record('TTFB', nav.responseStart - nav.requestStart)
        }
    }
}

export const vitals = new VitalsCollector()
export const trackVitals = (cb: (m: Metric) => void) => vitals.subscribe(cb)
export const getVitalsReport = () => vitals.getReport()
export const getMetric = (name: MetricName) => vitals.get(name)
export const clearMetrics = () => vitals.clear()
