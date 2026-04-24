// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ErrorInfo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { updateNavigationState } from '../../../src/navigation/state'
import { AsyncErrorBoundary } from '../../../src/ui/AsyncErrorBoundary'
import { ErrorBoundary } from '../../../src/ui/ErrorBoundary'
import { RouteErrorBoundary } from '../../../src/ui/RouteErrorBoundary'

const Bomb = ({ armed }: { armed: boolean }) => {
    if (armed) throw new Error('boom')
    return <p>recovered</p>
}

const ThrowValue = ({ value }: { value: unknown }) => {
    throw value
}

const createSuspendingComponent = () => {
    let resolvePromise: () => void = () => {}
    const promise = new Promise<void>(resolve => {
        resolvePromise = resolve
    })
    let ready = false
    const Suspending = () => {
        if (!ready) throw promise
        return <p>suspended recovered</p>
    }
    return {
        Suspending,
        resolve: () => {
            ready = true
            resolvePromise()
        },
    }
}

afterEach(() => {
    cleanup()
    updateNavigationState(false, '/')
    window.history.replaceState({}, '', '/')
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
    it('renders a static fallback and reports the error', () => {
        const onError = vi.fn()
        render(
            <ErrorBoundary fallback={<div role="alert">fallback</div>} onError={onError}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(screen.getByRole('alert').textContent).toBe('fallback')
        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][0]).toMatchObject({ message: 'boom' })
    })

    it('resets when the retry callback is invoked after the fault clears', () => {
        const fallback = ({ error, reset }: { error: Error; reset: () => void }) => (
            <div role="alert">
                <p>{error.message}</p>
                <button onClick={reset}>Retry</button>
            </div>
        )

        const { rerender } = render(
            <ErrorBoundary fallback={fallback}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toContain('boom')

        rerender(
            <ErrorBoundary fallback={fallback}>
                <Bomb armed={false} />
            </ErrorBoundary>
        )
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered').textContent).toBe('recovered')
    })

    it('resets when resetKeys change', () => {
        const { rerender } = render(
            <ErrorBoundary resetKeys={[0]} fallback={<div role="alert">fallback</div>}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toBe('fallback')

        rerender(
            <ErrorBoundary resetKeys={[1]} fallback={<div role="alert">fallback</div>}>
                <Bomb armed={false} />
            </ErrorBoundary>
        )

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered').textContent).toBe('recovered')
    })

    it('enforces maxRetries after repeated errors', () => {
        render(
            <ErrorBoundary
                maxRetries={0}
                fallback={({ reset }) => <button onClick={reset}>Retry</button>}
            >
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

        expect(screen.getByRole('alert').textContent).toBe('Too many errors.')
    })

    it('resets retries when resetKeys change across routes', () => {
        const fallback = ({ reset }: { reset: () => void }) => <button onClick={reset}>Retry</button>
        const { rerender } = render(
            <ErrorBoundary maxRetries={0} resetKeys={['/a']} fallback={fallback}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()

        for (const path of ['/b', '/c', '/d']) {
            rerender(
                <ErrorBoundary maxRetries={0} resetKeys={[path]} fallback={fallback}>
                    <Bomb armed />
                </ErrorBoundary>
            )
            expect(screen.queryByText('Too many errors.')).toBeNull()
            expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
        }
    })

    it('resets when resetKeys length changes', () => {
        const { rerender } = render(
            <ErrorBoundary resetKeys={[1, 2]} fallback={<div role="alert">fallback</div>}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toBe('fallback')

        rerender(
            <ErrorBoundary resetKeys={[1]} fallback={<div role="alert">fallback</div>}>
                <Bomb armed={false} />
            </ErrorBoundary>
        )

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered').textContent).toBe('recovered')
    })

    it.each([
        ['string', 'plain failure', 'plain failure'],
        ['null', null, 'Unknown error'],
    ])('normalizes non-Error thrown values (%s)', (_kind, thrown, expectedMessage) => {
        const onError = vi.fn()
        render(
            <ErrorBoundary
                fallback={({ error }) => <div role="alert">{error instanceof Error ? error.message : 'not an error'}</div>}
                onError={onError}
            >
                <ThrowValue value={thrown} />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(screen.getByRole('alert').textContent).toBe(expectedMessage)
        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][0]).toBeInstanceOf(Error)
        expect(onError.mock.calls[0][0].message).toBe(expectedMessage)
    })

    it.each([
        ['object', { message: 'object failure', stack: 'object stack' }, 'object failure', 'object stack'],
        ['number', 42, '42', undefined],
        ['undefined', undefined, 'Unknown error', undefined],
    ])(
        'normalizes thrown %s values and preserves object stacks',
        (_kind, thrown, expectedMessage, expectedStack) => {
            const onError = vi.fn()
            let fallbackError: Error | undefined
            render(
                <ErrorBoundary
                    fallback={({ error }) => {
                        fallbackError = error
                        return <div role="alert">{error.message}</div>
                    }}
                    onError={onError}
                >
                    <ThrowValue value={thrown} />
                </ErrorBoundary>,
                { onCaughtError: () => {} }
            )

            expect(screen.getByRole('alert').textContent).toBe(expectedMessage)
            expect(onError).toHaveBeenCalledTimes(1)
            const reported = onError.mock.calls[0][0]
            expect(reported).toBeInstanceOf(Error)
            expect(reported.message).toBe(expectedMessage)
            expect(fallbackError).toBeInstanceOf(Error)
            expect(fallbackError?.message).toBe(expectedMessage)
            if (expectedStack !== undefined) {
                expect(reported.stack).toBe(expectedStack)
                expect(fallbackError?.stack).toBe(expectedStack)
            }
        }
    )

    it('returns null by default in production and renders a retryable alert in development', () => {
        vi.stubEnv('NODE_ENV', 'production')
        const onError = vi.fn()
        const { container, unmount } = render(
            <ErrorBoundary onError={onError}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(screen.queryByRole('alert')).toBeNull()
        expect(container.textContent).toBe('')
        expect(onError).toHaveBeenCalledTimes(1)
        unmount()

        vi.stubEnv('NODE_ENV', 'development')
        const { rerender } = render(
            <ErrorBoundary>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(screen.getByRole('alert').textContent).toContain('boom')
        rerender(
            <ErrorBoundary>
                <Bomb armed={false} />
            </ErrorBoundary>
        )
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered')).toBeTruthy()
    })

    it('passes error info to onError and functional fallbacks', () => {
        const onError = vi.fn()
        let fallbackInfo: ErrorInfo | undefined
        const fallback = ({ info }: { info?: ErrorInfo }) => {
            fallbackInfo = info
            return <div role="alert">fallback</div>
        }
        render(
            <ErrorBoundary fallback={fallback} onError={onError}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(onError).toHaveBeenCalledTimes(1)
        const info = onError.mock.calls[0][1] as ErrorInfo
        expect(typeof info.componentStack).toBe('string')
        expect(info.componentStack).toContain('Bomb')
        expect(fallbackInfo?.componentStack).toBe(info.componentStack)
    })

    it('resets when resetKeys changes from undefined to a defined list', () => {
        const { rerender } = render(
            <ErrorBoundary fallback={<div role="alert">fallback</div>}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toBe('fallback')

        rerender(
            <ErrorBoundary resetKeys={['ready']} fallback={<div role="alert">fallback</div>}>
                <Bomb armed={false} />
            </ErrorBoundary>
        )

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered')).toBeTruthy()
    })

    it('keeps the fallback when resetKeys stay equal', () => {
        const { rerender } = render(
            <ErrorBoundary resetKeys={['same']} fallback={<div role="alert">fallback</div>}>
                <Bomb armed />
            </ErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toBe('fallback')

        rerender(
            <ErrorBoundary resetKeys={['same']} fallback={<div role="alert">fallback</div>}>
                <Bomb armed={false} />
            </ErrorBoundary>
        )

        expect(screen.getByRole('alert').textContent).toBe('fallback')
        expect(screen.queryByText('recovered')).toBeNull()
    })
})

describe('AsyncErrorBoundary', () => {
    it('catches child errors and renders its fallback', () => {
        const onError = vi.fn()
        render(
            <AsyncErrorBoundary fallback={<div role="alert">async fallback</div>} onError={onError}>
                <Bomb armed />
            </AsyncErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(screen.getByRole('alert').textContent).toBe('async fallback')
        expect(onError).toHaveBeenCalledTimes(1)
    })

    it('forwards maxRetries to the inner boundary', () => {
        render(
            <AsyncErrorBoundary
                maxRetries={0}
                fallback={({ reset }) => <button onClick={reset}>Retry</button>}
            >
                <Bomb armed />
            </AsyncErrorBoundary>,
            { onCaughtError: () => {} }
        )

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

        expect(screen.getByRole('alert').textContent).toBe('Too many errors.')
    })

    it('shows the default loader while suspended and supports a custom loader', async () => {
        const first = createSuspendingComponent()
        const { container, unmount } = render(
            <AsyncErrorBoundary>
                <first.Suspending />
            </AsyncErrorBoundary>
        )

        const loader = container.querySelector<HTMLElement>('[aria-label="Loading"]')
        expect(loader).not.toBeNull()
        expect(loader?.getAttribute('aria-busy')).toBe('true')

        await act(async () => {
            first.resolve()
        })
        await waitFor(() => expect(screen.getByText('suspended recovered')).toBeTruthy())
        expect(container.querySelector('[aria-label="Loading"]')).toBeNull()
        unmount()

        const second = createSuspendingComponent()
        const secondRender = render(
            <AsyncErrorBoundary loader={<span>custom loader</span>}>
                <second.Suspending />
            </AsyncErrorBoundary>
        )

        expect(screen.getByText('custom loader')).toBeTruthy()
        expect(secondRender.container.querySelector('[aria-label="Loading"]')).toBeNull()

        await act(async () => {
            second.resolve()
        })
        await waitFor(() => expect(screen.getByText('suspended recovered')).toBeTruthy())
    })

    it('forwards resetKeys to reset after an error', () => {
        const fallback = ({ error }: { error: Error }) => <div role="alert">{error.message}</div>
        const { rerender } = render(
            <AsyncErrorBoundary resetKeys={[0]} fallback={fallback}>
                <Bomb armed />
            </AsyncErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toBe('boom')

        rerender(
            <AsyncErrorBoundary resetKeys={[1]} fallback={fallback}>
                <Bomb armed={false} />
            </AsyncErrorBoundary>
        )

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered')).toBeTruthy()
    })
})

describe('RouteErrorBoundary', () => {
    it('redacts the default fallback detail outside development and forwards the pathname to onError', () => {
        vi.stubEnv('NODE_ENV', 'production')
        window.history.replaceState({}, '', '/broken')
        updateNavigationState(false, '/broken')
        const onError = vi.fn()
        render(
            <RouteErrorBoundary onError={onError}>
                <Bomb armed />
            </RouteErrorBoundary>,
            { onCaughtError: () => {} }
        )

        const alertText = screen.getByRole('alert').textContent ?? ''
        expect(alertText).toContain('Page error')
        expect(alertText).not.toContain('boom')
        expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][0]).toMatchObject({ message: 'boom' })
        expect(onError.mock.calls[0][1]).toBe('/broken')
    })

    it('shows the error detail in development', () => {
        vi.stubEnv('NODE_ENV', 'development')
        window.history.replaceState({}, '', '/broken')
        updateNavigationState(false, '/broken')
        render(
            <RouteErrorBoundary>
                <Bomb armed />
            </RouteErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(screen.getByRole('alert').textContent).toContain('boom')
        expect(screen.getByRole('alert').textContent).not.toContain('Page error')
    })

    it('resets when the pathname changes', () => {
        updateNavigationState(false, '/first')
        const fallback = ({ error }: { error: Error }) => <div role="alert">{error.message}</div>
        const { rerender } = render(
            <RouteErrorBoundary fallback={fallback}>
                <Bomb armed />
            </RouteErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toBe('boom')

        rerender(
            <RouteErrorBoundary fallback={fallback}>
                <Bomb armed={false} />
            </RouteErrorBoundary>
        )
        expect(screen.getByRole('alert').textContent).toBe('boom')

        act(() => {
            updateNavigationState(false, '/second')
        })

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered')).toBeTruthy()
    })

    it('resets when extraKeys change without changing the pathname', () => {
        updateNavigationState(false, '/stable')
        const fallback = ({ error }: { error: Error }) => <div role="alert">{error.message}</div>
        const { rerender } = render(
            <RouteErrorBoundary extraKeys={[0]} fallback={fallback}>
                <Bomb armed />
            </RouteErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toBe('boom')

        rerender(
            <RouteErrorBoundary extraKeys={[1]} fallback={fallback}>
                <Bomb armed={false} />
            </RouteErrorBoundary>
        )

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered')).toBeTruthy()
    })

    it('uses a custom fallback instead of the default alert', () => {
        updateNavigationState(false, '/custom')
        render(
            <RouteErrorBoundary fallback={<div role="alert">custom route fallback</div>}>
                <Bomb armed />
            </RouteErrorBoundary>,
            { onCaughtError: () => {} }
        )

        expect(screen.getByRole('alert').textContent).toBe('custom route fallback')
        expect(screen.queryByText('Page error')).toBeNull()
    })

    it('retries the default fallback after the child recovers', () => {
        updateNavigationState(false, '/retry')
        const { rerender } = render(
            <RouteErrorBoundary>
                <Bomb armed />
            </RouteErrorBoundary>,
            { onCaughtError: () => {} }
        )
        expect(screen.getByRole('alert').textContent).toContain('Page error')

        rerender(
            <RouteErrorBoundary>
                <Bomb armed={false} />
            </RouteErrorBoundary>
        )
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.getByText('recovered')).toBeTruthy()
    })
})
