import type { IncomingMessage } from 'node:http'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { serveStaticFile } from '../../../src/integrations/adapters/node-static'

const tempDirs: string[] = []

class TestResponse extends Writable {
    statusCode = 200
    headers = new Map<string, string | string[]>()
    headersSent = false
    chunks: Buffer[] = []

    _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
        this.headersSent = true
        this.chunks.push(Buffer.from(chunk))
        callback()
    }

    _final(callback: (error?: Error | null) => void): void {
        this.headersSent = true
        callback()
    }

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

    removeHeader(name: string): void {
        this.headers.delete(name.toLowerCase())
    }
}

const asRequest = (method: string, headers: Record<string, string | string[]> = {}): IncomingMessage =>
    ({ method, headers }) as unknown as IncomingMessage

const asResponse = (res: TestResponse) => res as unknown as Parameters<typeof serveStaticFile>[3]

const createStaticFixture = async (): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'hedhop-node-static-'))
    tempDirs.push(root)
    await mkdir(join(root, 'assets'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<h1>ok</h1>')
    await writeFile(join(root, 'data.txt'), 'hello range')
    await writeFile(join(root, 'assets/a1b2c3d4e5f6.js'), 'console.log("hashed")')
    await writeFile(join(root, 'assets/app-Legacy1.js'), 'console.log("legacy hashed")')
    await writeFile(join(root, 'assets/favicon.png'), 'png')
    await writeFile(join(root, 'assets/icon2024.png'), 'png')
    await writeFile(join(root, 'assets/logo.png'), 'png')
    return root
}

const get = async (
    root: string,
    pathname: string,
    options: {
        method?: string
        headers?: Record<string, string | string[]>
        cspMode?: 'report-only' | 'enforce' | 'off'
        compression?: boolean
    } = {}
): Promise<{ served: boolean; res: TestResponse; body: string }> => {
    const res = new TestResponse()
    const served = await serveStaticFile(
        root,
        pathname,
        asRequest(options.method ?? 'GET', options.headers),
        asResponse(res),
        { compression: options.compression ?? false, cspMode: options.cspMode }
    )
    return { served, res, body: Buffer.concat(res.chunks).toString() }
}

afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('Node static serving', () => {
    it('only marks hashed assets under /assets immutable', async () => {
        const root = await createStaticFixture()

        const hashed = await get(root, '/assets/a1b2c3d4e5f6.js')
        expect(hashed.served).toBe(true)
        expect(hashed.res.statusCode).toBe(200)
        expect(hashed.res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
        expect(hashed.body).toBe('console.log("hashed")')

        const legacyHashed = await get(root, '/assets/app-Legacy1.js')
        expect(legacyHashed.served).toBe(true)
        expect(legacyHashed.res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

        const logo = await get(root, '/assets/logo.png')
        expect(logo.served).toBe(true)
        expect(logo.res.headers.get('cache-control')).toBe('no-cache')

        const favicon = await get(root, '/assets/favicon.png')
        expect(favicon.served).toBe(true)
        expect(favicon.res.headers.get('cache-control')).toBe('no-cache')

        const eightCharName = await get(root, '/assets/icon2024.png')
        expect(eightCharName.served).toBe(true)
        expect(eightCharName.res.headers.get('cache-control')).toBe('no-cache')

        const html = await get(root, '/index.html')
        expect(html.served).toBe(true)
        expect(html.res.headers.get('cache-control')).toBe('no-cache')
    })

    it('does not serve files for unsafe methods', async () => {
        const root = await createStaticFixture()
        for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
            const result = await get(root, '/index.html', { method })
            expect(result.served, method).toBe(false)
            expect(result.res.headers.size, method).toBe(0)
            expect(result.body, method).toBe('')
        }
    })

    it('serves byte ranges and rejects empty-file ranges', async () => {
        const root = await createStaticFixture()
        const bounded = await get(root, '/data.txt', { headers: { range: 'bytes=0-4' } })
        expect(bounded.res.statusCode).toBe(206)
        expect(bounded.res.headers.get('content-range')).toBe('bytes 0-4/11')
        expect(bounded.body).toBe('hello')

        const suffix = await get(root, '/data.txt', { headers: { range: 'bytes=-5' } })
        expect(suffix.res.statusCode).toBe(206)
        expect(suffix.res.headers.get('content-range')).toBe('bytes 6-10/11')
        expect(suffix.body).toBe('range')

        await writeFile(join(root, 'empty.txt'), '')
        const empty = await get(root, '/empty.txt', { headers: { range: 'bytes=-5' } })
        expect(empty.res.statusCode).toBe(416)
        expect(empty.res.headers.get('content-range')).toBe('bytes */0')
    })

    it('prefers If-None-Match over If-Modified-Since', async () => {
        const root = await createStaticFixture()
        const first = await get(root, '/data.txt')
        const etag = String(first.res.headers.get('etag'))
        const lastModified = String(first.res.headers.get('last-modified'))

        const mismatch = await get(root, '/data.txt', {
            headers: { 'if-none-match': 'W/"wrong"', 'if-modified-since': lastModified },
        })
        expect(mismatch.res.statusCode).toBe(200)
        expect(mismatch.body).toBe('hello range')

        const etagMatch = await get(root, '/data.txt', { headers: { 'if-none-match': etag } })
        expect(etagMatch.res.statusCode).toBe(304)
        expect(etagMatch.body).toBe('')

        const weakEtagMatch = await get(root, '/data.txt', { headers: { 'if-none-match': `W/${etag.replace(/^W\//, '')}` } })
        expect(weakEtagMatch.res.statusCode).toBe(304)

        const modifiedSince = await get(root, '/data.txt', { headers: { 'if-modified-since': lastModified } })
        expect(modifiedSince.res.statusCode).toBe(304)

        const star = await get(root, '/data.txt', { headers: { 'if-none-match': '*' } })
        expect(star.res.statusCode).toBe(304)
    })

    it('honors cspMode for static responses', async () => {
        const root = await createStaticFixture()

        const defaultHeaders = await get(root, '/index.html')
        expect(defaultHeaders.res.headers.get('content-security-policy-report-only')).toBeTruthy()
        expect(defaultHeaders.res.headers.get('content-security-policy')).toBeUndefined()
        expect(defaultHeaders.res.headers.get('x-frame-options')).toBe('DENY')

        const enforced = await get(root, '/index.html', { cspMode: 'enforce' })
        expect(enforced.res.headers.get('content-security-policy')).toBeTruthy()
        expect(enforced.res.headers.get('content-security-policy-report-only')).toBeUndefined()

        const off = await get(root, '/index.html', { cspMode: 'off' })
        expect(off.res.headers.get('content-security-policy')).toBeUndefined()
        expect(off.res.headers.get('content-security-policy-report-only')).toBeUndefined()
        expect(off.res.headers.get('x-frame-options')).toBe('DENY')
    })

    it('compresses text assets with gzip and brotli, while skipping HEAD bodies and images', async () => {
        const root = await createStaticFixture()
        const source = 'compress me '.repeat(64)
        await writeFile(join(root, 'large.txt'), source)

        const gzip = await get(root, '/large.txt', {
            compression: true,
            headers: { 'accept-encoding': 'gzip' },
        })
        expect(gzip.served).toBe(true)
        expect(gzip.res.headers.get('content-encoding')).toBe('gzip')
        expect(gzip.res.headers.get('content-length')).toBeUndefined()
        expect(gzip.res.headers.get('vary')).toBe('Accept-Encoding')
        expect(gunzipSync(Buffer.concat(gzip.res.chunks)).toString()).toBe(source)

        const br = await get(root, '/large.txt', {
            compression: true,
            headers: { 'accept-encoding': 'br' },
        })
        expect(br.served).toBe(true)
        expect(br.res.headers.get('content-encoding')).toBe('br')
        expect(br.res.headers.get('content-length')).toBeUndefined()
        expect(br.res.headers.get('vary')).toBe('Accept-Encoding')
        expect(brotliDecompressSync(Buffer.concat(br.res.chunks)).toString()).toBe(source)

        const head = await get(root, '/large.txt', {
            method: 'HEAD',
            compression: true,
            headers: { 'accept-encoding': 'gzip' },
        })
        expect(head.served).toBe(true)
        expect(head.res.headers.get('content-encoding')).toBe('gzip')
        expect(head.res.headers.get('content-length')).toBeUndefined()
        expect(head.res.chunks).toHaveLength(0)
        expect(head.body).toBe('')

        const png = await get(root, '/assets/logo.png', {
            compression: true,
            headers: { 'accept-encoding': 'gzip, br' },
        })
        expect(png.served).toBe(true)
        expect(png.res.headers.get('content-encoding')).toBeUndefined()
        expect(png.res.headers.get('content-length')).toBe('3')
        expect(png.body).toBe('png')
    })

    it('refuses symlinks that resolve outside the static root', async (ctx) => {
        const root = await createStaticFixture()
        const outside = await mkdtemp(join(tmpdir(), 'hedhop-node-static-outside-'))
        tempDirs.push(outside)
        await writeFile(join(outside, 'secret.txt'), 'secret')
        try {
            await symlink(join(outside, 'secret.txt'), join(root, 'link.txt'), 'file')
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code
            if (code === 'EPERM' || code === 'EACCES' || code === 'ENOTSUP' || code === 'UNKNOWN') {
                ctx.skip()
                return
            }
            throw error
        }

        const result = await get(root, '/link.txt')
        expect(result.served).toBe(false)
        expect(result.body).toBe('')
        expect(result.res.headers.size).toBe(0)
    })

    it('serves HEAD with Range as 206 without a body', async () => {
        const root = await createStaticFixture()
        const result = await get(root, '/data.txt', {
            method: 'HEAD',
            headers: { range: 'bytes=0-4' },
        })
        expect(result.served).toBe(true)
        expect(result.res.statusCode).toBe(206)
        expect(result.res.headers.get('content-range')).toBe('bytes 0-4/11')
        expect(result.res.headers.get('content-length')).toBe('5')
        expect(result.body).toBe('')
    })

    it('ignores invalid If-Modified-Since values', async () => {
        const root = await createStaticFixture()
        const result = await get(root, '/data.txt', {
            headers: { 'if-modified-since': 'not-a-date' },
        })
        expect(result.res.statusCode).toBe(200)
        expect(result.body).toBe('hello range')
    })

    it('clamps ranges past the end of the file', async () => {
        const root = await createStaticFixture()
        const result = await get(root, '/data.txt', { headers: { range: 'bytes=0-999' } })
        expect(result.res.statusCode).toBe(206)
        expect(result.res.headers.get('content-range')).toBe('bytes 0-10/11')
        expect(result.res.headers.get('content-length')).toBe('11')
        expect(result.body).toBe('hello range')
    })
})
