import { AsyncLocalStorage } from 'node:async_hooks'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createRscHandler } from '../../../../src/entry-runtime/rsc/handler'
import type {
    RscHandlerOptions,
    ServerActionRuntime,
} from '../../../../src/entry-runtime/rsc'
import type { RscRenderData, RscRenderOptions, SSREntry } from '../../../../src/entry-runtime/rsc/types'
import { getRouteNonce, requestContext, setContextStorage } from '../../../../src/request/context'
import { Router, route } from '../../../../src/router/define'
import type { PageModule } from '../../../../src/types'

const originalNodeEnv = process.env.NODE_ENV

const streamOf = (text: string): ReadableStream<Uint8Array> => new ReadableStream({
    start(controller) {
        controller.enqueue(new TextEncoder().encode(text))
        controller.close()
    },
})

const Skeleton = () => null

const homePage: PageModule = {
    default: Skeleton,
    config: { meta: { title: 'Home' } },
}
const helloPage: PageModule = {
    default: Skeleton,
    config: { meta: { title: 'Hello' } },
}
const actionsPage: PageModule = {
    default: Skeleton,
    config: { meta: { title: 'Actions' } },
}
const redirectPage: PageModule = {
    default: Skeleton,
    config: { redirect: '/next', redirectStatus: 303 },
}
const apiPage = {
    default: Skeleton,
    POST: () => new Response('api-ok', {
        status: 201,
        headers: { 'Content-Type': 'text/plain', 'Server-Timing': 'user;dur=42' },
    }),
}
const plainApiPage = {
    default: Skeleton,
    POST: () => new Response('plain-api', { headers: { 'Content-Type': 'text/plain' } }),
}
const notFoundPage: PageModule = { default: Skeleton }

const createRouter = (): Router => {
    const router = new Router()
    router.map(
        route('/').page('pages/home'),
        route('/hello/:id').page('pages/hello'),
        route('/actions/:id').page('pages/actions'),
        route('/redirect').page('pages/redirect'),
        route('/api').page('pages/api'),
        route('/plain-api').page('pages/plain-api'),
    )
    router.notFound('pages/404')
    return router
}

const createActionRuntime = (): ServerActionRuntime => ({
    createTemporaryReferenceSet: () => ({ refs: true }),
    decodeReply: async () => [],
    loadServerAction: async () => async () => 'acted',
    decodeAction: async () => async () => 'ok',
    decodeFormState: async () => undefined,
})

type Harness = {
    handler: ReturnType<typeof createRscHandler>
    state: {
        loadAppCalls: number
        renderCalls: Array<{ data: RscRenderData; options: RscRenderOptions }>
        ssrCalls: Array<{ meta: unknown; opts: Record<string, unknown> | undefined }>
        contextParams: unknown
        contextNonce: unknown
    }
    router: Router
    options: RscHandlerOptions
}

const createHarness = (overrides: Partial<RscHandlerOptions> = {}): Harness => {
    const router = createRouter()
    const state: Harness['state'] = {
        loadAppCalls: 0,
        renderCalls: [],
        ssrCalls: [],
        contextParams: undefined,
        contextNonce: undefined,
    }
    const options: RscHandlerOptions = {
        loadUserApp: async () => {
            state.loadAppCalls++
            return { default: Skeleton, router }
        },
        pageModules: {
            '/src/pages/home.tsx': async () => homePage,
            '/src/pages/hello.tsx': async () => helloPage,
            '/src/pages/actions.tsx': async () => actionsPage,
            '/src/pages/redirect.tsx': async () => redirectPage,
            '/src/pages/api.ts': async () => apiPage,
            '/src/pages/plain-api.ts': async () => plainApiPage,
            '/src/pages/404.tsx': async () => notFoundPage,
        },
        layoutModules: {},
        componentModules: {},
        actionManifest: {
            pages: { 'pages/actions': ['page-action#run'] },
            layouts: {},
        },
        loadSsrModule: async (): Promise<SSREntry> => ({
            handleSsr: async (_rscStream, meta, opts) => {
                state.ssrCalls.push({ meta, opts: opts as Record<string, unknown> | undefined })
                return streamOf('<html>ssr</html>')
            },
        }),
        renderToReadableStream: (data, renderOptions) => {
            state.renderCalls.push({ data, options: renderOptions })
            state.contextParams = requestContext.getStore()?.params
            state.contextNonce = getRouteNonce()
            return streamOf('rsc-payload')
        },
        actionRuntime: createActionRuntime(),
        security: { hsts: false, cspMode: 'report-only' },
        dev: false,
        prod: false,
        base: '/',
        trailingSlash: false,
        streaming: true,
        ssrTimeout: 15000,
        ...overrides,
    }
    return { handler: createRscHandler(options), state, router, options }
}

beforeAll(() => {
    setContextStorage(new AsyncLocalStorage())
})

afterAll(() => {
    setContextStorage({ getStore: () => undefined, run: (_, callback) => callback() })
})

afterEach(() => {
    vi.restoreAllMocks()
    if (originalNodeEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
})

describe('createRscHandler RSC and SSR rendering', () => {
    it('renders RSC responses with metadata, params, nonce, context and timing', async () => {
        const { handler, state } = createHarness()
        const response = await handler.handle(new Request('https://app.test/hello/abc.rsc'))
        const body = await response.text()

        expect(response.status).toBe(200)
        expect(body).toBe('rsc-payload')
        expect(response.headers.get('content-type')).toBe('text/x-component;charset=utf-8')
        expect(JSON.parse(decodeURIComponent(response.headers.get('x-hedhop-meta')!))).toEqual({ title: 'Hello' })
        expect(JSON.parse(decodeURIComponent(response.headers.get('x-hedhop-params')!))).toEqual({ id: 'abc' })
        expect(response.headers.get('server-timing')).toMatch(/route;desc="Route match";dur=/)
        expect(response.headers.get('server-timing')).toMatch(/rsc;desc="RSC render";dur=/)
        expect(response.headers.get('server-timing')).not.toContain('ssr;')
        expect(response.headers.get('content-security-policy-report-only')).toBeTruthy()
        expect(response.headers.get('x-frame-options')).toBe('DENY')

        expect(state.renderCalls).toHaveLength(1)
        expect(state.renderCalls[0].data.returnValue).toBeUndefined()
        expect(state.renderCalls[0].options.signal).toBeInstanceOf(AbortSignal)
        expect(state.contextParams).toEqual({ id: 'abc' })
        expect(typeof state.contextNonce).toBe('string')
        expect(state.ssrCalls).toHaveLength(0)
    })

    it('applies the timeout signal to plain .rsc requests too', async () => {
        const { handler, state } = createHarness({ ssrTimeout: 20 })
        await handler.handle(new Request('https://app.test/hello/abc.rsc'))
        const signal = state.renderCalls[0].options.signal
        expect(signal).toBeInstanceOf(AbortSignal)
        if (!signal.aborted) {
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('render signal did not abort')), 1000)
                signal.addEventListener('abort', () => {
                    clearTimeout(timer)
                    resolve()
                }, { once: true })
            })
        }
        expect(signal.aborted).toBe(true)
        expect(signal.reason?.name).toBe('TimeoutError')
    })

    it('cancels the RSC stream when SSR module loading or handling fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        let loadCancelled = 0
        const loadStream = new ReadableStream<Uint8Array>({
            cancel() {
                loadCancelled++
            },
        })
        const loadFailure = createHarness({
            loadSsrModule: async () => {
                throw new Error('ssr load failed')
            },
            renderToReadableStream: () => loadStream,
        })
        const loadResponse = await loadFailure.handler.handle(new Request('https://app.test/'))
        expect(loadResponse.status).toBe(500)
        expect(loadCancelled).toBe(1)

        let handleCancelled = 0
        const handleStream = new ReadableStream<Uint8Array>({
            cancel() {
                handleCancelled++
            },
        })
        const handleFailure = createHarness({
            loadSsrModule: async () => ({
                handleSsr: async () => {
                    throw new Error('ssr handle failed')
                },
            }),
            renderToReadableStream: () => handleStream,
        })
        const handleResponse = await handleFailure.handler.handle(new Request('https://app.test/'))
        expect(handleResponse.status).toBe(500)
        expect(handleCancelled).toBe(1)
    })

    it('renders HTML through the SSR module with timing and streaming options', async () => {
        const { handler, state } = createHarness({ streaming: false, ssrTimeout: 2500 })
        const response = await handler.handle(new Request('https://app.test/'))
        const body = await response.text()

        expect(response.status).toBe(200)
        expect(body).toBe('<html>ssr</html>')
        expect(response.headers.get('content-type')).toBe('text/html')
        expect(response.headers.get('server-timing')).toMatch(/route;desc="Route match";dur=/)
        expect(response.headers.get('server-timing')).toMatch(/rsc;desc="RSC render";dur=/)
        expect(response.headers.get('server-timing')).toMatch(/ssr;desc="SSR shell";dur=/)

        expect(state.ssrCalls).toHaveLength(1)
        expect(state.ssrCalls[0].meta).toEqual({ title: 'Home' })
        expect(state.ssrCalls[0].opts).toMatchObject({
            enableStreaming: false,
            timeoutMs: 2500,
            nonce: state.contextNonce,
        })
        expect(state.ssrCalls[0].opts?.signal).toBeInstanceOf(AbortSignal)
    })

    it('returns 500 when the SSR shell signals a shell error', async () => {
        const { handler } = createHarness({
            loadSsrModule: async () => ({
                handleSsr: async (_rscStream, _meta, opts) => {
                    opts?.onShellError?.(new Error('shell failed'))
                    return streamOf('fallback-html')
                },
            }),
        })
        const response = await handler.handle(new Request('https://app.test/'))
        expect(response.status).toBe(500)
        expect(await response.text()).toBe('fallback-html')
    })

    it('returns safe redirects for HTML and RSC requests', async () => {
        const { handler } = createHarness()

        const html = await handler.handle(new Request('https://app.test/redirect', { redirect: 'manual' }))
        expect(html.status).toBe(303)
        expect(html.headers.get('location')).toBe('/next')

        const rsc = await handler.handle(new Request('https://app.test/redirect.rsc'))
        expect(rsc.status).toBe(200)
        expect(rsc.headers.get('location')).toBe('/next')
        expect(rsc.headers.get('x-hedhop-redirect')).toBe('/next')
    })
})

describe('createRscHandler API and action dispatch', () => {
    it('returns API route responses directly with security headers and timing', async () => {
        const { handler } = createHarness()
        const response = await handler.handle(new Request('https://app.test/api', { method: 'POST' }))
        expect(response.status).toBe(201)
        expect(await response.text()).toBe('api-ok')
        expect(response.headers.get('server-timing')).toBe('user;dur=42')
        expect(response.headers.get('x-frame-options')).toBe('DENY')

        const plain = await handler.handle(new Request('https://app.test/plain-api', { method: 'POST' }))
        expect(plain.status).toBe(200)
        expect(plain.headers.get('server-timing')).toMatch(/route;desc="Route match";dur=/)
    })

    it('propagates the CSP nonce to render, API, action and error responses in enforce mode', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { handler, state } = createHarness({
            security: { hsts: false, cspMode: 'enforce' },
        })

        const rsc = await handler.handle(new Request('https://app.test/hello/abc.rsc'))
        const rscCsp = rsc.headers.get('content-security-policy') ?? ''
        expect(rscCsp).toContain("script-src 'self' 'nonce-")
        expect(rscCsp).not.toContain("script-src 'self' 'unsafe-inline'")
        const nonce = rscCsp.match(/'nonce-([^']+)'/)?.[1]
        expect(nonce).toBeTruthy()
        expect(state.contextNonce).toBe(nonce)

        const api = await handler.handle(new Request('https://app.test/api', { method: 'POST' }))
        const apiCsp = api.headers.get('content-security-policy') ?? ''
        expect(apiCsp).toContain("script-src 'self' 'nonce-")
        expect(apiCsp).not.toContain("script-src 'self' 'unsafe-inline'")

        const action = await handler.handle(new Request('https://app.test/actions/abc.rsc', {
            method: 'POST',
            headers: { 'x-rsc-action': 'other#run', 'content-type': 'text/plain' },
            body: '[]',
        }))
        expect(action.status).toBe(404)
        const actionCsp = action.headers.get('content-security-policy') ?? ''
        expect(actionCsp).toContain("script-src 'self' 'nonce-")
        expect(actionCsp).not.toContain("script-src 'self' 'unsafe-inline'")

        const failure = createHarness({
            security: { hsts: false, cspMode: 'enforce' },
            renderToReadableStream: () => {
                throw new Error('boom')
            },
        })
        const error = await failure.handler.handle(new Request('https://app.test/'))
        expect(error.status).toBe(500)
        const errorCsp = error.headers.get('content-security-policy') ?? ''
        expect(errorCsp).toContain("script-src 'self' 'nonce-")
        expect(errorCsp).not.toContain("script-src 'self' 'unsafe-inline'")
    })

    it('forwards temporaryReferences from a successful action to the RSC render', async () => {
        const { handler, state } = createHarness()
        const response = await handler.handle(new Request('https://app.test/actions/abc.rsc', {
            method: 'POST',
            headers: { 'x-rsc-action': 'page-action#run', 'content-type': 'text/plain' },
            body: '[]',
        }))
        expect(response.status).toBe(200)
        expect(state.renderCalls).toHaveLength(1)
        expect(state.renderCalls[0].options.temporaryReferences).toEqual({ refs: true })
    })

    it('returns a 400 RSC response with ok:false when action reply decoding fails', async () => {
        const renderCalls: RscRenderData[] = []
        const runtime = createHarness({
            actionRuntime: {
                ...createActionRuntime(),
                decodeReply: async () => {
                    throw new Error('bad reply')
                },
            },
            renderToReadableStream: (data) => {
                renderCalls.push(data)
                return streamOf(JSON.stringify({
                    returnValue: data.returnValue ? { ok: data.returnValue.ok } : undefined,
                }))
            },
        })
        const response = await runtime.handler.handle(new Request('https://app.test/actions/abc.rsc', {
            method: 'POST',
            headers: { 'x-rsc-action': 'page-action#run', 'content-type': 'text/plain' },
            body: '[]',
        }))
        expect(response.status).toBe(400)
        expect(response.ok).toBe(false)
        expect(response.headers.get('content-type')).toBe('text/x-component;charset=utf-8')
        expect(JSON.parse(await response.text())).toEqual({ returnValue: { ok: false } })
        expect(renderCalls).toHaveLength(1)
        expect(renderCalls[0].returnValue).toMatchObject({ ok: false })
        expect(renderCalls[0].returnValue?.data).toBeInstanceOf(Error)
        expect((renderCalls[0].returnValue?.data as Error).message).toBe('bad reply')
    })

    it('checks the action manifest before executing reachable RSC actions', async () => {
        const { handler, state } = createHarness()
        const response = await handler.handle(new Request('https://app.test/actions/abc.rsc', {
            method: 'POST',
            headers: { 'x-rsc-action': 'page-action#run', 'content-type': 'text/plain' },
            body: '[]',
        }))
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('rsc-payload')
        expect(state.renderCalls[0].data.returnValue).toEqual({ ok: true, data: 'acted' })
        expect(JSON.parse(decodeURIComponent(response.headers.get('x-hedhop-params')!))).toEqual({ id: 'abc' })

        const blocked = await handler.handle(new Request('https://app.test/actions/abc.rsc', {
            method: 'POST',
            headers: { 'x-rsc-action': 'other#run', 'content-type': 'text/plain' },
            body: '[]',
        }))
        expect(blocked.status).toBe(404)
        expect(await blocked.text()).toBe('Not Found')
    })

    it('rejects action requests when the production manifest is unavailable', async () => {
        const { handler } = createHarness({ actionManifest: null, prod: true })
        const response = await handler.handle(new Request('https://app.test/actions/abc.rsc', {
            method: 'POST',
            headers: {
                origin: 'https://app.test',
                'x-rsc-action': 'page-action#run',
                'content-type': 'text/plain',
            },
            body: '[]',
        }))
        expect(response.status).toBe(500)
        expect(await response.text()).toBe('Server Action manifest unavailable')
    })
})

describe('createRscHandler origin, errors and reset', () => {
    it('requires same-origin requests when the prod option is enabled', async () => {
        const { handler } = createHarness({ prod: true })

        const forbidden = await handler.handle(new Request('https://app.test/', { method: 'POST' }))
        expect(forbidden.status).toBe(403)
        expect(await forbidden.text()).toBe('Forbidden')
        expect(forbidden.headers.get('x-frame-options')).toBe('DENY')

        const allowed = await handler.handle(new Request('https://app.test/api', {
            method: 'POST',
            headers: { origin: 'https://app.test' },
        }))
        expect(allowed.status).toBe(201)
    })

    it('does not derive origin enforcement from NODE_ENV when prod is false', async () => {
        process.env.NODE_ENV = 'production'
        const { handler } = createHarness({ prod: false })

        const response = await handler.handle(new Request('https://app.test/api', { method: 'POST' }))
        expect(response.status).toBe(201)
    })

    it('turns initialization failures into logged, secured error responses and retries later', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const router = createRouter()
        let attempts = 0
        const { handler } = createHarness({
            loadUserApp: async () => {
                attempts++
                if (attempts === 1) throw new Error('boot failed')
                return { default: Skeleton, router }
            },
        })

        const failed = await handler.handle(new Request('https://app.test/'))
        expect(failed.status).toBe(500)
        expect(failed.headers.get('x-frame-options')).toBe('DENY')
        expect(failed.headers.get('server-timing')).toBeTruthy()
        expect(await failed.text()).toContain('Internal Server Error')
        expect(attempts).toBe(1)
        expect(errorSpy.mock.calls[0][0]).toContain('[Hedhop] Unhandled server error:')

        const retried = await handler.handle(new Request('https://app.test/'))
        expect(retried.status).toBe(200)
        expect(attempts).toBe(2)
    })

    it('does not cache the router when init fails before succeeding on a later request', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { handler, router } = createHarness()
        const initSpy = vi.spyOn(router, 'init').mockImplementationOnce(() => {
            throw new Error('init failed')
        })

        const failed = await handler.handle(new Request('https://app.test/'))
        expect(failed.status).toBe(500)
        expect(initSpy).toHaveBeenCalledTimes(1)

        const succeeded = await handler.handle(new Request('https://app.test/'))
        expect(succeeded.status).toBe(200)
        expect(initSpy).toHaveBeenCalledTimes(2)
    })

    it('shares a single initialization promise across concurrent cold-start requests', async () => {
        const { handler, options, router } = createHarness()
        let release = (): void => {}
        const gate = new Promise<void>((resolve) => {
            release = resolve
        })
        let loadCalls = 0
        options.loadUserApp = async () => {
            loadCalls++
            await gate
            return { default: Skeleton, router }
        }
        const initSpy = vi.spyOn(router, 'init')

        const first = handler.handle(new Request('https://app.test/hello/one.rsc'))
        const second = handler.handle(new Request('https://app.test/hello/two.rsc'))
        release()
        const responses = await Promise.all([first, second])

        expect(responses.map((response) => response.status)).toEqual([200, 200])
        expect(loadCalls).toBe(1)
        expect(initSpy).toHaveBeenCalledTimes(1)
    })

    it('turns thrown render errors into HTML error responses with route timing and redacted logs', async () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { handler } = createHarness({
            dev: true,
            renderToReadableStream: () => {
                throw new Error('<render boom>')
            },
        })
        const response = await handler.handle(new Request('https://app.test/?token=secret'))
        const html = await response.text()

        expect(response.status).toBe(500)
        expect(response.headers.get('content-type')).toBe('text/html')
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(html).toContain('&lt;render boom&gt;')
        expect(response.headers.get('server-timing')).toMatch(/route;desc="Route match";dur=/)
        const line = spy.mock.calls[0][0] as string
        expect(line).toContain('[Hedhop] Unhandled server error:')
        expect(line).toContain('"path":"/"')
        expect(line).not.toContain('token=secret')
    })

    it('hides render error details in production', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { handler } = createHarness({
            dev: false,
            renderToReadableStream: () => {
                throw new Error('hidden')
            },
        })
        const response = await handler.handle(new Request('https://app.test/'))
        const html = await response.text()
        expect(response.status).toBe(500)
        expect(html).not.toContain('hidden')
        expect(html).toContain('Internal Server Error')
    })

    it('initializes lazily, resets cached app and router state, and logs startup in dev', async () => {
        const logs: unknown[][] = []
        vi.spyOn(console, 'log').mockImplementation((...args) => {
            logs.push(args)
        })
        const { handler, state } = createHarness({ dev: true })

        await handler.handle(new Request('https://app.test/'))
        await handler.handle(new Request('https://app.test/'))
        expect(state.loadAppCalls).toBe(1)
        expect(logs.some((args) => args[0] === '[Hedhop RSC] Starting initialization...')).toBe(true)
        expect(logs.some((args) => args[0] === '[Hedhop RSC] Initialization complete')).toBe(true)

        handler.reset()
        await handler.handle(new Request('https://app.test/'))
        await handler.handle(new Request('https://app.test/'))
        expect(state.loadAppCalls).toBe(2)
        expect(logs.some((args) => args[0] === '[Hedhop RSC] router:' && args[1] === 'loaded')).toBe(true)
    })

    it('reset during in-flight init discards the old app/router and uses the new generation', async () => {
        let releaseOld = (): void => {}
        const oldGate = new Promise<void>((resolve) => {
            releaseOld = resolve
        })
        const oldRouter = createRouter()
        const newRouter = createRouter()
        const oldInit = vi.spyOn(oldRouter, 'init')
        const newInit = vi.spyOn(newRouter, 'init')
        const oldMatch = vi.spyOn(oldRouter, 'match')
        let loadCalls = 0
        const { handler } = createHarness({
            loadUserApp: async () => {
                loadCalls++
                if (loadCalls === 1) {
                    await oldGate
                    return { default: Skeleton, router: oldRouter }
                }
                return { default: Skeleton, router: newRouter }
            },
        })

        const staleRequest = handler.handle(new Request('https://app.test/hello/old.rsc'))
        await vi.waitFor(() => expect(loadCalls).toBe(1))
        handler.reset()

        const fresh = await handler.handle(new Request('https://app.test/hello/new.rsc'))
        expect(fresh.status).toBe(200)
        expect(newInit).toHaveBeenCalledTimes(1)
        expect(oldInit).not.toHaveBeenCalled()

        releaseOld()
        const stale = await staleRequest
        expect(stale.status).toBe(200)
        expect(oldInit).not.toHaveBeenCalled()
        expect(oldMatch).not.toHaveBeenCalled()
        expect(loadCalls).toBe(2)
    })

    it('does not apply a router initialized by a stale generation', async () => {
        const oldRouter = createRouter()
        const newRouter = createRouter()
        let handler!: ReturnType<typeof createRscHandler>
        let loadCalls = 0
        const oldInit = vi.spyOn(oldRouter, 'init').mockImplementation(() => {
            handler.reset()
        })
        const newInit = vi.spyOn(newRouter, 'init')
        const harness = createHarness({
            loadUserApp: async () => {
                loadCalls++
                return { default: Skeleton, router: loadCalls === 1 ? oldRouter : newRouter }
            },
        })
        handler = harness.handler

        const response = await handler.handle(new Request('https://app.test/hello/abc.rsc'))
        expect(response.status).toBe(200)
        expect(oldInit).toHaveBeenCalledTimes(1)
        expect(newInit).toHaveBeenCalledTimes(1)
        expect(loadCalls).toBe(2)
    })

    it('ignores a stale init rejection after reset without unhandled errors', async () => {
        let rejectOld = (_error: Error): void => {}
        const oldGate = new Promise<never>((_, reject) => {
            rejectOld = reject
        })
        let releaseNew = (): void => {}
        const newGate = new Promise<void>((resolve) => {
            releaseNew = resolve
        })
        const newRouter = createRouter()
        const newInit = vi.spyOn(newRouter, 'init')
        let loadCalls = 0
        const { handler } = createHarness({
            loadUserApp: async () => {
                loadCalls++
                if (loadCalls === 1) return await oldGate
                await newGate
                return { default: Skeleton, router: newRouter }
            },
        })

        const staleRequest = handler.handle(new Request('https://app.test/hello/old.rsc'))
        await vi.waitFor(() => expect(loadCalls).toBe(1))
        handler.reset()
        const freshRequest = handler.handle(new Request('https://app.test/hello/new.rsc'))
        await vi.waitFor(() => expect(loadCalls).toBe(2))

        rejectOld(new Error('stale init failed'))
        await Promise.resolve()
        await Promise.resolve()

        releaseNew()
        const [fresh, stale] = await Promise.all([freshRequest, staleRequest])
        expect(fresh.status).toBe(200)
        expect(stale.status).toBe(200)
        expect(newInit).toHaveBeenCalledTimes(1)
        expect(loadCalls).toBe(2)
    })
})
