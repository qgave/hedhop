import { Suspense, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createRouter, getRouterConfig, initRouter, matchRoute, setModuleLoader } from '../../../src/router/engine'
import { layout, route } from '../../../src/router/define'
import { HttpError } from '../../../src/shared/errors/http'
import type { Middleware, MiddlewareContext, PageModule, Route, RouterConfig } from '../../../src/types'

const Page = () => null

const loadPage = async (path: string): Promise<PageModule> => {
    if (!path.startsWith('pages/')) throw new Error(`Unexpected module: ${path}`)
    return { default: Page }
}

const Layout = ({ children }: { children: ReactNode }) => <div>{children}</div>

const loaderWithLayouts = async (path: string): Promise<PageModule> => {
    if (path.startsWith('layouts/')) return { default: Layout as PageModule['default'] }
    return loadPage(path)
}

type CompatConfig = RouterConfig & {
    base?: string
    trailingSlash?: boolean | 'remove' | 'add' | 'preserve'
    routing?: { base?: string; trailingSlash?: boolean | 'remove' | 'add' | 'preserve' }
}

const createCompatRouter = (
    config: CompatConfig,
    loader: (path: string) => Promise<PageModule> = loadPage,
    availableModules: string[] = []
) => createRouter(config as RouterConfig, loader, availableModules)

const observeSanitizedPathname = async (
    config: Omit<CompatConfig, 'routes'>,
    rawPath: string
): Promise<string> => {
    let seen = ''
    const capture: Middleware = (ctx) => {
        seen = ctx.pathname
        return { type: 'next' }
    }
    const router = createCompatRouter({
        ...config,
        routes: [route('/users').middleware(capture).page('pages/users')],
    })
    const result = await router.match(rawPath)
    expect(result.pagePath).toBe('pages/users')
    return seen
}

async function withGlobal<T>(key: string, value: unknown, run: () => Promise<T>): Promise<T> {
    const storage = globalThis as Record<string, unknown>
    const had = Object.prototype.hasOwnProperty.call(storage, key)
    const previous = storage[key]
    storage[key] = value
    try {
        return await run()
    } finally {
        if (had) storage[key] = previous
        else delete storage[key]
    }
}

describe('HedhopRouter config compatibility', () => {
    const routes: Route[] = [route('/users').page('pages/users')]

    it('reads base from config.base, config.routing.base and normalizes it', async () => {
        const direct = createCompatRouter({ routes, base: '/app' })
        expect((await direct.match('/app/users')).pagePath).toBe('pages/users')
        expect((await direct.match('/users')).pagePath).toBe('pages/users')

        const nested = createCompatRouter({ routes, routing: { base: '/v2' } })
        expect((await nested.match('/v2/users')).pagePath).toBe('pages/users')

        const prefixed = createCompatRouter({ routes, base: 'pref' })
        expect((await prefixed.match('/pref/users')).pagePath).toBe('pages/users')
    })

    it('prefers explicit config fields over routing and global fallbacks', async () => {
        await withGlobal('__HEDHOP_BASE__', '/global', async () => {
            const both = createCompatRouter({ routes, base: '/one', routing: { base: '/two' } })
            expect((await both.match('/one/users')).pagePath).toBe('pages/users')
            expect((await both.match('/two/users')).status).toBe(404)

            const routingOnly = createCompatRouter({ routes, routing: { base: '/two' } })
            expect((await routingOnly.match('/two/users')).pagePath).toBe('pages/users')
            expect((await routingOnly.match('/global/users')).status).toBe(404)
        })
    })

    it('applies trailingSlash precedence from config, routing and global fallbacks', async () => {
        expect(await observeSanitizedPathname({}, '/users/')).toBe('/users')
        expect(await observeSanitizedPathname({ trailingSlash: false }, '/users/')).toBe('/users')
        expect(await observeSanitizedPathname({ trailingSlash: 'remove' }, '/users/')).toBe('/users')
        expect(await observeSanitizedPathname({ trailingSlash: true }, '/users/')).toBe('/users/')
        expect(await observeSanitizedPathname({ trailingSlash: 'add' }, '/users/')).toBe('/users/')
        expect(await observeSanitizedPathname({ trailingSlash: 'preserve' }, '/users/')).toBe('/users/')
        expect(await observeSanitizedPathname({ routing: { trailingSlash: 'preserve' } }, '/users/')).toBe('/users/')
        expect(
            await observeSanitizedPathname(
                { trailingSlash: false, routing: { trailingSlash: 'add' } },
                '/users/'
            )
        ).toBe('/users')

        await withGlobal('__HEDHOP_TRAILING_SLASH__', 'add', async () => {
            expect(await observeSanitizedPathname({}, '/users/')).toBe('/users/')
            expect(await observeSanitizedPathname({ routing: { trailingSlash: 'remove' } }, '/users/')).toBe('/users')
        })

        await withGlobal('__HEDHOP_TRAILING_SLASH__', 'remove', async () => {
            expect(await observeSanitizedPathname({}, '/users/')).toBe('/users')
            expect(await observeSanitizedPathname({ routing: { trailingSlash: 'add' } }, '/users/')).toBe('/users/')
        })
    })

    it('still matches routes with trailing slashes under every trailingSlash mode', async () => {
        const userRoutes = [route('/users/:id').page('pages/user')]
        const modes: CompatConfig[] = [
            { routes: userRoutes, trailingSlash: false },
            { routes: userRoutes, trailingSlash: 'remove' },
            { routes: userRoutes, trailingSlash: true },
            { routes: userRoutes, trailingSlash: 'add' },
            { routes: userRoutes, trailingSlash: 'preserve' },
        ]
        for (const mode of modes) {
            const router = createCompatRouter(mode)
            expect((await router.match('/users/42/')).params).toEqual({ id: '42' })
            expect((await router.match('/users/42')).params).toEqual({ id: '42' })
        }
    })

    it('exposes global router guards and config', async () => {
        const router = createCompatRouter({ routes, debug: false })
        expect(router.getConfig().routes).toHaveLength(1)

        setModuleLoader(loadPage)
        initRouter({ routes, debug: false })
        expect(getRouterConfig()?.routes).toHaveLength(1)
        expect((await matchRoute('/users')).pagePath).toBe('pages/users')
    })
})

describe('HedhopRouter route flattening', () => {
    it('flattens nested layouts in outer-to-inner order', async () => {
        const router = createRouter(
            {
                routes: [
                    layout('layouts/outer')
                        .middleware(() => ({ type: 'next' }))
                        .children([
                            layout('layouts/inner').children([
                                route('/').page('pages/home'),
                                route('/about').page('pages/about'),
                            ]),
                        ]),
                ],
            },
            loaderWithLayouts,
            []
        )

        const home = await router.match('/')
        expect(home.pagePath).toBe('pages/home')
        expect(home.layoutPaths).toEqual(['layouts/outer', 'layouts/inner'])

        const about = await router.match('/about')
        expect(about.pagePath).toBe('pages/about')
        expect(about.layoutPaths).toEqual(['layouts/outer', 'layouts/inner'])
    })

    it('inherits layout errorElement and lets a child route override it', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path.startsWith('layouts/')) return { default: Layout as PageModule['default'] }
            if (path === 'pages/boom') throw new Error('page boom')
            return loadPage(path)
        }
        const layoutWithError: Route = {
            layout: 'layouts/root',
            error: <div>outer error boundary</div>,
            children: [route('/boom').page('pages/boom')],
        }
        const router = createRouter({ routes: [layoutWithError] }, loader, [])
        const result = await router.match('/boom')
        expect(result.status).toBe(500)
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('outer error boundary')

        const overridden: Route = {
            layout: 'layouts/root',
            error: <div>outer error boundary</div>,
            children: [
                {
                    path: '/boom',
                    page: 'pages/boom',
                    error: <div>route error boundary</div>,
                },
            ],
        }
        const overriddenRouter = createRouter({ routes: [overridden] }, loader, [])
        const overriddenResult = await overriddenRouter.match('/boom')
        expect(renderToStaticMarkup(overriddenResult.component as ReactElement)).toContain(
            'route error boundary'
        )
    })

    it('inherits suspense through layouts and lets a route override it', async () => {
        const router = createRouter(
            {
                routes: [
                    layout('layouts/root')
                        .suspense(true)
                        .children([
                            route('/inherited').page('pages/inherited'),
                            route('/opt-out').suspense(false).page('pages/opt-out'),
                        ]),
                ],
            },
            loaderWithLayouts,
            []
        )

        const inherited = await router.match('/inherited')
        expect((inherited.component as ReactElement).type).toBe(Layout)
        expect(((inherited.component as ReactElement).props as { children: ReactElement }).children.type).toBe(
            Suspense
        )

        const optOut = await router.match('/opt-out')
        expect(optOut.pagePath).toBe('pages/opt-out')
        expect(((optOut.component as ReactElement).props as { children: ReactElement }).children.type).toBe(
            Page
        )
    })

    it('expands mounted directories with params and index modules', async () => {
        const modules = [
            '/src/pages/docs/index.tsx',
            '/src/pages/docs/[id].tsx',
            '/src/pages/docs2/index.tsx',
        ]
        const router = createRouter(
            { routes: [route('/docs').mount('@/pages/docs')] },
            loadPage,
            modules
        )

        const index = await router.match('/docs')
        expect(index.pagePath).toBe('pages/docs/index')

        const param = await router.match('/docs/42')
        expect(param.pagePath).toBe('pages/docs/[id]')
        expect(param.params).toEqual({ id: '42' })

        expect((await router.match('/docs2')).status).toBe(404)
    })
})

describe('HedhopRouter middleware inheritance and rewrites', () => {
    it('runs inherited layout middleware before route middleware with match context', async () => {
        const order: string[] = []
        const contexts: MiddlewareContext[] = []
        const record = (name: string): Middleware => (ctx) => {
            order.push(name)
            contexts.push({ ...ctx })
            return { type: 'next' }
        }
        const request = new Request('https://app.test/users/42?tab=1')
        const router = createRouter(
            {
                routes: [
                    layout('layouts/root')
                        .middleware(record('layout'))
                        .children([
                            route('/users/:id').middleware(record('route')).page('pages/user'),
                        ]),
                ],
            },
            loaderWithLayouts,
            []
        )

        const result = await router.match('/users/42', {
            url: 'https://app.test/users/42?tab=1',
            request,
        })
        expect(result.pagePath).toBe('pages/user')
        expect(order).toEqual(['layout', 'route'])
        expect(contexts).toEqual([
            {
                pathname: '/users/42',
                params: { id: '42' },
                url: 'https://app.test/users/42?tab=1',
                request,
            },
            {
                pathname: '/users/42',
                params: { id: '42' },
                url: 'https://app.test/users/42?tab=1',
                request,
            },
        ])
    })

    it('rewrites into another route with params and runs the target middleware', async () => {
        const seen: string[] = []
        const rewrite: Middleware = (ctx) => ({ type: 'rewrite', path: `/new/${ctx.params.id}` })
        const target: Middleware = (ctx) => {
            seen.push(ctx.pathname)
            return { type: 'next' }
        }
        const router = createRouter(
            {
                routes: [
                    route('/old/:id').middleware(rewrite).page('pages/old'),
                    route('/new/:id').middleware(target).page('pages/new'),
                ],
            },
            loadPage,
            []
        )

        const result = await router.match('/old/7')
        expect(result.pagePath).toBe('pages/new')
        expect(result.params).toEqual({ id: '7' })
        expect(seen).toEqual(['/new/7'])
    })

    it('enforces the rewrite depth limit at exactly ten rewrites', async () => {
        const makeChain = (length: number): Route[] => {
            const chain: Route[] = []
            for (let i = 0; i < length; i++) {
                chain.push(
                    route(`/r${i}`)
                        .middleware(() => ({ type: 'rewrite', path: `/r${i + 1}` }))
                        .page(`pages/r${i}`)
                )
            }
            chain.push(route(`/r${length}`).page('pages/final'))
            return chain
        }

        const allowed = createRouter({ routes: makeChain(10) }, loadPage, [])
        const allowedResult = await allowed.match('/r0')
        expect(allowedResult.pagePath).toBe('pages/final')

        const blocked = createRouter({ routes: makeChain(11) }, loadPage, [])
        const blockedResult = await blocked.match('/r0')
        expect(blockedResult.status).toBe(508)
        expect(await blockedResult.response?.text()).toBe('Loop Detected')
    })

    it('defaults middleware redirects to 302 and preserves custom headers', async () => {
        const redirect: Middleware = () => ({
            type: 'redirect',
            path: '/dest',
            headers: { 'x-reason': 'moved' },
        })
        const router = createRouter(
            { routes: [route('/old').middleware(redirect).page('pages/old')] },
            loadPage,
            []
        )

        const result = await router.match('/old')
        expect(result.status).toBe(302)
        expect(result.redirect).toEqual({
            path: '/dest',
            status: 302,
            headers: { 'x-reason': 'moved' },
        })
    })

    it('returns middleware error responses with a default body', async () => {
        const deny: Middleware = () => ({ type: 'error', status: 403 })
        const router = createRouter(
            { routes: [route('/admin').middleware(deny).page('pages/admin')] },
            loadPage,
            []
        )

        const result = await router.match('/admin')
        expect(result.status).toBe(403)
        expect(await result.response?.text()).toBe('Error')
    })

    it('maps thrown middleware HttpErrors and redacts them in production', async () => {
        const deny: Middleware = () => {
            throw new HttpError('secret detail', 403, 'Forbidden')
        }
        const loader = async (): Promise<PageModule> => ({ default: Page })
        const router = createRouter(
            { routes: [route('/admin').middleware(deny).page('pages/admin')] },
            loader,
            []
        )

        const visible = await router.match('/admin')
        expect(visible.status).toBe(403)
        expect(visible.response?.statusText).toBe('Forbidden')
        expect(await visible.response?.text()).toBe('secret detail')

        const previous = process.env.NODE_ENV
        process.env.NODE_ENV = 'production'
        try {
            const redacted = await router.match('/admin')
            expect(redacted.status).toBe(403)
            expect(await redacted.response?.text()).toBe('Forbidden')
        } finally {
            if (previous === undefined) delete process.env.NODE_ENV
            else process.env.NODE_ENV = previous
        }
    })

    it('runs thrown non-HttpError middleware failures through the error boundary', async () => {
        const boom: Middleware = () => {
            throw new Error('middleware exploded')
        }
        const router = createRouter(
            { routes: [route('/broken').middleware(boom).page('pages/broken')], debug: false },
            loadPage,
            []
        )

        const result = await router.match('/broken')
        expect(result.status).toBe(500)
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('middleware exploded')
    })

    it('sanitizes status text and falls back to 500 for invalid HttpError status codes', async () => {
        const deny: Middleware = () => {
            throw new HttpError('bad status', 999, 'Bad\r\nStatus')
        }
        const router = createRouter(
            { routes: [route('/admin').middleware(deny).page('pages/admin')] },
            loadPage,
            []
        )

        const result = await router.match('/admin')
        expect(result.status).toBe(500)
        expect(result.response?.status).toBe(500)
        expect(result.response?.statusText).toBe('Bad Status')
    })
})

describe('HedhopRouter API dispatch details', () => {
    const apiLoader = async (path: string): Promise<PageModule & Record<string, unknown>> => {
        if (path === 'pages/endpoint') {
            return {
                GET: async (args: { request: Request; params: Record<string, string>; url: URL }) =>
                    Response.json({ method: args.request.method, id: args.params.id, search: args.url.search }),
            } as unknown as PageModule & Record<string, unknown>
        }
        if (path === 'pages/mixed') {
            return {
                default: Page,
                GET: async () => new Response('get'),
                POST: async () => new Response('post', { status: 201 }),
            } as unknown as PageModule & Record<string, unknown>
        }
        return loadPage(path) as Promise<PageModule & Record<string, unknown>>
    }

    it('maps HEAD to the GET handler for API-only modules and forwards handler args', async () => {
        const router = createRouter(
            { routes: [route('/endpoint/:id').page('pages/endpoint')] },
            apiLoader,
            []
        )
        const result = await router.match('/endpoint/42', {
            url: 'https://app.test/endpoint/42?x=1',
            request: new Request('https://app.test/endpoint/42?x=1', { method: 'HEAD' }),
        })

        expect(result.status).toBe(200)
        expect(await result.response?.json()).toEqual({ method: 'HEAD', id: '42', search: '?x=1' })
        expect(result.params).toEqual({ id: '42' })
    })

    it('renders the page for HEAD when a default component exists', async () => {
        const get = vi.fn(async () => new Response('get'))
        const loader = async (path: string): Promise<PageModule & Record<string, unknown>> => {
            if (path === 'pages/mixed') {
                return {
                    default: Page,
                    GET: get,
                    POST: async () => new Response('post', { status: 201 }),
                } as unknown as PageModule & Record<string, unknown>
            }
            return apiLoader(path)
        }
        const router = createRouter(
            { routes: [route('/mixed').page('pages/mixed')] },
            loader,
            []
        )
        const result = await router.match('/mixed', {
            request: new Request('https://app.test/mixed', { method: 'HEAD' }),
        })

        expect(result.pagePath).toBe('pages/mixed')
        expect(result.response).toBeUndefined()
        expect(get).not.toHaveBeenCalled()
    })

    it('skips API dispatch when skipApi is set', async () => {
        const post = vi.fn(async () => new Response('post', { status: 201 }))
        const loader = async (path: string): Promise<PageModule & Record<string, unknown>> => {
            if (path === 'pages/mixed') {
                return {
                    default: Page,
                    GET: async () => new Response('get'),
                    POST: post,
                } as unknown as PageModule & Record<string, unknown>
            }
            return apiLoader(path)
        }
        const router = createRouter(
            { routes: [route('/mixed').page('pages/mixed')] },
            loader,
            []
        )
        const result = await router.match('/mixed', {
            request: new Request('https://app.test/mixed', { method: 'POST' }),
            skipApi: true,
        })

        expect(result.pagePath).toBe('pages/mixed')
        expect(post).not.toHaveBeenCalled()
    })

    it('builds the Allow header from the methods the module actually supports', async () => {
        const router = createRouter(
            { routes: [route('/mixed').page('pages/mixed')] },
            apiLoader,
            []
        )
        const result = await router.match('/mixed', {
            request: new Request('https://app.test/mixed', { method: 'DELETE' }),
        })

        expect(result.status).toBe(405)
        expect(new Headers(result.headers).get('Allow')).toBe('GET, HEAD, POST')
        expect(result.config.meta?.title).toBe('405 - Method Not Allowed')
        expect(await result.response?.text()).toBe('Method Not Allowed')
    })

    it('returns 405 with Allow for unsupported methods on API-only GET and DELETE modules', async () => {
        const loader = async (path: string): Promise<PageModule & Record<string, unknown>> => {
            if (path === 'pages/get-only') {
                return {
                    GET: async () => new Response('ok'),
                } as unknown as PageModule & Record<string, unknown>
            }
            if (path === 'pages/delete-only') {
                return {
                    DELETE: async () => new Response(null, { status: 204 }),
                } as unknown as PageModule & Record<string, unknown>
            }
            return apiLoader(path)
        }
        const router = createRouter(
            {
                routes: [
                    route('/get-only').page('pages/get-only'),
                    route('/delete-only').page('pages/delete-only'),
                ],
            },
            loader,
            []
        )

        const deleteOnGetOnly = await router.match('/get-only', {
            request: new Request('https://app.test/get-only', { method: 'DELETE' }),
        })
        expect(deleteOnGetOnly.status).toBe(405)
        expect(new Headers(deleteOnGetOnly.headers).get('Allow')).toBe('GET, HEAD')
        expect(deleteOnGetOnly.response?.headers.get('Allow')).toBe('GET, HEAD')
        expect(await deleteOnGetOnly.response?.text()).toBe('Method Not Allowed')

        const getOnDeleteOnly = await router.match('/delete-only', {
            request: new Request('https://app.test/delete-only', { method: 'GET' }),
        })
        expect(getOnDeleteOnly.status).toBe(405)
        expect(new Headers(getOnDeleteOnly.headers).get('Allow')).toBe('DELETE')
        expect(getOnDeleteOnly.response?.headers.get('Allow')).toBe('DELETE')
        expect(await getOnDeleteOnly.response?.text()).toBe('Method Not Allowed')
    })

    it('maps API HttpErrors with invalid status codes to 500 and sanitizes status text', async () => {
        const loader = async (): Promise<PageModule & Record<string, unknown>> => ({
            POST: async () => {
                throw new HttpError('bad api status', 42, 'Bad\nText')
            },
        })
        const router = createRouter(
            { routes: [route('/api').page('pages/api')] },
            loader as unknown as (path: string) => Promise<PageModule>,
            []
        )
        const result = await router.match('/api', {
            request: new Request('https://app.test/api', { method: 'POST' }),
        })

        expect(result.status).toBe(500)
        expect(result.response?.statusText).toBe('Bad Text')
        expect(await result.response?.text()).toBe('bad api status')
    })
})

describe('HedhopRouter errors, NotFound and page config', () => {
    it('renders a custom errorElement with the thrown error', async () => {
        const ErrorView = ({ error }: { error?: Error }) => <p>caught: {error?.message}</p>
        const router = createRouter(
            {
                routes: [route('/boom').page('pages/boom')],
                errorElement: <ErrorView />,
            },
            async () => {
                throw new Error('inner failure')
            },
            []
        )

        const result = await router.match('/boom')
        expect(result.status).toBe(500)
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('caught: inner failure')
    })

    it('uses the custom 500 error page only for 500 errors', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/500') return { default: Page, config: { meta: { title: 'Custom 500' } } }
            if (path === 'pages/boom') throw new HttpError('nope', 403, 'Forbidden')
            return loadPage(path)
        }
        const router = createRouter(
            { routes: [route('/boom').page('pages/boom')], error: 'pages/500' },
            loader,
            []
        )

        const result = await router.match('/boom')
        expect(result.status).toBe(403)
        expect(result.config.meta?.title).toBeUndefined()
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('403 Forbidden')
    })

    it('falls back to the built-in 404 and reports when the custom notFound page fails to load', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/404') throw new Error('missing 404 module')
            return loadPage(path)
        }
        const router = createRouter({ routes: [], notFound: 'pages/404' }, loader, [])
        const result = await router.match('/missing')

        expect(result.status).toBe(404)
        expect(result.config.meta?.title).toBe('404 - Not Found')
        expect(renderToStaticMarkup(result.component as ReactElement)).toContain('404 - Not Found')
        expect(errorSpy).toHaveBeenCalledWith(
            '[Hedhop Router] Failed to load custom page "pages/404":',
            expect.objectContaining({ message: 'missing 404 module' })
        )
        errorSpy.mockRestore()
    })

    it('passes request and url to the custom notFound page config and defaults its title', async () => {
        const config = vi.fn(async () => ({}))
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/404') return { default: Page, config }
            return loadPage(path)
        }
        const router = createRouter({ routes: [], notFound: 'pages/404' }, loader, [])
        const request = new Request('https://app.test/missing')
        const result = await router.match('/missing', {
            url: 'https://app.test/missing',
            request,
        })

        expect(config).toHaveBeenCalledWith({ params: {}, url: 'https://app.test/missing', request })
        expect(result.config.meta?.title).toBe('404 - Not Found')
        expect(result.status).toBe(404)
    })

    it('resolves page config with match context before rendering', async () => {
        const config = vi.fn(async () => ({ meta: { title: 'Resolved' }, suspense: false }))
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/user') return { default: Page, config }
            return loadPage(path)
        }
        const router = createRouter(
            { routes: [route('/users/:id').page('pages/user')] },
            loader,
            []
        )
        const request = new Request('https://app.test/users/7?x=1')
        const result = await router.match('/users/7', {
            url: 'https://app.test/users/7?x=1',
            request,
        })

        expect(config).toHaveBeenCalledWith({
            params: { id: '7' },
            url: 'https://app.test/users/7?x=1',
            request,
        })
        expect(result.config.meta?.title).toBe('Resolved')
        expect(result.pagePath).toBe('pages/user')
    })

    it('wraps page content in Suspense and applies config suspense/fallback precedence', async () => {
        const loader = async (path: string): Promise<PageModule> => {
            if (path === 'pages/user') {
                return {
                    default: Page,
                    config: ({ request }) => {
                        const flag = request?.headers.get('x-suspense')
                        if (flag === 'on') return { suspense: true }
                        if (flag === 'off') return { suspense: false }
                        return {}
                    },
                }
            }
            return loadPage(path)
        }
        const router = createRouter(
            {
                routes: [
                    route('/default').suspense(true).page('pages/user'),
                    route('/forced').suspense(false).page('pages/user'),
                ],
                fallback: <div>Custom fallback</div>,
            },
            loader,
            []
        )

        const suspended = await router.match('/default')
        expect(isValidElement(suspended.component)).toBe(true)
        expect((suspended.component as ReactElement).type).toBe(Suspense)
        expect(((suspended.component as ReactElement).props as { fallback: ReactNode }).fallback).toEqual(
            <div>Custom fallback</div>
        )

        const forced = await router.match('/forced', {
            request: new Request('https://app.test/forced', { headers: { 'x-suspense': 'on' } }),
        })
        expect((forced.component as ReactElement).type).toBe(Suspense)

        const disabled = await router.match('/default', {
            request: new Request('https://app.test/default', { headers: { 'x-suspense': 'off' } }),
        })
        expect((disabled.component as ReactElement).type).toBe(Page)
    })

    it('uses the default Loading fallback when no fallback is configured', async () => {
        const loader = async (): Promise<PageModule> => ({
            default: Page,
            config: { suspense: true },
        })
        const router = createRouter(
            { routes: [route('/loading').page('pages/loading')] },
            loader,
            []
        )
        const result = await router.match('/loading')
        expect(((result.component as ReactElement).props as { fallback: ReactNode }).fallback).toEqual(
            <div>Loading...</div>
        )
    })

    it('hardens matched paths and strips base only on segment boundaries', async () => {
        const router = createRouter(
            {
                routes: [route('/users/:id').page('pages/user')],
                base: '/app',
            },
            loadPage,
            []
        )

        const result = await router.match('/app/users/..42')
        expect(result.pagePath).toBe('pages/user')
        expect(result.params).toEqual({ id: '42' })

        const nullByte = await router.match('/app/users/4\0 2')
        expect(nullByte.params).toEqual({ id: '4 2' })
    })
})
