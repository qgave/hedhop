import { AsyncLocalStorage } from 'node:async_hooks'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useHash } from '../../../src/hooks/use-location'
import { useLocation } from '../../../src/hooks/use-location'
import { getRequestContextStore, useNavigationState } from '../../../src/hooks/use-navigation-state'
import { useParams } from '../../../src/hooks/use-params'
import { usePathname } from '../../../src/hooks/use-pathname'
import { setCurrentParams } from '../../../src/navigation/params'
import { requestContext, setContextStorage } from '../../../src/request/context'

const requestContextGetterKey = Symbol.for('hedhop.requestContext.getStore')
const globalScope = globalThis as unknown as Record<PropertyKey, unknown>

const SnapshotProbe = () => {
    const params = useParams()
    const pathname = usePathname()
    const state = useNavigationState()
    const location = useLocation()
    const hash = useHash()
    const search = new URLSearchParams(location.search).get('tab') ?? ''
    return (
        <div
            data-params={JSON.stringify(params)}
            data-path={pathname}
            data-pending={String(state.isPending)}
            data-state-path={state.currentPath}
            data-location={JSON.stringify(location)}
            data-search={search}
            data-hash={hash}
        />
    )
}

describe('hydration hooks SSR snapshots', () => {
    beforeAll(() => {
        setContextStorage(new AsyncLocalStorage())
    })

    afterEach(() => {
        setCurrentParams({})
        Reflect.deleteProperty(globalThis, requestContextGetterKey)
        vi.unstubAllGlobals()
    })

    afterAll(() => {
        setContextStorage({ getStore: () => undefined, run: (_, callback) => callback() })
    })

    it('renders stable empty snapshots without a request context', () => {
        const first = renderToStaticMarkup(<SnapshotProbe />)
        const second = renderToStaticMarkup(<SnapshotProbe />)

        expect(first).toBe(second)
        expect(first).toContain('data-params="{}"')
        expect(first).toContain('data-path=""')
        expect(first).toContain('data-pending="false"')
        expect(first).toContain('data-state-path=""')
        expect(first).toContain('data-search=""')
        expect(first).toContain('data-hash=""')
    })

    it('derives pathname, location and params from the active request context', () => {
        const request = new Request('https://app.test/notes/42?tab=edit')
        const html = requestContext.run(
            { request, config: {}, params: { id: '42' } },
            () => renderToStaticMarkup(<SnapshotProbe />)
        )

        expect(html).toContain('data-params="{&quot;id&quot;:&quot;42&quot;}"')
        expect(html).toContain('data-path="/notes/42"')
        expect(html).toContain('data-state-path="/notes/42"')
        expect(html).toContain('data-search="edit"')
        expect(html).toContain('data-hash=""')
        expect(html).toContain('data-location="{&quot;pathname&quot;:&quot;/notes/42&quot;,&quot;search&quot;:&quot;?tab=edit&quot;,&quot;hash&quot;:&quot;&quot;}"')
    })

    it('normalizes .rsc request URLs for pathname, location and search', () => {
        const request = new Request('https://app.test/notes/42.rsc?tab=edit')
        const html = requestContext.run(
            { request, config: {}, params: { id: '42' } },
            () => renderToStaticMarkup(<SnapshotProbe />)
        )

        expect(html).toContain('data-path="/notes/42"')
        expect(html).toContain('data-state-path="/notes/42"')
        expect(html).toContain('data-search="edit"')
        expect(html).toContain('data-hash=""')
        expect(html).toContain(
            'data-location="{&quot;pathname&quot;:&quot;/notes/42&quot;,&quot;search&quot;:&quot;?tab=edit&quot;,&quot;hash&quot;:&quot;&quot;}"'
        )

        const rootRequest = new Request('https://app.test/.rsc?x=1')
        const rootHtml = requestContext.run(
            { request: rootRequest, config: {} },
            () => renderToStaticMarkup(<SnapshotProbe />)
        )
        expect(rootHtml).toContain('data-path="/"')
        expect(rootHtml).toContain('data-state-path="/"')
        expect(rootHtml).toContain('data-search=""')
        expect(rootHtml).toContain(
            'data-location="{&quot;pathname&quot;:&quot;/&quot;,&quot;search&quot;:&quot;?x=1&quot;,&quot;hash&quot;:&quot;&quot;}"'
        )
    })

    it('returns stable empty snapshots for an invalid request URL', () => {
        const invalidRequest = { url: 'not a valid url' } as Request
        const render = () =>
            requestContext.run(
                { request: invalidRequest, config: {} },
                () => renderToStaticMarkup(<SnapshotProbe />)
            )

        const first = render()
        const second = render()

        expect(first).toBe(second)
        expect(first).toContain('data-params="{}"')
        expect(first).toContain('data-path=""')
        expect(first).toContain('data-state-path=""')
        expect(first).toContain('data-search=""')
        expect(first).toContain('data-hash=""')
        expect(first).toContain(
            'data-location="{&quot;pathname&quot;:&quot;&quot;,&quot;search&quot;:&quot;&quot;,&quot;hash&quot;:&quot;&quot;}"'
        )
    })

    it('resolves SSR snapshots from the global request context getter without a local store', () => {
        const request = new Request('https://app.test/global/7?tab=global')
        const store = { request, config: {}, params: { id: '7' } }
        globalScope[requestContextGetterKey] = () => store

        expect(requestContext.getStore()).toBeUndefined()
        expect(getRequestContextStore()).toEqual(store)

        const html = renderToStaticMarkup(<SnapshotProbe />)
        expect(html).toContain('data-params="{&quot;id&quot;:&quot;7&quot;}"')
        expect(html).toContain('data-path="/global/7"')
        expect(html).toContain('data-state-path="/global/7"')
        expect(html).toContain('data-search="global"')
        expect(html).toContain(
            'data-location="{&quot;pathname&quot;:&quot;/global/7&quot;,&quot;search&quot;:&quot;?tab=global&quot;,&quot;hash&quot;:&quot;&quot;}"'
        )
    })

    it('treats a throwing global request context getter as missing', () => {
        globalScope[requestContextGetterKey] = () => {
            throw new Error('getter boom')
        }

        expect(getRequestContextStore()).toBeUndefined()
        const first = renderToStaticMarkup(<SnapshotProbe />)
        const second = renderToStaticMarkup(<SnapshotProbe />)

        expect(first).toBe(second)
        expect(first).toContain('data-params="{}"')
        expect(first).toContain('data-path=""')
        expect(first).toContain('data-state-path=""')
        expect(first).toContain(
            'data-location="{&quot;pathname&quot;:&quot;&quot;,&quot;search&quot;:&quot;&quot;,&quot;hash&quot;:&quot;&quot;}"'
        )
    })

    it('isolates overlapping AsyncLocalStorage runs with interleaved awaits', async () => {
        const firstStore = {
            request: new Request('https://app.test/first/1?tab=one'),
            config: {},
            params: { id: 'one' },
        }
        const secondStore = {
            request: new Request('https://app.test/second/2?tab=two'),
            config: {},
            params: { id: 'two' },
        }

        let releaseFirst!: () => void
        let releaseSecond!: () => void
        const firstGate = new Promise<void>(resolve => {
            releaseFirst = resolve
        })
        const secondGate = new Promise<void>(resolve => {
            releaseSecond = resolve
        })
        let firstReached!: () => void
        let secondReached!: () => void
        const firstReady = new Promise<void>(resolve => {
            firstReached = resolve
        })
        const secondReady = new Promise<void>(resolve => {
            secondReached = resolve
        })

        const run = (store: typeof firstStore, gate: Promise<void>, ready: () => void) =>
            requestContext.run(store, async () => {
                await Promise.resolve()
                const beforeGate = getRequestContextStore()
                ready()
                await gate
                await Promise.resolve()
                const afterGate = getRequestContextStore()
                return {
                    beforeGate,
                    afterGate,
                    html: renderToStaticMarkup(<SnapshotProbe />),
                }
            })

        const firstPromise = run(firstStore, firstGate, firstReached)
        await firstReady
        const secondPromise = run(secondStore, secondGate, secondReached)
        await secondReady

        releaseSecond()
        const secondResult = await secondPromise
        releaseFirst()
        const firstResult = await firstPromise

        expect(secondResult.beforeGate).toBe(secondStore)
        expect(secondResult.afterGate).toBe(secondStore)
        expect(secondResult.html).toContain('data-params="{&quot;id&quot;:&quot;two&quot;}"')
        expect(secondResult.html).toContain('data-path="/second/2"')
        expect(secondResult.html).toContain('data-state-path="/second/2"')
        expect(secondResult.html).toContain('data-search="two"')

        expect(firstResult.beforeGate).toBe(firstStore)
        expect(firstResult.afterGate).toBe(firstStore)
        expect(firstResult.html).toContain('data-params="{&quot;id&quot;:&quot;one&quot;}"')
        expect(firstResult.html).toContain('data-path="/first/1"')
        expect(firstResult.html).toContain('data-state-path="/first/1"')
        expect(firstResult.html).toContain('data-search="one"')
        expect(firstResult.html).not.toContain('/second/2')
        expect(secondResult.html).not.toContain('/first/1')
    })

    it('matches server output with client hydration snapshots', () => {
        const request = new Request('https://app.test/notes/42?tab=edit')
        const serverHtml = requestContext.run(
            { request, config: {}, params: { id: '42' } },
            () => renderToStaticMarkup(<SnapshotProbe />)
        )

        // client entry applies RSC header params before hydrateRoot; browser URL matches the request except the fragment
        setCurrentParams({ id: '42' })
        vi.stubGlobal('window', {
            location: {
                pathname: '/notes/42',
                search: '?tab=edit',
                hash: '#details',
            },
        })

        const clientHydrationHtml = renderToStaticMarkup(<SnapshotProbe />)
        expect(clientHydrationHtml).toBe(serverHtml)
        expect(clientHydrationHtml).toContain('data-hash=""')
        expect(clientHydrationHtml).not.toContain('#details')
    })

    it('registers the request context getter globally via setContextStorage for hooks without a local store', async () => {
        vi.resetModules()
        Reflect.deleteProperty(globalThis, requestContextGetterKey)
        const { setContextStorage: setFreshStorage } = await import('../../../src/request/context')
        const storage = new AsyncLocalStorage<unknown>()
        setFreshStorage(storage as unknown as Parameters<typeof setFreshStorage>[0])

        expect(typeof globalScope[requestContextGetterKey]).toBe('function')

        const request = new Request('https://app.test/head-global?tab=head')
        const store = { request, config: {}, params: { id: 'head' } }
        let resolvedStore: unknown
        const html = storage.run(store, () => {
            resolvedStore = getRequestContextStore()
            return renderToStaticMarkup(<SnapshotProbe />)
        })

        expect(requestContext.getStore()).toBeUndefined()
        expect(resolvedStore).toEqual(store)
        expect(html).toContain('data-params="{&quot;id&quot;:&quot;head&quot;}"')
        expect(html).toContain('data-path="/head-global"')
        expect(html).toContain('data-state-path="/head-global"')
        expect(html).toContain('data-search="head"')
    })

    it('does not register a request context bridge merely by importing Head', async () => {
        vi.resetModules()
        Reflect.deleteProperty(globalThis, requestContextGetterKey)
        await import('../../../src/ui/Head')
        expect(globalScope[requestContextGetterKey]).toBeUndefined()
    })

    it('merges a previous request context getter when setContextStorage is called', async () => {
        vi.resetModules()
        Reflect.deleteProperty(globalThis, requestContextGetterKey)
        const { setContextStorage: setFreshStorage } = await import('../../../src/request/context')
        let currentHeadStore: { request: Request; config: Record<string, unknown>; params?: Record<string, string> } | undefined
        const storage = {
            getStore: () => currentHeadStore,
            run: <R,>(_: unknown, callback: () => R) => callback(),
        }

        const previousStore = {
            request: new Request('https://app.test/previous'),
            config: {},
            params: { id: 'prev' },
        }
        let previousValue: typeof previousStore | undefined = previousStore
        const previous = vi.fn(() => previousValue)
        globalScope[requestContextGetterKey] = previous

        setFreshStorage(storage as unknown as Parameters<typeof setFreshStorage>[0])

        const merged = globalScope[requestContextGetterKey]
        expect(typeof merged).toBe('function')
        expect(merged).not.toBe(previous)
        expect((merged as () => unknown)()).toBe(previousStore)
        expect(previous).toHaveBeenCalledTimes(1)

        previousValue = undefined
        currentHeadStore = {
            request: new Request('https://app.test/head-fallback'),
            config: {},
            params: { id: 'head-fallback' },
        }
        expect((merged as () => unknown)()).toBe(currentHeadStore)
        expect(previous).toHaveBeenCalledTimes(2)

        currentHeadStore = undefined
        expect((merged as () => unknown)()).toBeUndefined()
        expect(previous).toHaveBeenCalledTimes(3)
    })
})
