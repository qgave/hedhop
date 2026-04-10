// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useNavigationTiming, usePageView } from '../../../src/hooks/use-analytics'
import { usePendingNavigation } from '../../../src/hooks/use-pending-navigation'
import { usePreloadLinks } from '../../../src/hooks/use-preload-links'
import { useHash, useLocation, useSearchParams } from '../../../src/hooks/use-location'
import { useParams } from '../../../src/hooks/use-params'
import { setCurrentParams } from '../../../src/navigation/params'
import { emitNavigation, updateNavigationState } from '../../../src/navigation/state'

const paramsModuleMock = vi.hoisted(() => ({
    subscribeParams: vi.fn(),
    actualSubscribeParams: null as null | ((listener: () => void) => () => void),
}))

vi.mock('../../../src/navigation/params', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../src/navigation/params')>()
    paramsModuleMock.actualSubscribeParams = actual.subscribeParams
    paramsModuleMock.subscribeParams.mockImplementation(actual.subscribeParams)
    return {
        ...actual,
        subscribeParams: paramsModuleMock.subscribeParams,
    }
})

const observe = vi.fn()
const unobserve = vi.fn()
const mutationObserve = vi.fn()
const mutationDisconnect = vi.fn()

class MockIntersectionObserver {
    root = null
    rootMargin = ''
    thresholds = []
    observe = observe
    unobserve = unobserve
    disconnect = vi.fn()
    takeRecords = () => []
}

class MockMutationObserver {
    observe = mutationObserve
    disconnect = mutationDisconnect
    takeRecords = () => []
}

beforeEach(() => {
    window.history.replaceState({}, '', '/')
    updateNavigationState(false, '/')
    setCurrentParams({})
    document.body.innerHTML = ''
    paramsModuleMock.subscribeParams.mockReset()
    paramsModuleMock.subscribeParams.mockImplementation(paramsModuleMock.actualSubscribeParams!)
})

afterEach(() => {
    cleanup()
    updateNavigationState(false, '/')
    setCurrentParams({})
    window.history.replaceState({}, '', '/')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

describe('analytics hooks', () => {
    it('usePageView calls the callback on mount and SPA navigation, and cleans up', () => {
        const callback = vi.fn()
        const { unmount } = renderHook(() => usePageView(callback))

        expect(callback).toHaveBeenCalledTimes(1)
        expect(callback).toHaveBeenLastCalledWith('/')

        act(() => emitNavigation('/next'))
        expect(callback).toHaveBeenCalledTimes(2)
        expect(callback).toHaveBeenLastCalledWith('/next')

        unmount()
        act(() => emitNavigation('/after-unmount'))
        expect(callback).toHaveBeenCalledTimes(2)
    })

    it('useNavigationTiming reports deterministic pending to settled durations and cleans up', () => {
        const callback = vi.fn()
        const { unmount } = renderHook(() => useNavigationTiming(callback))
        const nowSpy = vi.spyOn(performance, 'now').mockReturnValueOnce(100).mockReturnValueOnce(250)

        act(() => updateNavigationState(true, '/start'))
        expect(callback).not.toHaveBeenCalled()

        act(() => updateNavigationState(false, '/done'))
        expect(callback).toHaveBeenCalledTimes(1)
        expect(callback).toHaveBeenCalledWith(150, '/done')
        expect(nowSpy).toHaveBeenCalledTimes(2)

        unmount()
        act(() => updateNavigationState(true, '/ignored'))
        act(() => updateNavigationState(false, '/ignored'))
        expect(callback).toHaveBeenCalledTimes(1)
    })

    it('useNavigationTiming ignores a settled state without a pending navigation', () => {
        const callback = vi.fn()
        const { unmount } = renderHook(() => useNavigationTiming(callback))

        act(() => updateNavigationState(false, '/already-settled'))
        expect(callback).not.toHaveBeenCalled()

        unmount()
    })

    it('useNavigationTiming does not report duplicate settled states', () => {
        const callback = vi.fn()
        const { unmount } = renderHook(() => useNavigationTiming(callback))

        act(() => updateNavigationState(true, '/start'))
        act(() => updateNavigationState(false, '/done'))
        expect(callback).toHaveBeenCalledTimes(1)
        expect(callback.mock.calls[0][1]).toBe('/done')

        act(() => updateNavigationState(false, '/done'))
        act(() => updateNavigationState(false, '/other'))
        expect(callback).toHaveBeenCalledTimes(1)

        unmount()
    })

    it('analytics hooks use the latest callback without resubscribing', () => {
        const first = vi.fn()
        const second = vi.fn()
        const { rerender, unmount } = renderHook(({ cb }) => usePageView(cb), {
            initialProps: { cb: first },
        })

        expect(first).toHaveBeenCalledTimes(1)
        rerender({ cb: second })
        act(() => emitNavigation('/next'))

        expect(first).toHaveBeenCalledTimes(1)
        expect(second).toHaveBeenCalledWith('/next')

        unmount()

        const timingFirst = vi.fn()
        const timingSecond = vi.fn()
        const timing = renderHook(({ cb }) => useNavigationTiming(cb), {
            initialProps: { cb: timingFirst },
        })
        timing.rerender({ cb: timingSecond })
        act(() => updateNavigationState(true, '/start'))
        act(() => updateNavigationState(false, '/done'))

        expect(timingFirst).not.toHaveBeenCalled()
        expect(timingSecond).toHaveBeenCalledTimes(1)
        expect(timingSecond.mock.calls[0][1]).toBe('/done')
        timing.unmount()
    })
})

describe('navigation state hooks', () => {
    it('usePendingNavigation reflects the navigation state store', () => {
        const { result, unmount } = renderHook(() => usePendingNavigation())
        expect(result.current).toBe(false)

        act(() => updateNavigationState(true, '/pending'))
        expect(result.current).toBe(true)

        act(() => updateNavigationState(false, '/settled'))
        expect(result.current).toBe(false)

        unmount()
    })

    it('useLocation reads the initial location and updates on navigation, popstate and hashchange', () => {
        window.history.replaceState({}, '', '/notes/7?tab=edit#section')
        const { result, unmount } = renderHook(() => useLocation())

        expect(result.current).toEqual({
            pathname: '/notes/7',
            search: '?tab=edit',
            hash: '#section',
        })

        act(() => {
            window.history.replaceState({}, '', '/notes/8?tab=view#details')
            window.dispatchEvent(new PopStateEvent('popstate'))
        })
        expect(result.current).toEqual({
            pathname: '/notes/8',
            search: '?tab=view',
            hash: '#details',
        })

        act(() => {
            window.history.replaceState({}, '', '/notes/8?tab=view#other')
            window.dispatchEvent(new HashChangeEvent('hashchange'))
        })
        expect(result.current).toEqual({
            pathname: '/notes/8',
            search: '?tab=view',
            hash: '#other',
        })

        act(() => {
            window.history.replaceState({}, '', '/notes/9?tab=done#done')
            updateNavigationState(false, '/notes/9')
        })
        expect(result.current).toEqual({
            pathname: '/notes/9',
            search: '?tab=done',
            hash: '#done',
        })

        unmount()
    })

    it('useParams reflects setCurrentParams and invokes its subscription cleanup on unmount', () => {
        const cleanups: Array<ReturnType<typeof vi.fn>> = []
        paramsModuleMock.subscribeParams.mockImplementation((listener: () => void) => {
            const realCleanup = paramsModuleMock.actualSubscribeParams!(listener)
            const cleanup = vi.fn(() => realCleanup())
            cleanups.push(cleanup)
            return cleanup
        })

        const { result, unmount } = renderHook(() => useParams())

        expect(paramsModuleMock.subscribeParams).toHaveBeenCalledTimes(1)
        expect(cleanups).toHaveLength(1)
        expect(result.current).toEqual({})

        act(() => setCurrentParams({ id: '42', tab: 'notes' }))
        expect(result.current).toEqual({ id: '42', tab: 'notes' })
        expect(cleanups[0]).not.toHaveBeenCalled()

        unmount()
        expect(cleanups[0]).toHaveBeenCalledTimes(1)

        act(() => setCurrentParams({ id: 'after-unmount' }))
        expect(result.current).toEqual({ id: '42', tab: 'notes' })
        expect(cleanups[0]).toHaveBeenCalledTimes(1)
    })

    it('useSearchParams reads the current query string on client navigation', () => {
        window.history.replaceState({}, '', '/notes?tab=1&q=hello')
        const { result } = renderHook(() => useSearchParams())
        expect(result.current.get('tab')).toBe('1')
        expect(result.current.get('q')).toBe('hello')

        window.history.replaceState({}, '', '/other?tab=2')
        act(() => updateNavigationState(false, '/other'))

        expect(result.current.get('tab')).toBe('2')
        expect(result.current.get('q')).toBeNull()
    })

    it('useHash reacts to hashchange and popstate and removes listeners on unmount', () => {
        const addSpy = vi.spyOn(window, 'addEventListener')
        const removeSpy = vi.spyOn(window, 'removeEventListener')
        const { result, unmount } = renderHook(() => useHash())
        expect(result.current).toBe('')

        act(() => {
            window.history.replaceState(null, '', '/page#one')
            window.dispatchEvent(new HashChangeEvent('hashchange'))
        })
        expect(result.current).toBe('#one')

        act(() => {
            window.history.replaceState(null, '', '/page#two')
            window.dispatchEvent(new PopStateEvent('popstate'))
        })
        expect(result.current).toBe('#two')

        const added = (type: string) =>
            addSpy.mock.calls.filter(([event]) => event === type).map(([, listener]) => listener)
        const removed = (type: string) =>
            removeSpy.mock.calls.filter(([event]) => event === type).map(([, listener]) => listener)

        const hashListeners = added('hashchange')
        const popListeners = added('popstate')
        expect(hashListeners.length).toBeGreaterThan(0)
        expect(popListeners.length).toBeGreaterThan(0)

        unmount()
        expect(removed('hashchange')).toEqual(expect.arrayContaining(hashListeners))
        expect(removed('popstate')).toEqual(expect.arrayContaining(popListeners))
    })

    it('usePreloadLinks observes matching links and cleans up observers on unmount', () => {
        vi.stubGlobal('IntersectionObserver', MockIntersectionObserver as unknown as typeof IntersectionObserver)
        vi.stubGlobal('MutationObserver', MockMutationObserver as unknown as typeof MutationObserver)
        const link = document.createElement('a')
        link.setAttribute('href', '/about')
        document.body.appendChild(link)

        const { unmount } = renderHook(() => usePreloadLinks())

        expect(observe).toHaveBeenCalledWith(link)
        expect(mutationObserve).toHaveBeenCalled()

        unmount()

        expect(unobserve).toHaveBeenCalledWith(link)
        expect(mutationDisconnect).toHaveBeenCalled()
    })
})
