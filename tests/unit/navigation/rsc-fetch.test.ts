import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchRscWithRedirects } from '../../../src/navigation/rsc-fetch'

const location = {
    href: 'https://app.test/courses/1?tab=overview#top',
    origin: 'https://app.test',
}

const RSC_HEADERS = { 'content-type': 'text/x-component;charset=utf-8' }

const redirectResponse = (target: string, body: BodyInit | null = null): Response =>
    new Response(body, {
        status: 307,
        headers: { 'X-Hedhop-Redirect': target },
    })

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

describe('fetchRscWithRedirects', () => {
    it('requests the .rsc URL with search and returns the decoded payload', async () => {
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => ({ root: 'decoded' }))
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
            new Response('rsc-body', { headers: RSC_HEADERS }))

        const result = await fetchRscWithRedirects({
            href: '/notes/1?page=2#comments',
            location,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0][0]).toBe('/notes/1.rsc?page=2')
        const init = fetchMock.mock.calls[0][1]
        expect(init?.signal).toBeInstanceOf(AbortSignal)
        expect(init?.signal?.aborted).toBe(false)
        expect(applyMetadata).toHaveBeenCalledTimes(1)
        expect(decodePayload).toHaveBeenCalledTimes(1)
        expect(result).toEqual({
            payload: { root: 'decoded' },
            redirected: false,
            finalHref: '/notes/1?page=2#comments',
        })
    })

    it('accepts exactly five redirects', async () => {
        const redirects = ['/step-1', '/step-2', '/step-3', '/step-4', '/step-5']
        const finalResponse = new Response('final-body', { headers: RSC_HEADERS })
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => {
            const target = redirects.shift()
            if (target) return redirectResponse(target)
            return finalResponse
        })
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => ({ root: 'final' }))

        const result = await fetchRscWithRedirects({
            href: '/start',
            location,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })

        expect(fetchMock).toHaveBeenCalledTimes(6)
        expect(result).toEqual({
            payload: { root: 'final' },
            redirected: true,
            finalHref: '/step-5',
        })
        expect(applyMetadata).toHaveBeenCalledTimes(1)
        expect(applyMetadata).toHaveBeenCalledWith(finalResponse)
        expect(decodePayload).toHaveBeenCalledTimes(1)
        expect(decodePayload).toHaveBeenCalledWith(finalResponse.body)
    })

    it('rejects the sixth redirect', async () => {
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
            redirectResponse('/loop'))
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => ({ root: 'never' }))

        await expect(fetchRscWithRedirects({
            href: '/loop',
            location,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })).rejects.toThrow('Too many RSC redirects')

        expect(fetchMock).toHaveBeenCalledTimes(6)
        expect(applyMetadata).not.toHaveBeenCalled()
        expect(decodePayload).not.toHaveBeenCalled()
    })

    it('propagates AbortError when the external signal aborts the request', async () => {
        const controller = new AbortController()
        let seenSignal: AbortSignal | null | undefined
        const fetchMock = vi.fn((_input: string, init?: RequestInit) => {
            seenSignal = init?.signal
            return new Promise<Response>((_resolve, reject) => {
                const abort = (): void => {
                    const error = new Error('The operation was aborted')
                    error.name = 'AbortError'
                    reject(error)
                }
                const signal = init?.signal
                if (!signal) return
                if (signal.aborted) {
                    abort()
                    return
                }
                signal.addEventListener('abort', abort, { once: true })
            })
        })
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => ({ root: 'never' }))

        const pending = fetchRscWithRedirects({
            href: '/slow',
            location,
            signal: controller.signal,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })
        await Promise.resolve()

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(seenSignal).toBeInstanceOf(AbortSignal)
        expect(seenSignal?.aborted).toBe(false)

        controller.abort()

        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(seenSignal?.aborted).toBe(true)
        expect(applyMetadata).not.toHaveBeenCalled()
        expect(decodePayload).not.toHaveBeenCalled()
    })

    it('propagates decodePayload failures', async () => {
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => new Response('broken-body', { headers: RSC_HEADERS }))
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => {
            throw new Error('decode failed')
        })

        await expect(fetchRscWithRedirects({
            href: '/broken',
            location,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })).rejects.toThrow('decode failed')

        expect(applyMetadata).toHaveBeenCalledTimes(1)
        expect(decodePayload).toHaveBeenCalledTimes(1)
    })

    it('uses the injected location and fetch implementation', async () => {
        const injectedLocation = {
            href: 'https://injected.test/section/page?x=1',
            origin: 'https://injected.test',
        }
        const globalFetch = vi.fn(async () => new Response('global'))
        vi.stubGlobal('fetch', globalFetch)
        const injectedFetch = vi.fn(async (_input: string, _init?: RequestInit) =>
            new Response('injected', { headers: RSC_HEADERS }))

        const result = await fetchRscWithRedirects({
            href: 'notes/2?q=1#frag',
            location: injectedLocation,
            fetch: injectedFetch as unknown as typeof fetch,
            applyMetadata: vi.fn(),
            decodePayload: vi.fn(async () => ({ root: 'injected' })),
        })

        expect(injectedFetch).toHaveBeenCalledTimes(1)
        expect(injectedFetch.mock.calls[0][0]).toBe('/section/notes/2.rsc?q=1')
        expect(globalFetch).not.toHaveBeenCalled()
        expect(result.finalHref).toBe('/section/notes/2?q=1#frag')
    })

    it('applies metadata only from the final response and cancels redirect bodies', async () => {
        const redirect = redirectResponse('/login?next=1', 'redirect-body')
        const cancel = vi.spyOn(redirect.body!, 'cancel').mockResolvedValue(undefined)
        const finalResponse = new Response('final-body', { headers: RSC_HEADERS })
        const responses = [redirect, finalResponse]
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => {
            const response = responses.shift()
            if (!response) throw new Error('unexpected fetch')
            return response
        })
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => ({ root: 'final' }))

        const result = await fetchRscWithRedirects({
            href: '/notes/1',
            location,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })

        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock.mock.calls[0][0]).toBe('/notes/1.rsc')
        expect(fetchMock.mock.calls[1][0]).toBe('/login.rsc?next=1')
        expect(cancel).toHaveBeenCalledTimes(1)
        expect(applyMetadata).toHaveBeenCalledTimes(1)
        expect(applyMetadata).toHaveBeenCalledWith(finalResponse)
        expect(decodePayload).toHaveBeenCalledTimes(1)
        expect(decodePayload).toHaveBeenCalledWith(finalResponse.body)
        expect(result).toEqual({
            payload: { root: 'final' },
            redirected: true,
            finalHref: '/login?next=1',
        })
    })

    it.each([500, 503])('uses the default status error message for HTTP %i', async (status) => {
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
            new Response('error-body', { status }))
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => ({ root: 'never' }))

        await expect(fetchRscWithRedirects({
            href: '/boom',
            location,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })).rejects.toThrow(`Failed to fetch RSC: ${status}`)

        expect(applyMetadata).not.toHaveBeenCalled()
        expect(decodePayload).not.toHaveBeenCalled()
    })

    it.each(['//evil.test/notes', 'https://evil.test/notes'])(
        'uses the default unsafe redirect error message for %s',
        async (target) => {
            const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
                redirectResponse(target, 'redirect-body'))
            const applyMetadata = vi.fn()
            const decodePayload = vi.fn(async () => ({ root: 'never' }))

            await expect(fetchRscWithRedirects({
                href: '/notes/1',
                location,
                fetch: fetchMock as unknown as typeof fetch,
                applyMetadata,
                decodePayload,
            })).rejects.toThrow(`Unsafe RSC redirect target: ${target}`)

            expect(applyMetadata).not.toHaveBeenCalled()
            expect(decodePayload).not.toHaveBeenCalled()
        }
    )

    it('uses the default empty body error message after applying metadata', async () => {
        const response = new Response(null, { status: 200, headers: RSC_HEADERS })
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => response)
        const applyMetadata = vi.fn()
        const decodePayload = vi.fn(async () => ({ root: 'never' }))

        await expect(fetchRscWithRedirects({
            href: '/empty',
            location,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata,
            decodePayload,
        })).rejects.toThrow('Empty response body')

        expect(applyMetadata).toHaveBeenCalledTimes(1)
        expect(applyMetadata).toHaveBeenCalledWith(response)
        expect(decodePayload).not.toHaveBeenCalled()
    })

    it('preserves redirected: true when passed as an input option without additional redirect hops', async () => {
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
            new Response('rsc-body', { headers: RSC_HEADERS }))

        const result = await fetchRscWithRedirects({
            href: '/login?next=1',
            location,
            redirected: true,
            fetch: fetchMock as unknown as typeof fetch,
            applyMetadata: vi.fn(),
            decodePayload: vi.fn(async () => ({ root: 'login' })),
        })

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(result).toEqual({
            payload: { root: 'login' },
            redirected: true,
            finalHref: '/login?next=1',
        })
    })

    it('supports overriding all errorMessages individually', async () => {
        const errorMessages = {
            status: (status: number, href: string) => `custom status ${status} for ${href}`,
            unsafeRedirect: (target: string) => `custom unsafe ${target}`,
            tooManyRedirects: (href: string) => `custom loop for ${href}`,
            emptyBody: 'custom empty payload',
        }

        const statusFetch = vi.fn(async () => new Response('err', { status: 502 }))
        await expect(fetchRscWithRedirects({
            href: '/status',
            location,
            fetch: statusFetch as unknown as typeof fetch,
            applyMetadata: vi.fn(),
            decodePayload: vi.fn(),
            errorMessages,
        })).rejects.toThrow('custom status 502 for /status')

        const unsafeFetch = vi.fn(async () => redirectResponse('https://evil.test/x'))
        await expect(fetchRscWithRedirects({
            href: '/unsafe',
            location,
            fetch: unsafeFetch as unknown as typeof fetch,
            applyMetadata: vi.fn(),
            decodePayload: vi.fn(),
            errorMessages,
        })).rejects.toThrow('custom unsafe https://evil.test/x')

        const loopFetch = vi.fn(async () => redirectResponse('/loop'))
        await expect(fetchRscWithRedirects({
            href: '/start-loop',
            location,
            fetch: loopFetch as unknown as typeof fetch,
            applyMetadata: vi.fn(),
            decodePayload: vi.fn(),
            errorMessages,
        })).rejects.toThrow('custom loop for /start-loop')

        const emptyFetch = vi.fn(async () => new Response(null, { status: 200, headers: RSC_HEADERS }))
        await expect(fetchRscWithRedirects({
            href: '/empty',
            location,
            fetch: emptyFetch as unknown as typeof fetch,
            applyMetadata: vi.fn(),
            decodePayload: vi.fn(),
            errorMessages,
        })).rejects.toThrow('custom empty payload')
    })
})
