// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import type { ComponentType } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null = null
    readonly rootMargin = ''
    readonly thresholds: ReadonlyArray<number> = []
    readonly observed = new Set<Element>()
    private readonly callback: IntersectionObserverCallback

    constructor(callback: IntersectionObserverCallback) {
        this.callback = callback
        observers.push(this)
    }

    observe(target: Element) {
        this.observed.add(target)
    }

    unobserve(target: Element) {
        this.observed.delete(target)
    }

    disconnect() {
        this.observed.clear()
    }

    takeRecords(): IntersectionObserverEntry[] {
        return []
    }

    trigger(isIntersecting: boolean, target?: Element) {
        const targets = target ? [target] : [...this.observed]
        const entries = targets.map(
            entryTarget =>
                ({
                    target: entryTarget,
                    isIntersecting,
                    intersectionRatio: isIntersecting ? 1 : 0,
                }) as IntersectionObserverEntry
        )
        this.callback(entries, this)
    }
}

const observers: FakeIntersectionObserver[] = []
const currentObserver = () => {
    const observer = observers.at(-1)
    if (!observer) throw new Error('No IntersectionObserver was created')
    return observer
}

const createDeferred = <T,>() => {
    let resolve!: (value: T) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

beforeAll(() => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
})

afterAll(() => {
    vi.unstubAllGlobals()
})

let registerHydrationStrategy: typeof import('../../../src/hydration/strategy-registry').registerHydrationStrategy
let Island: typeof import('../../../src/ui/Island').Island

beforeEach(async () => {
    observers.length = 0
    vi.resetModules()
    ;({ registerHydrationStrategy } = await import('../../../src/hydration/strategy-registry'))
    ;({ Island } = await import('../../../src/ui/Island'))
})

afterEach(() => {
    cleanup()
    observers.length = 0
    vi.restoreAllMocks()
})

describe('Island (DOM)', () => {
    it('loads once under StrictMode for eager strategy', async () => {
        const Counter = () => <span>loaded</span>
        const load = vi.fn(() => Promise.resolve({ default: Counter }))

        render(
            <StrictMode>
                <Island strategy="eager" load={load}>
                    fallback
                </Island>
            </StrictMode>
        )

        await waitFor(() => expect(screen.getByText('loaded')).toBeTruthy())
        expect(load).toHaveBeenCalledTimes(1)
    })

    it('does not restart an inline loader on parent rerenders', async () => {
        const Comp = () => <span>loaded</span>
        const loadResult = vi.fn(() => Promise.resolve({ default: Comp }))
        const firstError = vi.fn()
        const secondError = vi.fn()
        const create = (onError: (err: Error) => void) => (
            <Island strategy="eager" load={() => loadResult()} loadKey="inline" onError={onError}>
                fallback
            </Island>
        )

        const { rerender } = render(create(firstError))
        await waitFor(() => expect(screen.getByText('loaded')).toBeTruthy())
        rerender(create(secondError))

        await waitFor(() => expect(loadResult).toHaveBeenCalledTimes(1))
        expect(screen.getByText('loaded')).toBeTruthy()
    })

    it('reloads when a same-source closure captures a different component unless loadKey is stable', async () => {
        const loadResult = vi.fn((moduleName: string) =>
            Promise.resolve({ default: moduleName === 'a' ? () => <span>a</span> : () => <span>b</span> }) as unknown as Promise<{ default: ComponentType }>
        )
        const create = (moduleName: string) => (
            <Island strategy="eager" load={() => loadResult(moduleName)}>
                fallback
            </Island>
        )

        const { rerender } = render(create('a'))
        await waitFor(() => expect(screen.getByText('a')).toBeTruthy())
        rerender(create('b'))
        await waitFor(() => expect(screen.getByText('b')).toBeTruthy())
        expect(loadResult).toHaveBeenCalledTimes(2)
        expect(screen.queryByText('a')).toBeNull()

        const memoizedB = () => loadResult('b')
        const first = render(<Island strategy="eager" load={memoizedB} loadKey="memo">fallback</Island>)
        await waitFor(() => expect(screen.getAllByText('b').length).toBeGreaterThan(0))
        first.rerender(<Island strategy="eager" load={() => loadResult('b')} loadKey="memo">fallback</Island>)
        expect(loadResult).toHaveBeenCalledTimes(3)
    })

    it('falls back to the fallback and reports an error when the next loader rejects', async () => {
        const First = () => <span>first</span>
        const firstLoad = vi.fn(() => Promise.resolve({ default: First }))
        const secondLoad = vi.fn(() => Promise.reject(new Error('second load failed')))
        const onError = vi.fn()

        const { rerender } = render(
            <Island strategy="eager" load={firstLoad}>
                fallback
            </Island>
        )
        await waitFor(() => expect(screen.getByText('first')).toBeTruthy())

        rerender(
            <Island strategy="eager" load={secondLoad} onError={onError}>
                fallback
            </Island>
        )
        await waitFor(() => expect(onError).toHaveBeenCalledTimes(1))
        expect(onError.mock.calls[0][0].message).toBe('second load failed')
        expect(screen.queryByText('first')).toBeNull()
        expect(screen.getByText('fallback')).toBeTruthy()
    })

    it('fails loudly for unknown hydration strategies with or without component', () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const load = vi.fn(() => Promise.resolve({ default: () => <span>loaded</span> }))
        expect(() => {
            render(<Island strategy="typo" load={load}>fallback</Island>)
        }).toThrow(/Unknown hydration strategy/)
        expect(load).not.toHaveBeenCalled()
        expect(() => {
            render(<Island strategy="typo" component={() => <span>direct</span>} />)
        }).toThrow(/Unknown hydration strategy/)
        errorSpy.mockRestore()
    })

    it('loads a new component when the loader changes', async () => {
        const First = () => <span>first</span>
        const Second = () => <span>second</span>
        const loadFirst = vi.fn(() => Promise.resolve({ default: First }))
        const loadSecond = vi.fn(() => Promise.resolve({ default: Second }))

        const { rerender } = render(
            <Island strategy="eager" load={loadFirst}>
                fallback
            </Island>
        )
        await waitFor(() => expect(screen.getByText('first')).toBeTruthy())

        rerender(
            <Island strategy="eager" load={loadSecond}>
                fallback
            </Island>
        )
        await waitFor(() => expect(screen.getByText('second')).toBeTruthy())
        expect(screen.queryByText('first')).toBeNull()
        expect(loadFirst).toHaveBeenCalledTimes(1)
        expect(loadSecond).toHaveBeenCalledTimes(1)
    })

    it('captures synchronous loader errors and calls onError', () => {
        const onError = vi.fn()
        const load = vi.fn(() => {
            throw new Error('sync boom')
        })

        expect(() => {
            render(
                <Island strategy="eager" load={load} onError={onError}>
                    fallback
                </Island>
            )
        }).not.toThrow()

        expect(screen.getByText('fallback')).toBeTruthy()
        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][0]).toBeInstanceOf(Error)
        expect(onError.mock.calls[0][0].message).toBe('sync boom')
    })

    it('reports rejected loads with the latest onError callback', async () => {
        const firstError = vi.fn()
        const secondError = vi.fn()
        let rejectLoad: (err: Error) => void = () => {}
        const load = () =>
            new Promise<{ default: ComponentType }>((_, reject) => {
                rejectLoad = reject
            })

        const { rerender } = render(
            <Island strategy="eager" load={load} onError={firstError}>
                fallback
            </Island>
        )
        rerender(
            <Island strategy="eager" load={load} onError={secondError}>
                fallback
            </Island>
        )

        await act(async () => {
            rejectLoad(new Error('async boom'))
            await Promise.resolve()
        })

        expect(firstError).not.toHaveBeenCalled()
        expect(secondError).toHaveBeenCalledTimes(1)
        expect(secondError.mock.calls[0][0].message).toBe('async boom')
    })

    it('waits for intersection with the default visible strategy', async () => {
        const Component = () => <span>visible loaded</span>
        const load = vi.fn(() => Promise.resolve({ default: Component }))

        render(<Island load={load}>fallback</Island>)

        expect(load).not.toHaveBeenCalled()
        expect(screen.getByText('fallback')).toBeTruthy()
        const observer = currentObserver()
        expect(observer.observed.size).toBe(1)

        act(() => {
            observer.trigger(false)
        })
        expect(load).not.toHaveBeenCalled()

        act(() => {
            observer.trigger(true)
        })
        await waitFor(() => expect(screen.getByText('visible loaded')).toBeTruthy())
        expect(load).toHaveBeenCalledTimes(1)
        expect(observer.observed.size).toBe(0)
    })

    it('cleans up a custom hydration strategy on unmount', async () => {
        const Component = () => <span>custom strategy loaded</span>
        const load = vi.fn(() => Promise.resolve({ default: Component }))
        const cleanup = vi.fn()
        let triggerLoad: (() => void) | undefined
        let capturedRef: HTMLElement | null | undefined

        registerHydrationStrategy('unit-test-cleanup', (run, ref) => {
            capturedRef = ref.current
            triggerLoad = run
            return cleanup
        })

        const { unmount } = render(
            <Island strategy="unit-test-cleanup" load={load}>
                fallback
            </Island>
        )

        expect(capturedRef).toBeInstanceOf(HTMLDivElement)
        expect(load).not.toHaveBeenCalled()
        expect(triggerLoad).toBeTypeOf('function')

        await act(async () => {
            triggerLoad?.()
            await Promise.resolve()
        })
        await waitFor(() => expect(screen.getByText('custom strategy loaded')).toBeTruthy())
        expect(load).toHaveBeenCalledTimes(1)
        expect(cleanup).not.toHaveBeenCalled()

        unmount()

        expect(cleanup).toHaveBeenCalledTimes(1)
    })

    it('ignores a stale loader resolution after the loader changes', async () => {
        const First = () => <span>first</span>
        const Second = () => <span>second</span>
        const first = createDeferred<{ default: ComponentType }>()
        const second = createDeferred<{ default: ComponentType }>()
        const loadFirst = vi.fn(() => first.promise)
        const loadSecond = vi.fn(() => second.promise)

        const { rerender } = render(
            <Island strategy="eager" load={loadFirst}>
                fallback
            </Island>
        )
        expect(loadFirst).toHaveBeenCalledTimes(1)

        rerender(
            <Island strategy="eager" load={loadSecond}>
                fallback
            </Island>
        )
        expect(loadSecond).toHaveBeenCalledTimes(1)

        await act(async () => {
            second.resolve({ default: Second })
            await second.promise
        })
        expect(screen.getByText('second')).toBeTruthy()

        await act(async () => {
            first.resolve({ default: First })
            await first.promise
        })
        expect(screen.queryByText('first')).toBeNull()
        expect(screen.getByText('second')).toBeTruthy()
    })

    it('ignores a stale loader rejection after the loader changes', async () => {
        const Second = () => <span>second</span>
        const first = createDeferred<{ default: ComponentType }>()
        const second = createDeferred<{ default: ComponentType }>()
        const loadFirst = vi.fn(() => first.promise)
        const loadSecond = vi.fn(() => second.promise)
        const onError = vi.fn()

        const { rerender } = render(
            <Island strategy="eager" load={loadFirst} onError={onError}>
                fallback
            </Island>
        )
        rerender(
            <Island strategy="eager" load={loadSecond} onError={onError}>
                fallback
            </Island>
        )

        await act(async () => {
            second.resolve({ default: Second })
            await second.promise
        })
        expect(screen.getByText('second')).toBeTruthy()

        await act(async () => {
            first.reject(new Error('stale failure'))
            await first.promise.catch(() => {})
        })
        expect(onError).not.toHaveBeenCalled()
        expect(screen.getByText('second')).toBeTruthy()
    })

    it('ignores a loader resolution after unmount', async () => {
        const Late = vi.fn(() => <span>late</span>)
        const deferredLoad = createDeferred<{ default: ComponentType }>()
        const onError = vi.fn()
        const { container, unmount } = render(
            <Island strategy="eager" load={() => deferredLoad.promise} onError={onError}>
                fallback
            </Island>
        )

        unmount()
        await act(async () => {
            deferredLoad.resolve({ default: Late })
            await deferredLoad.promise
        })

        expect(Late).not.toHaveBeenCalled()
        expect(onError).not.toHaveBeenCalled()
        expect(container.textContent).toBe('')
    })

    it('does not call onError when an unmounted island rejects', async () => {
        const deferredLoad = createDeferred<{ default: ComponentType }>()
        const onError = vi.fn()
        const { unmount } = render(
            <Island strategy="eager" load={() => deferredLoad.promise} onError={onError}>
                fallback
            </Island>
        )

        unmount()
        await act(async () => {
            deferredLoad.reject(new Error('too late'))
            await deferredLoad.promise.catch(() => {})
        })

        expect(onError).not.toHaveBeenCalled()
    })

    it.each([
        ['string', 'plain failure', 'plain failure'],
        ['number', 42, '42'],
        ['undefined', undefined, 'undefined'],
    ])('normalizes non-Error rejections (%s) into Error', async (_kind, rejection, expected) => {
        const onError = vi.fn()
        const load = vi.fn(() => Promise.reject(rejection))
        render(
            <Island strategy="eager" load={load} onError={onError}>
                fallback
            </Island>
        )

        await waitFor(() => expect(onError).toHaveBeenCalledTimes(1))
        expect(onError.mock.calls[0][0]).toBeInstanceOf(Error)
        expect(onError.mock.calls[0][0].message).toBe(expected)
    })

    it('renders a direct component without calling load', async () => {
        const Direct = ({ label }: { label: string }) => <span>direct {label}</span>
        const load = vi.fn(() => Promise.resolve({ default: () => <span>loaded</span> }))

        render(
            <Island strategy="eager" component={Direct} props={{ label: 'now' }} load={load}>
                fallback
            </Island>
        )

        expect(screen.getByText('direct now')).toBeTruthy()
        expect(screen.queryByText('fallback')).toBeNull()
        await act(async () => {
            await Promise.resolve()
        })
        expect(load).not.toHaveBeenCalled()
    })
})
