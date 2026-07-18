import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hedhop } from '../../src/public/vite'

const fixtureRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/basic')
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const src = path.join(packageRoot, 'src')

let server: ViteDevServer
let base: string
let cacheDir: string

beforeAll(async () => {
    cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hedhop-vite-rsc-'))
    server = await createServer({
        root: fixtureRoot,
        cacheDir,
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
    if (cacheDir) await fs.rm(cacheDir, { recursive: true, force: true })
})

describe('RSC/SSR pipeline', () => {
    it('renders SSR HTML with an injected RSC payload', async () => {
        const response = await fetch(`${base}/`)
        const html = await response.text()

        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain('text/html')
        expect(html).toContain('<!DOCTYPE html>')
        expect(html).toContain('Fixture home')
        expect(html).toContain('<meta charset="UTF-8">')
        expect(html).not.toMatch(/<(?:meta|link|input)\b[^>]*\/>/)
        expect(html).not.toContain('data-hedhop-flight')
        expect(html).not.toContain('__FLIGHT_DATA')
        expect(html).not.toMatch(/\sdata-[a-z]/)

        const head = html.slice(0, html.indexOf('</head>'))
        expect(head).toContain('<script type="module" src="/@hedhop/client" nonce="')
        expect(head).not.toContain('virtual:vite-rsc/entry-browser')
        const scripts = [...html.matchAll(/<script\b([^>]*)>/g)]
        expect(scripts.length).toBeGreaterThan(0)
        expect(scripts.every(([, attributes]) => /\bsrc=/.test(attributes))).toBe(true)
        const entry = await fetch(`${base}/@hedhop/client`)
        expect(entry.status).toBe(200)
        expect(entry.headers.get('content-type')).toContain('javascript')
    })

    it('renders async pages fully without inline streaming scripts by default', async () => {
        const response = await fetch(`${base}/async`)
        const html = await response.text()

        expect(response.status).toBe(200)
        expect(html).toContain('async-data')
        const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
            .filter(([, attributes, body]) => !/\bsrc=/.test(attributes) && body.trim() !== '')
        expect(inlineScripts).toEqual([])
    })

    it('returns a real 404 status and page', async () => {
        const response = await fetch(`${base}/missing`)
        const html = await response.text()

        expect(response.status).toBe(404)
        expect(html).toContain('Fixture 404')
    })

    it('serves the RSC payload with metadata and params headers', async () => {
        const response = await fetch(`${base}/.rsc`)
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain('text/x-component')
        const metaHeader = response.headers.get('x-hedhop-meta')
        expect(metaHeader).toBeTruthy()
        const meta = JSON.parse(decodeURIComponent(metaHeader!)) as { title?: string }
        expect(meta.title).toBe('Fixture home')
    })

    it('encodes non-Latin1 metadata and params headers and renders them in HTML', async () => {
        const path = `/unicode/${encodeURIComponent('你好')}`
        const response = await fetch(`${base}${path}.rsc`)
        expect(response.status).toBe(200)

        const metaHeader = response.headers.get('x-hedhop-meta')
        expect(metaHeader).toBeTruthy()
        expect(metaHeader).not.toMatch(/[^\x20-\x7E]/)
        const meta = JSON.parse(decodeURIComponent(metaHeader!)) as { title?: string; description?: string }
        expect(meta.title).toBe('Título 你好 🚀')
        expect(meta.description).toBe('Descripción ñ ✨')

        const paramsHeader = response.headers.get('x-hedhop-params')
        expect(paramsHeader).toBeTruthy()
        expect(JSON.parse(decodeURIComponent(paramsHeader!))).toEqual({ id: '你好' })

        const htmlResponse = await fetch(`${base}${path}`)
        const html = await htmlResponse.text()
        expect(htmlResponse.status).toBe(200)
        expect(html).toContain('Título 你好 🚀')
        expect(html).toContain('Descripción ñ ✨')
        expect(html).toContain('Unicode 你好')
    })

    it('supports the metadata alias and omits the metadata header when absent', async () => {
        const alias = await fetch(`${base}/alias.rsc`)
        expect(alias.status).toBe(200)
        const meta = JSON.parse(decodeURIComponent(alias.headers.get('x-hedhop-meta')!)) as { title?: string }
        expect(meta.title).toBe('Alias 标题')

        const aliasHtml = await (await fetch(`${base}/alias`)).text()
        expect(aliasHtml).toContain('Alias 标题')

        const bare = await fetch(`${base}/bare.rsc`)
        expect(bare.status).toBe(200)
        expect(bare.headers.get('x-hedhop-meta')).toBeNull()
    })

    it('serves valid local redirects in HTML and RSC responses', async () => {
        const html = await fetch(`${base}/redirect-ok`, { redirect: 'manual' })
        expect(html.status).toBe(302)
        expect(html.headers.get('location')).toBe('/unicode/hello?from=redirect')

        const rsc = await fetch(`${base}/redirect-ok.rsc`)
        expect(rsc.status).toBe(200)
        expect(rsc.headers.get('x-hedhop-redirect')).toBe('/unicode/hello?from=redirect')
    })

    it('rejects protocol-relative and backslash redirect targets', async () => {
        for (const path of ['/redirect-unsafe', '/redirect-backslash']) {
            const html = await fetch(`${base}${path}`, { redirect: 'manual' })
            expect(html.status).toBeGreaterThanOrEqual(400)
            expect(html.headers.get('location')).toBeNull()

            const rsc = await fetch(`${base}${path}.rsc`, { redirect: 'manual' })
            expect(rsc.status).toBeGreaterThanOrEqual(400)
            expect(rsc.headers.get('x-hedhop-redirect')).toBeNull()
        }
    })

    it('returns RSC payloads for 404 routes instead of failing status checks', async () => {
        const response = await fetch(`${base}/missing.rsc`)
        expect(response.status).toBe(404)
        expect(response.headers.get('content-type')).toContain('text/x-component')
        expect(response.body).toBeTruthy()
    })

    it('serves .ts pages and API modules', async () => {
        const page = await fetch(`${base}/plain-ts`)
        expect(page.status).toBe(200)
        expect(await page.text()).toContain('Plain TS page')

        const api = await fetch(`${base}/api/echo`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hello: 'world' }),
        })
        expect(api.status).toBe(200)
        expect(await api.json()).toEqual({ ok: true, body: { hello: 'world' } })
    })

    it('runs progressive server actions inside the request context', async () => {
        const pageHtml = await (await fetch(`${base}/actions/abc`)).text()
        const actionIds = [...pageHtml.matchAll(/name="\$ACTION_ID_([^"]+)"/g)]
            .map((match) => match[1].replace(/&amp;/g, '&'))
        const contextId = actionIds.find((id) => id.includes('actions/context'))
        expect(contextId).toBeTruthy()

        const form = new FormData()
        form.append(`$ACTION_ID_${contextId}`, '')
        form.append('which', 'context')
        const response = await fetch(`${base}/actions/abc`, { method: 'POST', body: form })
        expect(response.status).toBe(200)
        const data = await response.json() as {
            url: string
            method: string
            params: Record<string, string>
            hasConfig: boolean
            hasComponent: boolean
            hasNonce: boolean
        }
        expect(data.url).toContain('/actions/abc')
        expect(data.method).toBe('POST')
        expect(data.params).toEqual({ id: 'abc' })
        expect(data.hasConfig).toBe(true)
        expect(data.hasComponent).toBe(true)
        expect(data.hasNonce).toBe(true)
    })

    it('returns decodable RSC action errors and handles action redirects', async () => {
        const pageHtml = await (await fetch(`${base}/actions/abc`)).text()
        const actionIds = [...pageHtml.matchAll(/name="\$ACTION_ID_([^"]+)"/g)]
            .map((match) => match[1].replace(/&amp;/g, '&'))
        const failId = actionIds.find((id) => id.includes('actions/failing'))
        const redirectId = actionIds.find((id) => id.includes('actions/redirecting'))
        const tooLargeId = actionIds.find((id) => id.includes('actions/too-large'))
        expect(failId).toBeTruthy()
        expect(redirectId).toBeTruthy()
        expect(tooLargeId).toBeTruthy()

        const failed = await fetch(`${base}/actions/abc.rsc`, {
            method: 'POST',
            headers: { 'x-rsc-action': failId!, 'content-type': 'text/plain' },
            body: '[]',
        })
        expect(failed.status).toBe(200)
        expect(failed.headers.get('content-type')).toContain('text/x-component')
        expect(await failed.text()).toContain('fixture action boom')

        const redirected = await fetch(`${base}/actions/abc.rsc`, {
            method: 'POST',
            headers: { 'x-rsc-action': redirectId!, 'content-type': 'text/plain' },
            body: '[]',
        })
        expect(redirected.status).toBe(200)
        expect(redirected.headers.get('x-hedhop-redirect')).toBe('/unicode/redirected')

        const redirectForm = new FormData()
        redirectForm.append(`$ACTION_ID_${redirectId}`, '')
        const progressive = await fetch(`${base}/actions/abc`, {
            method: 'POST',
            body: redirectForm,
            redirect: 'manual',
        })
        expect(progressive.status).toBe(303)
        expect(progressive.headers.get('location')).toBe('/unicode/redirected')

        const tooLarge = await fetch(`${base}/actions/abc.rsc`, {
            method: 'POST',
            headers: { 'x-rsc-action': tooLargeId!, 'content-type': 'text/plain' },
            body: '[]',
        })
        expect(tooLarge.status).toBe(413)
        expect(await tooLarge.text()).toContain('Payload Too Large')
    })

    it('streams the Suspense fallback before the slow data', async () => {
        const response = await fetch(`${base}/slow`)
        expect(response.body).toBeTruthy()

        const reader = response.body!.getReader()
        const decoder = new TextDecoder()
        let first = ''

        while (!first.includes('loading-data')) {
            const { done, value } = await reader.read()
            if (done) break
            first += decoder.decode(value, { stream: true })
        }

        expect(first).toContain('loading-data')
        expect(first).not.toContain('slow-data')

        let rest = ''
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            rest += decoder.decode(value, { stream: true })
        }

        expect(rest).toContain('slow-data')
    }, 30_000)
})
