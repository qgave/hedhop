import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchRscContent } from '../../../src/navigation/rsc'
import { getCurrentParams, setCurrentParams } from '../../../src/navigation/params'

const createFromReadableStream = vi.hoisted(() => vi.fn())

vi.mock('@vitejs/plugin-rsc/browser', () => ({
    createFromReadableStream,
}))

const location = {
    href: 'https://app.test/courses/1?tab=overview#top',
    origin: 'https://app.test',
    pathname: '/courses/1',
    search: '?tab=overview',
    hash: '#top',
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('window', { location })
    vi.stubGlobal('fetch', fetchMock)
    createFromReadableStream.mockResolvedValue({ root: 'rendered-content' })
    setCurrentParams({})
})

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    createFromReadableStream.mockReset()
    setCurrentParams({})
})

describe('fetchRscContent', () => {
    it('fetches the .rsc URL with search, returns content, final href and metadata without mutating params', async () => {
        setCurrentParams({ stale: 'value' })
        const response = new Response('rsc-body', {
            status: 200,
            headers: {
                'content-type': 'text/x-component;charset=utf-8',
                'X-Hedhop-Params': encodeURIComponent(JSON.stringify({ id: 'note-1' })),
            },
        })
        fetchMock.mockResolvedValue(response)

        const result = await fetchRscContent('/notes/1?page=2#comments')

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0][0]).toBe('/notes/1.rsc?page=2')
        const init = fetchMock.mock.calls[0][1] as RequestInit
        expect(init.signal).toBeInstanceOf(AbortSignal)
        expect(init.signal?.aborted).toBe(false)
        expect(createFromReadableStream).toHaveBeenCalledTimes(1)
        expect(createFromReadableStream).toHaveBeenCalledWith(response.body)
        expect(result).toEqual({
            content: 'rendered-content',
            redirected: false,
            finalHref: '/notes/1?page=2#comments',
            metadata: { params: { id: 'note-1' } },
        })
        expect(getCurrentParams()).toEqual({ stale: 'value' })
    })

    it('returns empty params metadata when the response has no params header without clearing global params', async () => {
        setCurrentParams({ stale: 'value' })
        fetchMock.mockResolvedValue(new Response('rsc-body', { headers: { 'content-type': 'text/x-component' } }))

        const result = await fetchRscContent('/notes/1')

        expect(result.metadata).toEqual({ params: {} })
        expect(getCurrentParams()).toEqual({ stale: 'value' })
    })

    it('returns null metadata for a malformed params header without mutating params', async () => {
        setCurrentParams({ stale: 'value' })
        fetchMock.mockResolvedValue(new Response('rsc-body', {
            headers: { 'content-type': 'text/x-component', 'X-Hedhop-Params': '%E0%A4%A' },
        }))

        const result = await fetchRscContent('/notes/1')

        expect(result.metadata).toBeNull()
        expect(getCurrentParams()).toEqual({ stale: 'value' })
    })

    it('treats 404 responses as valid RSC payloads', async () => {
        fetchMock.mockResolvedValue(new Response('not-found-body', {
            status: 404,
            headers: { 'content-type': 'text/x-component' },
        }))

        const result = await fetchRscContent('/missing')

        expect(result).toEqual({
            content: 'rendered-content',
            redirected: false,
            finalHref: '/missing',
            metadata: { params: {} },
        })
        expect(createFromReadableStream).toHaveBeenCalledTimes(1)
    })

    it.each([500, 503])('throws Route failed with the URL and status for HTTP %i', async (status) => {
        fetchMock.mockResolvedValue(new Response('error-body', { status }))

        await expect(fetchRscContent('/boom?x=1')).rejects.toThrow(
            `Route failed: /boom?x=1 (${status})`
        )
        expect(createFromReadableStream).not.toHaveBeenCalled()
    })

    it('follows redirect headers, resolves relative targets, cancels the body and marks redirected', async () => {
        const redirectResponse = new Response('redirect-body', {
            status: 307,
            headers: { 'X-Hedhop-Redirect': '../login?next=1' },
        })
        const cancel = vi.spyOn(redirectResponse.body!, 'cancel').mockResolvedValue(undefined)
        const finalResponse = new Response('final-body', { headers: { 'content-type': 'text/x-component' } })
        fetchMock
            .mockResolvedValueOnce(redirectResponse)
            .mockResolvedValueOnce(finalResponse)

        const result = await fetchRscContent('/notes/1')

        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock.mock.calls[0][0]).toBe('/notes/1.rsc')
        expect(fetchMock.mock.calls[1][0]).toBe('/login.rsc?next=1')
        expect(cancel).toHaveBeenCalledTimes(1)
        expect(createFromReadableStream).toHaveBeenCalledWith(finalResponse.body)
        expect(result).toEqual({
            content: 'rendered-content',
            redirected: true,
            finalHref: '/login?next=1',
            metadata: { params: {} },
        })
    })

    it.each(['//evil.test/notes', 'https://evil.test/notes'])(
        'rejects unsafe redirect target %s',
        async (target) => {
            fetchMock.mockResolvedValue(new Response('redirect-body', {
                status: 307,
                headers: { 'X-Hedhop-Redirect': target },
            }))

            await expect(fetchRscContent('/notes/1')).rejects.toThrow(
                `Unsafe redirect target: ${target}`
            )
            expect(fetchMock).toHaveBeenCalledTimes(1)
            expect(createFromReadableStream).not.toHaveBeenCalled()
        }
    )

    it('rejects after more than five redirect hops', async () => {
        fetchMock.mockImplementation(async () => new Response(null, {
            status: 307,
            headers: { 'X-Hedhop-Redirect': '/loop' },
        }))

        await expect(fetchRscContent('/loop')).rejects.toThrow('Too many redirects for /loop')
        expect(fetchMock).toHaveBeenCalledTimes(6)
        expect(createFromReadableStream).not.toHaveBeenCalled()
    })

    it('throws when the response has no body', async () => {
        fetchMock.mockResolvedValue(new Response(null, {
            status: 200,
            headers: { 'content-type': 'text/x-component' },
        }))

        await expect(fetchRscContent('/empty')).rejects.toThrow('Empty response body')
        expect(createFromReadableStream).not.toHaveBeenCalled()
    })

    it('rejects responses without an RSC content type and non-404 error statuses', async () => {
        fetchMock.mockResolvedValueOnce(new Response('<html>not rsc</html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
        }))
        await expect(fetchRscContent('/wrong-type')).rejects.toThrow(/Invalid RSC response content type/)
        expect(createFromReadableStream).not.toHaveBeenCalled()

        fetchMock.mockResolvedValueOnce(new Response('forbidden', { status: 403 }))
        await expect(fetchRscContent('/protected')).rejects.toThrow('Route failed: /protected (403)')
        expect(createFromReadableStream).not.toHaveBeenCalled()
    })

    it('combines the external signal with the request timeout signal', async () => {
        const controller = new AbortController()
        controller.abort()
        fetchMock.mockResolvedValue(new Response('rsc-body', { headers: { 'content-type': 'text/x-component' } }))

        await fetchRscContent('/notes/1', controller.signal)

        const init = fetchMock.mock.calls[0][1] as RequestInit
        expect(init.signal).toBeInstanceOf(AbortSignal)
        expect(init.signal?.aborted).toBe(true)
    })

    it('aborts the combined signal and rejects when the request timeout fires before the external signal', async () => {
        const timeoutController = new AbortController()
        const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
        const externalController = new AbortController()
        let seenSignal: AbortSignal | null | undefined

        fetchMock.mockImplementation((_input: string, init?: RequestInit) => {
            seenSignal = init?.signal
            return new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => {
                    reject(init.signal?.reason)
                }, { once: true })
            })
        })

        const pending = fetchRscContent('/slow', externalController.signal)
        await Promise.resolve()

        expect(timeoutSpy).toHaveBeenCalledWith(10_000)
        expect(externalController.signal.aborted).toBe(false)
        expect(seenSignal?.aborted).toBe(false)

        const timeoutError = new DOMException('The operation timed out.', 'TimeoutError')
        timeoutController.abort(timeoutError)

        await expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })
        expect(seenSignal?.aborted).toBe(true)
        expect(externalController.signal.aborted).toBe(false)
    })
})
