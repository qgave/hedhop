import { EventEmitter, once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNodeServer, type NodeAdapterOptions } from '../../../src/integrations/adapters/node'
import { toWebHeaders } from '../../../src/integrations/adapters/http'
import { addServerTiming, writeWebResponse } from '../../../src/integrations/adapters/node-http'

const tempDirs: string[] = []
const openServers: Array<ReturnType<typeof createNodeServer>> = []
const originalOrigin = process.env.HEDHOP_ORIGIN

const createFixture = async (): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'hedhop-node-http-'))
    tempDirs.push(root)
    await mkdir(join(root, 'rsc'), { recursive: true })
    await mkdir(join(root, 'client'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }))
    await writeFile(
        join(root, 'rsc/index.js'),
        `export default async function handler(request) {
    const url = new URL(request.url);
    if (url.pathname === '/url') return new Response(request.url);
    if (url.pathname === '/headers') {
        return new Response(JSON.stringify(Object.fromEntries(request.headers.entries())), {
            headers: { 'content-type': 'application/json' },
        });
    }
    if (url.pathname === '/cookies') {
        const headers = new Headers({ 'content-type': 'text/plain' });
        headers.append('set-cookie', 'a=1; Path=/');
        headers.append('set-cookie', 'b=2; Path=/');
        return new Response('cookies', { status: 201, headers });
    }
    if (url.pathname === '/echo') {
        const body = await request.text();
        return new Response('len:' + body.length);
    }
    if (url.pathname === '/post') {
        return new Response(request.method + ':' + (request.headers.get('origin') || 'none'));
    }
    if (url.pathname === '/abort') {
        globalThis.__hedhopAbortStarted = true;
        globalThis.__hedhopAbortHooks?.started?.();
        const finish = () => {
            globalThis.__hedhopAborted = true;
            globalThis.__hedhopAbortHooks?.aborted?.();
        };
        await new Promise((resolve) => {
            if (request.signal.aborted) {
                finish();
                resolve();
                return;
            }
            request.signal.addEventListener('abort', () => {
                finish();
                resolve();
            }, { once: true });
        });
        return new Response(null, { status: 204 });
    }
    return new Response('ok');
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

interface RawRequestOptions {
    method?: string
    path?: string
    headers?: Record<string, string | string[] | number>
    chunks?: string[]
}

const rawRequest = (baseUrl: string, options: RawRequestOptions = {}): Promise<{
    status: number
    headers: IncomingHttpHeaders
    body: string
}> =>
    new Promise((resolve, reject) => {
        const base = new URL(baseUrl)
        const req = httpRequest(
            {
                hostname: base.hostname,
                port: base.port,
                path: options.path ?? '/',
                method: options.method ?? 'GET',
                headers: options.headers,
            },
            (res) => {
                const chunks: Buffer[] = []
                res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
                res.on('end', () =>
                    resolve({
                        status: res.statusCode ?? 0,
                        headers: res.headers,
                        body: Buffer.concat(chunks).toString(),
                    })
                )
            }
        )
        req.on('error', reject)
        for (const chunk of options.chunks ?? []) req.write(chunk)
        req.end()
    })

interface Deferred<T = void> {
    promise: Promise<T>
    resolve: (value: T | PromiseLike<T>) => void
    reject: (reason?: unknown) => void
}

const deferred = <T = void>(): Deferred<T> => {
    let resolve!: Deferred<T>['resolve']
    let reject!: Deferred<T>['reject']
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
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

class FakeServerResponse extends EventEmitter {
    statusCode = 200
    headersSent = false
    destroyed = false
    writableEnded = false
    headers = new Map<string, string | string[]>()
    chunks: Buffer[] = []
    pauseWrites = 0

    setHeader(name: string, value: string | string[]): this {
        this.headers.set(name.toLowerCase(), value)
        return this
    }

    getHeader(name: string): string | string[] | undefined {
        return this.headers.get(name.toLowerCase())
    }

    hasHeader(name: string): boolean {
        return this.headers.has(name.toLowerCase())
    }

    write(chunk: Uint8Array): boolean {
        this.headersSent = true
        this.chunks.push(Buffer.from(chunk))
        if (this.pauseWrites > 0) {
            this.pauseWrites -= 1
            this.emit('write', chunk)
            return false
        }
        this.emit('write', chunk)
        return true
    }

    end(chunk?: Uint8Array | string): void {
        this.headersSent = true
        this.writableEnded = true
        if (chunk !== undefined) this.chunks.push(Buffer.from(chunk))
        this.emit('finish')
    }

    destroy(): void {
        this.destroyed = true
        this.emit('close')
    }
}

const asRequest = (method: string): IncomingMessage => ({ method }) as unknown as IncomingMessage
const asResponse = (res: FakeServerResponse): ServerResponse => res as unknown as ServerResponse

beforeEach(() => {
    delete process.env.HEDHOP_ORIGIN
    vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
    vi.restoreAllMocks()
    if (originalOrigin === undefined) delete process.env.HEDHOP_ORIGIN
    else process.env.HEDHOP_ORIGIN = originalOrigin
    delete (globalThis as Record<string, unknown>).__hedhopAbortStarted
    delete (globalThis as Record<string, unknown>).__hedhopAborted
    delete (globalThis as Record<string, unknown>).__hedhopAbortHooks
    await Promise.all(
        openServers.splice(0).map(async (instance) => {
            instance.server.closeAllConnections()
            await instance.close()
        })
    )
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('Node HTTP bridge', () => {
    it('enforces declared and streamed body limits and returns 413', async () => {
        const root = await createFixture()
        const { baseUrl } = await startServer(root, { maxBodySize: 16 })

        const atLimit = await fetch(baseUrl + '/echo', { method: 'POST', body: 'x'.repeat(16) })
        expect(atLimit.status).toBe(200)
        expect(await atLimit.text()).toBe('len:16')

        const declared = await fetch(baseUrl + '/echo', { method: 'POST', body: 'x'.repeat(17) })
        expect(declared.status).toBe(413)
        expect(declared.headers.get('cache-control')).toBe('no-store')
        expect(await declared.text()).toBe('Payload Too Large')

        const streamed = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/echo',
            chunks: ['x'.repeat(8), 'y'.repeat(9)],
        })
        expect(streamed.status).toBe(413)
        expect(streamed.headers['cache-control']).toBe('no-store')
        expect(streamed.body).toBe('Payload Too Large')
    })

    it('drops hop-by-hop headers while forwarding end-to-end headers', async () => {
        const root = await createFixture()
        const { baseUrl } = await startServer(root)

        const response = await rawRequest(baseUrl, {
            path: '/headers',
            headers: {
                connection: 'keep-alive',
                'keep-alive': 'timeout=5',
                'proxy-authenticate': 'Basic realm="test"',
                'proxy-authorization': 'Basic secret',
                te: 'trailers',
                'x-test': 'kept',
                'x-forwarded-for': '203.0.113.1',
            },
        })
        expect(response.status).toBe(200)
        const forwarded = JSON.parse(response.body) as Record<string, string>
        for (const header of [
            'connection',
            'keep-alive',
            'proxy-authenticate',
            'proxy-authorization',
            'te',
        ]) {
            expect(forwarded[header], header).toBeUndefined()
        }
        expect(forwarded['x-test']).toBe('kept')
        expect(forwarded['x-forwarded-for']).toBe('203.0.113.1')
    })

    it('filters all hop-by-hop headers and preserves repeated header values', () => {
        const headers = toWebHeaders({
            connection: 'keep-alive',
            'keep-alive': 'timeout=5',
            'proxy-authenticate': 'Basic',
            'proxy-authorization': 'Basic secret',
            te: 'trailers',
            trailer: 'x-trailer',
            'transfer-encoding': 'chunked',
            upgrade: 'websocket',
            'x-test': ['one', 'two'],
        })

        for (const header of [
            'connection',
            'keep-alive',
            'proxy-authenticate',
            'proxy-authorization',
            'te',
            'trailer',
            'transfer-encoding',
            'upgrade',
        ]) {
            expect(headers.get(header), header).toBeNull()
        }
        expect(headers.get('x-test')).toBe('one, two')
    })

    it('derives the request origin from Host and trusted X-Forwarded-Proto', async () => {
        const root = await createFixture()
        const direct = await startServer(root)

        const directUrl = await rawRequest(direct.baseUrl, {
            path: '/url?x=1',
            headers: { host: 'public.example', 'x-forwarded-proto': 'https' },
        })
        expect(directUrl.body).toBe('http://public.example/url?x=1')

        const proxied = await startServer(root, { trustProxy: true })
        const proxiedUrl = await rawRequest(proxied.baseUrl, {
            path: '/url?x=1',
            headers: { host: 'public.example', 'x-forwarded-proto': 'https, http' },
        })
        expect(proxiedUrl.body).toBe('https://public.example/url?x=1')

        const fallbackProto = await rawRequest(proxied.baseUrl, {
            path: '/url',
            headers: { host: 'public.example', 'x-forwarded-proto': 'http' },
        })
        expect(fallbackProto.body).toBe('http://public.example/url')

        process.env.HEDHOP_ORIGIN = 'https://canonical.example'
        const canonicalUrl = await rawRequest(proxied.baseUrl, {
            path: '/url',
            headers: { host: 'public.example', 'x-forwarded-proto': 'https' },
        })
        expect(canonicalUrl.body).toBe('https://canonical.example/url')
    })

    it('rejects cross-site and mismatched-origin unsafe requests', async () => {
        const root = await createFixture()
        const { baseUrl } = await startServer(root)
        process.env.HEDHOP_ORIGIN = 'https://canonical.example'

        const allowed = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/post',
            headers: { origin: 'https://canonical.example' },
        })
        expect(allowed.status).toBe(200)
        expect(allowed.body).toBe('POST:https://canonical.example')

        const forbiddenOrigin = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/post',
            headers: { origin: 'https://evil.example' },
        })
        expect(forbiddenOrigin.status).toBe(403)
        expect(forbiddenOrigin.headers['cache-control']).toBe('no-store')
        expect(forbiddenOrigin.body).toBe('Forbidden')

        const crossSitePost = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/post',
            headers: { 'sec-fetch-site': 'cross-site' },
        })
        expect(crossSitePost.status).toBe(403)
        expect(crossSitePost.body).toBe('Forbidden')

        const crossSiteGet = await rawRequest(baseUrl, {
            path: '/post',
            headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
        })
        expect(crossSiteGet.status).toBe(200)
        expect(crossSiteGet.body).toBe('GET:https://evil.example')

        const crossSiteOptions = await rawRequest(baseUrl, {
            method: 'OPTIONS',
            path: '/post',
            headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
        })
        expect(crossSiteOptions.status).toBe(200)
        expect(crossSiteOptions.body).toBe('OPTIONS:https://evil.example')
    })

    it('preserves multiple Set-Cookie headers', async () => {
        const root = await createFixture()
        const { baseUrl } = await startServer(root)

        const response = await fetch(baseUrl + '/cookies')
        expect(response.status).toBe(201)
        expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/'])
        expect(await response.text()).toBe('cookies')
    })

    it('waits for drain before writing more streaming chunks', async () => {
        const res = new FakeServerResponse()
        res.pauseWrites = 1
        const encoder = new TextEncoder()
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(encoder.encode('one'))
                controller.enqueue(encoder.encode('two'))
                controller.enqueue(encoder.encode('three'))
                controller.close()
            },
        })

        const firstWrite = once(res, 'write')
        const pending = writeWebResponse(asRequest('GET'), asResponse(res), new Response(body), { debug: false })
        await firstWrite
        expect(res.chunks).toHaveLength(1)
        expect(Buffer.concat(res.chunks).toString()).toBe('one')
        expect(res.writableEnded).toBe(false)

        res.emit('drain')
        await pending
        expect(Buffer.concat(res.chunks).toString()).toBe('onetwothree')
        expect(res.writableEnded).toBe(true)
        expect(res.headers.get('cache-control')).toBe('private, no-store')
    })

    it('cancels the response body and destroys the socket when the client closes', async () => {
        const res = new FakeServerResponse()
        res.pauseWrites = 1
        const encoder = new TextEncoder()
        let cancelled = false
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(encoder.encode('first'))
            },
            cancel() {
                cancelled = true
            },
        })

        const firstWrite = once(res, 'write')
        const pending = writeWebResponse(asRequest('GET'), asResponse(res), new Response(body), { debug: false })
        await firstWrite
        expect(res.chunks).toHaveLength(1)

        res.emit('close')
        await pending
        expect(cancelled).toBe(true)
        expect(res.destroyed).toBe(true)
    })

    it('treats allowedOrigins and HEDHOP_ORIGIN as additive allowlists when both are configured', async () => {
        const root = await createFixture()
        const { baseUrl } = await startServer(root, { allowedOrigins: ['https://listed.example'] })
        process.env.HEDHOP_ORIGIN = 'https://canonical.example'

        // either source can authorize Origin: allowedOrigins plus HEDHOP_ORIGIN, combined as the allowlist
        const listed = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/post',
            headers: { origin: 'https://listed.example' },
        })
        expect(listed.status).toBe(200)
        expect(listed.body).toBe('POST:https://listed.example')

        const canonical = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/post',
            headers: { origin: 'https://canonical.example' },
        })
        expect(canonical.status).toBe(200)
        expect(canonical.body).toBe('POST:https://canonical.example')

        const unlisted = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/post',
            headers: { origin: 'https://evil.example' },
        })
        expect(unlisted.status).toBe(403)
        expect(unlisted.body).toBe('Forbidden')
    })

    it('allows bare unsafe requests but rejects cross-site and same-site by default unless trusted', async () => {
        const root = await createFixture()
        const { baseUrl } = await startServer(root)

        // no Origin or Sec-Fetch-Site means same-origin (curl etc. aren't rejected)
        const bare = await rawRequest(baseUrl, { method: 'POST', path: '/post' })
        expect(bare.status).toBe(200)
        expect(bare.body).toBe('POST:none')

        const port = new URL(baseUrl).port
        const sameSite = await rawRequest(baseUrl, {
            method: 'POST',
            path: '/post',
            headers: {
                host: `app.test:${port}`,
                'sec-fetch-site': 'same-site',
                origin: `http://sub.app.test:${port}`,
            },
        })
        expect(sameSite.status).toBe(403)

        const trustedServer = await startServer(root, { trustSameSite: true })
        const trusted = await rawRequest(trustedServer.baseUrl, {
            method: 'POST',
            path: '/post',
            headers: {
                host: `app.test:${port}`,
                'sec-fetch-site': 'same-site',
                origin: `http://sub.app.test:${port}`,
            },
        })
        expect(trusted.status).toBe(200)
        expect(trusted.body).toBe(`POST:http://sub.app.test:${port}`)
    })

    it('aborts the web request signal when the client closes the socket', async () => {
        const root = await createFixture()
        const { baseUrl } = await startServer(root)
        const flags = globalThis as Record<string, unknown>
        flags.__hedhopAbortStarted = false
        flags.__hedhopAborted = false
        const started = deferred()
        const aborted = deferred()
        flags.__hedhopAbortHooks = { started: started.resolve, aborted: aborted.resolve }

        const base = new URL(baseUrl)
        const req = httpRequest({
            hostname: base.hostname,
            port: base.port,
            path: '/abort',
            method: 'GET',
        })
        req.on('error', () => {})
        req.end()

        await withTimeout(started.promise, 'abort handler start')
        req.destroy()
        await withTimeout(aborted.promise, 'request signal abort')
        expect(flags.__hedhopAborted).toBe(true)
    })

    it('resolves and destroys the response when the body stream errors after the first chunk', async () => {
        const res = new FakeServerResponse()
        const encoder = new TextEncoder()
        let pullCount = 0
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (pullCount === 0) {
                    pullCount += 1
                    controller.enqueue(encoder.encode('first'))
                    return
                }
                controller.error(new Error('stream failure'))
            },
        })

        await expect(
            writeWebResponse(asRequest('GET'), asResponse(res), new Response(body), { debug: false })
        ).resolves.toBeUndefined()
        expect(Buffer.concat(res.chunks).toString()).toBe('first')
        expect(res.destroyed).toBe(true)
        expect(res.writableEnded).toBe(false)
    })

    it('ends 204 responses with no body', async () => {
        const res = new FakeServerResponse()
        await writeWebResponse(
            asRequest('GET'),
            asResponse(res),
            new Response(null, { status: 204 }),
            { debug: false }
        )
        expect(res.statusCode).toBe(204)
        expect(res.writableEnded).toBe(true)
        expect(res.chunks).toHaveLength(0)
    })

    it('adds Server-Timing when missing and preserves an existing header', () => {
        const missing = new Response('ok')
        addServerTiming(missing, 12.34)
        expect(missing.headers.get('server-timing')).toBe('rsc;desc="RSC + SSR";dur=12.3')

        const existing = new Response('ok', { headers: { 'Server-Timing': 'app;dur=5' } })
        addServerTiming(existing, 99)
        expect(existing.headers.get('server-timing')).toBe('app;dur=5')
    })

    it('does not write a body for HEAD and cancels it', async () => {
        const res = new FakeServerResponse()
        let cancelled = false
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(new Uint8Array([1, 2, 3]))
            },
            cancel() {
                cancelled = true
            },
        })

        await writeWebResponse(asRequest('HEAD'), asResponse(res), new Response(body), { debug: false })
        expect(cancelled).toBe(true)
        expect(res.writableEnded).toBe(true)
        expect(res.chunks).toHaveLength(0)
    })
})
