import { isValidElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Router, layout, route } from '../../../src/router/define'
import type { Middleware, PageModule } from '../../../src/types'

const middleware: Middleware = () => ({ type: 'next' })
const Page = () => null
const loader = async (): Promise<PageModule> => ({ default: Page })

describe('route builders', () => {
    it('normalizes page references', () => {
        expect(route('/about').page('@/pages/about')).toEqual({
            path: '/about',
            page: 'pages/about',
        })
    })

    it('normalizes mount references', () => {
        expect(route('/demo').mount('/pages/demo')).toEqual({
            path: '/demo',
            mount: 'pages/demo',
        })
    })

    it('carries suspense and middleware into the route', () => {
        expect(route('/private').suspense(false).middleware(middleware).page('pages/private')).toEqual({
            path: '/private',
            page: 'pages/private',
            suspense: false,
            middleware: [middleware],
        })
    })

    it('builds layout children', () => {
        const child = route('/').page('pages/home')
        expect(layout('@/layouts/app').children([child])).toEqual({
            layout: 'layouts/app',
            children: [child],
        })
    })
})

describe('Router', () => {
    it('rejects matching before init and reports readiness', async () => {
        const router = new Router().map(route('/hello').page('pages/hello'))
        expect(router.ready).toBe(false)
        await expect(router.match('/hello')).rejects.toThrow('Router used before init')

        router.init(loader, [])
        expect(router.ready).toBe(true)
        expect((await router.match('/hello')).pagePath).toBe('pages/hello')
    })

    it('exposes error, notFound and debug through toConfig and getConfig', () => {
        const router = new Router()
            .map(route('/hello').page('pages/hello'))
            .notFound('@/pages/404')
            .error('/pages/500')
            .debug()

        const config = router.toConfig()
        expect(config).toEqual({
            routes: [{ path: '/hello', page: 'pages/hello' }],
            notFound: 'pages/404',
            error: 'pages/500',
            debug: true,
        })
        expect(router.getConfig()).toEqual(config)
        expect(router.debug(false).getConfig().debug).toBe(false)
    })

    it('re-initializes by replacing the engine without duplicating routes or leaking prior loader state', async () => {
        const FirstPage = () => null
        const SecondPage = () => null
        const firstLoader = vi.fn(async (path: string): Promise<PageModule> => {
            if (path === 'pages/hello') return { default: FirstPage }
            return { default: Page }
        })
        const secondLoader = vi.fn(async (path: string): Promise<PageModule> => {
            if (path === 'pages/hello') return { default: SecondPage }
            return { default: Page }
        })
        const router = new Router()
            .map(route('/hello').page('pages/hello'))
            .map(route('/docs').mount('pages/docs'))

        router.init(firstLoader, ['/src/pages/docs/index.tsx'])
        const firstMatch = await router.match('/hello')
        expect(firstMatch.pagePath).toBe('pages/hello')
        expect(isValidElement(firstMatch.component) && firstMatch.component.type === FirstPage).toBe(true)
        expect((await router.match('/docs')).pagePath).toBe('pages/docs/index')
        expect(firstLoader).toHaveBeenCalledWith('pages/hello')
        firstLoader.mockClear()

        router.init(secondLoader, [])
        const secondMatch = await router.match('/hello')
        expect(secondMatch.pagePath).toBe('pages/hello')
        expect(isValidElement(secondMatch.component) && secondMatch.component.type === SecondPage).toBe(true)
        expect(isValidElement(secondMatch.component) && secondMatch.component.type === FirstPage).toBe(false)
        expect(firstLoader).not.toHaveBeenCalled()
        expect(secondLoader).toHaveBeenCalledWith('pages/hello')
        expect((await router.match('/docs')).status).toBe(404)
        expect(router.toConfig().routes).toHaveLength(2)
    })

    it('characterizes debug initialization logging per init call', async () => {
        const router = new Router().map(route('/hello').page('pages/hello')).debug(true)
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        try {
            router.init(loader, [])
            router.init(loader, [])
            const routeLogs = log.mock.calls
                .map(([message]) => String(message))
                .filter((message) => message.includes('[Hedhop Router] Routes:'))
            expect(routeLogs).toHaveLength(2)
            expect(routeLogs.every((message) => message.includes('Routes: 1,'))).toBe(true)
        } finally {
            log.mockRestore()
        }
    })
})

describe('global router guards', () => {
    it('requires a module loader before initRouter and initRouter before matchRoute', async () => {
        vi.resetModules()
        const engine = await import('../../../src/router/engine')

        expect(engine.getRouterConfig()).toBeNull()
        expect(() => engine.initRouter({ routes: [] })).toThrow('setModuleLoader required before initRouter')
        await expect(engine.matchRoute('/hello')).rejects.toThrow('initRouter required before matchRoute')

        engine.setModuleLoader(loader)
        engine.initRouter({ routes: [route('/hello').page('pages/hello')] })
        expect(engine.getRouterConfig()?.routes).toHaveLength(1)
        expect((await engine.matchRoute('/hello')).pagePath).toBe('pages/hello')
    })
})
