import type { Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    detectSsrFallback,
    hydrateClient,
    hydrateFromPayload,
    renderFullPage,
    resolveFinalHref,
    type HydrationDeps,
} from '../../../../src/entry-runtime/client/bootstrap'
import type { ResolvedInitialRscPayload } from '../../../../src/entry-runtime/client/types'
import { getCurrentParams, setCurrentParams } from '../../../../src/navigation/params'

const payload: ResolvedInitialRscPayload = {
    root: 'content',
    finalHref: '/notes?tab=1#frag',
}

const createRootOptions = () => ({
    onRecoverableError: vi.fn(),
    onCaughtError: vi.fn(),
    onUncaughtError: vi.fn(),
})

const createEnv = (options: { ssrFallback?: boolean } = {}) => {
    const root = { render: vi.fn() } as unknown as Root
    const hydrateRoot = vi.fn(() => root)
    const createRoot = vi.fn(() => root)
    const setReactRoot = vi.fn()
    const startTransition = vi.fn((callback: () => void) => {
        callback()
    })
    const history = { replaceState: vi.fn() }
    const location = { pathname: '/notes', search: '?tab=1', hash: '#frag' }
    const doc = {
        querySelector: vi.fn((selector: string) =>
            options.ssrFallback && selector === '.hedhop-ssr-fallback' ? {} : null),
        getElementById: vi.fn(() => null),
        body: { innerHTML: '' },
    } as unknown as Document
    const rootErrorOptions = createRootOptions()
    const deps: HydrationDeps = {
        document: doc,
        window: { location, history },
        startTransition,
        hydrateRoot: hydrateRoot as unknown as HydrationDeps['hydrateRoot'],
        createRoot: createRoot as unknown as HydrationDeps['createRoot'],
        setReactRoot,
        rootErrorOptions,
    }
    return {
        root,
        hydrateRoot,
        createRoot,
        setReactRoot,
        startTransition,
        history,
        location,
        doc,
        rootErrorOptions,
        deps,
    }
}

const createClientOptions = (overrides: Record<string, unknown> = {}) => {
    const env = createEnv()
    const fetchPayload = vi.fn(async () => payload)
    const logHydrationComplete = vi.fn()
    const reportHydrationError = vi.fn()
    const renderHydrationOverlay = vi.fn()
    const options = {
        dev: false,
        fetchPayload,
        initNavigation: vi.fn(),
        globalDelegator: { init: vi.fn() },
        announceRoute: vi.fn(),
        document: env.doc,
        window: { location: env.location, history: env.history },
        now: vi.fn(() => 10),
        rootErrorOptions: env.rootErrorOptions,
        startTransition: env.startTransition,
        hydrateRoot: env.hydrateRoot as unknown as HydrationDeps['hydrateRoot'],
        createRoot: env.createRoot as unknown as HydrationDeps['createRoot'],
        setReactRoot: env.setReactRoot,
        logHydrationComplete,
        reportHydrationError,
        renderHydrationOverlay,
        ...overrides,
    }
    return {
        env,
        fetchPayload,
        logHydrationComplete,
        reportHydrationError,
        renderHydrationOverlay,
        options,
    }
}

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

describe('bootstrap helpers', () => {
    it('detects the SSR fallback marker and resolves final hrefs', () => {
        const { doc, deps } = createEnv({ ssrFallback: true })

        expect(detectSsrFallback(doc)).toBe(true)
        expect(doc.querySelector).toHaveBeenCalledWith('.hedhop-ssr-fallback')
        expect(resolveFinalHref({ finalHref: '/custom' }, deps.window.location)).toBe('/custom')
        expect(resolveFinalHref({}, deps.window.location)).toBe('/notes?tab=1#frag')
    })

    it('hydrates the injected payload with formState and root error callbacks', () => {
        const env = createEnv()
        const formState = { field: 'value' }

        hydrateFromPayload({ ...payload, formState }, env.deps)

        expect(env.startTransition).toHaveBeenCalledTimes(1)
        expect(env.hydrateRoot).toHaveBeenCalledWith(env.doc, 'content', {
            formState,
            ...env.rootErrorOptions,
        })
        expect(env.createRoot).not.toHaveBeenCalled()
        expect(env.setReactRoot).toHaveBeenCalledWith(env.root)
        expect(env.history.replaceState).toHaveBeenCalledWith({ spa: true }, '', '/notes?tab=1#frag')
    })

    it('seeds route params before hydration so useParams matches SSR', () => {
        const env = createEnv()
        setCurrentParams({ stale: 'value' })

        hydrateFromPayload({ ...payload, params: { id: 'note-42' } }, env.deps)

        expect(getCurrentParams()).toEqual({ id: 'note-42' })
        setCurrentParams({})
    })

    it('renders a full page with createRoot when no formState is present', () => {
        const env = createEnv()

        renderFullPage(payload, env.deps)

        expect(env.createRoot).toHaveBeenCalledWith(env.doc, env.rootErrorOptions)
        expect(env.hydrateRoot).not.toHaveBeenCalled()
        expect(env.root.render).toHaveBeenCalledWith('content')
        expect(env.setReactRoot).toHaveBeenCalledWith(env.root)
        expect(env.history.replaceState).toHaveBeenCalledWith({ spa: true }, '', '/notes?tab=1#frag')
    })

    it('hydrates a full page when formState is present', () => {
        const env = createEnv()
        const formState = { field: 'value' }

        renderFullPage({ ...payload, formState }, env.deps)

        expect(env.hydrateRoot).toHaveBeenCalledWith(env.doc, 'content', {
            formState,
            ...env.rootErrorOptions,
        })
        expect(env.createRoot).not.toHaveBeenCalled()
        expect(env.root.render).not.toHaveBeenCalled()
        expect(env.setReactRoot).toHaveBeenCalledWith(env.root)
        expect(env.history.replaceState).toHaveBeenCalledWith({ spa: true }, '', '/notes?tab=1#frag')
    })
})

describe('hydrateClient', () => {
    it('initializes navigation, hydrates, logs, announces and replaces history', async () => {
        const { env, fetchPayload, logHydrationComplete, reportHydrationError, options } = createClientOptions()

        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(fetchPayload).toHaveBeenCalledTimes(1)
        expect(options.initNavigation).toHaveBeenCalledTimes(1)
        expect(options.globalDelegator.init).toHaveBeenCalledTimes(1)
        expect(env.hydrateRoot).toHaveBeenCalledTimes(1)
        expect(env.setReactRoot).toHaveBeenCalledWith(env.root)
        expect(logHydrationComplete).toHaveBeenCalledWith(10, false)
        expect(options.announceRoute).toHaveBeenCalledWith('/notes')
        expect(reportHydrationError).not.toHaveBeenCalled()
        expect(options.renderHydrationOverlay).not.toHaveBeenCalled()
    })

    it('logs SSR fallback detection in development', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        const { logHydrationComplete, options } = createClientOptions({ dev: true })
        const updateEnv = createEnv({ ssrFallback: true })
        options.document = updateEnv.doc
        options.window = { location: updateEnv.location, history: updateEnv.history }
        options.hydrateRoot = updateEnv.hydrateRoot
        options.createRoot = updateEnv.createRoot
        options.setReactRoot = updateEnv.setReactRoot
        options.rootErrorOptions = updateEnv.rootErrorOptions
        options.logHydrationComplete = logHydrationComplete

        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(log).toHaveBeenCalledWith('[Hedhop] SSR fallback detected, using createRoot')
        expect(updateEnv.createRoot).toHaveBeenCalledTimes(1)
        expect(updateEnv.root.render).toHaveBeenCalledWith('content')
        expect(logHydrationComplete).toHaveBeenCalledWith(10, true)
        expect(options.announceRoute).toHaveBeenCalledWith('/notes')
    })

    it('preserves the delegator method receiver when initializing collaborators', async () => {
        const delegator = {
            initialized: false,
            init() {
                this.initialized = true
            },
        }
        const { options } = createClientOptions({ globalDelegator: delegator })

        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(delegator.initialized).toBe(true)
    })

    it('reports initialization failures without aborting hydration', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const navFailure = new Error('navigation init failed')
        const delegatorFailure = new Error('delegator init failed')
        const { env, reportHydrationError, options } = createClientOptions()
        options.initNavigation = vi.fn(() => {
            throw navFailure
        })
        options.globalDelegator = {
            init: vi.fn(() => {
                throw delegatorFailure
            }),
        }

        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(reportHydrationError).toHaveBeenCalledWith(navFailure)
        expect(reportHydrationError).toHaveBeenCalledWith(delegatorFailure)
        expect(errorSpy).toHaveBeenCalledWith('[Hedhop] Navigation initialization failed:', navFailure)
        expect(errorSpy).toHaveBeenCalledWith('[Hedhop] Link delegation initialization failed:', delegatorFailure)
        expect(env.hydrateRoot).toHaveBeenCalledTimes(1)
        expect(env.setReactRoot).toHaveBeenCalledWith(env.root)
        expect(options.announceRoute).toHaveBeenCalledWith('/notes')
    })

    it('recovers from an initial hydration failure by rendering the full page', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const failure = new Error('payload failed')
        const { env, fetchPayload, logHydrationComplete, reportHydrationError, options } = createClientOptions()
        fetchPayload.mockRejectedValueOnce(failure).mockResolvedValueOnce(payload)

        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(fetchPayload).toHaveBeenCalledTimes(2)
        expect(reportHydrationError).toHaveBeenCalledWith(failure)
        expect(errorSpy).toHaveBeenCalledWith('[Hedhop] Hydration failed:', failure)
        expect(env.createRoot).toHaveBeenCalledTimes(1)
        expect(env.root.render).toHaveBeenCalledWith('content')
        expect(env.setReactRoot).toHaveBeenCalledWith(env.root)
        expect(env.history.replaceState).toHaveBeenCalledWith({ spa: true }, '', '/notes?tab=1#frag')
        expect(logHydrationComplete).not.toHaveBeenCalled()
        expect(options.announceRoute).not.toHaveBeenCalled()
        expect(options.renderHydrationOverlay).not.toHaveBeenCalled()
    })

    it('renders the development overlay when recovery also fails', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const failure = new Error('payload failed')
        const { fetchPayload, reportHydrationError, options } = createClientOptions({ dev: true })
        fetchPayload.mockRejectedValue(failure)

        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(fetchPayload).toHaveBeenCalledTimes(2)
        expect(reportHydrationError).toHaveBeenCalledWith(failure)
        expect(errorSpy).toHaveBeenCalledWith('[Hedhop] Hydration failed:', failure)
        expect(options.renderHydrationOverlay).toHaveBeenCalledWith(failure)
    })

    it('skips the overlay in production when recovery fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const failure = new Error('payload failed')
        const { fetchPayload, reportHydrationError, options } = createClientOptions({ dev: false })
        fetchPayload.mockRejectedValue(failure)

        await expect(hydrateClient(options as Parameters<typeof hydrateClient>[0])).resolves.toBeUndefined()

        expect(fetchPayload).toHaveBeenCalledTimes(2)
        expect(reportHydrationError).toHaveBeenCalledWith(failure)
        expect(options.renderHydrationOverlay).not.toHaveBeenCalled()
    })

    it('recovers from a hydrateRoot failure with createRoot and a second fetch', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const failure = new Error('hydrateRoot exploded')
        const { env, fetchPayload, logHydrationComplete, reportHydrationError, options } = createClientOptions()
        env.hydrateRoot.mockImplementationOnce(() => {
            throw failure
        })

        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(fetchPayload).toHaveBeenCalledTimes(2)
        expect(env.hydrateRoot).toHaveBeenCalledTimes(1)
        expect(env.createRoot).toHaveBeenCalledTimes(1)
        expect(env.root.render).toHaveBeenCalledWith('content')
        expect(env.setReactRoot).toHaveBeenCalledTimes(1)
        expect(env.setReactRoot).toHaveBeenCalledWith(env.root)
        expect(env.history.replaceState).toHaveBeenCalledTimes(1)
        expect(env.history.replaceState).toHaveBeenCalledWith({ spa: true }, '', '/notes?tab=1#frag')
        expect(reportHydrationError).toHaveBeenCalledWith(failure)
        expect(errorSpy).toHaveBeenCalledWith('[Hedhop] Hydration failed:', failure)
        expect(logHydrationComplete).not.toHaveBeenCalled()
        expect(options.announceRoute).not.toHaveBeenCalled()
        expect(options.renderHydrationOverlay).not.toHaveBeenCalled()
    })

    it('supplies default root error callbacks when rootErrorOptions is omitted', async () => {
        const events: Event[] = []
        vi.stubGlobal('window', {
            dispatchEvent: (event: Event) => {
                events.push(event)
                return true
            },
        })
        const { env, fetchPayload, options } = createClientOptions({
            dev: false,
            rootErrorOptions: undefined,
        })
        await hydrateClient(options as Parameters<typeof hydrateClient>[0])

        expect(fetchPayload).toHaveBeenCalledTimes(1)
        const hydrationOptions = (env.hydrateRoot as unknown as {
            mock: { calls: unknown[][] }
        }).mock.calls[0][2] as {
            onRecoverableError: (error: unknown, info: { componentStack?: string }) => void
            onCaughtError: (error: unknown, info: { componentStack?: string }) => void
            onUncaughtError: (error: unknown, info: { componentStack?: string }) => void
        }
        expect(typeof hydrationOptions.onRecoverableError).toBe('function')
        expect(typeof hydrationOptions.onCaughtError).toBe('function')
        expect(typeof hydrationOptions.onUncaughtError).toBe('function')

        const error = new Error('boom')
        hydrationOptions.onRecoverableError(error, { componentStack: 'at A' })
        hydrationOptions.onCaughtError(error, { componentStack: 'at B' })
        hydrationOptions.onUncaughtError(error, { componentStack: 'at C' })

        const details = events.map((event) => (event as CustomEvent).detail)
        expect(details).toEqual([
            { kind: 'recoverable', code: 'HYDRATION_ERROR' },
            { kind: 'caught', code: 'HYDRATION_ERROR' },
            { kind: 'uncaught', code: 'HYDRATION_ERROR' },
        ])
    })
})
