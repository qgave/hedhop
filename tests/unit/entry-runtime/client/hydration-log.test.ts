import { afterEach, describe, expect, it, vi } from 'vitest'
import { logHydrationComplete } from '../../../../src/entry-runtime/client/hydration-log'

afterEach(() => {
    vi.restoreAllMocks()
})

describe('logHydrationComplete', () => {
    it('does nothing in production', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        const now = vi.fn(() => 123)
        const getEntriesByType = vi.fn(() => [])

        logHydrationComplete(100, false, false, { now, getEntriesByType })

        expect(log).not.toHaveBeenCalled()
        expect(now).not.toHaveBeenCalled()
        expect(getEntriesByType).not.toHaveBeenCalled()
    })

    it('logs elapsed hydration time, success and TTI in development', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        const perf = {
            now: () => 125,
            getEntriesByType: vi.fn(() => [{
                domInteractive: 900,
                fetchStart: 100,
            } as PerformanceNavigationTiming]),
        }

        logHydrationComplete(100, false, true, perf)

        expect(log.mock.calls).toEqual([
            ['[Hedhop] hydration completed in 25.00ms'],
            ['[Hedhop] Hydration successful'],
            ['[Hedhop] TTI: 800.00ms'],
        ])
        expect(perf.getEntriesByType).toHaveBeenCalledWith('navigation')
    })

    it('uses the client render label and skips TTI when unavailable', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        const perf = {
            now: () => 150,
            getEntriesByType: vi.fn(() => []),
        }

        logHydrationComplete(100, true, true, perf)

        expect(log.mock.calls).toEqual([
            ['[Hedhop] client render completed in 50.00ms'],
            ['[Hedhop] Hydration successful'],
        ])
    })

    it('returns after log messages when performance entries are unsupported', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})

        logHydrationComplete(100, false, true, { now: () => 110 })

        expect(log).toHaveBeenCalledTimes(2)
    })
})
