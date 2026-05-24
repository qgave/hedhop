import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    createPageModuleLoader,
    detectProgressiveForm,
    encodeHeaderJson,
    loadPageModule,
    normalizeRequestPath,
    parseRequest,
    setMetadataHeader,
    setParamsHeader,
} from '../../../../src/entry-runtime/rsc/request'
import type { PageModule } from '../../../../src/types'

const page: PageModule = { default: () => null }

afterEach(() => {
    vi.restoreAllMocks()
})

describe('request path normalization', () => {
    it('strips the configured base only on segment boundaries', () => {
        const options = { base: '/app', trailingSlash: false as const }
        expect(normalizeRequestPath('/app/users', options)).toBe('/users')
        expect(normalizeRequestPath('/app', options)).toBe('/')
        expect(normalizeRequestPath('/application', options)).toBe('/application')
        expect(normalizeRequestPath('/users/', options)).toBe('/users')
    })

    it('normalizes trailing slashes for every mode', () => {
        expect(normalizeRequestPath('/users', { base: '/', trailingSlash: 'add' })).toBe('/users/')
        expect(normalizeRequestPath('/users/', { base: '/', trailingSlash: true })).toBe('/users/')
        expect(normalizeRequestPath('/', { base: '/', trailingSlash: 'add' })).toBe('/')
        expect(normalizeRequestPath('/users/', { base: '/', trailingSlash: 'preserve' })).toBe('/users/')
        expect(normalizeRequestPath('/users/', { base: '/', trailingSlash: 'remove' })).toBe('/users')
        expect(normalizeRequestPath('', { base: '/', trailingSlash: false })).toBe('/')
    })
})

describe('request parsing and progressive form detection', () => {
    it('parses RSC paths, actions and URLs', async () => {
        const request = new Request('https://app.test/app/notes/42.rsc?x=1', {
            method: 'POST',
            headers: { 'x-rsc-action': 'action-id' },
        })
        const parsed = await parseRequest(request, { base: '/app', trailingSlash: false })
        expect(parsed.url.pathname).toBe('/app/notes/42.rsc')
        expect(parsed.pathname).toBe('/notes/42')
        expect(parsed.isRscRequest).toBe(true)
        expect(parsed.actionId).toBe('action-id')
        expect(parsed).not.toHaveProperty('progressiveForm')
    })

    it('detects progressive forms but ignores plain forms and RSC requests', async () => {
        const actionForm = new FormData()
        actionForm.append('$ACTION_ID_abc', '')
        actionForm.append('which', 'context')
        const actionRequest = new Request('https://app.test/page', { method: 'POST', body: actionForm })
        const detected = await detectProgressiveForm(actionRequest, false)
        expect(detected?.get('which')).toBe('context')

        const plainForm = new FormData()
        plainForm.append('name', 'value')
        const plainRequest = new Request('https://app.test/page', { method: 'POST', body: plainForm })
        expect(await detectProgressiveForm(plainRequest, false)).toBeUndefined()
        expect(await detectProgressiveForm(actionRequest, true)).toBeUndefined()

        const urlencoded = new Request('https://app.test/page', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: '$ACTION_REF_1=1&field=value',
        })
        const parsed = await parseRequest(urlencoded, { base: '/', trailingSlash: false })
        expect(parsed.actionId).toBeUndefined()
        expect((await detectProgressiveForm(urlencoded, false))?.get('field')).toBe('value')
    })

    it('rejects oversized progressive form posts before consuming them', async () => {
        const oversized = `$ACTION_ID_abc=&field=${'a'.repeat(1024 * 1024 + 16)}`
        const request = new Request('https://app.test/page', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: oversized,
        })
        await expect(detectProgressiveForm(request, false)).rejects.toMatchObject({ name: 'PayloadTooLargeError' })
        expect(request.bodyUsed).toBe(false)
    })

    it('rejects oversized multi-chunk multipart bodies while preserving the original body', async () => {
        const boundary = '----hedhopboundary'
        const head = `--${boundary}\r\nContent-Disposition: form-data; name="$ACTION_ID_abc"\r\n\r\n\r\n` +
            `--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n`
        const tail = `\r\n--${boundary}--\r\n`
        const body = `${head}${'a'.repeat(1024 * 1024)}${tail}`
        const encoded = new TextEncoder().encode(body)
        let offset = 0
        const stream = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (offset >= encoded.length) {
                    controller.close()
                    return
                }
                const next = Math.min(offset + 128 * 1024, encoded.length)
                controller.enqueue(encoded.subarray(offset, next))
                offset = next
            },
        })
        const request = new Request('https://app.test/page', {
            method: 'POST',
            headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
            body: stream,
            duplex: 'half',
        } as RequestInit)

        await expect(detectProgressiveForm(request, false)).rejects.toMatchObject({ name: 'PayloadTooLargeError' })
        await expect(request.text()).resolves.toBe(body)
    })

    it('does not read or consume the stream when content-length is already above the limit', async () => {
        let pulled = 0
        const body = new ReadableStream<Uint8Array>({
            pull() {
                pulled++
                throw new Error('stream should not be read when content-length exceeds limit')
            },
        }, { highWaterMark: 0 })
        const request = new Request('https://app.test/page', {
            method: 'POST',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(1024 * 1024 + 1),
            },
            body,
            duplex: 'half',
        } as RequestInit)

        await expect(detectProgressiveForm(request, false)).rejects.toMatchObject({ name: 'PayloadTooLargeError' })
        expect(pulled).toBe(0)
        expect(request.bodyUsed).toBe(false)
        expect(request.body?.locked).toBe(false)
    })

    it('keeps the original body readable when content-length is above the limit', async () => {
        const body = '$ACTION_ID_abc=&field=value'
        const request = new Request('https://app.test/page', {
            method: 'POST',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(1024 * 1024 + 1),
            },
            body,
        })

        await expect(detectProgressiveForm(request, false)).rejects.toMatchObject({ name: 'PayloadTooLargeError' })
        expect(request.bodyUsed).toBe(false)
        await expect(request.text()).resolves.toBe(body)
    })

    it.each([
        [
            'urlencoded without body',
            () => new Request('https://app.test/page', {
                method: 'POST',
                headers: { 'content-type': 'application/x-www-form-urlencoded' },
            }),
        ],
        [
            'multipart without body',
            () => new Request('https://app.test/page', {
                method: 'POST',
                headers: { 'content-type': 'multipart/form-data; boundary=missing' },
            }),
        ],
        [
            'malformed multipart boundary mismatch',
            () => new Request('https://app.test/page', {
                method: 'POST',
                headers: { 'content-type': 'multipart/form-data; boundary=missing' },
                body: '--not-the-boundary\r\nbroken',
            }),
        ],
        [
            'multipart without boundary header',
            () => new Request('https://app.test/page', {
                method: 'POST',
                headers: { 'content-type': 'multipart/form-data' },
                body: 'anything',
            }),
        ],
    ])('returns undefined for %s', async (_label, createRequest) => {
        await expect(detectProgressiveForm(createRequest(), false)).resolves.toBeUndefined()
    })

    it('leaves a normal form request body untouched when no $ACTION_ field is present', async () => {
        const body = 'name=value&other=two'
        const request = new Request('https://app.test/page', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body,
        })
        expect(await detectProgressiveForm(request, false)).toBeUndefined()
        expect(request.bodyUsed).toBe(false)
        await expect(request.text()).resolves.toBe(body)
    })
})

describe('module map loader', () => {
    const maps = {
        pages: {
            '/src/pages/home.tsx': async () => page,
            '/src/pages/nested/index.ts': async () => page,
        },
        layouts: {
            '/src/layouts/app.ts': async () => page,
        },
        components: {
            '/src/components/widget.jsx': async () => page,
        },
    }

    it('resolves extensionless, explicit, index and prefixed module refs', async () => {
        expect(await loadPageModule('pages/home', maps)).toBe(page)
        expect(await loadPageModule('@/pages/home.tsx', maps)).toBe(page)
        expect(await loadPageModule('/src/pages/nested', maps)).toBe(page)
        expect(await loadPageModule('layouts/app', maps)).toBe(page)
        expect(await loadPageModule('components/widget.jsx', maps)).toBe(page)

        const loader = createPageModuleLoader(maps)
        expect(await loader('pages/home')).toBe(page)
    })

    it('throws a deterministic module-not-found error', async () => {
        await expect(loadPageModule('pages/missing', maps))
            .rejects.toThrow('[Hedhop] Module not found: pages/missing (resolved to /src/pages/missing.tsx)')
    })
})

describe('JSON header helpers', () => {
    it('encodes metadata and params headers safely', () => {
        expect(encodeHeaderJson({ title: 'Título 你好' })).not.toMatch(/[^\x20-\x7E]/)

        const headers = new Headers()
        setMetadataHeader(headers, undefined)
        expect(headers.get('x-hedhop-meta')).toBeNull()
        setMetadataHeader(headers, { title: 'Home' })
        expect(JSON.parse(decodeURIComponent(headers.get('x-hedhop-meta')!))).toEqual({ title: 'Home' })
        setParamsHeader(headers, { id: '你好' })
        expect(JSON.parse(decodeURIComponent(headers.get('x-hedhop-params')!))).toEqual({ id: '你好' })
    })
})
