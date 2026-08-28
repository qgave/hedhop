import { EventEmitter, once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import vercel from '../../../src/integrations/adapters/vercel'

const tempDirs: string[] = []

const HANDLER_SOURCE = `
const encoder = new TextEncoder();

export default async function handler(request) {
    const url = new URL(request.url);
    if (request.method === 'HEAD') {
        const stream = new ReadableStream({
            start(controller) { controller.enqueue(encoder.encode('ignored')); },
            cancel() { globalThis.__hedhopHeadCancelled = true; },
        });
        return new Response(stream, { headers: { 'content-type': 'text/html' } });
    }
    if (url.pathname === '/cookies') {
        const headers = new Headers({ 'content-type': 'text/html' });
        headers.append('set-cookie', 'a=1; Path=/');
        headers.append('set-cookie', 'b=2; Path=/');
        return new Response('hello', { status: 201, headers });
    }
    if (url.pathname === '/cached') {
        return new Response('cached', { headers: { 'cache-control': 'public, max-age=60' } });
    }
    if (url.pathname === '/headers') {
        return new Response(JSON.stringify(Object.fromEntries(request.headers.entries())), {
            headers: { 'content-type': 'application/json' },
        });
    }
    if (url.pathname === '/url') {
        return new Response(request.url, { headers: { 'content-type': 'text/plain' } });
    }
    if (url.pathname === '/stream-error') {
        let sent = false;
        const stream = new ReadableStream({
            pull(controller) {
                if (!sent) {
                    sent = true;
                    controller.enqueue(encoder.encode('first'));
                    return;
                }
                controller.error(new Error('stream failure'));
            },
        });
        return new Response(stream, { headers: { 'content-type': 'text/plain' } });
    }
    if (url.pathname === '/stream') {
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(encoder.encode('one'));
                controller.enqueue(encoder.encode('two'));
                controller.enqueue(encoder.encode('three'));
                controller.close();
            },
        });
        return new Response(stream);
    }
    if (url.pathname === '/infinite') {
        const stream = new ReadableStream({
            start(controller) { controller.enqueue(encoder.encode('first')); },
            cancel() { globalThis.__hedhopVercelCancelled = true; },
        });
        return new Response(stream);
    }
    if (url.pathname === '/boom') throw new Error('boom');
    return new Response(request.method + ':' + url.pathname, {
        headers: { 'content-type': 'text/html' },
    });
}
`

const createVercelFixture = async (): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'hedhop-vercel-runtime-'))
    tempDirs.push(root)
    await mkdir(join(root, 'dist/rsc'), { recursive: true })
    await mkdir(join(root, 'dist/ssr'), { recursive: true })
    await mkdir(join(root, 'dist/client/assets'), { recursive: true })
    await writeFile(join(root, 'dist/rsc/index.js'), HANDLER_SOURCE)
    await writeFile(join(root, 'dist/ssr/index.js'), 'export default {}\n')
    await writeFile(join(root, 'dist/client/assets/app.js'), 'console.log("app")\n')

    const plugin = vercel({ rootDir: root, outDir: '.vercel/output' })
    const hook = plugin.buildApp as
        | ((builder: unknown) => Promise<void> | void)
        | { handler?: (builder: unknown) => Promise<void> | void }
        | undefined
    const handler = typeof hook === 'function' ? hook : hook?.handler
    if (typeof handler !== 'function') throw new Error('missing buildApp hook')
    await handler.call({}, { config: { root } })
    return root
}

class FakeRequest extends Readable {
    method = 'GET'
    url = '/'
    headers: Record<string, string> = {}

    constructor(method = 'GET', url = '/', headers: Record<string, string> = {}) {
        super()
        this.method = method
        this.url = url
        this.headers = headers
    }

    _read(): void {
        // No request body in these tests.
    }
}

class FakeResponse extends EventEmitter {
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

type VercelHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>

const nativeImport = (specifier: string): Promise<unknown> => import(/* @vite-ignore */ specifier)

const loadGeneratedHandler = async (root: string): Promise<VercelHandler> => {
    const url = pathToFileURL(join(root, '.vercel/output/functions/index.func/index.js')).href
    const module = (await nativeImport(url)) as { default: VercelHandler }
    return module.default
}

afterEach(async () => {
    vi.restoreAllMocks()
    delete (globalThis as Record<string, unknown>).__hedhopHeadCancelled
    delete (globalThis as Record<string, unknown>).__hedhopVercelCancelled
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('Vercel generated function', () => {
    it('streams response bodies and preserves cookies and explicit caching', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)

        const res = new FakeResponse()
        await handler(new FakeRequest('GET', '/cookies'), res)
        expect(res.statusCode).toBe(201)
        expect(res.headers.get('content-type')).toBe('text/html')
        expect(res.headers.get('cache-control')).toBeUndefined()
        expect(res.headers.get('set-cookie')).toEqual(['a=1; Path=/', 'b=2; Path=/'])
        expect(Buffer.concat(res.chunks).toString()).toBe('hello')
        expect(res.writableEnded).toBe(true)

        const cachedRes = new FakeResponse()
        await handler(new FakeRequest('GET', '/cached'), cachedRes)
        expect(cachedRes.headers.get('cache-control')).toBe('public, max-age=60')

        const pageRes = new FakeResponse()
        await handler(new FakeRequest('POST', '/submit'), pageRes)
        expect(pageRes.statusCode).toBe(200)
        expect(Buffer.concat(pageRes.chunks).toString()).toBe('POST:/submit')
        expect(pageRes.headers.get('cache-control')).toBeUndefined()
    })

    it('waits for backpressure before writing more chunks', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)
        const res = new FakeResponse()
        res.pauseWrites = 1

        const firstWrite = once(res, 'write')
        const pending = handler(new FakeRequest('GET', '/stream'), res)
        await firstWrite
        expect(res.chunks).toHaveLength(1)
        expect(Buffer.concat(res.chunks).toString()).toBe('one')
        expect(res.writableEnded).toBe(false)

        res.emit('drain')
        await pending
        expect(Buffer.concat(res.chunks).toString()).toBe('onetwothree')
        expect(res.writableEnded).toBe(true)
    })

    it('cancels the response body on HEAD requests', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)
        const res = new FakeResponse()
        ;(globalThis as Record<string, unknown>).__hedhopHeadCancelled = false

        await handler(new FakeRequest('HEAD', '/page'), res)
        expect(res.statusCode).toBe(200)
        expect(res.headers.get('cache-control')).toBeUndefined()
        expect(res.writableEnded).toBe(true)
        expect(res.chunks).toHaveLength(0)
        expect((globalThis as Record<string, unknown>).__hedhopHeadCancelled).toBe(true)
    })

    it('cancels an in-flight response when the client disconnects', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)
        const res = new FakeResponse()
        res.pauseWrites = 1
        ;(globalThis as Record<string, unknown>).__hedhopVercelCancelled = false

        const firstWrite = once(res, 'write')
        const pending = handler(new FakeRequest('GET', '/infinite'), res)
        await firstWrite
        expect(res.chunks).toHaveLength(1)

        res.destroy()
        await pending
        expect(res.destroyed).toBe(true)
        expect((globalThis as Record<string, unknown>).__hedhopVercelCancelled).toBe(true)
    })

    it('returns a 500 with no-store before headers are sent on handler failure', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const res = new FakeResponse()

        await handler(new FakeRequest('GET', '/boom'), res)
        expect(res.statusCode).toBe(500)
        expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8')
        expect(res.headers.get('cache-control')).toBe('no-store')
        expect(Buffer.concat(res.chunks).toString()).toBe('Internal Server Error')
        expect(errorSpy).toHaveBeenCalled()
    })

    it('forwards x-forwarded-proto and x-forwarded-host, falling back to https for invalid protocols', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)

        const httpRes = new FakeResponse()
        await handler(
            new FakeRequest('GET', '/url?x=1', {
                'x-forwarded-proto': 'http',
                'x-forwarded-host': 'public.example',
            }),
            httpRes
        )
        expect(Buffer.concat(httpRes.chunks).toString()).toBe('http://public.example/url?x=1')

        const httpsRes = new FakeResponse()
        await handler(
            new FakeRequest('GET', '/url', {
                'x-forwarded-proto': 'https, http',
                'x-forwarded-host': 'secure.example',
            }),
            httpsRes
        )
        expect(Buffer.concat(httpsRes.chunks).toString()).toBe('https://secure.example/url')

        const invalidRes = new FakeResponse()
        await handler(
            new FakeRequest('GET', '/url', {
                'x-forwarded-proto': 'ftp',
                host: 'fallback.example',
            }),
            invalidRes
        )
        expect(Buffer.concat(invalidRes.chunks).toString()).toBe('https://fallback.example/url')
    })

    it('drops hop-by-hop headers while forwarding end-to-end headers', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)
        const res = new FakeResponse()

        await handler(
            new FakeRequest('GET', '/headers', {
                connection: 'keep-alive',
                'keep-alive': 'timeout=5',
                'proxy-authenticate': 'Basic realm="test"',
                'proxy-authorization': 'Basic secret',
                te: 'trailers',
                trailer: 'x-trailer',
                'transfer-encoding': 'chunked',
                upgrade: 'websocket',
                'x-test': 'kept',
                host: 'app.example',
            }),
            res
        )
        const forwarded = JSON.parse(Buffer.concat(res.chunks).toString()) as Record<string, string>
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
            expect(forwarded[header], header).toBeUndefined()
        }
        expect(forwarded['x-test']).toBe('kept')
        expect(forwarded.host).toBe('app.example')
    })

    it('destroys the response when the stream errors after headers are sent', async () => {
        const root = await createVercelFixture()
        const handler = await loadGeneratedHandler(root)
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const res = new FakeResponse()

        await handler(new FakeRequest('GET', '/stream-error'), res)
        expect(Buffer.concat(res.chunks).toString()).toBe('first')
        expect(res.headersSent).toBe(true)
        expect(res.destroyed).toBe(true)
        expect(res.writableEnded).toBe(false)
        expect(errorSpy).toHaveBeenCalled()
    })
})
