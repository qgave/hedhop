import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RscFetchResult } from '../../../src/navigation/rsc'
import type { NavigationState } from '../../../src/types'

const fetchRscContent = vi.hoisted(() => vi.fn())

vi.mock('../../../src/navigation/rsc', () => ({
    fetchRscContent,
}))

const createDeferred = <T,>() => {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

const createHierarchyWindow = () => {
    const location = {
        href: 'https://app.test/start?tab=1#top',
        origin: 'https://app.test',
        pathname: '/start',
        search: '?tab=1',
        hash: '#top',
    }
    const history = {
        pushState: vi.fn(),
        replaceState: vi.fn(),
    }
    const listeners = new Map<string, Array<(event: unknown) => void>>()
    const scrollTo = vi.fn()
    const storage = new Map<string, string>()
    const frames: FrameRequestCallback[] = []
    let frameWaiters: Array<() => void> = []

    const windowLike = {
        location,
        history,
        scrollY: 0,
        scrollTo,
        matchMedia: vi.fn(() => ({ matches: false })),
        addEventListener: vi.fn((type: string, listener: (event: unknown) => void) => {
            const registered = listeners.get(type) ?? []
            registered.push(listener)
            listeners.set(type, registered)
        }),
        fetch: vi.fn(async () => new Response('ok')),
    }

    vi.stubGlobal('window', windowLike)
    vi.stubGlobal('document', undefined)
    vi.stubGlobal('sessionStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
            storage.set(key, value)
        },
    })
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.push(callback)
        const waiters = frameWaiters
        frameWaiters = []
        for (const notify of waiters) notify()
        return frames.length
    })

    const waitForFrame = (trigger: () => void): Promise<void> =>
        new Promise<void>((resolve) => {
            frameWaiters.push(resolve)
            trigger()
        })

    const dispatchPopstate = (state: unknown = { spa: true }): void => {
        for (const listener of listeners.get('popstate') ?? []) {
            listener({ state })
        }
    }

    const setLocation = (href: string): void => {
        const url = new URL(href, location.origin)
        location.href = url.href
        location.pathname = url.pathname
        location.search = url.search
        location.hash = url.hash
    }

    return { location, history, scrollTo, storage, frames, windowLike, dispatchPopstate, setLocation, waitForFrame }
}

const createRoot = (): Root => ({ render: vi.fn() }) as unknown as Root

interface SetupOptions {
    ready?: boolean
    init?: boolean
    scrollY?: number
}

const setupClient = async (options: SetupOptions = {}) => {
    const env = createHierarchyWindow()
    if (options.scrollY !== undefined) env.windowLike.scrollY = options.scrollY

    vi.resetModules()
    const client = await import('../../../src/navigation/client')
    const params = await import('../../../src/navigation/params')
    const state = await import('../../../src/navigation/state')

    const root = createRoot()
    if (options.ready) client.setReactRoot(root)
    if (options.init) client.initNavigation()

    const waitForIdle = (trigger: () => void): Promise<NavigationState> =>
        new Promise<NavigationState>((resolve) => {
            const unsubscribe = state.onNavigationStateChange((next) => {
                if (!next.isPending) {
                    unsubscribe()
                    resolve({ ...next })
                }
            })
            trigger()
        })

    return { env, client, params, state, root, waitForIdle }
}

const rscResult = (
    content: string,
    overrides: Partial<RscFetchResult> = {}
): RscFetchResult => ({
    content,
    redirected: false,
    finalHref: '/target',
    metadata: { params: {} },
    ...overrides,
})

beforeEach(() => {
    vi.useFakeTimers()
    fetchRscContent.mockReset()
})

afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

describe('navigation client root registry', () => {
    it('reports readiness once a root is set', async () => {
        const { client, root } = await setupClient()

        expect(client.getReactRoot()).toBeNull()
        expect(client.isReady()).toBe(false)

        client.setReactRoot(root)

        expect(client.getReactRoot()).toBe(root)
        expect(client.isReady()).toBe(true)
    })

    it('re-exports state listeners from the state store', async () => {
        const { client, state } = await setupClient()

        expect(client.getNavigationState).toBe(state.getNavigationState)
        expect(client.onNavigate).toBe(state.onNavigate)
        expect(client.onNavigationStateChange).toBe(state.onNavigationStateChange)
    })
})

describe('navigate URL safety', () => {
    it.each([
        'javascript:alert(1)',
        'data:text/html,<p>hi</p>',
        'vbscript:msgbox(1)',
        'file:///etc/passwd',
        'blob:https://app.test/id',
        'ftp://app.test/file',
    ])('rejects unsafe protocol %s before assigning location without a root', async (href) => {
        const { env, client } = await setupClient()

        await expect(client.navigate(href)).rejects.toThrow(/Unsafe URL protocol/)
        expect(env.location.href).toBe('https://app.test/start?tab=1#top')
        expect(env.history.pushState).not.toHaveBeenCalled()
        expect(env.history.replaceState).not.toHaveBeenCalled()
        expect(fetchRscContent).not.toHaveBeenCalled()
    })

    it('rejects unsafe protocols before assigning location or history with a root', async () => {
        const { env, client } = await setupClient({ ready: true })

        await expect(client.navigate('javascript:alert(1)')).rejects.toThrow(/Unsafe URL protocol/)
        expect(env.location.href).toBe('https://app.test/start?tab=1#top')
        expect(env.history.pushState).not.toHaveBeenCalled()
        expect(env.history.replaceState).not.toHaveBeenCalled()
        expect(fetchRscContent).not.toHaveBeenCalled()
    })

    it('keeps external http(s) navigation working', async () => {
        const { env, client } = await setupClient({ ready: true })

        await client.navigate('https://other.test/page')
        expect(env.location.href).toBe('https://other.test/page')
        expect(env.history.pushState).not.toHaveBeenCalled()
        expect(fetchRscContent).not.toHaveBeenCalled()
    })

    it('navigates relative hrefs through location when there is no root', async () => {
        const { env, client } = await setupClient()

        await client.navigate('/next')
        expect(env.location.href).toBe('/next')
        expect(fetchRscContent).not.toHaveBeenCalled()
    })
})

describe('navigation options and scroll', () => {
    it('uses replaceState and skips scrolling to top when replace is true and scroll is false', async () => {
        const { env, client } = await setupClient({ ready: true })
        fetchRscContent.mockResolvedValue(rscResult('replaced-content', { finalHref: '/x' }))

        await client.navigate('/x', { replace: true, scroll: false })

        expect(env.history.replaceState).toHaveBeenCalledTimes(1)
        expect(env.history.replaceState).toHaveBeenCalledWith(
            { spa: true, scrollY: 0 },
            '',
            '/x'
        )
        expect(env.history.pushState).not.toHaveBeenCalled()
        expect(env.scrollTo).not.toHaveBeenCalled()
        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/x' })
    })

    it('restores the scroll saved before navigation when the route fails', async () => {
        const { env, client } = await setupClient({ ready: true, scrollY: 240 })
        fetchRscContent.mockRejectedValue(new Error('boom'))

        await expect(client.navigate('/broken')).rejects.toThrow('boom')

        expect(env.storage.get('hedhop:scroll:/start?tab=1')).toBe('240')
        expect(env.scrollTo).toHaveBeenCalledTimes(1)
        expect(env.scrollTo).toHaveBeenCalledWith(0, 240)
        expect(env.frames).toHaveLength(0)
    })

    it('scrolls to hash targets after a frame instead of scrolling to top', async () => {
        const { env, client } = await setupClient({ ready: true })
        fetchRscContent.mockResolvedValue(rscResult('hash-content', { finalHref: '/target#section' }))

        await client.navigate('/target#section')

        expect(env.frames).toHaveLength(1)
        expect(env.scrollTo).not.toHaveBeenCalled()
        const scrollIntoView = vi.fn()
        const getElementById = vi.fn(() => ({ scrollIntoView }))
        vi.stubGlobal('document', { getElementById })

        env.frames[0](0)

        expect(getElementById).toHaveBeenCalledWith('section')
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
        expect(env.scrollTo).not.toHaveBeenCalled()
    })
})

describe('prefetch metadata and cache isolation', () => {
    it('does not mutate params during prefetch and applies metadata on commit', async () => {
        const { client, params, root } = await setupClient({ ready: true })
        params.setCurrentParams({ stale: 'value' })
        fetchRscContent.mockResolvedValue(rscResult('page-content', {
            finalHref: '/notes/7',
            metadata: { params: { id: 'note-7' } },
        }))

        await client.prefetch('/notes/7')
        expect(fetchRscContent).toHaveBeenCalledTimes(1)
        expect(params.getCurrentParams()).toEqual({ stale: 'value' })

        await client.navigate('/notes/7')
        expect(fetchRscContent).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith('page-content')
        expect(params.getCurrentParams()).toEqual({ id: 'note-7' })
        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/notes/7' })
    })

    it('does not fetch or cache cross-origin prefetches', async () => {
        const { client } = await setupClient()
        fetchRscContent.mockResolvedValue(rscResult('same-origin'))

        await client.prefetch('https://other.test/notes')
        expect(fetchRscContent).not.toHaveBeenCalled()

        await client.prefetch('/notes')
        expect(fetchRscContent).toHaveBeenCalledTimes(1)
        expect(fetchRscContent).toHaveBeenCalledWith('/notes')
    })

    it('clears the prefetch TTL timer when consumed and on mutation invalidation', async () => {
        const { env, client } = await setupClient({ ready: true })
        fetchRscContent.mockResolvedValue(rscResult('content'))

        await client.prefetch('/cached')
        expect(vi.getTimerCount()).toBe(1)

        await client.navigate('/cached')
        expect(vi.getTimerCount()).toBe(0)

        fetchRscContent.mockResolvedValue(rscResult('mutated'))
        await client.prefetch('/mutated')
        expect(vi.getTimerCount()).toBe(1)

        client.initNavigation()
        await env.windowLike.fetch('/api/mutate', { method: 'POST' })
        expect(vi.getTimerCount()).toBe(0)
    })

    it('keeps existing params when navigation response metadata is null', async () => {
        const { client, params } = await setupClient({ ready: true })
        params.setCurrentParams({ keep: 'me' })
        fetchRscContent.mockResolvedValue(rscResult('content', { metadata: null }))

        await client.navigate('/target')

        expect(params.getCurrentParams()).toEqual({ keep: 'me' })
    })

    it('clears a redirected prefetch from cache so the next navigation refetches', async () => {
        const { client, params, root } = await setupClient({ ready: true })
        fetchRscContent
            .mockResolvedValueOnce(rscResult('login-redirected', {
                redirected: true,
                finalHref: '/login',
                metadata: { params: { source: 'prefetch' } },
            }))
            .mockResolvedValueOnce(rscResult('protected-content', {
                redirected: false,
                finalHref: '/protected',
                metadata: { params: { source: 'navigation' } },
            }))

        await client.prefetch('/protected')
        expect(fetchRscContent).toHaveBeenCalledTimes(1)
        expect(params.getCurrentParams()).toEqual({})
        expect(vi.getTimerCount()).toBe(0)

        await client.navigate('/protected')

        expect(fetchRscContent).toHaveBeenCalledTimes(2)
        expect(root.render).toHaveBeenCalledWith('protected-content')
        expect(params.getCurrentParams()).toEqual({ source: 'navigation' })
        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/protected' })
    })

    it('reuses a prefetched entry before the 30s TTL expires', async () => {
        const { client, root } = await setupClient({ ready: true })
        fetchRscContent.mockResolvedValue(rscResult('cached-content'))

        await client.prefetch('/cached-ttl')
        await vi.advanceTimersByTimeAsync(29_999)
        await client.navigate('/cached-ttl')

        expect(fetchRscContent).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith('cached-content')
    })

    it('expires the prefetch cache after the 30s TTL', async () => {
        const { client, root } = await setupClient({ ready: true })
        fetchRscContent
            .mockResolvedValueOnce(rscResult('first-content'))
            .mockResolvedValueOnce(rscResult('second-content'))

        await client.prefetch('/expiring')
        expect(vi.getTimerCount()).toBe(1)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(vi.getTimerCount()).toBe(0)

        await client.navigate('/expiring')

        expect(fetchRscContent).toHaveBeenCalledTimes(2)
        expect(root.render).toHaveBeenCalledWith('second-content')
    })

    it('deduplicates concurrent prefetches for the same href', async () => {
        const { client, root } = await setupClient({ ready: true })
        const deferred = createDeferred<RscFetchResult>()
        fetchRscContent.mockReturnValue(deferred.promise)

        const first = client.prefetch('/same')
        const second = client.prefetch('/same')

        expect(fetchRscContent).toHaveBeenCalledTimes(1)
        deferred.resolve(rscResult('shared-content', { finalHref: '/same' }))
        await Promise.all([first, second])

        await client.navigate('/same')
        expect(fetchRscContent).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith('shared-content')
    })
})

describe('redirected navigation', () => {
    it('commits the final redirect URL, metadata, params and navigation event', async () => {
        const { env, client, params, state, root } = await setupClient({ ready: true })
        fetchRscContent.mockResolvedValue(rscResult('login-content', {
            redirected: true,
            finalHref: '/login?next=1',
            metadata: { params: { id: 'login-1' } },
        }))
        const navigations: string[] = []
        state.onNavigate((pathname: string) => navigations.push(pathname))

        await client.navigate('/protected')

        expect(fetchRscContent).toHaveBeenCalledWith('/protected', expect.any(AbortSignal))
        expect(env.history.pushState).toHaveBeenCalledTimes(1)
        expect(env.history.pushState).toHaveBeenCalledWith(
            expect.objectContaining({ spa: true }),
            '',
            '/login?next=1'
        )
        expect(env.history.replaceState).not.toHaveBeenCalled()
        expect(root.render).toHaveBeenCalledWith('login-content')
        expect(params.getCurrentParams()).toEqual({ id: 'login-1' })
        expect(navigations).toEqual(['/login'])
        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/login' })
    })
})

describe('mutation invalidation', () => {
    it('does not clear prefetched entries for GET or HEAD requests', async () => {
        const { env, client } = await setupClient({ ready: true })
        fetchRscContent.mockResolvedValue(rscResult('cached-content'))

        await client.prefetch('/cached')
        client.initNavigation()
        await env.windowLike.fetch('/api/read', { method: 'GET' })
        await env.windowLike.fetch('/api/head', { method: 'HEAD' })

        expect(vi.getTimerCount()).toBe(1)
        await client.navigate('/cached')
        expect(fetchRscContent).toHaveBeenCalledTimes(1)
    })

    it('clears prefetched entries after a POST request', async () => {
        const { env, client } = await setupClient({ ready: true })
        fetchRscContent
            .mockResolvedValueOnce(rscResult('before-mutation'))
            .mockResolvedValueOnce(rscResult('after-mutation'))

        await client.prefetch('/cached')
        client.initNavigation()
        await env.windowLike.fetch('/api/mutate', { method: 'POST' })

        expect(vi.getTimerCount()).toBe(0)
        await client.navigate('/cached')
        expect(fetchRscContent).toHaveBeenCalledTimes(2)
    })

    it('clears prefetched entries when a non-GET Request is passed', async () => {
        const { env, client } = await setupClient({ ready: true })
        fetchRscContent
            .mockResolvedValueOnce(rscResult('before-request-mutation'))
            .mockResolvedValueOnce(rscResult('after-request-mutation'))

        await client.prefetch('/cached-request')
        client.initNavigation()
        await env.windowLike.fetch(new Request('https://app.test/api/mutate', { method: 'POST' }))

        expect(vi.getTimerCount()).toBe(0)
        await client.navigate('/cached-request')
        expect(fetchRscContent).toHaveBeenCalledTimes(2)
    })
})

describe('navigation races', () => {
    it('ignores a stale cached prefetch rejection instead of rolling back the active navigation', async () => {
        const { env, client, params, state, root } = await setupClient({ ready: true })
        const slow = createDeferred<RscFetchResult>()
        const fast = rscResult('fast-content', {
            finalHref: '/fast',
            metadata: { params: { id: 'fast' } },
        })
        fetchRscContent.mockImplementation((href: string) => {
            if (href === '/slow') return slow.promise
            return Promise.resolve(fast)
        })
        const navigations: string[] = []
        const stateUpdates: NavigationState[] = []
        state.onNavigate((pathname: string) => navigations.push(pathname))
        state.onNavigationStateChange((next: NavigationState) => {
            stateUpdates.push({ ...next })
        })

        await client.prefetch('/slow')
        const slowNavigation = client.navigate('/slow')
        expect(client.getNavigationState()).toEqual({ isPending: true, currentPath: '/slow' })

        await client.navigate('/fast')

        slow.reject(new Error('stale failure'))
        await slowNavigation

        expect(root.render).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith('fast-content')
        expect(params.getCurrentParams()).toEqual({ id: 'fast' })
        expect(navigations).toEqual(['/fast'])
        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/fast' })
        expect(stateUpdates.at(-1)).toEqual({ isPending: false, currentPath: '/fast' })
        expect(env.history.pushState).toHaveBeenLastCalledWith(
            expect.objectContaining({ spa: true }),
            '',
            '/fast'
        )
        expect(env.history.replaceState).not.toHaveBeenCalled()
    })

    it('does not apply metadata from a stale prefetched result that resolves after abort', async () => {
        const { client, params, root } = await setupClient({ ready: true })
        const slow = createDeferred<RscFetchResult>()
        const fast = rscResult('fast-content', {
            finalHref: '/fast',
            metadata: { params: { id: 'fast' } },
        })
        fetchRscContent.mockImplementation((href: string) => {
            if (href === '/slow') return slow.promise
            return Promise.resolve(fast)
        })

        await client.prefetch('/slow')
        const slowNavigation = client.navigate('/slow')
        expect(client.getNavigationState()).toEqual({ isPending: true, currentPath: '/slow' })

        await client.navigate('/fast')

        slow.resolve(rscResult('slow-content', {
            finalHref: '/slow',
            metadata: { params: { id: 'slow' } },
        }))
        await slowNavigation

        expect(params.getCurrentParams()).toEqual({ id: 'fast' })
        expect(root.render).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith('fast-content')
    })

    it('rolls back once when the active navigation fails', async () => {
        const { env, client, state } = await setupClient({ ready: true })
        fetchRscContent.mockRejectedValue(new Error('boom'))
        const stateUpdates: NavigationState[] = []
        state.onNavigationStateChange((next: NavigationState) => {
            stateUpdates.push({ ...next })
        })

        await expect(client.navigate('/broken')).rejects.toThrow('boom')

        expect(stateUpdates).toEqual([
            { isPending: true, currentPath: '/broken' },
            { isPending: false, currentPath: '/start' },
        ])
        expect(env.history.pushState).not.toHaveBeenCalled()
        expect(env.history.replaceState).not.toHaveBeenCalled()
    })

    it('does not push a history entry before navigation content resolves', async () => {
        const { env, client } = await setupClient({ ready: true })
        const pending = createDeferred<RscFetchResult>()
        fetchRscContent.mockReturnValue(pending.promise)

        const navigation = client.navigate('/slow')
        expect(env.history.pushState).not.toHaveBeenCalled()
        expect(client.getNavigationState()).toEqual({ isPending: true, currentPath: '/slow' })

        pending.resolve(rscResult('slow-content', { finalHref: '/slow' }))
        await navigation
        expect(env.history.pushState).toHaveBeenCalledTimes(1)
        expect(env.history.pushState).toHaveBeenCalledWith(
            expect.objectContaining({ spa: true }),
            '',
            '/slow'
        )
    })
})

describe('popstate navigation', () => {
    it('does not restore scroll or state from an aborted popstate navigation', async () => {
        const { env, client, state } = await setupClient({ ready: true, init: true })
        const first = createDeferred<RscFetchResult>()
        fetchRscContent
            .mockImplementationOnce(() => first.promise)
            .mockResolvedValueOnce(rscResult('second-content', { finalHref: '/second' }))

        env.setLocation('/first')
        env.dispatchPopstate()
        expect(client.getNavigationState()).toEqual({ isPending: true, currentPath: '/first' })

        env.setLocation('/second')
        await client.navigate('/second')

        const stateUpdates: NavigationState[] = []
        state.onNavigationStateChange((next: NavigationState) => {
            stateUpdates.push({ ...next })
        })

        first.reject(new Error('stale popstate failure'))
        await first.promise.catch(() => {})
        await vi.advanceTimersByTimeAsync(0)

        expect(stateUpdates).toHaveLength(0)
        expect(env.frames).toHaveLength(0)
        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/second' })
        expect(state.getNavigationState().currentPath).toBe('/second')
    })

    it('restores scroll after a successful active popstate navigation', async () => {
        const { env, client, state } = await setupClient({ ready: true, init: true })
        fetchRscContent.mockResolvedValue(rscResult('popped-content', { finalHref: '/target' }))
        env.storage.set('hedhop:scroll:/target', '120')
        const navigations: string[] = []
        state.onNavigate((pathname: string) => navigations.push(pathname))

        env.setLocation('/target')
        await env.waitForFrame(() => env.dispatchPopstate())

        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/target' })
        expect(navigations).toEqual(['/target'])
        expect(env.frames).toHaveLength(1)
        env.frames[0](0)
        expect(env.scrollTo).toHaveBeenCalledWith(0, 120)
    })

    it('clears pending state and restores scroll when an active popstate navigation fails', async () => {
        const { env, client } = await setupClient({ ready: true, init: true })
        fetchRscContent.mockRejectedValue(new Error('popstate failed'))
        env.storage.set('hedhop:scroll:/broken', '80')

        env.setLocation('/broken')
        await env.waitForFrame(() => env.dispatchPopstate())

        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/broken' })
        expect(env.frames).toHaveLength(1)
        env.frames[0](0)
        expect(env.scrollTo).toHaveBeenCalledWith(0, 80)
    })

    it('ignores popstate events without SPA state', async () => {
        const { env, client, state } = await setupClient({ ready: true, init: true })

        env.dispatchPopstate(null)
        env.dispatchPopstate({})
        env.dispatchPopstate({ spa: false })

        expect(fetchRscContent).not.toHaveBeenCalled()
        expect(env.frames).toHaveLength(0)
        expect(client.getNavigationState()).toEqual({ isPending: false, currentPath: '/start' })
        expect(state.getNavigationState()).toEqual({ isPending: false, currentPath: '/start' })
    })

    it('ignores popstate navigations before the router root is ready', async () => {
        const { env, client } = await setupClient({ init: true })
        env.setLocation('/target')

        env.dispatchPopstate({ spa: true })

        expect(fetchRscContent).not.toHaveBeenCalled()
        expect(env.frames).toHaveLength(0)
        expect(client.isReady()).toBe(false)
    })

    it('registers a single popstate listener and fetch wrapper when initialized twice', async () => {
        const { env, client, waitForIdle } = await setupClient({ ready: true })
        fetchRscContent.mockResolvedValue(rscResult('once', { finalHref: '/target' }))

        client.initNavigation()
        const firstWrappedFetch = env.windowLike.fetch
        client.initNavigation()

        const popstateListeners = env.windowLike.addEventListener.mock.calls.filter(
            (call) => call[0] === 'popstate'
        )
        expect(popstateListeners).toHaveLength(1)
        expect(env.windowLike.fetch).toBe(firstWrappedFetch)

        env.setLocation('/target')
        await waitForIdle(() => env.dispatchPopstate({ spa: true }))

        expect(fetchRscContent).toHaveBeenCalledTimes(1)
    })
})
