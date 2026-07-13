import type { Root } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import {
    applyActionPayload,
    createActionUrl,
    followActionRedirect,
    handleActionResponse,
    registerServerActions,
    type HandleActionResponseDeps,
    type RegisterServerActionsDeps,
} from '../../../../src/entry-runtime/client/actions'

const location = {
    href: 'https://app.test/notes?tab=1#frag',
    origin: 'https://app.test',
}

const createRootMock = () => ({ render: vi.fn() }) as unknown as Root

const rscResponse = (returnValue?: unknown, status = 200): Response => {
    const body = JSON.stringify({ root: null, ...(returnValue === undefined ? {} : { returnValue }) })
    return new Response(body, {
        status,
        headers: { 'content-type': 'text/x-component;charset=utf-8' },
    })
}

describe('createActionUrl', () => {
    it('targets the sibling .rsc endpoint without duplicating the suffix', () => {
        expect(String(createActionUrl(location))).toBe('https://app.test/notes.rsc?tab=1#frag')
        expect(String(createActionUrl({ href: 'https://app.test/notes.rsc?x=1' })))
            .toBe('https://app.test/notes.rsc?x=1')
        expect(String(createActionUrl({ href: 'https://app.test/' })))
            .toBe('https://app.test/.rsc')
    })
})

describe('followActionRedirect', () => {
    it('returns false when there is no redirect header', async () => {
        const navigate = vi.fn(async () => {})

        await expect(followActionRedirect(new Response(null), navigate, location)).resolves.toBe(false)
        expect(navigate).not.toHaveBeenCalled()
    })

    it('navigates to safe redirect targets', async () => {
        const navigate = vi.fn(async () => {})
        const response = new Response(null, {
            headers: { 'X-Hedhop-Redirect': '/login?next=1' },
        })

        await expect(followActionRedirect(response, navigate, location)).resolves.toBe(true)
        expect(navigate).toHaveBeenCalledWith('/login?next=1')
    })

    it('rejects unsafe redirect targets', async () => {
        const navigate = vi.fn(async () => {})
        const response = new Response(null, {
            headers: { 'X-Hedhop-Redirect': '//evil.test/notes' },
        })

        await expect(followActionRedirect(response, navigate, location))
            .rejects.toThrow('Unsafe server action redirect: //evil.test/notes')
        expect(navigate).not.toHaveBeenCalled()
    })
})

describe('applyActionPayload', () => {
    it('renders the payload root in a transition and returns successful data', () => {
        const root = createRootMock()
        const startTransition = vi.fn((callback: () => void) => {
            callback()
        })
        const getRoot = vi.fn(() => root)
        const node = 'updated-root'

        const result = applyActionPayload(
            { root: node, returnValue: { ok: true, data: { saved: true } } },
            getRoot,
            startTransition
        )

        expect(startTransition).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith(node)
        expect(result).toEqual({ saved: true })
    })

    it('returns undefined when no returnValue is present and skips rendering without a root', () => {
        const startTransition = vi.fn()
        const result = applyActionPayload(
            { root: 'updated-root' },
            () => null,
            startTransition
        )

        expect(startTransition).not.toHaveBeenCalled()
        expect(result).toBeUndefined()
    })

    it('normalizes unsuccessful result data to an Error without leaking arbitrary properties', () => {
        const failure = { name: 'DeniedError', message: 'denied', reason: 'denied', secret: 'leak' }
        let thrown: unknown
        try {
            applyActionPayload(
                { root: null, returnValue: { ok: false, data: failure } },
                () => null,
                () => {}
            )
        } catch (error) {
            thrown = error
        }

        expect(thrown).toBeInstanceOf(Error)
        expect((thrown as Error).name).toBe('DeniedError')
        expect((thrown as Error).message).toBe('denied')
        expect((thrown as Error & { secret?: string }).secret).toBeUndefined()

        const original = new Error('original')
        let preserved: unknown
        try {
            applyActionPayload(
                { root: null, returnValue: { ok: false, data: original } },
                () => null,
                () => {}
            )
        } catch (error) {
            preserved = error
        }
        expect(preserved).toBe(original)
    })

    it('wraps non-object, non-Error failure data in an Error', () => {
        expect(() => applyActionPayload(
            { root: null, returnValue: { ok: false, data: 'plain failure' } },
            () => null,
            () => {}
        )).toThrow('plain failure')
        expect(() => applyActionPayload(
            { root: null, returnValue: { ok: false, data: { reason: 'denied' } } },
            () => null,
            () => {}
        )).toThrow('Server action failed')
    })

    it('normalizes primitive values and hostile throwing getters without propagating', () => {
        const capture = (data: unknown): unknown => {
            try {
                applyActionPayload(
                    { root: null, returnValue: { ok: false, data } },
                    () => null,
                    () => {}
                )
            } catch (error) {
                return error
            }
            return undefined
        }

        const cases: Array<[unknown, string]> = [
            [42, '42'],
            [false, 'false'],
            [BigInt(10), '10'],
            [null, 'Server action failed'],
            [undefined, 'Server action failed'],
            [Symbol('s'), 'Server action failed'],
        ]
        for (const [data, message] of cases) {
            const thrown = capture(data)
            expect(thrown).toBeInstanceOf(Error)
            expect((thrown as Error).message).toBe(message)
        }

        const messageGetter = {
            get message(): string {
                throw new Error('message getter exploded')
            },
            name: 'Hostile',
        }
        const thrownMessage = capture(messageGetter)
        expect(thrownMessage).toBeInstanceOf(Error)
        expect((thrownMessage as Error).message).toBe('Server action failed')

        const nameGetter = {
            message: 'readable',
            get name(): string {
                throw new Error('name getter exploded')
            },
        }
        const thrownName = capture(nameGetter)
        expect(thrownName).toBeInstanceOf(Error)
        expect((thrownName as Error).message).toBe('Server action failed')
    })
})

describe('handleActionResponse', () => {
    const createDeps = (overrides: Partial<HandleActionResponseDeps> = {}) => {
        const root = createRootMock()
        const payloadPromise = vi.fn(async () => ({ root: null, returnValue: { ok: true, data: 'done' } }))
        const deps: HandleActionResponseDeps = {
            createFromReadableStream: payloadPromise as unknown as HandleActionResponseDeps['createFromReadableStream'],
            navigate: vi.fn(async () => {}),
            getReactRoot: () => root,
            startTransition: (callback) => callback(),
            location,
            ...overrides,
        }
        return { deps, payloadPromise, root }
    }

    it('handles redirect responses before decoding the RSC payload', async () => {
        const navigate = vi.fn(async () => {})
        const { deps, payloadPromise } = createDeps({ navigate })
        const response = new Response('ignored', {
            headers: {
                'content-type': 'text/x-component',
                'X-Hedhop-Redirect': '/notes/1',
            },
        })

        await expect(handleActionResponse(response, 'refs', deps)).resolves.toBeUndefined()
        expect(navigate).toHaveBeenCalledWith('/notes/1')
        expect(payloadPromise).not.toHaveBeenCalled()
    })

    it('decodes text/x-component payloads with temporary references', async () => {
        const { deps, payloadPromise } = createDeps()
        const response = rscResponse()

        await expect(handleActionResponse(response, 'refs', deps)).resolves.toBe('done')
        expect(payloadPromise).toHaveBeenCalledWith(response.body, { temporaryReferences: 'refs' })
    })

    it('returns undefined for successful non-RSC responses', async () => {
        const { deps, payloadPromise } = createDeps()

        await expect(handleActionResponse(new Response('ok'), 'refs', deps)).resolves.toBeUndefined()
        expect(payloadPromise).not.toHaveBeenCalled()
    })

    it('throws for failed non-RSC responses', async () => {
        const { deps } = createDeps()

        await expect(handleActionResponse(new Response('nope', { status: 500 }), 'refs', deps))
            .rejects.toThrow('Server action failed: 500')
    })

    it('cancels unconsumed response bodies for redirects and non-RSC responses', async () => {
        const { deps } = createDeps()
        const createCancellableResponse = (init: ResponseInit) => {
            let cancelled = 0
            const body = new ReadableStream<Uint8Array>({
                cancel() {
                    cancelled++
                },
            })
            return {
                response: new Response(body, init),
                cancelled: () => cancelled,
            }
        }

        const redirect = createCancellableResponse({
            headers: { 'X-Hedhop-Redirect': '/notes/1' },
        })
        await expect(handleActionResponse(redirect.response, 'refs', deps)).resolves.toBeUndefined()
        expect(redirect.cancelled()).toBe(1)

        const success = createCancellableResponse({ status: 200 })
        await expect(handleActionResponse(success.response, 'refs', deps)).resolves.toBeUndefined()
        expect(success.cancelled()).toBe(1)

        const failure = createCancellableResponse({ status: 500 })
        await expect(handleActionResponse(failure.response, 'refs', deps))
            .rejects.toThrow('Server action failed: 500')
        expect(failure.cancelled()).toBe(1)
    })

    it('cancels bodies when redirects, navigation or decoding fail', async () => {
        const createCancellableResponse = (init: ResponseInit) => {
            let cancelled = 0
            const body = new ReadableStream<Uint8Array>({
                cancel() {
                    cancelled++
                },
            })
            return {
                response: new Response(body, init),
                cancelled: () => cancelled,
            }
        }
        const { deps } = createDeps()

        const unsafe = createCancellableResponse({
            headers: { 'X-Hedhop-Redirect': '//evil.test/notes' },
        })
        await expect(handleActionResponse(unsafe.response, 'refs', deps))
            .rejects.toThrow('Unsafe server action redirect: //evil.test/notes')
        expect(unsafe.cancelled()).toBe(1)

        const navigateFailure = new Error('navigation failed')
        const nav = createCancellableResponse({
            headers: { 'X-Hedhop-Redirect': '/notes/1' },
        })
        await expect(handleActionResponse(nav.response, 'refs', {
            ...deps,
            navigate: vi.fn(async () => {
                throw navigateFailure
            }),
        })).rejects.toBe(navigateFailure)
        expect(nav.cancelled()).toBe(1)

        const decodeFailure = new Error('decode failed')
        const decode = createCancellableResponse({
            headers: { 'content-type': 'text/x-component' },
        })
        await expect(handleActionResponse(decode.response, 'refs', {
            ...deps,
            createFromReadableStream: vi.fn(async () => {
                throw decodeFailure
            }) as unknown as HandleActionResponseDeps['createFromReadableStream'],
        })).rejects.toBe(decodeFailure)
        expect(decode.cancelled()).toBe(1)
    })

    it('cancels stale RSC response bodies after decode without applying the payload', async () => {
        let current = true
        let cancelled = 0
        const response = new Response(new ReadableStream<Uint8Array>({
            cancel() {
                cancelled++
            },
        }), {
            headers: { 'content-type': 'text/x-component' },
        })
        const { deps, root } = createDeps({
            isCurrent: () => current,
            createFromReadableStream: vi.fn(async () => {
                current = false
                return { root: 'stale-root', returnValue: { ok: false, data: new Error('stale boom') } }
            }) as unknown as HandleActionResponseDeps['createFromReadableStream'],
        })

        await expect(handleActionResponse(response, 'refs', deps)).resolves.toBeUndefined()
        expect(cancelled).toBe(1)
        expect(root.render).not.toHaveBeenCalled()
    })

    it('cancels stale redirect and non-RSC responses without navigating or throwing', async () => {
        const createCancellableResponse = (init: ResponseInit) => {
            let cancelled = 0
            const body = new ReadableStream<Uint8Array>({
                cancel() {
                    cancelled++
                },
            })
            return {
                response: new Response(body, init),
                cancelled: () => cancelled,
            }
        }
        const navigate = vi.fn(async () => {})
        const { deps, payloadPromise, root } = createDeps({
            navigate,
            isCurrent: () => false,
        })

        const redirect = createCancellableResponse({
            headers: { 'X-Hedhop-Redirect': '/notes/1' },
        })
        await expect(handleActionResponse(redirect.response, 'refs', deps)).resolves.toBeUndefined()
        expect(redirect.cancelled()).toBe(1)
        expect(navigate).not.toHaveBeenCalled()

        const unsafeRedirect = createCancellableResponse({
            headers: { 'X-Hedhop-Redirect': '//evil.test/notes' },
        })
        await expect(handleActionResponse(unsafeRedirect.response, 'refs', deps)).resolves.toBeUndefined()
        expect(unsafeRedirect.cancelled()).toBe(1)
        expect(navigate).not.toHaveBeenCalled()

        const nonRscFailure = createCancellableResponse({ status: 500 })
        await expect(handleActionResponse(nonRscFailure.response, 'refs', deps)).resolves.toBeUndefined()
        expect(nonRscFailure.cancelled()).toBe(1)

        const nonRscSuccess = createCancellableResponse({ status: 200 })
        await expect(handleActionResponse(nonRscSuccess.response, 'refs', deps)).resolves.toBeUndefined()
        expect(nonRscSuccess.cancelled()).toBe(1)

        expect(payloadPromise).not.toHaveBeenCalled()
        expect(root.render).not.toHaveBeenCalled()
    })

    it('handles null bodies and swallows cancellation failures', async () => {
        const { deps } = createDeps()

        await expect(handleActionResponse(new Response(null, { status: 500 }), 'refs', deps))
            .rejects.toThrow('Server action failed: 500')
        await expect(handleActionResponse(
            new Response(null, { headers: { 'content-type': 'text/x-component' } }),
            'refs',
            deps
        )).resolves.toBeUndefined()

        const rejectingBody = (init: ResponseInit) => new Response(new ReadableStream<Uint8Array>({
            cancel() {
                return Promise.reject(new Error('cancel failed'))
            },
        }), init)

        await expect(handleActionResponse(rejectingBody({ status: 500 }), 'refs', deps))
            .rejects.toThrow('Server action failed: 500')
        await expect(handleActionResponse(
            rejectingBody({ headers: { 'X-Hedhop-Redirect': '/notes/1' } }),
            'refs',
            deps
        )).resolves.toBeUndefined()
        await expect(handleActionResponse(
            rejectingBody({ headers: { 'content-type': 'text/x-component' } }),
            'refs',
            {
                ...deps,
                createFromReadableStream: vi.fn(async () => {
                    throw new Error('decode failed')
                }) as unknown as HandleActionResponseDeps['createFromReadableStream'],
            }
        )).rejects.toThrow('decode failed')
    })
})

describe('registerServerActions', () => {
    it('posts encoded args to the .rsc endpoint and applies the response payload', async () => {
        let callback: ((id: string, args: unknown[]) => Promise<unknown>) | null = null
        const temporaryReferences = { ref: 1 }
        const createTemporaryReferenceSet = vi.fn(() => temporaryReferences)
        const encodeReply = vi.fn(async () => 'encoded-body')
        const fetchMock = vi.fn(async () => rscResponse({ ok: true, data: 42 }))
        const root = createRootMock()
        const createFromReadableStream = vi.fn(async () => ({
            root: 'next-root',
            returnValue: { ok: true, data: 42 },
        }))

        const deps: RegisterServerActionsDeps = {
            createFromReadableStream: createFromReadableStream as unknown as RegisterServerActionsDeps['createFromReadableStream'],
            setServerCallback: (fn) => {
                callback = fn
            },
            encodeReply,
            createTemporaryReferenceSet,
            navigate: vi.fn(async () => {}),
            getReactRoot: () => root,
            startTransition: (fn) => fn(),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        }

        registerServerActions(deps)
        expect(callback).not.toBeNull()

        const result = await (callback as unknown as (id: string, args: unknown[]) => Promise<unknown>)(
            'action-1',
            [1, 'two']
        )

        expect(createTemporaryReferenceSet).toHaveBeenCalledTimes(1)
        expect(encodeReply).toHaveBeenCalledWith([1, 'two'], { temporaryReferences })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0]
        expect(String(url)).toBe('https://app.test/notes.rsc?tab=1#frag')
        expect(init).toEqual({
            method: 'POST',
            headers: {
                'x-rsc-action': 'action-1',
                'accept': 'text/x-component',
            },
            body: 'encoded-body',
        })
        expect(createFromReadableStream).toHaveBeenCalledWith(
            expect.any(ReadableStream),
            { temporaryReferences }
        )
        expect(root.render).toHaveBeenCalledWith('next-root')
        expect(result).toBe(42)
    })

    it('ignores stale concurrent action responses and cancels their bodies', async () => {
        let callback: ((id: string, args: unknown[]) => Promise<unknown>) | null = null
        const resolvers: Array<(response: Response) => void> = []
        const fetchMock = vi.fn(() => new Promise<Response>((resolve) => {
            resolvers.push(resolve)
        }))
        const createFromReadableStream = vi.fn(async () => ({
            root: 'next-root',
            returnValue: { ok: true, data: 42 },
        }))
        const root = createRootMock()
        const deps: RegisterServerActionsDeps = {
            createFromReadableStream: createFromReadableStream as unknown as RegisterServerActionsDeps['createFromReadableStream'],
            setServerCallback: (fn) => {
                callback = fn
            },
            encodeReply: vi.fn(async () => 'encoded-body'),
            createTemporaryReferenceSet: vi.fn(() => ({ ref: 1 })),
            navigate: vi.fn(async () => {}),
            getReactRoot: () => root,
            startTransition: (fn) => fn(),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        }

        registerServerActions(deps)
        const invoke = callback as unknown as (id: string, args: unknown[]) => Promise<unknown>
        const first = invoke('action-1', [])
        const second = invoke('action-2', [])
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

        let staleCancelled = 0
        const staleResponse = new Response(new ReadableStream<Uint8Array>({
            cancel() {
                staleCancelled++
            },
        }), {
            headers: { 'content-type': 'text/x-component' },
        })
        resolvers[0](staleResponse)
        await expect(first).resolves.toBeUndefined()
        expect(staleCancelled).toBe(1)
        expect(createFromReadableStream).not.toHaveBeenCalled()

        resolvers[1](rscResponse({ ok: true, data: 42 }))
        await expect(second).resolves.toBe(42)
        expect(createFromReadableStream).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith('next-root')
    })

    it('does not apply a stale action root after a newer action already rendered', async () => {
        let callback: ((id: string, args: unknown[]) => Promise<unknown>) | null = null
        const decoders: Array<{
            resolve: (payload: unknown) => void
            reject: (error: unknown) => void
        }> = []
        const createFromReadableStream = vi.fn(
            () => new Promise((resolve, reject) => {
                decoders.push({ resolve, reject })
            })
        )
        const fetchMock = vi.fn(async () => rscResponse())
        const root = createRootMock()
        const deps: RegisterServerActionsDeps = {
            createFromReadableStream: createFromReadableStream as unknown as RegisterServerActionsDeps['createFromReadableStream'],
            setServerCallback: (fn) => {
                callback = fn
            },
            encodeReply: vi.fn(async () => 'encoded-body'),
            createTemporaryReferenceSet: vi.fn(() => ({ ref: 1 })),
            navigate: vi.fn(async () => {}),
            getReactRoot: () => root,
            startTransition: (fn) => fn(),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        }

        registerServerActions(deps)
        const invoke = callback as unknown as (id: string, args: unknown[]) => Promise<unknown>
        const first = invoke('action-1', [])
        await vi.waitFor(() => expect(createFromReadableStream).toHaveBeenCalledTimes(1))
        const second = invoke('action-2', [])
        await vi.waitFor(() => expect(createFromReadableStream).toHaveBeenCalledTimes(2))

        decoders[1].resolve({ root: 'new-root', returnValue: { ok: true, data: 'second' } })
        await expect(second).resolves.toBe('second')
        expect(root.render).toHaveBeenCalledTimes(1)
        expect(root.render).toHaveBeenCalledWith('new-root')

        decoders[0].resolve({ root: 'old-root', returnValue: { ok: true, data: 'first' } })
        await expect(first).resolves.toBeUndefined()
        expect(root.render).toHaveBeenCalledTimes(1)
        expect(root.render).not.toHaveBeenCalledWith('old-root')
    })

    it('cancels stale redirect and non-RSC failure responses without navigating or throwing', async () => {
        let callback: ((id: string, args: unknown[]) => Promise<unknown>) | null = null
        const resolvers: Array<(response: Response) => void> = []
        const fetchMock = vi.fn(() => new Promise<Response>((resolve) => {
            resolvers.push(resolve)
        }))
        const navigate = vi.fn(async () => {})
        const root = createRootMock()
        const createFromReadableStream = vi.fn(async () => ({
            root: 'latest-root',
            returnValue: { ok: true, data: 'ok' },
        }))
        const deps: RegisterServerActionsDeps = {
            createFromReadableStream: createFromReadableStream as unknown as RegisterServerActionsDeps['createFromReadableStream'],
            setServerCallback: (fn) => {
                callback = fn
            },
            encodeReply: vi.fn(async () => 'encoded-body'),
            createTemporaryReferenceSet: vi.fn(() => ({ ref: 1 })),
            navigate,
            getReactRoot: () => root,
            startTransition: (fn) => fn(),
            fetch: fetchMock as unknown as typeof fetch,
            location,
        }

        registerServerActions(deps)
        const invoke = callback as unknown as (id: string, args: unknown[]) => Promise<unknown>
        const staleRedirectReq = invoke('action-1', [])
        const staleErrorReq = invoke('action-2', [])
        const latestReq = invoke('action-3', [])
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))

        let redirectCancelled = 0
        resolvers[0](new Response(new ReadableStream<Uint8Array>({
            cancel() {
                redirectCancelled++
            },
        }), {
            headers: { 'X-Hedhop-Redirect': '/stale' },
        }))
        await expect(staleRedirectReq).resolves.toBeUndefined()
        expect(redirectCancelled).toBe(1)
        expect(navigate).not.toHaveBeenCalled()

        let errorCancelled = 0
        resolvers[1](new Response(new ReadableStream<Uint8Array>({
            cancel() {
                errorCancelled++
            },
        }), { status: 500 }))
        await expect(staleErrorReq).resolves.toBeUndefined()
        expect(errorCancelled).toBe(1)

        resolvers[2](rscResponse({ ok: true, data: 'ok' }))
        await expect(latestReq).resolves.toBe('ok')
        expect(root.render).toHaveBeenCalledWith('latest-root')
    })
})
