import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import cloudflare from '../../../src/integrations/adapters/cloudflare'

const tempDirs: string[] = []

const runBuildApp = async (plugin: ReturnType<typeof cloudflare>, root: string): Promise<void> => {
    const hook = plugin.buildApp as
        | ((builder: unknown) => Promise<void> | void)
        | { handler?: (builder: unknown) => Promise<void> | void }
        | undefined
    const handler = typeof hook === 'function' ? hook : hook?.handler
    if (typeof handler !== 'function') throw new Error('missing buildApp hook')
    await handler.call({}, { config: { root } })
}

const createWorkerFixture = async (): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'hedhop-cf-worker-'))
    tempDirs.push(root)
    await mkdir(join(root, 'dist/rsc'), { recursive: true })
    await mkdir(join(root, 'dist/ssr'), { recursive: true })
    await mkdir(join(root, 'dist/client/assets'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }))
    await writeFile(
        join(root, 'dist/rsc/index.js'),
        `export default async function handler(request) {
    if (new URL(request.url).pathname === '/boom') throw new Error('boom');
    const cache = request.headers.get('x-test-cache');
    if (cache) {
        return new Response('cached', { headers: { 'cache-control': cache } });
    }
    return new Response(request.method + ':' + new URL(request.url).pathname);
}
`
    )
    await writeFile(join(root, 'dist/ssr/index.js'), 'export default {}\n')
    await writeFile(join(root, 'dist/client/assets/app.js'), 'console.log("app")\n')

    const plugin = cloudflare({ rootDir: root, outDir: 'dist/cloudflare' })
    await runBuildApp(plugin, root)
    return root
}

interface WorkerModule {
    default: {
        fetch: (request: Request, env: { ASSETS: { fetch: (request: Request) => Promise<Response> } }) => Promise<Response>
    }
}

const nativeImport = (specifier: string): Promise<unknown> => import(/* @vite-ignore */ specifier)

const loadWorker = async (root: string): Promise<WorkerModule['default']> => {
    const url = pathToFileURL(join(root, 'dist/cloudflare/worker.js')).href
    const module = (await nativeImport(url)) as WorkerModule
    return module.default
}

const createEnv = (assetCalls: string[] = []) => ({
    ASSETS: {
        fetch: async (request: Request) => {
            const pathname = new URL(request.url).pathname
            assetCalls.push(request.method + ' ' + pathname)
            if (pathname === '/assets/app.js') {
                return new Response('asset-body', {
                    status: 200,
                    headers: { 'cache-control': 'public, max-age=31536000, immutable' },
                })
            }
            return new Response('Not Found', { status: 404 })
        },
    },
})

afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('Cloudflare worker output', () => {
    it('serves static assets for GET/HEAD via the binding and falls through to the handler', async () => {
        const root = await createWorkerFixture()
        const worker = await loadWorker(root)
        const assetCalls: string[] = []
        const env = createEnv(assetCalls)

        const servedAsset = await worker.fetch(new Request('https://example.com/assets/app.js'), env)
        expect(servedAsset.status).toBe(200)
        expect(await servedAsset.text()).toBe('asset-body')
        expect(servedAsset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
        expect(assetCalls).toEqual(['GET /assets/app.js'])

        const headAsset = await worker.fetch(
            new Request('https://example.com/assets/app.js', { method: 'HEAD' }),
            env
        )
        expect(headAsset.status).toBe(200)
        expect(assetCalls).toEqual(['GET /assets/app.js', 'HEAD /assets/app.js'])

        const page = await worker.fetch(new Request('https://example.com/app'), env)
        expect(await page.text()).toBe('GET:/app')
        expect(page.headers.get('cache-control')).toBe('private, no-store')
        expect(assetCalls).toEqual(['GET /assets/app.js', 'HEAD /assets/app.js', 'GET /app'])

        const post = await worker.fetch(
            new Request('https://example.com/action', { method: 'POST', body: 'payload' }),
            env
        )
        expect(await post.text()).toBe('POST:/action')
        expect(post.headers.get('cache-control')).toBe('private, no-store')
        expect(assetCalls).toEqual(['GET /assets/app.js', 'HEAD /assets/app.js', 'GET /app'])
    })

    it('preserves explicit cache-control from the handler', async () => {
        const root = await createWorkerFixture()
        const worker = await loadWorker(root)
        const response = await worker.fetch(
            new Request('https://example.com/app', { headers: { 'x-test-cache': 'public, max-age=60' } }),
            createEnv()
        )
        expect(await response.text()).toBe('cached')
        expect(response.headers.get('cache-control')).toBe('public, max-age=60')
    })

    it('falls through to the handler when ASSETS rejects a method with 405', async () => {
        const root = await createWorkerFixture()
        const worker = await loadWorker(root)
        const env = {
            ASSETS: {
                fetch: async () => new Response('Method Not Allowed', { status: 405 }),
            },
        }
        const response = await worker.fetch(new Request('https://example.com/head', { method: 'HEAD' }), env)
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('HEAD:/head')
        expect(response.headers.get('cache-control')).toBe('private, no-store')
    })

    it('does not block user routes such as /rsc and /ssr', async () => {
        const root = await createWorkerFixture()
        const worker = await loadWorker(root)
        for (const pathname of ['/rsc', '/ssr', '/rsc/index.js']) {
            const response = await worker.fetch(new Request('https://example.com' + pathname), createEnv())
            expect(response.status, pathname).toBe(200)
            expect(await response.text(), pathname).toBe('GET:' + pathname)
        }
    })

    it('returns a safe 500 when the handler throws', async () => {
        const root = await createWorkerFixture()
        const worker = await loadWorker(root)
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

        const response = await worker.fetch(new Request('https://example.com/boom'), createEnv())
        expect(response.status).toBe(500)
        expect(await response.text()).toBe('Internal Server Error')
        expect(response.headers.get('cache-control')).toBe('private, no-store')
        expect(errorSpy).toHaveBeenCalled()
    })
})
