import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import { hedhop } from '../../src/public/vite'

const testsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixtureRoot = path.join(testsDir, 'fixtures/basic')
const packageRoot = path.resolve(testsDir, '..')
const src = path.join(packageRoot, 'src')

let tempRoot: string
let server: ViteDevServer
let base: string

beforeAll(async () => {
    tempRoot = await fs.mkdtemp(path.join(testsDir, 'fixtures/.tmp-stream-off-'))
    await fs.cp(fixtureRoot, tempRoot, {
        recursive: true,
        filter: (source) => !source.includes(`${path.sep}dist`),
    })
    await fs.writeFile(
        path.join(tempRoot, 'hedhop.config.ts'),
        'export default { streaming: false, security: { csp: "off" } }\n'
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

it('renders Suspense cleanly without inline scripts or CSP nonces when both are disabled', async () => {
    const response = await fetch(`${base}/slow`)
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-security-policy')).toBeNull()
    expect(response.headers.get('content-security-policy-report-only')).toBeNull()
    expect(html).toContain('slow-data')
    expect(html).not.toContain('loading-data')
    const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
        .filter(([, attributes, body]) => !/\bsrc=/.test(attributes) && body.trim() !== '')
    expect(inlineScripts).toEqual([])
    expect(html).not.toContain('$RC')
    expect(html).not.toContain('nonce=')
    expect(html).not.toContain('csp-nonce')
})
