import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import queuePlugin from '../../../src/integrations/adapters/cloudflare'
import vercelPlugin from '../../../src/integrations/adapters/vercel'

const tempDirs: string[] = []

const createDistFixture = async (): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'hedhop-adapter-'))
    tempDirs.push(root)
    await mkdir(join(root, 'dist/rsc'), { recursive: true })
    await mkdir(join(root, 'dist/ssr'), { recursive: true })
    await mkdir(join(root, 'dist/client/assets'), { recursive: true })
    await mkdir(join(root, 'node_modules/fake-server-dep'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }))
    await writeFile(
        join(root, 'node_modules/fake-server-dep/package.json'),
        JSON.stringify({ name: 'fake-server-dep', version: '1.0.0', type: 'module', main: 'index.js' })
    )
    await writeFile(join(root, 'node_modules/fake-server-dep/index.js'), 'export const dep = "dep-ok"\n')
    await writeFile(
        join(root, 'dist/rsc/index.js'),
        'import { dep } from "fake-server-dep"\nexport default async () => new Response(dep)\n'
    )
    await writeFile(join(root, 'dist/ssr/index.js'), 'export default {}\n')
    await writeFile(join(root, 'dist/client/assets/app.js'), 'console.log("app")\n')
    return root
}

const runBuildApp = async (
    plugin: ReturnType<typeof queuePlugin> | ReturnType<typeof vercelPlugin>,
    root: string
): Promise<void> => {
    const hook = plugin.buildApp as
        | ((builder: unknown) => Promise<void> | void)
        | { handler?: (builder: unknown) => Promise<void> | void }
        | undefined
    const handler = typeof hook === 'function' ? hook : hook?.handler
    if (typeof handler !== 'function') throw new Error('missing buildApp hook')
    await handler.call({}, { config: { root } })
}

afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('build adapters', () => {
    it('cloudflare generates a Workers Static Assets project with bundled server entry', async () => {
        const root = await createDistFixture()
        const plugin = queuePlugin({
            rootDir: root,
            outDir: 'dist/cloudflare',
            name: 'my-app',
            vars: { APP_ENV: 'test', QUOTED: 'a"b\nc\\d' },
            kvNamespaces: [{ binding: 'KV', id: 'kv-1' }],
        })

        expect(plugin.name).toBe('hedhop-cloudflare-adapter')
        expect(plugin.apply).toBe('build')
        await runBuildApp(plugin, root)

        const toml = await readFile(join(root, 'wrangler.toml'), 'utf8')
        expect(toml).toContain('name = "my-app"')
        expect(toml).toContain('main = "./dist/cloudflare/worker.js"')
        expect(toml).toContain('compatibility_date = "2026-08-04"')
        expect(toml).toContain('[assets]')
        expect(toml).toContain('directory = "./dist/cloudflare/client"')
        expect(toml).toContain('binding = "ASSETS"')
        expect(toml).not.toContain('pages_build_output_dir')
        expect(toml).toContain('APP_ENV = "test"')
        expect(toml).toContain('QUOTED = "a\\"b\\nc\\\\d"')
        expect(toml).toContain('binding = "KV"')

        await access(join(root, 'dist/cloudflare/worker.js'))
        await access(join(root, 'dist/cloudflare/_hedhop/rsc/index.js'))
        await access(join(root, 'dist/cloudflare/_hedhop/ssr/index.js'))
        await access(join(root, 'dist/cloudflare/client/assets/app.js'))
        await expect(readFile(join(root, 'dist/cloudflare/client/_hedhop/rsc/index.js'), 'utf8')).rejects.toThrow()
        await expect(readFile(join(root, 'dist/cloudflare/client/rsc/index.js'), 'utf8')).rejects.toThrow()
    })

    it('cloudflare defaults name and escapes toml keys', async () => {
        const root = await createDistFixture()
        const plugin = queuePlugin({
            rootDir: root,
            outDir: 'dist/cloudflare',
            vars: { 'bad key': 'value', 'quote"key': 'x\ty' },
        })
        await runBuildApp(plugin, root)

        const toml = await readFile(join(root, 'wrangler.toml'), 'utf8')
        expect(toml).toContain('name = "hedhop-app"')
        expect(toml).toContain('"bad key" = "value"')
        expect(toml).toContain('"quote\\"key" = "x\\ty"')
    })

    it('cloudflare rebuild removes stale assets and preserves existing wrangler.toml unless overwrite is requested', async () => {
        const root = await createDistFixture()
        const plugin = queuePlugin({
            rootDir: root,
            outDir: 'dist/cloudflare',
        })
        await runBuildApp(plugin, root)

        const workerPath = join(root, 'dist/cloudflare/worker.js')
        const firstWorker = await readFile(workerPath, 'utf8')

        await writeFile(join(root, 'dist/cloudflare/client/assets/stale.js'), 'stale')
        const customToml = 'name = "custom"\n'
        await writeFile(join(root, 'wrangler.toml'), customToml)
        await rm(join(root, 'dist/client/assets/app.js'))
        await writeFile(join(root, 'dist/client/assets/fresh.js'), 'fresh')

        await runBuildApp(plugin, root)

        await expect(readFile(join(root, 'dist/cloudflare/client/assets/stale.js'), 'utf8')).rejects.toThrow()
        expect(await readFile(join(root, 'dist/cloudflare/client/assets/fresh.js'), 'utf8')).toBe('fresh')
        expect(await readFile(join(root, 'wrangler.toml'), 'utf8')).toBe(customToml)
        expect(await readFile(workerPath, 'utf8')).toBe(firstWorker)

        const overwritePlugin = queuePlugin({
            rootDir: root,
            outDir: 'dist/cloudflare',
            overwriteWranglerToml: true,
            name: 'overwritten',
        })
        await runBuildApp(overwritePlugin, root)
        expect(await readFile(join(root, 'wrangler.toml'), 'utf8')).toContain('name = "overwritten"')
    })

    it('cloudflare refuses an outDir outside the root or containing/colliding with dist sources', async () => {
        const root = await createDistFixture()
        const rootOutDir = queuePlugin({ rootDir: root, outDir: '.' })
        await expect(runBuildApp(rootOutDir, root)).rejects.toThrow(/outDir/)

        const distOutDir = queuePlugin({ rootDir: root, outDir: 'dist' })
        await expect(runBuildApp(distOutDir, root)).rejects.toThrow(/outDir/)

        const siblingOutDir = queuePlugin({ rootDir: root, outDir: '../outside' })
        await expect(runBuildApp(siblingOutDir, root)).rejects.toThrow(/outDir/)

        const nestedSourceOutDir = queuePlugin({ rootDir: root, outDir: 'dist/client/cloudflare' })
        await expect(runBuildApp(nestedSourceOutDir, root)).rejects.toThrow(/outDir/)
    })

    it('vercel refuses an outDir outside the root or containing/colliding with dist sources', async () => {
        const root = await createDistFixture()
        const rootOutDir = vercelPlugin({ rootDir: root, outDir: '.' })
        await expect(runBuildApp(rootOutDir, root)).rejects.toThrow(/outDir/)

        const distOutDir = vercelPlugin({ rootDir: root, outDir: 'dist' })
        await expect(runBuildApp(distOutDir, root)).rejects.toThrow(/outDir/)

        const siblingOutDir = vercelPlugin({ rootDir: root, outDir: '../outside' })
        await expect(runBuildApp(siblingOutDir, root)).rejects.toThrow(/outDir/)

        const nestedSourceOutDir = vercelPlugin({ rootDir: root, outDir: 'dist/client/vercel' })
        await expect(runBuildApp(nestedSourceOutDir, root)).rejects.toThrow(/outDir/)
    })

    it('vercel generates config, self-contained function with traced dependencies and static assets', async () => {
        const root = await createDistFixture()
        const plugin = vercelPlugin({
            rootDir: root,
            outDir: '.vercel/output',
            runtime: 'nodejs24.x',
            regions: ['sfo1'],
            isr: { expiration: 60 },
        })

        expect(plugin.name).toBe('hedhop-vercel-adapter')
        expect(plugin.apply).toBe('build')
        await runBuildApp(plugin, root)

        const config = JSON.parse(await readFile(join(root, '.vercel/output/config.json'), 'utf8')) as {
            version: number
            routes: {
                src?: string
                dest?: string
                headers?: Record<string, string>
                methods?: string[]
                continue?: boolean
                handle?: string
            }[]
        }
        expect(config.version).toBe(3)

        const isrIndex = config.routes.findIndex((route) => route.headers?.['Cache-Control']?.includes('s-maxage=60') === true)
        expect(isrIndex).toBe(0)
        expect(config.routes[isrIndex].headers?.['Cache-Control']).toBe(
            's-maxage=60, stale-while-revalidate=60'
        )
        expect(config.routes[isrIndex].methods).toEqual(['GET', 'HEAD'])
        const isrSrc = config.routes[isrIndex].src ?? ''
        const isrPattern = new RegExp(isrSrc)
        expect(isrPattern.test('/about')).toBe(true)
        expect(isrPattern.test('/api/login')).toBe(false)
        expect(isrPattern.test('/_hedhop/rsc/index.js')).toBe(false)
        expect(isrPattern.test('/about.rsc')).toBe(false)
        expect(isrPattern.test('/assets/app-DHIG1VkW.js')).toBe(false)
        expect(isrPattern.test('/assets/a1b2c3d4e5f6.js')).toBe(false)

        const immutableRoute = config.routes.find(
            (route) => route.headers?.['Cache-Control'] === 'public, max-age=31536000, immutable'
        )
        expect(immutableRoute).toBeTruthy()
        const assetPattern = new RegExp(immutableRoute?.src ?? '')
        expect(assetPattern.test('/assets/a1b2c3d4e5f6.js')).toBe(true)
        expect(assetPattern.test('/assets/a1b2c3d4e5f6.JS')).toBe(true)
        expect(assetPattern.test('/assets/app-DHIG1VkW.js')).toBe(true)
        expect(assetPattern.test('/assets/DHIG1VkW.js')).toBe(false)
        expect(assetPattern.test('/assets/icon2024.png')).toBe(false)
        expect(assetPattern.test('/assets/logo.png')).toBe(false)
        expect(assetPattern.test('/assets/favicon.png')).toBe(false)
        expect(assetPattern.test('/favicon.ico')).toBe(false)

        const filesystemIndex = config.routes.findIndex((route) => route.handle === 'filesystem')
        expect(filesystemIndex).toBeGreaterThan(-1)
        expect(filesystemIndex).toBeLessThan(config.routes.length - 1)
        expect(config.routes.at(-1)?.dest).toBe('/index')

        const functionConfig = JSON.parse(
            await readFile(join(root, '.vercel/output/functions/index.func/.vc-config.json'), 'utf8')
        ) as { runtime: string; regions: string[]; supportsResponseStreaming: boolean }
        expect(functionConfig.runtime).toBe('nodejs24.x')
        expect(functionConfig.regions).toEqual(['sfo1'])
        expect(functionConfig.supportsResponseStreaming).toBe(true)

        const functionPackage = JSON.parse(
            await readFile(join(root, '.vercel/output/functions/index.func/package.json'), 'utf8')
        ) as { type: string }
        expect(functionPackage.type).toBe('module')

        const functionDir = join(root, '.vercel/output/functions/index.func')
        await access(join(functionDir, 'index.js'))
        await access(join(functionDir, 'hedhop/vercel-runtime.js'))
        await access(join(functionDir, 'hedhop/node-bridge.js'))
        await access(join(functionDir, 'hedhop/http.js'))
        await access(join(functionDir, 'node_modules/fake-server-dep/index.js'))
        await access(join(root, '.vercel/output/static/assets/app.js'))
        await access(join(functionDir, 'rsc/index.js'))
        await access(join(functionDir, 'ssr/index.js'))

        const template = await readFile(join(functionDir, 'index.js'), 'utf8')
        // wrapper must not override route/ISR Cache-Control headers with a default no-store/private
        expect(template).not.toContain('private, no-store')
        expect(template).not.toContain("res.setHeader('cache-control', 'private, no-store')")
    })

    it('vercel uses a current runtime by default without ISR caching', async () => {
        const root = await createDistFixture()
        const plugin = vercelPlugin({ rootDir: root, outDir: '.vercel/output' })
        await runBuildApp(plugin, root)

        const config = JSON.parse(await readFile(join(root, '.vercel/output/config.json'), 'utf8')) as {
            routes: { headers?: Record<string, string> }[]
        }
        expect(config.routes.some((route) => route.headers?.['Cache-Control']?.includes('s-maxage') === true)).toBe(false)

        const functionConfig = JSON.parse(
            await readFile(join(root, '.vercel/output/functions/index.func/.vc-config.json'), 'utf8')
        ) as { runtime: string }
        expect(functionConfig.runtime).toBe('nodejs24.x')
    })

    it('vercel rebuild removes stale static and function files', async () => {
        const root = await createDistFixture()
        const plugin = vercelPlugin({ rootDir: root, outDir: '.vercel/output' })
        await runBuildApp(plugin, root)

        await writeFile(join(root, '.vercel/output/static/assets/stale.js'), 'stale')
        await writeFile(join(root, '.vercel/output/functions/index.func/rsc/stale.js'), 'stale')
        await rm(join(root, 'dist/client/assets/app.js'))
        await writeFile(join(root, 'dist/client/assets/fresh.js'), 'fresh')

        await runBuildApp(plugin, root)

        await expect(readFile(join(root, '.vercel/output/static/assets/stale.js'), 'utf8')).rejects.toThrow()
        await expect(readFile(join(root, '.vercel/output/functions/index.func/rsc/stale.js'), 'utf8')).rejects.toThrow()
        expect(await readFile(join(root, '.vercel/output/static/assets/fresh.js'), 'utf8')).toBe('fresh')
    })

    it('vercel ISR staleWhileRevalidate defaults to min(60, expiration) and honors an explicit value', async () => {
        const root = await createDistFixture()
        const readCacheControl = async (expectedSMaxAge: number): Promise<string | undefined> => {
            const config = JSON.parse(await readFile(join(root, '.vercel/output/config.json'), 'utf8')) as {
                routes: { headers?: Record<string, string> }[]
            }
            return config.routes.find((route) =>
                route.headers?.['Cache-Control']?.includes(`s-maxage=${expectedSMaxAge}`) === true
            )?.headers?.['Cache-Control']
        }

        const longExpiration = vercelPlugin({
            rootDir: root,
            outDir: '.vercel/output',
            isr: { expiration: 3600 },
        })
        await runBuildApp(longExpiration, root)
        expect(await readCacheControl(3600)).toBe('s-maxage=3600, stale-while-revalidate=60')

        const shortExpiration = vercelPlugin({
            rootDir: root,
            outDir: '.vercel/output',
            isr: { expiration: 30 },
        })
        await runBuildApp(shortExpiration, root)
        expect(await readCacheControl(30)).toBe('s-maxage=30, stale-while-revalidate=30')

        const explicit = vercelPlugin({
            rootDir: root,
            outDir: '.vercel/output',
            isr: { expiration: 120, staleWhileRevalidate: 300 },
        })
        await runBuildApp(explicit, root)
        expect(await readCacheControl(120)).toBe('s-maxage=120, stale-while-revalidate=300')
    })

    it('vercel omits the regions field when regions is an empty array', async () => {
        const root = await createDistFixture()
        const plugin = vercelPlugin({ rootDir: root, outDir: '.vercel/output', regions: [] })
        await runBuildApp(plugin, root)

        const functionConfig = JSON.parse(
            await readFile(join(root, '.vercel/output/functions/index.func/.vc-config.json'), 'utf8')
        ) as Record<string, unknown>
        expect(functionConfig).not.toHaveProperty('regions')
        expect(functionConfig.runtime).toBe('nodejs24.x')
    })
})
