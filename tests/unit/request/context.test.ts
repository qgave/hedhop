import { AsyncLocalStorage } from 'node:async_hooks'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
    getPageConfig,
    getRequest,
    getRouteComponent,
    getRouteNonce,
    requestContext,
    setContextStorage,
} from '../../../src/request/context'

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
    let resolve = (): void => {}
    const promise = new Promise<void>((res) => {
        resolve = res
    })
    return { promise, resolve }
}

describe('requestContext', () => {
    beforeAll(() => {
        setContextStorage(new AsyncLocalStorage())
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    afterAll(() => {
        setContextStorage({ getStore: () => undefined, run: (_, callback) => callback() })
    })

    it('exposes the active request, config, params and nonce', () => {
        const request = new Request('https://app.test/about')
        const result = requestContext.run(
            { request, config: { meta: { title: 'About' } }, params: { id: '42' }, nonce: 'n-1' },
            () => ({
                request: getRequest(),
                config: getPageConfig(),
                params: requestContext.getStore()?.params,
                nonce: getRouteNonce(),
            })
        )

        expect(result.request).toBe(request)
        expect(result.config.meta?.title).toBe('About')
        expect(result.params).toEqual({ id: '42' })
        expect(result.nonce).toBe('n-1')
    })

    it('isolates overlapping runs', async () => {
        const gateA = deferred()
        const gateB = deferred()
        const enteredA = deferred()
        const enteredB = deferred()

        const run = (id: string, gate: { promise: Promise<void> }, entered: { resolve: () => void }) =>
            requestContext.run(
                { request: new Request(`https://app.test/${id}`), config: {}, params: { id } },
                async () => {
                    entered.resolve()
                    await gate.promise
                    return requestContext.getStore()?.params?.id
                }
            )

        const promiseA = run('a', gateA, enteredA)
        const promiseB = run('b', gateB, enteredB)
        await Promise.all([enteredA.promise, enteredB.promise])

        gateB.resolve()
        await expect(promiseB).resolves.toBe('b')

        gateA.resolve()
        await expect(promiseA).resolves.toBe('a')
    })

    it('throws when accessed outside a request', () => {
        expect(() => getRequest()).toThrow('[Hedhop] No active request context')
        expect(getPageConfig()).toEqual({})
        expect(requestContext.getStore()?.params).toBeUndefined()
        expect(getRouteNonce()).toBeUndefined()
        expect(getRouteComponent()).toBeNull()
    })

    it('returns the route component inside a request and null outside', () => {
        const component = { type: 'component' }
        const request = new Request('https://app.test/component')
        const inside = requestContext.run(
            { request, config: {}, component: component as never },
            () => getRouteComponent()
        )
        expect(inside).toBe(component)
        expect(getRouteComponent()).toBeNull()
    })

    it('reports getRequest as server-only when window is defined and no request is active', () => {
        vi.stubGlobal('window', {})
        expect(() => getRequest()).toThrow('[Hedhop] getRequest() is server-only')
    })
})

describe('requestContext default noop storage', () => {
    afterEach(() => {
        vi.resetModules()
    })

    it('falls back to a noop storage when no context storage was configured', async () => {
        vi.resetModules()
        const fresh = await import('../../../src/request/context')
        const request = new Request('https://app.test/noop')

        expect(fresh.getPageConfig()).toEqual({})
        expect(fresh.getRouteComponent()).toBeNull()
        expect(fresh.getRouteNonce()).toBeUndefined()
        expect(fresh.requestContext.getStore()).toBeUndefined()
        expect(() => fresh.requestContext.run({ request, config: {} }, () => fresh.getRequest()))
            .toThrow('[Hedhop] No active request context')
        expect(fresh.requestContext.run({ request, config: {} }, () => 'ran')).toBe('ran')
    })
})
