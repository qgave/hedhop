import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNodeServer, type NodeAdapterOptions } from '../../../src/integrations/adapters/node'

const tempDirs: string[] = []
const openServers: Array<ReturnType<typeof createNodeServer>> = []
const originalOrigin = process.env.HEDHOP_ORIGIN

const createServerFixture = async (): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'hedhop-node-server-'))
    tempDirs.push(root)
    await mkdir(join(root, 'rsc'), { recursive: true })
    await mkdir(join(root, 'client/assets'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }))
    await writeFile(join(root, 'client/assets/app.js'), 'console.log("app")')
    await writeFile(
        join(root, 'rsc/index.js'),
        `const encoder = new TextEncoder();

export default async function handler(request) {
    globalThis.__hedhopNodeHandlerCalls = (globalThis.__hedhopNodeHandlerCalls || 0) + 1;
    const url = new URL(request.url);
    if (url.pathname === '/document') {
        return new Response('<h1>ok</h1>', { headers: { 'content-type': 'text/html' } });
    }
    if (url.pathname === '/api') {
        return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname === '/cached') {
        return new Response('cached', {
            headers: { 'content-type': 'text/html', 'cache-control': 'public, max-age=60' },
        });
    }
    if (url.pathname === '/enforce') {
        return new Response('enforced', {
            headers: { 'content-type': 'text/html', 'content-security-policy': "default-src 'self'" },
        });
    }
    if (url.pathname === '/boom') throw new Error('boom');
    if (url.pathname === '/undefined') return undefined;
    if (url.pathname === '/head') {
        const stream = new ReadableStream({
            start(controller) { controller.enqueue(encoder.encode('ignored')); },
            cancel() { globalThis.__hedhopNodeHeadCancelled = true; },
        });
        return new Response(stream, { headers: { 'content-type': 'text/html' } });
    }
    if (url.pathname === '/stream') {
        const chunks = Array.from({ length: 64 }, () => encoder.encode('x'.repeat(16384)));
        const stream = new ReadableStream({
            start(controller) {
                chunks.forEach((chunk) => controller.enqueue(chunk));
                controller.close();
            },
        });
        return new Response(stream, { headers: { 'content-type': 'text/plain' } });
    }
    if (url.pathname === '/infinite') {
        const stream = new ReadableStream({
            start(controller) { controller.enqueue(encoder.encode('first-chunk')); },
            cancel() {
                globalThis.__hedhopNodeCancelled = true;
                globalThis.__hedhopNodeCancelHooks?.cancelled?.();
            },
        });
        return new Response(stream, { headers: { 'content-type': 'text/plain' } });
    }
    if (url.pathname === '/post') {
        await request.text();
        return new Response(request.method + ':' + (request.headers.get('origin') || 'none'));
    }
    return new Response('ok', { headers: { 'content-type': 'text/plain' } });
}
`
    )
    return root
}

const startServer = async (root: string, options: Partial<NodeAdapterOptions> = {}) => {
    const instance = createNodeServer({
        port: 0,
        hostname: '127.0.0.1',
        serverDir: join(root, 'rsc'),
        staticDir: join(root, 'client'),
        ...options,
    })
    openServers.push(instance)
    const address = await instance.listen()
    return { instance, baseUrl: `http://127.0.0.1:${address.port}` }
}

interface Deferred<T = void> {
    promise: Promise<T>
    resolve: (value: T | PromiseLike<T>) => void
}

const deferred = <T = void>(): Deferred<T> => {
    let resolve!: Deferred<T>['resolve']
    const promise = new Promise<T>((res) => {
        resolve = res
    })
    return { promise, resolve }
}

const withTimeout = async <T>(promise: Promise<T>, label: string, timeoutMs = 5000): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`)),
                    timeoutMs
                )
            }),
        ])
    } finally {
        if (timer) clearTimeout(timer)
    }
}

beforeEach(() => {
    delete process.env.HEDHOP_ORIGIN
    vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
    vi.restoreAllMocks()
    if (originalOrigin === undefined) delete process.env.HEDHOP_ORIGIN
    else process.env.HEDHOP_ORIGIN = originalOrigin
    delete (globalThis as Record<string, unknown>).__hedhopNodeHeadCancelled
    delete (globalThis as Record<string, unknown>).__hedhopNodeCancelled
    delete (globalThis as Record<string, unknown>).__hedhopNodeHandlerCalls
    delete (globalThis as Record<string, unknown>).__hedhopNodeCancelHooks
    await Promise.all(
        openServers.splice(0).map(async (instance) => {
            instance.server.closeAllConnections()
            await instance.close()
        })
    )
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('Node adapter server', () => {
    it('defaults dynamic and document responses to private, no-store', async () => {
        const root = await createServerFixture()
        const { baseUrl } = await startServer(root)

        const document = await fetch(baseUrl + '/document')
        expect(document.status).toBe(200)
        expect(document.headers.get('cache-control')).toBe('private, no-store')
        expect(document.headers.get('content-security-policy-report-only')).toBeTruthy()

        const api = await fetch(baseUrl + '/api')
        expect(api.status).toBe(200)
        expect(api.headers.get('cache-control')).toBe('private, no-store')

        const cached = await fetch(baseUrl + '/cached')
        expect(cached.headers.get('cache-control')).toBe('public, max-age=60')
    })

    it('honors cspMode and does not duplicate CSP headers from the handler', async () => {
        const root = await createServerFixture()
        const offServer = await startServer(root, { cspMode: 'off' })
        const offDocument = await fetch(offServer.baseUrl + '/document')
        expect(offDocument.headers.get('content-security-policy')).toBeNull()
        expect(offDocument.headers.get('content-security-policy-report-only')).toBeNull()
        expect(offDocument.headers.get('x-frame-options')).toBe('DENY')

        const enforceServer = await startServer(root, { cspMode: 'enforce' })
        const enforced = await fetch(enforceServer.baseUrl + '/document')
        expect(enforced.headers.get('content-security-policy')).toContain("default-src 'self'")
        expect(enforced.headers.get('content-security-policy-report-only')).toBeNull()

        const handlerCsp = await fetch(enforceServer.baseUrl + '/enforce')
        expect(handlerCsp.headers.get('content-security-policy')).toBe("default-src 'self'")
        expect(handlerCsp.headers.get('content-security-policy-report-only')).toBeNull()
    })

    it('accepts configured allowedOrigins for unsafe methods', async () => {
        const root = await createServerFixture()
        const { baseUrl } = await startServer(root, { allowedOrigins: ['https://allowed.example'] })

        const allowed = await fetch(baseUrl + '/post', {
            method: 'POST',
            headers: { origin: 'https://allowed.example' },
            body: 'payload',
        })
        expect(allowed.status).toBe(200)
        expect(await allowed.text()).toBe('POST:https://allowed.example')

        const forbidden = await fetch(baseUrl + '/post', {
            method: 'POST',
            headers: { origin: 'https://evil.example' },
            body: 'payload',
        })
        expect(forbidden.status).toBe(403)
        expect(forbidden.headers.get('cache-control')).toBe('no-store')
    })

    it('cancels response bodies on HEAD and streams with backpressure', async () => {
        const root = await createServerFixture()
        const { baseUrl } = await startServer(root)

        ;(globalThis as Record<string, unknown>).__hedhopNodeHeadCancelled = false
        const head = await fetch(baseUrl + '/head', { method: 'HEAD' })
        expect(head.status).toBe(200)
        expect(head.headers.get('cache-control')).toBe('private, no-store')
        expect(await head.text()).toBe('')
        expect((globalThis as Record<string, unknown>).__hedhopNodeHeadCancelled).toBe(true)

        const stream = await fetch(baseUrl + '/stream')
        expect(stream.status).toBe(200)
        const body = await stream.text()
        expect(body.length).toBe(64 * 16384)
    })

    it('cancels the response stream when the client disconnects', async () => {
        const root = await createServerFixture()
        const { baseUrl } = await startServer(root)
        const flags = globalThis as Record<string, unknown>
        flags.__hedhopNodeCancelled = false
        const cancelled = deferred()
        flags.__hedhopNodeCancelHooks = { cancelled: () => cancelled.resolve() }

        const controller = new AbortController()
        try {
            const response = await fetch(baseUrl + '/infinite', { signal: controller.signal })
            const reader = response.body?.getReader()
            expect(reader).toBeTruthy()
            try {
                const first = await reader?.read()
                expect(first?.done).toBe(false)
            } finally {
                controller.abort()
                await reader?.cancel().catch(() => {})
            }

            await withTimeout(cancelled.promise, 'response stream cancellation')
            expect(flags.__hedhopNodeCancelled).toBe(true)
        } finally {
            controller.abort()
        }
    })

    it('returns controlled 500s for handler failures and 404s for missing known-extension assets', async () => {
        const root = await createServerFixture()
        const { baseUrl } = await startServer(root)
        const flags = globalThis as Record<string, unknown>
        flags.__hedhopNodeHandlerCalls = 0

        const boom = await fetch(baseUrl + '/boom')
        expect(boom.status).toBe(500)
        expect(boom.headers.get('content-type')).toBe('text/plain; charset=utf-8')
        expect(boom.headers.get('cache-control')).toBe('no-store')
        expect(boom.headers.get('content-security-policy-report-only')).toBeTruthy()
        expect(await boom.text()).toBe('Internal Server Error')

        const undefinedResponse = await fetch(baseUrl + '/undefined')
        expect(undefinedResponse.status).toBe(500)
        expect(undefinedResponse.headers.get('content-type')).toBe('text/plain; charset=utf-8')
        expect(undefinedResponse.headers.get('cache-control')).toBe('no-store')
        expect(undefinedResponse.headers.get('content-security-policy-report-only')).toBeTruthy()
        expect(await undefinedResponse.text()).toBe('Internal Server Error')

        const missing = await fetch(baseUrl + '/missing.js')
        expect(missing.status).toBe(404)
        expect(missing.headers.get('content-type')).toBe('text/plain; charset=utf-8')
        expect(missing.headers.get('cache-control')).toBe('no-store')
        expect(missing.headers.get('content-security-policy-report-only')).toBeTruthy()
        expect(await missing.text()).toBe('Not Found')
        expect(flags.__hedhopNodeHandlerCalls).toBe(2)

        const route = await fetch(baseUrl + '/page')
        expect(route.status).toBe(200)
        expect(await route.text()).toBe('ok')
        expect(flags.__hedhopNodeHandlerCalls).toBe(3)
    })

    it('returns a controlled 500 when the server handler module is missing', async () => {
        const root = await createServerFixture()
        const missing = await startServer(root, { serverDir: join(root, 'missing-server') })
        const missingResponse = await fetch(missing.baseUrl + '/page')
        expect(missingResponse.status).toBe(500)
        expect(missingResponse.headers.get('content-type')).toBe('text/plain; charset=utf-8')
        expect(missingResponse.headers.get('cache-control')).toBe('no-store')
        expect(missingResponse.headers.get('content-security-policy-report-only')).toBeTruthy()
        expect(await missingResponse.text()).toBe('Internal Server Error')
    })

    it('lets onRequest short-circuit before static and SSR, otherwise continues', async () => {
        const root = await createServerFixture()
        const seen: string[] = []
        const { baseUrl } = await startServer(root, {
            onRequest: async (req, res) => {
                seen.push(req.url || '')
                if (req.url === '/cut' || req.url === '/assets/app.js') {
                    res.statusCode = 204
                    res.end()
                    return true
                }
                return false
            },
        })

        const cutSsr = await fetch(baseUrl + '/cut')
        expect(cutSsr.status).toBe(204)
        expect(await cutSsr.text()).toBe('')

        const cutStatic = await fetch(baseUrl + '/assets/app.js')
        expect(cutStatic.status).toBe(204)
        expect(await cutStatic.text()).toBe('')

        const document = await fetch(baseUrl + '/document')
        expect(document.status).toBe(200)
        expect(await document.text()).toBe('<h1>ok</h1>')

        const staticContinued = await fetch(baseUrl + '/assets/app.js?pass')
        expect(staticContinued.status).toBe(200)
        expect(await staticContinued.text()).toBe('console.log("app")')

        expect(seen).toEqual(['/cut', '/assets/app.js', '/document', '/assets/app.js?pass'])
    })

    it('rejects listening with EADDRINUSE when the port is already in use', async () => {
        const root = await createServerFixture()
        const blocker = createServer()
        await new Promise<void>((resolvePromise, reject) => {
            blocker.once('error', reject)
            blocker.listen(0, '127.0.0.1', () => resolvePromise())
        })
        try {
            const address = blocker.address()
            const port = typeof address === 'object' && address ? address.port : 0
            const instance = createNodeServer({
                port,
                hostname: '127.0.0.1',
                serverDir: join(root, 'rsc'),
                staticDir: join(root, 'client'),
            })

            await expect(instance.listen()).rejects.toMatchObject({ code: 'EADDRINUSE' })
            expect(instance.server.listening).toBe(false)
        } finally {
            await new Promise<void>((resolvePromise) => blocker.close(() => resolvePromise()))
        }
    })
})
