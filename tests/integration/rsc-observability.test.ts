import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hedhop } from '../../src/public/vite'

const testsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixtureRoot = path.join(testsDir, 'fixtures/basic')
const packageRoot = path.resolve(testsDir, '..')
const src = path.join(packageRoot, 'src')

let tempRoot: string
let server: ViteDevServer
let base: string

beforeAll(async () => {
    tempRoot = await fs.mkdtemp(path.join(testsDir, 'fixtures/.tmp-observability-'))
    await fs.cp(fixtureRoot, tempRoot, {
        recursive: true,
        filter: (source) => !source.includes(`${path.sep}dist`) && !source.includes(`${path.sep}.vite-cache`),
    })

    const routerPath = path.join(tempRoot, 'src/router.tsx')
    const routerSource = await fs.readFile(routerPath, 'utf8')
    await fs.writeFile(
        routerPath,
        routerSource.replace(
            "router.notFound('pages/404')",
            [
                'router.map(',
                "    route('/custom-timing').page('pages/api/custom-timing'),",
                ')',
                "router.notFound('pages/404')",
            ].join('\n')
        )
    )
    await fs.mkdir(path.join(tempRoot, 'src/pages/api'), { recursive: true })
    await fs.writeFile(
        path.join(tempRoot, 'src/pages/api/custom-timing.ts'),
        [
            'export const GET = () => new Response(\'ok\', {',
            '    headers: {',
            "        'Content-Type': 'text/plain',",
            "        'Server-Timing': 'user-timing;desc=\"User\";dur=42',",
            '    },',
            '})',
            '',
        ].join('\n')
    )

    server = await createServer({
        root: tempRoot,
        cacheDir: path.join(tempRoot, '.vite-cache'),
        configFile: false,
        logLevel: 'silent',
        server: { port: 0, host: '127.0.0.1' },
        plugins: [hedhop({ validateBoundaries: false })],
        resolve: {
            dedupe: ['react', 'react-dom'],
            alias: {
                '#entry-runtime/rsc': path.join(src, 'entry-runtime/rsc.ts'),
                '#entry-runtime/ssr': path.join(src, 'entry-runtime/ssr.ts'),
                '#entry-runtime/client': path.join(src, 'entry-runtime/client.ts'),
                'hedhop/client': path.join(src, 'public/client.ts'),
                'hedhop/server': path.join(src, 'public/server.ts'),
                'hedhop/components': path.join(src, 'public/components.ts'),
                'hedhop/config': path.join(src, 'public/config.ts'),
                'hedhop/data': path.join(src, 'public/data.ts'),
                'hedhop/vite': path.join(src, 'public/vite.ts'),
                'hedhop': path.join(src, 'index.ts'),
            },
        },
    })
    await server.listen()
    const address = server.httpServer?.address()
    const port = typeof address === 'object' && address ? address.port : 7105
    base = `http://127.0.0.1:${port}`
}, 60_000)

afterAll(async () => {
    await server?.close()
    if (tempRoot) await fs.rm(tempRoot, { recursive: true, force: true })
})

const DURATION = String.raw`\d+(?:\.\d+)?`

describe('Server-Timing observability', () => {
    it('emits route, rsc and ssr phases for HTML responses', async () => {
        const response = await fetch(`${base}/`)
        const html = await response.text()

        expect(response.status).toBe(200)
        expect(html).toContain('Fixture home')

        const header = response.headers.get('server-timing')
        expect(header).toBeTruthy()
        expect(header).toMatch(new RegExp(`route;desc="Route match";dur=${DURATION}`))
        expect(header).toMatch(new RegExp(`rsc;desc="RSC render";dur=${DURATION}`))
        expect(header).toMatch(new RegExp(`ssr;desc="SSR shell";dur=${DURATION}`))
        expect(header).not.toContain('/')
        expect(header).not.toMatch(/[\u0000-\u001F\u007F]/)
        for (const match of header!.matchAll(/dur=([0-9.]+)/g)) {
            expect(Number.isFinite(Number(match[1]))).toBe(true)
        }
    })

    it('emits route and rsc phases for RSC payload responses', async () => {
        const response = await fetch(`${base}/.rsc`)
        expect(response.status).toBe(200)

        const header = response.headers.get('server-timing')
        expect(header).toBeTruthy()
        expect(header).toMatch(new RegExp(`route;desc="Route match";dur=${DURATION}`))
        expect(header).toMatch(new RegExp(`rsc;desc="RSC render";dur=${DURATION}`))
        expect(header).not.toContain('ssr;')
    })

    it('preserves a Server-Timing header supplied by the route', async () => {
        const response = await fetch(`${base}/custom-timing`)
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('ok')
        expect(response.headers.get('server-timing')).toBe('user-timing;desc="User";dur=42')
    })
})
