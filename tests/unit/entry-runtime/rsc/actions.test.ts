import { describe, expect, it, vi } from 'vitest'
import {
    ActionNotAllowedError,
    assertReachable,
    executeProgressiveAction,
    executeRscAction,
    getAllowedActions,
    handleServerActions,
    normalizeActionResult,
} from '../../../../src/entry-runtime/rsc/actions'
import { createSecureResponse } from '../../../../src/entry-runtime/rsc/http'
import type {
    ActionManifest,
    ServerActionRuntime,
} from '../../../../src/entry-runtime/rsc/types'

const secure = createSecureResponse({ cspMode: 'off' })

const createRuntime = (overrides: Partial<ServerActionRuntime> = {}): ServerActionRuntime => ({
    createTemporaryReferenceSet: () => ({ refs: true }),
    decodeReply: async () => [],
    loadServerAction: async () => async () => 'ok',
    decodeAction: async () => async () => 'ok',
    decodeFormState: async () => undefined,
    ...overrides,
})

const manifest: ActionManifest = {
    pages: { 'pages/actions': ['page-action#run'] },
    layouts: { 'layouts/app': ['layout-action#run'] },
}

describe('action manifest policy', () => {
    it('collects page and layout reachable actions and returns null without manifest', () => {
        expect(getAllowedActions(null, { pagePath: 'pages/actions' })).toBeNull()
        const allowed = getAllowedActions(manifest, {
            pagePath: 'pages/actions',
            layoutPaths: ['layouts/app', 'layouts/missing'],
        })
        expect([...allowed!]).toEqual(['page-action#run', 'layout-action#run'])
    })

    it('asserts server references against the allowed set', () => {
        expect(() => assertReachable(null)({ id: 'any', name: 'run' })).not.toThrow()
        const allowed = new Set(['known#run'])
        expect(() => assertReachable(allowed)({ id: 'known', name: 'run' })).not.toThrow()
        expect(() => assertReachable(allowed)({ id: 'known', name: 'other' })).toThrow(ActionNotAllowedError)
    })
})

describe('normalizeActionResult', () => {
    it('returns null for non-responses and secures plain responses', async () => {
        expect(normalizeActionResult('ok', true, secure)).toBeNull()

        const outcome = normalizeActionResult(new Response('ok', { status: 201 }), true, secure)
        expect(outcome?.response?.status).toBe(201)
        expect(outcome?.response?.headers.get('x-frame-options')).toBe('DENY')
        expect(await outcome?.response?.text()).toBe('ok')
    })

    it('converts redirects for RSC and HTML responses and rejects unsafe targets', () => {
        const rsc = normalizeActionResult(new Response(null, { status: 303, headers: { Location: '/next' } }), true, secure)
        expect(rsc?.response?.status).toBe(200)
        expect(rsc?.response?.headers.get('location')).toBeNull()
        expect(rsc?.response?.headers.get('x-hedhop-redirect')).toBe('/next')

        const html = normalizeActionResult(
            new Response(null, { status: 303, headers: { Location: '/next' } }),
            false,
            secure
        )
        expect(html?.response?.status).toBe(303)
        expect(html?.response?.headers.get('location')).toBe('/next')

        const unsafe = normalizeActionResult(
            new Response(null, { status: 302, headers: { Location: '//evil.test' } }),
            true,
            secure
        )
        expect(unsafe?.response?.status).toBe(400)
        expect(unsafe?.response?.headers.get('x-hedhop-redirect')).toBeNull()
    })
})

describe('executeRscAction', () => {
    it('decodes args, runs the action and returns its value with temporary references', async () => {
        const decodeReply = vi.fn(async () => ['a', 1])
        const loadServerAction = vi.fn(async () => async (first: string, second: number) => `${first}-${second}`)
        const runtime = createRuntime({ decodeReply, loadServerAction })
        const request = new Request('https://app.test/actions.rsc', {
            method: 'POST',
            headers: { 'content-type': 'text/plain' },
            body: '["a",1]',
        })

        const outcome = await executeRscAction(request, 'action-id', new Set(['action-id']), { runtime, secure })
        expect(outcome.returnValue).toEqual({ ok: true, data: 'a-1' })
        expect(outcome.actionStatus).toBeUndefined()
        expect(outcome.temporaryReferences).toEqual({ refs: true })
        expect(decodeReply).toHaveBeenCalledWith(
            '["a",1]',
            { temporaryReferences: { refs: true } },
            { onServerReference: expect.any(Function) }
        )
    })

    it('decodes multipart bodies and returns decodable 400 errors on decode failure', async () => {
        const decodeReply = vi.fn(async () => {
            throw new Error('bad reply')
        })
        const runtime = createRuntime({ decodeReply })
        const form = new FormData()
        form.append('payload', 'x')
        const request = new Request('https://app.test/actions.rsc', { method: 'POST', body: form })
        const outcome = await executeRscAction(request, 'action-id', null, { runtime, secure })

        expect(decodeReply.mock.calls[0][0]).toBeInstanceOf(FormData)
        expect(outcome.actionStatus).toBe(400)
        expect(outcome.returnValue).toMatchObject({ ok: false })
        expect(outcome.temporaryReferences).toEqual({ refs: true })
    })

    it('returns 404, 413 and generic decode outcomes for disallowed, large and failing decodes', async () => {
        const disallowedRuntime = createRuntime({
            decodeReply: async (_body, _options, extra) => {
                extra.onServerReference({ id: 'secret', name: 'run' })
                return []
            },
        })
        const createRequest = () => new Request('https://app.test/actions.rsc', { method: 'POST', body: '[]' })
        const disallowed = await executeRscAction(
            createRequest(),
            'action-id',
            new Set(['other#run']),
            { runtime: disallowedRuntime, secure }
        )
        expect(disallowed.response?.status).toBe(404)

        const largeRuntime = createRuntime({
            decodeReply: async () => {
                const error = new Error('Payload too large')
                error.name = 'PayloadTooLargeError'
                throw error
            },
        })
        const large = await executeRscAction(createRequest(), 'action-id', null, { runtime: largeRuntime, secure })
        expect(large.response?.status).toBe(413)
    })

    it('redacts thrown errors in production while preserving dev details and logging server-side', async () => {
        const createRequest = () => new Request('https://app.test/actions.rsc', { method: 'POST', body: '[]' })
        const secret = 'db-password-super-secret'
        const original = new Error(secret)
        original.name = 'DatabaseError'
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const errorRuntime = createRuntime({
            loadServerAction: async () => async () => {
                throw original
            },
        })
        const request = new Request('https://app.test/actions.rsc', { method: 'POST', body: '[]' })
        const preserved = await executeRscAction(
            createRequest(),
            'id',
            null,
            { runtime: errorRuntime, secure, prod: true, request }
        )
        expect(preserved.returnValue?.data).toBeInstanceOf(Error)
        expect((preserved.returnValue?.data as Error).message).toBe('Server Action failed')
        expect((preserved.returnValue?.data as Error).name).toBe('Error')
        expect(errorSpy).toHaveBeenCalled()
        errorSpy.mockRestore()

        const devOutcome = await executeRscAction(
            createRequest(),
            'id',
            null,
            { runtime: errorRuntime, secure, prod: false }
        )
        expect(devOutcome.returnValue?.data).toBe(original)

        const objectRuntime = createRuntime({
            loadServerAction: async () => async () => {
                throw { name: 'DeniedError', message: 'denied', secret: 'leak' }
            },
        })
        const objectOutcome = await executeRscAction(createRequest(), 'id', null, { runtime: objectRuntime, secure })
        const objectData = objectOutcome.returnValue?.data
        expect(objectData).toBeInstanceOf(Error)
        expect((objectData as Error).name).toBe('DeniedError')
        expect((objectData as Error).message).toBe('denied')
        expect((objectData as Error & { secret?: string }).secret).toBeUndefined()

        const stringRuntime = createRuntime({
            loadServerAction: async () => async () => {
                throw 'plain failure'
            },
        })
        const stringOutcome = await executeRscAction(createRequest(), 'id', null, { runtime: stringRuntime, secure })
        expect(stringOutcome.returnValue?.data).toBeInstanceOf(Error)
        expect((stringOutcome.returnValue?.data as Error).message).toBe('plain failure')

        const decodeRuntime = createRuntime({
            decodeReply: async () => {
                throw { message: 'bad decode', extra: true }
            },
        })
        const decodeOutcome = await executeRscAction(createRequest(), 'id', null, { runtime: decodeRuntime, secure })
        expect(decodeOutcome.actionStatus).toBe(400)
        expect(decodeOutcome.returnValue?.data).toBeInstanceOf(Error)
        expect((decodeOutcome.returnValue?.data as Error).message).toBe('bad decode')
    })

    it('normalizes primitive failures and always-throwing getters to controlled errors', async () => {
        const createRequest = () => new Request('https://app.test/actions.rsc', { method: 'POST', body: '[]' })
        const runThrowing = async (value: unknown) => {
            const runtime = createRuntime({
                loadServerAction: async () => async () => {
                    throw value
                },
            })
            return executeRscAction(createRequest(), 'id', null, { runtime, secure })
        }

        const cases: Array<[unknown, string]> = [
            [42, '42'],
            [true, 'true'],
            [BigInt(10), '10'],
            [null, 'Server Action failed'],
            [undefined, 'Server Action failed'],
            [Symbol('s'), 'Server Action failed'],
        ]
        for (const [value, message] of cases) {
            const outcome = await runThrowing(value)
            expect(outcome.returnValue?.ok).toBe(false)
            expect(outcome.returnValue?.data).toBeInstanceOf(Error)
            expect((outcome.returnValue?.data as Error).message).toBe(message)
        }

        const messageGetter = await runThrowing({
            get message(): string {
                throw new Error('message getter exploded')
            },
            name: 'Hostile',
        })
        expect(messageGetter.returnValue?.ok).toBe(false)
        expect(messageGetter.returnValue?.data).toBeInstanceOf(Error)
        expect((messageGetter.returnValue?.data as Error).message).toBe('Server Action failed')

        const nameGetter = await runThrowing({
            message: 'readable',
            get name(): string {
                throw new Error('name getter exploded')
            },
        })
        expect(nameGetter.returnValue?.ok).toBe(false)
        expect(nameGetter.returnValue?.data).toBeInstanceOf(Error)
        expect((nameGetter.returnValue?.data as Error).message).toBe('Server Action failed')

        const allHostile = await runThrowing({
            get name(): string {
                throw new Error('name getter exploded')
            },
            get status(): number {
                throw new Error('status getter exploded')
            },
            get statusCode(): number {
                throw new Error('statusCode getter exploded')
            },
            get message(): string {
                throw new Error('message getter exploded')
            },
            get cause(): unknown {
                throw new Error('cause getter exploded')
            },
        })
        expect(allHostile.returnValue?.ok).toBe(false)
        expect(allHostile.returnValue?.data).toBeInstanceOf(Error)
        expect((allHostile.returnValue?.data as Error).message).toBe('Server Action failed')

        const decodeHostileRuntime = createRuntime({
            decodeReply: async () => {
                throw {
                    get name(): string {
                        throw new Error('decode name getter exploded')
                    },
                    get message(): string {
                        throw new Error('decode message getter exploded')
                    },
                }
            },
        })
        const decodeHostile = await executeRscAction(
            createRequest(),
            'id',
            null,
            { runtime: decodeHostileRuntime, secure }
        )
        expect(decodeHostile.actionStatus).toBe(400)
        expect(decodeHostile.returnValue?.ok).toBe(false)
        expect(decodeHostile.returnValue?.data).toBeInstanceOf(Error)
        expect((decodeHostile.returnValue?.data as Error).message).toBe('Server Action failed')
    })

    it('handles action results that are responses, redirects, large payload errors and throwables', async () => {
        const createRequest = () => new Request('https://app.test/actions.rsc', { method: 'POST', body: '[]' })
        const redirectRuntime = createRuntime({
            loadServerAction: async () => async () => new Response(null, {
                status: 303,
                headers: { Location: '/done' },
            }),
        })
        const redirected = await executeRscAction(createRequest(), 'id', null, { runtime: redirectRuntime, secure })
        expect(redirected.response?.status).toBe(200)
        expect(redirected.response?.headers.get('x-hedhop-redirect')).toBe('/done')

        const responseRuntime = createRuntime({
            loadServerAction: async () => async () => Response.json({ ok: true }, { status: 202 }),
        })
        const responded = await executeRscAction(createRequest(), 'id', null, { runtime: responseRuntime, secure })
        expect(responded.response?.status).toBe(202)

        const disallowedRuntime = createRuntime({
            loadServerAction: async () => async () => {
                throw new ActionNotAllowedError()
            },
        })
        expect((await executeRscAction(createRequest(), 'id', null, { runtime: disallowedRuntime, secure })).response?.status)
            .toBe(404)

        const largeRuntime = createRuntime({
            loadServerAction: async () => async () => {
                throw { status: 413 }
            },
        })
        expect((await executeRscAction(createRequest(), 'id', null, { runtime: largeRuntime, secure })).response?.status)
            .toBe(413)

        const failingRuntime = createRuntime({
            loadServerAction: async () => async () => {
                throw new Error('boom')
            },
        })
        const failed = await executeRscAction(createRequest(), 'id', null, { runtime: failingRuntime, secure })
        expect(failed.returnValue).toMatchObject({ ok: false })
        expect(failed.actionStatus).toBeUndefined()
    })
})

describe('executeProgressiveAction', () => {
    const form = new FormData()
    form.append('field', 'value')

    it('returns form state for values, HTML redirects for responses and 500 on failures', async () => {
        const decodeFormState = vi.fn(async () => ({ $ACTION_KEY: 'k' }) as never)
        const runtime = createRuntime({ decodeFormState })
        const success = await executeProgressiveAction(form, null, { runtime, secure })
        expect(success.formState).toEqual({ $ACTION_KEY: 'k' })

        const redirectRuntime = createRuntime({
            decodeAction: async () => async () => new Response(null, {
                status: 302,
                headers: { Location: '/target' },
            }),
        })
        const redirect = await executeProgressiveAction(form, null, { runtime: redirectRuntime, secure })
        expect(redirect.response?.status).toBe(302)
        expect(redirect.response?.headers.get('location')).toBe('/target')

        const disallowedRuntime = createRuntime({
            decodeAction: async (_body, extra) => {
                extra.onServerReference({ id: 'secret', name: 'run' })
                return async () => 'ok'
            },
        })
        expect((await executeProgressiveAction(form, new Set(['known#run']), { runtime: disallowedRuntime, secure })).response?.status)
            .toBe(404)

        const largeRuntime = createRuntime({
            decodeAction: async () => {
                throw { statusCode: 413 }
            },
        })
        expect((await executeProgressiveAction(form, null, { runtime: largeRuntime, secure })).response?.status)
            .toBe(413)

        const failingRuntime = createRuntime({
            decodeAction: async () => async () => {
                throw new Error('boom')
            },
        })
        expect((await executeProgressiveAction(form, null, { runtime: failingRuntime, secure })).response?.status)
            .toBe(500)
    })
})

describe('handleServerActions', () => {
    const baseOptions = {
        request: new Request('https://app.test/actions.rsc', { method: 'POST', body: '[]' }),
        isRscRequest: true,
        actionId: 'action-id',
        progressiveForm: undefined,
        allowedActions: null,
        manifest,
        prod: true,
        runtime: createRuntime(),
        secure,
    }

    it('rejects missing manifests in production before reachability checks', async () => {
        const outcome = await handleServerActions({ ...baseOptions, manifest: null })
        expect(outcome.response?.status).toBe(500)
        expect(await outcome.response?.text()).toBe('Server Action manifest unavailable')
    })

    it('runs manifest checks before action dispatch in dev and rejects unreachable actions', async () => {
        const devOutcome = await handleServerActions({ ...baseOptions, manifest: null, prod: false })
        expect(devOutcome.returnValue).toEqual({ ok: true, data: 'ok' })

        const blocked = await handleServerActions({ ...baseOptions, allowedActions: new Set(['other#run']) })
        expect(blocked.response?.status).toBe(404)
    })

    it('dispatches progressive actions when there is no RSC action id', async () => {
        const form = new FormData()
        form.append('$ACTION_ID_x', '')
        const outcome = await handleServerActions({
            ...baseOptions,
            request: new Request('https://app.test/actions', { method: 'POST', body: form }),
            isRscRequest: false,
            actionId: undefined,
            progressiveForm: form,
        })
        expect(outcome.formState).toBeUndefined()
        expect(outcome.response).toBeUndefined()
    })

    it('returns an empty outcome for non-action requests', async () => {
        const outcome = await handleServerActions({
            ...baseOptions,
            request: new Request('https://app.test/page'),
            isRscRequest: false,
            actionId: undefined,
        })
        expect(outcome).toEqual({})
    })
})
