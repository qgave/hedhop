import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type StateModule = typeof import('../../../src/navigation/state')

let state: StateModule

beforeEach(async () => {
    vi.resetModules()
    state = await import('../../../src/navigation/state')
})

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('navigation state store', () => {
    it('starts idle at root', () => {
        expect(state.getNavigationState()).toEqual({ isPending: false, currentPath: '/' })
    })

    it('initializes currentPath from window.location.pathname when window exists', async () => {
        vi.stubGlobal('window', { location: { pathname: '/initial' } })
        vi.resetModules()
        const fresh = await import('../../../src/navigation/state')
        expect(fresh.getNavigationState()).toEqual({ isPending: false, currentPath: '/initial' })
    })

    it('updates state and notifies listeners until unsubscribe', () => {
        const listener = vi.fn()
        const unsubscribe = state.onNavigationStateChange(listener)

        state.updateNavigationState(true, '/notes')
        expect(state.getNavigationState()).toEqual({ isPending: true, currentPath: '/notes' })
        expect(listener).toHaveBeenCalledWith({ isPending: true, currentPath: '/notes' })

        state.updateNavigationState(false)
        expect(state.getNavigationState()).toEqual({ isPending: false, currentPath: '/notes' })
        expect(listener).toHaveBeenLastCalledWith({ isPending: false, currentPath: '/notes' })

        state.updateNavigationState(false, '')
        expect(state.getNavigationState()).toEqual({ isPending: false, currentPath: '/notes' })
        expect(listener).toHaveBeenCalledTimes(3)

        unsubscribe()
        state.updateNavigationState(true, '/other')
        expect(listener).toHaveBeenCalledTimes(3)
    })

    it('isolates throwing listeners so navigation updates still reach other subscribers', () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const bad = vi.fn(() => {
            throw new Error('listener failed')
        })
        const good = vi.fn()
        const unsubscribeBad = state.onNavigationStateChange(bad)
        const unsubscribeGood = state.onNavigationStateChange(good)

        expect(() => state.updateNavigationState(true, '/notes')).not.toThrow()
        expect(good).toHaveBeenCalledWith({ isPending: true, currentPath: '/notes' })
        expect(errorSpy).toHaveBeenCalledWith('[Hedhop] Navigation listener failed:', expect.any(Error))

        unsubscribeBad()
        unsubscribeGood()
        errorSpy.mockRestore()
    })

    it('emits navigation paths to subscribers until unsubscribe', () => {
        const listener = vi.fn()
        const unsubscribe = state.onNavigate(listener)

        state.emitNavigation('/notes')
        state.emitNavigation('/about')
        expect(listener.mock.calls).toEqual([['/notes'], ['/about']])

        unsubscribe()
        state.emitNavigation('/ignored')
        expect(listener).toHaveBeenCalledTimes(2)
    })
})
