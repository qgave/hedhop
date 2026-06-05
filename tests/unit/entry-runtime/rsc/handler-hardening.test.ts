import { AsyncLocalStorage } from 'node:async_hooks'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createRscHandler, type RscHandlerOptions } from '../../../../src/entry-runtime/rsc'
import type {
    RscRenderData,
    RscRenderOptions,
    SSREntry,
} from '../../../../src/entry-runtime/rsc/types'
import { setContextStorage } from '../../../../src/request/context'
import { Router, route } from '../../../../src/router/define'
import type { PageModule } from '../../../../src/types'

const Skeleton = () => null

const streamOf = (text: string): ReadableStream<Uint8Array> => new ReadableStream({
    start(controller) {
        controller.enqueue(new TextEncoder().encode(text))
        controller.close()
    },
})

const homePage: PageModule = { default: Skeleton }
const helloPage: PageModule = { default: Skeleton, config: { meta: { title: 'Hello' } } }
const aliasPage: PageModule = { default: Skeleton, config: { metadata: { title: 'Alias meta' } } }
const actionsPage: PageModule = { default: Skeleton }
const apiPage: PageModule = {
    default: Skeleton,
    POST: () => new Response('api-ok', { status: 201, headers: { 'content-type': 'text/plain' } }),
}
const webhookPage: PageModule = {
    default: Skeleton,
    POST: () => new Response('webhook-ok', { status: 202, headers: { 'content-type': 'text/plain' } }),
}
const api405Page: PageModule = {
    default: Skeleton,
    POST: () => new Response('api-405', { status: 405, headers: { 'content-type': 'text/plain' } }),
}

const createHarness = (overrides: Partial<RscHandlerOptions> = {}) => {
    const router = new Router()
    router.map(
        route('/').page('pages/home'),
        route('/hello/:id').page('pages/hello'),
        route('/about').page('pages/about'),
        route('/alias').page('pages/alias'),
        route('/actions/:id').page('pages/actions'),
        route('/api').page('pages/api'),
        route('/api405').page('pages/api405'),
        route('/api/webhook/events').page('pages/webhook'),
    )

    const state: {
        renderCalls: Array<{ data: RscRenderData; options: RscRenderOptions }>
        ssrCalls: Array<{ meta: unknown; opts: Record<string, unknown> | undefined }>
    } = {
        renderCalls: [],
        ssrCalls: [],
    }

    const options: RscHandlerOptions = {
        loadUserApp: async () => ({ default: Skeleton, router }),
        pageModules: {
            '/src/pages/home.tsx': async () => homePage,
            '/src/pages/hello.tsx': async () => helloPage,
            '/src/pages/about.tsx': async () => ({ default: Skeleton }),
            '/src/pages/alias.tsx': async () => aliasPage,
            '/src/pages/actions.tsx': async () => actionsPage,
            '/src/pages/api.ts': async () => apiPage,
            '/src/pages/api405.ts': async () => api405Page,
            '/src/pages/webhook.tsx': async () => webhookPage,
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
            return streamOf('rsc-payload')
        },
        actionRuntime: {
            createTemporaryReferenceSet: () => ({ refs: true }),
            decodeReply: async () => [],
            loadServerAction: async () => async () => 'acted',
            decodeAction: async () => async () => 'ok',
            decodeFormState: async () => undefined,
        },
        security: { hsts: false, cspMode: 'report-only' },
        dev: false,
        prod: false,
        base: '/',
        trailingSlash: false,
        streaming: true,
        ssrTimeout: 15000,
        ...overrides,
    }

    return { handler: createRscHandler(options), state, options }
}

beforeAll(() => {
    setContextStorage(new AsyncLocalStorage())
})

afterAll(() => {
    setContextStorage({ getStore: () => undefined, run: (_, callback) => callback() })
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('RSC handler security and routing hardening', () => {
    it('passes allowedOrigins to production origin validation', async () => {
        const request = (): Request => new Request('https://app.test/api', {
            method: 'POST',
            headers: {
                host: 'app.test',
                origin: 'https://trusted.test',
                'sec-fetch-site': 'cross-site',
            },
        })

        const blocked = await createHarness({ prod: true }).handler.handle(request())
        expect(blocked.status).toBe(403)

        const allowed = await createHarness({
            prod: true,
            allowedOrigins: ['https://trusted.test'],
        }).handler.handle(request())
        expect(allowed.status).toBe(201)
        expect(await allowed.text()).toBe('api-ok')
    })

    it('exempts explicit API/webhook path patterns from production origin checks', async () => {
        const webhookRequest = new Request('https://app.test/api/webhook/events', {
            method: 'POST',
            headers: { host: 'app.test' },
        })
        const plainApiRequest = new Request('https://app.test/api', {
            method: 'POST',
            headers: { host: 'app.test' },
        })

        const withoutExemption = await createHarness({ prod: true }).handler.handle(webhookRequest)
        expect(withoutExemption.status).toBe(403)

        const harness = createHarness({ prod: true, exemptPaths: ['/api/webhook/*'] })
        const webhook = await harness.handler.handle(webhookRequest)
        expect(webhook.status).toBe(202)
        expect(await webhook.text()).toBe('webhook-ok')

        const api = await harness.handler.handle(plainApiRequest)
        expect(api.status).toBe(403)
    })

    it('canonicalizes trailing slashes for documents without redirecting RSC or static paths', async () => {
        const added = createHarness({ trailingSlash: true }).handler
        const redirect = await added.handle(new Request('https://app.test/hello/abc?tab=1'))
        expect(redirect.status).toBe(308)
        expect(redirect.headers.get('location')).toBe('/hello/abc/?tab=1')
        expect(redirect.headers.get('cache-control')).toBe('no-store')

        const canonical = await added.handle(new Request('https://app.test/hello/abc/'))
        expect(canonical.status).toBe(200)

        const rsc = await added.handle(new Request('https://app.test/hello/abc.rsc'))
        expect(rsc.status).toBe(200)
        expect(rsc.headers.get('location')).toBeNull()

        const staticPath = await added.handle(new Request('https://app.test/assets/app.js'))
        expect(staticPath.status).not.toBe(308)
        expect(staticPath.headers.get('location')).toBeNull()

        const wellKnown = await added.handle(new Request('https://app.test/.well-known/openid-configuration'))
        expect(wellKnown.status).not.toBe(308)
        expect(wellKnown.headers.get('location')).toBeNull()

        const removed = createHarness({ trailingSlash: false }).handler
        const stripped = await removed.handle(new Request('https://app.test/about/'))
        expect(stripped.status).toBe(308)
        expect(stripped.headers.get('location')).toBe('/about')

        const root = await removed.handle(new Request('https://app.test/'))
        expect(root.status).toBe(200)
    })

    it('does not parse or reject action-shaped bodies on API routes', async () => {
        const harness = createHarness()
        const response = await harness.handler.handle(new Request('https://app.test/api', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: `$ACTION_ID_test=&payload=${'a'.repeat(1024 * 1024 + 32)}`,
        }))
        expect(response.status).toBe(201)
        expect(await response.text()).toBe('api-ok')
    })

    it('preserves API 405 responses even when the body looks like a progressive action form', async () => {
        const harness = createHarness()
        const response = await harness.handler.handle(new Request('https://app.test/api405', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: `$ACTION_ID_test=&payload=${'a'.repeat(1024 * 1024 + 32)}`,
        }))
        expect(response.status).toBe(405)
        expect(await response.text()).toBe('api-405')
    })

    it('returns 413 for oversized progressive form bodies consistently', async () => {
        const harness = createHarness()
        const response = await harness.handler.handle(new Request('https://app.test/hello/abc', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: `$ACTION_ID_test=&field=${'a'.repeat(1024 * 1024 + 32)}`,
        }))
        expect(response.status).toBe(413)
        expect(await response.text()).toBe('Payload Too Large')
        expect(response.headers.get('cache-control')).toBe('no-store')
    })

    it('redacts unexpected Server Action errors in production through the full handler path', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const harness = createHarness({
            prod: true,
            actionRuntime: {
                createTemporaryReferenceSet: () => ({ refs: true }),
                decodeReply: async () => [],
                loadServerAction: async () => async () => {
                    const error = new Error('database-password-is-secret')
                    error.name = 'InternalDatabaseError'
                    throw error
                },
                decodeAction: async () => async () => 'ok',
                decodeFormState: async () => undefined,
            },
        })
        const response = await harness.handler.handle(new Request('https://app.test/actions/abc.rsc', {
            method: 'POST',
            headers: {
                host: 'app.test',
                origin: 'https://app.test',
                'x-rsc-action': 'page-action#run',
                'content-type': 'text/plain',
            },
            body: '[]',
        }))
        expect(response.status).toBe(200)
        const returnValue = harness.state.renderCalls[0].data.returnValue
        expect(returnValue).toMatchObject({ ok: false })
        const data = returnValue?.data as Error
        expect(data).toBeInstanceOf(Error)
        expect(data.message).toBe('Server Action failed')
        expect(data.name).toBe('Error')
        expect(await response.text()).toBe('rsc-payload')
        expect(JSON.stringify(returnValue)).not.toContain('database-password-is-secret')
        expect(errorSpy).toHaveBeenCalled()
    })

    it('uses metadata alias for the SSR fallback metadata', async () => {
        const harness = createHarness()
        const response = await harness.handler.handle(new Request('https://app.test/alias'))
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('<html>ssr</html>')
        expect(harness.state.ssrCalls[0]?.meta).toEqual({ title: 'Alias meta' })
    })
})
