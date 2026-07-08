import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    fetchRscPayload,
    type FetchRscPayloadOptions,
} from '../../../../src/entry-runtime/client/fetch'
import { getCurrentParams, setCurrentParams } from '../../../../src/navigation/params'

const location = {
    href: 'https://app.test/notes?tab=1#frag',
    origin: 'https://app.test',
}

const fakeResponse = (init: {
    status?: number
    headers?: HeadersInit
    body?: unknown
}): Response => {
    const headers = new Headers(init.headers)
    if (!headers.has('content-type')) headers.set('content-type', 'text/x-component;charset=utf-8')
    return {
        status: init.status ?? 200,
        headers,
        body: init.body ?? null,
    } as unknown as Response
}

const createDecoder = <T,>(payload: T, onStream?: (stream: unknown) => void) => {
    const fn = async (stream: unknown) => {
        onStream?.(stream)
        return payload
    }
    return fn as unknown as FetchRscPayloadOptions['createFromReadableStream']
}

beforeEach(() => {
    setCurrentParams({})
})

describe('fetchRscPayload', () => {
    it('fetches the current .rsc document and resolves finalHref', async () => {
        const body = new ReadableStream<Uint8Array>()
        const fetchMock = vi.fn(async () => fakeResponse({
            headers: { 'X-Hedhop-Params': JSON.stringify({ id: 'note-1' }) },
            body,
        }))
        let received: unknown
        const createFromReadableStream = createDecoder(
            { root: 'document' },
            (stream) => {
                received = stream
            }
        )

        const payload = await fetchRscPayload({
            createFromReadableStream,
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0][0]).toBe('/notes.rsc?tab=1')
        const init = fetchMock.mock.calls[0][1] as RequestInit
        expect(init.signal).toBeInstanceOf(AbortSignal)
        expect(received).toBe(body)
        expect(getCurrentParams()).toEqual({ id: 'note-1' })
        expect(payload).toEqual({
            root: 'document',
            finalHref: '/notes?tab=1#frag',
        })
    })

    it('accepts 404 responses as valid RSC payloads', async () => {
        const fetchMock = vi.fn(async () => fakeResponse({ status: 404, body: 'payload' }))

        const payload = await fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'missing' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })

        expect(payload.root).toBe('missing')
    })

    it('rejects 5xx responses', async () => {
        const fetchMock = vi.fn(async () => fakeResponse({ status: 503 }))

        await expect(fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'document' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })).rejects.toThrow('Failed to fetch RSC: 503')
    })

    it('follows safe redirects, cancels redirect bodies and decodes the target', async () => {
        const cancel = vi.fn(async () => {})
        const fetchMock = vi.fn()
        fetchMock
            .mockResolvedValueOnce(fakeResponse({
                headers: { 'X-Hedhop-Redirect': '/login?next=1' },
                body: { cancel },
            }))
            .mockResolvedValueOnce(fakeResponse({ body: 'target-body' }))

        const payload = await fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'login' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })

        expect(cancel).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0][0]).toBe('/notes.rsc?tab=1')
        expect(fetchMock.mock.calls[1][0]).toBe('/login.rsc?next=1')
        expect(payload.finalHref).toBe('/login?next=1')
    })

    it('rejects unsafe redirect targets', async () => {
        const fetchMock = vi.fn(async () => fakeResponse({
            headers: { 'X-Hedhop-Redirect': '//evil.test/notes' },
            body: 'redirect-body',
        }))

        await expect(fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'document' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })).rejects.toThrow('Unsafe RSC redirect target: //evil.test/notes')
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('rejects redirect chains longer than five hops', async () => {
        const fetchMock = vi.fn(async () => fakeResponse({
            headers: { 'X-Hedhop-Redirect': '/loop' },
            body: { cancel: vi.fn(async () => {}) },
        }))

        await expect(fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'document' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })).rejects.toThrow('Too many RSC redirects')
        expect(fetchMock).toHaveBeenCalledTimes(6)
    })

    it('rejects responses without a body', async () => {
        const fetchMock = vi.fn(async () => fakeResponse({ body: null }))

        await expect(fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'document' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })).rejects.toThrow('Empty response body')
    })

    it('uses the injected metadata handler and allows URI-encoded params fallback', async () => {
        const applyMetadata = vi.fn()
        const fetchMock = vi.fn(async () => fakeResponse({
            headers: {
                'X-Hedhop-Params': encodeURIComponent(JSON.stringify({ id: 'note-2' })),
            },
            body: 'payload',
        }))

        await fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'document' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
            applyMetadata,
        })

        expect(applyMetadata).toHaveBeenCalledTimes(1)
        expect(getCurrentParams()).toEqual({})

        await fetchRscPayload({
            createFromReadableStream: createDecoder({ root: 'document' }),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        })
        expect(getCurrentParams()).toEqual({ id: 'note-2' })
    })
})
