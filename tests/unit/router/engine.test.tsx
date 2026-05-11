import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createRouter, initRouter, matchRoute, setModuleLoader } from '../../../src/router/engine'
import { layout, route } from '../../../src/router/define'
import { stripBasePath } from '../../../src/router/path'
import { HttpError } from '../../../src/shared/errors/http'
import type { Middleware, PageModule, RouterConfig } from '../../../src/types'

const Page = () => null

async function loadPage(path: string): Promise<PageModule> {
    if (!path.startsWith('pages/')) throw new Error(`Unexpected module: ${path}`)
    return { default: Page }
}

const demoModules = [
    '/src/pages/demo/index.tsx',
    '/src/pages/demo2/index.tsx',
]

describe('HedhopRouter', () => {
    it('matches a normal page', async () => {
        const router = createRouter(
            { routes: [route('/hello').page('pages/hello')] },
            loadPage,
            []
        )

        const result = await router.match('/hello')
        expect(result.pagePath).toBe('pages/hello')
    })

    it('returns a real 404 result for unknown paths', async () => {
        const router = createRouter({ routes: [] }, loadPage, [])
        const result = await router.match('/missing')
        expect(result.status).toBe(404)
    })

    it('mounts a directory without matching sibling directories', async () => {
        const router = createRouter(
            { routes: [route('/docs').mount('pages/demo')] },
            loadPage,
            demoModules
        )

        const mounted = await router.match('/docs')
        expect(mounted.status).toBeUndefined()
        expect(mounted.pagePath).toBe('pages/demo/index')

        const sibling = await router.match('/docs2')
        expect(sibling.status).toBe(404)
    })

    it('lets the global router receive mounted modules', async () => {
        setModuleLoader(loadPage)
        initRouter({ routes: [route('/docs').mount('pages/demo')] }, demoModules)

        const result = await matchRoute('/docs')
        expect(result.status).toBeUndefined()
        expect(result.pagePath).toBe('pages/demo/index')
    })
})

describe('HedhopRouter redirects and errors', () => {
    it('returns a redirect from page config with a default 302 status', async () => {
        const loader = async (): Promise<PageModule> => ({
            default: Page,
            config: { redirect: '/login' },
        })
        const router = createRouter({ routes: [route('/private').page('pages/private')] }, loader, [])

        const result = await router.match('/private')
        expect(result.redirect).toEqual({ path: '/login', status: 302 })
        expect(result.status).toBeUndefined()
    })

    it('honours redirectStatus from page config', async () => {
        const loader = async (): Promise<PageModule> => ({
            default: Page,
            config: { redirect: '/new', redirectStatus: 308 },
        })
        const router = createRouter({ routes: [route('/old').page('pages/old')] }, loader, [])

        const result = await router.match('/old')
        expect(result.redirect).toEqual({ path: '/new', status: 308 })
    })

    it('turns middleware redirects into a redirect result', async () => {
        const redirect: Middleware = () => ({ type: 'redirect', path: '/login', status: 307 })
        const router = createRouter(
            { routes: [route('/admin').middleware(redirect).page('pages/admin')] },
            loadPage,
            []
        )

        const result = await router.match('/admin')
        expect(result.status).toBe(307)
        expect(result.redirect).toEqual({ path: '/login', status: 307, headers: undefined })
    })

    it('rewrites to another route once', async () => {
        const rewrite: Middleware = () => ({ type: 'rewrite', path: '/hello' })
        const router = createRouter(
            {
                routes: [
                    route('/alias').middleware(rewrite).page('pages/alias'),
                    route('/hello').page('pages/hello'),
                ],
            },
            loadPage,
            []
        )

        const result = await router.match('/alias')
        expect(result.pagePath).toBe('pages/hello')
    })

    it('stops recursive middleware rewrites with 508 Loop Detected', async () => {
        const loop: Middleware = () => ({ type: 'rewrite', path: '/loop' })
        const router = createRouter(
            { routes: [route('/loop').middleware(loop).page('pages/loop')] },
            loadPage,
            []
        )

        const result = await router.match('/loop')
        expect(result.status).toBe(508)
        expect(await result.response?.text()).toBe('Loop Detected')
    })

    it('returns middleware error responses', async () => {
        const deny: Middleware = () => ({ type: 'error', status: 403, body: 'Forbidden' })
        const router = createRouter(
            { routes: [route('/admin').middleware(deny).page('pages/admin')] },
            loadPage,
            []
        )

        const result = await router.match('/admin')
        expect(result.status).toBe(403)
        expect(await result.response?.text()).toBe('Forbidden')
    })

    it('uses the custom 404 page', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/404') {
                return { default: Page, config: { meta: { title: 'Custom missing' } } }
            }
            return loadPage(path)
        }
        const router = createRouter({ routes: [], notFound: 'pages/404' }, loader, [])

        const result = await router.match('/missing')
        expect(result.status).toBe(404)
        expect(result.config.meta?.title).toBe('Custom missing')
    })

    it('uses the custom 500 page when a page or API module throws', async () => {
        const ErrorPage = () => <main>custom-500-marker</main>
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/500') {
                return { default: ErrorPage, config: { meta: { title: 'Custom 500' } } }
            }
            throw new Error('boom')
        }
        const router = createRouter(
            { routes: [route('/broken').page('pages/broken')], error: 'pages/500' },
            loader,
            []
        )

        const result = await router.match('/broken', { request: new Request('https://app.test/broken') })
        expect(result.status).toBe(500)
        expect(result.response).toBeUndefined()
        expect(result.pagePath).toBe('pages/500')
        expect(result.layoutPaths).toEqual([])
        expect(result.config.meta?.title).toBe('Custom 500')
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('custom-500-marker')
    })

    it('falls back to the error boundary when the custom 500 page fails to load', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/500') throw new Error('missing custom 500 module')
            if (path === 'pages/broken') throw new Error('route exploded')
            return loadPage(path)
        }
        const router = createRouter(
            { routes: [route('/broken').page('pages/broken')], error: 'pages/500' },
            loader,
            []
        )

        const result = await router.match('/broken')
        expect(result.status).toBe(500)
        expect(result.response).toBeUndefined()
        expect(result.pagePath).toBeUndefined()
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('route exploded')
    })

    it('falls back to the error boundary when the custom 500 page has no default component', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/500') return {} as PageModule
            if (path === 'pages/broken') throw new Error('route exploded')
            return loadPage(path)
        }
        const router = createRouter(
            { routes: [route('/broken').page('pages/broken')], error: 'pages/500' },
            loader,
            []
        )

        const result = await router.match('/broken')
        expect(result.status).toBe(500)
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('route exploded')
    })

    it('returns a controlled 500 when a page or layout module has no default component', async () => {
        const pageLoader = async (): Promise<PageModule> => ({}) as PageModule
        const pageRouter = createRouter(
            { routes: [route('/broken').page('pages/broken')] },
            pageLoader,
            []
        )
        const pageResult = await pageRouter.match('/broken')
        expect(pageResult.status).toBe(500)
        expect(pageResult.pagePath).toBeUndefined()
        expect(renderToStaticMarkup(pageResult.component as ReactElement)).toContain('Error')

        const layoutLoader = async (path: string): Promise<PageModule> => {
            if (path.startsWith('layouts/')) return {} as PageModule
            return { default: Page }
        }
        const layoutRouter = createRouter(
            { routes: [layout('layouts/empty').children([route('/broken').page('pages/broken')])] },
            layoutLoader,
            []
        )
        const layoutResult = await layoutRouter.match('/broken')
        expect(layoutResult.status).toBe(500)
        expect(layoutResult.pagePath).toBeUndefined()
        expect(renderToStaticMarkup(layoutResult.component as ReactElement)).toContain('Error')
    })
})

describe('HedhopRouter API routes', () => {
    const loader = async (path: string): Promise<PageModule & Record<string, unknown>> => {
        if (path === 'pages/api') {
            return {
                default: Page,
                POST: async () => new Response('created', { status: 201 }),
            } as PageModule & Record<string, unknown>
        }
        if (path === 'pages/endpoint') {
            return {
                GET: async () => Response.json({ ok: true }),
            } as unknown as PageModule & Record<string, unknown>
        }
        return loadPage(path) as Promise<PageModule & Record<string, unknown>>
    }

    it('dispatches non-GET handlers even when the page has a component', async () => {
        const router = createRouter({ routes: [route('/api').page('pages/api')] }, loader, [])
        const result = await router.match('/api', {
            request: new Request('https://app.test/api', { method: 'POST' }),
        })

        expect(result.status).toBe(201)
        expect(await result.response?.text()).toBe('created')
    })

    it('renders the page for GET when a default component exists', async () => {
        const router = createRouter({ routes: [route('/api').page('pages/api')] }, loader, [])
        const result = await router.match('/api', {
            request: new Request('https://app.test/api'),
        })

        expect(result.response).toBeUndefined()
        expect(result.pagePath).toBe('pages/api')
    })

    it('treats GET as an API route when the module is API-only', async () => {
        const router = createRouter({ routes: [route('/endpoint').page('pages/endpoint')] }, loader, [])
        const result = await router.match('/endpoint', {
            request: new Request('https://app.test/endpoint'),
        })

        expect(result.status).toBe(200)
        expect(await result.response?.json()).toEqual({ ok: true })
    })

    it('returns 405 with an Allow header when the method has no handler', async () => {
        const router = createRouter({ routes: [route('/api').page('pages/api')] }, loader, [])
        const result = await router.match('/api', {
            request: new Request('https://app.test/api', { method: 'PUT' }),
        })

        expect(result.status).toBe(405)
        expect(new Headers(result.headers).get('Allow')).toBe('GET, HEAD, POST')
        expect(result.response?.headers.get('Allow')).toBe('GET, HEAD, POST')
        expect(await result.response?.text()).toBe('Method Not Allowed')
    })

    it('resolves a progressive POST form in a single match without repeating middleware or loader', async () => {
        const middleware = vi.fn<Middleware>(() => ({ type: 'next' }))
        const loader = vi.fn(loadPage)
        const form = new FormData()
        form.append('$ACTION_ID_test', '')
        const request = new Request('https://app.test/page', { method: 'POST' })
        const resolveProgressiveForm = vi.fn(async () => form)
        const router = createRouter(
            { routes: [route('/page').middleware(middleware).page('pages/page')] },
            loader,
            []
        )

        const result = await router.match('/page', { request, resolveProgressiveForm })

        expect(result.pagePath).toBe('pages/page')
        expect(result.status).toBeUndefined()
        expect(resolveProgressiveForm).toHaveBeenCalledTimes(1)
        expect(middleware).toHaveBeenCalledTimes(1)
        expect(loader).toHaveBeenCalledTimes(1)
    })

    it('does not resolve progressive forms for middleware 405 responses', async () => {
        const middleware: Middleware = () => ({ type: 'error', status: 405, body: 'Denied' })
        const form = new FormData()
        form.append('$ACTION_ID_test', '')
        const resolveProgressiveForm = vi.fn(async () => form)
        const router = createRouter(
            { routes: [route('/page').middleware(middleware).page('pages/page')] },
            loadPage,
            []
        )

        const result = await router.match('/page', {
            request: new Request('https://app.test/page', { method: 'POST' }),
            resolveProgressiveForm,
        })

        expect(result.status).toBe(405)
        expect(await result.response?.text()).toBe('Denied')
        expect(resolveProgressiveForm).not.toHaveBeenCalled()
    })

    it('returns 405 with a coherent Allow header for API-only modules without GET or HEAD', async () => {
        const apiOnlyLoader = async (): Promise<PageModule & Record<string, unknown>> =>
            ({
                POST: async () => new Response('created', { status: 201 }),
            }) as unknown as PageModule & Record<string, unknown>
        const router = createRouter(
            { routes: [route('/endpoint').page('pages/endpoint')] },
            apiOnlyLoader as unknown as (path: string) => Promise<PageModule>,
            []
        )

        for (const method of ['GET', 'HEAD']) {
            const result = await router.match('/endpoint', {
                request: new Request('https://app.test/endpoint', { method }),
            })
            expect(result.status).toBe(405)
            expect(new Headers(result.headers).get('Allow')).toBe('POST')
            expect(result.response?.status).toBe(405)
            expect(result.response?.headers.get('Allow')).toBe('POST')
            expect(await result.response?.text()).toBe('Method Not Allowed')
        }
    })

    it('shows generic API error details only when debug is enabled', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
        const failingLoader = async (): Promise<PageModule & Record<string, unknown>> =>
            ({
                POST: async () => {
                    throw new Error('api secret detail')
                },
            }) as unknown as PageModule & Record<string, unknown>
        try {
            const debugRouter = createRouter(
                { routes: [route('/api').page('pages/api')], debug: true },
                failingLoader as unknown as (path: string) => Promise<PageModule>,
                []
            )
            const debugResult = await debugRouter.match('/api', {
                request: new Request('https://app.test/api', { method: 'POST' }),
            })
            expect(debugResult.status).toBe(500)
            expect(await debugResult.response?.text()).toBe('api secret detail')

            const safeRouter = createRouter(
                { routes: [route('/api').page('pages/api')], debug: false },
                failingLoader as unknown as (path: string) => Promise<PageModule>,
                []
            )
            const safeResult = await safeRouter.match('/api', {
                request: new Request('https://app.test/api', { method: 'POST' }),
            })
            expect(safeResult.status).toBe(500)
            expect(await safeResult.response?.text()).toBe('Internal Server Error')
        } finally {
            consoleError.mockRestore()
            consoleLog.mockRestore()
        }
    })
})

describe('HedhopRouter API middleware and config gates', () => {
    const apiLoader = (post: () => Promise<Response>, extra: Partial<PageModule> = {}) =>
        async (path: string): Promise<PageModule & Record<string, unknown>> => {
            if (path === 'pages/api') {
                return { default: Page, POST: post, ...extra } as PageModule & Record<string, unknown>
            }
            return loadPage(path) as Promise<PageModule & Record<string, unknown>>
        }

    it('runs route middleware before API handlers and skips the handler on 401', async () => {
        const post = vi.fn(async () => new Response('created', { status: 201 }))
        let loaded = 0
        const loader = async (path: string) => {
            loaded++
            return apiLoader(post)(path)
        }
        const deny: Middleware = () => ({ type: 'error', status: 401, body: 'Unauthorized' })
        const router = createRouter(
            { routes: [route('/api').middleware(deny).page('pages/api')] },
            loader,
            []
        )

        const result = await router.match('/api', {
            request: new Request('https://app.test/api', { method: 'POST' }),
        })
        expect(result.status).toBe(401)
        expect(await result.response?.text()).toBe('Unauthorized')
        expect(post).not.toHaveBeenCalled()
        expect(loaded).toBe(0)
    })

    it('applies middleware redirects and HttpErrors to API requests', async () => {
        const post = vi.fn(async () => new Response('created', { status: 201 }))
        const redirect: Middleware = () => ({ type: 'redirect', path: '/login', status: 307 })
        const redirectRouter = createRouter(
            { routes: [route('/api').middleware(redirect).page('pages/api')] },
            apiLoader(post),
            []
        )
        const redirected = await redirectRouter.match('/api', {
            request: new Request('https://app.test/api', { method: 'POST' }),
        })
        expect(redirected.redirect).toEqual({ path: '/login', status: 307, headers: undefined })

        const deny: Middleware = () => {
            throw new HttpError('hidden detail', 403, 'Forbidden')
        }
        const errorRouter = createRouter(
            { routes: [route('/api').middleware(deny).page('pages/api')] },
            apiLoader(post),
            []
        )
        const denied = await errorRouter.match('/api', {
            request: new Request('https://app.test/api', { method: 'POST' }),
        })
        expect(denied.status).toBe(403)
        expect(denied.response?.status).toBe(403)
        expect(denied.response?.statusText).toBe('Forbidden')
        expect(post).not.toHaveBeenCalled()
    })

    it('honours page config redirect gates before API dispatch', async () => {
        const post = vi.fn(async () => new Response('created', { status: 201 }))
        const loader = apiLoader(post, {
            config: ({ request }) => request?.headers.get('authorization') ? {} : { redirect: '/login' },
        })
        const router = createRouter({ routes: [route('/api').page('pages/api')] }, loader, [])

        const denied = await router.match('/api', {
            request: new Request('https://app.test/api', { method: 'POST' }),
        })
        expect(denied.redirect).toEqual({ path: '/login', status: 302 })
        expect(post).not.toHaveBeenCalled()

        const allowed = await router.match('/api', {
            request: new Request('https://app.test/api', {
                method: 'POST',
                headers: { authorization: 'Bearer token' },
            }),
        })
        expect(allowed.status).toBe(201)
        expect(post).toHaveBeenCalledTimes(1)
    })
})

describe('HedhopRouter path and error hardening', () => {
    it('keeps param names distinct across overlapping routes', async () => {
        const loader = async (): Promise<PageModule> => ({ default: Page })
        const router = createRouter(
            {
                routes: [
                    route('/users/:id').page('pages/user'),
                    route('/users/:userId/settings').page('pages/settings'),
                ],
            },
            loader,
            []
        )

        const user = await router.match('/users/42')
        expect(user.params).toEqual({ id: '42' })
        const settings = await router.match('/users/42/settings')
        expect(settings.params).toEqual({ userId: '42' })
        expect(settings.pagePath).toBe('pages/settings')
    })

    it('strips base prefixes only on segment boundaries', async () => {
        expect(stripBasePath('/app/users', '/app')).toBe('/users')
        expect(stripBasePath('/app', '/app')).toBe('/')
        expect(stripBasePath('/application', '/app')).toBe('/application')

        const storage = globalThis as { __HEDHOP_BASE__?: string }
        const previous = storage.__HEDHOP_BASE__
        storage.__HEDHOP_BASE__ = '/app'
        try {
            const router = createRouter(
                {
                    routes: [
                        route('/lication').page('pages/lication'),
                        route('/users').page('pages/users'),
                    ],
                },
                loadPage,
                []
            )
            expect((await router.match('/app/users')).pagePath).toBe('pages/users')
            expect((await router.match('/users/')).pagePath).toBe('pages/users')
            expect((await router.match('/application')).status).toBe(404)
        } finally {
            if (previous === undefined) delete storage.__HEDHOP_BASE__
            else storage.__HEDHOP_BASE__ = previous
        }
    })

    it('rejects unsafe redirect targets from page config and middleware', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/bad') return { default: Page, config: { redirect: '//evil.test' } }
            return loadPage(path)
        }
        const badConfig = createRouter({ routes: [route('/bad').page('pages/bad')] }, loader, [])
        const configResult = await badConfig.match('/bad')
        expect(configResult.redirect).toBeUndefined()
        expect(configResult.status).toBe(400)

        const badTargets: Middleware[] = [
            () => ({ type: 'redirect', path: '//evil.test' }),
            () => ({ type: 'redirect', path: '/\\evil.test' }),
            () => ({ type: 'redirect', path: '/ok\r\nX-Injected: 1' }),
        ]
        for (const middleware of badTargets) {
            const router = createRouter(
                { routes: [route('/mw').middleware(middleware).page('pages/mw')] },
                loadPage,
                []
            )
            const result = await router.match('/mw')
            expect(result.redirect).toBeUndefined()
            expect(result.status).toBe(400)
        }
    })

    it('redacts error details in production unless debug or an HttpError status is set', async () => {
        const secret = 'super-secret-database-password'
        const loader = async (): Promise<PageModule> => {
            throw new Error(secret)
        }
        const previous = process.env.NODE_ENV
        process.env.NODE_ENV = 'production'
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
        try {
            const router = createRouter({ routes: [route('/boom').page('pages/boom')] }, loader, [])
            const result = await router.match('/boom')
            expect(result.status).toBe(500)
            const html = renderToStaticMarkup(result.component as ReactElement)
            expect(html).not.toContain(secret)
            expect(html).toContain('Internal Server Error')

            const debugRouter = createRouter(
                { routes: [route('/boom').page('pages/boom')], debug: true },
                loader,
                []
            )
            const debugResult = await debugRouter.match('/boom')
            expect(renderToStaticMarkup(debugResult.component as ReactElement)).toContain(secret)

            const httpRouter = createRouter({ routes: [route('/boom').page('pages/boom')] }, async () => {
                throw new HttpError(secret, 403, 'Forbidden')
            }, [])
            const httpResult = await httpRouter.match('/boom')
            expect(httpResult.status).toBe(403)
            const httpHtml = renderToStaticMarkup(httpResult.component as ReactElement)
            expect(httpHtml).toContain('403 Forbidden')
            expect(httpHtml).not.toContain(secret)
            expect(httpHtml).toContain('Forbidden')
        } finally {
            consoleError.mockRestore()
            consoleLog.mockRestore()
            if (previous === undefined) delete process.env.NODE_ENV
            else process.env.NODE_ENV = previous
        }
    })

    it('maps API HttpErrors and redacts production handler errors', async () => {
        const loader = async (path: string): Promise<PageModule & Record<string, unknown>> => {
            if (path === 'pages/api403') {
                return {
                    POST: async () => { throw new HttpError('hidden api detail', 403, 'Forbidden') },
                } as unknown as PageModule & Record<string, unknown>
            }
            if (path === 'pages/api500') {
                return {
                    POST: async () => { throw new Error('secret api detail') },
                } as unknown as PageModule & Record<string, unknown>
            }
            return loadPage(path) as Promise<PageModule & Record<string, unknown>>
        }
        const routes: RouterConfig['routes'] = [
            route('/api403').page('pages/api403'),
            route('/api500').page('pages/api500'),
        ]
        const router = createRouter({ routes }, loader, [])
        const post = (path: string) => router.match(path, {
            request: new Request(`https://app.test${path}`, { method: 'POST' }),
        })

        const forbidden = await post('/api403')
        expect(forbidden.status).toBe(403)
        expect(forbidden.response?.status).toBe(403)
        expect(forbidden.response?.statusText).toBe('Forbidden')

        const previous = process.env.NODE_ENV
        process.env.NODE_ENV = 'production'
        try {
            const prodForbidden = await post('/api403')
            expect(prodForbidden.status).toBe(403)
            expect(prodForbidden.response?.statusText).toBe('Forbidden')
            const prodForbiddenText = await prodForbidden.response?.text()
            expect(prodForbiddenText).toBe('Forbidden')
            expect(prodForbiddenText).not.toContain('hidden api detail')

            const internal = await post('/api500')
            expect(internal.status).toBe(500)
            const internalText = await internal.response?.text()
            expect(internalText).toBe('Internal Server Error')
            expect(internalText).not.toContain('secret api detail')
        } finally {
            if (previous === undefined) delete process.env.NODE_ENV
            else process.env.NODE_ENV = previous
        }
    })

    it('returns 500 when a layout fails to load', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'layouts/app') throw new Error('layout load failed')
            if (path === 'pages/broken') return { default: Page }
            return loadPage(path)
        }
        const router = createRouter(
            { routes: [layout('layouts/app').children([route('/broken').page('pages/broken')])] },
            loader,
            []
        )

        const result = await router.match('/broken')
        expect(result.status).toBe(500)
        expect(result.component).toBeTruthy()
        expect(result.pagePath).toBeUndefined()
    })
})
