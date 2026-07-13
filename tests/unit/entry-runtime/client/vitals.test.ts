import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerVitals } from '../../../../src/entry-runtime/client/vitals'
import type { Metric } from '../../../../src/monitoring/vitals'

const metric: Metric = {
    name: 'FCP',
    value: 123.456,
    rating: 'good',
    delta: 123.456,
    id: 'FCP-1',
}

const createWindow = (shouldThrow = false) => {
    const events: Event[] = []
    const windowLike = {
        dispatchEvent: (event: Event) => {
            events.push(event)
            if (shouldThrow) throw new Error('dispatch failed')
            return true
        },
    }
    return { events, windowLike }
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

describe('registerVitals', () => {
    it('logs and dispatches hedhop:vitals in development', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        const { events, windowLike } = createWindow()
        vi.stubGlobal('window', windowLike)
        const listeners: Array<(value: Metric) => void> = []

        registerVitals(true, (callback) => {
            listeners.push(callback)
        })
        listeners[0](metric)

        expect(log).toHaveBeenCalledWith('[Hedhop] FCP: 123.46ms (good)')
        expect(events).toHaveLength(1)
        const event = events[0] as CustomEvent<Metric>
        expect(event.type).toBe('hedhop:vitals')
        expect(event.detail).toBe(metric)
    })

    it('dispatches hedhop:vitals without logging in production', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        const { events, windowLike } = createWindow()
        vi.stubGlobal('window', windowLike)
        const listeners: Array<(value: Metric) => void> = []

        registerVitals(false, (callback) => {
            listeners.push(callback)
        })
        listeners[0](metric)

        expect(log).not.toHaveBeenCalled()
        expect(events).toHaveLength(1)
        expect(events[0].type).toBe('hedhop:vitals')
    })

    it('does not throw when dispatch fails', () => {
        const { windowLike } = createWindow(true)
        vi.stubGlobal('window', windowLike)
        const listeners: Array<(value: Metric) => void> = []

        registerVitals(false, (callback) => {
            listeners.push(callback)
        })

        expect(() => listeners[0](metric)).not.toThrow()
    })
})
